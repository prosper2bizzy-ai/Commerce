/* Help chat: thinking bubble, streamed answer, stop, and agent handoff. */
(function () {
  const R = (window.Resell = window.Resell || {});
  const PAGES = new Set(["/", "/login", "/signup", "/forgot", "/verify", "/dashboard", "/consult", "/help", "/privacy", "/terms", "/admin", "/change-password"]);
  let panel;
  let log;
  let form;
  let stopBtn;
  let input;
  let active;
  let holdTimer;

  function allowed(href) {
    return PAGES.has(href) || /^\/category\/[a-z0-9-]+$/.test(String(href || ""));
  }

  function renderRich(text, done) {
    const raw = String(text || "");
    const frag = document.createDocumentFragment();
    const re = /\[([^\]\n]{1,80})\]\(([^)\s]+)\)/g;
    let last = 0;
    let match;
    const pushText = (value) => {
      if (!value) return;
      frag.appendChild(document.createTextNode(value));
    };
    if (done) {
      while ((match = re.exec(raw))) {
        pushText(raw.slice(last, match.index));
        if (allowed(match[2])) {
          const link = document.createElement("a");
          link.className = "btn ghost link-btn";
          link.href = match[2];
          link.textContent = match[1];
          frag.appendChild(link);
        } else {
          pushText(match[1]);
        }
        last = match.index + match[0].length;
      }
    }
    pushText(raw.slice(last));
    return frag;
  }

  function bubble(kind, text, extra) {
    const node = document.createElement("div");
    node.className = `bubble ${kind}`;
    if (extra) node.classList.add(extra);
    node.appendChild(renderRich(text, true));
    log.appendChild(node);
    log.scrollTop = log.scrollHeight;
    return node;
  }

  function thinkingBubble() {
    const node = document.createElement("div");
    node.className = "bubble bot thinking";
    node.setAttribute("role", "status");
    node.setAttribute("aria-live", "polite");
    node.innerHTML = `<span class="dots thinking-dots" aria-hidden="true"><i></i><i></i><i></i></span><span class="thinking-static">Thinking...</span> <span data-think>Thinking...</span><div class="hint" data-status>Reading the guide...</div>`;
    log.appendChild(node);
    log.scrollTop = log.scrollHeight;
    return node;
  }

  function setAnswer(node, text, done) {
    node.classList.remove("thinking");
    node.replaceChildren(renderRich(text, done));
    if (!done) {
      const caret = document.createElement("span");
      caret.className = "cursor";
      caret.setAttribute("aria-hidden", "true");
      node.appendChild(caret);
    }
    log.scrollTop = log.scrollHeight;
  }

  function choices(prompt) {
    const row = document.createElement("div");
    row.className = "row";
    if (prompt === "agent-confirm") {
      row.innerHTML = `<span class="hint">Do you still want an agent's attention on this matter?</span>
        <button type="button" class="btn" data-yes>Yes</button>
        <button type="button" class="btn secondary" data-no>No</button>`;
      row.querySelector("[data-yes]").addEventListener("click", () => choose(true, row.querySelector("[data-yes]")));
      row.querySelector("[data-no]").addEventListener("click", () => choose(false, row.querySelector("[data-no]")));
    } else if (prompt === "request-agent" || prompt === "complaint") {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn";
      btn.textContent = "Talk to an agent";
      btn.addEventListener("click", () => askAgent(btn));
      row.appendChild(btn);
    } else if (prompt === "need-guest") {
      row.innerHTML = `<form class="field" data-guest><label>Your name<input name="name" required></label><label>Email<input name="email" type="email" required></label><button class="btn" type="submit">Talk to an agent</button></form>`;
      row.querySelector("form").addEventListener("submit", async (event) => {
        event.preventDefault();
        const btn = row.querySelector("button");
        const data = Object.fromEntries(new FormData(event.target));
        await askAgent(btn, data);
      });
    }
    if (row.childNodes.length) log.appendChild(row);
    log.scrollTop = log.scrollHeight;
  }

  async function choose(accept, button) {
    const stop = R.busy(button, accept ? "Sending..." : "Sending...");
    try {
      const data = await R.api("/api/support/agent-choice", { method: "POST", body: JSON.stringify({ accept }) });
      (data.messages || []).forEach((message) => bubble(message.sender === "user" ? "user" : "bot", message.body));
      if (data.prompt) choices(data.prompt);
    } catch (err) {
      R.toast(err.message, "error");
    } finally {
      stop();
    }
  }

  async function askAgent(button, extra) {
    const stop = R.busy(button, "Sending...");
    try {
      const data = await R.api("/api/support/agent", {
        method: "POST",
        body: JSON.stringify({ text: input.value || "Agent request", ...(extra || {}) }),
      });
      (data.messages || []).forEach((message) => bubble(message.sender === "user" ? "user" : "system", message.body));
      if (data.prompt) choices(data.prompt);
    } catch (err) {
      R.toast(err.message, "error");
    } finally {
      stop();
    }
  }

  async function fallback(text, node) {
    const data = await R.api("/api/support/message", { method: "POST", body: JSON.stringify({ text, fallback: true }) });
    const ai = (data.messages || []).filter((message) => message.sender !== "user").pop();
    if (ai) setAnswer(node, ai.body, true);
    if (data.prompt) choices(data.prompt);
  }

  async function consumeStream(response, node, started) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let answer = "";
    let revealed = false;
    const waitHold = () => new Promise((resolve) => {
      const left = 220 - (Date.now() - started);
      holdTimer = setTimeout(resolve, Math.max(0, left));
    });
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let split;
      while ((split = buffer.indexOf("\n\n")) >= 0) {
        const block = buffer.slice(0, split);
        buffer = buffer.slice(split + 2);
        const event = (/^event:\s*(.+)$/m.exec(block) || [])[1] || "message";
        const dataLine = block.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("\n");
        if (!dataLine) continue;
        let payload = {};
        try { payload = JSON.parse(dataLine); } catch { continue; }
        if (event === "status") {
          const line = node.querySelector("[data-status]");
          if (line) line.textContent = payload.text || "";
        } else if (event === "token") {
          if (!revealed) {
            await waitHold();
            revealed = true;
          }
          answer += payload.text || "";
          setAnswer(node, answer, false);
        } else if (event === "replace") {
          answer = payload.text || "";
          setAnswer(node, answer, false);
        } else if (event === "message") {
          if (payload.message?.sender !== "user") {
            answer = payload.message.body || answer;
            setAnswer(node, answer, true);
          }
        } else if (event === "done") {
          if (!revealed) await waitHold();
          const finalText = payload.message?.body || answer;
          setAnswer(node, finalText, true);
          if (payload.prompt) choices(payload.prompt);
          return { ok: true };
        } else if (event === "error") {
          const error = new Error(payload.error || "Stream failed");
          error.fallback = !!payload.fallback;
          throw error;
        }
      }
    }
    if (answer) setAnswer(node, answer, true);
    return { ok: true };
  }

  async function send(text) {
    bubble("user", text);
    const node = thinkingBubble();
    const started = Date.now();
    const ctrl = new AbortController();
    active = ctrl;
    stopBtn.hidden = false;
    input.disabled = true;
    try {
      const headers = { "content-type": "application/json" };
      if (R.token()) headers.Authorization = `Bearer ${R.token()}`;
      if (R.convToken()) headers["X-Conv"] = R.convToken();
      const response = await fetch(`${window.VELA_API_BASE()}/api/support/message/stream`, {
        method: "POST",
        headers,
        body: JSON.stringify({ text }),
        signal: ctrl.signal,
      });
      const conv = response.headers.get("x-conv");
      if (conv) localStorage.setItem("vela-conv", conv);
      if (!response.ok || !response.body) throw Object.assign(new Error("Stream unavailable."), { fallback: true });
      await consumeStream(response, node, started);
    } catch (err) {
      if (ctrl.signal.aborted) {
        setAnswer(node, "Stopped.", true);
      } else if (err.fallback !== false) {
        try {
          await fallback(text, node);
        } catch (inner) {
          setAnswer(node, inner.message || "Something went wrong. Please try again.", true);
        }
      } else {
        setAnswer(node, err.message || "Something went wrong. Please try again.", true);
      }
    } finally {
      clearTimeout(holdTimer);
      active = null;
      stopBtn.hidden = true;
      input.disabled = false;
      input.focus();
    }
  }

  async function loadHistory() {
    try {
      const data = await R.api("/api/support/history");
      log.replaceChildren();
      (data.messages || []).forEach((message) => bubble(message.sender === "user" ? "user" : message.sender === "system" ? "system" : "bot", message.body));
      if (!data.messages?.length) bubble("bot", "Hello! Welcome to 3vela. How can I help you today?");
      if (data.prompt) choices(data.prompt);
    } catch {
      /* history is optional for guests on a cold start */
    }
  }

  function mount() {
    if (document.getElementById("chat-panel")) return;
    const launcher = document.createElement("button");
    launcher.type = "button";
    launcher.className = "chat-launcher";
    launcher.id = "help-chat";
    launcher.textContent = "Help chat";
    panel = document.createElement("section");
    panel.className = "card chat-panel";
    panel.id = "chat-panel";
    panel.hidden = true;
    panel.innerHTML = `<div class="row" style="padding:10px 12px 0"><strong>3vela support</strong><button type="button" class="icon-btn" id="chat-close" aria-label="Close chat">Close</button></div>
      <div id="chat-log" class="chat-log" aria-live="polite"></div>
      <form class="chat-form" id="chat-form">
        <label class="sr" for="chat-text">Message</label>
        <textarea id="chat-text" maxlength="800" rows="2" placeholder="Ask about the guide"></textarea>
        <button class="btn" type="submit">Send</button>
        <button class="btn secondary" type="button" id="chat-stop" hidden>Stop</button>
      </form>`;
    document.body.appendChild(launcher);
    document.body.appendChild(panel);
    log = panel.querySelector("#chat-log");
    form = panel.querySelector("#chat-form");
    stopBtn = panel.querySelector("#chat-stop");
    input = panel.querySelector("#chat-text");
    launcher.addEventListener("click", () => {
      panel.hidden = !panel.hidden;
      if (!panel.hidden && !log.childNodes.length) loadHistory();
    });
    panel.querySelector("#chat-close").addEventListener("click", () => { panel.hidden = true; });
    stopBtn.addEventListener("click", () => active?.abort());
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      input.value = "";
      send(text);
    });
  }

  window.ResellSupport = { mount };
})();
