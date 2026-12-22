// Claude Code transcripts: ~/.claude/projects/<encoded-cwd>/<sessionId>.jsonl
import { transcriptModel } from "./models.js";
import type { ChatMessage } from "@rac/shared";
import { buildCalls, type DelegationCall } from "./delegation.js";
import { parseLine, prefix } from "./lines.js";
import {
  cleanClaudeUserText, compactInput, editDiff, makeTitle, MAX_OUTPUT, parseTs, truncate, writeDiff,
} from "./util.js";

export interface ScanResult {
  nativeId: string;
  cwd?: string;
  branch?: string;
  startedAt?: number;
  title?: string; // first real user prompt
  altTitle?: string; // custom/ai/summary title fallback
  messageCount: number;
  calls: DelegationCall[];
  lastError: boolean;
  lastTs?: number;
  model?: string;
  parentNativeId?: string; // native sub-agent thread (Codex multi-agent): the thread that spawned it
}

const WANTED = /^\{"type":"(user|assistant|summary|ai-title|custom-title)"/;
/** Cheap first-bytes filter: is this line a message/title line worth parsing? */
export function claudeWanted(buf: Buffer): boolean {
  const p = prefix(buf, 60);
  return p.startsWith('{"parentUuid"') || WANTED.test(p);
}
const SHELL_TOOLS = new Set(["bash", "powershell", "shell"]);

function blocks(content: unknown): any[] {
  if (typeof content === "string") return [{ type: "text", text: content }];
  return Array.isArray(content) ? content : [];
}

function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((b: any) => (b?.type === "text" ? b.text : b?.type === "image" ? "[ảnh]" : "")).filter(Boolean).join("\n");
  return "";
}

/** Line-by-line scanner producing the summary facts of one Claude transcript. */
export class ClaudeScanner {
  readonly r: ScanResult;
  private pending = new Map<string, DelegationCall>();
  constructor(nativeId: string, private headOnly: boolean) {
    this.r = { nativeId, messageCount: 0, calls: [], lastError: false };
  }

  /** Feed one line; returns false when a head-only scan has what it needs. */
  push(buf: Buffer): boolean {
    const p = prefix(buf, 60);
    if (!p.startsWith('{"parentUuid"') && !WANTED.test(p)) return true;
    const o = parseLine(buf);
    if (!o || typeof o !== "object") return true;
    const r = this.r;
    const ts = parseTs(o.timestamp);
    if (ts != null) { r.startedAt ??= ts; r.lastTs = ts; }
    if (o.cwd && !r.cwd) r.cwd = String(o.cwd);
    if (o.gitBranch && !r.branch) r.branch = String(o.gitBranch);

    switch (o.type) {
      case "custom-title": if (o.customTitle) r.altTitle = String(o.customTitle); break;
      case "ai-title": if (o.aiTitle) r.altTitle ??= String(o.aiTitle); break;
      case "summary": if (o.summary) r.altTitle ??= String(o.summary); break;
      case "user": this.user(o, ts); break;
      case "assistant": this.assistant(o, ts); break;
    }
    return !(this.headOnly && r.title && r.cwd);
  }

  private user(o: any, ts: number | undefined): void {
    if (o.isSidechain) return;
    const r = this.r;
    for (const b of blocks(o.message?.content)) {
      if (b?.type === "tool_result") {
        const call = this.pending.get(b.tool_use_id);
        if (call) { call.end = ts ?? call.end; this.pending.delete(b.tool_use_id); }
        r.lastError = !!b.is_error;
      } else if (b?.type === "text" && !o.isMeta) {
        const t = cleanClaudeUserText(String(b.text ?? ""));
        if (t) { r.messageCount++; r.title ??= makeTitle(t); r.lastError = false; }
      }
    }
  }

  private assistant(o: any, ts: number | undefined): void {
    if (o.isSidechain) return;
    const r = this.r;
    r.model = transcriptModel(o) ?? r.model;
    r.lastError = !!o.isApiErrorMessage || !!o.error;
    for (const b of blocks(o.message?.content)) {
      if (b?.type === "text" && String(b.text ?? "").trim()) r.messageCount++;
      else if (b?.type === "tool_use") {
        r.messageCount++;
        const cmd = SHELL_TOOLS.has(String(b.name).toLowerCase()) ? b.input?.command : undefined;
        if (typeof cmd === "string" && ts != null) {
          for (const c of buildCalls(cmd, ts, o.cwd ?? r.cwd)) {
            const call: DelegationCall = { ...c, end: ts };
            r.calls.push(call);
            if (b.id) this.pending.set(b.id, call);
          }
        }
      }
    }
  }

  finish(): ScanResult {
    // Calls without a result (still running / interrupted): window extends to the last known time.
    for (const c of this.pending.values()) c.end = Math.max(c.end, this.r.lastTs ?? c.end);
    return this.r;
  }
}

// ---------- message mapping ---------------------------------------------------

export interface RawLine { offset: number; obj: any }

export function mapClaudeMessages(lines: RawLine[], byToolId = new Map<string, ChatMessage>()): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (const { offset, obj: o } of lines) {
    if (!o || o.isSidechain) continue;
    const at = typeof o.timestamp === "string" ? o.timestamp : undefined;
    let sub = 0;
    const id = () => `o${offset}.${sub++}`;
    if (o.type === "user") {
      for (const b of blocks(o.message?.content)) {
        if (b?.type === "tool_result") {
          const m = byToolId.get(b.tool_use_id);
          if (m?.tool) {
            m.tool.output = truncate(resultText(b.content), MAX_OUTPUT);
            byToolId.delete(b.tool_use_id);
            m.tool.status = b.is_error ? "error" : "ok";
          }
        } else if (b?.type === "text" && !o.isMeta) {
          const raw = String(b.text ?? "");
          if (/^\[Request interrupted/.test(raw.trim())) { out.push({ id: id(), role: "system", text: raw.trim(), at }); continue; }
          const t = cleanClaudeUserText(raw);
          if (t) out.push({ id: id(), role: "user", text: t, at });
        }
      }
    } else if (o.type === "assistant") {
      for (const b of blocks(o.message?.content)) {
        if (b?.type === "text" && String(b.text ?? "").trim()) {
          out.push({ id: id(), role: o.isApiErrorMessage ? "system" : "assistant", text: String(b.text), at });
        } else if (b?.type === "tool_use") {
          const name = String(b.name ?? "tool");
          const input = b.input ?? {};
          const msg: ChatMessage = { id: id(), role: "tool", text: name, at, tool: { name, input: compactInput(name, input), status: "pending" } };
          const diff = toolDiff(name, input);
          if (diff) msg.tool!.diff = diff;
          out.push(msg);
          if (b.id) byToolId.set(b.id, msg);
        }
      }
    }
  }
  return out;
}

function toolDiff(name: string, input: any): string | undefined {
  const file = input?.file_path;
  switch (name) {
    case "Edit":
      if (typeof input.old_string === "string" && typeof input.new_string === "string") return editDiff(file, input.old_string, input.new_string);
      break;
    case "MultiEdit":
      if (Array.isArray(input.edits)) {
        return truncate(input.edits.filter((e: any) => typeof e?.old_string === "string" && typeof e?.new_string === "string")
          .map((e: any) => editDiff(file, e.old_string, e.new_string)).join("\n"), 20000);
      }
      break;
    case "Write":
      if (typeof input.content === "string") return writeDiff(file, input.content);
      break;
  }
  return undefined;
}
