// OWNER: orchestrator. Composition root.
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./config.js";
import { Bus, type Ctx } from "./context.js";
import { createAccountsService } from "./accounts/index.js";
import { createProjectsService } from "./projects/index.js";
import { createSessionIndex } from "./index/index.js";
import { createPtyService } from "./pty/index.js";
import { buildServer } from "./server.js";

const here = path.dirname(fileURLToPath(import.meta.url));

async function main() {
  const config = loadConfig();
  config.webDist ??= path.resolve(here, "../../../apps/web/dist");
  const bus = new Bus();
  const accounts = createAccountsService(config, bus);
  const projects = createProjectsService(config, bus);
  const index = createSessionIndex(config, bus);
  const pty = createPtyService(config, bus, { accounts, index, projects });
  const ctx: Ctx = { config, bus, accounts, projects, index, pty };
  void accounts.list().catch(() => {}); // warm the account/agent probe so the first page load is instant
  await index.start();
  wireProjectStats(ctx);
  const app = await buildServer(ctx);
  const specs = config.host.split(",").map((x) => x.trim()).filter(Boolean);
  const hosts = specs.filter((h) => h !== "tailscale");
  if (!hosts.length) hosts.push("127.0.0.1");
  await app.listen({ host: hosts[0], port: config.port });
  // Fastify listens once; extra addresses (e.g. the Tailscale IP) share the same handler.
  const listenExtra = (host: string) => new Promise<http.Server>((ok, fail) => {
    const extra = http.createServer((req, res) => app.routing(req, res));
    extra.on("upgrade", (req, sock, head) => app.server.emit("upgrade", req, sock, head));
    extra.once("error", fail).listen(config.port, host, () => ok(extra));
  });
  for (const host of hosts.slice(1)) await listenExtra(host);
  if (specs.includes("tailscale")) watchTailscale(listenExtra, config.port);
  const first = hosts[0];
  // The pairing link carries the token: show it only on an interactive terminal, never in daemon.log.
  const link = process.stdout.isTTY ? `${'#'}token=${config.token}` : "  (pairing code: %APPDATA%\\RemoteAgentConsole\\config.json → token)";
  console.log(`\nRemote Agent Console daemon\n  Open: http://${first}:${config.port}/${process.stdout.isTTY ? link : ""}${process.stdout.isTTY ? "" : "\n" + link}\n  Data: ${config.dataDir}\n`);
  const shutdown = async () => { await (index as { stop?: () => Promise<void> | void }).stop?.(); for (const p of pty.list()) await pty.stop(p.ptyId).catch(() => {}); await app.close(); process.exit(0); };
  process.on("SIGINT", shutdown); process.on("SIGTERM", shutdown);
}

/** Projects need sync per-path stats; keep a snapshot refreshed from the index (debounced on session events). */
function wireProjectStats(ctx: Ctx) {
  let snapshot: { path: string; live: boolean; updatedAt: string }[] = [];
  const norm = (p: string) => p.replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();
  const refresh = async () => {
    const all = await ctx.index.list({ limit: 5000 });
    snapshot = all.filter((s) => s.projectPath).map((s) => ({ path: norm(s.projectPath!), live: s.live, updatedAt: s.updatedAt }));
  };
  let t: NodeJS.Timeout | undefined;
  ctx.bus.onBroadcast((m) => { if (m.type === "session") { clearTimeout(t); t = setTimeout(refresh, 1000); } });
  void refresh();
  ctx.projects.setStatsProvider((abs) => {
    const root = norm(abs);
    const mine = snapshot.filter((s) => s.path === root || s.path.startsWith(root + "\\"));
    const last = mine.reduce<string | undefined>((a, s) => (!a || s.updatedAt > a ? s.updatedAt : a), undefined);
    return { sessionCount: mine.length, runningCount: mine.filter((s) => s.live).length, lastActivity: last };
  });
}

/** This machine's Tailscale (100.64.0.0/10) IPv4 address, if Tailscale is connected. */
function tailscaleIp(): string | undefined {
  return Object.values(os.networkInterfaces()).flat().find((i) => {
    if (!i || i.family !== "IPv4") return false;
    const [a, b] = i.address.split(".").map(Number);
    return a === 100 && b >= 64 && b <= 127;
  })?.address;
}

/**
 * Tailscale often connects after the daemon starts (at logon) and its address can change,
 * so bind it when it appears and rebind when it changes, checking every 15 s.
 */
function watchTailscale(listen: (host: string) => Promise<http.Server>, port: number) {
  let bound: { ip: string; server: http.Server } | undefined;
  let busy = false;
  const check = async () => {
    if (busy) return;
    busy = true;
    try {
      const ip = tailscaleIp();
      if (ip === bound?.ip) return;
      if (bound) { bound.server.close(); console.log(`Tailscale address ${bound.ip} gone`); bound = undefined; }
      if (!ip) { console.warn("Tailscale address not found; waiting for Tailscale to connect"); return; }
      bound = { ip, server: await listen(ip) };
      console.log(`Listening on Tailscale: http://${ip}:${port}/`);
    } catch (e) {
      console.warn(`Tailscale bind failed: ${(e as Error).message}; retrying`);
    } finally { busy = false; }
  };
  void check();
  setInterval(check, 15_000).unref();
}

main().catch((e) => { console.error(e); process.exit(1); });
