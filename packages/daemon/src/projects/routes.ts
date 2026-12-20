import type { RegisterRoutes } from "../context.js";
import { HttpError } from "./errors.js";

function str(v: unknown, name: string, required = true): string | undefined {
  if (v === undefined || v === "") {
    if (required) throw new HttpError(400, `missing ${name}`);
    return undefined;
  }
  if (typeof v !== "string") throw new HttpError(400, `invalid ${name}`);
  return v;
}

export const registerProjectRoutes: RegisterRoutes = (app, ctx) => {
  const svc = ctx.projects;

  app.get("/api/projects", async () => svc.list());

  app.post("/api/projects", async (req) => {
    const body = (req.body ?? {}) as { path?: unknown };
    return svc.add(str(body.path, "path")!);
  });

  app.delete("/api/projects/:id", async (req) => {
    await svc.remove((req.params as { id: string }).id);
    return { ok: true };
  });

  app.get("/api/fs/browse", async (req) => {
    const q = req.query as { path?: unknown };
    return svc.browse(str(q.path, "path", false));
  });

  app.get("/api/fs/tree", async (req) => {
    const q = req.query as { project?: unknown; path?: unknown };
    return svc.tree(str(q.project, "project")!, str(q.path, "path", false) ?? "");
  });

  app.get("/api/fs/file", async (req) => {
    const q = req.query as { project?: unknown; path?: unknown };
    return svc.file(str(q.project, "project")!, str(q.path, "path")!);
  });
};
