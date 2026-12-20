// Pure/path-level security helpers. Windows semantics are used explicitly (path.win32)
// so behaviour is identical regardless of where the code runs.
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { HttpError } from "./errors.js";

const w = path.win32;
const realpathNative = promisify(fs.realpath.native);

const DEVICE_RE = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])$/i;
const BAD_CHARS_RE = /[<>:"|?*\x00-\x1f]/;

/** Lower-cased, separator-normalised, no trailing separator (except for drive roots). */
export function normKey(p: string): string {
  let r = w.resolve(p).toLowerCase();
  const root = w.parse(r).root;
  if (r.length > root.length) r = r.replace(/[\\/]+$/, "");
  return r;
}

/** Lexical containment: `p` equals `root` or is inside it. Case-insensitive, separator-agnostic. */
export function isInsideLexical(root: string, p: string): boolean {
  const r = normKey(root);
  const c = normKey(p);
  if (c === r) return true;
  const prefix = r.endsWith("\\") ? r : r + "\\";
  return c.startsWith(prefix);
}

export function hasNul(s: string): boolean {
  return s.includes("\0");
}

export function isUnc(p: string): boolean {
  return /^[\\/]{2}/.test(p);
}

/** realpath of the nearest existing ancestor plus the non-existing remainder. */
export function realpathNearestSync(p: string): string {
  let cur = w.resolve(p);
  const rest: string[] = [];
  for (;;) {
    try {
      const real = fs.realpathSync.native(cur);
      return rest.length ? w.join(real, ...rest.reverse()) : real;
    } catch {
      const parent = w.dirname(cur);
      if (parent === cur) return w.resolve(p);
      rest.push(w.basename(cur));
      cur = parent;
    }
  }
}

export async function realpathOrThrow(p: string): Promise<string> {
  try {
    return await realpathNative(p);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") throw new HttpError(404, "not found");
    if (code === "EACCES" || code === "EPERM") throw new HttpError(403, "access denied");
    throw new HttpError(400, "cannot resolve path");
  }
}

/**
 * Validates a project-relative path and returns its segments (lexical step only).
 * 400: NUL, absolute, drive/ADS colon, device names, invalid characters, trailing dot/space segments.
 * 403: any ".." segment.
 */
export function parseRel(rel: unknown): string[] {
  if (rel === undefined || rel === null || rel === "") return [];
  if (typeof rel !== "string") throw new HttpError(400, "path must be a string");
  if (hasNul(rel)) throw new HttpError(400, "invalid path");
  if (rel.length > 4096) throw new HttpError(400, "path too long");
  if (/^[\\/]/.test(rel) || /^[a-zA-Z]:/.test(rel) || w.isAbsolute(rel)) throw new HttpError(400, "absolute path not allowed");
  const segs = rel.split(/[\\/]+/).filter((s) => s !== "" && s !== ".");
  for (const s of segs) {
    if (s === "..") throw new HttpError(403, "path escapes project");
    if (BAD_CHARS_RE.test(s)) throw new HttpError(400, "invalid characters in path");
    if (/[. ]$/.test(s)) throw new HttpError(400, "invalid path segment");
    if (DEVICE_RE.test(s.split(".")[0]!.trim())) throw new HttpError(400, "reserved device name");
  }
  return segs;
}

/**
 * Resolves `rel` inside `root`: lexical check, then realpath, which must stay inside
 * the real root (blocks symlink / junction escapes). Returns { abs (real), rel (posix) }.
 */
export async function resolveInside(root: string, rel: unknown): Promise<{ abs: string; rel: string; realRoot: string }> {
  const segs = parseRel(rel);
  const realRoot = await realpathOrThrow(root);
  const joined = segs.length ? w.join(realRoot, ...segs) : realRoot;
  if (!isInsideLexical(realRoot, joined)) throw new HttpError(403, "path escapes project");
  const real = segs.length ? await realpathOrThrow(joined) : realRoot;
  if (!isInsideLexical(realRoot, real)) throw new HttpError(403, "path escapes project");
  const relOut = w.relative(realRoot, real).split("\\").filter(Boolean).join("/");
  return { abs: real, rel: relOut, realRoot };
}
