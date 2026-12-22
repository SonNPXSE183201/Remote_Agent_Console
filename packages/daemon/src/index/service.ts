// Unified session index over Claude Code / Codex / Antigravity native files (read-only).
import { existsSync, readFileSync, watch, type FSWatcher } from "node:fs";
import { readdir, rename, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AgentKind, ChatMessage, SessionDetail, SessionSummary } from "@rac/shared";
import type { Bus, DaemonConfig, SessionIndexService } from "../context.js";
import {
  agyHome, agyStartTime, parseAgyList, parseAgyListTime, readAgyDb, runAgyList, type AgySession,
} from "./agy.js";
import { ClaudeScanner, claudeWanted, mapClaudeMessages, type RawLine, type ScanResult } from "./claude.js";
import { CodexScanner, codexWanted, mapCodexMessages } from "./codex.js";
import { linkDelegations, type ChildRef, type DelegationCall, type ParentCall } from "./delegation.js";
import { activityOf } from "./chat.js";
import { transcriptModel } from "./models.js";
import { parseLine, streamLines } from "./lines.js";
import { isSameOrUnder, iso, normPath } from "./util.js";

export interface IndexOptions {
  claudeProjectsDirs?: string[]; // default: ~/.claude/projects (+ $CLAUDE_CONFIG_DIR/projects)
  codexSessionsDir?: string; // default: $CODEX_HOME/sessions or ~/.codex/sessions
  agyHome?: string; // default: ~/.gemini/antigravity-cli
  agyList?: () => Promise<string>; // override `agy conversations list` (tests)
  agyListTtlMs?: number; // default 30 s
  pollMs?: number; // default 5000; 0 disables polling
  watch?: boolean; // default true
  maxSessions?: number; // default 3000
  windowBytes?: number; // initial detail read window, default 2 MB
  cachePath?: string; // default <dataDir>/index-cache.json
}

interface Entry {
  file: string;
  agent: "claude" | "codex";
  mtimeMs: number;
  size: number;
  full: boolean; // false = head-only scan (no message count / delegation calls yet)
  hidden: boolean; // fully scanned but no user prompt at all
  startMs?: number;
  subagentOf?: string; // native sub-agent: parent session id
  calls: DelegationCall[];
  summary: SessionSummary;
}

interface LiveState { ptyId?: string; status?: SessionSummary["status"]; accountId?: string }

const CACHE_VERSION = 3; // 3: sub-agent parents
const HEAD_BYTES = 8 * 1024 * 1024;
const LOOKAHEAD = 1024 * 1024;

function nativeIdFromFile(file: string): string {
  const base = path.basename(file, ".jsonl");
  const m = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(base);
  return (m ? m[1] : base).toLowerCase();
}

async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>): Promise<void> {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const x = items[i++]; await fn(x); }
  }));
}

export class SessionIndex implements SessionIndexService {
  readonly stats = { headScans: 0, fullScans: 0, cacheHits: 0, agyRefreshes: 0 };
  private opts: Required<Pick<IndexOptions, "agyListTtlMs" | "pollMs" | "watch" | "maxSessions" | "windowBytes">> & IndexOptions;
  private entries = new Map<string, Entry>();
  private agySessions = new Map<string, AgySession>();
  private agyStarts = new Map<string, number>();
  private agyAt = 0;
  private base = new Map<string, SessionSummary>(); // without live state
  private startMsById = new Map<string, number | undefined>();
  private subagents = new Set<string>();
  private fileById = new Map<string, string>();
  private sorted: SessionSummary[] = [];
  private live = new Map<string, LiveState>();
  private lastSent = new Map<string, string>();
  private started = false;
  private chain: Promise<void> = Promise.resolve();
  private bg?: Promise<void>;
  private watchers: FSWatcher[] = [];
  private timers: NodeJS.Timeout[] = [];
  private saveTimer?: NodeJS.Timeout;
  private debounce?: NodeJS.Timeout;
  private rebuildTimer?: NodeJS.Timeout;
  private stopped = false;

  constructor(private config: DaemonConfig, private bus: Bus, opts: IndexOptions = {}) {
    this.opts = { agyListTtlMs: 30_000, pollMs: 5000, watch: true, maxSessions: 3000, windowBytes: 2 * 1024 * 1024, ...opts };
  }

  // ---- paths ----------------------------------------------------------------

  private claudeDirs(): string[] {
    if (this.opts.claudeProjectsDirs) return this.opts.claudeProjectsDirs;
    const dirs = [path.join(os.homedir(), ".claude", "projects")];
    if (process.env.CLAUDE_CONFIG_DIR) dirs.push(path.join(process.env.CLAUDE_CONFIG_DIR, "projects"));
    return [...new Set(dirs.map((d) => path.resolve(d)))];
  }
  private codexDir(): string {
    return this.opts.codexSessionsDir ?? path.join(process.env.CODEX_HOME ?? path.join(os.homedir(), ".codex"), "sessions");
  }
  private agyDir(): string { return this.opts.agyHome ?? agyHome(); }
  private cachePath(): string { return this.opts.cachePath ?? path.join(this.config.dataDir, "index-cache.json"); }

  // ---- lifecycle ------------------------------------------------------------

  async start(): Promise<void> {
    if (this.started) return;
    this.loadCache();
    await this.refresh(true);
    this.started = true;
    if (this.opts.watch) this.startWatchers();
    if (this.opts.pollMs > 0) this.timers.push(setInterval(() => this.requestRefresh(), this.opts.pollMs).unref());
    this.bg = this.fillInBackground();
  }

  /** Resolves when the background full scan (message counts, delegation calls) is complete. */
  async settled(): Promise<void> {
    await this.chain;
    await this.bg;
  }

  async stop(): Promise<void> {
    this.stopped = true;
    for (const w of this.watchers) { try { w.close(); } catch { /* ignore */ } }
    for (const t of this.timers) clearInterval(t);
    clearTimeout(this.debounce); clearTimeout(this.rebuildTimer); clearTimeout(this.saveTimer);
    await this.chain.catch(() => {});
    await this.bg?.catch(() => {});
    await this.saveCache().catch(() => {});
  }

  private startWatchers(): void {
    const onChange = () => {
      clearTimeout(this.debounce);
      this.debounce = setTimeout(() => this.requestRefresh(), 800);
    };
    for (const dir of [...this.claudeDirs(), this.codexDir()]) {
      if (!existsSync(dir)) continue;
      try {
        const w = watch(dir, { recursive: true }, (_ev, name) => { if (!name || String(name).endsWith(".jsonl")) onChange(); });
        w.on("error", () => { /* polling still covers us */ });
        this.watchers.push(w);
      } catch { /* recursive watch unsupported: rely on polling */ }
    }
  }

  private requestRefresh(): void {
    if (this.stopped) return;
    this.refresh().catch(() => {});
  }

  // ---- discovery & scanning -------------------------------------------------

  private async discover(): Promise<{ file: string; agent: "claude" | "codex"; mtimeMs: number; size: number }[]> {
    const found: { file: string; agent: "claude" | "codex"; mtimeMs: number; size: number }[] = [];
    const add = async (file: string, agent: "claude" | "codex") => {
      try {
        const st = await stat(file);
        found.push({ file, agent, mtimeMs: st.mtimeMs, size: st.size });
      } catch { /* vanished */ }
    };
    // Claude: <projects>/<dir>/<id>.jsonl (subagent transcripts live deeper and are skipped).
    for (const root of this.claudeDirs()) {
      let projects: import("node:fs").Dirent[];
      try { projects = await readdir(root, { withFileTypes: true }); } catch { continue; }
      const tasks: Promise<void>[] = [];
      for (const p of projects) {
        if (!p.isDirectory()) continue;
        const dir = path.join(root, p.name);
        tasks.push((async () => {
          let files: string[];
          try { files = await readdir(dir); } catch { return; }
          await Promise.all(files.filter((f) => f.endsWith(".jsonl")).map((f) => add(path.join(dir, f), "claude")));
        })());
      }
      await Promise.all(tasks);
    }
    // Codex: <sessions>/YYYY/MM/DD/rollout-*.jsonl
    const walk = async (dir: string, depth: number): Promise<void> => {
      let items: import("node:fs").Dirent[];
      try { items = await readdir(dir, { withFileTypes: true }); } catch { return; }
      const tasks: Promise<void>[] = [];
      for (const it of items) {
        const full = path.join(dir, it.name);
        if (it.isDirectory() && depth < 4) tasks.push(walk(full, depth + 1));
        else if (it.isFile() && it.name.startsWith("rollout-") && it.name.endsWith(".jsonl")) tasks.push(add(full, "codex"));
      }
      await Promise.all(tasks);
    };
    await walk(this.codexDir(), 0);
    // Profiles junctioned to the same dir show up twice: dedupe by native id, newest wins.
    const byId = new Map<string, (typeof found)[number]>();
    for (const f of found) {
      const key = `${f.agent}:${nativeIdFromFile(f.file)}`;
      const prev = byId.get(key);
      if (!prev || f.mtimeMs > prev.mtimeMs) byId.set(key, f);
    }
    return [...byId.values()];
  }

  private async scanFile(f: { file: string; agent: "claude" | "codex"; mtimeMs: number; size: number }, headOnly: boolean): Promise<Entry> {
    const id = nativeIdFromFile(f.file);
    const sc = f.agent === "claude" ? new ClaudeScanner(id, headOnly) : new CodexScanner(id, headOnly);
    if (headOnly) this.stats.headScans++; else this.stats.fullScans++;
    try {
      await streamLines(f.file, (b) => sc.push(b), { end: headOnly ? HEAD_BYTES : undefined });
    } catch { /* unreadable / vanished: use what we have */ }
    return this.entryFrom(f, sc.finish(), !headOnly);
  }

  private entryFrom(f: { file: string; agent: "claude" | "codex"; mtimeMs: number; size: number }, r: ScanResult, full: boolean): Entry {
    const title = r.title ?? r.altTitle;
    const summary: SessionSummary = {
      id: `${f.agent}:${r.nativeId}`,
      agent: f.agent,
      nativeId: r.nativeId,
      title: title ?? "(chưa có tiêu đề)",
      projectPath: r.cwd,
      status: r.lastError ? "error" : "done",
      live: false,
      startedAt: r.startedAt != null ? iso(r.startedAt) : undefined,
      updatedAt: iso(f.mtimeMs),
      messageCount: full ? r.messageCount : undefined,
      branch: r.branch,
      model: r.model,
    };
    const subagentOf = r.parentNativeId ? `${f.agent}:${r.parentNativeId}` : undefined;
    return { ...f, full, hidden: full && !title, startMs: r.startedAt, subagentOf, calls: r.calls, summary };
  }

  /** Re-discovers files and rescans only what changed. Serialized. */
  refresh(initial = false): Promise<void> {
    const run = async () => {
      if (this.stopped) return;
      const files = (await this.discover()).sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, this.opts.maxSessions);
      const keep = new Set(files.map((f) => f.file));
      for (const k of [...this.entries.keys()]) if (!keep.has(k)) this.entries.delete(k);
      const changed = files.filter((f) => {
        const e = this.entries.get(f.file);
        return !e || e.mtimeMs !== f.mtimeMs || e.size !== f.size;
      });
      this.stats.cacheHits += files.length - changed.length;
      await pool(changed, 8, async (f) => {
        const e = await this.scanFile(f, initial && !this.started);
        this.entries.set(f.file, e);
      });
      await this.refreshAgy(false);
      this.rebuild(!this.started);
      if (changed.length) this.saveSoon();
    };
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => {});
    return p;
  }

  private async fillInBackground(): Promise<void> {
    const todo = [...this.entries.values()].filter((e) => !e.full).sort((a, b) => b.mtimeMs - a.mtimeMs);
    if (!todo.length) return;
    let n = 0;
    await pool(todo, 2, async (e) => {
      if (this.stopped) return;
      const cur = this.entries.get(e.file);
      if (cur !== e) return;
      const ne = await this.scanFile(e, false);
      if (this.entries.get(e.file) === e) this.entries.set(e.file, ne);
      if (++n % 25 === 0) this.rebuildSoon();
    });
    this.rebuild(true);
    this.saveSoon();
  }

  private rebuildSoon(): void {
    if (this.rebuildTimer) return;
    this.rebuildTimer = setTimeout(() => { this.rebuildTimer = undefined; this.rebuild(true); }, 300);
    this.rebuildTimer.unref?.();
  }

  // ---- agy ------------------------------------------------------------------

  private async refreshAgy(force: boolean): Promise<void> {
    if (!force && Date.now() - this.agyAt < this.opts.agyListTtlMs) return;
    this.agyAt = Date.now();
    this.stats.agyRefreshes++;
    const home = this.agyDir();
    const [listOut, dbRows] = await Promise.all([
      (this.opts.agyList ?? (() => runAgyList()))().catch(() => ""),
      Promise.resolve().then(() => readAgyDb(home)).catch(() => [] as AgySession[]),
    ]);
    const map = new Map<string, AgySession>();
    for (const r of dbRows) map.set(r.nativeId, r);
    for (const row of parseAgyList(listOut)) {
      const cur = map.get(row.id);
      const listTitle = row.title.replace(/…$/, "").trim();
      if (cur) {
        if (!cur.title && listTitle) cur.title = listTitle;
        cur.updatedAt = Math.max(cur.updatedAt, parseAgyListTime(row.modified) || 0);
      } else {
        map.set(row.id, { nativeId: row.id, title: listTitle, updatedAt: parseAgyListTime(row.modified) || Date.now() });
      }
    }
    for (const id of map.keys()) {
      if (!this.agyStarts.has(id)) {
        const t = agyStartTime(home, id);
        if (t != null) this.agyStarts.set(id, t);
      }
    }
    this.agySessions = map;
  }

  // ---- merged view ----------------------------------------------------------

  private rebuild(silent: boolean): void {
    const base = new Map<string, SessionSummary>();
    const startMs = new Map<string, number | undefined>();
    const fileById = new Map<string, string>();
    const subagents = new Set<string>();
    for (const e of this.entries.values()) {
      if (e.subagentOf) subagents.add(e.summary.id);
      if (e.hidden) continue;
      const prev = base.get(e.summary.id);
      if (prev && prev.updatedAt >= e.summary.updatedAt) continue;
      base.set(e.summary.id, { ...e.summary });
      startMs.set(e.summary.id, e.startMs);
      fileById.set(e.summary.id, e.file);
    }
    for (const a of this.agySessions.values()) {
      const id = `agy:${a.nativeId}`;
      const st = this.agyStarts.get(a.nativeId) ?? a.startedAt;
      base.set(id, {
        id, agent: "agy", nativeId: a.nativeId,
        title: a.title || "(chưa có tiêu đề)",
        projectPath: a.cwd, status: "done", live: false,
        startedAt: st != null ? iso(st) : undefined,
        updatedAt: iso(a.updatedAt),
        messageCount: a.steps,
      });
      startMs.set(id, st);
    }
    // Cap to the newest N overall.
    let sorted = [...base.values()].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
    if (sorted.length > this.opts.maxSessions) {
      for (const s of sorted.slice(this.opts.maxSessions)) { base.delete(s.id); startMs.delete(s.id); fileById.delete(s.id); }
      sorted = sorted.slice(0, this.opts.maxSessions);
    }
    // Delegation: native parents first (agy, Codex sub-agents), then call-window matching.
    for (const e of this.entries.values()) {
      const s = base.get(e.summary.id);
      if (s && e.subagentOf && base.has(e.subagentOf) && fileById.get(s.id) === e.file) s.parentSessionId = e.subagentOf;
    }
    for (const a of this.agySessions.values()) {
      const s = base.get(`agy:${a.nativeId}`);
      if (s && a.parentNativeId && base.has(`agy:${a.parentNativeId}`)) s.parentSessionId = `agy:${a.parentNativeId}`;
    }
    const children: ChildRef[] = sorted
      .filter((s) => !s.parentSessionId)
      .map((s) => ({ id: s.id, agent: s.agent, cwd: s.projectPath, startMs: startMs.get(s.id) }));
    const calls: ParentCall[] = [];
    for (const e of this.entries.values()) {
      if (e.hidden || !base.has(e.summary.id) || fileById.get(e.summary.id) !== e.file) continue;
      for (const c of e.calls) calls.push({ ...c, parentId: e.summary.id, parentStartMs: e.startMs });
    }
    for (const [childId, parentId] of linkDelegations(children, calls)) base.get(childId)!.parentSessionId = parentId;

    this.base = base;
    this.startMsById = startMs;
    this.subagents = subagents;
    this.fileById = fileById;
    this.sorted = sorted.map((s) => base.get(s.id)!);
    for (const id of base.keys()) this.emitIfChanged(id, silent);
    for (const id of [...this.lastSent.keys()]) if (!base.has(id)) this.lastSent.delete(id);
  }

  private view(id: string): SessionSummary | undefined {
    const b = this.base.get(id);
    if (!b) return undefined;
    const l = this.live.get(id);
    if (!l) return b;
    return { ...b, live: true, status: l.status ?? "running", ptyId: l.ptyId, accountId: l.accountId ?? b.accountId };
  }

  private emitIfChanged(id: string, silent: boolean): void {
    const s = this.view(id);
    if (!s) return;
    const j = JSON.stringify(s);
    if (this.lastSent.get(id) === j) return;
    this.lastSent.set(id, j);
    if (!silent && this.started) this.bus.broadcast({ type: "session", session: s });
  }

  // ---- SessionIndexService --------------------------------------------------

  async list(filter: { projectPath?: string; agent?: AgentKind; status?: string; q?: string; limit?: number }): Promise<SessionSummary[]> {
    const q = filter.q?.trim().toLowerCase();
    const limit = Math.max(1, Math.min(filter.limit ?? 200, 5000));
    const out: SessionSummary[] = [];
    for (const b of this.sorted) {
      if (filter.agent && b.agent !== filter.agent) continue;
      if (filter.projectPath && !isSameOrUnder(b.projectPath, filter.projectPath)) continue;
      const s = this.view(b.id)!;
      if (filter.status && s.status !== filter.status) continue;
      if (q && !(s.title.toLowerCase().includes(q) || (s.projectPath ?? "").toLowerCase().includes(q))) continue;
      out.push(s);
      if (out.length >= limit) break;
    }
    return out;
  }

  chatSource(id: string) {
    const file = this.fileById.get(id);
    const agent = this.entries.get(file ?? "")?.agent;
    return file && agent ? { file, agent } : undefined;
  }

  async detail(id: string, opts: { before?: string; limit?: number } = {}): Promise<SessionDetail | undefined> {
    const summary = this.view(id);
    if (!summary) return undefined;
    const limit = Math.max(1, Math.min(opts.limit ?? 80, 500));
    if (summary.agent === "agy") {
      const a = this.agySessions.get(summary.nativeId);
      const messages: ChatMessage[] = [];
      const first = a?.preview || summary.title;
      if (first) messages.push({ id: "agy0", role: "user", text: first, at: summary.startedAt });
      messages.push({ id: "agy1", role: "system", text: "Xem lịch sử đầy đủ trong Terminal", at: summary.updatedAt });
      return { ...summary, messages: opts.before ? [] : messages, hasMore: false };
    }
    const file = this.fileById.get(id);
    if (!file) return { ...summary, messages: [], hasMore: false };
    const page = await this.readPage(file, summary.agent, opts.before, limit);
    return { ...summary, ...page, model: page.model ?? summary.model, activity: summary.live ? undefined : page.activity };
  }

  async recentMessages(id: string, n: number): Promise<ChatMessage[]> {
    return (await this.detail(id, { limit: n }))?.messages ?? [];
  }

  private async readPage(file: string, agent: AgentKind, before: string | undefined, limit: number): Promise<Pick<SessionDetail, "messages" | "hasMore" | "model" | "cursor" | "activity">> {
    const keyOf = (id: string) => { const m = /^o(\d+)\.(\d+)$/.exec(id); return m ? Number(m[1]) * 1000 + Number(m[2]) : undefined; };
    let size: number;
    try { size = (await stat(file)).size; } catch { return { messages: [], hasMore: false }; }
    let endLimit = size;
    let beforeKey: number | undefined;
    if (before) {
      beforeKey = keyOf(before);
      const m = /^o(\d+)\./.exec(before);
      if (beforeKey != null && m) endLimit = Math.min(size, Number(m[1]) + LOOKAHEAD);
    }
    const wanted = agent === "claude" ? claudeWanted : codexWanted;
    const map = agent === "claude" ? mapClaudeMessages : mapCodexMessages;
    let win = this.opts.windowBytes;
    for (;;) {
      const start = Math.max(0, endLimit - win);
      const lines: RawLine[] = [];
      let model: string | undefined;
      let activity: SessionDetail["activity"];
      const cursor = await streamLines(file, (buf, offset) => {
        const message = wanted(buf);
        if (!message && !/"type":"(turn_context|event_msg|system)"/.test(buf.toString("latin1", 0, 160))) return;
        const obj = parseLine(buf);
        model = transcriptModel(obj) ?? model;
        if (!before && obj?.timestamp && Date.now() - Date.parse(obj.timestamp) < 300_000) {
          activity = activityOf(obj) ?? activity;
        }
        if (message && obj) lines.push({ offset, obj });
      }, { start, end: endLimit, dropFirstPartial: true });
      let msgs = map(lines);
      if (beforeKey != null) msgs = msgs.filter((m) => (keyOf(m.id) ?? 0) < beforeKey!);
      if (msgs.length > limit || start === 0) {
        return { cursor, model, activity, messages: msgs.slice(-limit), hasMore: start > 0 || msgs.length > limit };
      }
      win *= 4;
    }
  }

  setLive(id: string, live: LiveState | null): void {
    if (live === null) this.live.delete(id);
    else this.live.set(id, { ...this.live.get(id), ...live });
    if (live === null) {
      // History status after a PTY ends: "done" (the base summary already is).
    }
    this.emitIfChanged(id, false);
  }

  async findNewSession(agent: AgentKind, cwd: string, since: Date): Promise<SessionSummary | undefined> {
    if (agent === "agy") {
      this.chain = this.chain.then(async () => { await this.refreshAgy(true); this.rebuild(false); }).catch(() => {});
      await this.chain;
    } else {
      await this.refresh();
    }
    const want = normPath(cwd);
    const minStart = since.getTime() - 5000;
    let best: { s: SessionSummary; t: number } | undefined;
    for (const b of this.sorted) {
      if (b.agent !== agent || !b.projectPath || normPath(b.projectPath) !== want) continue;
      // A PTY runs the top-level thread; its sub-agents start moments later in the same folder.
      if (this.subagents.has(b.id)) continue;
      const t = this.startMsById.get(b.id) ?? Date.parse(b.startedAt ?? b.updatedAt);
      if (t < minStart) continue;
      if (!best || t > best.t) best = { s: this.view(b.id)!, t };
    }
    return best?.s;
  }

  // ---- cache ----------------------------------------------------------------

  private loadCache(): void {
    try {
      const j = JSON.parse(readFileSync(this.cachePath(), "utf8"));
      if (j?.version !== CACHE_VERSION || typeof j.entries !== "object") return;
      for (const [file, e] of Object.entries<any>(j.entries)) {
        if (e && typeof e.mtimeMs === "number" && e.summary) this.entries.set(file, { ...e, file });
      }
    } catch { /* no/invalid cache: cold start */ }
  }

  private saveSoon(): void {
    if (this.saveTimer || this.stopped) return;
    this.saveTimer = setTimeout(() => { this.saveTimer = undefined; this.saveCache().catch(() => {}); }, 1500);
    this.saveTimer.unref?.();
  }

  async saveCache(): Promise<void> {
    const entries: Record<string, Omit<Entry, "file">> = {};
    for (const [file, e] of this.entries) { const { file: _f, ...rest } = e; entries[file] = rest; }
    const p = this.cachePath();
    const tmp = `${p}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify({ version: CACHE_VERSION, entries }));
    await rename(tmp, p);
  }
}

export function createSessionIndex(config: DaemonConfig, bus: Bus, opts?: IndexOptions): SessionIndex {
  return new SessionIndex(config, bus, opts);
}
