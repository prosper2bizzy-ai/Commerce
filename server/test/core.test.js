import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { parsePlatforms, formatPlatforms } from "../src/platforms.js";

test("platform rules", () => {
  assert.deepEqual(parsePlatforms({ platforms: ["temu", "jumia", "temu"] }).platforms, ["temu", "jumia"]);
  assert.equal(parsePlatforms({ platforms: ["other"], other_platform: " AliExpress " }).other_platform, "AliExpress");
  for (const body of [{ platforms: [] }, { platforms: ["ebay"] }, { platforms: ["other"] },
    { platforms: ["other"], other_platform: "<script>x</script>" }]) assert.throws(() => parsePlatforms(body));
  assert.equal(formatPlatforms({}), "");
});

test("Ebooks is in the seed, schema and migration", () => {
  for (const f of ["../src/seed-data.js", "../../database/schema.sql", "../../database/migrations/0004_ebooks_platforms_and_writeups.sql"])
    assert.match(fs.readFileSync(new URL(f, import.meta.url), "utf8"), /ebooks/);
});

test("stream: events, no-answer, stop cancels Gemini, greeting", async (t) => {
  let mode = "ok", cancelled = false;
  const mock = http.createServer((req, res) => {
    assert.ok(req.headers["x-goog-api-key"]);
    res.writeHead(200, { "content-type": "text/event-stream" });
    const send = (x) => res.write(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: x }] } }] })}\n\n`);
    if (mode === "hang") { send("Partial answer that keeps going for a while. "); res.on("close", () => { cancelled = true; }); return; }
    send(mode === "none" ? "[[NO_ANSWER]]" : "Hello from the guide.");
    res.end();
  });
  await new Promise((r) => mock.listen(0, r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vela-"));
  const port = 18000 + Math.floor(Math.random() * 1000);
  const child = spawn("node", [new URL("../server.js", import.meta.url).pathname], {
    env: { ...process.env, NODE_ENV: "development", PORT: String(port), DATA_DIR: dir, GEMINI_API_KEY: "test",
      GEMINI_BASE_URL: `http://127.0.0.1:${mock.address().port}` }, stdio: "ignore" });
  t.after(() => { child.kill(); mock.closeAllConnections(); mock.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) { try { await fetch(`${base}/api/meta`); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  const ask = (text, signal) => fetch(`${base}/api/support/message/stream`, { method: "POST", signal,
    headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
  const ok = await (await ask("Explain the affiliate disclosure policy")).text();
  assert.match(ok, /event: status[\s\S]*event: token[\s\S]*event: done/);
  mode = "none";
  const none = await (await ask("What is the weather on Mars tonight")).text();
  assert.doesNotMatch(none, /NO_ANSWER\]\]/);
  mode = "hang";
  assert.match(await (await ask("hello")).text(), /event: done/);
  const ctrl = new AbortController();
  const res = await ask("Explain the affiliate disclosure policy again please", ctrl.signal);
  const reader = res.body.getReader();
  let seen = "";
  while (!seen.includes("event: token")) seen += new TextDecoder().decode((await reader.read()).value);
  ctrl.abort();
  await new Promise((r) => setTimeout(r, 600));
  assert.ok(cancelled, "Gemini request should be cancelled");
});
