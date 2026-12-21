import fs from "node:fs/promises";
import path from "node:path";

// Claude records rejections, not a continuously updated percentage. A later
// successful turn overrides an earlier rejection even if the reset is pending.
export function latestClaudeSignal(tail: string, now: number) {
  let latest: { at: number; reset?: string } | undefined;
  for (const line of tail.split("\n")) {
    if (!line.includes('"assistant"')) continue;
    try {
      const event = JSON.parse(line);
      const at = Date.parse(event?.timestamp);
      if (event?.type !== "assistant" || event.isSidechain || !Number.isFinite(at) ||
          at > now || at <= (latest?.at ?? 0)) continue;
      const limits = event.quotaLimits ?? event.apiErrorParams?.rate_limit_info;
      if (limits?.status === "rejected" && !limits.isUsingOverage &&
          ["five_hour", "seven_day"].includes(limits.rateLimitType) && typeof limits.resetsAt === "number") {
        const reset = limits.resetsAt * 1000;
        if (reset > at && reset <= at + 7 * 86400_000) {
          latest = { at, reset: reset > now ? new Date(reset).toISOString() : undefined };
        }
      } else if (!event.isApiErrorMessage && event.message?.usage) {
        latest = { at };
      }
    } catch { /* truncated first line or incomplete last event */ }
  }
  return latest;
}

export async function claudeReset(home: string, now: number) {
  const root = path.join(home, "projects");
  const recent: { file: string; mtime: number }[] = [];
  for (const dir of await fs.readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!dir.isDirectory()) continue;
    const folder = path.join(root, dir.name);
    for (const entry of await fs.readdir(folder, { withFileTypes: true }).catch(() => [])) {
      if (!entry.isFile() || !/^[a-f0-9-]+\.jsonl$/i.test(entry.name)) continue;
      const file = path.join(folder, entry.name);
      const stat = await fs.stat(file).catch(() => undefined);
      if (stat && stat.mtimeMs > now - 7 * 86400_000) recent.push({ file, mtime: stat.mtimeMs });
    }
  }
  let latest: ReturnType<typeof latestClaudeSignal>;
  for (const { file } of recent.sort((a, b) => b.mtime - a.mtime).slice(0, 4)) {
    try {
      const handle = await fs.open(file, "r");
      try {
        const { size } = await handle.stat();
        const buf = Buffer.alloc(Math.min(size, 256 * 1024));
        const { bytesRead } = await handle.read(buf, 0, buf.length, size - buf.length);
        const signal = latestClaudeSignal(buf.toString("utf8", 0, bytesRead), now);
        if (signal && signal.at > (latest?.at ?? 0)) latest = signal;
      } finally { await handle.close(); }
    } catch { /* rotated log */ }
  }
  return latest?.reset;
}
