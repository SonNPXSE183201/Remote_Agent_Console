import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const w = path.win32;
const GIT_ARGS = ["-c", "core.quotepath=off", "-c", "core.fsmonitor=false", "--no-optional-locks", "--literal-pathspecs"];
const MAX_OUT = 4 * 1024 * 1024;

function git(cwd: string, args: string[], maxBuffer = MAX_OUT): Promise<string | null> {
  return new Promise((resolve) => {
    execFile("git", [...GIT_ARGS, ...args], { cwd, maxBuffer, windowsHide: true, encoding: "utf8", timeout: 15000 }, (err, stdout) => {
      if (err && (err as { code?: unknown }).code !== "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return resolve(null);
      resolve(stdout);
    });
  });
}

/** Finds `.git` (dir or file) in dir or an ancestor. */
function findDotGit(dir: string): string | undefined {
  let cur = w.resolve(dir);
  for (;;) {
    const g = w.join(cur, ".git");
    if (fs.existsSync(g)) return g;
    const parent = w.dirname(cur);
    if (parent === cur) return undefined;
    cur = parent;
  }
}

/** Current branch from .git/HEAD (supports worktrees and detached HEAD -> short sha). */
export function readBranch(dir: string): string | undefined {
  try {
    const dotGit = findDotGit(dir);
    if (!dotGit) return undefined;
    let gitDir = dotGit;
    if (fs.statSync(dotGit).isFile()) {
      const m = /^gitdir:\s*(.+?)\s*$/m.exec(fs.readFileSync(dotGit, "utf8"));
      if (!m) return undefined;
      gitDir = w.resolve(w.dirname(dotGit), m[1]!);
    }
    const head = fs.readFileSync(w.join(gitDir, "HEAD"), "utf8").trim();
    const ref = /^ref:\s*(.+)$/.exec(head);
    if (ref) return ref[1]!.replace(/^refs\/heads\//, "");
    if (/^[0-9a-f]{40,64}$/i.test(head)) return head.slice(0, 7);
    return undefined;
  } catch {
    return undefined;
  }
}

export type GitStatusChar = "M" | "A" | "D" | "?";
export interface GitStatusMap {
  files: Map<string, GitStatusChar>; // posix path relative to root (lower-cased key)
  dirs: Map<string, GitStatusChar>; // untracked dirs, key with trailing "/"
}

export function parsePorcelainZ(out: string, prefix: string): GitStatusMap {
  const files = new Map<string, GitStatusChar>();
  const dirs = new Map<string, GitStatusChar>();
  const parts = out.split("\0");
  const pre = prefix.toLowerCase();
  for (let i = 0; i < parts.length; i++) {
    const e = parts[i]!;
    if (e.length < 4) continue;
    const x = e[0]!, y = e[1]!;
    let p = e.slice(3);
    if (x === "R" || x === "C") i++; // skip original path
    let st: GitStatusChar;
    if (x === "?" && y === "?") st = "?";
    else if (x === "D" || y === "D") st = "D";
    else if (x === "A" || y === "A") st = "A";
    else st = "M";
    const lower = p.toLowerCase();
    if (pre) {
      if (!lower.startsWith(pre)) continue;
      p = p.slice(prefix.length);
    }
    if (p.endsWith("/")) dirs.set(p.toLowerCase(), st);
    else files.set(p.toLowerCase(), st);
  }
  return { files, dirs };
}

const cache = new Map<string, { at: number; value: Promise<GitStatusMap | null> }>();
const TTL = 5000;

/** null when `root` is not inside a git repo. Cached 5 s per root. */
export function gitStatus(root: string): Promise<GitStatusMap | null> {
  const key = root.toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.value;
  const value = (async () => {
    if (!findDotGit(root)) return null;
    const prefixOut = await git(root, ["rev-parse", "--show-prefix"]);
    if (prefixOut === null) return null;
    const out = await git(root, ["status", "--porcelain=v1", "-z"]);
    if (out === null) return null;
    return parsePorcelainZ(out, prefixOut.trim());
  })();
  cache.set(key, { at: Date.now(), value });
  return value;
}

export function invalidateGitCache(): void {
  cache.clear();
}

export function lookupStatus(map: GitStatusMap | null, relPosix: string): GitStatusChar | null | undefined {
  if (!map) return undefined;
  const k = relPosix.toLowerCase();
  const direct = map.files.get(k);
  if (direct) return direct;
  for (const [d, st] of map.dirs) if (k.startsWith(d)) return st;
  return null;
}

const MAX_DIFF = 512 * 1024;

/** Diff of one file vs HEAD (falls back to the index when there is no commit). Undefined when none/untracked. */
export async function gitDiff(root: string, relPosix: string, status: GitStatusChar | null | undefined): Promise<string | undefined> {
  if (status === undefined || status === null || status === "?") return undefined;
  if (!findDotGit(root)) return undefined;
  const base = ["diff", "--no-color", "--no-ext-diff", "--no-textconv"];
  let out = await git(root, [...base, "HEAD", "--", relPosix], MAX_DIFF * 2);
  if (out === null) out = await git(root, [...base, "--", relPosix], MAX_DIFF * 2);
  if (!out) return undefined;
  return out.length > MAX_DIFF ? out.slice(0, MAX_DIFF) : out;
}
