import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { base32Decode, base32Encode, hotp, stepAt, verifyTotp } from "./totp.js";
import { createMfa, resetMfa } from "./mfa.js";

const rfcSecret = base32Encode(Buffer.from("12345678901234567890"));

describe("totp", () => {
  it("matches RFC 6238 SHA-1 vectors", () => {
    expect(hotp(rfcSecret, stepAt(59_000), 8)).toBe("94287082");
    expect(hotp(rfcSecret, stepAt(1111111109_000), 8)).toBe("07081804");
    expect(hotp(rfcSecret, stepAt(20000000000_000), 8)).toBe("65353130");
  });
  it("round-trips base32", () => {
    expect(base32Decode(rfcSecret).toString()).toBe("12345678901234567890");
  });
  it("accepts ±1 step and rejects others", () => {
    const t = 1_800_000_000_000;
    const code = hotp(rfcSecret, stepAt(t));
    expect(verifyTotp(rfcSecret, code, t)).toBe(stepAt(t));
    expect(verifyTotp(rfcSecret, code, t + 30_000)).toBeDefined();
    expect(verifyTotp(rfcSecret, code, t + 90_000)).toBeUndefined();
    expect(verifyTotp(rfcSecret, "12a456", t)).toBeUndefined();
  });
});

describe("mfa", () => {
  const dirs: string[] = [];
  const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "rac-mfa-")); dirs.push(d); return d; };
  afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

  it("enables, logs in once per code, revokes and disables", async () => {
    let now = 1_800_000_000_000;
    const dir = tmp();
    const mfa = createMfa(dir, () => now);
    expect(mfa.enabled()).toBe(false);
    const { secret, uri, qrSvg } = await mfa.setup("PC", async () => "<svg/>");
    expect(uri).toContain(`secret=${secret}`);
    expect(qrSvg).toBe("<svg/>");
    expect(() => mfa.enable("000000", "a")).toThrow();
    const first = mfa.enable(hotp(secret, stepAt(now)), "Chrome");
    expect(mfa.enabled()).toBe(true);
    expect(mfa.validSession(first.session)).toBe(true);
    expect(mfa.validSession("nope")).toBe(false);

    // Same code cannot be replayed; next window's code works.
    expect(() => mfa.login(hotp(secret, stepAt(now)), "x")).toThrow();
    now += 30_000;
    const second = mfa.login(hotp(secret, stepAt(now)), "Phone");
    expect(mfa.list(second.session).find((d) => d.current)?.label).toBe("Phone");
    mfa.revokeToken(second.session);
    expect(mfa.validSession(second.session)).toBe(false);

    // Sessions expire.
    now += 31 * 86_400_000;
    expect(mfa.validSession(first.session)).toBe(false);

    now += 30_000;
    mfa.disable(hotp(secret, stepAt(now)));
    expect(mfa.enabled()).toBe(false);
    expect(fs.readFileSync(path.join(dir, "mfa.json"), "utf8")).not.toContain(secret);
  });

  it("locks out after repeated wrong codes", async () => {
    const now = 1_800_000_000_000;
    const mfa = createMfa(tmp(), () => now);
    const { secret } = await mfa.setup("PC", async () => "");
    mfa.enable(hotp(secret, stepAt(now)), "a");
    for (let i = 0; i < 5; i++) expect(() => mfa.login("111111", "x")).toThrow();
    expect(() => mfa.login(hotp(secret, stepAt(now) + 1), "x")).toThrow(/quá nhiều/);
  });

  it("reset removes MFA", async () => {
    const dir = tmp();
    const now = 1_800_000_000_000;
    const mfa = createMfa(dir, () => now);
    const { secret } = await mfa.setup("PC", async () => "");
    mfa.enable(hotp(secret, stepAt(now)), "a");
    resetMfa(dir);
    expect(createMfa(dir, () => now).enabled()).toBe(false);
  });
});
