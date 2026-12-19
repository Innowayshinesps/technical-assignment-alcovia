import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { createApp } from "../src/http/app.js";
import { buildStore, loadConfig } from "../src/bootstrap.js";
import type { Store } from "../src/data/store.js";

export interface Harness {
  store: Store;
  logPath: string;
  url: string;
  call: (tool: string, caller: string, role: string, args?: Record<string, unknown>) => Promise<any>;
  raw: (method: string, route: string, body?: string, headers?: Record<string, string>) => Promise<{ status: number; body: any }>;
  logLines: () => any[];
  close: () => Promise<void>;
}

/** A private app instance + private actions log per test file, on an ephemeral port. */
export async function startHarness(): Promise<Harness> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "alcovia-test-"));
  const logPath = path.join(dir, "actions_log.jsonl");
  const config = { ...loadConfig({ NODE_ENV: "test" }), actionLogPath: logPath };
  const store = buildStore(config);
  const app = createApp(store, { quiet: true });
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const raw: Harness["raw"] = async (method, route, body, headers) => {
    const res = await fetch(url + route, { method, body, headers: { "content-type": "application/json", ...headers } });
    return { status: res.status, body: await res.json() };
  };
  return {
    store,
    logPath,
    url,
    raw,
    call: async (tool, caller, role, args = {}) =>
      (await raw("POST", `/tools/${tool}`, JSON.stringify({ caller_id: caller, role, args }))).body,
    logLines: () =>
      fs.readFileSync(logPath, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)),
    close: () =>
      new Promise((resolve) => {
        server.close(() => {
          fs.rmSync(dir, { recursive: true, force: true });
          resolve();
        });
      }),
  };
}

export const code = (r: any): string | undefined => (r.ok ? undefined : r.error.code);
