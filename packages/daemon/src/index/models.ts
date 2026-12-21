import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AgentKind } from "@rac/shared";

export function isModelId(id: unknown): id is string {
  return typeof id === "string" && /^[a-z0-9][a-z0-9._:-]{0,127}$/i.test(id);
}

export function transcriptModel(o: any): string | undefined {
  const id = o?.type === "assistant" && !o.isSidechain ? o.message?.model
    : o?.type === "turn_context" ? o.payload?.model : undefined;
  return isModelId(id) ? id : undefined;
}

export function codexModels(cache: { models?: unknown } | null): string[] {
  if (!Array.isArray(cache?.models)) return [];
  return [...new Set(cache.models.filter(m => m?.visibility !== "hide" && m?.visibility !== "hidden")
    .map(m => m?.slug).filter(isModelId))];
}

export async function listModels(agent: AgentKind): Promise<string[]> {
  if (agent === "claude") return ["opus", "sonnet", "haiku"];
  if (agent !== "codex") return [];
  try {
    const home = process.env.CODEX_HOME ?? path.join(os.homedir(), ".codex");
    return codexModels(JSON.parse(await readFile(path.join(home, "models_cache.json"), "utf8")));
  } catch { return []; }
}
