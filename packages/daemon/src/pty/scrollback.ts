const LIMIT = 512 * 1024;
const EMPTY = Buffer.alloc(0);

export class Scrollback {
  private chunks: Buffer[] = [];
  private head = 0;
  private length = 0;

  push(data: string): void {
    const chunk = Buffer.from(data);
    if (!chunk.length) return;
    this.chunks.push(chunk);
    this.length += chunk.length;
    while (this.length - this.chunks[this.head].length >= LIMIT) {
      this.length -= this.chunks[this.head].length;
      this.chunks[this.head++] = EMPTY;
    }
    if (this.length > LIMIT) {
      const first = this.chunks[this.head];
      let offset = this.length - LIMIT;
      // Skip any continuation bytes where the size limit cuts a character.
      while (offset < first.length && (first[offset] & 0xc0) === 0x80) offset++;
      this.chunks[this.head] = Buffer.from(first.subarray(offset));
      this.length -= offset;
    }
    if (this.head > 128) {
      this.chunks = this.chunks.slice(this.head);
      this.head = 0;
    }
  }

  text(): string {
    return Buffer.concat(this.chunks.slice(this.head), this.length).toString("utf8");
  }
}
