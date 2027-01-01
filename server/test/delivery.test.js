import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { productReadyHtml } from "../src/mail.js";

test("email escapes the write-up", () => {
  const html = productReadyHtml({ productName: "Kettle", writeup: "<script>x</script>\nSecond line" });
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /Second line/);
});

test("delivery: write-ups, several matches, privacy, notification", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vela-"));
  const port = 19000 + Math.floor(Math.random() * 900);
  const child = spawn("node", [new URL("../server.js", import.meta.url).pathname], { stdio: "ignore",
    env: { ...process.env, NODE_ENV: "development", DEV_EXPOSE_OTP: "1", PORT: String(port), DATA_DIR: dir, ADMIN_EMAILS: "boss@test.invalid" } });
  t.after(() => { child.kill(); fs.rmSync(dir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) { try { await fetch(`${base}/api/meta`); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  const call = async (url, body, headers = {}) => {
    const r = await fetch(base + url, { method: body ? "POST" : "GET", headers: { "content-type": "application/json", ...headers }, body: body && JSON.stringify(body) });
    const data = await r.json();
    assert.ok(r.ok, `${url} ${r.status} ${data.error}`);
    return data;
  };
  const user = async (email) => {
    const s = await call("/api/auth/signup", { email, name: "Test Person", password: "Str0ng!Passw0rd#9", consent_terms: true, consent_privacy: true });
    const v = await call("/api/auth/verify", { email, purpose: "signup", code: s.devCode });
    return { Authorization: `Bearer ${v.access_token}` };
  };
  const admin = await user("boss@test.invalid"), a = await user("a@test.invalid"), b = await user("b@test.invalid");
  await call("/api/auth/admin/passcode", { passcode: "48213" }, admin);
  const ch = await call("/api/auth/admin/challenge", { passcode: "48213" }, admin);
  admin["X-Admin-Token"] = (await call("/api/auth/admin/verify", { code: ch.devCode }, admin)).admin_token;
  const { consultation } = await call("/api/me/consultations", { product_name: "Kettle", features: "quiet", platforms: ["jumia"] }, a);
  for (const note of ["Line one\nLine two <b>x</b>", ""])
    await call(`/api/admin/consultations/${consultation.id}/deliver`, { affiliate_url: "https://example.com/k", title: "Kettle", image_url: "https://example.com/k.png", note }, admin);
  const mine = await call("/api/me/consultations", null, a);
  assert.match(JSON.stringify(mine), /Line one\\nLine two/);
  assert.equal(mine.consultations[0].results.length, 2);
  assert.equal((await call("/api/me/consultations", null, b)).consultations.length, 0);
  assert.match(JSON.stringify(await call("/api/me/notifications", null, a)), /Your product is ready.*Line one|Line one.*Your product is ready/);
  assert.doesNotMatch(JSON.stringify(await call("/api/me/notifications", null, b)), /Your product is ready/);
});
