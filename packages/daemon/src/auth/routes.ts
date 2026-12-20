// MFA endpoints. Pairing token is always required (checked by the server hook);
// once MFA is on, every other /api route and the WebSocket also need a device session (X-RAC-Session).
import type { FastifyInstance, FastifyRequest } from "fastify";
import QRCode from "qrcode";
import type { Mfa } from "./mfa.js";
import { MfaError } from "./mfa.js";

export const SESSION_HEADER = "x-rac-session";
/** Routes reachable with only the pairing token (needed to sign in). */
export const MFA_OPEN_ROUTES = new Set(["/api/auth/status", "/api/auth/mfa/login"]);

export const sessionOf = (req: FastifyRequest) => {
  const h = req.headers[SESSION_HEADER];
  return typeof h === "string" && h ? h : undefined;
};

function deviceLabel(req: FastifyRequest, given?: unknown) {
  if (typeof given === "string" && given.trim()) return given.trim();
  const ua = String(req.headers["user-agent"] ?? "");
  const os = /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac OS/.test(ua) ? "macOS" : "Thiết bị";
  const browser = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : /Firefox\//.test(ua) ? "Firefox" : "";
  return [browser, os].filter(Boolean).join(" · ");
}

const code = (body: unknown) => String((body as { code?: unknown })?.code ?? "");

export async function registerAuthRoutes(app: FastifyInstance, mfa: Mfa, hostName: string) {
  app.get("/api/auth/status", async (req) => ({
    mfaEnabled: mfa.enabled(),
    verified: !mfa.enabled() || mfa.validSession(sessionOf(req)),
  }));
  app.post("/api/auth/mfa/login", async (req) => mfa.login(code(req.body), deviceLabel(req, (req.body as { label?: unknown })?.label)));
  app.post("/api/auth/mfa/setup", async () =>
    mfa.setup(hostName, (uri) => QRCode.toString(uri, { type: "svg", margin: 1, errorCorrectionLevel: "M" })));
  app.post("/api/auth/mfa/enable", async (req) => mfa.enable(code(req.body), deviceLabel(req)));
  app.post("/api/auth/mfa/disable", async (req) => { mfa.disable(code(req.body)); return { ok: true }; });
  app.get("/api/auth/devices", async (req) => mfa.list(sessionOf(req)));
  app.delete("/api/auth/devices/:id", async (req) => { mfa.revoke((req.params as { id: string }).id); return { ok: true }; });
  app.post("/api/auth/logout", async (req) => { const s = sessionOf(req); if (s) mfa.revokeToken(s); return { ok: true }; });
}

export { MfaError };
