import { createHash } from "node:crypto";
import fsp from "node:fs/promises";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { FolderEntry, Project } from "@rac/shared";
import type { Bus, DaemonConfig, ProjectsService } from "../context.js";
import { saveConfig } from "../config.js";
import { HttpError } from "./errors.js";
import { gitDiff, gitStatus, lookupStatus, readBranch } from "./git.js";
import { languageFor } from "./language.js";
import { hasNul, isInsideLexical, isUnc, normKey, parseRel, realpathNearestSync, realpathOrThrow, resolveInside } from "./paths.js";

const w = path.win32;
const MAX_FILE = 512 * 1024;
export const MAX_DOWNLOAD = 30 * 1024 * 1024;
const sensitive = /^(?:\.git|\.git-credentials|\.ssh|\.aws|\.gnupg|\.env(?:\..*)?|\.npmrc|\.netrc|\.?credentials(?:\.json)?|\.claude\.json|auth\.json|mfa\.json|devices\.json|\.?tokens?(?:\.(?:json|txt))?|mcp_oauth_tokens\.json|id_(?:rsa|ed25519|ecdsa|dsa)|.*\.(?:pem|key|pfx|p12))$/i;

function isBinary(data: Buffer) {
  const sample = data.subarray(0, 8000);
  if (sample.includes(0)) return true;
  // A binary with no NUL bytes may still contain invalid UTF-8. Ignore any
  // partial character at the boundary of the sample.
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(sample, { stream: true });
    return false;
  } catch { return true; }
}

/** Check the requested name and the resolved target (including junctions) on every read. */
export async function readProjectFile(root: string, path: string, preview = false) {
  if (parseRel(path).some(s => sensitive.test(s))) throw new HttpError(403, "protected file");
  const resolved = await resolveInside(root, path);
  if (!resolved.rel) throw new HttpError(400, "not a file");
  if (resolved.abs.split(/[\\/]/).some(s => sensitive.test(s))) throw new HttpError(403, "protected file");
  if (!(await fsp.stat(resolved.abs)).isFile()) throw new HttpError(400, "not a regular file");
  const fh = await fsp.open(resolved.abs, "r").catch(() => { throw new HttpError(403, "access denied"); });
  try {
    const { size } = await fh.stat();
    if (!preview && size > MAX_DOWNLOAD) throw new HttpError(413, "file too large");
    const buffer = Buffer.alloc(preview ? Math.min(MAX_FILE, size) : size);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await fh.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    return { ...resolved, data: buffer.subarray(0, offset), truncated: offset < size };
  } finally {
    await fh.close();
  }
}
const HIDDEN_DIRS = new Set(["$recycle.bin", "system volume information", "recovery", "config.msi", "$winreagent", "$windows.~bt", "$windows.~ws", "documents and settings"]);

type Stats = (absPath: string) => { sessionCount: number; runningCount: number; lastActivity?: string };

export function projectId(normalizedPath: string): string {
  return createHash("sha1").update(normalizedPath.toLowerCase()).digest("hex").slice(0, 12);
}

function envPaths(names: string[]): string[] {
  return names.map((n) => process.env[n]).filter((v): v is string => !!v);
}

/** Paths that can never be added, nor may contain/be an ancestor of (see add()). */
function forbiddenInside(): string[] {
  return envPaths(["SystemRoot", "windir", "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432", "ProgramData"]);
}
function forbiddenAncestors(config: DaemonConfig): string[] {
  return [...envPaths(["APPDATA", "LOCALAPPDATA"]), os.homedir(), config.dataDir];
}

export function createProjectsService(config: DaemonConfig, _bus: Bus): ProjectsService {
  let stats: Stats = () => ({ sessionCount: 0, runningCount: 0 });
  let realRootCache = new Map<string, string>();

  const rootsOf = () => config.allowedRoots;

  function realRoot(root: string): string {
    const k = normKey(root);
    let r = realRootCache.get(k);
    if (!r) {
      r = realpathNearestSync(root);
      realRootCache.set(k, r);
    }
    return r;
  }

  function toProject(root: string): Project {
    const s = stats(root);
    return {
      id: projectId(normKey(root)),
      name: w.basename(root) || root,
      path: root,
      branch: readBranch(root),
      sessionCount: s.sessionCount,
      runningCount: s.runningCount,
      lastActivity: s.lastActivity,
      allowed: true,
    };
  }

  function rootById(id: string): string | undefined {
    return rootsOf().find((r) => projectId(normKey(r)) === id);
  }

  async function requireRoot(id: unknown): Promise<string> {
    if (typeof id !== "string" || !/^[0-9a-f]{12}$/.test(id)) throw new HttpError(400, "invalid project id");
    const root = rootById(id);
    if (!root) throw new HttpError(404, "project not found");
    return root;
  }

  function isAllowed(absPath: string): boolean {
    if (typeof absPath !== "string" || absPath === "" || hasNul(absPath)) return false;
    if (!w.isAbsolute(absPath)) return false;
    let real: string;
    try {
      real = realpathNearestSync(absPath);
    } catch {
      return false;
    }
    for (const root of rootsOf()) {
      if (isInsideLexical(root, absPath) && isInsideLexical(realRoot(root), real)) return true;
    }
    return false;
  }

  async function add(input: string): Promise<Project> {
    if (typeof input !== "string" || input.trim() === "" || hasNul(input)) throw new HttpError(400, "invalid path");
    const trimmed = input.trim();
    if (isUnc(trimmed)) throw new HttpError(400, "network or device paths are not supported");
    if (!w.isAbsolute(trimmed)) throw new HttpError(400, "path must be absolute");
    const real = await realpathOrThrow(w.resolve(trimmed));
    if (isUnc(real)) throw new HttpError(400, "network paths are not supported");
    let st: fs.Stats;
    try {
      st = await fsp.stat(real);
    } catch {
      throw new HttpError(404, "not found");
    }
    if (!st.isDirectory()) throw new HttpError(400, "not a directory");
    if (normKey(real) === normKey(w.parse(real).root)) {
      throw new HttpError(403, "drive roots cannot be added");
    }
    for (const bad of forbiddenInside()) {
      if (isInsideLexical(bad, real)) throw new HttpError(403, "system folders cannot be added");
    }
    for (const bad of forbiddenAncestors(config)) {
      let b = bad;
      try { b = realpathNearestSync(bad); } catch { /* keep lexical */ }
      if (isInsideLexical(real, b)) throw new HttpError(403, "this folder contains sensitive data and cannot be added");
    }
    // The app data dir (holds the access token) and anything inside it is off limits too.
    if (isInsideLexical(realpathNearestSync(config.dataDir), real)) throw new HttpError(403, "app data folder cannot be added");

    const existing = rootsOf().find((r) => normKey(r) === normKey(real));
    if (!existing) {
      config.allowedRoots.push(real);
      realRootCache = new Map();
      saveConfig(config);
    }
    return toProject(existing ?? real);
  }

  async function remove(id: string): Promise<void> {
    const root = await requireRoot(id);
    config.allowedRoots = config.allowedRoots.filter((r) => normKey(r) !== normKey(root));
    realRootCache = new Map();
    saveConfig(config);
  }

  async function list(): Promise<Project[]> {
    const ps = rootsOf().map(toProject);
    ps.sort((a, b) => {
      const la = a.lastActivity ?? "", lb = b.lastActivity ?? "";
      if (la !== lb) return la < lb ? 1 : -1;
      return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    });
    return ps;
  }

  async function byId(id: string): Promise<Project | undefined> {
    const root = typeof id === "string" ? rootById(id) : undefined;
    return root ? toProject(root) : undefined;
  }

  async function browse(p?: string): Promise<FolderEntry[]> {
    if (p === undefined || p === null || p === "") {
      const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
      const found = await Promise.all(
        letters.map(async (l) => {
          const root = `${l}:\\`;
          try { await fsp.access(root); return root; } catch { return null; }
        }),
      );
      const out: FolderEntry[] = found
        .filter((r): r is string => r !== null)
        .map((r) => ({ name: r, path: r, type: "drive" as const, allowed: isAllowed(r) }));
      const home = os.homedir();
      out.push({ name: w.basename(home) || home, path: home, type: "dir", allowed: isAllowed(home) });
      return out;
    }
    if (typeof p !== "string" || hasNul(p)) throw new HttpError(400, "invalid path");
    if (isUnc(p) || !w.isAbsolute(p)) throw new HttpError(400, "path must be an absolute local path");
    const dir = w.resolve(p);
    let names: fs.Dirent[];
    try {
      names = await fsp.readdir(dir, { withFileTypes: true });
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === "ENOENT") throw new HttpError(404, "not found");
      if (code === "ENOTDIR") throw new HttpError(400, "not a directory");
      if (code === "EACCES" || code === "EPERM") throw new HttpError(403, "access denied");
      throw new HttpError(400, "cannot read folder");
    }
    const out: FolderEntry[] = [];
    for (const d of names) {
      const n = d.name;
      if (n.startsWith(".") || HIDDEN_DIRS.has(n.toLowerCase())) continue;
      const full = w.join(dir, n);
      let isDir = d.isDirectory();
      if (d.isSymbolicLink()) {
        try { isDir = (await fsp.stat(full)).isDirectory(); } catch { isDir = false; }
      }
      if (!isDir) continue;
      out.push({ name: n, path: full, type: "dir", allowed: isAllowed(full) });
    }
    out.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
    return out;
  }

  async function tree(projectIdArg: string, rel: string): Promise<FolderEntry[]> {
    const root = await requireRoot(projectIdArg);
    const { abs, rel: relDir, realRoot: rr } = await resolveInside(root, rel);
    let dirents: fs.Dirent[];
    try {
      dirents = await fsp.readdir(abs, { withFileTypes: true });
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === "ENOTDIR") throw new HttpError(400, "not a directory");
      if (code === "ENOENT") throw new HttpError(404, "not found");
      throw new HttpError(403, "access denied");
    }
    const status = await gitStatus(rr);
    const dirs: FolderEntry[] = [];
    const files: FolderEntry[] = [];
    for (const d of dirents) {
      if (sensitive.test(d.name)) continue;
      const full = w.join(abs, d.name);
      const relPosix = relDir ? `${relDir}/${d.name}` : d.name;
      let isDir = d.isDirectory();
      let target = full;
      if (d.isSymbolicLink()) {
        // Never expose links that leave the project.
        try {
          target = await realpathOrThrow(full);
          if (!isInsideLexical(rr, target)) continue;
          isDir = (await fsp.stat(target)).isDirectory();
        } catch { continue; }
      }
      if (isDir) {
        dirs.push({ name: d.name, path: relPosix, type: "dir" });
      } else {
        let size: number | undefined, modified: string | undefined;
        try {
          const st = await fsp.stat(target);
          size = st.size;
          modified = st.mtime.toISOString();
        } catch { /* ignore */ }
        const gs = lookupStatus(status, relPosix);
        files.push({ name: d.name, path: relPosix, type: "file", size, modified, ...(gs !== undefined ? { gitStatus: gs } : {}) });
      }
    }
    const cmp = (a: FolderEntry, b: FolderEntry) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    return [...dirs.sort(cmp), ...files.sort(cmp)];
  }

  async function file(projectIdArg: string, rel: string) {
    const root = await requireRoot(projectIdArg);
    const { abs, rel: relPosix, realRoot: rr, data, truncated } = await readProjectFile(root, rel, true);
    if (isBinary(data)) return { path: relPosix, content: "", language: "binary", truncated: false };
    let content = data.toString("utf8");
    if (truncated) content = content.replace(/\uFFFD$/, "");
    const gs = lookupStatus(await gitStatus(rr), relPosix);
    const gitDiffText = await gitDiff(rr, relPosix, gs);
    return { path: relPosix, content, language: languageFor(abs), truncated, ...(gitDiffText ? { gitDiff: gitDiffText } : {}) };
  }

  return {
    list, add, remove, byId, isAllowed, browse, tree, file,
    setStatsProvider(fn) { stats = fn; },
  };
}
