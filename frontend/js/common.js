/* Shared chrome, API client, and the one loading system used by every page. */
(function () {
  const R = (window.Resell = window.Resell || {});
  const AMP = "&" + "amp;";
  const LT = "&" + "lt;";
  const GT = "&" + "gt;";
  const QUOT = "&" + "quot;";
  const APOS = "&" + "#39;";

  R.LOADER_DEFAULTS = { showDelay: 150, minVisible: 400, wakeMs: 5000, failMs: 60000 };
  const WAKE_TEXT = "Waking up the server, this can take up to a minute...";
  const inflight = new Set();
  const timers = new Set();
  const aborts = new Set();
  let lastActive = Date.now();

  function timings() {
    const next = { ...R.LOADER_DEFAULTS };
    try {
      const raw = localStorage.getItem("vela-timings");
      if (raw) Object.assign(next, JSON.parse(raw));
    } catch {
      /* ignore bad test overrides */
    }
    return next;
  }
  R.timings = timings;

  function trackTimeout(fn, ms) {
    const id = setTimeout(() => {
      timers.delete(id);
      fn();
    }, ms);
    timers.add(id);
    return id;
  }
  function clearTracked(id) {
    clearTimeout(id);
    timers.delete(id);
  }
  function delay(ms) {
    return new Promise((resolve) => trackTimeout(resolve, ms));
  }

  R.escape = function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => {
      if (char === "&") return AMP;
      if (char === "<") return LT;
      if (char === ">") return GT;
      if (char === '"') return QUOT;
      return APOS;
    });
  };

  function storeFor(remember) {
    return remember === false ? sessionStorage : localStorage;
  }
  R.token = () => sessionStorage.getItem("vela-access") || localStorage.getItem("vela-access") || "";
  R.refresh = () => sessionStorage.getItem("vela-refresh") || localStorage.getItem("vela-refresh") || "";
  R.adminToken = () => sessionStorage.getItem("vela-admin") || "";
  R.convToken = () => localStorage.getItem("vela-conv") || "";

  R.saveSession = function ({ access_token, refresh_token }, remember) {
    const keep = remember !== false;
    const primary = storeFor(!keep);
    const other = storeFor(keep);
    other.removeItem("vela-access");
    other.removeItem("vela-refresh");
    if (access_token) primary.setItem("vela-access", access_token);
    if (refresh_token) primary.setItem("vela-refresh", refresh_token);
    localStorage.setItem("vela-remember", keep ? "1" : "0");
  };
  R.clearSession = function () {
    for (const box of [localStorage, sessionStorage]) {
      box.removeItem("vela-access");
      box.removeItem("vela-refresh");
    }
    R.clearAdmin();
    R.user = null;
  };
  R.clearAdmin = function () {
    sessionStorage.removeItem("vela-admin");
  };
  function rememberBox() {
    return localStorage.getItem("vela-remember") === "0" ? sessionStorage : localStorage;
  }
  function saveHeaderTokens(response) {
    const access = response.headers.get("x-access-token");
    const refresh = response.headers.get("x-refresh-token");
    const admin = response.headers.get("x-admin-token");
    const conv = response.headers.get("x-conv");
    if (access) rememberBox().setItem("vela-access", access);
    if (refresh) rememberBox().setItem("vela-refresh", refresh);
    if (admin) sessionStorage.setItem("vela-admin", admin);
    if (conv) localStorage.setItem("vela-conv", conv);
  }

  function touchBar() {
    const bar = document.getElementById("top-progress");
    if (!bar) return;
    if (inflight.size > 0) {
      bar.hidden = false;
      bar.classList.add("on");
    } else {
      bar.classList.remove("on");
      bar.hidden = true;
    }
  }
  function wakeLabels() {
    document.querySelectorAll("[data-loader-label]").forEach((node) => {
      node.textContent = WAKE_TEXT;
    });
  }

  R.api = async function (path, options = {}) {
    const id = Symbol("req");
    inflight.add(id);
    touchBar();
    const clock = timings();
    const ctrl = new AbortController();
    aborts.add(ctrl);
    const parent = options.signal;
    if (parent) {
      if (parent.aborted) ctrl.abort();
      else parent.addEventListener("abort", () => ctrl.abort(), { once: true });
    }
    const failTimer = trackTimeout(() => ctrl.abort(), clock.failMs);
    const wakeTimer = trackTimeout(wakeLabels, clock.wakeMs);
    const headers = { ...(options.headers || {}) };
    const body = options.body;
    if (body && !(body instanceof FormData) && !headers["content-type"] && !headers["Content-Type"]) {
      headers["content-type"] = "application/json";
    }
    const token = R.token();
    if (token) headers.Authorization = `Bearer ${token}`;
    const refresh = R.refresh();
    if (refresh) headers["X-Refresh-Token"] = refresh;
    const admin = R.adminToken();
    if (admin) headers["X-Admin-Token"] = admin;
    const conv = R.convToken();
    if (conv) headers["X-Conv"] = conv;
    let timedOut = false;
    try {
      const response = await fetch(`${window.VELA_API_BASE()}${path}`, {
        method: options.method || "GET",
        headers,
        body: body == null ? undefined : body,
        signal: ctrl.signal,
      });
      saveHeaderTokens(response);
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const error = new Error(data.error || "Something went wrong. Please try again.");
        error.status = response.status;
        error.data = data;
        throw error;
      }
      return data;
    } catch (err) {
      if (ctrl.signal.aborted && !(parent && parent.aborted)) {
        timedOut = true;
        const error = new Error("We could not reach the server. Please try again.");
        error.timeout = true;
        throw error;
      }
      throw err;
    } finally {
      clearTracked(failTimer);
      clearTracked(wakeTimer);
      inflight.delete(id);
      aborts.delete(ctrl);
      touchBar();
      void timedOut;
    }
  };

  R.skeletonHtml = function (count = 4) {
    return Array.from({ length: count }, () => `
      <div class="card sk-card" aria-hidden="true">
        <div class="skeleton pic"></div>
        <div class="skeleton"></div>
        <div class="skeleton" style="width:60%"></div>
      </div>`).join("");
  };

  function spinnerBlock(label) {
    return `<div class="loader" role="status" aria-live="polite" data-loader-live="1">
      <span class="spin" aria-hidden="true"></span>
      <span data-loader-label>${R.escape(label || "Loading...")}</span>
    </div>`;
  }
  R.spinnerBlock = spinnerBlock;

  R.region = async function (host, { label = "Loading...", skeleton = false, work }) {
    if (!host) return work();
    const clock = timings();
    let spinnerOn = false;
    let spinnerAt = 0;
    host.setAttribute("aria-busy", "true");
    if (skeleton) host.innerHTML = R.skeletonHtml();
    const showTimer = trackTimeout(() => {
      spinnerOn = true;
      spinnerAt = Date.now();
      const html = spinnerBlock(label);
      if (skeleton) host.insertAdjacentHTML("afterbegin", html);
      else host.innerHTML = html;
    }, clock.showDelay);
    try {
      const value = await work();
      clearTracked(showTimer);
      if (spinnerOn) {
        const wait = clock.minVisible - (Date.now() - spinnerAt);
        if (wait > 0) await delay(wait);
      }
      host.removeAttribute("aria-busy");
      return value;
    } catch (err) {
      clearTracked(showTimer);
      if (spinnerOn) {
        const wait = clock.minVisible - (Date.now() - spinnerAt);
        if (wait > 0) await delay(wait);
      }
      const friendly = err.timeout
        ? "We could not reach the server. Please try again."
        : err.message || "Something went wrong. Please try again.";
      host.innerHTML = `<div class="fail-box" role="status"><strong>Something needs another try.</strong><p>${R.escape(friendly)}</p><button type="button" class="btn" data-try-again>Try again</button></div>`;
      host.removeAttribute("aria-busy");
      host.querySelector("[data-try-again]")?.addEventListener("click", () => {
        R.region(host, { label, skeleton, work });
      });
      throw err;
    }
  };

  R.busy = function (button, text) {
    if (!button) return () => {};
    const previous = button.innerHTML;
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    button.innerHTML = `<span class="spin" aria-hidden="true"></span> <span data-loader-label role="status" aria-live="polite">${R.escape(text)}</span>`;
    return function restore(opts = {}) {
      button.removeAttribute("aria-busy");
      button.innerHTML = previous;
      button.disabled = !!opts.disabled;
    };
  };

  R.money = function (value, currency = "USD") {
    if (value == null || value === "") return "";
    const amount = Number(value);
    if (!Number.isFinite(amount)) return "";
    try {
      return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(amount);
    } catch {
      return `${currency} ${amount}`;
    }
  };

  R.toast = function (message, kind) {
    let host = document.getElementById("toasts");
    if (!host) {
      host = document.createElement("div");
      host.id = "toasts";
      host.className = "toasts";
      document.body.appendChild(host);
    }
    const node = document.createElement("div");
    node.className = kind === "error" ? "card toast error" : "card toast";
    node.setAttribute("role", "status");
    node.textContent = message;
    host.appendChild(node);
    trackTimeout(() => node.remove(), 4200);
  };

  R.passwordStrength = function (value) {
    const pw = String(value || "");
    let score = 0;
    if (pw.length >= 8) score += 1;
    if (pw.length >= 12) score += 1;
    if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score += 1;
    if (/\d/.test(pw)) score += 1;
    if (/[^A-Za-z0-9]/.test(pw)) score += 1;
    if (pw.length < 8 || score < 3) return "weak";
    if (score >= 5) return "strong";
    return "good";
  };

  R.mountMeter = function (input, meter, label) {
    const paint = () => {
      const level = input.value ? R.passwordStrength(input.value) : "";
      meter.className = `meter ${level}`.trim();
      label.className = `strength ${level}`.trim();
      label.textContent = level === "weak" ? "Weak" : level === "good" ? "Good" : level === "strong" ? "Strong" : "";
      return level;
    };
    input.addEventListener("input", paint);
    return paint;
  };

  function icon(name) {
    return window.icon ? window.icon(name) : "";
  }

  function renderHeader() {
    const header = document.getElementById("app-header");
    if (!header) return;
    const q = new URLSearchParams(location.search).get("q") || "";
    header.className = "topbar";
    header.innerHTML = `
      <a class="brand" href="/" aria-label="3vela home"><img src="/assets/logo.png" alt="3vela"><span class="tagline">Search less, find more</span></a>
      <form class="search" role="search" action="/" method="get">
        <label class="sr" for="q">Search products</label>
        <input id="q" name="q" type="search" placeholder="Search products, categories and more" autocomplete="off" value="${R.escape(q)}" aria-autocomplete="list" aria-controls="suggest" aria-expanded="false">
        <span id="search-spin" class="spin tiny" hidden></span>
        <div id="suggest" class="suggest" role="listbox" hidden></div>
      </form>
      <div class="top-actions">
        ${R.user ? `<button class="icon-btn" id="bell-btn" type="button" aria-label="Notifications">${icon("bell")}</button>` : ""}
        ${R.user ? `<button class="icon-btn" id="account-btn" type="button" aria-label="Account menu">${icon("user")}</button>` : `<a class="btn" href="/login">Sign in</a>`}
      </div>
      <div class="menu" id="account-menu">
        <a href="/dashboard">Dashboard</a>
        <a href="/consult">Find a product</a>
        <a href="/change-password">Change password</a>
        ${R.user && (R.user.role === "admin" || (window.__ADMIN_EMAILS || []).includes(String(R.user.email || "").toLowerCase())) ? `<a href="/admin">Admin</a>` : `<a href="/admin">Admin</a>`}
        <button type="button" id="logout-btn">Log out</button>
      </div>
      <div class="menu" id="bell-menu"></div>`;
    const menu = document.getElementById("account-menu");
    const bell = document.getElementById("bell-menu");
    document.getElementById("account-btn")?.addEventListener("click", (event) => {
      event.stopPropagation();
      menu.classList.toggle("open");
      bell?.classList.remove("open");
    });
    document.getElementById("logout-btn")?.addEventListener("click", async () => {
      const stop = R.busy(document.getElementById("logout-btn"), "Signing out...");
      try { await R.api("/api/auth/logout", { method: "POST", body: "{}" }); } catch { /* still leave */ }
      stop();
      R.clearSession();
      location.href = "/";
    });
    document.getElementById("bell-btn")?.addEventListener("click", async (event) => {
      event.stopPropagation();
      bell.classList.toggle("open");
      menu?.classList.remove("open");
      if (!bell.classList.contains("open")) return;
      bell.innerHTML = spinnerBlock("Loading notifications...");
      try {
        const data = await R.api("/api/me/notifications");
        bell.innerHTML = data.notifications?.length
          ? data.notifications.map((note) => `<a class="note" href="${R.escape(note.link || "/dashboard")}" data-id="${R.escape(note.id)}"><strong>${R.escape(note.title)}</strong><div class="hint">${R.escape(note.body || "")}</div></a>`).join("")
          : `<div class="empty"><strong>No notifications yet.</strong></div>`;
        bell.querySelectorAll("[data-id]").forEach((link) => {
          link.addEventListener("click", () => {
            R.api(`/api/me/notifications/${link.getAttribute("data-id")}/read`, { method: "POST", body: "{}" }).catch(() => {});
          });
        });
      } catch (err) {
        bell.innerHTML = `<div class="fail-box"><p>${R.escape(err.message)}</p></div>`;
      }
    });
    document.addEventListener("click", (event) => {
      if (!header.contains(event.target)) {
        menu?.classList.remove("open");
        bell?.classList.remove("open");
      }
    });
    wireSearch();
  }

  let suggestTimer = 0;
  function wireSearch() {
    const input = document.getElementById("q");
    const box = document.getElementById("suggest");
    const spin = document.getElementById("search-spin");
    if (!input || !box) return;
    input.addEventListener("input", () => {
      clearTracked(suggestTimer);
      const term = input.value.trim();
      if (term.length < 2) {
        box.hidden = true;
        spin.hidden = true;
        input.setAttribute("aria-expanded", "false");
        return;
      }
      spin.hidden = false;
      suggestTimer = trackTimeout(async () => {
        try {
          const data = await R.api(`/api/suggest?q=${encodeURIComponent(term)}`);
          const terms = data.terms || [];
          box.innerHTML = terms.length
            ? terms.map((item) => `<button type="button" role="option">${R.escape(item)}</button>`).join("")
            : `<div class="hint" style="padding:10px">No matches yet.</div>`;
          box.hidden = false;
          input.setAttribute("aria-expanded", "true");
          box.querySelectorAll("button").forEach((btn) => {
            btn.addEventListener("click", () => {
              location.href = `/?q=${encodeURIComponent(btn.textContent || "")}`;
            });
          });
        } catch {
          box.hidden = true;
        } finally {
          spin.hidden = true;
        }
      }, 180);
    });
  }

  function renderTabs() {
    const nav = document.getElementById("app-nav");
    if (!nav) return;
    const path = location.pathname;
    const item = (href, name, label) =>
      `<a href="${href}" class="${path === href ? "active" : ""}">${icon(name)}<span>${label}</span></a>`;
    nav.className = "tabbar";
    nav.innerHTML = [
      item("/", "home", "Market"),
      item("/consult", "search", "Find"),
      item("/dashboard", "bookmark", "Saved"),
      item(R.user ? "/dashboard" : "/login", "user", "Account"),
    ].join("");
  }

  R.bumpActivity = function () { lastActive = Date.now(); };
  R._setIdleAge = function (ms) { lastActive = Date.now() - ms; };
  R.checkAdminIdle = function () {
    if (!R.adminToken()) return false;
    if (Date.now() - lastActive >= 6 * 60 * 1000) {
      R.clearAdmin();
      document.dispatchEvent(new CustomEvent("3vela:admin-idle"));
      return true;
    }
    return false;
  };

  function stopWork() {
    for (const id of timers) clearTimeout(id);
    timers.clear();
    for (const ctrl of aborts) ctrl.abort();
    aborts.clear();
    inflight.clear();
    touchBar();
  }
  window.addEventListener("pagehide", stopWork);

  R.user = null;
  R.boot = async function () {
    try {
      const me = await R.api("/api/auth/me");
      R.user = me.user;
    } catch {
      R.user = null;
    }
    renderHeader();
    renderTabs();
    if (window.ResellSupport) window.ResellSupport.mount();
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
    ["pointerdown", "keydown"].forEach((type) => document.addEventListener(type, R.bumpActivity, { passive: true }));
    trackTimeout(function tick() {
      R.checkAdminIdle();
      trackTimeout(tick, 10000);
    }, 10000);
    return R.user;
  };

  document.addEventListener("DOMContentLoaded", () => { R.boot(); });
})();
