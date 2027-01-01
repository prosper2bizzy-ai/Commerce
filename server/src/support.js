// AI chat, agent handoff, and the two-minute wait.
import { answerQuestion, iterateGemini } from "./ai.js";
import { NO_ANSWER, quickReply, sanitizeAssistantText } from "./assistant.js";
import { emit, emitConv, emitUser } from "./realtime.js";
import { readConvCookie, setConvCookie } from "./session.js";
import { getStore } from "./store/index.js";
import { AGENT_UNAVAILABLE, HttpError, cleanMultiline, cleanText, normalizeEmail } from "./util.js";

const AGENT_RE = /\b(agent|human|real person|representative|customer service|talk to (a |an |someone))\b/i;

export async function ensureConversation(req, res) {
  const store = getStore();
  if (req.user) {
    let conv = await store.latestConversationForUser(req.user.id);
    if (!conv) {
      conv = await store.createConversation({
        user_id: req.user.id,
        guest_name: req.user.name,
        guest_email: req.user.email,
      });
    }
    setConvCookie(res, conv.id);
    return conv;
  }
  const existingId = readConvCookie(req);
  if (existingId) {
    const conv = await store.getConversation(existingId);
    if (conv && !conv.user_id) return conv;
  }
  const conv = await store.createConversation({});
  setConvCookie(res, conv.id);
  return conv;
}

async function notifyAdmin() {
  const counts = await getStore().ticketCounts();
  emit("admin", "tickets", counts);
}

function snapshot(ticket) {
  if (!ticket || ticket.status === "resolved") return null;
  return ticket.status;
}

export async function supportHistory(req, res) {
  const store = getStore();
  const conv = req.user
    ? await store.latestConversationForUser(req.user.id)
    : await (async () => {
        const id = readConvCookie(req);
        return id ? store.getConversation(id) : null;
      })();
  if (!conv) return { messages: [], prompt: null, ticket: null };
  const ticket = await store.latestTicket(conv.id);
  return {
    messages: await store.listMessages(conv.id),
    prompt: conv.pending_prompt || null,
    ticket: snapshot(ticket),
  };
}

export async function handleUserMessage(req, res) {
  const text = cleanMultiline(req.body?.text, 800);
  if (!text) throw new HttpError(400, "Write a message first.");
  if (String(req.body?.text || "").trim().length > 800) {
    throw new HttpError(400, "Please keep your message under 800 characters.");
  }
  const store = getStore();
  const conv = await ensureConversation(req, res);
  const ticket = await store.latestTicket(conv.id);
  if (ticket && ticket.status !== "resolved") {
    const message = await store.addMessage({ conversationId: conv.id, sender: "user", body: text });
    emit("admin", "support:message", { ticketId: ticket.id, message });
    emitConv(conv.id, "support:message", { message });
    return { messages: [message], prompt: ticket.status === "outstanding" ? "complaint" : null, ticket: ticket.status };
  }
  if (AGENT_RE.test(text) || req.body?.forceAgent) {
    const userMessage = await store.addMessage({ conversationId: conv.id, sender: "user", body: text });
    const handoff = await requestAgent(req, res, conv, text);
    return { ...handoff, messages: [userMessage, ...(handoff.messages || [])] };
  }
  const history = await store.listMessages(conv.id);
  const last = history[history.length - 1];
  const reuse = req.body?.fallback && last?.sender === "user" && last.body === text;
  const userMessage = reuse
    ? last
    : await store.addMessage({ conversationId: conv.id, sender: "user", body: text });
  const ai = await answerQuestion(text, reuse ? history : await store.listMessages(conv.id));
  let answer = ai.answer;
  if (ai.inDocs) {
    answer = `${ai.answer}\n\nDo you still want an agent's attention on this matter?`;
  }
  const aiMessage = await store.addMessage({ conversationId: conv.id, sender: "ai", body: answer });
  const prompt = ai.inDocs ? "agent-confirm" : "request-agent";
  await store.updateConversation(conv.id, { pending_prompt: prompt });
  return { messages: [userMessage, aiMessage], prompt, ticket: null };
}

const MARKER = "[[NO_ANSWER]]";

function wordsOf(text) {
  const parts = String(text || "").split(/(\s+)/);
  return parts.filter((part) => part.length);
}

export async function streamUserMessage(req, res) {
  const raw = String(req.body?.text || "");
  const text = cleanMultiline(raw, 800);
  if (!text) throw new HttpError(400, "Write a message first.");
  if (raw.trim().length > 800) throw new HttpError(400, "Please keep your message under 800 characters.");

  // Must run before flushHeaders: it sets the conversation header.
  const store = getStore();
  const conv = await ensureConversation(req, res);

  const abort = new AbortController();
  const onClose = () => abort.abort();
  res.on("close", onClose);
  res.status(200);
  res.set({
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    "Content-Encoding": "identity",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders?.();
  req.socket?.setNoDelay?.(true);

  let closed = false;
  const send = (event, data) => {
    if (closed || res.writableEnded || res.destroyed) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    if (typeof res.flush === "function") res.flush();
  };
  const finish = () => {
    if (closed) return;
    closed = true;
    res.off("close", onClose);
    if (!res.writableEnded) res.end();
  };

  try {
    if (process.env.TEST_STREAM_FAIL === "1") {
      send("error", { error: "Stream unavailable.", fallback: true });
      return;
    }
    const ticket = await store.latestTicket(conv.id);
    if (ticket && ticket.status !== "resolved") {
      const message = await store.addMessage({ conversationId: conv.id, sender: "user", body: text });
      emit("admin", "support:message", { ticketId: ticket.id, message });
      emitConv(conv.id, "support:message", { message });
      send("user", { message });
      send("done", { prompt: ticket.status === "outstanding" ? "complaint" : null, ticket: ticket.status, messages: [] });
      return;
    }
    if (AGENT_RE.test(text) || req.body?.forceAgent) {
      const userMessage = await store.addMessage({ conversationId: conv.id, sender: "user", body: text });
      send("user", { message: userMessage });
      send("status", { text: "Checking if an agent is free..." });
      const handoff = await requestAgent(req, res, conv, text);
      for (const message of handoff.messages || []) {
        for (const word of wordsOf(message.body)) send("token", { text: word });
        send("message", { message });
      }
      send("done", { prompt: handoff.prompt || null, ticket: handoff.ticket || null });
      return;
    }

    const userMessage = await store.addMessage({ conversationId: conv.id, sender: "user", body: text });
    send("user", { message: userMessage });
    send("status", { text: "Reading the guide..." });

    const quick = quickReply(text);
    let answer = "";
    let inDocs = true;
    if (quick) {
      send("status", { text: "Finding the best answer..." });
      answer = sanitizeAssistantText(quick);
      for (const word of wordsOf(answer)) {
        if (abort.signal.aborted) return;
        send("token", { text: word });
      }
    } else {
      send("status", { text: "Finding the best answer..." });
      let buffer = "";
      let decided = false;
      let blocked = false;
      const history = await store.listMessages(conv.id);
      try {
        for await (const chunk of iterateGemini(text, history, abort.signal)) {
          if (abort.signal.aborted) return;
          if (!decided) {
            buffer += chunk;
            const trimmed = buffer.trimStart();
            if (trimmed.startsWith(MARKER)) {
              blocked = true;
              decided = true;
              continue;
            }
            if (trimmed && !MARKER.startsWith(trimmed)) {
              decided = true;
              for (const word of wordsOf(buffer)) send("token", { text: word });
              answer += buffer;
            }
            continue;
          }
          if (blocked) continue;
          answer += chunk;
          for (const word of wordsOf(chunk)) send("token", { text: word });
        }
      } catch (err) {
        if (abort.signal.aborted) return;
        console.error("[support] stream", err?.message || err);
        if (!answer) {
          send("error", { error: "The assistant could not finish. Trying another way.", fallback: true });
          return;
        }
      }
      if (abort.signal.aborted) return;
      if (!decided) {
        const trimmed = buffer.trimStart();
        if (!trimmed || trimmed.startsWith(MARKER)) blocked = true;
        else {
          answer += buffer;
          for (const word of wordsOf(buffer)) send("token", { text: word });
        }
      }
      if (blocked || startsWithNoAnswerSafe(answer)) {
        inDocs = false;
        answer = NO_ANSWER;
        send("replace", { text: NO_ANSWER });
      } else {
        answer = sanitizeAssistantText(answer);
        send("replace", { text: answer });
      }
    }

    if (abort.signal.aborted) return;
    if (inDocs) answer = `${answer}\n\nDo you still want an agent's attention on this matter?`;
    const aiMessage = await store.addMessage({ conversationId: conv.id, sender: "ai", body: answer });
    const prompt = inDocs ? "agent-confirm" : "request-agent";
    await store.updateConversation(conv.id, { pending_prompt: prompt });
    send("done", { prompt, message: aiMessage, instant: Boolean(quick) });
  } catch (err) {
    if (!abort.signal.aborted) {
      console.error("[stream]", err?.message || err);
      const message = err?.status ? err.message : "Something went wrong. Please try again.";
      send("error", { error: message, fallback: !err?.status });
    }
  } finally {
    finish();
  }
}

function startsWithNoAnswerSafe(text) {
  return String(text || "").trimStart().startsWith(MARKER);
}

export async function requestAgent(req, res, existing, subject) {
  const store = getStore();
  const conv = existing || (await ensureConversation(req, res));
  const name = req.body?.name ? cleanText(req.body.name, 80) : conv.guest_name;
  const emailInput = req.body?.email ? String(req.body.email) : conv.guest_email;
  let email = emailInput;
  if (!req.user) {
    if (!name || !email) {
      await store.updateConversation(conv.id, { pending_prompt: "need-guest" });
      return { messages: [], prompt: "need-guest", ticket: null };
    }
    try {
      email = normalizeEmail(email);
    } catch {
      throw new HttpError(400, "Enter a valid email so an agent can reply.");
    }
    await store.updateConversation(conv.id, { guest_name: name, guest_email: email, pending_prompt: null });
    conv.guest_name = name;
    conv.guest_email = email;
  }
  const settings = await store.getSettings();
  const wait = Math.min(900, Math.max(15, Number(settings.agent_wait_seconds) || 120));
  const online = !!settings.admin_online;
  const ticket = await store.createTicket({
    conversation_id: conv.id,
    user_id: conv.user_id || req.user?.id || null,
    guest_name: conv.guest_name || req.user?.name || name,
    guest_email: conv.guest_email || req.user?.email || email,
    subject: cleanText(subject || req.body?.text || "Agent request", 140) || "Agent request",
    status: "live",
    live_until: new Date(Date.now() + (online ? wait * 1000 : 0)).toISOString(),
  });
  await store.updateConversation(conv.id, { pending_prompt: null });
  await notifyAdmin();
  if (!online) {
    const message = await store.addMessage({
      conversationId: conv.id,
      sender: "system",
      body: AGENT_UNAVAILABLE,
    });
    await store.updateTicket(ticket.id, { status: "outstanding" });
    await notifyAdmin();
    return { messages: [message], prompt: "complaint", ticket: "outstanding" };
  }
  const message = await store.addMessage({
    conversationId: conv.id,
    sender: "system",
    body: "You're in the queue. An agent will join this chat if one is free.",
  });
  return { messages: [message], prompt: null, ticket: "live", waitSeconds: wait };
}

export async function chooseAgent(req, res) {
  const accept = req.body?.accept === true || req.body?.accept === "yes";
  const store = getStore();
  const conv = await ensureConversation(req, res);
  if (!accept) {
    const message = await store.addMessage({
      conversationId: conv.id,
      sender: "ai",
      body: "Okay. We'll leave it there. Message us again any time.",
    });
    await store.updateConversation(conv.id, { pending_prompt: null });
    return { messages: [message], prompt: null, ticket: null };
  }
  return requestAgent(req, res, conv, "Follow-up for an agent");
}

export async function adminReply(ticketId, body, adminUser) {
  const store = getStore();
  const ticket = await store.getTicket(ticketId);
  if (!ticket) throw new HttpError(404, "That ticket is gone.");
  const text = cleanMultiline(body, 4000);
  if (!text) throw new HttpError(400, "Write a reply first.");
  const message = await store.addMessage({ conversationId: ticket.conversation_id, sender: "admin", body: text });
  const updated = await store.updateTicket(ticketId, { admin_replied: true });
  if (ticket.user_id) {
    const note = await store.addNotification({
      user_id: ticket.user_id,
      type: "support",
      title: "Support replied",
      body: text.slice(0, 180),
      link: "/dashboard",
    });
    emitUser(ticket.user_id, "notification", note);
    emitUser(ticket.user_id, "support:message", { message });
  }
  emitConv(ticket.conversation_id, "support:message", { message });
  emit("admin", "support:message", { ticketId, message, admin: adminUser?.id });
  return { ticket: updated, message };
}

export async function setTicketStatus(ticketId, status) {
  if (!["live", "outstanding", "resolved"].includes(status)) {
    throw new HttpError(400, "Unknown ticket status.");
  }
  const store = getStore();
  const ticket = await store.updateTicket(ticketId, { status });
  if (!ticket) throw new HttpError(404, "That ticket is gone.");
  if (status === "resolved") {
    await store.addMessage({
      conversationId: ticket.conversation_id,
      sender: "system",
      body: "This request was marked resolved.",
    });
  }
  await notifyAdmin();
  if (ticket.user_id) emitUser(ticket.user_id, "support:status", { status });
  return ticket;
}

export async function sweepLiveTickets() {
  const store = getStore();
  const due = await store.dueLiveTickets(new Date());
  for (const ticket of due) {
    await store.updateTicket(ticket.id, { status: "outstanding" });
    const message = await store.addMessage({
      conversationId: ticket.conversation_id,
      sender: "system",
      body: AGENT_UNAVAILABLE,
    });
    if (ticket.user_id) emitUser(ticket.user_id, "support:message", { message });
    emitConv(ticket.conversation_id, "support:message", { message });
    await notifyAdmin();
  }
}
