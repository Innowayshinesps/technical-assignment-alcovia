import fs from "node:fs";
import path from "node:path";

/** Reads the untouched JSON files: an oracle that is independent of src/. */
export const rawJson = <T = any[]>(file: string): T =>
  JSON.parse(fs.readFileSync(path.join(process.cwd(), "data", file), "utf8"));
