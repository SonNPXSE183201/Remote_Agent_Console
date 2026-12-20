// Internal contracts between daemon modules. Each module implements its
// service interface and registers its routes via `register(app, ctx)`.
// Do not change signatures without the orchestrator; add new optional methods if needed.
import { EventEmitter } from "node:events";
import type { FastifyInstance } from "fastify";
import type {
  Account, AgentInfo, AgentKind, ApprovalRequest, ChatMessage, FolderEntry, Project,
  PtyInfo, ServerWsMessage, SessionDetail, SessionSummary, StartSessionRequest,
} from "@rac/shared";

export interface DaemonConfig {
  host: string; // bind address(es), comma separated, e.g. "127.0.0.1,100.101.1.2"
  port: number; // default 8787
  token: string; // bearer token for clients
  dataDir: string; // %APPDATA%\RemoteAgentConsole
  allowedRoots: string[]; // allow-listed project folders (absolute)
  hostName: string; // display name, default os.hostname()
  webDist?: string; // path to built web app to serve statically
}

/** Typed event bus. Anything emitted with "broadcast" is sent to all WS clients. */
export class Bus extends EventEmitter {
  broadcast(msg: ServerWsMessage) { this.emit("broadcast", msg); }
  onBroadcast(fn: (msg: ServerWsMessage) => void) { this.on("broadcast", fn); return () => this.off("broadcast", fn); }
}

/** accounts/ — owned by the accounts worker */
export interface AccountsService {
  agents(): Promise<AgentInfo[]>; // detect installed CLIs (claude, codex, agy) + versions
  list(): Promise<Account[]>;
  get(id: string): Promise<Account | undefined>;
  defaultFor(agent: AgentKind): Promise<Account | undefined>; // lowest priority number that is loggedIn & not exhausted
  nextAvailable(agent: AgentKind, exceptId: string): Promise<Account | undefined>;
  /** env vars + command to launch the interactive CLI under this account */
  launchSpec(accountId: string | undefined, agent: AgentKind): Promise<{ command: string; args: string[]; env: Record<string, string> }>;
  create(agent: AgentKind, profile: string): Promise<Account>;
  update(id: string, patch: Partial<Pick<Account, "priority">>): Promise<Account>;
  markExhausted(id: string, resetsAt?: string): Promise<void>;
}

/** projects/ + files/ — owned by the files worker */
export interface ProjectsService {
  list(): Promise<Project[]>;
  add(path: string): Promise<Project>;
  remove(id: string): Promise<void>;
  byId(id: string): Promise<Project | undefined>;
  isAllowed(absPath: string): boolean; // path equals or is inside an allowed root
  browse(path?: string): Promise<FolderEntry[]>;
  tree(projectId: string, rel: string): Promise<FolderEntry[]>;
  file(projectId: string, rel: string): Promise<{ path: string; content: string; language: string; truncated: boolean; gitDiff?: string }>;
  /** orchestrator wires this to the session index so Project.sessionCount/runningCount/lastActivity can be filled */
  setStatsProvider(fn: (absPath: string) => { sessionCount: number; runningCount: number; lastActivity?: string }): void;
}

/** index/ — owned by the index worker */
export interface SessionIndexService {
  start(): Promise<void>; // initial scan + file watching
  list(filter: { projectPath?: string; agent?: AgentKind; status?: string; q?: string; limit?: number }): Promise<SessionSummary[]>;
  detail(id: string, opts?: { before?: string; limit?: number }): Promise<SessionDetail | undefined>;
  /** called by pty manager to attach live state to an indexed session */
  setLive(id: string, live: { ptyId?: string; status?: SessionSummary["status"]; accountId?: string } | null): void;
  /** find the newest native session id created in cwd for agent after a given time (used right after spawning a PTY) */
  findNewSession(agent: AgentKind, cwd: string, since: Date): Promise<SessionSummary | undefined>;
  recentMessages?(id: string, n: number): Promise<ChatMessage[]>;
}

/** pty/ — owned by the pty worker */
export interface PtyService {
  list(): PtyInfo[];
  get(ptyId: string): PtyInfo | undefined;
  start(req: StartSessionRequest): Promise<PtyInfo>;
  write(ptyId: string, data: string): void;
  message(ptyId: string, text: string): Promise<void>; // type text, then submit
  resize(ptyId: string, cols: number, rows: number): void;
  interrupt(ptyId: string): void;
  stop(ptyId: string): Promise<void>;
  switchAccount(ptyId: string, accountId: string): Promise<PtyInfo>;
  scrollback(ptyId: string): string; // replay buffer for new subscribers
  approvals(): ApprovalRequest[];
  resolveApproval(id: string, key: string): void;
  /** login flow for an account in a PTY */
  login(accountId: string): Promise<PtyInfo>;
}

export interface Ctx {
  config: DaemonConfig;
  bus: Bus;
  accounts: AccountsService;
  projects: ProjectsService;
  index: SessionIndexService;
  pty: PtyService;
}

export type RegisterRoutes = (app: FastifyInstance, ctx: Ctx) => Promise<void> | void;
