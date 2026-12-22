// Codex rollouts: ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl
import { transcriptModel } from "./models.js";
import type { ChatMessage } from "@rac/shared";
import { buildCalls, type DelegationCall } from "./delegation.js";
import { parseLine, prefix } from "./lines.js";
import type { RawLine, ScanResult } from "./claude.js";
import { cleanCodexUserText, compactInput, makeTitle, MAX_OUTPUT, parseTs, patchToDiff, truncate } from "./util.js";

const TYPE_RE = /"type":"(session_meta|response_item|turn_context|event_msg)"/;
const PAYLOAD_RE = /"payload":\{"type":"(\w+)"/;
const WANTED_ITEMS = new Set(["message", "function_call", "function_call_output", "custom_tool_call", "custom_tool_call_output", "local_shell_call", "local_shell_call_output"]);

/** Cheap first-bytes filter for response_item lines carrying messages / tool calls. */
export function codexWanted(buf: Buffer): boolean {
  const p = prefix(buf, 260);
  const tm = TYPE_RE.exec(p);
  if (!tm || tm[1] !== "response_item") return false;
  const pm = PAYLOAD_RE.exec(p);
  return !!pm && WANTED_ITEMS.has(pm[1]);
}

function parts(content: unknown): string[] {
  if (typeof content === "string") return [content];
  if (!Array.isArray(content)) return [];
  return content.map((c: any) => (typeof c?.text === "string" ? c.text : "")).filter(Boolean);
}

/** Raw command text of a call payload (used for delegation detection), if it looks like one. */
function callCommandText(p: any): string | undefined {
  if (p.type === "custom_tool_call") return typeof p.input === "string" ? p.input : undefined;
  if (p.type === "function_call") return typeof p.arguments === "string" ? p.arguments.replace(/",\s*"/g, " ") : undefined;
  if (p.type === "local_shell_call") {
    const c = p.action?.command;
    return Array.isArray(c) ? c.join(" ") : typeof c === "string" ? c : undefined;
  }
  return undefined;
}

export class CodexScanner {
  readonly r: ScanResult;
  private pending = new Map<string, DelegationCall>();
  private curCwd?: string;
  private metaSeen = false;
  constructor(nativeId: string, private headOnly: boolean) {
    this.r = { nativeId, messageCount: 0, calls: [], lastError: false };
  }

  push(buf: Buffer): boolean {
    const p = prefix(buf, 260);
    const tm = TYPE_RE.exec(p);
    if (!tm) return true;
    const type = tm[1];
    if (type === "event_msg") {
      if (/"payload":\{"type":"(error|stream_error)"/.test(p)) this.r.lastError = true;
      return true;
    }
    if (type === "response_item") {
      const pm = PAYLOAD_RE.exec(p);
      if (!pm || !WANTED_ITEMS.has(pm[1])) return true;
    }
    const o = parseLine(buf);
    if (!o?.payload) return true;
    const r = this.r;
    const ts = parseTs(o.timestamp);
    if (ts != null) r.lastTs = ts;
    const pl = o.payload;

    if (type === "session_meta") {
      this.metaSeen = true;
      if (typeof pl.id === "string") r.nativeId = pl.id;
      if (pl.cwd) { r.cwd = String(pl.cwd); this.curCwd = r.cwd; }
      r.startedAt = parseTs(pl.timestamp) ?? ts;
      if (pl.git?.branch) r.branch = String(pl.git.branch);
      // Codex multi-agent writes each sub-agent to its own rollout in the same cwd.
      const spawn = pl.source?.subagent?.thread_spawn;
      const parent = spawn?.parent_thread_id ?? (pl.thread_source === "subagent" ? pl.parent_thread_id : undefined);
      if (typeof parent === "string" && parent) r.parentNativeId = parent;
      return true;
    }
    if (type === "turn_context") {
      r.model = transcriptModel(o) ?? r.model;
      if (pl.cwd) { this.curCwd = String(pl.cwd); r.cwd ??= this.curCwd; }
      return true;
    }
    // response_item
    r.lastError = false;
    switch (pl.type) {
      case "message":
        if (pl.role === "user") {
          const t = parts(pl.content).map(cleanCodexUserText).filter(Boolean).join("\n\n");
          if (t) { r.messageCount++; r.title ??= makeTitle(t); }
        } else if (pl.role === "assistant") {
          if (parts(pl.content).join("").trim()) r.messageCount++;
        }
        break;
      case "function_call": case "custom_tool_call": case "local_shell_call": {
        r.messageCount++;
        const cmd = callCommandText(pl);
        if (cmd && ts != null) {
          const wd = /"workdir":"([^"]+)"/.exec(cmd)?.[1]?.replace(/\\\\/g, "\\");
          for (const c of buildCalls(cmd, ts, wd ?? this.curCwd)) {
            const call: DelegationCall = { ...c, end: ts };
            r.calls.push(call);
            const key = pl.call_id ?? pl.id;
            if (key) this.pending.set(key, call);
          }
        }
        break;
      }
      case "function_call_output": case "custom_tool_call_output": case "local_shell_call_output": {
        const call = this.pending.get(pl.call_id);
        if (call) { call.end = ts ?? call.end; this.pending.delete(pl.call_id); }
        break;
      }
    }
    return !(this.headOnly && this.metaSeen && r.title);
  }

  finish(): ScanResult {
    for (const c of this.pending.values()) c.end = Math.max(c.end, this.r.lastTs ?? c.end);
    return this.r;
  }
}

// ---------- message mapping ---------------------------------------------------

function outputText(out: unknown): { text: string; error?: boolean } {
  let text = "";
  if (typeof out === "string") text = out;
  else if (Array.isArray(out)) text = parts(out).join("\n");
  else if (out && typeof out === "object") text = typeof (out as any).output === "string" ? (out as any).output : JSON.stringify(out);
  let error: boolean | undefined;
  if (text.startsWith("{") && text.includes('"output"')) {
    try {
      const j = JSON.parse(text);
      if (typeof j.output === "string") {
        text = j.output;
        const code = j.metadata?.exit_code;
        if (typeof code === "number") error = code !== 0;
      }
    } catch { /* keep raw */ }
  }
  if (error === undefined && /^(Script failed|failed to |Error:)/i.test(text)) error = true;
  return { text, error };
}

function describeCall(p: any): { name: string; input?: string; diff?: string } {
  let name = String(p.name ?? (p.type === "local_shell_call" ? "shell" : "tool"));
  const raw = callCommandText(p);
  let args: any;
  if (p.type === "function_call" && typeof p.arguments === "string") { try { args = JSON.parse(p.arguments); } catch { /* raw */ } }
  else if (p.type === "local_shell_call") args = p.action;

  // Embedded or direct apply_patch.
  const patchSrc = typeof args?.input === "string" ? args.input
    : typeof args?.patch === "string" ? args.patch
    : p.type === "custom_tool_call" && typeof p.input === "string" ? p.input
    : Array.isArray(args?.command) ? args.command.join("\n")
    : typeof args?.command === "string" ? args.command : raw;
  const patch = patchSrc ? patchToDiff(patchSrc) : undefined;
  if (patch) return { name: "apply_patch", input: truncate(patch.files.join(", "), 500, "…"), diff: patch.diff };

  if (args && typeof args === "object") {
    const cmd = Array.isArray(args.command) ? args.command.join(" ") : args.command ?? args.cmd;
    if (typeof cmd === "string") return { name, input: truncate(cmd, 500, "…") };
    return { name, input: compactInput(name, args) };
  }
  if (p.type === "custom_tool_call" && typeof p.input === "string") return { name, input: truncate(p.input, 500, "…") };
  return { name, input: raw ? truncate(raw, 500, "…") : undefined };
}

export function mapCodexMessages(lines: RawLine[], byCall = new Map<string, ChatMessage>()): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (const { offset, obj: o } of lines) {
    if (o?.type !== "response_item" || !o.payload) continue;
    const p = o.payload;
    const at = typeof o.timestamp === "string" ? o.timestamp : undefined;
    let sub = 0;
    const id = () => `o${offset}.${sub++}`;
    switch (p.type) {
      case "message": {
        if (p.role === "user") {
          const t = parts(p.content).map(cleanCodexUserText).filter(Boolean).join("\n\n");
          if (t) out.push({ id: id(), role: "user", text: t, at });
        } else if (p.role === "assistant") {
          const t = parts(p.content).join("\n\n").trim();
          if (t) out.push({ id: id(), role: "assistant", text: t, at });
        }
        break;
      }
      case "function_call": case "custom_tool_call": case "local_shell_call": {
        const d = describeCall(p);
        const msg: ChatMessage = { id: id(), role: "tool", text: d.name, at, tool: { name: d.name, input: d.input, status: "pending" } };
        if (d.diff) msg.tool!.diff = d.diff;
        out.push(msg);
        const key = p.call_id ?? p.id;
        if (key) byCall.set(key, msg);
        break;
      }
      case "function_call_output": case "custom_tool_call_output": case "local_shell_call_output": {
        const m = byCall.get(p.call_id);
        if (m?.tool) {
          const { text, error } = outputText(p.output);
          m.tool.output = truncate(text, MAX_OUTPUT);
          byCall.delete(p.call_id);
          m.tool.status = error ? "error" : "ok";
        }
        break;
      }
    }
  }
  return out;
}
