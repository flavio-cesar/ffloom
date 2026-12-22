/** Splits process output into lines and keeps only the last `max` of them (0 keeps all). */
export class LineRing {
  private lines: string[] = [];
  private rest = "";
  private endedInCR = false;

  constructor(
    private readonly max: number,
    private readonly onLine?: (line: string) => void
  ) {}

  public append(chunk: string): void {
    // Progress lines end in "\r" and must be reported right away. If that "\r" was
    // half of "\r\n", drop the "\n" that starts the next chunk.
    const text = this.endedInCR && chunk.startsWith("\n") ? chunk.slice(1) : chunk;
    if (chunk) this.endedInCR = chunk.endsWith("\r");
    const [first, ...others] = text.split(/\r\n|\n|\r/);
    this.rest += first;
    for (const part of others) {
      this.push(this.rest);
      this.rest = part;
    }
  }

  public close(): void {
    const last = this.rest;
    this.rest = "";
    if (last) this.push(last);
  }

  public toString(): string {
    return (this.rest ? [...this.lines, this.rest] : this.lines).join("\n");
  }

  private push(line: string): void {
    this.lines.push(line);
    if (this.max > 0 && this.lines.length > this.max) this.lines.shift();
    this.onLine?.(line);
  }
}
