// A bounded text view for status detection. The raw output is still replayed to
// xterm. Interpret cursor movement and erasure here because many TUIs redraw an
// approval in place instead of printing a new line when the user answers it.
export class TerminalTail {
  private lines: string[] = [];
  private row = 0;
  private col = 0;
  private saved = { row: 0, col: 0 };
  private partial = "";

  constructor(private cols: number, private rows: number) {}

  resize(cols: number, rows: number): void {
    const removed = Math.max(0, this.lines.length - rows);
    this.lines = this.lines.slice(removed).map((line) => line?.slice(0, cols));
    this.col = Math.min(this.col, cols - 1);
    this.row = Math.min(Math.max(0, this.row - removed), rows - 1);
    this.cols = cols;
    this.rows = rows;
  }

  text(): string {
    return this.lines.join("\n").trimEnd();
  }

  write(chunk: string): void {
    const input = this.partial + chunk;
    this.partial = "";
    // CSI, OSC and other terminal strings, ordinary escapes, and printable
    // runs. A trailing incomplete escape is retried with the next data event.
    const tokens = /\x1b(?:\[([0-?]*[ -/]*)([@-~])|\][^\x07\x1b]*(?:\x07|\x1b\\)|[PX^_][^\x1b]*\x1b\\|(?![\[\]PX^_])[ -/]*[0-~])|[^\x00-\x1f\x7f]+|[\x00-\x1f\x7f]/g;
    for (const match of input.matchAll(tokens)) {
      const [token, params, command] = match;
      if (command) {
        this.control(command, params);
      } else if (token === "\x1b") {
        this.partial = input.slice(match.index).slice(0, 4_096);
        break;
      } else if (token === "\x1b7" || token === "\x1b8") {
        this.control(token === "\x1b7" ? "s" : "u", "");
      } else if (token === "\x1bc") {
        this.clear();
      } else if (token === "\n") {
        this.lineFeed();
      } else if (token === "\r") {
        this.col = 0;
      } else if (token === "\b") {
        this.col = Math.max(0, this.col - 1);
      } else if (token === "\t") {
        this.col = Math.min(this.cols - 1, this.col + (8 - this.col % 8));
      } else if (token.charCodeAt(0) >= 32 && token !== "\x7f") {
        this.print(token);
      }
    }
  }

  private print(text: string): void {
    let offset = 0;
    while (offset < text.length) {
      if (this.col >= this.cols) {
        this.col = 0;
        this.lineFeed();
      }
      const part = text.slice(offset, offset + this.cols - this.col);
      const line = this.lines[this.row] ?? "";
      this.lines[this.row] = line.slice(0, this.col).padEnd(this.col) + part + line.slice(this.col + part.length);
      this.col += part.length;
      offset += part.length;
    }
  }

  private lineFeed(): void {
    if (this.row < this.rows - 1) this.row++;
    else this.lines.shift();
  }

  private clear(): void {
    this.lines = [];
    this.row = this.col = 0;
  }

  private control(command: string, params: string): void {
    if (params.startsWith("?")) {
      if ((command === "h" || command === "l") && /(?:^\?|;)(?:47|1047|1049)(?:;|$)/.test(params)) this.clear();
      return;
    }
    const [first = 0, second = 0] = params.split(";").map(Number);
    const n = first || 1;
    const line = this.lines[this.row] ?? "";
    switch (command) {
      case "A": this.row = Math.max(0, this.row - n); break;
      case "B": case "e": this.row = Math.min(this.rows - 1, this.row + n); break;
      case "C": case "a": this.col = Math.min(this.cols - 1, this.col + n); break;
      case "D": this.col = Math.max(0, this.col - n); break;
      case "E": this.row = Math.min(this.rows - 1, this.row + n); this.col = 0; break;
      case "F": this.row = Math.max(0, this.row - n); this.col = 0; break;
      case "G": case "`": this.col = Math.min(this.cols - 1, n - 1); break;
      case "d": this.row = Math.min(this.rows - 1, n - 1); break;
      case "H": case "f":
        this.row = Math.min(this.rows - 1, n - 1);
        this.col = Math.min(this.cols - 1, (second || 1) - 1);
        break;
      case "J":
        if (first === 2 || first === 3) this.lines = [];
        else if (first === 1) {
          this.lines.fill("", 0, this.row);
          this.lines[this.row] = line.slice(this.col + 1).padStart(line.length);
        } else {
          this.lines = this.lines.slice(0, this.row);
          this.lines[this.row] = line.slice(0, this.col);
        }
        break;
      case "K":
        if (first === 2) this.lines[this.row] = "";
        else if (first === 1) this.lines[this.row] = line.slice(this.col + 1).padStart(line.length);
        else this.lines[this.row] = line.slice(0, this.col);
        break;
      case "P": this.lines[this.row] = line.slice(0, this.col) + line.slice(this.col + n); break;
      case "X": this.lines[this.row] = line.slice(0, this.col) + line.slice(this.col + n).padStart(Math.max(0, line.length - this.col)); break;
      case "s": this.saved = { row: this.row, col: this.col }; break;
      case "u":
        this.row = Math.min(this.saved.row, this.rows - 1);
        this.col = Math.min(this.saved.col, this.cols - 1);
        break;
    }
  }
}
