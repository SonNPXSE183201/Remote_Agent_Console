// Shared helpers for the session index: Windows path handling, text cleanup,
// tool-call compaction and small diff builders. No I/O in here.
import path from "node:path";

// ---------- paths -----------------------------------------------------------

/** Normalized, lower-cased, backslash-separated, no trailing slash (except drive root). */
export function normPath(p: string): string {
  let s = p.trim().replace(/^\\\\\?\\/, "").replace(/\//g, "\\");
  if (!s) return "";
  if (/^[a-z]:$/i.test(s)) s += "\\";
  s = path.win32.normalize(s);
  if (s.length > 3 && s.endsWith("\\")) s = s.slice(0, -1);
  return s.toLowerCase();
}

/** True if `child` equals `root` or lives inside it (case-insensitive, both slash styles). */
export function isSameOrUnder(child: string | undefined, root: string): boolean {
  if (!child) return false;
  const c = normPath(child);
  const r = normPath(root);
  if (!c || !r) return false;
  if (c === r) return true;
  return c.startsWith(r.endsWith("\\") ? r : r + "\\");
}

/** file:///D:/a%20b or file:///d%3A/a -> D:\a b */
export function fileUriToPath(uri: string): string {
  let s = uri.trim();
  if (/^file:\/\//i.test(s)) s = s.replace(/^file:\/\/\/?/i, "");
  try { s = decodeURIComponent(s); } catch { /* keep raw */ }
  if (/^\/[a-zA-Z]:/.test(s)) s = s.slice(1);
  return s.replace(/\//g, "\\");
}

// ---------- text ------------------------------------------------------------

export const MAX_OUTPUT = 4096;
export const MAX_DIFF = 20000;

export function truncate(s: string, max: number, suffix = "\n… (đã cắt bớt)"): string {
  return s.length > max ? s.slice(0, max) + suffix : s;
}

export function makeTitle(text: string, max = 120): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max - 1).trimEnd() + "…" : t;
}

const CLAUDE_SKIP = ["<command-", "<local-command", "Caveat:", "<bash-input", "<bash-stdout", "<bash-stderr", "<task-notification", "<ide_"];

/** Returns the user-visible text of a Claude user message, or undefined for injected/noise text. */
export function cleanClaudeUserText(text: string): string | undefined {
  const t = text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").trim();
  if (!t) return undefined;
  if (CLAUDE_SKIP.some((p) => t.startsWith(p))) return undefined;
  return t;
}

const CODEX_SKIP = [
  "<environment_context>", "<user_instructions>", "# AGENTS.md", "<turn_aborted>", "<permissions",
  "<skills_instructions>", "<collaboration_mode>", "<INSTRUCTIONS>", "<user_action>", "<subagent_notification>",
  "<system-reminder>",
];

/** Returns the user-visible text of a Codex user message part, or undefined for injected context. */
export function cleanCodexUserText(text: string): string | undefined {
  const t = text.trim();
  if (!t) return undefined;
  if (CODEX_SKIP.some((p) => t.startsWith(p))) return undefined;
  return t;
}

// ---------- tool input compaction -------------------------------------------

export function compactInput(name: string, input: unknown): string | undefined {
  if (input == null) return undefined;
  if (typeof input === "string") return truncate(input, 500, "…");
  if (typeof input !== "object") return String(input);
  const o = input as Record<string, unknown>;
  const str = (k: string) => (typeof o[k] === "string" ? (o[k] as string) : undefined);
  const lower = name.toLowerCase();
  let v: string | undefined;
  if (lower === "bash" || lower === "powershell" || lower === "shell") v = str("command") ?? str("cmd");
  else if (["read", "write", "edit", "multiedit", "notebookedit"].includes(lower)) v = str("file_path") ?? str("notebook_path") ?? str("path");
  else if (lower === "glob") v = [str("pattern"), str("path")].filter(Boolean).join("  in ");
  else if (lower === "grep") v = [str("pattern"), str("path")].filter(Boolean).join("  in ");
  else if (lower === "webfetch") v = str("url");
  else if (lower === "websearch") v = str("query");
  else if (lower === "agent" || lower === "task") v = str("description") ?? str("prompt");
  if (v === undefined) {
    // Fall back to the first short string value, else compact JSON.
    const first = Object.values(o).find((x) => typeof x === "string" && x.length > 0) as string | undefined;
    v = first ?? JSON.stringify(o);
  }
  return truncate(v, 500, "…");
}

// ---------- diffs -----------------------------------------------------------

function capDiff(d: string): string { return truncate(d, MAX_DIFF); }

/** Minimal unified diff for an old/new string pair (line numbers are relative to the snippet). */
export function editDiff(file: string | undefined, oldS: string, newS: string): string {
  const a = oldS.split("\n"), b = newS.split("\n");
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let s = 0;
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  const before = a.slice(Math.max(0, p - 3), p);
  const after = a.slice(a.length - s, a.length - s + Math.min(3, s));
  const removed = a.slice(p, a.length - s);
  const added = b.slice(p, b.length - s);
  const start = Math.max(1, p - before.length + 1);
  const out = [
    `--- a/${file ?? "file"}`, `+++ b/${file ?? "file"}`,
    `@@ -${start},${before.length + removed.length + after.length} +${start},${before.length + added.length + after.length} @@`,
    ...before.map((l) => " " + l), ...removed.map((l) => "-" + l), ...added.map((l) => "+" + l), ...after.map((l) => " " + l),
  ];
  return capDiff(out.join("\n"));
}

/** Diff for creating a whole file. */
export function writeDiff(file: string | undefined, content: string): string {
  const lines = content.split("\n");
  return capDiff([`--- /dev/null`, `+++ b/${file ?? "file"}`, `@@ -0,0 +1,${lines.length} @@`, ...lines.map((l) => "+" + l)].join("\n"));
}

export interface PatchInfo { files: string[]; diff: string }

/** Converts a Codex `*** Begin Patch` block into unified-diff-like text and lists touched files. */
export function patchToDiff(patch: string): PatchInfo | undefined {
  if (!/\*\*\* (Begin Patch|Update File|Add File|Delete File)/.test(patch)) return undefined;
  const files: string[] = [];
  const out: string[] = [];
  for (const raw of patch.split("\n")) {
    const line = raw.replace(/\r$/, "");
    let m: RegExpMatchArray | null;
    if ((m = line.match(/^\*\*\* Update File: (.+)$/))) { files.push(m[1]); out.push(`--- a/${m[1]}`, `+++ b/${m[1]}`); }
    else if ((m = line.match(/^\*\*\* Add File: (.+)$/))) { files.push(m[1]); out.push(`--- /dev/null`, `+++ b/${m[1]}`); }
    else if ((m = line.match(/^\*\*\* Delete File: (.+)$/))) { files.push(m[1]); out.push(`--- a/${m[1]}`, `+++ /dev/null`); }
    else if (/^\*\*\* (Begin Patch|End Patch|End of File|Move to:)/.test(line)) continue;
    else out.push(line);
  }
  return { files, diff: capDiff(out.join("\n").trim()) };
}

// ---------- misc ------------------------------------------------------------

export function parseTs(v: unknown): number | undefined {
  if (typeof v === "number") return v > 1e12 ? v : v * 1000;
  if (typeof v !== "string") return undefined;
  const t = Date.parse(v);
  return Number.isNaN(t) ? undefined : t;
}

export function iso(ms: number): string { return new Date(ms).toISOString(); }
