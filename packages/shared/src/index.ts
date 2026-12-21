// ============================================================================
// Remote Agent Console — shared API contract (daemon <-> web/mobile clients)
// Single source of truth. Change only with the orchestrator's agreement.
// ============================================================================

export type AgentKind = "claude" | "codex" | "agy";
export const AGENTS: AgentKind[] = ["claude", "codex", "agy"];

export type SessionStatus =
  | "running" // PTY alive and agent working
  | "waiting" // PTY alive, agent idle waiting for user input
  | "approval" // PTY alive, agent asks permission
  | "quota" // account hit usage limit
  | "error"
  | "done" // no live PTY; history only
  | "idle";

// ---------- Projects / folders ----------------------------------------------

export interface Project {
  id: string; // stable hash of normalized absolute path
  name: string; // folder basename
  path: string; // absolute Windows path, e.g. D:\Projects\api-server
  branch?: string; // current git branch if a git repo
  sessionCount: number; // indexed sessions for this path (all agents)
  runningCount: number; // live PTY sessions
  lastActivity?: string; // ISO time
  allowed: boolean; // inside allow-list
}

export interface FolderEntry {
  name: string;
  /** /api/fs/browse: absolute Windows path. /api/fs/tree: project-relative POSIX path (e.g. "src/a.ts"), pass back as `path=`. */
  path: string;
  type: "drive" | "dir" | "file";
  allowed?: boolean; // for dirs: already in allow-list
  size?: number; // files only
  modified?: string; // ISO
  gitStatus?: "M" | "A" | "D" | "?" | null; // files only, when in a git repo
}

// ---------- Accounts --------------------------------------------------------

export interface Account {
  id: string; // `${agent}:${profile}`
  agent: AgentKind;
  profile: string; // "default" | user-chosen name, e.g. "work", "personal"
  label: string; // display, e.g. "Claude · Work"
  configDir: string; // CLAUDE_CONFIG_DIR / CODEX_HOME / agy settings dir
  loggedIn: boolean;
  email?: string; // masked, e.g. s***@company.com
  plan?: string; // "Team", "Pro", "Business"...
  usagePct?: number; // 0..100 best-effort, undefined if unknown
  quotaExhausted?: boolean;
  resetsAt?: string; // ISO if known
  priority: number; // order for auto-switch (lower = first)
}

export interface AgentInfo {
  agent: AgentKind;
  installed: boolean;
  version?: string;
  binPath?: string;
}

// ---------- Sessions (unified index over all CLIs) -------------------------

export interface SessionSummary {
  id: string; // `${agent}:${nativeId}` (nativeId = CLI's own session/conversation id)
  agent: AgentKind;
  nativeId: string;
  title: string; // first user prompt (trimmed) or CLI title
  projectPath?: string; // cwd of the session
  accountId?: string;
  status: SessionStatus;
  live: boolean; // has a PTY in this daemon right now
  ptyId?: string;
  startedAt?: string;
  updatedAt: string;
  messageCount?: number;
  model?: string; // last model recorded by the CLI
  parentSessionId?: string; // delegation: e.g. claude session that spawned this codex session
  branch?: string;
}

export type MessageRole = "user" | "assistant" | "tool" | "system";

export interface ToolCall {
  name: string; // "Bash", "Read", "Edit", "apply_patch", "shell"...
  input?: string; // compact human-readable input (command, path)
  output?: string; // truncated output
  status?: "ok" | "error" | "pending";
  diff?: string; // unified diff if the tool edited a file
}

export interface ChatMessage {
  id: string;
  role: MessageRole;
  text: string; // markdown
  at?: string; // ISO
  tool?: ToolCall;
}

export interface SessionDetail extends SessionSummary {
  activity?: ChatUpdate["activity"]; // hint from recent external CLI records
  cursor?: number; // next JSONL byte to read, including any partial line
  messages: ChatMessage[];
  hasMore: boolean; // older messages available (paging via ?before=<id>)
}

// ---------- Live PTY sessions ----------------------------------------------

export interface StartSessionRequest {
  agent: AgentKind;
  projectPath: string; // must be allowed
  accountId?: string; // default account for agent if omitted
  model?: string; // omit for CLI default
  prompt?: string; // optional first task, typed into the PTY once ready
  resumeNativeId?: string; // resume an existing CLI session
  effort?: "low" | "medium" | "high"; // passed if CLI supports it
  cols?: number;
  rows?: number;
}

export interface PtyInfo {
  ptyId: string;
  agent: AgentKind;
  sessionId?: string; // unified session id once known
  projectPath: string;
  accountId?: string;
  pid: number;
  startedAt: string;
  status: SessionStatus;
  cols: number;
  rows: number;
}

export interface SwitchAccountRequest {
  accountId: string; // must be same agent; daemon restarts PTY with the new profile and resumes the same native session
}

// ---------- Approvals (detected from PTY output) ---------------------------

export interface ApprovalRequest {
  id: string;
  ptyId: string;
  sessionId?: string;
  agent: AgentKind;
  summary: string; // e.g. "git push origin agent/token-refresh"
  options: { key: string; label: string }[]; // keys to send to PTY, e.g. {key:"1",label:"Cho phép 1 lần"}
  at: string;
}

// ---------- Overview --------------------------------------------------------

export interface Overview {
  host: { name: string; online: true; tailscaleIp?: string; version: string };
  running: number;
  needsYou: number; // approvals + waiting
  doneToday: number;
  lowQuota: Account[];
  agents: AgentInfo[];
}

// ---------- REST API (all JSON, prefix /api, header Authorization: Bearer <token>) ----
// GET    /api/health                              -> { ok: true, version }
// POST   /api/auth/check                          -> { ok: true }   (validates token)
// GET    /api/overview                            -> Overview
// GET    /api/models/:agent                       -> string[] (explicit model ids)
// GET    /api/agents                              -> AgentInfo[]
// GET    /api/projects                            -> Project[]
// POST   /api/projects        {path}              -> Project       (adds to allow-list)
// DELETE /api/projects/:id                        -> { ok: true }
// GET    /api/fs/browse?path=                     -> FolderEntry[] (no path => drives + home)
// GET    /api/fs/tree?project=<id>&path=<rel>     -> FolderEntry[] (one level, read-only, inside project only)
// GET    /api/fs/file?project=<id>&path=<rel>     -> { path (relative POSIX), content, language, truncated, gitDiff? (omitted if none) }
// GET    /api/sessions?project=<id>&agent=&status=&q=&limit=  -> SessionSummary[]
// GET    /api/sessions/:id?before=<msgId>&limit=  -> SessionDetail
// GET    /api/accounts                            -> Account[]
// POST   /api/accounts        {agent, profile}    -> Account       (creates profile dir; login happens in a PTY)
// POST   /api/accounts/:id/login                  -> PtyInfo       (opens login flow in a PTY)
// PATCH  /api/accounts/:id    {priority?}         -> Account
// GET    /api/pty                                 -> PtyInfo[]
// POST   /api/pty             StartSessionRequest -> PtyInfo
// POST   /api/pty/:ptyId/input {data}             -> { ok: true }  (raw keystrokes)
// POST   /api/pty/:ptyId/message {text}           -> { ok: true }  (types text + Enter)
// POST   /api/pty/:ptyId/resize {cols, rows}      -> { ok: true }
// POST   /api/pty/:ptyId/interrupt                -> { ok: true }  (Esc / Ctrl+C)
// POST   /api/pty/:ptyId/switch-account SwitchAccountRequest -> PtyInfo
// DELETE /api/pty/:ptyId                          -> { ok: true }  (graceful stop)
// GET    /api/approvals                           -> ApprovalRequest[]
// POST   /api/approvals/:id   {key}               -> { ok: true }

// ---------- WebSocket /ws?token=<token> ------------------------------------

export interface ChatUpdate {
  type: "chat";
  sessionId: string;
  cursor: number;
  messages: ChatMessage[]; // upsert by id (including completed tools)
  model?: string;
  activity?: "running" | "waiting"; // inferred for external terminals
  reset?: boolean; // source replaced or truncated, reload latest page
}

export type ClientWsMessage =
  | { type: "watch-chat"; sessionId: string; cursor: number; pendingFrom?: number }
  | { type: "unwatch-chat"; sessionId: string }
  | { type: "subscribe"; ptyId: string } // start receiving output for a PTY (server replays scrollback first)
  | { type: "unsubscribe"; ptyId: string }
  | { type: "input"; ptyId: string; data: string }
  | { type: "resize"; ptyId: string; cols: number; rows: number }
  | { type: "ping" };

export type ServerWsMessage =
  | ChatUpdate
  | { type: "output"; ptyId: string; data: string } // raw terminal bytes (utf8), for xterm.js
  | { type: "pty"; pty: PtyInfo } // created / status changed
  | { type: "pty-exit"; ptyId: string; code: number | null }
  | { type: "session"; session: SessionSummary } // index changed (new message, status)
  | { type: "approval"; approval: ApprovalRequest }
  | { type: "approval-resolved"; id: string }
  | { type: "account"; account: Account }
  | { type: "pong" }
  | { type: "error"; message: string };

export const API_VERSION = "0.1.0";
