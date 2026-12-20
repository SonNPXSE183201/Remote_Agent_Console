import { describe, expect, it } from "vitest";
import { detect } from "./detect.js";
import { Scrollback } from "./scrollback.js";
import { TerminalTail } from "./terminal-tail.js";

describe("TUI status cues", () => {
  it("extracts a Claude Bash permission menu from a colored screen", () => {
    const screen = new TerminalTail(100, 30);
    screen.write([
      "╭──────────────────────────────╮",
      "│ Bash command",
      "│   ls -la src/",
      "│   List the files in src",
      "│",
      "│ Do you want to proceed?",
      "│ \x1b[36m❯\x1b[0m 1. Yes",
      "│   2. Yes, and don’t ask again for ls commands",
      "│   3. No",
      "│ Esc to cancel · Tab to amend",
    ].join("\r\n"));
    expect(detect("claude", screen.text(), 10)).toEqual({
      status: "approval",
      approval: {
        summary: "ls -la src/",
        options: [
          { key: "1", label: "Cho phép 1 lần" },
          { key: "2", label: "Luôn cho phép" },
          { key: "3", label: "Từ chối" },
        ],
      },
    });
    // Claude replaces the modal with its composer using cursor positioning and
    // clear-to-end. The control sequence may be split between output events.
    screen.write("\x1b[");
    screen.write("1;1H\x1b[0J❯\r\n  ? for shortcuts");
    expect(detect("claude", screen.text(), 1_501)).toEqual({ status: "waiting" });
  });

  it("finds an edit file in Claude without a shell command", () => {
    const screen = "Edit file\nFile: src/parse.ts\n@@ -1 +1 @@\n- old\n+ new\nDo you want to make this edit to parse.ts?\n❯ 1. Yes\n2. Yes, allow all edits during this session\n3. No";
    expect(detect("claude", screen, 6_000).approval).toEqual({
      summary: "src/parse.ts",
      options: [
        { key: "1", label: "Cho phép 1 lần" },
        { key: "2", label: "Luôn cho phép" },
        { key: "3", label: "Từ chối" },
      ],
    });
  });

  it("extracts Codex command approvals with numbered and inline choices", () => {
    const menu = "Would you like to run the following command?\n\n  $ git status --short\n\n› 1. Yes, proceed (y)\n  2. Yes, and don't ask again (p)\n  3. No, and tell Codex what to do differently (esc)\n\n  Press enter to confirm or esc to cancel";
    expect(detect("codex", menu, 900).approval).toEqual({
      summary: "git status --short",
      options: [
        { key: "1", label: "Cho phép 1 lần" },
        { key: "2", label: "Luôn cho phép" },
        { key: "3", label: "Từ chối" },
      ],
    });
    expect(detect("codex", "Command: npm test\nAllow command? [y/a/n]", 10).approval?.options.map(({ key }) => key))
      .toEqual(["y", "a", "n"]);
    expect(detect("codex", menu + "\n› Ask Codex to do anything\n  82% context left", 2_000).status).toBe("waiting");
  });

  it("covers Antigravity approval, active generation, composer, and quota screens", () => {
    const menu = "╭────────────────────────────────╮\n│ Allow tool execution?           │\n│ Command: npm run typecheck      │\n│ [y] Allow once                  │\n│ [a] Always allow                │\n│ [n] Deny                        │\n╰────────────────────────────────╯";
    expect(detect("agy", menu, 2_000).approval).toEqual({
      summary: "npm run typecheck",
      options: [
        { key: "y", label: "Cho phép 1 lần" },
        { key: "a", label: "Luôn cho phép" },
        { key: "n", label: "Từ chối" },
      ],
    });
    expect(detect("agy", "⠋ Generating (esc to interrupt)\n› Type your message", 2_000).status).toBe("running");
    expect(detect("agy", "› Type your message", 2_000).status).toBe("waiting");
    expect(detect("agy", "RESOURCE_EXHAUSTED: quota exceeded\n› Type your message", 2_000).status).toBe("quota");
  });

  it("distinguishes recent output, a persistent spinner, quota notices, and idle screens", () => {
    expect(detect("claude", "❯", 1_499).status).toBe("running");
    expect(detect("claude", "✻ Pondering… (esc to interrupt)\n❯", 6_000).status).toBe("running");
    expect(detect("claude", "You've hit your limit · resets 3pm\n❯", 6_000).status).toBe("quota");
    expect(detect("codex", "Rate limit reached. Try again later.\n›", 6_000).status).toBe("quota");
    expect(detect("codex", "We should document the rate limit.\n›", 6_000).status).toBe("waiting");
    expect(detect("claude", "Starting shell", 6_000).status).toBe("idle");
    expect(detect("agy", "Allow command?", 6_000).approval).toBeUndefined();
  });
});

it("bounds scrollback in UTF-8 bytes without cutting a character", () => {
  const buffer = new Scrollback();
  for (let i = 0; i < 140; i++) buffer.push("▪".repeat(3_000));
  buffer.push("end");
  expect(Buffer.byteLength(buffer.text())).toBeLessThanOrEqual(512 * 1024);
  expect(buffer.text()).toMatch(/^▪+end$/u);
});
