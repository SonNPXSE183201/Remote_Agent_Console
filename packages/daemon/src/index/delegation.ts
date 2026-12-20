// Delegation detection: a Claude/Codex session that shells out to another CLI
// (`codex exec`, `agy`, `claude -p`) becomes the parent of the session that CLI
// creates. Matching is by time window + working directory.
import path from "node:path";
import type { AgentKind } from "@rac/shared";
import { normPath } from "./util.js";

/** A shell command inside a session that launches another agent CLI. */
export interface DelegationCall {
  target: AgentKind; // which CLI is launched
  start: number; // ms: when the tool call was issued
  end: number; // ms: when its result came back (or last known time)
  cwd?: string; // cwd of the calling session at that time
  cdDir?: string; // explicit -C / --cd directory, resolved against cwd
}

const BOUNDARY = String.raw`(?:^|[\s;&|(\x60"'\\/])`;
const CODEX_RE = new RegExp(String.raw`${BOUNDARY}codex(?:\.cmd|\.exe|\.ps1)?\s+(?!--version|-V\b|--help|-h\b|login|logout|mcp\b)\S`, "i");
const AGY_RE = new RegExp(String.raw`${BOUNDARY}agy(?:\.exe|\.cmd)?\s+(?!--version|--help|-h\b)\S`, "i");
const CLAUDE_RE = new RegExp(String.raw`${BOUNDARY}claude(?:\.cmd|\.exe)?\s+(?:[^|;&\n]*?\s)?(?:-p|--print)(?:\s|$|=)`, "i");
const CD_RE = /(?:^|\s)(?:-C|--cd)(?:\s+|=)(?:"([^"]+)"|'([^']+)'|(\S+))/;

/** Which agent CLIs does this shell command launch? */
export function detectTargets(cmd: string): AgentKind[] {
  const out: AgentKind[] = [];
  if (CODEX_RE.test(cmd)) out.push("codex");
  if (AGY_RE.test(cmd)) out.push("agy");
  if (CLAUDE_RE.test(cmd)) out.push("claude");
  return out;
}

/** Extracts the -C/--cd directory of a command (best effort, handles JSON-escaped backslashes). */
export function extractCdDir(cmd: string, cwd?: string): string | undefined {
  const m = cmd.match(CD_RE);
  if (!m) return undefined;
  let d = (m[1] ?? m[2] ?? m[3] ?? "").replace(/\\\\/g, "\\").replace(/\\"/g, "").replace(/[`;,)\]}"\\']+$/, "");
  if (!d) return undefined;
  if (!path.win32.isAbsolute(d) && cwd) d = path.win32.resolve(cwd, d);
  return d;
}

export function buildCalls(cmd: string, start: number, cwd: string | undefined): Omit<DelegationCall, "end">[] {
  const targets = detectTargets(cmd);
  if (!targets.length) return [];
  const cdDir = extractCdDir(cmd, cwd);
  return targets.map((target) => ({ target, start, cwd, cdDir }));
}

export interface ChildRef { id: string; agent: AgentKind; cwd?: string; startMs?: number }
export interface ParentCall extends DelegationCall { parentId: string; parentStartMs?: number }

const PRE_SLACK = 3000;
const POST_SLACK = 5000;

/** Returns childId -> parentId for children whose start falls inside a matching call window. */
export function linkDelegations(children: ChildRef[], calls: ParentCall[]): Map<string, string> {
  const out = new Map<string, string>();
  const byTarget = new Map<AgentKind, ParentCall[]>();
  for (const c of calls) {
    const arr = byTarget.get(c.target) ?? [];
    arr.push(c);
    byTarget.set(c.target, arr);
  }
  for (const child of children) {
    if (child.startMs == null || !child.cwd) continue;
    const candidates = byTarget.get(child.agent);
    if (!candidates) continue;
    const childCwd = normPath(child.cwd);
    let best: ParentCall | undefined;
    let bestDelta = Infinity;
    for (const c of candidates) {
      if (c.parentId === child.id) continue;
      if (child.startMs < c.start - PRE_SLACK || child.startMs > c.end + POST_SLACK) continue;
      if (c.parentStartMs != null && c.parentStartMs > child.startMs) continue;
      const dir = c.cdDir ?? c.cwd;
      if (!dir || normPath(dir) !== childCwd) continue;
      const delta = Math.abs(child.startMs - c.start);
      if (delta < bestDelta) { best = c; bestDelta = delta; }
    }
    if (best) out.set(child.id, best.parentId);
  }
  return out;
}
