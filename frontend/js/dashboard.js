/* Signed-in dashboard: matches, requests, saves, notifications, tickets. */
(function () {
  const R = window.Resell;
  const root = document.getElementById("dash");
  if (!root) return;

  function platforms(row) {
    const labels = { jumia: "Jumia", temu: "Temu", amazon: "Amazon", selar: "Selar", other: "Other" };
    const list = Array.isArray(row.platforms) ? row.platforms : [];
    if (!list.length) return "";
    return list.map((id) => (id === "other" && row.other_platform ? `Other: ${row.other_platform}` : labels[id] || id)).join(", ");
  }

  function section(id, title) {
    const node = document.createElement("section");
    node.className = "panel";
    node.style.padding = "14px";
    node.innerHTML = `<h2>${title}</h2><div id="${id}"></div>`;
    root.appendChild(node);
    return node.querySelector(`#${id}`);
  }

  function matchCard(consult, result) {
    const article = document.createElement("article");
    article.className = "match";
    const post = result.post || {};
    if (post.image_url) {
      const img = document.createElement("img");
      img.alt = "";
      img.src = post.image_url.startsWith("/") ? `${window.VELA_API_BASE()}${post.image_url}` : post.image_url;
      article.appendChild(img);
    }
    const body = document.createElement("div");
    body.className = "body";
    const who = document.createElement("strong");
    who.textContent = "3vela";
    const name = document.createElement("div");
    name.textContent = consult.product_name || "Your request";
    const note = document.createElement("p");
    note.className = "writeup";
    note.textContent = (result.note && String(result.note).trim()) || "Here's the product you asked for.";
    body.append(who, name, note);
    if (post.price != null) {
      const price = document.createElement("div");
      price.className = "price";
      price.textContent = R.money(post.price, post.currency);
      body.appendChild(price);
    }
    if (post.id) {
      const link = document.createElement("a");
      link.className = "btn";
      link.href = `${window.VELA_API_BASE()}/go/${post.id}`;
      link.textContent = "View products";
      body.appendChild(link);
    }
    article.appendChild(body);
    return article;
  }

  document.addEventListener("DOMContentLoaded", async () => {
    const user = await R.boot?.();
    if (!R.user) {
      root.innerHTML = `<div class="empty"><strong>Sign in to see your dashboard.</strong><a class="btn" href="/login?next=/dashboard">Sign in</a></div>`;
      return;
    }
    void user;
    const matches = section("dash-matches", "Recommended for you");
    const requests = section("dash-requests", "Your product requests");
    const saved = section("dash-saved", "Saved deals");
    const notes = section("dash-notes", "Notifications");
    const tickets = section("dash-tickets", "Tickets");

    R.region(matches, {
      label: "Loading recommendations...",
      skeleton: true,
      work: async () => {
        const data = await R.api("/api/me/consultations");
        const rows = data.consultations || [];
        matches.replaceChildren();
        let any = false;
        rows.forEach((row) => {
          (row.results || []).forEach((result) => {
            any = true;
            matches.appendChild(matchCard(row, result));
          });
        });
        if (!any) matches.innerHTML = `<div class="empty"><strong>No matches yet.</strong>When we find a product you asked for, it will land here.</div>`;
        requests.replaceChildren();
        if (!rows.length) {
          requests.innerHTML = `<div class="empty"><strong>You have not asked for a product yet.</strong><a class="btn" href="/consult">Find a product</a></div>`;
        } else {
          rows.forEach((row) => {
            const item = document.createElement("article");
            item.className = "card";
            item.style.padding = "12px";
            const title = document.createElement("strong");
            title.textContent = row.product_name;
            const where = document.createElement("div");
            const line = platforms(row);
            where.textContent = line ? `Platforms: ${line}` : "Platforms: not set";
            const status = document.createElement("div");
            status.className = "hint";
            if (row.status === "found") {
              const when = row.found_at ? new Date(row.found_at).toLocaleString() : "";
              status.textContent = when ? `Found ${when}` : "Found";
            } else {
              status.textContent = row.status === "closed" ? "Closed" : "Looking";
            }
            item.append(title, where, status);
            requests.appendChild(item);
          });
        }
      },
    }).catch(() => {});

    R.region(saved, {
      label: "Loading saved deals...",
      skeleton: true,
      work: async () => {
        const data = await R.api("/api/me/saved");
        saved.replaceChildren();
        const posts = data.posts || [];
        if (!posts.length) saved.innerHTML = `<div class="empty"><strong>No saved deals yet.</strong></div>`;
        posts.forEach((post) => {
          const item = document.createElement("article");
          item.className = "card";
          item.style.padding = "12px";
          const title = document.createElement("strong");
          title.textContent = post.title;
          const link = document.createElement("a");
          link.className = "btn";
          link.href = `${window.VELA_API_BASE()}/go/${post.id}`;
          link.textContent = "View products";
          item.append(title, document.createElement("div"), link);
          saved.appendChild(item);
        });
      },
    }).catch(() => {});

    R.region(notes, {
      label: "Loading notifications...",
      work: async () => {
        const data = await R.api("/api/me/notifications");
        notes.replaceChildren();
        const list = data.notifications || [];
        if (!list.length) notes.innerHTML = `<div class="empty"><strong>No notifications yet.</strong></div>`;
        list.forEach((note) => {
          const item = document.createElement("article");
          item.className = "card";
          item.style.padding = "12px";
          const title = document.createElement("strong");
          title.textContent = note.title;
          const body = document.createElement("div");
          body.textContent = note.body || "";
          item.append(title, body);
          notes.appendChild(item);
        });
      },
    }).catch(() => {});

    R.region(tickets, {
      label: "Loading tickets...",
      work: async () => {
        const data = await R.api("/api/me/tickets");
        tickets.replaceChildren();
        const list = data.tickets || [];
        if (!list.length) tickets.innerHTML = `<div class="empty"><strong>No tickets yet.</strong></div>`;
        list.forEach((ticket) => {
          const item = document.createElement("article");
          item.className = "card";
          item.style.padding = "12px";
          item.textContent = `${ticket.subject || "Ticket"} — ${ticket.status || ""}`;
          tickets.appendChild(item);
        });
      },
    }).catch(() => {});
  });
})();
