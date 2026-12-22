import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import Fastify from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ServerWsMessage } from "@rac/shared";
import { Bus, type Ctx, type DaemonConfig } from "../context.js";
import { buildServer } from "../server.js";
import { ChatTail } from "./chat.js";
import { codexModels, listModels } from "./models.js";
import { parseAgyList, parseDbTime } from "./agy.js";
import { detectTargets, extractCdDir, linkDelegations } from "./delegation.js";
import { registerSessionRoutes } from "./routes.js";
import { createSessionIndex, type IndexOptions } from "./service.js";
import { fileUriToPath, isSameOrUnder, normPath, patchToDiff } from "./util.js";

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");
const CLAUDE_ID = "11111111-1111-4111-8111-111111111111";
const CODEX_ID = "22222222-2222-4222-8222-222222222222";

let tmp: string;
let config: DaemonConfig;
let opts: IndexOptions;
const open: { stop(): Promise<void> }[] = [];

beforeEach(() => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "rac-index-test-"));
  config = { host: "127.0.0.1", port: 0, token: "t", dataDir: tmp, allowedRoots: [], hostName: "test" };
  opts = {
    claudeProjectsDirs: [path.join(tmp, "claude")],
    codexSessionsDir: path.join(tmp, "codex"),
    agyHome: path.join(tmp, "agy"),
    agyList: async () => "",
    watch: false,
    pollMs: 0,
  };
  mkdirSync(path.join(tmp, "claude"), { recursive: true });
  mkdirSync(path.join(tmp, "codex"), { recursive: true });
});

afterEach(async () => {
  for (const i of open.splice(0)) await i.stop();
  rmSync(tmp, { recursive: true, force: true });
});

function putClaude(id: string, content: string | Buffer, project = "D--Proj-App", mtime?: Date): string {
  const dir = path.join(tmp, "claude", project);
  mkdirSync(dir, { recursive: true });
  const f = path.join(dir, `${id}.jsonl`);
  writeFileSync(f, content);
  if (mtime) utimesSync(f, mtime, mtime);
  return f;
}

function putCodex(id: string, content: string | Buffer, mtime?: Date): string {
  const dir = path.join(tmp, "codex", "2026", "01", "01");
  mkdirSync(dir, { recursive: true });
  const f = path.join(dir, `rollout-2026-01-01T10-00-00-${id}.jsonl`);
  writeFileSync(f, content);
  if (mtime) utimesSync(f, mtime, mtime);
  return f;
}

async function startIndex(extra: Partial<IndexOptions> = {}, bus = new Bus()) {
  const idx = createSessionIndex(config, bus, { ...opts, ...extra });
  open.push(idx);
  await idx.start();
  await idx.settled();
  return idx;
}

const fix = (name: string) => readFileSync(path.join(FIX, name), "utf8");

describe("util", () => {
  it("normalizes Windows path variants", () => {
    expect(normPath("D:/Proj/App/")).toBe("d:\\proj\\app");
    expect(normPath("d:\\PROJ\\app")).toBe("d:\\proj\\app");
    expect(normPath("\\\\?\\C:\\Users\\X")).toBe("c:\\users\\x");
    expect(normPath("C:")).toBe("c:\\");
  });
  it("matches same folder and subfolders only", () => {
    expect(isSameOrUnder("D:\\Proj\\App", "d:/proj/app/")).toBe(true);
    expect(isSameOrUnder("d:/proj/app/src/x", "D:\\Proj\\App")).toBe(true);
    expect(isSameOrUnder("D:\\Proj\\Application", "D:\\Proj\\App")).toBe(false);
    expect(isSameOrUnder("E:\\Proj\\App", "D:\\Proj\\App")).toBe(false);
    expect(isSameOrUnder("D:\\x", "D:\\")).toBe(true);
    expect(isSameOrUnder(undefined, "D:\\")).toBe(false);
  });
  it("converts file URIs", () => {
    expect(fileUriToPath("file:///d%3A/PRM393/RecipeHub")).toBe("d:\\PRM393\\RecipeHub");
    expect(fileUriToPath("file:///D:/D%E1%BB%B1%20%C3%A1n/x")).toBe("D:\\Dự án\\x");
  });
  it("converts apply_patch blocks", () => {
    const p = patchToDiff("*** Begin Patch\n*** Update File: a.ts\n@@\n-x\n+y\n*** Delete File: b.ts\n*** End Patch")!;
    expect(p.files).toEqual(["a.ts", "b.ts"]);
    expect(p.diff).toContain("--- a/a.ts");
    expect(p.diff).toContain("+++ /dev/null");
    expect(patchToDiff("just text")).toBeUndefined();
  });
});

describe("Claude sessions", () => {
  it("extracts the title, skipping command/caveat/system-reminder text", async () => {
    putClaude(CLAUDE_ID, fix("claude-basic.jsonl"));
    const idx = await startIndex();
    const [s] = await idx.list({});
    expect(s.id).toBe(`claude:${CLAUDE_ID}`);
    expect(s.title).toBe("Sửa lỗi đăng nhập trong auth.ts");
    expect(s.projectPath).toBe("D:\\Proj\\App");
    expect(s.branch).toBe("main");
    expect(s.agent).toBe("claude");
    expect(s.startedAt).toBe("2026-01-01T10:00:00.000Z");
    expect(s.status).toBe("error"); // last event is a failed tool result
    expect(s.live).toBe(false);
    expect(s.messageCount).toBe(5);
  });

  it("falls back to the ai-title/summary when no real prompt exists", async () => {
    const lines = [
      JSON.stringify({ type: "summary", summary: "Tổng kết phiên", leafUuid: "x" }),
      JSON.stringify({ parentUuid: null, isSidechain: false, cwd: "D:\\Proj\\App", sessionId: "s", type: "user", message: { role: "user", content: "<command-name>/clear</command-name>" }, timestamp: "2026-01-01T10:00:00Z" }),
    ];
    putClaude(CLAUDE_ID, lines.join("\n") + "\n");
    const idx = await startIndex();
    expect((await idx.list({}))[0].title).toBe("Tổng kết phiên");
  });

  it("maps messages: tool calls merged with results, diffs, errors", async () => {
    putClaude(CLAUDE_ID, fix("claude-basic.jsonl"));
    const idx = await startIndex();
    const d = (await idx.detail(`claude:${CLAUDE_ID}`))!;
    expect(d.hasMore).toBe(false);
    expect(d.messages.map((m) => m.role)).toEqual(["user", "assistant", "tool", "tool", "tool"]);
    const [user, asst, read, edit, bash] = d.messages;
    expect(user.text).toBe("Sửa lỗi đăng nhập   trong auth.ts");
    expect(asst.text).toBe("Mình sẽ xem file.");
    expect(read.tool).toMatchObject({ name: "Read", input: "D:\\Proj\\App\\auth.ts", output: "export const x = 1;", status: "ok" });
    expect(edit.tool?.name).toBe("Edit");
    expect(edit.tool?.diff).toContain("-b");
    expect(edit.tool?.diff).toContain("+B");
    expect(edit.tool?.diff).toContain("--- a/auth.ts");
    expect(bash.tool).toMatchObject({ name: "Bash", input: "npm test", output: "FAIL auth.test.ts", status: "error" });
    expect(new Set(d.messages.map((m) => m.id)).size).toBe(d.messages.length);
  });

  it("truncates tool output to 4 KB", async () => {
    const big = "x".repeat(20000);
    const lines = [
      JSON.stringify({ parentUuid: null, cwd: "D:\\P", type: "user", message: { role: "user", content: "hi" }, timestamp: "2026-01-01T10:00:00Z" }),
      JSON.stringify({ parentUuid: null, cwd: "D:\\P", type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "z", name: "Bash", input: { command: "cat big" } }] }, timestamp: "2026-01-01T10:00:01Z" }),
      JSON.stringify({ parentUuid: null, cwd: "D:\\P", type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "z", content: big }] }, timestamp: "2026-01-01T10:00:02Z" }),
    ];
    putClaude(CLAUDE_ID, lines.join("\n") + "\n");
    const idx = await startIndex();
    const d = (await idx.detail(`claude:${CLAUDE_ID}`))!;
    const out = d.messages[1].tool!.output!;
    expect(out.length).toBeLessThan(4200);
    expect(out.length).toBeGreaterThan(4000);
  });
});

describe("Codex sessions", () => {
  it("extracts title/cwd/branch and skips injected context", async () => {
    putCodex(CODEX_ID, fix("codex-basic.jsonl"));
    const idx = await startIndex();
    const [s] = await idx.list({});
    expect(s).toMatchObject({ id: `codex:${CODEX_ID}`, agent: "codex", title: "Thêm test cho module index", projectPath: "d:\\Proj\\App", branch: "dev", status: "done" });
    expect(s.messageCount).toBe(5); // user + assistant + 3 tool calls
  });

  it("maps messages with shell output, exit codes and apply_patch diffs", async () => {
    putCodex(CODEX_ID, fix("codex-basic.jsonl"));
    const idx = await startIndex();
    const d = (await idx.detail(`codex:${CODEX_ID}`))!;
    expect(d.messages.map((m) => m.role)).toEqual(["user", "assistant", "tool", "tool", "tool"]);
    const [, , sh, patch, fail] = d.messages;
    expect(sh.tool).toMatchObject({ name: "shell", input: "bash -lc ls src", output: "index.ts\n", status: "ok" });
    expect(patch.tool).toMatchObject({ name: "apply_patch", input: "src/index.ts, src/new.ts", status: "ok" });
    expect(patch.tool?.diff).toContain("--- a/src/index.ts");
    expect(patch.tool?.diff).toContain("+new line");
    expect(fail.tool).toMatchObject({ output: "boom", status: "error" });
  });
});

describe("agy", () => {
  it("parses `agy conversations list` output", () => {
    const rows = parseAgyList(fix("agy-list.txt"));
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", size: "7.6 MB", status: "idle" });
    expect(rows[0].title).toBe("Refactor the billing module and add…");
    expect(rows[1]).toMatchObject({ size: "120 KB", status: "running", title: "Sửa lỗi hiển thị" });
    expect(rows[2].title).toBe("");
  });

  it("parses db timestamps", () => {
    expect(parseDbTime("2026-12-18 05:33:34.6325986+00:00")).toBe(Date.parse("2026-12-18T05:33:34.632Z"));
    expect(parseDbTime("garbage")).toBeUndefined();
  });

  function makeDb() {
    mkdirSync(path.join(tmp, "agy"), { recursive: true });
    const db = new DatabaseSync(path.join(tmp, "agy", "conversation_summaries.db"));
    db.exec("create table conversation_summaries (conversation_id text primary key, title text not null default '', preview text not null default '', step_count integer not null default 0, last_modified_time text not null, last_user_input_time text not null default '', workspace_uris text not null default '[]', parent_conversation_id text not null default '', agent_name text not null default '')");
    const ins = db.prepare("insert into conversation_summaries (conversation_id,title,preview,step_count,last_modified_time,workspace_uris,parent_conversation_id,agent_name) values (?,?,?,?,?,?,?,?)");
    ins.run("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "Billing refactor", "Refactor the billing module", 42, "2026-12-17 05:51:00.1+00:00", '["file:///d%3A/Proj/App"]', "", "");
    ins.run("dddddddd-dddd-4ddd-8ddd-dddddddddddd", "", "Child task preview", 3, "2026-12-17 05:52:00.0+00:00", '["file:///d%3A/Proj/App"]', "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "research");
    db.close();
  }

  it("indexes db rows (cwd, steps, native parent) and merges list-only rows; detail is title-only", async () => {
    makeDb();
    const idx = await startIndex({ agyList: async () => fix("agy-list.txt") });
    const all = await idx.list({ agent: "agy" });
    expect(all.map((s) => s.nativeId).sort()).toEqual([
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      "cccccccc-cccc-4ccc-8ccc-cccccccccccc", "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    ]);
    const a = all.find((s) => s.nativeId.startsWith("aaaa"))!;
    expect(a).toMatchObject({ title: "Billing refactor", projectPath: "d:\\Proj\\App", messageCount: 42, status: "done" });
    const child = all.find((s) => s.nativeId.startsWith("dddd"))!;
    expect(child.title).toBe("Child task preview");
    expect(child.parentSessionId).toBe(a.id);
    expect(all.find((s) => s.nativeId.startsWith("bbbb"))!.title).toBe("Sửa lỗi hiển thị");
    const d = (await idx.detail(a.id))!;
    expect(d.messages.at(-1)).toMatchObject({ role: "system", text: "Xem lịch sử đầy đủ trong Terminal" });
    expect(d.hasMore).toBe(false);
  });

  it("works with the list only when the db is missing", async () => {
    const idx = await startIndex({ agyList: async () => fix("agy-list.txt") });
    expect((await idx.list({ agent: "agy" })).length).toBe(3);
  });

  it("survives agy failing", async () => {
    const idx = await startIndex({ agyList: async () => { throw new Error("boom"); } });
    expect(await idx.list({})).toEqual([]);
  });
});

describe("paging", () => {
  function bigTranscript(pairs: number): string {
    const out: string[] = [];
    for (let i = 0; i < pairs; i++) {
      const ts = new Date(Date.parse("2026-01-01T10:00:00Z") + i * 1000).toISOString();
      out.push(JSON.stringify({ parentUuid: null, cwd: "D:\\Proj\\App", type: "user", message: { role: "user", content: `question ${i} ${"pad ".repeat(20)}` }, timestamp: ts }));
      out.push(JSON.stringify({ parentUuid: null, cwd: "D:\\Proj\\App", type: "assistant", message: { role: "assistant", content: [{ type: "text", text: `answer ${i}` }] }, timestamp: ts }));
    }
    return out.join("\n") + "\n";
  }

  it("returns the newest page last and walks back via `before` without gaps or overlap", async () => {
    putClaude(CLAUDE_ID, bigTranscript(150)); // 300 messages
    const idx = await startIndex({ windowBytes: 2048 }); // tiny window forces growth
    const id = `claude:${CLAUDE_ID}`;
    const pages: string[][] = [];
    let before: string | undefined;
    for (let guard = 0; guard < 10; guard++) {
      const d = (await idx.detail(id, { before, limit: 70 }))!;
      pages.unshift(d.messages.map((m) => m.text));
      if (!d.hasMore) break;
      before = d.messages[0].id;
    }
    const all = pages.flat();
    expect(all).toHaveLength(300);
    expect(all[0]).toMatch(/^question 0 /);
    expect(all[299]).toBe("answer 149");
    expect(pages.length).toBe(5); // 70*4 + 20
    expect(pages[4]).toHaveLength(70);
    expect(pages[0]).toHaveLength(20);
    const first = (await idx.detail(id, { limit: 5 }))!;
    expect(first.hasMore).toBe(true);
    expect(first.messages.map((m) => m.text)).toContain("answer 149");
  });

  it("recentMessages returns the tail", async () => {
    putClaude(CLAUDE_ID, bigTranscript(10));
    const idx = await startIndex();
    const r = await idx.recentMessages!(`claude:${CLAUDE_ID}`, 3);
        expect(r).toHaveLength(3);
    expect(r.at(-1)!.text).toBe("answer 9");
  });

  it("returns undefined for unknown ids", async () => {
    const idx = await startIndex();
    expect(await idx.detail("claude:nope")).toBeUndefined();
  });
});

describe("list filters", () => {
  const mk = (id: string, cwd: string, title: string) => JSON.stringify({ parentUuid: null, cwd, type: "user", message: { role: "user", content: title }, timestamp: "2026-01-01T10:00:00Z" }) + "\n";
  const ids = ["a0000000-0000-4000-8000-000000000001", "a0000000-0000-4000-8000-000000000002", "a0000000-0000-4000-8000-000000000003", "a0000000-0000-4000-8000-000000000004"];

  it("filters by project (case/slash-insensitive, incl. subfolders), agent, q and sorts newest first", async () => {
    putClaude(ids[0], mk(ids[0], "D:\\Proj\\App", "Alpha task"), "p1", new Date("2026-01-03T00:00:00Z"));
    putClaude(ids[1], mk(ids[1], "d:/proj/app/sub", "Beta task"), "p2", new Date("2026-01-02T00:00:00Z"));
    putClaude(ids[2], mk(ids[2], "D:\\Proj\\Application", "Gamma task"), "p3", new Date("2026-01-04T00:00:00Z"));
    putCodex(CODEX_ID, fix("codex-basic.jsonl"), new Date("2026-01-01T00:00:00Z"));
    const idx = await startIndex();

    const all = await idx.list({});
    expect(all.map((s) => s.title)).toEqual(["Gamma task", "Alpha task", "Beta task", "Thêm test cho module index"]);

    for (const p of ["D:\\Proj\\App", "d:/PROJ/app/", "D:/proj/App\\"]) {
      const r = await idx.list({ projectPath: p });
      expect(r.map((s) => s.title).sort(), p).toEqual(["Alpha task", "Beta task", "Thêm test cho module index"]);
    }
    expect((await idx.list({ projectPath: "D:\\Proj\\App\\sub" })).map((s) => s.title)).toEqual(["Beta task"]);
    expect((await idx.list({ agent: "codex" })).length).toBe(1);
    expect((await idx.list({ q: "GAMMA" })).length).toBe(1);
    expect((await idx.list({ q: "proj\\application" })).length).toBe(1); // matches path
    expect((await idx.list({ status: "error" })).length).toBe(0);
    expect((await idx.list({ limit: 2 })).length).toBe(2);
  });
});

describe("delegation", () => {
  it("detects launched agent CLIs in shell commands", () => {
    expect(detectTargets('codex exec -C "D:\\X" "do it"')).toEqual(["codex"]);
    expect(detectTargets("cd /d/X && codex.cmd exec --full-auto hi")).toEqual(["codex"]);
    expect(detectTargets("agy chat hello")).toEqual(["agy"]);
    expect(detectTargets("claude -p 'hi' --model sonnet")).toEqual(["claude"]);
    expect(detectTargets("codex --version")).toEqual([]);
    expect(detectTargets("echo mycodex exec")).toEqual([]);
    expect(detectTargets("npm test")).toEqual([]);
  });

  it("extracts -C / --cd directories", () => {
    expect(extractCdDir('codex exec -C "D:\\Other Dir" x')).toBe("D:\\Other Dir");
    expect(extractCdDir("codex exec --cd=D:\\X x")).toBe("D:\\X");
    expect(extractCdDir("codex exec -C sub x", "D:\\Proj")).toBe("D:\\Proj\\sub");
    expect(extractCdDir("codex exec x")).toBeUndefined();
  });

  it("links a child to the call window + cwd (pure)", () => {
    const calls = [{ parentId: "claude:p", target: "codex" as const, start: 1000_000, end: 1060_000, cwd: "D:\\A", cdDir: "D:\\B" }];
    const mk = (id: string, cwd: string, startMs: number) => ({ id, agent: "codex" as const, cwd, startMs });
    const r = linkDelegations([
      mk("codex:in", "d:/b", 1002_000), // inside window, cdDir wins over cwd
      mk("codex:wrongcwd", "D:\\A", 1002_000),
      mk("codex:late", "D:\\B", 1200_000),
      mk("codex:early", "D:\\B", 900_000),
    ], calls);
    expect([...r.entries()]).toEqual([["codex:in", "claude:p"]]);
  });

  it("links codex sessions to the Claude session that ran `codex exec`, end to end", async () => {
    const T0 = Date.parse("2026-01-01T12:00:00Z");
    const at = (ms: number) => new Date(T0 + ms).toISOString();
    const claude = [
      JSON.stringify({ parentUuid: null, cwd: "D:\\Proj\\App", type: "user", message: { role: "user", content: "Giao việc cho codex" }, timestamp: at(-5000) }),
      JSON.stringify({ parentUuid: null, cwd: "D:\\Proj\\App", type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "b1", name: "Bash", input: { command: 'codex exec -C "D:\\Proj\\Worker" "viet test"' } }] }, timestamp: at(0) }),
      JSON.stringify({ parentUuid: null, cwd: "D:\\Proj\\App", type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "b1", content: "done" }] }, timestamp: at(90_000) }),
    ].join("\n") + "\n";
    putClaude(CLAUDE_ID, claude);

    const child = (id: string, cwd: string, ms: number) => [
      JSON.stringify({ timestamp: at(ms), type: "session_meta", payload: { id, timestamp: at(ms), cwd, originator: "codex_exec" } }),
      JSON.stringify({ timestamp: at(ms + 1), type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: `task ${id.slice(0, 4)}` }] } }),
    ].join("\n") + "\n";
    const good = "33333333-3333-4333-8333-333333333333";
    const wrongCwd = "44444444-4444-4444-8444-444444444444";
    const tooLate = "55555555-5555-4555-8555-555555555555";
    putCodex(good, child(good, "d:\\proj\\worker", 2_000));
    putCodex(wrongCwd, child(wrongCwd, "D:\\Proj\\App", 2_000));
    putCodex(tooLate, child(tooLate, "D:\\Proj\\Worker", 600_000));

    const idx = await startIndex();
    const all = await idx.list({});
    const byId = (id: string) => all.find((s) => s.nativeId === id)!;
    expect(byId(good).parentSessionId).toBe(`claude:${CLAUDE_ID}`);
    expect(byId(wrongCwd).parentSessionId).toBeUndefined();
    expect(byId(tooLate).parentSessionId).toBeUndefined();
    expect(byId(CLAUDE_ID).parentSessionId).toBeUndefined();
  });

  it("links a Claude `-p` session to the Codex session that spawned it", async () => {
    const T0 = Date.parse("2026-01-01T12:00:00Z");
    const at = (ms: number) => new Date(T0 + ms).toISOString();
    const parent = [
      JSON.stringify({ timestamp: at(0), type: "session_meta", payload: { id: CODEX_ID, timestamp: at(0), cwd: "D:\\Proj\\App" } }),
      JSON.stringify({ timestamp: at(1000), type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "hỏi claude" }] } }),
      JSON.stringify({ timestamp: at(2000), type: "response_item", payload: { type: "function_call", name: "shell", call_id: "k", arguments: JSON.stringify({ command: ["claude", "-p", "review"], workdir: "D:\\Proj\\App" }) } }),
      JSON.stringify({ timestamp: at(60_000), type: "response_item", payload: { type: "function_call_output", call_id: "k", output: "ok" } }),
    ].join("\n") + "\n";
    putCodex(CODEX_ID, parent);
    putClaude(CLAUDE_ID, JSON.stringify({ parentUuid: null, cwd: "D:\\Proj\\App", type: "user", message: { role: "user", content: "review" }, timestamp: at(3000) }) + "\n");
    const idx = await startIndex();
    const c = (await idx.list({ agent: "claude" }))[0];
    expect(c.parentSessionId).toBe(`codex:${CODEX_ID}`);
  });
});

describe("cache", () => {
  it("reuses the persisted cache on restart and rescans only changed files", async () => {
    putClaude(CLAUDE_ID, fix("claude-basic.jsonl"));
    putCodex(CODEX_ID, fix("codex-basic.jsonl"));
    const first = await startIndex();
    expect(first.stats.fullScans).toBe(2);
    await first.stop();
    open.pop();
    expect(existsSync(path.join(tmp, "index-cache.json"))).toBe(true);
    const cache = JSON.parse(readFileSync(path.join(tmp, "index-cache.json"), "utf8"));
    expect(Object.keys(cache.entries)).toHaveLength(2);

    const second = await startIndex();
    expect(second.stats).toMatchObject({ headScans: 0, fullScans: 0, cacheHits: 2 });
    expect((await second.list({})).length).toBe(2);
    await second.stop();
    open.pop();

    // Touch one file: only it is rescanned.
    const f = putCodex(CODEX_ID, fix("codex-basic.jsonl") + JSON.stringify({ timestamp: "2026-01-01T10:01:00Z", type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "thêm" }] } }) + "\n");
    expect(f).toBeTruthy();
    const third = await startIndex();
    expect(third.stats.cacheHits).toBe(1);
    expect(third.stats.headScans + third.stats.fullScans).toBeGreaterThanOrEqual(1);
    expect((await third.list({ agent: "codex" }))[0].messageCount).toBe(6);
  });

  it("ignores a corrupt cache file", async () => {
    writeFileSync(path.join(tmp, "index-cache.json"), "{not json");
    putClaude(CLAUDE_ID, fix("claude-basic.jsonl"));
    const idx = await startIndex();
    expect((await idx.list({})).length).toBe(1);
  });
});

describe("live state and findNewSession", () => {
  it("merges live state, broadcasts, and returns to done", async () => {
    putCodex(CODEX_ID, fix("codex-basic.jsonl"));
    const bus = new Bus();
    const sent: ServerWsMessage[] = [];
    bus.onBroadcast((m) => sent.push(m));
    const idx = await startIndex({}, bus);
    const id = `codex:${CODEX_ID}`;
    expect(sent).toHaveLength(0); // nothing is broadcast for the initial scan

    idx.setLive(id, { ptyId: "pty1", status: "waiting", accountId: "codex:default" });
    let s = (await idx.list({}))[0];
    expect(s).toMatchObject({ live: true, status: "waiting", ptyId: "pty1", accountId: "codex:default" });
    expect(sent.at(-1)).toMatchObject({ type: "session", session: { id, live: true, status: "waiting" } });
    expect((await idx.detail(id))!.live).toBe(true);
    expect((await idx.list({ status: "waiting" })).length).toBe(1);

    idx.setLive(id, null);
    s = (await idx.list({}))[0];
    expect(s).toMatchObject({ live: false, status: "done" });
    expect(s.ptyId).toBeUndefined();
    expect(sent.at(-1)).toMatchObject({ type: "session", session: { id, live: false, status: "done" } });
  });

  it("finds the newest session for agent+cwd started after `since` (5 s slack)", async () => {
    putCodex(CODEX_ID, fix("codex-basic.jsonl")); // starts 2026-01-01T10:00:00Z in D:\Proj\App
    const idx = await startIndex();
    const t = Date.parse("2026-01-01T10:00:03Z");
    const hit = await idx.findNewSession("codex", "D:/PROJ/app/", new Date(t));
    expect(hit?.id).toBe(`codex:${CODEX_ID}`);
    expect(await idx.findNewSession("codex", "D:\\Proj\\App", new Date(t + 60_000))).toBeUndefined();
    expect(await idx.findNewSession("codex", "D:\\Other", new Date(t))).toBeUndefined();
    expect(await idx.findNewSession("claude", "D:\\Proj\\App", new Date(t))).toBeUndefined();

    // A session that appears after start is discovered by findNewSession itself.
    const later = "66666666-6666-4666-8666-666666666666";
    putClaude(later, JSON.stringify({ parentUuid: null, cwd: "D:\\Proj\\App", type: "user", message: { role: "user", content: "mới" }, timestamp: "2026-01-01T10:00:10Z" }) + "\n");
    const found = await idx.findNewSession("claude", "D:\\Proj\\App", new Date("2026-01-01T10:00:08Z"));
    expect(found?.nativeId).toBe(later);
  });

  it("never links a PTY to a Codex sub-agent thread started moments later in the same folder", async () => {
    const root = "01a29cb6-0996-7b13-bfec-7f44aade8563";
    const sub = "01a29cb8-182e-75b1-8365-0e09fc4561bc";
    const rollout = (id: string, at: string, meta: object) => [
      { timestamp: at, type: "session_meta", payload: { id, timestamp: at, cwd: "D:\\Proj\\App", ...meta } },
      { timestamp: at, type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "việc " + id }] } },
    ].map((o) => JSON.stringify(o)).join("\n") + "\n";
    putCodex(root, rollout(root, "2026-01-01T10:00:05Z", { thread_source: "user" }));
    putCodex(sub, rollout(sub, "2026-01-01T10:00:20Z", {
      thread_source: "subagent", parent_thread_id: root,
      source: { subagent: { thread_spawn: { parent_thread_id: root, depth: 1, agent_path: "/root/srs" } } },
    }));
    const idx = await startIndex();
    const found = await idx.findNewSession("codex", "D:\\Proj\\App", new Date("2026-01-01T10:00:03Z"));
    expect(found?.nativeId).toBe(root);
    const child = (await idx.list({})).find((s) => s.nativeId === sub);
    expect(child?.parentSessionId).toBe(`codex:${root}`);
  });

  it("re-runs the agy list for agy lookups", async () => {
    let calls = 0;
    const idx = await startIndex({ agyList: async () => { calls++; return fix("agy-list.txt"); } });
    const before = calls;
    await idx.findNewSession("agy", "D:\\none", new Date());
    expect(calls).toBe(before + 1);
  });
});

describe("incremental updates", () => {
  it("picks up a new session on refresh and broadcasts it", async () => {
    const bus = new Bus();
    const sent: ServerWsMessage[] = [];
    bus.onBroadcast((m) => sent.push(m));
    const idx = await startIndex({}, bus);
    expect(await idx.list({})).toEqual([]);
    putClaude(CLAUDE_ID, fix("claude-basic.jsonl"));
    await idx.refresh();
    expect((await idx.list({})).length).toBe(1);
    expect(sent.some((m) => m.type === "session" && m.session.id === `claude:${CLAUDE_ID}`)).toBe(true);
  });
});

describe("routes", () => {
  it("serves /api/sessions and /api/sessions/:id", async () => {
    putClaude(CLAUDE_ID, fix("claude-basic.jsonl"));
    putCodex(CODEX_ID, fix("codex-basic.jsonl"));
    const idx = await startIndex();
    const ctx = {
      index: idx,
      projects: { byId: async (id: string) => (id === "pid" ? { id, path: "D:\\Proj\\App" } : undefined) },
    } as unknown as Ctx;
    const app = Fastify();
    await registerSessionRoutes(app, ctx);

    let r = await app.inject("/api/sessions?project=pid&agent=codex&limit=5");
    expect(r.statusCode).toBe(200);
    expect(r.json().map((s: any) => s.agent)).toEqual(["codex"]);
    r = await app.inject("/api/sessions?project=nope");
    expect(r.statusCode).toBe(404);
    r = await app.inject("/api/sessions?agent=bogus");
    expect(r.statusCode).toBe(400);
    r = await app.inject("/api/sessions?q=auth.ts");
    expect(r.json()).toHaveLength(1);

    r = await app.inject(`/api/sessions/${encodeURIComponent(`claude:${CLAUDE_ID}`)}?limit=2`);
    expect(r.statusCode).toBe(200);
    const d = r.json();
    expect(d.messages).toHaveLength(2);
    expect(d.hasMore).toBe(true);
    r = await app.inject(`/api/sessions/${encodeURIComponent(`claude:${CLAUDE_ID}`)}?before=${encodeURIComponent(d.messages[0].id)}&limit=10`);
    expect(r.json().messages.length).toBe(3);
    r = await app.inject("/api/sessions/claude:missing");
    expect(r.statusCode).toBe(404);
    await app.close();
  });
});

describe("session streaming", () => {
  const line = (value: unknown) => JSON.stringify(value) + "\r\n";
  const sessionId = "claude:" + CLAUDE_ID;
  const user = (content: unknown) => line({ type: "user", message: { content } });
  const assistant = (content: unknown) => line({ type: "assistant", message: { content, model: "claude-test" } });

  it("reads only complete UTF-8 rows and updates a pending call across writes and reconnects", async () => {
    const start = user("lịch sử");
    const file = putClaude(CLAUDE_ID, start);
    const idx = await startIndex();
    const initial = (await idx.detail(sessionId))!;
    expect(initial.cursor).toBe(Buffer.byteLength(start));
    const sub = { type: "watch-chat" as const, sessionId, cursor: initial.cursor! };
    const tail = new ChatTail({ file, agent: "claude" }, sub);
    expect(await tail.read()).toBeUndefined();
    const bytes = Buffer.from(user("mới"));
    const split = bytes.indexOf("ớ") + 1;
    appendFileSync(file, bytes.subarray(0, split));
    expect(await tail.read()).toBeUndefined();
    appendFileSync(file, bytes.subarray(split));
    const first = (await tail.read())!;
    expect(first.messages.map(m => m.text)).toEqual(["mới"]);
    expect(first.activity).toBe("running");
    appendFileSync(file, assistant([{ type: "tool_use", name: "Read", id: "tool1" }]));
    const tool = (await tail.read())!;
    expect(tool.model).toBe("claude-test");
    expect(tool.messages[0].tool?.status).toBe("pending");
    appendFileSync(file, user([{ type: "tool_result", tool_use_id: "tool1", content: "ok" }]) + assistant("xong"));
    const resume = new ChatTail({ file, agent: "claude" }, { ...sub, pendingFrom: first.cursor, cursor: tool.cursor });
    const result = (await resume.read())!;
    expect(result.messages).toMatchObject([
      { id: tool.messages[0].id, tool: { status: "ok", output: "ok" } }, { text: "xong" },
    ]);
    expect(result.activity).toBe("waiting");
    expect(await tail.read()).toEqual(result);
    expect(await resume.read()).toBeUndefined();
    expect((await idx.detail(sessionId))?.model).toBe("claude-test");
    writeFileSync(file, user("new"));
    expect(await resume.read()).toMatchObject({ reset: true });
  });

  it("drains missed turns beyond a REST page without gaps or duplicate ids", async () => {
    const first = line({ type: "user", timestamp: new Date().toISOString(), message: { content: "Start" } });
    const file = putClaude(CLAUDE_ID, first);
    const idx = await startIndex();
    const initial = (await idx.detail(sessionId))!;
    expect(initial.activity).toBe("running");
    const tail = new ChatTail({ file, agent: "claude" }, { type: "watch-chat", sessionId, cursor: initial.cursor! });
    const texts = Array.from({ length: 270 }, (_, i) => "Tin " + i);
    appendFileSync(file, texts.map(user).join(""));
    const messages = [];
    do {
      const page = (await tail.read())!;
      expect(page.messages.length).toBeLessThanOrEqual(128);
      messages.push(...page.messages);
    } while (tail.more);
    expect(messages.map(m => m.text)).toEqual(texts);
    expect(new Set(messages.map(m => m.id)).size).toBe(texts.length);
    expect(await tail.read()).toBeUndefined();
  });

  it("extracts the latest Codex context, filters cache ids and handles event-only status", async () => {
    const context = (model: string) => line({ type: "turn_context", payload: { model } });
    const file = putCodex(CODEX_ID, fix("codex-basic.jsonl") + "\n" + context("first") + context("latest"));
    const idx = await startIndex();
    const sessionId = "codex:" + CODEX_ID;
    const page = (await idx.detail(sessionId))!;
    expect(page.model).toBe("latest");
    expect((await idx.list({}))[0].model).toBe("latest");
    const tail = new ChatTail({ file, agent: "codex" }, { type: "watch-chat", sessionId, cursor: page.cursor! });
    appendFileSync(file, context("new-model"));
    expect(await tail.read()).toMatchObject({ activity: "running", model: "new-model", messages: [] });
    appendFileSync(file, line({ type: "event_msg", payload: { type: "task_complete" } }));
    expect(await tail.read()).toMatchObject({ activity: "waiting", messages: [] });
    expect(codexModels({ models: [{slug:"abc"}, {slug:"abc"}, {slug:"bad\nid"}, {slug:"no",visibility:"hide"}, null] })).toEqual(["abc"]);
    expect(await listModels("claude")).toEqual(["opus", "sonnet", "haiku"]);
    expect(await listModels("agy")).toEqual([]);
  });

  it("delivers PC appends only to a subscribed WS and replays missed rows after resubscribe", async () => {
    const file = putClaude(CLAUDE_ID, user("trước"));
    const bus = new Bus();
    const index = await startIndex({}, bus);
    const app = await buildServer({ index, config, bus, pty: {}, accounts: {}, projects: {} } as Ctx);
    await app.ready();
    const socket = await app.injectWS("/ws?token=t");
    const other = await app.injectWS("/ws?token=t");
    const received: any[] = [];
    const others: any[] = [];
    socket.on("message", data => received.push(JSON.parse(data.toString())));
    other.on("message", data => others.push(JSON.parse(data.toString())));
    const wait = (n: number) => vi.waitFor(() => expect(received).toHaveLength(n), { timeout: 3000 });
    try {
      const { cursor } = (await index.detail(sessionId))!;
      const watch = { type: "watch-chat", sessionId, cursor };
      appendFileSync(file, user("ngay trước khi đăng ký"));
      socket.send(JSON.stringify(watch));
      await wait(1);
      expect(received[0]).toMatchObject({ type: "chat", messages: [{ text: "ngay trước khi đăng ký" }] });
      appendFileSync(file, assistant("trực tiếp"));
      await wait(2);
      expect(received[1]).toMatchObject({ type: "chat", messages: [{ text: "trực tiếp" }] });
      socket.send(JSON.stringify({ type: "unwatch-chat", sessionId }));
      socket.send(JSON.stringify({ type: "ping" }));
      await wait(3);
      expect(received[2].type).toBe("pong");
      appendFileSync(file, user("sau khi ngủ"));
      socket.send(JSON.stringify({ ...watch, cursor: received[1].cursor }));
      await wait(4);
      expect(received[3].messages.map((m: any) => m.text)).toEqual(["sau khi ngủ"]);
      expect(others).toEqual([]);
    } finally {
      socket.terminate(); other.terminate();
      await app.close();
    }
  });
});
