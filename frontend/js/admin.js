/* Admin gate (passcode + emailed code) and the inbox tools. */
(function () {
  const R = window.Resell;
  const gate = document.getElementById("admin-gate");
  const shell = document.getElementById("admin-shell");
  const panel = document.getElementById("admin-panel");
  if (!gate || !shell) return;

  const labels = { jumia: "Jumia", temu: "Temu", amazon: "Amazon", selar: "Selar", other: "Other" };
  function platformLine(row) {
    const list = Array.isArray(row.platforms) ? row.platforms : [];
    if (!list.length) return "Platforms: not set";
    const text = list.map((id) => (id === "other" && row.other_platform ? `Other: ${row.other_platform}` : labels[id] || id)).join(", ");
    return `Platforms: ${text}`;
  }

  function show(id) {
    ["gate-loading", "gate-signin", "gate-create", "gate-pass", "gate-code", "gate-denied"].forEach((key) => {
      const node = document.getElementById(key);
      if (node) node.hidden = key !== id;
    });
  }

  let codeDeadline = 0;
  function tickCode() {
    const node = document.getElementById("code-timer");
    if (!node || document.getElementById("gate-code")?.hidden) return;
    const left = Math.max(0, Math.ceil((codeDeadline - Date.now()) / 1000));
    node.textContent = left ? `Code expires in ${left}s` : "That code has expired. Start again.";
    if (left) setTimeout(tickCode, 400);
  }

  async function enter() {
    shell.hidden = false;
    gate.hidden = true;
    const first = shell.querySelector("[data-tab]");
    if (first) loadTab(first.dataset.tab);
  }

  document.addEventListener("3vela:admin-idle", () => {
    shell.hidden = true;
    gate.hidden = false;
    show("gate-pass");
    R.toast("You were signed out after 6 minutes of quiet.");
  });

  document.getElementById("pass-create")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = event.target.querySelector("button");
    const stop = R.busy(button, "Saving...");
    try {
      await R.api("/api/auth/admin/passcode", { method: "POST", body: JSON.stringify({ passcode: event.target.passcode.value }) });
      show("gate-pass");
    } catch (err) {
      R.toast(err.message, "error");
    } finally { stop(); }
  });

  document.getElementById("pass-enter")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = event.target.querySelector("button");
    const stop = R.busy(button, "Checking...");
    try {
      const data = await R.api("/api/auth/admin/challenge", { method: "POST", body: JSON.stringify({ passcode: event.target.passcode.value }) });
      codeDeadline = Date.now() + 60000;
      show("gate-code");
      tickCode();
      if (data.devCode) {
        const note = document.getElementById("dev-code");
        if (note) note.textContent = `Development code: ${data.devCode}`;
      }
      document.getElementById("admin-code")?.focus();
    } catch (err) {
      R.toast(err.message, "error");
    } finally { stop(); }
  });

  document.getElementById("code-enter")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = event.target.querySelector("button");
    const stop = R.busy(button, "Checking...");
    try {
      await R.api("/api/auth/admin/verify", { method: "POST", body: JSON.stringify({ code: event.target.code.value }) });
      await enter();
    } catch (err) {
      R.toast(err.message, "error");
    } finally { stop(); }
  });

  async function loadTab(name) {
    shell.querySelectorAll("[data-tab]").forEach((btn) => btn.setAttribute("aria-selected", btn.dataset.tab === name ? "true" : "false"));
    panel.innerHTML = "";
    const work = {
      posts: renderPosts,
      requests: renderRequests,
      support: renderSupport,
      categories: renderCategories,
      analytics: renderAnalytics,
      users: renderUsers,
      guide: renderGuide,
    }[name];
    if (!work) return;
    try {
      await R.region(panel, { label: "Loading...", work: () => work() });
    } catch {
      /* region shows try again */
    }
  }

  shell.querySelectorAll("[data-tab]").forEach((btn) => btn.addEventListener("click", () => loadTab(btn.dataset.tab)));

  async function renderPosts() {
    const data = await R.api("/api/admin/posts");
    const cats = await R.api("/api/admin/categories");
    panel.replaceChildren();
    const form = document.createElement("form");
    form.className = "card";
    form.style.padding = "14px";
    form.innerHTML = `
      <h2>Post a product</h2>
      <label class="field">Affiliate link<input name="affiliate_url" required placeholder="https://"></label>
      <button class="btn secondary" type="button" id="fetch-link">Fetch details</button>
      <label class="field">Title<input name="title"></label>
      <label class="field">Description<textarea name="description" rows="3"></textarea></label>
      <label class="field">Price<input name="price" inputmode="decimal"></label>
      <label class="field">Search terms<input name="search_terms" placeholder="quiet blender, glass jar"></label>
      <label class="field">Category<select name="category_id" id="cat-select"></select></label>
      <label class="field">Subcategory<select name="subcategory_id" id="sub-select"></select></label>
      <label class="field">Image address<input name="image_url" id="image-url"></label>
      <label class="field">Or upload an image<input name="file" type="file" accept="image/*"></label>
      <img id="preview" alt="" hidden style="max-height:160px">
      <div class="row"><button class="btn" type="submit" name="publish" value="1">Publish</button><button class="btn secondary" type="submit" name="save" value="1">Save draft</button></div>`;
    const parents = (cats.categories || []).filter((item) => !item.parent_id);
    const catSelect = form.querySelector("#cat-select");
    const subSelect = form.querySelector("#sub-select");
    catSelect.innerHTML = parents.map((item) => `<option value="${R.escape(item.id)}">${R.escape(item.name)}</option>`).join("");
    const fillSubs = () => {
      const children = (cats.categories || []).filter((item) => item.parent_id === catSelect.value);
      subSelect.innerHTML = `<option value="">None</option>` + children.map((item) => `<option value="${R.escape(item.id)}">${R.escape(item.name)}</option>`).join("");
    };
    catSelect.addEventListener("change", fillSubs);
    fillSubs();
    form.querySelector("#fetch-link").addEventListener("click", async () => {
      const button = form.querySelector("#fetch-link");
      const stop = R.busy(button, "Fetching...");
      try {
        const data = await R.api("/api/admin/scrape", { method: "POST", body: JSON.stringify({ url: form.affiliate_url.value }) });
        const preview = data.preview || {};
        if (preview.title) form.title.value = preview.title;
        if (preview.description) form.description.value = preview.description;
        if (preview.price != null) form.price.value = preview.price;
        if (preview.image_url) {
          form.image_url.value = preview.image_url;
          const img = form.querySelector("#preview");
          img.src = preview.image_url;
          img.hidden = false;
        }
        if (preview.suggested_terms) form.search_terms.value = preview.suggested_terms.join(", ");
      } catch (err) {
        R.toast(err.message, "error");
      } finally { stop(); }
    });
    form.file.addEventListener("change", async () => {
      const file = form.file.files?.[0];
      if (!file) return;
      const stop = R.busy(form.querySelector("[name=publish]"), "Uploading...");
      try {
        const body = new FormData();
        body.append("image", file);
        const data = await R.api("/api/admin/upload", { method: "POST", body });
        form.image_url.value = data.url;
        const img = form.querySelector("#preview");
        img.src = data.url.startsWith("/") ? `${window.VELA_API_BASE()}${data.url}` : data.url;
        img.hidden = false;
      } catch (err) {
        R.toast(err.message, "error");
      } finally { stop(); }
    });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const publish = event.submitter?.name !== "save";
      const button = event.submitter || form.querySelector("[name=publish]");
      const stop = R.busy(button, publish ? "Publishing..." : "Saving...");
      try {
        await R.api("/api/admin/posts", {
          method: "POST",
          body: JSON.stringify({
            affiliate_url: form.affiliate_url.value,
            title: form.title.value || "Untitled",
            description: form.description.value,
            price: form.price.value,
            search_terms: form.search_terms.value,
            category_id: form.category_id.value,
            subcategory_id: form.subcategory_id.value || null,
            image_url: form.image_url.value,
            publish,
            status: publish ? "published" : "draft",
          }),
        });
        R.toast(publish ? "Published." : "Draft saved.");
        form.reset();
        fillSubs();
      } catch (err) {
        R.toast(err.message, "error");
      } finally { stop(); }
    });
    panel.appendChild(form);
    const list = document.createElement("div");
    list.className = "list";
    (data.posts || []).forEach((post) => {
      const item = document.createElement("article");
      item.className = "card";
      item.style.padding = "12px";
      item.textContent = `${post.title} — ${post.status}`;
      list.appendChild(item);
    });
    if (!(data.posts || []).length) list.innerHTML = `<div class="empty"><strong>No posts yet.</strong></div>`;
    panel.appendChild(list);
  }

  async function renderRequests() {
    const data = await R.api("/api/admin/consultations");
    panel.replaceChildren();
    const list = document.createElement("div");
    list.className = "list";
    const rows = data.consultations || [];
    if (!rows.length) list.innerHTML = `<div class="empty"><strong>No requests yet.</strong></div>`;
    rows.forEach((row) => {
      const item = document.createElement("article");
      item.className = "card";
      item.style.padding = "12px";
      const title = document.createElement("strong");
      title.textContent = row.product_name;
      const where = document.createElement("div");
      where.textContent = platformLine(row);
      const meta = document.createElement("div");
      meta.className = "hint";
      meta.textContent = `${row.status} · ${row.user?.email || "member"}`;
      const open = document.createElement("button");
      open.className = "btn secondary";
      open.type = "button";
      open.textContent = "Open";
      open.addEventListener("click", () => openRequest(row.id, list));
      item.append(title, where, meta, open);
      list.appendChild(item);
    });
    panel.appendChild(list);
  }

  async function openRequest(id, list) {
    const stop = R.busy(list.querySelector("button"), "Opening...");
    try {
      const data = await R.api(`/api/admin/consultations/${id}`);
      const row = data.consultation;
      const detail = document.createElement("form");
      detail.className = "card";
      detail.style.padding = "14px";
      detail.innerHTML = `<h2></h2><p class="platforms"></p><p class="hint features"></p>
        <label class="field">Affiliate link<input name="affiliate_url" required></label>
        <label class="field">Title (optional)<input name="title"></label>
        <label class="field">Image address<input name="image_url"></label>
        <label class="field">Or upload an image<input name="file" type="file" accept="image/*"></label>
        <label class="field">Write-up for the customer (optional)
          <textarea name="note" maxlength="1000" rows="5" placeholder="Here's the product you asked for. It has a glass jar and is quiet, and it fits your budget."></textarea>
        </label>
        <div class="hint" data-count>0 / 1000</div>
        <button class="btn" type="submit">Send a match</button>`;
      detail.querySelector("h2").textContent = row.product_name;
      detail.querySelector(".platforms").textContent = platformLine(row);
      detail.querySelector(".features").textContent = (row.features || []).join(", ");
      const note = detail.querySelector("textarea");
      const count = detail.querySelector("[data-count]");
      note.addEventListener("input", () => { count.textContent = `${note.value.length} / 1000`; });
      detail.file.addEventListener("change", async () => {
        const file = detail.file.files?.[0];
        if (!file) return;
        const button = detail.querySelector("button");
        const busy = R.busy(button, "Uploading...");
        try {
          const body = new FormData();
          body.append("image", file);
          const uploaded = await R.api("/api/admin/upload", { method: "POST", body });
          detail.image_url.value = uploaded.url;
        } catch (err) {
          R.toast(err.message, "error");
        } finally { busy(); }
      });
      detail.addEventListener("submit", async (event) => {
        event.preventDefault();
        const button = detail.querySelector("button");
        const busy = R.busy(button, "Sending...");
        try {
          await R.api(`/api/admin/consultations/${id}/deliver`, {
            method: "POST",
            body: JSON.stringify({
              affiliate_url: detail.affiliate_url.value,
              title: detail.title.value,
              image_url: detail.image_url.value,
              note: note.value,
            }),
          });
          R.toast("Match sent.");
          detail.remove();
          loadTab("requests");
        } catch (err) {
          R.toast(err.message, "error");
        } finally { busy(); }
      });
      panel.prepend(detail);
    } catch (err) {
      R.toast(err.message, "error");
    } finally { stop(); }
  }

  async function renderSupport() {
    const [tickets, settings] = await Promise.all([R.api("/api/admin/tickets"), R.api("/api/admin/settings")]);
    panel.replaceChildren();
    const box = document.createElement("form");
    box.className = "card";
    box.style.padding = "14px";
    const online = !!settings.settings?.admin_online;
    box.innerHTML = `<label class="check"><input type="checkbox" name="online" ${online ? "checked" : ""}> Agent is online</label>
      <label class="field">Wait seconds<input name="wait" type="number" min="15" max="900" value="${R.escape(settings.settings?.agent_wait_seconds || 120)}"></label>
      <button class="btn" type="submit">Save</button>`;
    box.addEventListener("submit", async (event) => {
      event.preventDefault();
      const button = box.querySelector("button");
      const stop = R.busy(button, "Saving...");
      try {
        await R.api("/api/admin/settings", { method: "PUT", body: JSON.stringify({ admin_online: box.online.checked, agent_wait_seconds: Number(box.wait.value) }) });
        R.toast("Saved.");
      } catch (err) {
        R.toast(err.message, "error");
      } finally { stop(); }
    });
    panel.appendChild(box);
    const list = document.createElement("div");
    list.className = "list";
    (tickets.tickets || []).forEach((ticket) => {
      const item = document.createElement("article");
      item.className = "card";
      item.style.padding = "12px";
      const title = document.createElement("strong");
      title.textContent = `${ticket.subject || "Ticket"} (${ticket.status})`;
      const reply = document.createElement("textarea");
      reply.rows = 2;
      const button = document.createElement("button");
      button.className = "btn";
      button.type = "button";
      button.textContent = "Reply";
      button.addEventListener("click", async () => {
        const stop = R.busy(button, "Sending...");
        try {
          await R.api(`/api/admin/tickets/${ticket.id}/reply`, { method: "POST", body: JSON.stringify({ body: reply.value }) });
          R.toast("Reply sent.");
        } catch (err) {
          R.toast(err.message, "error");
        } finally { stop(); }
      });
      item.append(title, reply, button);
      list.appendChild(item);
    });
    if (!(tickets.tickets || []).length) list.innerHTML = `<div class="empty"><strong>No tickets.</strong></div>`;
    panel.appendChild(list);
  }

  async function renderCategories() {
    const data = await R.api("/api/admin/categories");
    panel.replaceChildren();
    const list = document.createElement("div");
    list.className = "list";
    (data.categories || []).forEach((category) => {
      const item = document.createElement("article");
      item.className = "card";
      item.style.padding = "12px";
      item.textContent = `${category.parent_id ? "– " : ""}${category.name} (${category.slug})`;
      list.appendChild(item);
    });
    panel.appendChild(list);
  }

  async function renderAnalytics() {
    const data = await R.api("/api/admin/analytics");
    panel.innerHTML = `<div class="card" style="padding:14px"><pre class="hint"></pre></div>`;
    panel.querySelector("pre").textContent = JSON.stringify(data, null, 2);
  }

  async function renderUsers() {
    const data = await R.api("/api/admin/users");
    panel.replaceChildren();
    const list = document.createElement("div");
    list.className = "list";
    (data.users || []).forEach((user) => {
      const item = document.createElement("article");
      item.className = "card";
      item.style.padding = "12px";
      item.textContent = `${user.name || ""} · ${user.email} · ${user.role}`;
      list.appendChild(item);
    });
    panel.appendChild(list);
  }

  async function renderGuide() {
    const data = await R.api("/api/admin/docs");
    panel.innerHTML = `<form class="card" style="padding:14px;display:grid;gap:8px"><textarea name="html" rows="16"></textarea><button class="btn" type="submit">Save guide</button></form>`;
    const form = panel.querySelector("form");
    form.html.value = data.html || "";
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const button = form.querySelector("button");
      const stop = R.busy(button, "Saving...");
      try {
        await R.api("/api/admin/docs", { method: "PUT", body: JSON.stringify({ html: form.html.value }) });
        R.toast("Guide saved.");
      } catch (err) {
        R.toast(err.message, "error");
      } finally { stop(); }
    });
  }

  document.addEventListener("DOMContentLoaded", async () => {
    show("gate-loading");
    const host = document.getElementById("gate-loading");
    try {
      await R.region(host, {
        label: "Checking admin access...",
        work: async () => {
          if (!R.user) {
            try {
              const me = await R.api("/api/auth/me");
              R.user = me.user;
            } catch { R.user = null; }
          }
          if (!R.user) { show("gate-signin"); return; }
          if (R.adminToken() && !R.checkAdminIdle()) { await enter(); return; }
          try {
            const status = await R.api("/api/auth/admin/status");
            show(status.passcodeSet ? "gate-pass" : "gate-create");
          } catch (err) {
            if (err.status === 403) show("gate-denied");
            else throw err;
          }
        },
      });
    } catch {
      /* try again stays in the gate */
    }
  });
})();
