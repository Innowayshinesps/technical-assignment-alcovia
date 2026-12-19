import express, { type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import type { Store } from "../data/store.js";
import { authenticate, parseRole } from "../policy/access.js";
import { describeTools, findTool } from "../tools/index.js";
import { fail, ok, ToolError, type Envelope } from "./envelope.js";

interface AppOptions {
  quiet?: boolean;
}

const issuesToMessage = (err: z.ZodError): string =>
  err.issues
    .map((i) => {
      const where = i.path.length ? `${i.path.join(".")}: ` : "";
      return `${where}${i.message}`;
    })
    .join("; ");

/**
 * HTTP contract:
 *  - 200 for every tool call that reached a tool, success or refusal (the outcome is in the body);
 *  - 404 for an unknown tool, 400 for a body that is not a JSON object with the expected envelope.
 * The body is always `{ ok, data }` or `{ ok:false, error:{ code, message } }`.
 */
export function createApp(store: Store, options: AppOptions = {}) {
  const app = express();
  app.disable("x-powered-by");
  app.set("etag", false);

  app.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    next();
  });
  // type: "*/*" so a client that forgets the Content-Type header still gets a proper answer.
  app.use(express.json({ limit: "64kb", type: () => true }));

  app.get("/health", (_req, res) => {
    res.json(ok({ status: "up" }));
  });

  app.get("/tools", (_req, res) => {
    res.json(describeTools());
  });

  app.post("/reset", (_req, res) => {
    store.reset();
    res.json(ok({ reset: true }));
  });

  const envelopeSchema = z.object({
    caller_id: z.string({ error: "caller_id is required and must be a string" }),
    role: z.unknown(),
    args: z.record(z.string(), z.unknown()).optional(),
  });

  app.post("/tools/:name", (req: Request, res: Response) => {
    const started = Date.now();
    const name = String(req.params.name);
    let outcome: Envelope;
    let status = 200;
    let role: unknown;
    let callerId: unknown;
    try {
      const tool = findTool(name);
      if (!tool) {
        status = 404;
        throw new ToolError("not_found", `Unknown tool '${name}'. GET /tools lists the available tools.`);
      }
      const body: unknown = req.body;
      if (typeof body !== "object" || body === null || Array.isArray(body)) {
        status = 400;
        throw new ToolError("invalid_request", "The request body must be a JSON object with caller_id, role and args.");
      }
      const env = envelopeSchema.safeParse(body);
      if (!env.success) {
        status = 400;
        throw new ToolError("invalid_request", issuesToMessage(env.error));
      }
      callerId = env.data.caller_id;
      role = env.data.role;
      let parsedRole;
      try {
        parsedRole = parseRole(env.data.role);
      } catch (e) {
        status = 400;
        throw e;
      }
      const caller = authenticate(store, env.data.caller_id, parsedRole);
      const args = tool.schema.safeParse(env.data.args ?? {});
      if (!args.success) throw new ToolError("invalid_request", issuesToMessage(args.error));
      outcome = ok(tool.handler({ store, caller }, args.data));
    } catch (e) {
      if (e instanceof ToolError) {
        outcome = fail(e.code, e.message);
      } else {
        console.error(e);
        status = 500;
        // Never leak internals; a generic code from the allowed set is the best available signal.
        outcome = fail("invalid_request", "The server could not process this request.");
      }
    }
    if (!options.quiet) {
      // Audit trail. Deliberately logs identity and outcome, never arguments or response data.
      console.log(
        JSON.stringify({
          t: "tool_call", tool: name, caller: callerId, role,
          ok: outcome.ok, code: outcome.ok ? undefined : outcome.error.code, status, ms: Date.now() - started,
        }),
      );
    }
    res.status(status).json(outcome);
  });

  // Anything else: JSON, never an HTML error page.
  app.use((_req, res) => {
    res.status(404).json(fail("not_found", "No such endpoint. Use GET /tools, POST /tools/<name>, POST /reset."));
  });

  // Body-parser errors (malformed JSON, oversized body) and anything unexpected.
  app.use((err: Error & { status?: number; type?: string }, _req: Request, res: Response, _next: NextFunction) => {
    if (err.type === "entity.parse.failed") {
      res.status(400).json(fail("invalid_request", "The request body is not valid JSON."));
    } else if (err.type === "entity.too.large") {
      res.status(413).json(fail("invalid_request", "The request body is too large."));
    } else {
      console.error(err);
      res.status(500).json(fail("invalid_request", "The server could not process this request."));
    }
  });

  return app;
}
