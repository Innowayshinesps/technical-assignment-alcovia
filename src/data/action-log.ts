import fs from "node:fs";
import path from "node:path";

/**
 * Append-only JSONL record of every *successful* action. Refused calls never reach this file
 * (they are visible in the request log instead). Writes are synchronous so the line is on disk
 * before the HTTP response is sent, and the file can be read straight after a call returns.
 */
export class ActionLog {
  private seq = 0;

  constructor(private readonly file: string) {
    this.clear();
  }

  get path(): string {
    return this.file;
  }

  append(entry: Record<string, unknown>): void {
    this.seq += 1;
    fs.appendFileSync(this.file, JSON.stringify({ seq: this.seq, ...entry }) + "\n", "utf8");
  }

  clear(): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, "", "utf8");
    this.seq = 0;
  }
}
