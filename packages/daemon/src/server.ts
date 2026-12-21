// OWNER: orchestrator. HTTP server, auth, WebSocket hub, overview, static web.
import Fastify, { type FastifyInstance } from "fastify";
import websocket from "@fastify/websocket";
import fastifyStatic from "@fastify/static";
import cors from "@fastify/cors";
import { timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import os from "node:os";
import type { ClientWsMessage, Overview, ServerWsMessage } from "@rac/shared";
import { API_VERSION } from "@rac/shared";
import type { Ctx } from "./context.js";
import { registerAccountRoutes } from "./accounts/index.js";
import { registerProjectRoutes } from "./projects/index.js";
import { chatSubscription } from "./index/chat.js";
import { registerSessionRoutes } from "./index/index.js";
import { registerPtyRoutes } from "./pty/index.js";
import { createMfa } from "./auth/mfa.js";
import { MFA_OPEN_ROUTES, registerAuthRoutes, sessionOf } from "./auth/routes.js";

export function tokenOk(expected: string, given: string | undefined): boolean {
  if (!given) return false;
  const a = Buffer.from(expected), b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

function bearer(h?: string): string | undefined {
  return h?.startsWith("Bearer ") ? h.slice(7) : undefined;
}

export async function buildServer(ctx: Ctx): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: process.env.RAC_LOG ?? "info",
      // Never write the pairing token (WebSocket ?token=) to daemon.log.
      serializers: {
        req: (req: { method: string; url: string; ip?: string }) => ({
          method: req.method, url: req.url.replace(/([?&](?:token|session)=)[^&]*/gi, "$1<redacted>"), remoteAddress: req.ip,
        }),
      },
    },
    bodyLimit: 2 * 1024 * 1024,
  });
  // CORS only for the Vite dev server; production web is served same-origin.
  await app.register(cors, { origin: [/^http:\/\/(localhost|127\.0\.0\.1):5173$/] });
  await app.register(websocket);

  const mfa = createMfa(ctx.config.dataDir);
  // ---- auth for every /api route except health ----
  app.addHook("onRequest", async (req, reply) => {
    if (!req.url.startsWith("/api/") || req.url.startsWith("/api/health")) return;
    if (!tokenOk(ctx.config.token, bearer(req.headers.authorization))) {
      return reply.code(401).send({ error: "unauthorized" });
    }
    // Second factor: with MFA on, the pairing token alone only reaches the sign-in routes.
    const route = req.url.split("?")[0];
    if (mfa.enabled() && !MFA_OPEN_ROUTES.has(route) && !mfa.validSession(sessionOf(req))) {
      return reply.code(401).send({ error: "mfa_required" });
    }
  });

  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    const code = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
    if (code >= 500) app.log.error(err);
    reply.code(code).send({ error: err.message });
  });

  app.get("/api/health", async () => ({ ok: true, version: API_VERSION }));
  app.post("/api/auth/check", async () => ({ ok: true }));

  app.get("/api/overview", async (): Promise<Overview> => {
    const [agents, accounts, sessions] = await Promise.all([
      ctx.accounts.agents(), ctx.accounts.list(), ctx.index.list({ limit: 500 }),
    ]);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const ptys = ctx.pty.list();
    return {
      host: { name: ctx.config.hostName, online: true, version: API_VERSION, tailscaleIp: Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === "IPv4" && i.address.startsWith("100."))?.address },
      running: ptys.filter((p) => p.status === "running").length,
      needsYou: ctx.pty.approvals().length + ptys.filter((p) => p.status === "waiting").length,
      doneToday: sessions.filter((s) => !s.live && new Date(s.updatedAt) >= today).length,
      lowQuota: accounts.filter((a) => a.quotaExhausted || (a.usagePct ?? 0) >= 85),
      agents,
    };
  });

  await registerAuthRoutes(app, mfa, ctx.config.hostName);
  await registerAccountRoutes(app, ctx);
  await registerProjectRoutes(app, ctx);
  await registerSessionRoutes(app, ctx);
  await registerPtyRoutes(app, ctx);

  // ---- WebSocket hub ----
  app.get("/ws", { websocket: true }, (socket, req) => {
    const q = req.query as { token?: string; session?: string };
    if (!tokenOk(ctx.config.token, q.token)) { socket.close(4401, "unauthorized"); return; }
    if (mfa.enabled() && !mfa.validSession(q.session)) { socket.close(4403, "mfa_required"); return; }
    const subs = new Map<string, () => void>();
    const send = (m: ServerWsMessage) => { if (socket.readyState === 1) socket.send(JSON.stringify(m)); };
    const chat = chatSubscription(ctx.index, send);
    const offBroadcast = ctx.bus.onBroadcast((m) => {
      if (m.type === "output") { if (subs.has(m.ptyId)) send(m); return; }
      send(m);
    });
    socket.on("message", (raw: Buffer) => {
      let msg: ClientWsMessage;
      try { msg = JSON.parse(raw.toString()); } catch { return send({ type: "error", message: "bad json" }); }
      try {
        switch (msg.type) {
          case "watch-chat": chat.start(msg); break;
          case "unwatch-chat": chat.stop(msg.sessionId); break;
          case "subscribe": {
            if (!ctx.pty.get(msg.ptyId)) return send({ type: "error", message: "unknown pty" });
            subs.set(msg.ptyId, () => {});
            const sb = ctx.pty.scrollback(msg.ptyId);
            if (sb) send({ type: "output", ptyId: msg.ptyId, data: sb });
            break;
          }
          case "unsubscribe": subs.delete(msg.ptyId); break;
          case "input": ctx.pty.write(msg.ptyId, msg.data); break;
          case "resize": ctx.pty.resize(msg.ptyId, msg.cols, msg.rows); break;
          case "ping": send({ type: "pong" }); break;
        }
      } catch (e) { send({ type: "error", message: (e as Error).message }); }
    });
    socket.on("close", () => { chat.stop(); offBroadcast(); subs.clear(); });
  });

  // ---- static web app (production) ----
  if (ctx.config.webDist && existsSync(ctx.config.webDist)) {
    // wildcard: true resolves files per request, so rebuilding the web app needs no daemon restart.
    await app.register(fastifyStatic, {
      root: ctx.config.webDist, wildcard: true,
      setHeaders: (res, filePath) => {
        res.header("Cache-Control", /[\\/]assets[\\/]/.test(filePath) ? "public, max-age=31536000, immutable" : "no-cache");
      },
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith("/api/") || req.url.startsWith("/ws")) return reply.code(404).send({ error: "not found" });
      return reply.header("Cache-Control", "no-cache").sendFile("index.html");
    });
  }
  return app;
}
