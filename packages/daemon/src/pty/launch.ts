import { win32 } from "node:path";
import type { StartSessionRequest } from "@rac/shared";
import type { AccountsService } from "../context.js";
import { httpError } from "./routes.js";

type LaunchSpec = Awaited<ReturnType<AccountsService["launchSpec"]>>;

export function prepareLaunch(
  spec: LaunchSpec,
  { agent, resumeNativeId, effort, model }: StartSessionRequest,
  login: boolean,
): { command: string; args: string[] | string; env: Record<string, string> } {
  const args = [...spec.args];
  // Never let a CLI self-update inside a remote PTY: the update prompt swallows the first Enter
  // and a failed in-place update kills the session.
  if (agent === "codex") args.push("-c", "check_for_update_on_startup=false");
  if (login) {
    if (agent !== "claude") args.push("login");
  } else {
    if (resumeNativeId) {
      if (agent === "codex") args.unshift("resume", resumeNativeId);
      else args.push(agent === "claude" ? "--resume" : "--conversation", resumeNativeId);
    }
    if (model && agent !== "agy") args.push(agent === "claude" ? "--model" : "-m", model);
    if (effort) {
      if (agent === "codex") args.push("-c", `model_reasoning_effort=${effort}`);
      if (agent === "agy") args.push("--effort", effort);
    }
  }

  // Windows treats environment names case-insensitively. Remove an inherited
  // variant before setting a launch-spec override with different casing.
  const env = new Map<string, [string, string]>();
  for (const [key, value] of [...Object.entries(process.env), ...Object.entries(spec.env), ["FORCE_COLOR", "1"], ["DISABLE_AUTOUPDATER", "1"]]) {
    if (value !== undefined) env.set(process.platform === "win32" ? key.toUpperCase() : key, [key, value]);
  }
  const environment = Object.fromEntries(env.values());
  if (!/\.(?:cmd|bat)$/i.test(spec.command)) return { command: spec.command, args, env: environment };

  // Use node-pty's raw Windows command line so cmd.exe receives its own /s /c
  // quoting. Percent expansion applies inside quotes, so reject arguments that
  // cannot be passed literally to a batch shim, even when fully quoted.
  const argv = [spec.command, ...args];
  if (argv.some((arg) => /["%\x00-\x1f]/.test(arg))) throw httpError(400, "Invalid character in batch launcher arguments");
  const commandLine = argv.map((arg) => `"${arg.replace(/\\+$/, "$&$&")}"`).join(" ");
  const command = win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "cmd.exe");
  return { command, args: `/v:off /d /s /c "${commandLine}"`, env: environment };
}
