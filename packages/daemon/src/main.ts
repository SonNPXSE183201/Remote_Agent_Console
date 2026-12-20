// OWNER: orchestrator. Composition root.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./config.js";
import { Bus, type Ctx } from "./context.js";
import { createAccountsService } from "./accounts/index.js";
import { createProjectsService } from "./projects/index.js";
import { createSessionIndex } from "./index/index.js";
import { createPtyService } from "./pty/index.js";
import { buildServer } from "./server.js";

const here = path.dirname(fileURLToPath(import.meta.url));

async function main() {
  const config = loadConfig();
  config.webDist ??= path.resolve(here, "../../../apps/web/dist");
  const bus = new Bus();
  const accounts = createAccountsService(config, bus);
  const projects = createProjectsService(config, bus);
  const index = createSessionIndex(config, bus);
  const pty = createPtyService(config, bus, { accounts, index, projects });
  const ctx: Ctx = { config, bus, accounts, projects, index, pty };
  await index.start();
  const app = await buildServer(ctx);
  for (const host of config.host.split(",").map((h) => h.trim()).filter(Boolean)) {
    await app.listen({ host, port: config.port });
  }
  const first = config.host.split(",")[0];
  console.log(`\nRemote Agent Console daemon\n  Open: http://${first}:${config.port}/#token=${config.token}\n  Data: ${config.dataDir}\n`);
  const shutdown = async () => { for (const p of pty.list()) await pty.stop(p.ptyId).catch(() => {}); await app.close(); process.exit(0); };
  process.on("SIGINT", shutdown); process.on("SIGTERM", shutdown);
}

main().catch((e) => { console.error(e); process.exit(1); });
