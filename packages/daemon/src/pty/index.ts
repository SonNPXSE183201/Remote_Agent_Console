import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { spawn, type IPty } from "node-pty";
import type { AgentKind, ApprovalRequest, PtyInfo, StartSessionRequest } from "@rac/shared";
import type { AccountsService, Bus, DaemonConfig, ProjectsService, PtyService, SessionIndexService } from "../context.js";
import { ACTIVE_OUTPUT_MS, detect, type Detection } from "./detect.js";
import { prepareLaunch } from "./launch.js";
import { dimension, httpError, messageText, startRequest, stringField } from "./routes.js";
import { Scrollback } from "./scrollback.js";
import { TerminalTail } from "./terminal-tail.js";

export { registerPtyRoutes } from "./routes.js";

const OUTPUT_BATCH_MS = 16;
const BOOT_QUIET_MS = 800;
const BOOT_LIMIT_MS = 20_000;
const SESSION_INTERVAL_MS = 2_000;
const SESSION_LIMIT_MS = 60_000;
const CTRL_C = "\x03";

interface PendingApproval {
  request: ApprovalRequest;
  signature: string;
  submitted: boolean;
}

interface Run {
  trustAttempts?: number;
  trustAt?: number;
  trustTimer?: NodeJS.Timeout;
  info: PtyInfo;
  process: IPty;
  tail: TerminalTail;
  nativeId?: string;
  lastOutput?: number;
  lastInterrupt?: number;
  ready: PromiseWithResolvers<void>;
  exited: PromiseWithResolvers<void>;
  paste: Promise<void>;
  abort: AbortController;
  bootTimer?: NodeJS.Timeout;
  bootQuiet?: NodeJS.Timeout;
  statusTimer?: NodeJS.Timeout;
  linkTimer?: NodeJS.Timeout;
  approval?: PendingApproval;
  quotaMarked: boolean;
  stop?: Promise<void>;
  exitCode?: number | null;
}

interface Slot {
  run: Run;
  effort?: StartSessionRequest["effort"];
  login: boolean;
  scrollback: Scrollback;
  output: string[];
  outputTimer?: NodeJS.Timeout;
  replacing: boolean;
  switchTask?: Promise<PtyInfo>;
  cancelSwitch?: boolean;
}

export function createPtyService(
  _config: DaemonConfig,
  bus: Bus,
  { accounts, index, projects }: { accounts: AccountsService; index: SessionIndexService; projects: ProjectsService },
): PtyService {
  const slots = new Map<string, Slot>();
  const liveOwners = new Map<string, Run>();
  const pending = new Map<string, PendingApproval>();

  function slotFor(ptyId: string): Slot {
    const slot = slots.get(ptyId);
    if (!slot) throw httpError(404, "Unknown PTY");
    return slot;
  }

  function assertWritable(run: Run): void {
    if (run.exitCode !== undefined || run.abort.signal.aborted) throw httpError(409, "PTY is closing");
  }

  function publish(run: Run): void {
    const { sessionId, ptyId, status, accountId } = run.info;
    if (sessionId && liveOwners.get(sessionId) === run) index.setLive(sessionId, { ptyId, status, accountId });
    bus.broadcast({ type: "pty", pty: { ...run.info } });
  }

  function link(run: Run, nativeId: string): void {
    run.nativeId = nativeId;
    run.info.sessionId = `${run.info.agent}:${nativeId}`;
    liveOwners.set(run.info.sessionId, run);
  }

  function pollForSession(run: Run, started: Date): void {
    if (run.abort.signal.aborted || Date.now() - started.getTime() >= SESSION_LIMIT_MS) return;
    run.linkTimer = setTimeout(async () => {
      if (run.abort.signal.aborted) return;
      const { agent, projectPath } = run.info;
      const found = await index.findNewSession(agent, projectPath, started).catch(() => undefined);
      if (run.abort.signal.aborted) return;
      if (found && !liveOwners.has(found.id) && Date.now() - started.getTime() <= SESSION_LIMIT_MS) {
        link(run, found.nativeId);
        publish(run);
        if (run.approval) {
          run.approval.request = { ...run.approval.request, sessionId: run.info.sessionId };
          bus.broadcast({ type: "approval", approval: run.approval.request });
        }
      } else {
        pollForSession(run, started);
      }
    }, SESSION_INTERVAL_MS).unref();
  }

  function clearApproval(run: Run): void {
    if (!run.approval) return;
    const { id } = run.approval.request;
    run.approval = undefined;
    pending.delete(id);
    bus.broadcast({ type: "approval-resolved", id });
  }

  function updateApproval(run: Run, detected: Detection["approval"]): void {
    const signature = detected && JSON.stringify(detected);
    if (signature === run.approval?.signature) return;
    clearApproval(run);
    if (!detected || !signature) return;
    const request: ApprovalRequest = {
      ...detected,
      id: randomUUID(),
      ptyId: run.info.ptyId,
      agent: run.info.agent,
      sessionId: run.info.sessionId,
      at: new Date().toISOString(),
    };
    run.approval = { request, signature, submitted: false };
    pending.set(request.id, run.approval);
    bus.broadcast({ type: "approval", approval: request });
  }

  // Folder-trust dialogs (Claude "Trust this repository?", Codex "Do you trust the contents of this directory?",
  // agy "Trust this folder?") block startup. The folder is already on the user's allow-list, so accept the
  // default "Yes" once per run. Typed prompts wait for readiness, which only happens after the dialog is gone.
  const TRUST_RE = /trust this (?:repository|folder|directory|workspace)\?|do you trust the (?:files|contents|authors)|trust the files in this folder/i;
  function answerTrust(run: Run): boolean {
    if (run.exitCode !== undefined || (run.trustAttempts ?? 0) >= 4) return false;
    const lines = run.tail.text().split("\n").slice(-30);
    const at = lines.findLastIndex((l) => TRUST_RE.test(l));
    if (at < 0 || !projects.isAllowed(run.info.projectPath)) return false;
    // Dialog still on screen. Wait until it has rendered (quiet 300 ms) and space attempts 1.5 s apart.
    const now = performance.now();
    const quiet = run.lastOutput === undefined ? Infinity : now - run.lastOutput;
    if (quiet < 300 || (run.trustAt !== undefined && now - run.trustAt < 1500)) {
      clearTimeout(run.trustTimer);
      run.trustTimer = setTimeout(() => updateStatus(run), 350).unref();
      return true;
    }
    // Options may share a line with the question; split on the cursor glyphs too.
    const opts = lines.slice(at).join("\n").split(/\n|(?=[❯›>]\s)|(?=\s{2,}(?:\d+\.\s*)?(?:yes|no)\b)/i).map((x) => x.trim()).filter(Boolean)
      .filter((x) => /^(?:[❯›>]\s*)?(?:\d+\.\s*)?(?:yes|no|trust|don't|do not|exit|quit|cancel)\b/i.test(x));
    const cursor = Math.max(0, opts.findIndex((x) => /^[❯›>]/.test(x)));
    const yes = opts.findIndex((x) => /^(?:[❯›>]\s*)?(?:\d+\.\s*)?(?:yes|trust)\b/i.test(x));
    const numbered = yes >= 0 && /^(?:[❯›>]\s*)?(\d+)\./.exec(opts[yes]);
    let keys = "\r";
    if (numbered) keys = numbered[1]; // numbered menus select by digit (Codex style)
    else if (yes >= 0 && yes !== cursor) keys = (yes > cursor ? "\x1b[B" : "\x1b[A").repeat(Math.abs(yes - cursor)) + "\r";
    run.trustAttempts = (run.trustAttempts ?? 0) + 1;
    run.trustAt = now;
    clearTimeout(run.bootQuiet); run.bootQuiet = undefined;
    try { run.process.write(keys); if (numbered) setTimeout(() => { try { run.process.write("\r"); } catch { /* exited */ } }, 150).unref(); } catch { /* exited */ }
    clearTimeout(run.trustTimer);
    run.trustTimer = setTimeout(() => updateStatus(run), 1600).unref();
    return true;
  }

  function updateStatus(run: Run): void {
    if (run.abort.signal.aborted) return;
    if (answerTrust(run)) return;
    const quietMs = run.lastOutput === undefined ? Infinity : performance.now() - run.lastOutput;
    const result = detect(run.info.agent, run.tail.text(), quietMs);
    if (result.status !== run.info.status) {
      run.info.status = result.status;
      publish(run);
    }
    updateApproval(run, result.approval);
    if (result.status === "quota" && run.info.accountId && !run.quotaMarked) {
      run.quotaMarked = true;
      void accounts.markExhausted(run.info.accountId).catch(() => { run.quotaMarked = false; });
    }
    clearTimeout(run.statusTimer);
    if (quietMs < ACTIVE_OUTPUT_MS) {
      run.statusTimer = setTimeout(() => updateStatus(run), ACTIVE_OUTPUT_MS - quietMs).unref();
    }
  }

  function flushOutput(slot: Slot): void {
    clearTimeout(slot.outputTimer);
    slot.outputTimer = undefined;
    const data = slot.output.join("");
    slot.output = [];
    if (!data) return;
    slot.scrollback.push(data);
    bus.broadcast({ type: "output", ptyId: slot.run.info.ptyId, data });
  }

  function appendOutput(slot: Slot, data: string): void {
    slot.output.push(data);
    slot.outputTimer ??= setTimeout(() => {
      flushOutput(slot);
      updateStatus(slot.run);
    }, OUTPUT_BATCH_MS).unref();
  }

  function markReady(run: Run): void {
    if (answerTrust(run)) return; // dialog visible: keep waiting for the real input box
    clearTimeout(run.bootTimer);
    clearTimeout(run.bootQuiet);
    run.bootTimer = undefined;
    run.ready.resolve();
  }

  function queueMessage(run: Run, text: string): Promise<void> {
    const job = run.paste.then(async () => {
      await run.ready.promise;
      assertWritable(run);
      run.process.write(`\x1b[200~${text}\x1b[201~`);
      // TUIs treat an Enter that arrives right after a paste as part of the paste (newline), so wait.
      await delay(450, undefined, { signal: run.abort.signal }).catch(() => {});
      assertWritable(run);
      run.process.write("\r");
      // Verify submission: if the start of the text is still sitting on the input line, press Enter again.
      // Match the whole first line exactly (to end of line) so ghost-text prompt suggestions such as
      // "Reply with exactly: PONG-11" never count as our unsent "Reply with exactly: PONG-9".
      const firstLine = text.trim().split("\n")[0];
      const probe = firstLine.length <= 100 && !text.trim().includes("\n") ? firstLine : "";
      for (let i = 0; i < 2 && probe; i++) {
        await delay(1200, undefined, { signal: run.abort.signal }).catch(() => {});
        if (run.exitCode !== undefined) return;
        const tailLines = run.tail.text().split("\n").slice(-6).join("\n");
        const stillTyped = new RegExp(`[❯›>]\\s*${probe.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*(?:$|\\n|─)`, "m").test(tailLines);
        const busy = /esc to interrupt|working|thinking|…/i.test(tailLines);
        if (!stillTyped || busy) break;
        run.process.write("\r");
      }
    });
    run.paste = job.catch(() => {});
    return job;
  }

  function removeSlot(slot: Slot, code: number | null): void {
    const { ptyId } = slot.run.info;
    if (slots.get(ptyId) !== slot) return;
    flushOutput(slot);
    slots.delete(ptyId);
    bus.broadcast({ type: "pty-exit", ptyId, code });
  }

  function finishRun(slot: Slot, run: Run, code: number | null): void {
    if (run.exitCode !== undefined) return;
    run.exitCode = code;
    if (slot.output.length) {
      flushOutput(slot);
      updateStatus(run);
    }
    run.abort.abort();
    markReady(run);
    clearTimeout(run.statusTimer);
    clearTimeout(run.linkTimer);
    clearApproval(run);
    const { sessionId } = run.info;
    if (sessionId && liveOwners.get(sessionId) === run) {
      const other = [...slots.values()].map(({ run }) => run).find((candidate) =>
        candidate.info.sessionId === sessionId && !candidate.abort.signal.aborted);
      if (other) {
        liveOwners.set(sessionId, other);
        index.setLive(sessionId, { ptyId: other.info.ptyId, status: other.info.status, accountId: other.info.accountId });
      } else {
        liveOwners.delete(sessionId);
        index.setLive(sessionId, null);
      }
    }
    if (!slot.replacing) removeSlot(slot, code);
    run.exited.resolve();
  }

  function spawnRun(
    req: StartSessionRequest,
    launch: ReturnType<typeof prepareLaunch>,
    login: boolean,
    previous?: Slot,
  ): PtyInfo {
    const cols = req.cols ?? 120;
    const rows = req.rows ?? 30;
    const started = new Date();
    const terminal = spawn(launch.command, launch.args, {
      cwd: req.projectPath,
      name: "xterm-256color",
      env: launch.env,
      cols,
      rows,
    });
    const info: PtyInfo = {
      ptyId: previous?.run.info.ptyId ?? randomUUID(),
      agent: req.agent,
      accountId: req.accountId,
      projectPath: req.projectPath,
      startedAt: started.toISOString(),
      pid: terminal.pid,
      status: "running",
      cols,
      rows,
    };
    const run: Run = {
      info, process: terminal, tail: new TerminalTail(cols, rows),
      ready: Promise.withResolvers(), exited: Promise.withResolvers(), paste: Promise.resolve(),
      abort: new AbortController(), quotaMarked: false,
    };
    const slot: Slot = previous ?? {
      run, effort: req.effort, login, scrollback: new Scrollback(), output: [], replacing: false,
    };
    slot.run = run;
    slot.replacing = false;
    slots.set(info.ptyId, slot);
    run.bootTimer = setTimeout(() => {
      markReady(run);
      if (run.lastOutput === undefined) updateStatus(run);
    }, BOOT_LIMIT_MS).unref();
    terminal.onData((data) => {
      if (run.exitCode !== undefined) return;
      run.lastOutput = performance.now();
      if (run.bootTimer && !run.abort.signal.aborted) {
        if (run.bootQuiet) run.bootQuiet.refresh();
        else run.bootQuiet = setTimeout(() => markReady(run), BOOT_QUIET_MS).unref();
      }
      run.tail.write(data);
      appendOutput(slot, data);
    });
    terminal.onExit(({ exitCode, signal }) => finishRun(slot, run, signal ? null : exitCode ?? null));
    if (previous) appendOutput(slot, "\x1b[?1049l\r\n\x1b[0m[Đã chuyển tài khoản]\r\n");
    if (req.resumeNativeId) link(run, req.resumeNativeId);
    else if (!login) pollForSession(run, started);
    if (req.prompt) void queueMessage(run, req.prompt).catch(() => {});
    publish(run);
    return { ...info };
  }

  function stopRun(slot: Slot): Promise<void> {
    const run = slot.run;
    if (run.exitCode !== undefined) return run.exited.promise;
    if (run.stop) return run.stop;
    run.abort.abort();
    markReady(run);
    const writeCtrlC = () => { try { run.process.write(CTRL_C); } catch { /* The process may already have exited. */ } };
    writeCtrlC();
    const again = setTimeout(writeCtrlC, 150).unref();
    const force = setTimeout(() => {
      try {
        if (process.platform === "win32") {
          run.process.kill();
          // ConPTY defers node-pty operations until the first data event.
          if (run.lastOutput === undefined) process.kill(run.process.pid);
        } else {
          run.process.kill("SIGKILL");
        }
      } catch { /* onExit can already be pending. */ }
    }, 3_000).unref();
    const timeout = Promise.withResolvers<void>();
    const settle = setTimeout(() => {
      try {
        process.kill(run.process.pid, 0);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ESRCH") {
          finishRun(slot, run, null);
          return;
        }
      }
      run.info.status = "error";
      publish(run);
      timeout.reject(httpError(503, "PTY process did not exit"));
    }, 5_000).unref();
    run.stop = Promise.race([run.exited.promise, timeout.promise]).finally(() => {
      clearTimeout(again);
      clearTimeout(force);
      clearTimeout(settle);
      run.stop = undefined;
    });
    return run.stop;
  }

  async function getAccount(accountId: string, agent?: AgentKind) {
    const account = await accounts.get(accountId);
    if (!account) throw httpError(404, "Unknown account");
    if (agent && account.agent !== agent) throw httpError(400, "Account must use the same agent");
    return account;
  }

  function requireAllowed(projectPath: string): void {
    if (!projects.isAllowed(projectPath)) throw httpError(403, "Project path is not allowed");
  }

  async function switchRun(slot: Slot, accountId: string): Promise<PtyInfo> {
    const previous = slot.run;
    assertWritable(previous);
    const { agent, projectPath } = previous.info;
    if (slot.login) throw httpError(400, "Cannot switch an account login PTY");
    requireAllowed(projectPath);
    await getAccount(accountId, agent);
    const spec = await accounts.launchSpec(accountId, agent);
    assertWritable(previous);
    if (!previous.nativeId) throw httpError(409, "PTY is not linked to a session yet");
    const req = startRequest({
      ...previous.info, accountId, effort: slot.effort, resumeNativeId: previous.nativeId,
    });
    const launch = prepareLaunch(spec, req, false);
    requireAllowed(projectPath);
    slot.replacing = true;
    try {
      await stopRun(slot);
      if (slot.cancelSwitch) throw httpError(409, "PTY was stopped during the account switch");
      requireAllowed(projectPath);
      return spawnRun(req, launch, false, slot);
    } catch (error) {
      slot.replacing = false;
      if (previous.exitCode !== undefined) removeSlot(slot, previous.exitCode);
      throw error;
    }
  }

  return {
    list: () => [...slots.values()].map(({ run }) => ({ ...run.info })),
    get: (ptyId) => {
      const info = slots.get(ptyId)?.run.info;
      return info && { ...info };
    },
    async start(input) {
      const req = startRequest(input);
      requireAllowed(req.projectPath);
      // Resuming a session that already runs here would open the same conversation twice; the CLI
      // then locks one copy ("This conversation is open in another app"). Hand back the live PTY.
      const owner = req.resumeNativeId ? liveOwners.get(`${req.agent}:${req.resumeNativeId}`) : undefined;
      if (owner && owner.exitCode === undefined && !owner.abort.signal.aborted) {
        if (req.prompt) void queueMessage(owner, req.prompt).catch(() => {});
        return { ...owner.info };
      }
      const account = req.accountId
        ? await getAccount(req.accountId, req.agent)
        : await accounts.defaultFor(req.agent) ?? await accounts.get(`${req.agent}:default`);
      req.accountId = account?.id;
      const spec = await accounts.launchSpec(req.accountId, req.agent);
      requireAllowed(req.projectPath);
      return spawnRun(req, prepareLaunch(spec, req, false), false);
    },
    write(ptyId, data) {
      const { run } = slotFor(ptyId);
      assertWritable(run);
      run.process.write(stringField(data, "data", true));
    },
    async message(ptyId, text) {
      const { run } = slotFor(ptyId);
      assertWritable(run);
      await queueMessage(run, messageText(text));
    },
    resize(ptyId, cols, rows) {
      const { run } = slotFor(ptyId);
      assertWritable(run);
      cols = dimension(cols, "cols");
      rows = dimension(rows, "rows");
      if (cols === run.info.cols && rows === run.info.rows) return;
      run.process.resize(cols, rows);
      run.tail.resize(cols, rows);
      Object.assign(run.info, { cols, rows });
      bus.broadcast({ type: "pty", pty: { ...run.info } });
    },
    interrupt(ptyId) {
      const { run } = slotFor(ptyId);
      assertWritable(run);
      const now = performance.now();
      const repeated = run.lastInterrupt !== undefined && now - run.lastInterrupt <= 1_500;
      run.process.write(repeated ? CTRL_C : "\x1b");
      run.lastInterrupt = repeated ? undefined : now;
    },
    async stop(ptyId) {
      const slot = slotFor(ptyId);
      if (slot.replacing) slot.cancelSwitch = true;
      await stopRun(slot);
      if (slot.cancelSwitch) await slot.switchTask?.catch(() => {});
    },
    async switchAccount(ptyId, accountId) {
      const slot = slotFor(ptyId);
      if (slot.switchTask) throw httpError(409, "PTY is already switching accounts");
      slot.switchTask = switchRun(slot, stringField(accountId, "accountId"));
      try {
        return await slot.switchTask;
      } finally {
        slot.switchTask = undefined;
        slot.cancelSwitch = false;
      }
    },
    scrollback: (ptyId) => slots.get(ptyId)?.scrollback.text() ?? "",
    approvals: () => [...pending.values()].map(({ request }) => structuredClone(request)),
    resolveApproval(id, key) {
      const approval = pending.get(id);
      if (!approval) throw httpError(404, "Unknown approval");
      const { run } = slotFor(approval.request.ptyId);
      assertWritable(run);
      // Recheck the screen if output has arrived since the last broadcast. A
      // delayed click must not submit a key to a different prompt.
      const current = detect(run.info.agent, run.tail.text(), performance.now() - (run.lastOutput ?? 0)).approval;
      if (!current || JSON.stringify(current) !== approval.signature) throw httpError(409, "Approval prompt has changed");
      if (!approval.request.options.some((option) => option.key === key)) throw httpError(400, "Invalid approval key");
      if (approval.submitted) throw httpError(409, "Approval key already sent");
      run.process.write(key);
      approval.submitted = true;
    },
    async login(accountId) {
      const account = await getAccount(accountId);
      const req = { agent: account.agent, accountId, projectPath: homedir() };
      const spec = await accounts.launchSpec(accountId, account.agent);
      return spawnRun(req, prepareLaunch(spec, req, true), true);
    },
  };
}
