/* Find a product: accessible multi-platform picker, then the request. */
(function () {
  const R = window.Resell;
  const form = document.getElementById("consult-form");
  if (!form) return;

  const PLATFORMS = [
    ["jumia", "Jumia"],
    ["temu", "Temu"],
    ["amazon", "Amazon"],
    ["selar", "Selar"],
    ["other", "Other"],
  ];
  const OTHER_RE = /^[\p{L}\p{N}][\p{L}\p{N} .\-]{1,59}$/u;
  const btn = document.getElementById("platform-btn");
  const panel = document.getElementById("platform-panel");
  const chips = document.getElementById("platform-chips");
  const otherWrap = document.getElementById("other-wrap");
  const otherInput = document.getElementById("other-site");
  const platformError = document.getElementById("platform-error");
  const otherError = document.getElementById("other-error");
  const send = document.getElementById("send-request");
  const progress = document.getElementById("upload-progress");
  const fileInput = document.getElementById("photo");
  let touched = false;
  let uploadedUrl = "";

  function selected() {
    return [...panel.querySelectorAll("input:checked")].map((box) => box.value);
  }

  function paintChips() {
    chips.replaceChildren();
    for (const id of selected()) {
      const label = PLATFORMS.find((item) => item[0] === id)?.[1] || id;
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "chip";
      chip.dataset.remove = id;
      chip.innerHTML = `${R.escape(label)} <span aria-hidden="true">x</span><span class="sr">Remove ${R.escape(label)}</span>`;
      chip.addEventListener("click", () => {
        const box = panel.querySelector(`input[value="${id}"]`);
        if (box) box.checked = false;
        sync();
      });
      chips.appendChild(chip);
    }
  }

  function sync() {
    const picks = selected();
    const otherOn = picks.includes("other");
    otherWrap.hidden = !otherOn;
    if (!otherOn) otherInput.value = "";
    paintChips();
    const names = picks.map((id) => PLATFORMS.find((item) => item[0] === id)?.[1]).filter(Boolean);
    btn.textContent = names.length ? names.join(", ") : "Choose platforms";
    const otherName = otherInput.value.trim();
    const platformOk = picks.length > 0;
    const otherOk = !otherOn || OTHER_RE.test(otherName);
    const nameOk = form.product_name.value.trim().length >= 2;
    const featuresOk = form.features.value.trim().length >= 2;
    platformError.hidden = !(touched && !platformOk);
    otherError.hidden = !(touched && otherOn && !otherName);
    if (touched && otherOn && otherName && !otherOk) {
      otherError.hidden = false;
      otherError.textContent = "Enter a website name using letters, numbers, spaces, dots, or hyphens.";
    } else if (otherError) {
      otherError.textContent = "Enter the website name.";
    }
    send.disabled = !(platformOk && otherOk && nameOk && featuresOk) || send.getAttribute("aria-busy") === "true";
  }

  function open(yes) {
    panel.hidden = !yes;
    btn.setAttribute("aria-expanded", yes ? "true" : "false");
    if (yes) panel.querySelector("input")?.focus();
  }

  btn.addEventListener("click", () => open(panel.hidden));
  btn.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" || event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      open(true);
    }
  });
  panel.addEventListener("keydown", (event) => {
    const boxes = [...panel.querySelectorAll("input")];
    const index = boxes.indexOf(document.activeElement);
    if (event.key === "Escape") {
      open(false);
      btn.focus();
    } else if (event.key === "ArrowDown" && index >= 0) {
      event.preventDefault();
      boxes[Math.min(boxes.length - 1, index + 1)].focus();
    } else if (event.key === "ArrowUp" && index >= 0) {
      event.preventDefault();
      boxes[Math.max(0, index - 1)].focus();
    }
  });
  panel.addEventListener("change", (event) => {
    touched = true;
    if (event.target?.value === "other" && event.target.checked) {
      otherWrap.hidden = false;
      otherInput.focus();
    }
    sync();
  });
  document.addEventListener("click", (event) => {
    if (!document.getElementById("platform-field").contains(event.target)) {
      if (!panel.hidden) touched = true;
      open(false);
      sync();
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !panel.hidden) {
      touched = true;
      open(false);
      sync();
    }
  });
  form.addEventListener("input", () => { touched = true; sync(); });

  function upload(file) {
    return new Promise((resolve, reject) => {
      const body = new FormData();
      body.append("image", file, file.name || "photo.jpg");
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `${window.VELA_API_BASE()}/api/me/upload`);
      const token = R.token();
      if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
      xhr.upload.onprogress = (event) => {
        if (!event.lengthComputable || !progress) return;
        progress.hidden = false;
        progress.querySelector("i").style.width = `${Math.round((event.loaded / event.total) * 100)}%`;
      };
      xhr.onload = () => {
        progress.hidden = true;
        let data = {};
        try { data = JSON.parse(xhr.responseText || "{}"); } catch { /* empty */ }
        if (xhr.status >= 200 && xhr.status < 300) resolve(data.url);
        else reject(new Error(data.error || "Could not upload that photo."));
      };
      xhr.onerror = () => reject(new Error("Could not upload that photo."));
      progress.hidden = false;
      xhr.send(body);
    });
  }

  fileInput?.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    uploadedUrl = "";
    if (!file) return;
    const stop = R.busy(fileInput.closest(".field")?.querySelector("button") || send, "Uploading photo...");
    try {
      uploadedUrl = await upload(file);
      R.toast("Photo added.");
    } catch (err) {
      R.toast(err.message, "error");
      fileInput.value = "";
    } finally {
      stop({ disabled: send.disabled });
      sync();
    }
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    touched = true;
    sync();
    if (send.disabled) return;
    if (!R.token()) {
      location.href = `/login?next=${encodeURIComponent("/consult")}`;
      return;
    }
    const stop = R.busy(send, "Sending...");
    try {
      const picks = selected();
      const payload = {
        product_name: form.product_name.value.trim(),
        features: form.features.value.trim(),
        budget_min: form.budget_min.value,
        budget_max: form.budget_max.value,
        notes: form.notes.value,
        platforms: picks,
        other_platform: picks.includes("other") ? otherInput.value.trim() : "",
        image_url: uploadedUrl || undefined,
      };
      await R.api("/api/me/consultations", { method: "POST", body: JSON.stringify(payload) });
      R.toast("Request sent. We'll look for it.");
      form.reset();
      uploadedUrl = "";
      touched = false;
      sync();
    } catch (err) {
      R.toast(err.message, "error");
    } finally {
      stop();
      sync();
    }
  });

  sync();
})();
