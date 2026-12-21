// GET /api/sessions and GET /api/sessions/:id
import type { AgentKind } from "@rac/shared";
import { AGENTS } from "@rac/shared";
import { listModels } from "./models.js";
import type { RegisterRoutes } from "../context.js";

const STATUSES = new Set(["running", "waiting", "approval", "quota", "error", "done", "idle"]);

export const registerSessionRoutes: RegisterRoutes = (app, ctx) => {
  app.get<{ Params: { agent: AgentKind } }>("/api/models/:agent", async (req, reply) => {
    if (!AGENTS.includes(req.params.agent)) return reply.code(400).send({ error: "invalid agent" });
    return listModels(req.params.agent);
  });

  app.get("/api/sessions", async (req, reply) => {
    const q = req.query as Record<string, string | undefined>;
    let projectPath: string | undefined = q.projectPath || undefined;
    if (q.project) {
      const p = await ctx.projects.byId(q.project);
      if (!p) return reply.code(404).send({ error: "project not found" });
      projectPath = p.path;
    }
    if (q.agent && !AGENTS.includes(q.agent as AgentKind)) return reply.code(400).send({ error: "invalid agent" });
    if (q.status && !STATUSES.has(q.status)) return reply.code(400).send({ error: "invalid status" });
    const n = q.limit ? Number.parseInt(q.limit, 10) : 200;
    const limit = Number.isFinite(n) && n > 0 ? Math.min(n, 1000) : 200;
    return ctx.index.list({ projectPath, agent: q.agent as AgentKind | undefined, status: q.status, q: q.q, limit });
  });

  app.get("/api/sessions/:id", async (req, reply) => {
    const { id } = req.params as { id: string };
    const q = req.query as { before?: string; limit?: string };
    const n = q.limit ? Number.parseInt(q.limit, 10) : 80;
    const limit = Number.isFinite(n) && n > 0 ? Math.min(n, 500) : 80;
    const detail = await ctx.index.detail(id, { before: q.before || undefined, limit });
    if (!detail) return reply.code(404).send({ error: "session not found" });
    return detail;
  });
};
