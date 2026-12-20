import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DaemonConfig } from "./context.js";

export function defaultDataDir(): string {
  const base = process.env.RAC_DATA_DIR ?? path.join(process.env.APPDATA ?? path.join(os.homedir(), ".config"), "RemoteAgentConsole");
  mkdirSync(base, { recursive: true });
  return base;
}

/** Loads (or creates) config.json in the data dir. Env overrides: RAC_HOST, RAC_PORT, RAC_TOKEN. */
export function loadConfig(): DaemonConfig {
  const dataDir = defaultDataDir();
  const file = path.join(dataDir, "config.json");
  let stored: Partial<DaemonConfig> = {};
  if (existsSync(file)) stored = JSON.parse(readFileSync(file, "utf8"));
  const cfg: DaemonConfig = {
    host: process.env.RAC_HOST ?? stored.host ?? "127.0.0.1,tailscale",
    port: Number(process.env.RAC_PORT ?? stored.port ?? 8787),
    token: process.env.RAC_TOKEN ?? stored.token ?? randomBytes(24).toString("base64url"),
    dataDir,
    allowedRoots: stored.allowedRoots ?? [],
    hostName: stored.hostName ?? os.hostname(),
    webDist: stored.webDist,
  };
  saveConfig(cfg);
  return cfg;
}

export function saveConfig(cfg: DaemonConfig): void {
  const { dataDir, ...rest } = cfg;
  writeFileSync(path.join(dataDir, "config.json"), JSON.stringify(rest, null, 2));
}
