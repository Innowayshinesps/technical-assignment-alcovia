import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Project root = nearest parent holding package.json, so it works from src/ and from dist/src/, whatever the cwd. */
function findProjectRoot(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  while (!fs.existsSync(path.join(dir, "package.json"))) {
    const parent = path.dirname(dir);
    if (parent === dir) throw new Error("Cannot locate the project root (package.json).");
    dir = parent;
  }
  return dir;
}
export const PROJECT_ROOT = findProjectRoot();

export interface Config {
  port: number;
  dataDir: string;
  /** Where successful actions are appended. Defaults to ./actions_log.jsonl in the project root. */
  actionLogPath: string;
  /** Silence request logs (used by tests). */
  quiet: boolean;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const port = Number(env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Invalid PORT: ${env.PORT}`);
  }
  return {
    port,
    dataDir: env.DATA_DIR ? path.resolve(env.DATA_DIR) : path.join(PROJECT_ROOT, "data"),
    actionLogPath: env.ACTIONS_LOG_PATH
      ? path.resolve(env.ACTIONS_LOG_PATH)
      : path.join(PROJECT_ROOT, "actions_log.jsonl"),
    quiet: env.NODE_ENV === "test" || env.QUIET === "1",
  };
}
