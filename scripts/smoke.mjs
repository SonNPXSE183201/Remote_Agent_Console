// End-to-end smoke test against a running daemon, using the REAL CLIs with tiny prompts.
// Usage: node scripts/smoke.mjs [agents=claude,codex,agy]
// Reads URL/token from %APPDATA%\RemoteAgentConsole\config.json. Works only in D:\Remote\sandbox.
import { readFileSync, mkdirSync } from "node:fs";
import path from "node:path";

const cfg = JSON.parse(readFileSync(path.join(process.env.APPDATA, "RemoteAgentConsole", "config.json"), "utf8"));
const BASE = `http://127.0.0.1:${cfg.port}`;
const H = { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/json" };
const agents = (process.argv[2] ?? "claude,codex,agy").split(",");
const sandbox = path.resolve("sandbox", "smoke");
mkdirSync(sandbox, { recursive: true });

const call = async (method, p, body) => {
  const r = await fetch(BASE + p, { method, headers: body ? H : { Authorization: H.Authorization }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${method} ${p} -> ${r.status} ${JSON.stringify(j)}`);
  return j;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, info = "") => { results.push({ name, ok, info }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${info ? "  — " + info : ""}`); };

// WebSocket output collector
const ws = new WebSocket(`${BASE.replace("http", "ws")}/ws?token=${encodeURIComponent(cfg.token)}`);
const out = new Map(); const events = [];
ws.onmessage = (e) => { const m = JSON.parse(e.data); events.push(m.type); if (m.type === "output") out.set(m.ptyId, (out.get(m.ptyId) ?? "") + m.data); };
await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });

check("health", (await fetch(BASE + "/api/health").then((r) => r.json())).ok === true);
check("auth rejects bad token", (await fetch(BASE + "/api/overview", { headers: { Authorization: "Bearer nope" } })).status === 401);
const ag = await call("GET", "/api/agents");
check("agents detected", ag.length === 3, ag.map((a) => `${a.agent}:${a.installed ? a.version : "missing"}`).join(" "));
const accts = await call("GET", "/api/accounts");
check("accounts listed", accts.length >= 1, accts.map((a) => `${a.label}${a.loggedIn ? "" : "(chưa đăng nhập)"}`).join(", "));
const proj = await call("POST", "/api/projects", { path: sandbox });
check("sandbox project allowed", !!proj.id, proj.path);
const tree = await call("GET", `/api/fs/tree?project=${proj.id}&path=`);
check("fs tree", Array.isArray(tree));
let traversal = false; try { await call("GET", `/api/fs/file?project=${proj.id}&path=..\\..\\package.json`); } catch (e) { traversal = /40[03]/.test(String(e)); }
check("fs blocks traversal", traversal);
const sess = await call("GET", "/api/sessions?limit=5");
check("session index", Array.isArray(sess) && sess.length > 0, `${sess.length} recent`);
if (sess[0]) { const d = await call("GET", `/api/sessions/${encodeURIComponent(sess[0].id)}?limit=5`); check("session detail", Array.isArray(d.messages), `${d.messages.length} msgs`); }

for (const agent of agents) {
  const acct = accts.find((a) => a.agent === agent && a.loggedIn);
  if (!acct) { check(`${agent}: live session`, false, "no logged-in account"); continue; }
  const marker = `SMOKE-${agent.toUpperCase()}-${Date.now() % 100000}`;
  const pty = await call("POST", "/api/pty", { agent, projectPath: sandbox, accountId: acct.id, prompt: `Reply with exactly: ${marker}`, cols: 120, rows: 32 });
  ws.send(JSON.stringify({ type: "subscribe", ptyId: pty.ptyId }));
  let seen = false, linked;
  for (let i = 0; i < 90 && !seen; i++) {
    await sleep(2000);
    const text = (out.get(pty.ptyId) ?? "").replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "");
    seen = text.split(marker).length > 2; // echoed prompt + answer
    const info = (await call("GET", "/api/pty")).find((p) => p.ptyId === pty.ptyId);
    linked = info?.sessionId ?? linked;
    if (info?.status === "approval") { const ap = await call("GET", "/api/approvals"); console.log("  approval:", ap.map((a) => a.summary)); }
  }
  for (let i = 0; i < 15 && !linked; i++) { await sleep(2000); linked = (await call("GET", "/api/pty")).find((p) => p.ptyId === pty.ptyId)?.sessionId; }
  check(`${agent}: answered in PTY`, seen, marker);
  check(`${agent}: linked to indexed session`, !!linked, linked ?? "");
  if (linked) {
    const d = await call("GET", `/api/sessions/${encodeURIComponent(linked)}?limit=10`);
    check(`${agent}: chat view has reply`, d.messages.some((m) => m.text.includes(marker)), `${d.messages.length} msgs`);
  }
  const alive = (await call("GET", "/api/pty")).some((p) => p.ptyId === pty.ptyId);
  check(`${agent}: PTY still alive before stop`, alive);
  if (alive) await call("DELETE", `/api/pty/${pty.ptyId}`);
}
ws.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
