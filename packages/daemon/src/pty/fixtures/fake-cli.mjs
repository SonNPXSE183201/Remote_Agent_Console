const args = process.argv.slice(2);
let line = "";
let insidePaste = false;
let approval = false;
let interrupts = 0;
let pending = "";

function render(...lines) {
  process.stdout.write("\x1b[H\x1b[0J" + lines.join("\r\n"));
}

function submit() {
  const text = line;
  line = "";
  interrupts = 0;
  if (text === "approval") {
    approval = true;
    render("Bash command", "  $ git status --short", " Do you want to proceed?",
      " ❯ 1. Yes", "   2. Yes, and don't ask again", "   3. No");
  } else if (text === "quota") {
    render("You've hit your usage limit. Try again later.", "❯");
  } else {
    render(`ECHO ${JSON.stringify(text)}`, "❯");
  }
}

process.stdin.setRawMode(true);
process.stdin.setEncoding("utf8");
process.stdin.resume();
process.stdout.write("FAKE STARTING\r\n");
setTimeout(() => render("FAKE READY", `ARGS ${JSON.stringify(args)}`,
  `ENV ${process.env.RAC_FAKE_PROFILE} ${process.env.FORCE_COLOR}`, "❯"), 80);

process.stdin.on("data", (data) => {
  pending += data;
  while (pending.length) {
    if (insidePaste) {
      const end = pending.indexOf("\x1b[201~");
      if (end < 0) return;
      line += pending.slice(0, end);
      pending = pending.slice(end + 6);
      insidePaste = false;
      continue;
    }
    if (pending.startsWith("\x1b[200~")) {
      pending = pending.slice(6);
      process.stdout.write("\r\nPASTING\r\n");
      insidePaste = true;
      continue;
    }
    if (pending.startsWith("\x1b[") && "\x1b[200~".startsWith(pending)) return;
    const character = pending[0];
    pending = pending.slice(1);
    if (character === "\x03") {
      interrupts++;
      process.stdout.write(`\r\nCTRL-C ${interrupts}\r\n`);
      if (interrupts >= 2 && !args.includes("--ignore-stop")) process.exit(0);
    } else if (character === "\x1b") {
      process.stdout.write("\r\nESC\r\n");
    } else if (approval && /^[123]$/.test(character)) {
      approval = false;
      render(`ANSWER ${character}`, "❯");
    } else if (character === "\r") {
      submit();
    } else {
      line += character;
    }
  }
});
