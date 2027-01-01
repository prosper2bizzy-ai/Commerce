/* Sign in, sign up, codes, Google, and password changes. */
(function () {
  const R = window.Resell;

  function fieldError(form, name, message) {
    let node = form.querySelector(`[data-error-for="${name}"]`);
    if (!node) return;
    node.hidden = !message;
    node.textContent = message || "";
  }

  function nextUrl() {
    const next = new URLSearchParams(location.search).get("next");
    if (next && next.startsWith("/") && !next.startsWith("//")) return next;
    return "/dashboard";
  }

  async function google(button) {
    const stop = R.busy(button, "Redirecting...");
    try {
      const cfg = await R.api("/api/auth/config");
      if (!cfg.supabaseUrl) {
        R.toast("Google sign-in is not set up on this server yet.");
        stop();
        return;
      }
      const verifier = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");
      sessionStorage.setItem("vela-pkce", verifier);
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
      const challenge = btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      const redirect = `${location.origin}/auth/callback.html`;
      const url = new URL(`${cfg.supabaseUrl.replace(/\/$/, "")}/auth/v1/authorize`);
      url.searchParams.set("provider", "google");
      url.searchParams.set("redirect_to", redirect);
      url.searchParams.set("code_challenge", challenge);
      url.searchParams.set("code_challenge_method", "s256");
      location.href = url.toString();
    } catch (err) {
      stop();
      R.toast(err.message, "error");
    }
  }

  document.querySelectorAll("[data-google]").forEach((button) => {
    button.addEventListener("click", () => google(button));
  });

  const signup = document.getElementById("signup-form");
  if (signup) {
    const paint = R.mountMeter(signup.password, signup.querySelector(".meter"), signup.querySelector(".strength"));
    const sync = () => {
      const level = paint();
      const ready = signup.name.value.trim().length >= 2
        && signup.email.value.includes("@")
        && level === "strong"
        && signup.terms.checked
        && signup.privacy.checked;
      signup.querySelector("[type=submit]").disabled = !ready;
    };
    signup.addEventListener("input", sync);
    signup.addEventListener("change", sync);
    sync();
    signup.addEventListener("submit", async (event) => {
      event.preventDefault();
      fieldError(signup, "terms", signup.terms.checked && signup.privacy.checked ? "" : "Please agree to the Terms and the Privacy Policy.");
      if (R.passwordStrength(signup.password.value) !== "strong") return;
      const button = signup.querySelector("[type=submit]");
      const stop = R.busy(button, "Creating account...");
      try {
        const data = await R.api("/api/auth/signup", {
          method: "POST",
          body: JSON.stringify({
            name: signup.name.value.trim(),
            email: signup.email.value.trim(),
            password: signup.password.value,
            consent_terms: signup.terms.checked,
            consent_privacy: signup.privacy.checked,
          }),
        });
        sessionStorage.setItem("vela-pending", JSON.stringify({ email: signup.email.value.trim(), purpose: "signup", devCode: data.devCode || "" }));
        location.href = "/verify";
      } catch (err) {
        fieldError(signup, "form", err.message);
        stop();
      }
    });
  }

  const login = document.getElementById("login-form");
  if (login) {
    const sync = () => {
      login.querySelector("[type=submit]").disabled = !(login.email.value.includes("@") && login.password.value.length >= 8);
    };
    login.addEventListener("input", sync);
    sync();
    login.addEventListener("submit", async (event) => {
      event.preventDefault();
      fieldError(login, "form", "");
      const button = login.querySelector("[type=submit]");
      const stop = R.busy(button, "Signing in...");
      try {
        const data = await R.api("/api/auth/login", {
          method: "POST",
          body: JSON.stringify({ email: login.email.value.trim(), password: login.password.value }),
        });
        sessionStorage.setItem("vela-pending", JSON.stringify({
          email: login.email.value.trim(),
          purpose: "login",
          remember: login.remember.checked,
          devCode: data.devCode || "",
          next: nextUrl(),
        }));
        location.href = "/verify";
      } catch (err) {
        fieldError(login, "form", err.message);
        stop();
      }
    });
  }

  const verify = document.getElementById("verify-form");
  if (verify) {
    const pending = JSON.parse(sessionStorage.getItem("vela-pending") || "{}");
    if (pending.email) verify.email.value = pending.email;
    const dev = document.getElementById("dev-code");
    if (dev && pending.devCode) dev.textContent = `Development code: ${pending.devCode}`;
    verify.addEventListener("submit", async (event) => {
      event.preventDefault();
      const button = verify.querySelector("[type=submit]");
      const stop = R.busy(button, "Checking...");
      try {
        const purpose = pending.purpose || "login";
        const data = await R.api("/api/auth/verify", {
          method: "POST",
          body: JSON.stringify({
            email: verify.email.value.trim(),
            purpose,
            code: verify.code.value,
            password: verify.password?.value || undefined,
            remember: pending.remember !== false,
          }),
        });
        R.saveSession(data, pending.remember !== false);
        sessionStorage.removeItem("vela-pending");
        location.href = pending.next || "/dashboard";
      } catch (err) {
        fieldError(verify, "form", err.message);
        stop();
      }
    });
  }

  const forgot = document.getElementById("forgot-form");
  if (forgot) {
    const reset = location.pathname === "/reset" || new URLSearchParams(location.search).get("step") === "code";
    const codeBlock = document.getElementById("reset-code");
    if (codeBlock) codeBlock.hidden = !reset;
    if (reset) {
      const paint = R.mountMeter(forgot.password, forgot.querySelector(".meter"), forgot.querySelector(".strength"));
      forgot.addEventListener("input", paint);
    }
    forgot.addEventListener("submit", async (event) => {
      event.preventDefault();
      const button = forgot.querySelector("[type=submit]");
      if (!reset) {
        const stop = R.busy(button, "Sending...");
        try {
          const data = await R.api("/api/auth/forgot", { method: "POST", body: JSON.stringify({ email: forgot.email.value.trim() }) });
          sessionStorage.setItem("vela-pending", JSON.stringify({ email: forgot.email.value.trim(), purpose: "reset", devCode: data.devCode || "" }));
          location.href = "/reset";
        } catch (err) {
          fieldError(forgot, "form", err.message);
          stop();
        }
        return;
      }
      if (R.passwordStrength(forgot.password.value) !== "strong") {
        fieldError(forgot, "form", "Use a strong password.");
        return;
      }
      const stop = R.busy(button, "Saving...");
      try {
        const pending = JSON.parse(sessionStorage.getItem("vela-pending") || "{}");
        const data = await R.api("/api/auth/verify", {
          method: "POST",
          body: JSON.stringify({
            email: forgot.email.value.trim() || pending.email,
            purpose: "reset",
            code: forgot.code.value,
            password: forgot.password.value,
          }),
        });
        R.saveSession(data, true);
        location.href = "/dashboard";
      } catch (err) {
        fieldError(forgot, "form", err.message);
        stop();
      }
    });
  }

  const change = document.getElementById("change-form");
  if (change) {
    const paint = R.mountMeter(change.password, change.querySelector(".meter"), change.querySelector(".strength"));
    change.addEventListener("input", paint);
    document.getElementById("send-code")?.addEventListener("click", async () => {
      const button = document.getElementById("send-code");
      const stop = R.busy(button, "Sending...");
      try {
        const data = await R.api("/api/auth/change/request", { method: "POST", body: "{}" });
        if (data.devCode) {
          const dev = document.getElementById("dev-code");
          if (dev) dev.textContent = `Development code: ${data.devCode}`;
        }
        R.toast("We sent a code.");
      } catch (err) {
        R.toast(err.message, "error");
      } finally { stop(); }
    });
    change.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (R.passwordStrength(change.password.value) !== "strong") return;
      const button = change.querySelector("[type=submit]");
      const stop = R.busy(button, "Saving...");
      try {
        const data = await R.api("/api/auth/change/confirm", {
          method: "POST",
          body: JSON.stringify({ code: change.code.value, password: change.password.value }),
        });
        R.saveSession(data, true);
        R.toast("Password updated.");
      } catch (err) {
        fieldError(change, "form", err.message);
      } finally { stop(); }
    });
  }

  const callback = document.getElementById("callback");
  if (callback) {
    const params = new URLSearchParams(location.search);
    const hash = new URLSearchParams(location.hash.replace(/^#/, ""));
    const code = params.get("code") || hash.get("code");
    const tokenHash = params.get("token_hash") || hash.get("token_hash");
    const type = params.get("type") || hash.get("type") || "email";
    (async () => {
      try {
        let data;
        if (code) {
          data = await R.api("/api/auth/oauth/exchange", {
            method: "POST",
            body: JSON.stringify({ code, verifier: sessionStorage.getItem("vela-pkce") || "" }),
          });
        } else if (tokenHash) {
          data = await R.api("/api/auth/callback/verify", { method: "POST", body: JSON.stringify({ token_hash: tokenHash, type }) });
        } else {
          throw new Error("That sign-in link is missing a code.");
        }
        R.saveSession(data, true);
        location.href = "/dashboard";
      } catch (err) {
        callback.innerHTML = `<div class="fail-box"><strong>We could not finish signing you in.</strong><p>${R.escape(err.message)}</p><a class="btn" href="/login">Try again</a></div>`;
      }
    })();
  }
})();
