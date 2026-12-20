// Benchmark on the real native dirs. Prints counts and timings only (no content).
// Run: npx tsx packages/daemon/src/index/bench.ts
import { mkdtempSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Bus, type DaemonConfig } from "../context.js";
import { createSessionIndex } from "./service.js";

const dataDir = mkdtempSync(path.join(os.tmpdir(), "rac-bench-"));
const config: DaemonConfig = { host: "127.0.0.1", port: 0, token: "x", dataDir, allowedRoots: [], hostName: "bench" };

async function run(label: string) {
  const bus = new Bus();
  let broadcasts = 0;
  bus.onBroadcast(() => broadcasts++);
  const idx = createSessionIndex(config, bus, { watch: false, pollMs: 0 });
  const t0 = performance.now();
  await idx.start();
  const tStart = performance.now() - t0;
  const all = await idx.list({ limit: 5000 });
  await idx.settled();
  const tFull = performance.now() - t0;
  const all2 = await idx.list({ limit: 5000 });
  const by = (a: string) => all2.filter((s) => s.agent === a).length;
  const linked = all2.filter((s) => s.parentSessionId).length;
  const t1 = performance.now();
  const detail = all2.find((s) => s.agent !== "agy") ? await idx.detail(all2.find((s) => s.agent !== "agy")!.id) : undefined;
  const tDetail = performance.now() - t1;
  let biggest = { id: "", size: 0 };
  void biggest; void statSync;
  console.log(`[${label}] start()=${tStart.toFixed(0)}ms  fullyScanned=${tFull.toFixed(0)}ms  sessionsAtStart=${all.length}  total=${all2.length} (claude=${by("claude")} codex=${by("codex")} agy=${by("agy")})  withParent=${linked}  detail(newest)=${tDetail.toFixed(0)}ms msgs=${detail?.messages.length ?? 0}`);
  console.log(`          stats=${JSON.stringify(idx.stats)} broadcasts=${broadcasts}`);
  await idx.stop();
}

try {
  await run("cold (no cache)");
  await run("warm (cache)");
} finally {
  rmSync(dataDir, { recursive: true, force: true });
}
