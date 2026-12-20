import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { Account, AgentInfo, AgentKind } from "@rac/shared";
import type { AccountsService, Bus, Ctx, DaemonConfig, RegisterRoutes } from "../context.js";

const execFileAsync = promisify(execFile);
type ExecRunner = (file: string, args: string[], options: { timeout: number; windowsHide: boolean }) => Promise<{ stdout: string; stderr: string }>;
export type AccountsOptions = { homeDir?: string; now?: () => number; exec?: ExecRunner };
type StoredProfile = { agent: AgentKind; profile: string; priority: number; configDir: string; quotaExhausted?: boolean; resetsAt?: string; id?: string };
type AgentRecord = { binPath: string; version?: string };
const display: Record<AgentKind, string> = { claude: "Claude", codex: "Codex", agy: "Agy" };

function bad(message: string): Error & { statusCode: number } { return Object.assign(new Error(message), { statusCode: 400 }); }
function mask(email?: unknown): string | undefined {
  if (typeof email !== "string" || !email.includes("@")) return undefined;
  const [name, domain] = email.split("@", 2);
  return `${name.slice(0, 1)}***@${domain}`;
}
function safeJson(file: string): any { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return undefined; } }
function decodeJwt(token: unknown): any {
  if (typeof token !== "string") return undefined;
  try { const middle = token.split(".")[1]; return middle ? JSON.parse(Buffer.from(middle, "base64url").toString("utf8")) : undefined; } catch { return undefined; }
}
export function parseAgyUsage(text: string): { loggedIn: boolean; email?: string; usagePct?: number } {
  const lower = text.toLowerCase();
  const email = text.match(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/)?.[0];
  // agy 1.6 prints a table: "<model group>\t<Weekly|Five Hour> Limit Remaining\t<N>%|disabled\t<reset>".
  const remaining = [...text.matchAll(/limit remaining\s+(\d{1,3}(?:\.\d+)?)\s*%/gi)].map((m) => Number(m[1]));
  let pct: number | undefined;
  // Agy has separate quotas per model group (Gemini vs Claude/GPT); the account stays usable while any group has room.
  if (remaining.length) pct = 100 - Math.max(...remaining);
  else { const m = text.match(/(?:used|usage|quota)[^\d%]{0,30}(\d{1,3}(?:\.\d+)?)\s*%/i)?.[1] ?? text.match(/(\d{1,3}(?:\.\d+)?)\s*%/)?.[1]; pct = m === undefined ? undefined : Number(m); }
  const notLogged = /not logged in|not signed in|please log in|unauthenticated|agy login/i.test(lower);
  const loggedIn = !notLogged && (!!email || remaining.length > 0 || /account|quota|usage|signed in|logged in|limit/i.test(lower));
  return { loggedIn, email: mask(email), usagePct: pct === undefined ? undefined : Math.max(0, Math.min(100, pct)) };
}

export function createAccountsService(config: DaemonConfig, bus: Bus, options: AccountsOptions = {}): AccountsService {
  const now = options.now ?? Date.now;
  const run = options.exec ?? (execFileAsync as unknown as ExecRunner);
  const file = path.join(config.dataDir, "accounts.json");
  const agentCache = new Map<AgentKind, AgentRecord | undefined>();
  let agentsAt = 0;
  let accountsCache: Account[] | undefined;
  let refreshing: Promise<Account[]> | undefined;
  let accountsAt = 0;
  const usageCache = new Map<string, { at: number; value?: number; reset?: string }>();
  const homeDir = options.homeDir ?? os.homedir();
  const homes: Record<AgentKind, string> = { claude: path.join(homeDir, ".claude"), codex: path.join(homeDir, ".codex"), agy: path.join(homeDir, ".agy") };
  const readStored = (): StoredProfile[] => {
    try { const value = JSON.parse(fs.readFileSync(file, "utf8")); return Array.isArray(value) ? value : []; } catch { return []; }
  };
  const save = (rows: StoredProfile[]) => { fs.mkdirSync(config.dataDir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(rows, null, 2), "utf8"); accountsCache = undefined; };
  let discovering: Promise<Map<AgentKind, AgentRecord | undefined>> | undefined;
  async function probeAgents(): Promise<Map<AgentKind, AgentRecord | undefined>> {
    const found = new Map<AgentKind, AgentRecord | undefined>();
    await Promise.all((["claude", "codex", "agy"] as AgentKind[]).map(async (agent) => {
      try {
        const { stdout } = await run("where.exe", [agent], { timeout: 5000, windowsHide: true });
        const matches = stdout.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
        const binPath = matches.find(x => x.toLowerCase().endsWith(".exe")) ?? matches.find(x => x.toLowerCase().endsWith(".cmd")) ?? matches[0];
        if (!binPath) { found.set(agent, undefined); return; }
        let version: string | undefined;
        try { const result = await run(binPath, ["--version"], { timeout: 5000, windowsHide: true }); version = `${result.stdout}${result.stderr}`.trim().split(/\r?\n/)[0] || undefined; } catch { /* version is optional */ }
        found.set(agent, { binPath, version });
      } catch { found.set(agent, undefined); }
    }));
    return found;
  }
  /** Stale-while-revalidate; the map is swapped atomically so concurrent readers never see a half-filled cache. */
  async function discover(): Promise<Map<AgentKind, AgentRecord | undefined>> {
    if (now() - agentsAt < 60_000 && agentCache.size) return agentCache;
    const fresh = (discovering ??= probeAgents().then((found) => {
      agentCache.clear(); for (const [k, v] of found) agentCache.set(k, v); agentsAt = now(); return agentCache;
    }).finally(() => { discovering = undefined; }));
    if (agentCache.size) { fresh.catch(() => {}); return agentCache; }
    return fresh;
  }
  async function status(row: StoredProfile): Promise<Omit<Account, "id" | "agent" | "profile" | "label" | "configDir" | "priority">> {
    let loggedIn = false, email: string | undefined, plan: string | undefined, usagePct: number | undefined;
    let resetsAt: string | undefined;
    const home = row.configDir;
    if (row.agent === "claude") {
      const data = safeJson(path.join(home, ".claude.json"));
      const oauth = data?.oauthAccount;
      loggedIn = fs.existsSync(path.join(home, ".credentials.json")) || !!oauth;
      email = mask(oauth?.emailAddress);
      plan = oauth?.organizationName ?? oauth?.plan ?? oauth?.subscriptionType;
    } else if (row.agent === "codex") {
      const auth = safeJson(path.join(home, "auth.json"));
      const tokens = auth?.tokens;
      loggedIn = !!(tokens?.access_token || tokens?.refresh_token || auth?.access_token || auth?.refresh_token);
      const claims = decodeJwt(tokens?.id_token ?? auth?.id_token);
      email = mask(claims?.email);
      plan = claims?.["https://api.openai.com/auth"]?.chatgpt_plan_type ?? claims?.chatgpt_plan_type;
      const cached = usageCache.get(row.id!);
      if (cached && now() - cached.at < 30_000) { usagePct = cached.value; resetsAt = cached.reset; }
      else {
        const latest: { file: string; mtime: number }[] = [];
        const walk = (dir: string, depth: number) => { if (depth > 5) return; try { for (const ent of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, ent.name); if (ent.isDirectory()) walk(p, depth + 1); else if (/rollout-.*\.jsonl$/i.test(ent.name)) { try { latest.push({ file: p, mtime: fs.statSync(p).mtimeMs }); } catch { /* raced */ } } } } catch { /* absent */ } };
        walk(path.join(home, "sessions"), 0);
        latest.sort((a, b) => b.mtime - a.mtime);
        for (const item of latest.slice(0, 4)) {
          try {
            const fd = fs.openSync(item.file, "r"); const size = fs.fstatSync(fd).size; const length = Math.min(size, 256 * 1024); const buf = Buffer.alloc(length); fs.readSync(fd, buf, 0, length, size - length); fs.closeSync(fd);
            for (const line of buf.toString("utf8").split(/\r?\n/).reverse()) {
              let obj: any; try { obj = JSON.parse(line); } catch { continue; }
              const event = obj?.payload ?? obj;
              const rate = event?.rate_limits?.primary ?? event?.token_count?.rate_limits?.primary;
              const used = rate?.used_percent;
              if (typeof used === "number") { usagePct = used; const reset = rate.resets_at ?? rate.reset_at; if (typeof reset === "string") resetsAt = reset; else if (typeof rate.resets_in_seconds === "number") resetsAt = new Date(now() + rate.resets_in_seconds * 1000).toISOString(); break; }
            }
          } catch { /* unreadable or rotated */ }
          if (usagePct !== undefined) break;
        }
        usageCache.set(row.id!, { at: now(), value: usagePct, reset: resetsAt });
      }
    } else {
      const found = (await discover()).get("agy");
      if (found) try { const { stdout, stderr } = await run(found.binPath, ["usage"], { timeout: 10_000, windowsHide: true }); const parsed = parseAgyUsage(`${stdout}\n${stderr}`); loggedIn = parsed.loggedIn; email = parsed.email; usagePct = parsed.usagePct; } catch (e: any) { const parsed = parseAgyUsage(String(e?.stdout ?? "") + String(e?.stderr ?? "")); loggedIn = parsed.loggedIn; email = parsed.email; usagePct = parsed.usagePct; }
    }
    const exhausted = row.quotaExhausted && (!row.resetsAt || Date.parse(row.resetsAt) > now());
    return { loggedIn, email, plan: plan ? String(plan) : undefined, usagePct, quotaExhausted: exhausted || undefined, resetsAt: exhausted ? row.resetsAt : resetsAt };
  }
  async function build(row: StoredProfile): Promise<Account> {
    const profileTitle = row.profile === "default" ? "Mặc định" : row.profile.charAt(0).toUpperCase() + row.profile.slice(1);
    const result = { id: `${row.agent}:${row.profile}`, agent: row.agent, profile: row.profile, label: `${display[row.agent]} · ${profileTitle}`, configDir: row.configDir, priority: row.priority, ...await status({ ...row, id: `${row.agent}:${row.profile}` }) };
    return result;
  }
  return {
    async agents(): Promise<AgentInfo[]> { const found = await discover(); return (["claude", "codex", "agy"] as AgentKind[]).map(agent => ({ agent, installed: !!found.get(agent), ...found.get(agent) })); },
    async list(): Promise<Account[]> {
      // Stale-while-revalidate: probing (`agy usage`, `where.exe`) can take seconds; never block a request on it once we have data.
      if (accountsCache && Date.now() - accountsAt < 30_000) return accountsCache;
      const fresh = (refreshing ??= (async () => {
        try {
          const installed = await discover(); const rows = readStored();
          for (const agent of ["claude", "codex", "agy"] as AgentKind[]) if (installed.get(agent) && !rows.some(r => r.agent === agent && r.profile === "default")) rows.push({ agent, profile: "default", priority: rows.length, configDir: homes[agent] });
          accountsCache = await Promise.all(rows.map(build)); accountsAt = Date.now(); return accountsCache;
        } finally { refreshing = undefined; }
      })());
      if (accountsCache) { fresh.catch(() => {}); return accountsCache; }
      return fresh;
    },
    async get(id) { return (await this.list()).find(a => a.id === id); },
    async defaultFor(agent) { return (await this.list()).filter(a => a.agent === agent && a.loggedIn && !a.quotaExhausted).sort((a, b) => a.priority - b.priority)[0]; },
    async nextAvailable(agent, exceptId) { return (await this.list()).filter(a => a.agent === agent && a.id !== exceptId && a.loggedIn && !a.quotaExhausted).sort((a, b) => a.priority - b.priority)[0]; },
    async launchSpec(accountId, agent) {
      const found = (await discover()).get(agent); if (!found) throw bad(`${display[agent]} CLI is not installed`);
      const account = accountId ? await this.get(accountId) : (await this.list()).find(a => a.agent === agent && a.profile === "default");
      if (accountId && (!account || account.agent !== agent)) throw bad("Account does not match the requested agent");
      const env: Record<string, string> = {};
      if (account && account.profile !== "default") { if (agent === "claude") env.CLAUDE_CONFIG_DIR = account.configDir; if (agent === "codex") env.CODEX_HOME = account.configDir; }
      return { command: found.binPath, args: [], env };
    },
    async create(agent, profile) {
      if (agent === "agy") throw bad("Agy currently supports one account because it has no documented profile directory setting");
      if (!profile || profile === "default" || !/^[\w-]{1,40}$/.test(profile)) throw bad("Profile must be a name of 1–40 letters, numbers, underscores, or hyphens");
      const found = (await discover()).get(agent); if (!found) throw bad(`${display[agent]} CLI is not installed`);
      const rows = readStored(); const id = `${agent}:${profile}`;
      if (rows.some(r => r.agent === agent && r.profile.toLowerCase() === profile.toLowerCase())) throw bad("Profile already exists");
      const dir = path.join(config.dataDir, "profiles", agent, profile); fs.mkdirSync(dir, { recursive: true });
      const shared = path.join(homes[agent], agent === "claude" ? "projects" : "sessions");
      try { if (!fs.existsSync(path.join(dir, path.basename(shared))) && fs.existsSync(shared)) fs.symlinkSync(shared, path.join(dir, path.basename(shared)), "junction"); } catch { /* junction can be unavailable in restricted environments */ }
      const prefs = agent === "claude" ? "settings.json" : "config.toml";
      try { const source = path.join(homes[agent], prefs); if (fs.existsSync(source) && !fs.existsSync(path.join(dir, prefs))) fs.copyFileSync(source, path.join(dir, prefs)); } catch { /* best effort */ }
      const row: StoredProfile = { agent, profile, priority: rows.filter(r => r.agent === agent).length, configDir: dir }; rows.push(row); save(rows); return (await this.get(id))!;
    },
    async update(id, patch) { const rows = readStored(); let row = rows.find(r => `${r.agent}:${r.profile}` === id); if (!row && id.endsWith(":default")) { const agent = id.slice(0, -8) as AgentKind; row = { agent, profile: "default", priority: rows.length, configDir: homes[agent] }; rows.push(row); } if (!row) throw bad("Account not found"); if (patch.priority !== undefined) { if (!Number.isFinite(patch.priority)) throw bad("priority must be a number"); row.priority = patch.priority; } save(rows); return (await this.get(id))!; },
    async markExhausted(id, resetsAt) { const rows = readStored(); let row = rows.find(r => `${r.agent}:${r.profile}` === id); if (!row && id.endsWith(":default")) { const agent = id.slice(0, -8) as AgentKind; row = { agent, profile: "default", priority: rows.length, configDir: homes[agent] }; rows.push(row); } if (!row) return; row.quotaExhausted = true; row.resetsAt = resetsAt ?? new Date(now() + 5 * 60 * 60 * 1000).toISOString(); save(rows); const account = await this.get(id); if (account) bus.broadcast({ type: "account", account }); },
  };
}

export const registerAccountRoutes: RegisterRoutes = (app, ctx: Ctx) => {
  app.get("/api/agents", async () => ctx.accounts.agents());
  app.get("/api/accounts", async () => ctx.accounts.list());
  app.post<{ Body: { agent: AgentKind; profile: string } }>("/api/accounts", async (request, reply) => { try { const result = await ctx.accounts.create(request.body?.agent, request.body?.profile); return reply.code(201).send(result); } catch (err) { throw err; } });
  app.patch<{ Params: { id: string }; Body: { priority?: number } }>("/api/accounts/:id", async request => ctx.accounts.update(decodeURIComponent(request.params.id), request.body ?? {}));
  app.post<{ Params: { id: string } }>("/api/accounts/:id/login", async request => ctx.pty.login(decodeURIComponent(request.params.id)));
};
