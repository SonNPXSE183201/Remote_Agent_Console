// Antigravity CLI (agy). Message history is stored as protobuf blobs we cannot read
// reliably, so sessions are summaries only: title, cwd, step count, parent.
// Sources: `agy conversations list` (newest ~20) + conversation_summaries.db (all, read-only).
import { execFile } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileUriToPath, makeTitle } from "./util.js";

export interface AgyListRow { id: string; size: string; modified: string; status: string; title: string }

export interface AgySession {
  nativeId: string;
  title: string;
  preview?: string;
  cwd?: string;
  steps?: number;
  updatedAt: number;
  startedAt?: number;
  parentNativeId?: string;
  agentName?: string;
}

const ROW_RE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\s+(\S+\s+[KMGT]?B)\s+(\d{4}-\d{2}-\d{2} \d{2}:\d{2})\s+(\S+)\s*(.*)$/i;

/** Parses `agy conversations list` output (columns: ID SIZE MODIFIED STATUS TITLE). */
export function parseAgyList(stdout: string): AgyListRow[] {
  const rows: AgyListRow[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const m = ROW_RE.exec(line);
    if (m) rows.push({ id: m[1].toLowerCase(), size: m[2], modified: m[3], status: m[4], title: m[5].trim() });
  }
  return rows;
}

/** "2026-12-17 12:51" (local time) -> epoch ms. */
export function parseAgyListTime(s: string): number {
  const t = new Date(s.replace(" ", "T") + ":00").getTime();
  return Number.isNaN(t) ? 0 : t;
}

/** "2026-12-18 05:33:34.6325986+00:00" -> epoch ms. */
export function parseDbTime(s: string): number | undefined {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:\d{2})?$/.exec(s?.trim() ?? "");
  if (!m) return undefined;
  const t = Date.parse(`${m[1]}T${m[2]}.${(m[3] ?? "0").slice(0, 3).padEnd(3, "0")}${m[4] ?? "Z"}`);
  return Number.isNaN(t) ? undefined : t;
}

export function agyHome(): string { return path.join(os.homedir(), ".gemini", "antigravity-cli"); }

export function runAgyList(bin = "agy", timeoutMs = 15000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(bin, ["conversations", "list"], { timeout: timeoutMs, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
      if (err) reject(err); else resolve(String(stdout));
    });
  });
}

/** Reads all conversations from the (live) summaries SQLite db, strictly read-only. */
export function readAgyDb(home: string): AgySession[] {
  const dbPath = path.join(home, "conversation_summaries.db");
  if (!existsSync(dbPath)) return [];
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const rows = db.prepare(
      "select conversation_id, title, preview, step_count, last_modified_time, last_user_input_time, workspace_uris, parent_conversation_id, agent_name from conversation_summaries",
    ).all() as any[];
    const out: AgySession[] = [];
    for (const r of rows) {
      const updatedAt = parseDbTime(r.last_modified_time) ?? parseDbTime(r.last_user_input_time);
      if (updatedAt == null) continue;
      let cwd: string | undefined;
      try {
        const uris = JSON.parse(r.workspace_uris || "[]");
        if (Array.isArray(uris) && typeof uris[0] === "string") cwd = fileUriToPath(uris[0]);
      } catch { /* no workspace */ }
      const preview = String(r.preview ?? "").trim();
      const title = String(r.title ?? "").trim() || (preview ? makeTitle(preview) : "");
      out.push({
        nativeId: String(r.conversation_id).toLowerCase(),
        title, preview: preview || undefined, cwd,
        steps: typeof r.step_count === "number" ? r.step_count : undefined,
        updatedAt,
        parentNativeId: r.parent_conversation_id ? String(r.parent_conversation_id).toLowerCase() : undefined,
        agentName: r.agent_name || undefined,
      });
    }
    return out;
  } catch {
    return [];
  } finally {
    try { db?.close(); } catch { /* ignore */ }
  }
}

/** Creation time of the conversation file (best proxy for the start time). */
export function agyStartTime(home: string, id: string): number | undefined {
  try {
    const st = statSync(path.join(home, "conversations", `${id}.db`));
    return st.birthtimeMs || undefined;
  } catch { return undefined; }
}
