import { watch, type FSWatcher } from "node:fs";
import { stat } from "node:fs/promises";
import type { ChatMessage, ChatUpdate, ClientWsMessage, ServerWsMessage } from "@rac/shared";
import type { SessionIndexService } from "../context.js";
import { mapClaudeMessages } from "./claude.js";
import { mapCodexMessages } from "./codex.js";
import { parseLine, streamLines } from "./lines.js";
import { transcriptModel } from "./models.js";

type Subscribe = Extract<ClientWsMessage, { type: "watch-chat" }>;
type Source = { file: string; agent: "claude" | "codex" };
type Send = (event: ServerWsMessage) => void;

// Native file activity is only a hint. The UI always prefers a linked PTY.
export function activityOf(o: any): ChatUpdate["activity"] {
  if (o?.isSidechain) return;
  if (o?.type === "user" && !o.isMeta) return "running";
  if (o?.type === "assistant") {
    if (o.message?.stop_reason === "tool_use" || (Array.isArray(o.message?.content) &&
        o.message.content.some((b: any) => b?.type === "tool_use"))) return "running";
    return "waiting";
  }
  if (o?.type === "system" && o.subtype === "turn_duration") return "waiting";
  if (o?.type === "turn_context") return "running";
  const p = o?.payload;
  if (o?.type === "event_msg") {
    if (["task_started", "user_message"].includes(p?.type)) return "running";
    if (["task_complete", "turn_aborted"].includes(p?.type)) return "waiting";
  }
  if (o?.type === "response_item") {
    if (p?.type === "message" && p.role === "assistant") return p.phase === "commentary" ? "running" : "waiting";
    if (p?.role === "user" || (typeof p?.type === "string" && /_(call|output)$/.test(p.type))) return "running";
  }
}

export class ChatTail {
  more = false;
  private pending = new Map<string, ChatMessage>();
  private size?: number;
  private inode?: number;
  private cursor: number;
  private replayFrom?: number;
  constructor(private source: Source, private sub: Subscribe) {
    this.cursor = sub.cursor;
    this.replayFrom = sub.pendingFrom;
  }

  async read(): Promise<ChatUpdate | undefined> {
    this.more = false;
    const { file, agent } = this.source;
    const { size, ino } = await stat(file);
    const update: ChatUpdate = { type: "chat", sessionId: this.sub.sessionId, cursor: this.cursor, messages: [] };
    if (size < (this.size ?? this.cursor) || (this.inode !== undefined && this.inode !== ino)) return { ...update, reset: true };
    if (this.size === size) return;
    const map = agent === "claude" ? mapClaudeMessages : mapCodexMessages;
    // Reconstruct in-flight calls once after a reconnect. Only send new rows and
    // results that changed an existing row, even if the call spans many writes.
    const changed = new Map<string, ChatMessage>();
    const cursor = await streamLines(file, (buf, offset) => {
      const obj = parseLine(buf);
      if (!obj) return;
      const replay = offset < this.cursor;
      const calls = replay ? [] : [...this.pending.values()];
      const messages = map([{ offset, obj }], this.pending);
      if (replay) return;
      update.model = transcriptModel(obj) ?? update.model;
      update.activity = activityOf(obj) ?? update.activity;
      for (const call of calls) {
        if (call.tool?.status !== "pending") changed.set(call.id, call);
      }
      for (const message of messages) changed.set(message.id, message);
      // Drain a long phone-sleep backlog in bounded frames at JSONL boundaries.
      if (changed.size >= 128 || offset + buf.length - this.cursor >= 1024 * 1024) {
        this.more = true;
        return false;
      }
    }, { start: this.replayFrom ?? this.cursor, end: size, completeOnly: true });
    update.messages = [...changed.values()];
    this.replayFrom = undefined;
    this.more = this.more && cursor < size;
    this.size = this.more ? cursor : size;
    this.inode = ino;
    const advanced = cursor !== this.cursor;
    this.cursor = update.cursor = cursor;
    if (advanced || update.messages.length || update.model || update.activity) return update;
  }
}

// One active conversation per socket. Only the index can resolve a session to a file.
type ChatIndex = SessionIndexService & { chatSource?(id: string): Source | undefined };
export function chatSubscription(index: ChatIndex, send: Send) {
  let current: { id: string; stop: () => void } | undefined;
  function stop(id?: string) {
    if (!current || (id !== undefined && id !== current.id)) return;
    current.stop();
    current = undefined;
  }
  function start(sub: Subscribe) {
    stop();
    if (!Number.isSafeInteger(sub.cursor) || sub.cursor < 0 || (sub.pendingFrom !== undefined &&
        (!Number.isSafeInteger(sub.pendingFrom) || sub.pendingFrom < 0 || sub.pendingFrom > sub.cursor))) {
      return send({ type: "error", message: "invalid chat cursor" });
    }
    const source = index.chatSource?.(sub.sessionId);
    if (!source) return send({ type: "error", message: "unknown chat" });
    const tail = new ChatTail(source, sub);
    let watcher: FSWatcher | undefined;
    let active = true, reading = false, dirty = false;
    async function check() {
      if (!active) return;
      if (reading) { dirty = true; return; }
      reading = true;
      try {
        const delta = await tail.read();
        if (!active || !delta) return;
        send(delta);
        if (delta.reset) stop();
        else if (tail.more) dirty = true;
      } catch { /* Windows file locks and brief rename gaps: retry on next poll. */ }
      finally {
        reading = false;
        if (dirty) { dirty = false; void check(); }
      }
    }
    // Direct watch avoids the global index debounce. Poll as a safety net for
    // dropped events, unsupported filesystems and replaced files.
    const poll = setInterval(check, 1200).unref();
    current = { id: sub.sessionId, stop: () => {
      active = false;
      clearInterval(poll);
      watcher?.close();
    } };
    try {
      watcher = watch(source.file, { persistent: false }, check);
      watcher.on("error", () => watcher?.close());
    } catch { /* polling only */ }
    void check();
  }
  return { start, stop };
}
