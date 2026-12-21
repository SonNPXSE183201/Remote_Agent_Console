import type { RegisterRoutes } from "../context.js";
import { HttpError } from "./errors.js";
import { readProjectFile } from "./service.js";
import { convertDocx } from "./docx.js";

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

  async function bytes(query: unknown) {
    const q = query as { project?: unknown; path?: unknown };
    const id = str(q.project, "project")!;
    const path = str(q.path, "path")!;
    if (!/^[0-9a-f]{12}$/.test(id)) throw new HttpError(400, "invalid project id");
    const project = await svc.byId(id);
    if (!project?.allowed) throw new HttpError(404, "project not found");
    return readProjectFile(project.path, path);
  }

  app.get("/api/fs/raw", async (req, reply) => {
    const { data } = await bytes(req.query);
    return reply.type("application/octet-stream")
      .header("Content-Disposition", "attachment")
      .header("X-Content-Type-Options", "nosniff")
      .header("Cache-Control", "no-store").send(data);
  });

  app.get("/api/fs/docx", async (req, reply) => {
    const { data, rel } = await bytes(req.query);
    if (!/\.docx$/i.test(rel)) throw new HttpError(400, "expected a DOCX file");
    reply.header("Cache-Control", "no-store");
    return convertDocx(data);
  });
};
