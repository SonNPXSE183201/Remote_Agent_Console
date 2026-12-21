// Chunked line reader over a (possibly huge) JSONL file. Lines are handed out as
// Buffers so scanners can reject uninteresting lines from their first bytes
// without decoding them. The Buffer passed to the callback is only valid
// during the call (it may alias the read chunk).
import { open } from "node:fs/promises";

export interface StreamOpts {
  start?: number; // byte offset to start at
  end?: number; // byte offset to stop at (exclusive)
  maxLine?: number; // lines longer than this are skipped (default 64 MB)
  completeOnly?: boolean; // incremental readers retry the incomplete last line
  dropFirstPartial?: boolean; // start is mid-file: drop bytes up to the first newline
}

/** Calls onLine(buf, byteOffsetOfLineStart) per non-empty line. Return false to stop early. */
export async function streamLines(
  file: string,
  onLine: (buf: Buffer, offset: number) => boolean | void,
  opts: StreamOpts = {},
): Promise<number> {
  const CH = 1 << 20;
  const maxLine = opts.maxLine ?? 64 * 1024 * 1024;
  const fh = await open(file, "r");
  try {
    const size = (await fh.stat()).size;
    const start = opts.start ?? 0;
    const end = Math.min(opts.end ?? size, size);
    const chunk = Buffer.allocUnsafe(Math.min(CH, Math.max(0, end - start)));
    let pos = start;
    let lineStart = start;
    let carry: Buffer[] = [];
    let carryLen = 0;
    let skipping = !!opts.dropFirstPartial && start > 0;
    while (pos < end) {
      const { bytesRead: n } = await fh.read(chunk, 0, Math.min(CH, end - pos), pos);
      if (n <= 0) break;
      let i = 0;
      while (i < n) {
        const nl = chunk.subarray(0, n).indexOf(10, i);
        if (nl === -1 || nl >= n) {
          if (!skipping) {
            carry.push(Buffer.from(chunk.subarray(i, n)));
            carryLen += n - i;
            if (carryLen > maxLine) { skipping = true; carry = []; carryLen = 0; }
          }
          break;
        }
        if (skipping) {
          skipping = false;
        } else {
          let buf: Buffer;
          if (carryLen) { carry.push(chunk.subarray(i, nl)); buf = Buffer.concat(carry); carry = []; carryLen = 0; }
          else buf = chunk.subarray(i, nl);
          if (buf.length && buf[buf.length - 1] === 13) buf = buf.subarray(0, buf.length - 1);
          if (buf.length && onLine(buf, lineStart) === false) return pos + nl + 1;
        }
        lineStart = pos + nl + 1;
        i = nl + 1;
      }
      pos += n;
    }
    // Trailing line without newline (only when we read up to EOF).
    if (!opts.completeOnly && !skipping && carryLen && end >= size) {
      const buf = Buffer.concat(carry);
      if (buf.length) onLine(buf, lineStart);
    }
    // Retry an unterminated line on the next read, even across split UTF-8 writes.
    return lineStart;
  } finally {
    await fh.close();
  }
}

export function prefix(buf: Buffer, n = 160): string {
  return buf.toString("latin1", 0, Math.min(n, buf.length));
}

export function parseLine(buf: Buffer): any | undefined {
  try { return JSON.parse(buf.toString("utf8")); } catch { return undefined; }
}
