import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Fastify from "fastify";
import JSZip from "jszip";
import { cleanDocxHtml } from "./docx.js";
import { MAX_DOWNLOAD } from "./service.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Bus, type DaemonConfig } from "../context.js";
import { invalidateGitCache, parsePorcelainZ } from "./git.js";
import { parseRel } from "./paths.js";
import { createProjectsService, registerProjectRoutes } from "./index.js";

const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "rac-proj-")));
// Stop Git discovery at the fixture boundary even when TEMP lives inside a checkout.
fs.writeFileSync(path.join(base, ".git"), "gitdir: unavailable\n");
const dataDir = path.join(base, "data");
const repo = path.join(base, "repo");
const repo2 = path.join(base, "repo2"); // prefix trick sibling: "repo" vs "repo2"
const outside = path.join(base, "outside");
fs.mkdirSync(dataDir);
for (const d of [repo, repo2, outside]) fs.mkdirSync(d);
fs.writeFileSync(path.join(outside, "secret.txt"), "TOP-SECRET");

const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.email=t@t.t", "-c", "user.name=t", ...a], { stdio: "pipe" });
const config: DaemonConfig = { host: "127.0.0.1", port: 0, token: "t", dataDir, allowedRoots: [], hostName: "h" };
const svc = createProjectsService(config, new Bus());
let id = "";

beforeAll(async () => {
  git("init", "-b", "main");
  fs.writeFileSync(path.join(repo, "a.txt"), "hello\n");
  fs.writeFileSync(path.join(repo, "b.txt"), "bee\n");
  fs.writeFileSync(path.join(repo, "gone.txt"), "x\n");
  fs.mkdirSync(path.join(repo, "src"));
  fs.writeFileSync(path.join(repo, "src", "m.ts"), "export const a = 1;\n");
  fs.mkdirSync(path.join(repo, "node_modules", "pkg"), { recursive: true });
  fs.writeFileSync(path.join(repo, "node_modules", "pkg", "i.js"), "1");
  fs.writeFileSync(path.join(repo, ".gitignore"), "node_modules\n");
  git("add", "-A");
  git("commit", "-m", "init");
  fs.writeFileSync(path.join(repo, "a.txt"), "hello\nworld\n"); // M
  fs.writeFileSync(path.join(repo, "new.txt"), "n"); // ?
  fs.writeFileSync(path.join(repo, "added.txt"), "a");
  git("add", "added.txt"); // A
  fs.unlinkSync(path.join(repo, "gone.txt")); // D
  fs.symlinkSync(outside, path.join(repo, "link"), "junction");
  fs.symlinkSync(path.join(repo, "src"), path.join(repo, "inlink"), "junction");
  fs.writeFileSync(path.join(repo, "bin.dat"), Buffer.from([1, 2, 0, 3, 4]));
  fs.writeFileSync(path.join(repo, "big.txt"), "x".repeat(600 * 1024));
  const p = await svc.add(repo);
  id = p.id;
});
afterAll(() => fs.rmSync(base, { recursive: true, force: true }));

const status = (e: number) => ({ statusCode: e });

describe("add / list / remove", () => {
  it("adds, persists, dedups, computes id and branch", async () => {
    const p = await svc.add(repo.toUpperCase().replace(/^(.)/, "$1"));
    expect(p.id).toBe(id);
    expect(p.id).toMatch(/^[0-9a-f]{12}$/);
    expect(p.name).toBe("repo");
    expect(p.branch).toBe("main");
    expect(config.allowedRoots).toHaveLength(1);
    const saved = JSON.parse(fs.readFileSync(path.join(dataDir, "config.json"), "utf8"));
    expect(saved.allowedRoots).toEqual([repo]);
    expect(await svc.byId(id)).toMatchObject({ id });
    expect((await svc.list())[0]!.allowed).toBe(true);
  });
  it("rejects bad paths", async () => {
    await expect(svc.add("")).rejects.toMatchObject(status(400));
    await expect(svc.add("relative\\dir")).rejects.toMatchObject(status(400));
    await expect(svc.add("\\\\server\\share")).rejects.toMatchObject(status(400));
    await expect(svc.add(path.join(base, "nope"))).rejects.toMatchObject(status(404));
    await expect(svc.add(path.join(repo, "a.txt"))).rejects.toMatchObject(status(400));
    await expect(svc.add("C:\\")).rejects.toMatchObject(status(403));
    await expect(svc.add(process.env.SystemRoot ?? "C:\\Windows")).rejects.toMatchObject(status(403));
    await expect(svc.add(process.env.ProgramFiles ?? "C:\\Program Files")).rejects.toMatchObject(status(403));
    await expect(svc.add(os.homedir())).rejects.toMatchObject(status(403));
    if (process.env.APPDATA) await expect(svc.add(process.env.APPDATA)).rejects.toMatchObject(status(403));
    await expect(svc.add(dataDir)).rejects.toMatchObject(status(403));
    await expect(svc.add(base + "\\repo\0x")).rejects.toMatchObject(status(400));
  });
  it("sorts by lastActivity desc then name; stats provider", async () => {
    const s2 = createProjectsService({ ...config, allowedRoots: [repo2, repo, outside] }, new Bus());
    s2.setStatsProvider((p) => (p === outside ? { sessionCount: 2, runningCount: 1, lastActivity: "2026-01-01T00:00:00Z" } : { sessionCount: 0, runningCount: 0 }));
    const l = await s2.list();
    expect(l.map((p) => p.name)).toEqual(["outside", "repo", "repo2"]);
    expect(l[0]).toMatchObject({ sessionCount: 2, runningCount: 1 });
  });
  it("remove unknown -> 404, remove works", async () => {
    const s = createProjectsService({ ...config, allowedRoots: [repo2] }, new Bus());
    await expect(s.remove("0123456789ab")).rejects.toMatchObject(status(404));
    await s.remove((await s.list())[0]!.id);
    expect(await s.list()).toEqual([]);
  });
});

describe("isAllowed", () => {
  it("handles case, slashes, prefix trick, junction", () => {
    expect(svc.isAllowed(repo)).toBe(true);
    expect(svc.isAllowed(repo.toLowerCase())).toBe(true);
    expect(svc.isAllowed(repo.toUpperCase())).toBe(true);
    expect(svc.isAllowed(repo.replace(/\\/g, "/") + "/src/x")).toBe(true);
    expect(svc.isAllowed(repo + "\\")).toBe(true);
    expect(svc.isAllowed(repo + "2")).toBe(false);
    expect(svc.isAllowed(repo2)).toBe(false);
    expect(svc.isAllowed(repo + "\\..\\outside")).toBe(false);
    expect(svc.isAllowed(path.join(repo, "src", "..", "..", "repo2"))).toBe(false);
    expect(svc.isAllowed(path.join(repo, "link"))).toBe(false);
    expect(svc.isAllowed(path.join(repo, "link", "secret.txt"))).toBe(false);
    expect(svc.isAllowed(path.join(repo, "inlink"))).toBe(true);
    expect(svc.isAllowed(path.join(repo, "not-yet", "x"))).toBe(true);
    expect(svc.isAllowed("relative")).toBe(false);
    expect(svc.isAllowed("")).toBe(false);
    expect(svc.isAllowed(repo + "\0")).toBe(false);
  });
});

describe("path security", () => {
  it("parseRel rejects attacks", () => {
    expect(() => parseRel("..\\..\\x")).toThrow(expect.objectContaining(status(403)));
    expect(() => parseRel("a/../../x")).toThrow(expect.objectContaining(status(403)));
    for (const bad of ["C:\\Windows", "\\Windows", "/etc/passwd", "C:foo", "a\0b", "CON", "src/nul.txt", "COM1", "lpt9.log", "a:stream", "x*", "trail.", "sp ace ", "..."]) {
      expect(() => parseRel(bad), bad).toThrow(expect.objectContaining(status(400)));
    }
    expect(parseRel("")).toEqual([]);
    expect(parseRel("./src//m.ts")).toEqual(["src", "m.ts"]);
    expect(parseRel("src\\m.ts")).toEqual(["src", "m.ts"]);
  });
  it("blocks traversal, absolute, junction escape in tree and file", async () => {
    await expect(svc.tree(id, "..")).rejects.toMatchObject(status(403));
    await expect(svc.tree(id, "..\\..\\")).rejects.toMatchObject(status(403));
    await expect(svc.file(id, "..\\outside\\secret.txt")).rejects.toMatchObject(status(403));
    await expect(svc.file(id, outside + "\\secret.txt")).rejects.toMatchObject(status(400));
    await expect(svc.file(id, "/outside/secret.txt")).rejects.toMatchObject(status(400));
    await expect(svc.file(id, "a.txt\0.png")).rejects.toMatchObject(status(400));
    await expect(svc.file(id, "link\\secret.txt")).rejects.toMatchObject(status(403));
    await expect(svc.file(id, "link/secret.txt")).rejects.toMatchObject(status(403));
    await expect(svc.tree(id, "link")).rejects.toMatchObject(status(403));
    await expect(svc.file(id, "nope.txt")).rejects.toMatchObject(status(404));
    await expect(svc.file(id, "src")).rejects.toMatchObject(status(400));
    await expect(svc.file(id, "")).rejects.toMatchObject(status(400));
    await expect(svc.tree("0123456789ab", "")).rejects.toMatchObject(status(404));
    await expect(svc.tree("zz", "")).rejects.toMatchObject(status(400));
  });
  it("junction inside the project pointing inside is fine; outside links hidden from tree", async () => {
    const t = await svc.tree(id, "");
    expect(t.find((e) => e.name === "link")).toBeUndefined();
    expect(t.find((e) => e.name === "inlink")).toMatchObject({ type: "dir" });
    expect((await svc.file(id, "inlink/m.ts")).content).toContain("export");
  });
});

describe("tree", () => {
  it("lists dirs first, hides .git, shows node_modules, marks git status", async () => {
    invalidateGitCache();
    const t = await svc.tree(id, "");
    const names = t.map((e) => e.name);
    expect(names).not.toContain(".git");
    expect(names).toContain("node_modules");
    const firstFile = t.findIndex((e) => e.type === "file");
    expect(t.slice(0, firstFile).every((e) => e.type === "dir")).toBe(true);
    const gs = Object.fromEntries(t.filter((e) => e.type === "file").map((e) => [e.name, e.gitStatus]));
    expect(gs["a.txt"]).toBe("M");
    expect(gs["new.txt"]).toBe("?");
    expect(gs["added.txt"]).toBe("A");
    expect(gs["b.txt"]).toBeNull();
    expect(t.find((e) => e.name === "a.txt")).toMatchObject({ path: "a.txt", size: 12 });
    const sub = await svc.tree(id, "src");
    expect(sub[0]).toMatchObject({ name: "m.ts", path: "src/m.ts" });
    const nm = await svc.tree(id, "node_modules");
    expect(nm[0]!.name).toBe("pkg");
  });
  it("parses deleted and renamed porcelain entries", () => {
    const m = parsePorcelainZ(" D gone.txt\0R  new.txt\0old.txt\0?? d/\0", "");
    expect(m.files.get("gone.txt")).toBe("D");
    expect(m.files.get("new.txt")).toBe("M");
    expect(m.files.has("old.txt")).toBe(false);
    expect(m.dirs.get("d/")).toBe("?");
  });
  it("non-git project has no gitStatus", async () => {
    const dir = path.join(base, "plain");
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, "x.txt"), "x");
    const s = createProjectsService({ ...config, allowedRoots: [dir] }, new Bus());
    const [p] = await s.list();
    expect(p!.branch).toBeUndefined();
    const t = await s.tree(p!.id, "");
    expect("gitStatus" in t[0]!).toBe(false);
  });
});

describe("file", () => {
  it("returns content, language and diff", async () => {
    invalidateGitCache();
    const f = await svc.file(id, "a.txt");
    expect(f).toMatchObject({ path: "a.txt", language: "text", truncated: false, content: "hello\nworld\n" });
    expect(f.gitDiff).toContain("+world");
    const ts = await svc.file(id, "src\\m.ts");
    expect(ts.language).toBe("typescript");
    expect(ts.gitDiff).toBeUndefined();
  });
  it("untracked -> no diff", async () => {
    const f = await svc.file(id, "new.txt");
    expect(f.content).toBe("n");
    expect(f.gitDiff).toBeUndefined();
  });
  it("binary", async () => {
    expect(await svc.file(id, "bin.dat")).toMatchObject({ content: "", language: "binary" });
    fs.writeFileSync(path.join(repo, "raw.dat"), Buffer.from([255, 220, 180, 156]));
    expect((await svc.file(id, "raw.dat")).language).toBe("binary");
    fs.writeFileSync(path.join(repo, "long.txt"), "x".repeat(7999) + "ệ");
    expect((await svc.file(id, "long.txt")).language).toBe("text");
  });
  it("truncates at 512KB", async () => {
    const f = await svc.file(id, "big.txt");
    expect(f.truncated).toBe(true);
    expect(f.content.length).toBe(512 * 1024);
  });
});

describe("branch detection", () => {
  it("detached HEAD -> short sha, worktree .git file", async () => {
    const sha = execFileSync("git", ["-C", repo, "rev-parse", "HEAD"]).toString().trim();
    const wt = path.join(base, "wt");
    git("worktree", "add", "--detach", wt);
    const s = createProjectsService({ ...config, allowedRoots: [wt] }, new Bus());
    expect((await s.list())[0]!.branch).toBe(sha.slice(0, 7));
    const wt2 = path.join(base, "wt2");
    git("worktree", "add", "-b", "feat/x", wt2);
    const s2 = createProjectsService({ ...config, allowedRoots: [wt2] }, new Bus());
    expect((await s2.list())[0]!.branch).toBe("feat/x");
  });
});

describe("browse", () => {
  it("no path -> drives + home", async () => {
    const r = await svc.browse();
    expect(r.some((e) => e.type === "drive" && /^[A-Z]:\\$/.test(e.path))).toBe(true);
    expect(r.at(-1)!.path).toBe(os.homedir());
  });
  it("lists only visible dirs, sorted, with allowed flags", async () => {
    fs.mkdirSync(path.join(base, ".hidden"), { recursive: true });
    const r = await svc.browse(base);
    expect(r.every((e) => e.type === "dir")).toBe(true);
    expect(r.map((e) => e.name)).not.toContain(".hidden");
    expect(r.map((e) => e.name)).toEqual([...r.map((e) => e.name)].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" })));
    expect(r.find((e) => e.name === "repo")!.allowed).toBe(true);
    expect(r.find((e) => e.name === "repo2")!.allowed).toBe(false);
    await expect(svc.browse(path.join(base, "nope"))).rejects.toMatchObject(status(404));
    await expect(svc.browse("rel")).rejects.toMatchObject(status(400));
    await expect(svc.browse("\\\\host\\s")).rejects.toMatchObject(status(400));
    await expect(svc.browse(path.join(repo, "a.txt"))).rejects.toMatchObject(status(400));
  });
});

describe("routes", () => {
  it("guards text, bytes and document conversion with the same project boundary", async () => {
    const app = Fastify();
    await registerProjectRoutes(app, { projects: svc } as never);
    try {
      for (const route of ["file", "raw", "docx"]) {
        const read = (file: string, project = id) => app.inject("/api/fs/" + route + "?" + new URLSearchParams({ project, path: file }));
        for (const name of ["../outside/x.docx", "link/secret.txt", ".env.local", "src/AUTH.JSON", ".credentials.json", "mfa.json", ".git/config", ".ssh/id_rsa"]) {
          expect((await read(name)).statusCode, route + " " + name).toBe(403);
        }
        expect((await read("a.txt", "aaaaaaaaaaaa")).statusCode).toBe(404);
        expect((await read("C:\\test.docx")).statusCode).toBe(400);
        expect((await read("src")).statusCode).toBe(400);
      }
      const raw = await app.inject("/api/fs/raw?project=" + id + "&path=bin.dat");
      expect(raw.rawPayload).toEqual(Buffer.from([1, 2, 0, 3, 4]));
      expect(raw.headers["content-disposition"]).toBe("attachment");
      expect(raw.headers["cache-control"]).toBe("no-store");
      const huge = path.join(repo, "huge.docx");
      fs.writeFileSync(huge, "");
      fs.truncateSync(huge, MAX_DOWNLOAD + 1);
      for (const route of ["raw", "docx"]) {
        expect((await app.inject("/api/fs/" + route + "?project=" + id + "&path=huge.docx")).statusCode).toBe(413);
      }
    } finally { await app.close(); }
  });

  it("only reconstructs safe document markup", () => {
    const safe = cleanDocxHtml('<script>bad()</script><p onclick="bad()">OK</p><a href="javascript:bad()">x</a><img src="data:image/png;base64,AAAA" onerror="bad()"><img src="https://example.test/track"><a href="https://example.test/">link</a>');
    expect(safe).not.toMatch(/<script|onclick|javascript:|onerror|track/);
    expect(safe).toContain("<p>OK</p>");
    expect(safe).toContain("data:image/png;base64,AAAA");
    expect(safe).toContain('rel="noopener noreferrer"');
  });

  it("converts a tiny WordprocessingML archive and rejects malformed input", async () => {
    const zip = new JSZip();
    zip.file("word/document.xml", '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Chào &lt;script&gt;</w:t></w:r></w:p></w:body></w:document>');
    fs.writeFileSync(path.join(repo, "tiny.docx"), await zip.generateAsync({ type: "nodebuffer" }));
    fs.writeFileSync(path.join(repo, "broken.docx"), "broken");
    const app = Fastify();
    await registerProjectRoutes(app, { projects: svc } as never);
    try {
      const url = "/api/fs/docx?project=" + id + "&path=";
      expect((await app.inject(url + "tiny.docx")).json()).toEqual({ html: "<p>Chào &lt;script&gt;</p>" });
      expect((await app.inject(url + "broken.docx")).statusCode).toBe(422);
      expect((await app.inject(url + "a.txt")).statusCode).toBe(400);
    } finally { await app.close(); }
  });
  it("maps errors to HTTP codes", async () => {
    const app = Fastify();
    app.setErrorHandler((err: Error & { statusCode?: number }, _q, reply) => reply.code(err.statusCode ?? 500).send({ error: err.message }));
    await registerProjectRoutes(app, { projects: svc } as never);
    const get = async (url: string) => (await app.inject({ method: "GET", url })).statusCode;
    expect(await get("/api/fs/file?project=" + id + "&path=a.txt")).toBe(200);
    expect(await get("/api/fs/file?project=" + id + "&path=..%5C..%5Cx")).toBe(403);
    expect(await get("/api/fs/file?project=" + id + "&path=C%3A%5CWindows%5Cwin.ini")).toBe(400);
    expect(await get("/api/fs/file?project=" + id + "&path=link%5Csecret.txt")).toBe(403);
    expect(await get("/api/fs/file?project=" + id)).toBe(400);
    expect(await get("/api/fs/file?project=" + id + "&path=a&path=b")).toBe(400);
    expect(await get("/api/fs/tree?project=bbbbbbbbbbbb")).toBe(404);
    expect(await get("/api/fs/tree?project=" + id)).toBe(200);
    expect(await get("/api/fs/browse")).toBe(200);
    expect(await get("/api/projects")).toBe(200);
    const post = await app.inject({ method: "POST", url: "/api/projects", payload: { path: "C:\\" } });
    expect(post.statusCode).toBe(403);
    expect((await app.inject({ method: "POST", url: "/api/projects", payload: {} })).statusCode).toBe(400);
    expect((await app.inject({ method: "DELETE", url: "/api/projects/bbbbbbbbbbbb" })).statusCode).toBe(404);
    await app.close();
  });
});
