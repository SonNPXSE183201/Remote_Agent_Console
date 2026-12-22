import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Account, AgentKind, ServerWsMessage, SessionSummary } from "@rac/shared";
import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Bus, type AccountsService, type DaemonConfig, type ProjectsService, type PtyService, type SessionIndexService } from "../context.js";
import { createPtyService, registerPtyRoutes } from "./index.js";
import { prepareLaunch } from "./launch.js";

const projectPath = fileURLToPath(new URL("./fixtures", import.meta.url));
const fixture = path.join(projectPath, "fake-cli.mjs");
const config: DaemonConfig = { host: "127.0.0.1", port: 0, token: "fixture", dataDir: projectPath, allowedRoots: [projectPath], hostName: "test" };
const activeServices: PtyService[] = [];

function account(agent: AgentKind, profile: string): Account {
  return {
    agent, profile, id: `${agent}:${profile}`, label: profile,
    configDir: projectPath, loggedIn: true, priority: 0,
  };
}

function harness(options: { shim?: boolean; ignoreStop?: boolean } = {}) {
  const profiles = [account("claude", "default"), account("claude", "work"), account("codex", "default"), account("agy", "default")];
  const launchSpec = vi.fn<AccountsService["launchSpec"]>(async (accountId) => ({
    command: options.shim ? path.join(projectPath, "fake cli.cmd") : process.execPath,
    args: [...(options.shim ? [] : [fixture]), ...(options.ignoreStop ? ["--ignore-stop"] : [])],
    env: { RAC_FAKE_PROFILE: accountId ?? "none", FORCE_COLOR: "0" },
  }));
  const markExhausted = vi.fn<AccountsService["markExhausted"]>().mockResolvedValue(undefined);
  const accounts: AccountsService = {
    agents: vi.fn().mockResolvedValue([]),
    list: vi.fn().mockResolvedValue(profiles),
    get: vi.fn(async (id) => profiles.find((profile) => profile.id === id)),
    defaultFor: vi.fn(async (agent) => profiles.find((profile) => profile.agent === agent)),
    nextAvailable: vi.fn(), create: vi.fn(), update: vi.fn(), launchSpec, markExhausted,
  };
  const projects: ProjectsService = {
    isAllowed: (cwd) => path.resolve(cwd) === path.resolve(projectPath),
    list: vi.fn(), add: vi.fn(), remove: vi.fn(), byId: vi.fn(), browse: vi.fn(),
    tree: vi.fn(), file: vi.fn(), setStatsProvider: vi.fn(),
  };
  const newSession: SessionSummary = {
    id: "claude:fixture-session", agent: "claude", nativeId: "fixture-session",
    title: "Offline test", live: false, projectPath, updatedAt: new Date().toISOString(), status: "done",
  };
  const setLive = vi.fn<SessionIndexService["setLive"]>();
  const findNewSession = vi.fn<SessionIndexService["findNewSession"]>().mockResolvedValue(newSession);
  const index: SessionIndexService = {
    setLive, findNewSession, start: vi.fn(), list: vi.fn(), detail: vi.fn(),
  };
  const bus = new Bus();
  const events: ServerWsMessage[] = [];
  bus.onBroadcast((event) => events.push(event));
  const pty = createPtyService(config, bus, { projects, accounts, index });
  activeServices.push(pty);
  const output = () => events.flatMap((event) => event.type === "output" ? [event.data] : []).join("");
  return { config, bus, accounts, projects, index, pty, events, output, markExhausted, setLive, findNewSession, launchSpec };
}

afterEach(async () => {
  const services = activeServices.splice(0);
  await Promise.all(services.flatMap((pty) => pty.list().map(({ ptyId }) => pty.stop(ptyId))));
}, 10_000);

const until = (fn: () => unknown) => vi.waitFor(fn, { timeout: 4_000, interval: 30 });

describe("PTY service with offline CLI", () => {
  it("links, types after boot, resolves an approval, marks quota, switches accounts, and stops", async () => {
    const { pty, events, output, markExhausted, setLive, findNewSession } = harness();
    const start = Date.now();
    const original = await pty.start({
      agent: "claude", projectPath, prompt: "Hello\nworld", effort: "high", cols: 100, rows: 30,
    });
    const id = original.ptyId;
    expect(original.status).toBe("running");
    expect(original.accountId).toBe("claude:default");
    expect(events[0]).toEqual({ type: "pty", pty: original });
    await until(() => expect(output()).toContain("FAKE READY"));
    await until(() => expect(output()).toContain('ECHO "Hello\\nworld"'));
    expect(Date.now() - start).toBeGreaterThanOrEqual(900);
    expect(output()).toContain("PASTING");
    expect(output()).toContain("ENV claude:default 1");
    expect(output()).toContain("ARGS []");

    await until(() => expect(pty.get(id)?.sessionId).toBe("claude:fixture-session"));
    expect(findNewSession).toHaveBeenCalledWith("claude", projectPath, new Date(original.startedAt));
    await until(() => expect(pty.get(id)?.status).toBe("waiting"));
    expect(setLive).toHaveBeenCalledWith("claude:fixture-session", { ptyId: id, status: "waiting", accountId: "claude:default" });

    pty.resize(id, 101, 32);
    expect(pty.get(id)).toMatchObject({ cols: 101, rows: 32 });
    await pty.message(id, "approval");
    await until(() => expect(pty.approvals()).toHaveLength(1));
    const [approval] = pty.approvals();
    expect(approval).toMatchObject({
      ptyId: id, sessionId: "claude:fixture-session", summary: "git status --short",
      options: [{ key: "1", label: "Cho phép 1 lần" }, { key: "2", label: "Luôn cho phép" }, { key: "3", label: "Từ chối" }],
    });
    expect(events).toContainEqual({ type: "approval", approval });
    expect(() => pty.resolveApproval(approval.id, "0")).toThrow("Invalid approval key");
    pty.resolveApproval(approval.id, "2");
    await until(() => expect(output()).toContain("ANSWER 2"));
    await until(() => expect(pty.approvals()).toEqual([]));
    expect(events).toContainEqual({ type: "approval-resolved", id: approval.id });

    pty.interrupt(id);
    await until(() => expect(output()).toContain("ESC"));
    pty.interrupt(id);
    await until(() => expect(output()).toContain("CTRL-C 1"));
    await pty.message(id, "quota");
    await until(() => expect(pty.get(id)?.status).toBe("quota"));
    expect(markExhausted).toHaveBeenCalledExactlyOnceWith("claude:default");

    await expect(pty.switchAccount(id, "codex:default")).rejects.toMatchObject({ statusCode: 400 });
    const switched = await pty.switchAccount(id, "claude:work");
    expect(switched).toMatchObject({
      ptyId: id, sessionId: "claude:fixture-session", accountId: "claude:work", projectPath, cols: 101, rows: 32,
    });
    expect(switched.pid).not.toBe(original.pid);
    await until(() => expect(output()).toContain('ARGS ["--resume","fixture-session"]'));
    expect(output()).toContain("ENV claude:work 1");
    expect(pty.scrollback(id)).toContain('ECHO "Hello\\nworld"');
    expect(pty.scrollback(id)).toContain("Đã chuyển tài khoản");
    expect(events.some((event) => event.type === "pty-exit")).toBe(false);

    await pty.stop(id);
    expect(pty.get(id)).toBeUndefined();
    expect(events).toContainEqual({ type: "pty-exit", ptyId: id, code: 0 });
    expect(setLive).toHaveBeenLastCalledWith("claude:fixture-session", null);
  }, 15_000);

  it("resumes PC history immediately and delivers prompt and model changes to the same PTY", async () => {
    const { pty, output, findNewSession, setLive } = harness();
    const run = await pty.start({ agent: "claude", projectPath, resumeNativeId: "pc-id", prompt: "Tiếp tục", model: "opus" });
    expect(run.sessionId).toBe("claude:pc-id");
    expect(setLive).toHaveBeenCalledWith(run.sessionId, expect.objectContaining({ ptyId: run.ptyId }));
    await until(() => expect(output()).toContain('ARGS ["--resume","pc-id","--model","opus"]'));
    await until(() => expect(output()).toContain('ECHO "Tiếp tục"'));
    await pty.message(run.ptyId, "/model sonnet");
    await until(() => expect(output()).toContain('ECHO "/model sonnet"'));
    expect(findNewSession).not.toHaveBeenCalled();
  }, 12_000);

  it("hands back the live PTY instead of opening the same session a second time", async () => {
    const { pty, output } = harness();
    const first = await pty.start({ agent: "claude", projectPath, resumeNativeId: "fixture-session" });
    await until(() => expect(output()).toContain("FAKE READY"));
    const again = await pty.start({ agent: "claude", projectPath, resumeNativeId: "fixture-session", prompt: "thêm việc" });
    expect(again.ptyId).toBe(first.ptyId);
    expect(pty.list()).toHaveLength(1);
    await until(() => expect(output()).toContain("thêm việc"));
    await pty.stop(first.ptyId);
  }, 12_000);

  it("force-stops a child that ignores Ctrl+C after the grace period", async () => {
    const { pty, output, events } = harness({ ignoreStop: true });
    const info = await pty.start({ agent: "claude", projectPath, resumeNativeId: "fixture-session" });
    await until(() => expect(output()).toContain("FAKE READY"));
    const start = Date.now();
    await pty.stop(info.ptyId);
    expect(Date.now() - start).toBeGreaterThanOrEqual(2_950);
    expect(pty.get(info.ptyId)).toBeUndefined();
    expect(() => process.kill(info.pid, 0)).toThrow();
    expect(events).toContainEqual(expect.objectContaining({ type: "pty-exit", ptyId: info.ptyId }));
  }, 10_000);

  it.skipIf(process.platform !== "win32")("runs Codex resume and login through a Windows batch launcher", async () => {
    const { pty, output, findNewSession } = harness({ shim: true });
    const resumed = await pty.start({ agent: "codex", projectPath, resumeNativeId: "fixture-session", effort: "medium", model: "test-codex" });
    await until(() => expect(output()).toContain('ARGS ["resume","fixture-session","-c","check_for_update_on_startup=false","-m","test-codex","-c","model_reasoning_effort=medium"]'));
    expect(resumed.sessionId).toBe("codex:fixture-session");
    await pty.stop(resumed.ptyId);
    const login = await pty.login("codex:default");
    expect(login.projectPath).toBe(homedir());
    expect(login.sessionId).toBeUndefined();
    await until(() => expect(output()).toContain('ARGS ["-c","check_for_update_on_startup=false","login"]'));
    expect(findNewSession).not.toHaveBeenCalled();
    await pty.stop(login.ptyId);
  }, 10_000);
});

it("builds the Agy launch arguments without mutating the spec", () => {
  const spec = { command: "agy.exe", args: ["--fixture"], env: { FORCE_COLOR: "0" } };
  expect(prepareLaunch(spec, {
    agent: "agy", projectPath, resumeNativeId: "agy-session", effort: "low",
  }, false)).toMatchObject({ args: ["--fixture", "--conversation", "agy-session", "--effort", "low"], env: { FORCE_COLOR: "1" } });
  expect(prepareLaunch(spec, { agent: "agy", projectPath }, true).args).toEqual(["--fixture", "login"]);
  expect(spec.args).toEqual(["--fixture"]);
});

it("validates the PTY and approval routes", async () => {
  const ctx = harness();
  const app = Fastify();
  registerPtyRoutes(app, ctx);
  try {
    expect((await app.inject({ method: "GET", url: "/api/pty" })).json()).toEqual([]);
    expect((await app.inject({ method: "GET", url: "/api/approvals" })).json()).toEqual([]);
    for (const data of [
      { agent: "invalid", projectPath }, { agent: "claude", projectPath: "." },
      { agent: "claude", projectPath, cols: "100" }, { agent: "claude", projectPath, rows: 1.5 },
      { agent: "claude", projectPath, effort: "max" }, { agent: "claude", projectPath, resumeNativeId: "--dangerous" },
      { agent: "claude", projectPath, model: "--flag" }, { agent: "codex", projectPath, model: "x\ny" },
      { agent: "agy", projectPath, model: "opus" },
      { agent: "claude", projectPath, prompt: "\x1b[201~" },
    ]) {
      expect((await app.inject({ method: "POST", url: "/api/pty", payload: data })).statusCode).toBe(400);
    }
    expect((await app.inject({ method: "POST", url: "/api/pty", payload: { agent: "claude", projectPath: homedir() } })).statusCode).toBe(403);
    expect(ctx.launchSpec).not.toHaveBeenCalled();
    for (const [route, payload] of [
      ["input", { data: "key" }], ["message", { text: "question" }], ["resize", { cols: 80, rows: 24 }],
      ["interrupt", undefined], ["switch-account", { accountId: "claude:work" }],
    ] as const) {
      expect((await app.inject({ method: "POST", url: `/api/pty/missing/${route}`, payload })).statusCode).toBe(404);
    }
    expect((await app.inject({ method: "DELETE", url: "/api/pty/missing" })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: "/api/approvals/missing", payload: { key: "y" } })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: "/api/approvals/missing", payload: { key: true } })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: "/api/pty/missing/message", payload: [] })).statusCode).toBe(400);
  } finally {
    await app.close();
  }
});
