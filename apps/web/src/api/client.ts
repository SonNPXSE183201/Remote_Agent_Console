// OWNER: orchestrator. Typed REST + WebSocket client for the daemon. Import from "../api/client".
import type {
  Account, AgentInfo, ApprovalRequest, ClientWsMessage, FolderEntry, Overview, Project, PtyInfo,
  ServerWsMessage, SessionDetail, SessionSummary, StartSessionRequest, AgentKind,
} from "@rac/shared";

const TOKEN_KEY = "rac.token";
const BASE_KEY = "rac.base";
const SESSION_KEY = "rac.session";
/** Device session from MFA sign-in (sent as X-RAC-Session). */
export const getSession = () => localStorage.getItem(SESSION_KEY) ?? "";
export const setSession = (s: string) => localStorage.setItem(SESSION_KEY, s);
export const clearSession = () => localStorage.removeItem(SESSION_KEY);

/** Token comes from URL hash (#token=...) on first open, then localStorage. */
export function initAuth(): void {
  const m = location.hash.match(/token=([^&]+)/);
  if (m) { localStorage.setItem(TOKEN_KEY, decodeURIComponent(m[1])); history.replaceState(null, "", location.pathname + location.search); }
}
export const getToken = () => localStorage.getItem(TOKEN_KEY) ?? "";
export const setToken = (t: string) => localStorage.setItem(TOKEN_KEY, t);
export const clearToken = () => localStorage.removeItem(TOKEN_KEY);
/** In dev (vite :5173) talk to daemon on :8787; in prod same origin. Overridable for mobile later. */
export function baseUrl(): string {
  const s = localStorage.getItem(BASE_KEY);
  if (s) return s;
  return location.port === "5173" ? `${location.protocol}//${location.hostname}:8787` : location.origin;
}

export class ApiError extends Error { constructor(public status: number, message: string) { super(message); } }

async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(baseUrl() + path, {
      method,
      headers: { Authorization: `Bearer ${getToken()}`, ...(getSession() ? { "X-RAC-Session": getSession() } : {}), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, "offline"); // daemon unreachable => "Home PC offline" state
  }
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    throw new ApiError(res.status, j.error ?? res.statusText);
  }
  return res.json() as Promise<T>;
}

const qs = (o: Record<string, string | number | undefined>) => {
  const p = Object.entries(o).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`);
  return p.length ? "?" + p.join("&") : "";
};

export const sessionModels = (agent: AgentKind) => req<string[]>("GET", "/api/models/" + agent);

export const api = {
  health: () => req<{ ok: boolean; version: string }>("GET", "/api/health"),
  check: () => req<{ ok: true }>("POST", "/api/auth/check"),
  authStatus: () => req<{ mfaEnabled: boolean; verified: boolean }>("GET", "/api/auth/status"),
  mfaLogin: (code: string) => req<{ session: string; expiresAt: string }>("POST", "/api/auth/mfa/login", { code }),
  mfaSetup: () => req<{ secret: string; uri: string; qrSvg: string }>("POST", "/api/auth/mfa/setup", {}),
  mfaEnable: (code: string) => req<{ session: string; expiresAt: string }>("POST", "/api/auth/mfa/enable", { code }),
  mfaDisable: (code: string) => req<{ ok: true }>("POST", "/api/auth/mfa/disable", { code }),
  devices: () => req<{ id: string; label: string; createdAt: string; expiresAt: string; lastSeen: string; current: boolean }[]>("GET", "/api/auth/devices"),
  revokeDevice: (id: string) => req<{ ok: true }>("DELETE", `/api/auth/devices/${encodeURIComponent(id)}`),
  logout: () => req<{ ok: true }>("POST", "/api/auth/logout", {}),
  overview: () => req<Overview>("GET", "/api/overview"),
  agents: () => req<AgentInfo[]>("GET", "/api/agents"),
  projects: () => req<Project[]>("GET", "/api/projects"),
  addProject: (path: string) => req<Project>("POST", "/api/projects", { path }),
  removeProject: (id: string) => req<{ ok: true }>("DELETE", `/api/projects/${encodeURIComponent(id)}`),
  browse: (path?: string) => req<FolderEntry[]>("GET", `/api/fs/browse${qs({ path })}`),
  tree: (project: string, path = "") => req<FolderEntry[]>("GET", `/api/fs/tree${qs({ project, path })}`),
  file: (project: string, path: string) => req<{ path: string; content: string; language: string; truncated: boolean; gitDiff?: string }>("GET", `/api/fs/file${qs({ project, path })}`),
  sessions: (f: { project?: string; agent?: AgentKind; status?: string; q?: string; limit?: number } = {}) => req<SessionSummary[]>("GET", `/api/sessions${qs(f)}`),
  session: (id: string, before?: string, limit?: number) => req<SessionDetail>("GET", `/api/sessions/${encodeURIComponent(id)}${qs({ before, limit })}`),
  accounts: () => req<Account[]>("GET", "/api/accounts"),
  createAccount: (agent: AgentKind, profile: string) => req<Account>("POST", "/api/accounts", { agent, profile }),
  loginAccount: (id: string) => req<PtyInfo>("POST", `/api/accounts/${encodeURIComponent(id)}/login`),
  updateAccount: (id: string, patch: { priority?: number }) => req<Account>("PATCH", `/api/accounts/${encodeURIComponent(id)}`, patch),
  ptys: () => req<PtyInfo[]>("GET", "/api/pty"),
  startPty: (r: StartSessionRequest) => req<PtyInfo>("POST", "/api/pty", r),
  ptyInput: (id: string, data: string) => req<{ ok: true }>("POST", `/api/pty/${id}/input`, { data }),
  ptyMessage: (id: string, text: string) => req<{ ok: true }>("POST", `/api/pty/${id}/message`, { text }),
  ptyResize: (id: string, cols: number, rows: number) => req<{ ok: true }>("POST", `/api/pty/${id}/resize`, { cols, rows }),
  ptyInterrupt: (id: string) => req<{ ok: true }>("POST", `/api/pty/${id}/interrupt`),
  ptyStop: (id: string) => req<{ ok: true }>("DELETE", `/api/pty/${id}`),
  switchAccount: (id: string, accountId: string) => req<PtyInfo>("POST", `/api/pty/${id}/switch-account`, { accountId }),
  approvals: () => req<ApprovalRequest[]>("GET", "/api/approvals"),
  resolveApproval: (id: string, key: string) => req<{ ok: true }>("POST", `/api/approvals/${id}`, { key }),
};

// ---------------- WebSocket with auto-reconnect ----------------
type Listener = (m: ServerWsMessage) => void;
export type WsState = "connecting" | "open" | "closed";

class Live {
  private ws?: WebSocket;
  private listeners = new Set<Listener>();
  private stateListeners = new Set<(s: WsState) => void>();
  private subs = new Set<string>();
  private retry = 0;
  private heartbeat?: number;

  // A suspended phone can retain an OPEN socket after the TCP connection dies.
  probe() {
    const ws = this.ws;
    if (!ws || ws.readyState > 1) { this.connect(); return; }
    if (this.heartbeat !== undefined) return;
    this.heartbeat = window.setTimeout(() => {
      this.heartbeat = undefined;
      if (ws !== this.ws) return;
      ws.close();
      this.connect();
    }, 5000);
    this.send({ type: "ping" });
  }
  private alive() {
    clearTimeout(this.heartbeat);
    this.heartbeat = undefined;
  }
  state: WsState = "closed";

  connect() {
    if (this.ws && this.ws.readyState <= 1) return;
    this.setState("connecting");
    const url = baseUrl().replace(/^http/, "ws") + `/ws?token=${encodeURIComponent(getToken())}` + (getSession() ? `&session=${encodeURIComponent(getSession())}` : "");
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.onopen = () => { if (this.ws !== ws) return; this.alive(); this.retry = 0; this.setState("open"); for (const p of this.subs) this.send({ type: "subscribe", ptyId: p }); };
    ws.onmessage = (e) => { if (this.ws !== ws) return; this.alive(); const m = JSON.parse(e.data) as ServerWsMessage; for (const l of this.listeners) l(m); };
    ws.onclose = (e) => {
      if (this.ws !== ws) return;
      this.alive();
      if (e.code === 4403 && location.pathname !== "/mfa") { location.replace("/mfa"); return; } // second factor needed
      this.setState("closed"); setTimeout(() => this.connect(), Math.min(10000, 500 * 2 ** this.retry++));
    };
  }
  private setState(s: WsState) { this.state = s; for (const l of this.stateListeners) l(s); }
  send(m: ClientWsMessage) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(m)); }
  on(l: Listener) { this.listeners.add(l); return () => { this.listeners.delete(l); }; }
  onState(l: (s: WsState) => void) { this.stateListeners.add(l); return () => { this.stateListeners.delete(l); }; }
  subscribe(ptyId: string) { this.subs.add(ptyId); this.send({ type: "subscribe", ptyId }); }
  unsubscribe(ptyId: string) { this.subs.delete(ptyId); this.send({ type: "unsubscribe", ptyId }); }
}
export const live = new Live();
