import type { AgentKind, ApprovalRequest, SessionStatus } from "@rac/shared";

type Options = ApprovalRequest["options"];
type Approval = Pick<ApprovalRequest, "summary" | "options">;

interface AgentPatterns {
  approval: RegExp;
  input: RegExp;
  busy: RegExp;
  quota: RegExp;
}

// Match the active UI lines. Keep these cues separate from the cursor and ANSI
// handling so new CLI versions can be covered by adding a screen and a pattern.
const quota = /^(?:(?:error|warning|api error|429)[: !-]+)?(?:you(?:'ve| have)?\s+(?:hit|reached|exceeded|are out of)\s+(?:your\s+|the\s+)?|(?:your|the|daily|weekly|monthly)\s+)?(?:(?:usage|rate|request|token|session)\s+limit(?:s?\b)|limit reached\b|(?:resource\s+)?quota\b)|^(?:out of|insufficient|exceeded)\s+(?:\w+\s+)?quota\b/i;
const spinner = /^[✢✳✶✻✽∙•\u2801-\u28ff]\s*(?:[\w-]+ing|thinking|working)\b/i;
const cancelWork = /\b(?:esc(?:ape)?|ctrl\s*\+\s*c)\s+(?:to\s+)?(?:interrupt|stop)\b/i;
const patterns: Record<AgentKind, AgentPatterns> = {
  claude: {
    approval: /^do you want to (?:proceed|make this edit|allow\b|run\b)/i,
    input: /^(?:[❯›>]\s*$|(?:\? for shortcuts|shift\+tab to cycle)\b)/i,
    busy: /^(?:thinking|working|processing)\s*[.…(]/i,
    quota: /^(?:(?:you(?:'ve| have) )?hit your limit|(?:you're|you are) out of extra usage)\b/i,
  },
  codex: {
    approval: /^(?:allow (?:this |the )?command\b|would you like to run (?:the following|this) command\b|approve(?:\s+(?:this|command|execution|request|the)\b|[?:\s]*$))/i,
    input: /^(?:[›❯>]\s*$|[›❯>]\s+(?:ask\b|implement\b|find\b|explain\b|run\b|use\b|summarize\b|write\b|improve\b|add\b|update\b|refactor\b|press\b|\/\w)|(?:\d+% (?:context left|remaining)|\? for shortcuts)\b)/i,
    busy: /^(?:working|thinking|planning|executing)\s*[.…(]/i,
    quota: /^(?:you(?:'ve| have) hit your usage limit|usage limit reached|too many requests)\b/i,
  },
  agy: {
    approval: /^(?:(?:allow|approve)(?:\s+(?:this|the|command|execution|request|tool|access)\b|[?:\s]*$)|would you like to (?:allow|approve)\b)/i,
    input: /^(?:[>›❯]\s*$|(?:[>›❯]\s+)?(?:type (?:your|a) (?:message|prompt)|enter (?:a|your) (?:message|prompt)|ask (?:anything|antigravity))\b)/i,
    busy: /^(?:thinking|working|generating|processing)\s*[.…(]/i,
    quota: /^(?:resource_exhausted|too many requests|model capacity exhausted)\b/i,
  },
};

const once = "Cho phép 1 lần";
const always = "Luôn cho phép";
const deny = "Từ chối";
const labelFor = (text: string): string | undefined => {
  if (/^(?:no\b|deny\b|reject\b|decline\b|cancel\b|do not\b|don['’]t\b)/i.test(text)) return deny;
  if (/\b(?:once|this time)\b/i.test(text)) return once;
  if (/\b(?:always|don['’]t ask again|never ask again|remember|(?:for|during) (?:this|the) session)\b/i.test(text)) return always;
  if (/^(?:yes\b|allow\b|approve\b|proceed\b|accept\b)/i.test(text)) return once;
};

function optionOnLine(line: string): Options[number] | undefined {
  const body = line.replace(/^[❯›>✓●○◯*·-]+\s*/, "");
  const keyed = /^(?:\[(\w)\]|\((\w)\)|(\w)[.):]|(\d+)\s+)\s*(.+)$/i.exec(body);
  const key = keyed ? (keyed[1] ?? keyed[2] ?? keyed[3] ?? keyed[4]) : /\(([yan])\)\s*$/i.exec(body)?.[1];
  if (!key) return;
  const description = keyed ? keyed[5] : body;
  const label = labelFor(description) ?? ({ y: once, a: always, n: deny } as Record<string, string>)[key.toLowerCase()];
  if (label) return { key: key.toLowerCase(), label };
}

function inlineOptions(line: string): Options {
  const keys = /(?:^|[\s[(])([yn](?:\s*[/|]\s*[yan])+)(?=$|[\s\])?:])/i.exec(line)?.[1];
  const labels: Record<string, string> = { y: once, a: always, n: deny };
  return keys?.toLowerCase().split(/\s*[/|]\s*/).map((key) => ({ key, label: labels[key] })) ?? [];
}

const commandLine = /^(?:[$>]\s+|(?:command|edit(?: file)?|file|path|tool)\s*:\s*)(.+)$/i;
const sectionLine = /^(?:bash command|shell command|edit file|apply patch|run command|permission (?:request|required))$/i;
const hintLine = /^(?:press\b|esc\b|enter\b|tab\b|use (?:the )?arrow|\? for shortcuts)/i;
const diffLine = /^(?:@@|[+-]{3}\s|[+-]\s|\d+\s+[+-])/;

function approvalSummary(lines: string[], prompt: number, end: number): string {
  const title = lines[prompt];
  const inline = /^(?:allow(?: (?:this|the))? command|approve(?: (?:this|the))? command)\s*:\s*(.+)$/i.exec(title)?.[1];
  if (inline) return inline;
  const around = [...lines.slice(prompt + 1, end), ...lines.slice(Math.max(0, prompt - 9), prompt).reverse()];
  const command = around.map((line) => commandLine.exec(line)?.[1]).find(Boolean);
  if (command) return command;
  const heading = lines.findLastIndex((line, i) => i < prompt && i >= prompt - 9 && sectionLine.test(line));
  if (heading >= 0 && heading + 1 < prompt && !diffLine.test(lines[heading + 1])) return lines[heading + 1];
  return around.find((line) => !sectionLine.test(line) && !hintLine.test(line) && !diffLine.test(line)) ?? title;
}

export const ACTIVE_OUTPUT_MS = 1_500;

export interface Detection {
  status: SessionStatus;
  approval?: Approval;
}

export function detect(agent: AgentKind, tail: string, quietMs: number): Detection {
  // Drop TUI frame borders, keeping line boundaries for commands and choices.
  const lines = tail.split("\n").slice(-32)
    .map((line) => line.replace(/^[\s│┃║╭╰┌└╔╚┤╡─━═]+|[\s│┃║╮╯┐┘╗╝├╞─━═]+$/g, ""))
    .filter(Boolean);
  const rules = patterns[agent];
  const isQuota = (line: string) => quota.test(line) || rules.quota.test(line);
  const isInput = (line: string) => rules.input.test(line);
  const isBusy = (line: string) => spinner.test(line) || cancelWork.test(line) || rules.busy.test(line);
  const prompt = lines.findLastIndex((line) => rules.approval.test(line.replace(/^[●◆◇?❯›>]\s+/, "")));

  if (prompt >= 0) {
    const choices = new Map<string, Options[number]>();
    let firstChoice = lines.length;
    let lastChoice = prompt;
    for (let i = prompt; i < Math.min(lines.length, prompt + 16); i++) {
      const options = i === prompt ? inlineOptions(lines[i]) : [];
      if (i > prompt) {
        const option = optionOnLine(lines[i]);
        if (option) options.push(option);
        else options.push(...inlineOptions(lines[i]));
      }
      if (!options.length) continue;
      for (const option of options) choices.set(option.key, option);
      firstChoice = Math.min(firstChoice, i);
      lastChoice = i;
    }
    const options = [...choices.values()];
    // Older options can remain above a new composer or quota notice in the main
    // screen buffer after the CLI appends its next turn.
    const superseded = lines.slice(lastChoice + 1).some((line) => isInput(line) || isQuota(line) || isBusy(line));
    if (!superseded && options.some(({ label }) => label === deny) && options.some(({ label }) => label !== deny)) {
      return { status: "approval", approval: { summary: approvalSummary(lines, prompt, firstChoice), options } };
    }
  }

  const recent = lines.slice(-10);
  const quotaIndex = recent.findLastIndex(isQuota);
  if (quotaIndex >= 0 && !recent.slice(quotaIndex + 1).some(isBusy)) return { status: "quota" };
  if (quietMs < ACTIVE_OUTPUT_MS || recent.slice(-6).some(isBusy)) return { status: "running" };
  return { status: recent.some(isInput) ? "waiting" : "idle" };
}
