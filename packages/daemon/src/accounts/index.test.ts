import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Bus } from "../context.js";
import { createAccountsService, parseAgyUsage } from "./index.js";
import { latestClaudeSignal } from "./claudeQuota.js";

const roots: string[] = [];
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "rac-accounts-")); roots.push(root);
  const home = path.join(root, "home"), dataDir = path.join(root, "data"); fs.mkdirSync(home);
  const calls: string[] = [];
  const exec = async (file: string, args: string[]) => {
    if (file === "where.exe") return { stdout: `${path.join(root, `${args[0]}.exe`)}\n`, stderr: "" };
    calls.push(`${path.basename(file)} ${args.join(" ")}`);
    return { stdout: "test 1.0", stderr: "" };
  };
  const config = { host: "127.0.0.1", port: 0, token: "", dataDir, allowedRoots: [], hostName: "test" };
  return { root, home, dataDir, calls, service: createAccountsService(config, new Bus(), { homeDir: home, exec }) };
}
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

describe("accounts profiles and status", () => {
  it("uses only a current Claude rejection, and clears it after a successful turn", () => {
    const now = Date.now(), reset = Math.floor(now / 1000) + 300;
    const event = { type: "assistant", timestamp: new Date(now - 1000).toISOString(),
      quotaLimits: { status: "rejected", resetsAt: reset, rateLimitType: "five_hour" } };
    const line = JSON.stringify(event);
    expect(latestClaudeSignal("partial\n" + line, now)?.reset).toBe(new Date(reset * 1000).toISOString());
    expect(latestClaudeSignal(line, reset * 1000)?.reset).toBeUndefined();
    expect(latestClaudeSignal(JSON.stringify({ ...event, isSidechain: true }), now)).toBeUndefined();
    const success = { type: "assistant", timestamp: new Date(now).toISOString(), message: { usage: {} } };
    expect(latestClaudeSignal(line + "\n" + JSON.stringify(success), now)?.reset).toBeUndefined();
  });

  it("does not probe agy usage or attribute shared Claude logs to individual profiles", async () => {
    const f = fixture();
    const logs = path.join(f.home, ".claude", "projects", "fixture");
    const cache = path.join(f.home, ".gemini", "antigravity-cli", "cache");
    fs.mkdirSync(logs, { recursive: true });
    fs.mkdirSync(cache, { recursive: true });
    fs.writeFileSync(path.join(cache, "onboarding.json"), JSON.stringify({ onboardingComplete: true }));
    fs.writeFileSync(path.join(f.home, ".claude", ".claude.json"), JSON.stringify({ oauthAccount: {} }));
    fs.writeFileSync(path.join(logs, "abcd.jsonl"), JSON.stringify({ type: "assistant", timestamp: new Date().toISOString(),
      quotaLimits: { status: "rejected", resetsAt: Math.floor(Date.now() / 1000) + 600, rateLimitType: "five_hour" } }));
    expect((await f.service.get("claude:default"))?.quotaExhausted).toBe(true);
    expect(await f.service.get("agy:default")).toMatchObject({ loggedIn: true, usagePct: undefined });
    expect(f.calls.some(call => call.includes("usage"))).toBe(false);
    await f.service.create("claude", "work");
    expect((await f.service.get("claude:default"))?.quotaExhausted).toBeUndefined();
  });
  it("creates continuity junctions and copies preferences without credential files", async () => {
    for (const agent of ["claude", "codex"] as const) {
      const f = fixture(), home = path.join(f.home, agent === "claude" ? ".claude" : ".codex"); fs.mkdirSync(home, { recursive: true });
      const sharedName = agent === "claude" ? "projects" : "sessions", pref = agent === "claude" ? "settings.json" : "config.toml";
      fs.mkdirSync(path.join(home, sharedName)); fs.writeFileSync(path.join(home, pref), "preference"); fs.writeFileSync(path.join(home, agent === "claude" ? ".credentials.json" : "auth.json"), "secret");
      const account = await f.service.create(agent, "work");
      const link = path.join(account.configDir, sharedName);
      try {
        expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
        expect(fs.realpathSync(link)).toBe(fs.realpathSync(path.join(home, sharedName)));
      } catch (error) {
        if (process.platform !== "win32") throw error;
        // Some Windows environments disable junction creation; profile setup remains usable.
      }
      expect(fs.readFileSync(path.join(account.configDir, pref), "utf8")).toBe("preference");
      expect(fs.existsSync(path.join(account.configDir, agent === "claude" ? ".credentials.json" : "auth.json"))).toBe(false);
    }
  });

  it("parses Claude account email and plan from the profile fixture", async () => {
    const f = fixture(); await f.service.create("claude", "work");
    const dir = path.join(f.dataDir, "profiles", "claude", "work");
    fs.writeFileSync(path.join(dir, ".claude.json"), JSON.stringify({ oauthAccount: { emailAddress: "son.nguyen@example.com", organizationName: "Team" } }));
    const account = await createAccountsService({ host: "", port: 0, token: "", dataDir: f.dataDir, allowedRoots: [], hostName: "" }, new Bus(), { homeDir: f.home, exec: async (file, args) => file === "where.exe" ? { stdout: `${path.join(f.root, `${args[0]}.exe`)}`, stderr: "" } : { stdout: "v", stderr: "" } }).get("claude:work");
    expect(account).toMatchObject({ loggedIn: true, email: "s***@example.com", plan: "Team" });
  });

  it("parses Codex auth JWT claims and newest rollout usage tail", async () => {
    const f = fixture(); await f.service.create("codex", "work");
    const dir = path.join(f.dataDir, "profiles", "codex", "work");
    const jwt = `x.${Buffer.from(JSON.stringify({ email: "son@example.com", "https://api.openai.com/auth": { chatgpt_plan_type: "pro" } })).toString("base64url")}.x`;
    fs.writeFileSync(path.join(dir, "auth.json"), JSON.stringify({ tokens: { access_token: "fake", id_token: jwt } }));
    const sessions = path.join(dir, "sessions", "2025", "01"); fs.mkdirSync(sessions, { recursive: true });
    fs.writeFileSync(path.join(sessions, "rollout-1.jsonl"), `${JSON.stringify({ type: "event_msg", payload: { type: "token_count", rate_limits: { primary: { used_percent: 73, resets_at: "2030-01-02T03:04:05.000Z" } } } })}\n`);
    const service = createAccountsService({ host: "", port: 0, token: "", dataDir: f.dataDir, allowedRoots: [], hostName: "" }, new Bus(), { homeDir: f.home, exec: async (file, args) => file === "where.exe" ? { stdout: `${path.join(f.root, `${args[0]}.exe`)}`, stderr: "" } : { stdout: "v", stderr: "" } });
    expect(await service.get("codex:work")).toMatchObject({ loggedIn: true, email: "s***@example.com", plan: "pro", usagePct: 73, resetsAt: "2030-01-02T03:04:05.000Z" });
  });

  it("orders available accounts by priority and persists exhaustion until reset", async () => {
    const f = fixture(); await f.service.create("claude", "first"); await f.service.create("claude", "second");
    for (const name of ["first", "second"]) {
      const dir = path.join(f.dataDir, "profiles", "claude", name); fs.writeFileSync(path.join(dir, ".claude.json"), JSON.stringify({ oauthAccount: { emailAddress: `${name}@example.com` } }));
    }
    const statusService = createAccountsService({ host: "", port: 0, token: "", dataDir: f.dataDir, allowedRoots: [], hostName: "" }, new Bus(), { homeDir: f.home, exec: async (file, args) => file === "where.exe" ? { stdout: `${path.join(f.root, `${args[0]}.exe`)}`, stderr: "" } : { stdout: "v", stderr: "" } });
    await f.service.update("claude:first", { priority: 4 }); await f.service.update("claude:second", { priority: 1 });
    expect((await statusService.defaultFor("claude"))?.id).toBe("claude:second");
    expect((await statusService.nextAvailable("claude", "claude:second"))?.id).toBe("claude:first");
    let time = Date.parse("2030-01-01T00:00:00.000Z");
    const timed = createAccountsService({ host: "", port: 0, token: "", dataDir: f.dataDir, allowedRoots: [], hostName: "" }, new Bus(), { homeDir: f.home, now: () => time, exec: async (file, args) => file === "where.exe" ? { stdout: `${path.join(f.root, `${args[0]}.exe`)}`, stderr: "" } : { stdout: "v", stderr: "" } });
    await timed.markExhausted("claude:first", "2030-01-01T01:00:00.000Z");
    expect((await timed.get("claude:first"))?.quotaExhausted).toBe(true);
    expect(JSON.parse(fs.readFileSync(path.join(f.dataDir, "accounts.json"), "utf8")).find((x: any) => x.profile === "first").quotaExhausted).toBe(true);
    time += 60 * 60 * 1000;
    expect((await timed.get("claude:first"))?.quotaExhausted).toBeUndefined();
    const afterReset = createAccountsService({ host: "", port: 0, token: "", dataDir: f.dataDir, allowedRoots: [], hostName: "" }, new Bus(), { homeDir: f.home, now: () => time, exec: async (file, args) => file === "where.exe" ? { stdout: `${path.join(f.root, `${args[0]}.exe`)}`, stderr: "" } : { stdout: "v", stderr: "" } });
    expect((await afterReset.get("claude:first"))?.quotaExhausted).toBeUndefined();
  });

  it("sets profile launch env and rejects an uninstalled agent", async () => {
    const f = fixture(); const profile = await f.service.create("codex", "work");
    expect(await f.service.launchSpec(profile.id, "codex")).toMatchObject({ command: path.join(f.root, "codex.exe"), args: [], env: { CODEX_HOME: profile.configDir } });
    const missing = createAccountsService({ host: "", port: 0, token: "", dataDir: path.join(f.root, "missing"), allowedRoots: [], hostName: "" }, new Bus(), { homeDir: f.home, exec: async () => { throw new Error("not found"); } });
    await expect(missing.launchSpec(undefined, "agy")).rejects.toMatchObject({ statusCode: 400 });
  });

  it("parses agy usage output", () => {
    expect(parseAgyUsage("Group 1 Limit Remaining 100%\nGroup 2 Limit Remaining 0%").usagePct).toBeUndefined();
    expect(parseAgyUsage("Account: son.nguyen@example.com\nQuota used: 42%")).toEqual({ loggedIn: true, email: "s***@example.com", usagePct: 42 });
    expect(parseAgyUsage("Not logged in. Please log in.")).toMatchObject({ loggedIn: false });
  });
});
