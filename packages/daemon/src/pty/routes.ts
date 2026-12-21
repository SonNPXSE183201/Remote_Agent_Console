import { AGENTS, type AgentKind, type StartSessionRequest } from "@rac/shared";
import type { RegisterRoutes } from "../context.js";
import path from "node:path";
import { isModelId } from "../index/models.js";

export function httpError(statusCode: number, message: string): Error {
  return Object.assign(new Error(message), { statusCode });
}

function bodyObject(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw httpError(400, "Expected a JSON object");
  return body as Record<string, unknown>;
}

export function stringField(value: unknown, name: string, allowEmpty = false): string {
  if (typeof value !== "string" || (!allowEmpty && !value.trim())) throw httpError(400, `Invalid ${name}`);
  return value;
}

export function messageText(value: unknown): string {
  const text = stringField(value, "text");
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(text)) throw httpError(400, "Invalid control character in text");
  return text;
}

export function dimension(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 1_000) {
    throw httpError(400, `Invalid ${name}`);
  }
  return value;
}

export function startRequest(body: unknown): StartSessionRequest {
  const fields = bodyObject(body);
  const agent = fields.agent as AgentKind;
  if (!AGENTS.includes(agent)) throw httpError(400, "Invalid agent");
  const projectPath = stringField(fields.projectPath, "projectPath");
  if (!path.isAbsolute(projectPath) || (process.platform === "win32" && /^[\\/](?![\\/])/.test(projectPath)) || projectPath.includes("\0")) {
    throw httpError(400, "projectPath must be absolute");
  }
  const { effort, model } = fields;
  if (model !== undefined && (agent === "agy" || !isModelId(model))) throw httpError(400, "Invalid model");
  if (effort !== undefined && effort !== "low" && effort !== "medium" && effort !== "high") {
    throw httpError(400, "Invalid effort");
  }
  const resumeNativeId = fields.resumeNativeId === undefined ? undefined : stringField(fields.resumeNativeId, "resumeNativeId");
  if (resumeNativeId && /^-|[\x00-\x1f\x7f]/.test(resumeNativeId)) throw httpError(400, "Invalid resumeNativeId");
  return {
    agent,
    projectPath,
    effort,
    model,
    resumeNativeId,
    accountId: fields.accountId === undefined ? undefined : stringField(fields.accountId, "accountId"),
    prompt: fields.prompt === undefined ? undefined : messageText(fields.prompt),
    cols: fields.cols === undefined ? undefined : dimension(fields.cols, "cols"),
    rows: fields.rows === undefined ? undefined : dimension(fields.rows, "rows"),
  };
}

export const registerPtyRoutes: RegisterRoutes = (app, { pty }) => {
  type PtyRoute = { Params: { ptyId: string }; Body: unknown };
  const ok = { ok: true };

  app.get("/api/pty", async () => pty.list());
  app.post("/api/pty", async (req) => pty.start(startRequest(req.body)));
  app.post<PtyRoute>("/api/pty/:ptyId/input", async (req) => {
    pty.write(req.params.ptyId, stringField(bodyObject(req.body).data, "data", true));
    return ok;
  });
  app.post<PtyRoute>("/api/pty/:ptyId/message", async (req) => {
    await pty.message(req.params.ptyId, messageText(bodyObject(req.body).text));
    return ok;
  });
  app.post<PtyRoute>("/api/pty/:ptyId/resize", async (req) => {
    const { cols, rows } = bodyObject(req.body);
    pty.resize(req.params.ptyId, dimension(cols, "cols"), dimension(rows, "rows"));
    return ok;
  });
  app.post<PtyRoute>("/api/pty/:ptyId/interrupt", async (req) => {
    pty.interrupt(req.params.ptyId);
    return ok;
  });
  app.post<PtyRoute>("/api/pty/:ptyId/switch-account", async (req) =>
    pty.switchAccount(req.params.ptyId, stringField(bodyObject(req.body).accountId, "accountId")));
  app.delete<PtyRoute>("/api/pty/:ptyId", async (req) => {
    await pty.stop(req.params.ptyId);
    return ok;
  });

  app.get("/api/approvals", async () => pty.approvals());
  app.post<{ Params: { id: string }; Body: unknown }>("/api/approvals/:id", async (req) => {
    pty.resolveApproval(req.params.id, stringField(bodyObject(req.body).key, "key"));
    return ok;
  });
};
