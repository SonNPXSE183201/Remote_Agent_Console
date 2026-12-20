// MFA (TOTP) state and trusted-device sessions. Files live in the daemon data dir:
//   mfa.json      { enabled, secret, lastStep }      — the TOTP secret (never logged or returned after setup)
//   devices.json  [{ id, hash, label, createdAt, expiresAt, lastSeen }] — sha256 of device session tokens
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { newSecret, otpauthUri, verifyTotp } from "./totp.js";

export const SESSION_DAYS = 30;
const MAX_FAILS = 5;
const LOCK_MS = 5 * 60_000;
const PENDING_MS = 10 * 60_000;

type MfaFile = { enabled: boolean; secret?: string; lastStep?: number };
type Device = { id: string; hash: string; label: string; createdAt: string; expiresAt: string; lastSeen: string };
export type DeviceInfo = Omit<Device, "hash"> & { current: boolean };

export class MfaError extends Error {
  constructor(message: string, public statusCode = 400) { super(message); }
}

const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

export function mfaFiles(dataDir: string) {
  return { mfa: path.join(dataDir, "mfa.json"), devices: path.join(dataDir, "devices.json") };
}

export function createMfa(dataDir: string, now: () => number = Date.now) {
  const files = mfaFiles(dataDir);
  const read = <T>(file: string, fallback: T): T => { try { return JSON.parse(fs.readFileSync(file, "utf8")) as T; } catch { return fallback; } };
  const write = (file: string, data: unknown) => {
    fs.mkdirSync(dataDir, { recursive: true });
    const tmp = file + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tmp, file);
  };
  let pending: { secret: string; at: number } | undefined;
  let pendingStep: number | undefined;
  let fails = 0, lockedUntil = 0;

  const state = () => read<MfaFile>(files.mfa, { enabled: false });
  const devices = () => read<Device[]>(files.devices, []).filter((d) => Date.parse(d.expiresAt) > now());

  /** Checks a code against `secret`, with lockout and replay protection (a code works once). */
  function check(secret: string, code: string, persistStep: boolean): void {
    if (now() < lockedUntil) throw new MfaError("Nhập sai quá nhiều lần. Thử lại sau vài phút.", 429);
    const s = state();
    const step = verifyTotp(secret, code, now());
    if (step === undefined || (persistStep && s.lastStep !== undefined && step <= s.lastStep)) {
      if (++fails >= MAX_FAILS) { fails = 0; lockedUntil = now() + LOCK_MS; }
      throw new MfaError("Mã không đúng hoặc đã hết hạn. Thử mã mới trong ứng dụng xác thực.", 401);
    }
    fails = 0;
    if (persistStep) write(files.mfa, { ...s, lastStep: step });
    else pendingStep = step;
  }

  function issue(label: string) {
    const token = crypto.randomBytes(32).toString("base64url");
    const t = new Date(now());
    const device: Device = {
      id: crypto.randomUUID(), hash: sha(token), label: label.slice(0, 80) || "Thiết bị",
      createdAt: t.toISOString(), lastSeen: t.toISOString(),
      expiresAt: new Date(now() + SESSION_DAYS * 86_400_000).toISOString(),
    };
    write(files.devices, [...devices(), device]);
    return { session: token, expiresAt: device.expiresAt };
  }

  return {
    enabled: () => state().enabled && !!state().secret,

    /** True when `token` is a live device session. Updates lastSeen at most once a minute. */
    validSession(token: string | undefined): boolean {
      if (!token) return false;
      const h = sha(token);
      const list = devices();
      const d = list.find((x) => crypto.timingSafeEqual(Buffer.from(x.hash), Buffer.from(h)));
      if (!d) return false;
      if (now() - Date.parse(d.lastSeen) > 60_000) { d.lastSeen = new Date(now()).toISOString(); write(files.devices, list); }
      return true;
    },

    async setup(account: string, qr: (uri: string) => Promise<string>) {
      if (this.enabled()) throw new MfaError("MFA đã được bật.", 409);
      pending = { secret: newSecret(), at: now() };
      const uri = otpauthUri(pending.secret, account);
      return { secret: pending.secret, uri, qrSvg: await qr(uri) };
    },

    enable(code: string, label: string) {
      if (this.enabled()) throw new MfaError("MFA đã được bật.", 409);
      if (!pending || now() - pending.at > PENDING_MS) throw new MfaError("Mã QR đã hết hạn. Hãy tạo lại.", 410);
      check(pending.secret, code, false);
      write(files.mfa, { enabled: true, secret: pending.secret, lastStep: pendingStep });
      write(files.devices, []); // fresh start: only this device is trusted
      pending = undefined;
      return issue(label);
    },

    login(code: string, label: string) {
      const s = state();
      if (!s.enabled || !s.secret) throw new MfaError("MFA chưa bật.", 409);
      check(s.secret, code, true);
      return issue(label);
    },

    disable(code: string) {
      const s = state();
      if (!s.enabled || !s.secret) throw new MfaError("MFA chưa bật.", 409);
      check(s.secret, code, true);
      write(files.mfa, { enabled: false });
      write(files.devices, []);
    },

    list(currentToken?: string): DeviceInfo[] {
      const h = currentToken ? sha(currentToken) : "";
      return devices().map(({ hash, ...d }) => ({ ...d, current: hash === h }));
    },

    revoke(id: string) { write(files.devices, devices().filter((d) => d.id !== id)); },
    revokeToken(token: string) { const h = sha(token); write(files.devices, devices().filter((d) => d.hash !== h)); },
  };
}
export type Mfa = ReturnType<typeof createMfa>;

/** Physical-access recovery: turns MFA off and forgets every trusted device. */
export function resetMfa(dataDir: string) {
  const files = mfaFiles(dataDir);
  for (const f of [files.mfa, files.devices]) fs.rmSync(f, { force: true });
}
