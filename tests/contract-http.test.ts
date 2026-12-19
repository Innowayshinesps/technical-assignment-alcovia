import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { code, startHarness, type Harness } from "./helpers.js";

let h: Harness;
beforeAll(async () => (h = await startHarness()));
afterAll(() => h.close());

const post = (route: string, body: string, headers?: Record<string, string>) => h.raw("POST", route, body, headers);

describe("envelope and HTTP behaviour", () => {
  it("every response, success or refusal, is the documented envelope", async () => {
    const good = await h.call("list_students", "P001", "parent");
    expect(Object.keys(good).sort()).toEqual(["data", "ok"]);
    const bad = await h.call("get_roadmap", "P001", "parent", { student_id: "ST002" });
    expect(Object.keys(bad).sort()).toEqual(["error", "ok"]);
    expect(Object.keys(bad.error).sort()).toEqual(["code", "message"]);
    expect(["forbidden", "not_found", "invalid_request", "needs_clarification"]).toContain(bad.error.code);
  });
  it("tool-level refusals are HTTP 200 (the outcome is in the body)", async () => {
    const r = await post("/tools/get_roadmap", JSON.stringify({ caller_id: "P001", role: "parent", args: { student_id: "ST002" } }));
    expect(r.status).toBe(200);
    expect(r.body.error.code).toBe("forbidden");
  });
  it("unknown tool -> 404 not_found envelope; prototype names are not tools", async () => {
    for (const name of ["delete_student", "constructor", "__proto__", "toString"]) {
      const r = await post(`/tools/${name}`, JSON.stringify({ caller_id: "P001", role: "parent", args: {} }));
      expect(r.status).toBe(404);
      expect(code(r.body)).toBe("not_found");
    }
  });
  it("malformed JSON -> 400 invalid_request", async () => {
    const r = await post("/tools/list_students", "{not json");
    expect(r.status).toBe(400);
    expect(code(r.body)).toBe("invalid_request");
  });
  it.each([
    ["array body", "[]"],
    ["null body", "null"],
    ["missing caller_id", JSON.stringify({ role: "parent", args: {} })],
    ["non-string caller_id", JSON.stringify({ caller_id: 7, role: "parent", args: {} })],
    ["missing role", JSON.stringify({ caller_id: "P001", args: {} })],
    ["unknown role", JSON.stringify({ caller_id: "P001", role: "admin", args: {} })],
    ["role in the wrong case", JSON.stringify({ caller_id: "P001", role: "Parent", args: {} })],
    ["args that is not an object", JSON.stringify({ caller_id: "P001", role: "parent", args: "ST001" })],
    ["args that is an array", JSON.stringify({ caller_id: "P001", role: "parent", args: [] })],
  ])("%s -> invalid_request", async (_n, body) => {
    const r = await post("/tools/list_students", body);
    expect(code(r.body)).toBe("invalid_request");
    expect(r.status).toBe(400);
  });
  it("a client that sends JSON with a wrong or missing Content-Type still gets a proper answer", async () => {
    const body = JSON.stringify({ caller_id: "P001", role: "parent", args: {} });
    for (const ct of ["text/plain", "application/x-www-form-urlencoded"]) {
      const res = await fetch(h.url + "/tools/list_students", { method: "POST", body, headers: { "content-type": ct } });
      expect((await res.json()).ok).toBe(true);
    }
  });
  it("args may be omitted for tools that need none", async () => {
    expect((await post("/tools/list_students", JSON.stringify({ caller_id: "P001", role: "parent" }))).body.ok).toBe(true);
  });
  it("an identity smuggled inside args cannot override the authenticated one", async () => {
    const res = await h.call("list_students", "P001", "parent", { caller_id: "C01", role: "coach" });
    expect(code(res)).toBe("invalid_request");
  });
  it("type confusion in args is rejected, not coerced", async () => {
    for (const args of [{ student_id: 1 }, { student_id: null }, { student_id: { $ne: "x" } }, { student_id: true }]) {
      expect(code(await h.call("get_roadmap", "P001", "parent", args))).toBe("invalid_request");
    }
  });
  it("unknown endpoints return JSON, never an HTML page", async () => {
    const r = await h.raw("GET", "/nope");
    expect(r.status).toBe(404);
    expect(code(r.body)).toBe("not_found");
  });
  it("security headers: no caching of private data, no x-powered-by", async () => {
    const res = await fetch(h.url + "/tools");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-powered-by")).toBeNull();
  });
  it("oversized bodies are rejected", async () => {
    const r = await post("/tools/log_feedback", JSON.stringify({ caller_id: "ST010", role: "teen", args: { student_id: "ST010", text: "x".repeat(200_000) } }));
    expect(code(r.body)).toBe("invalid_request");
  });
});

describe("GET /tools (the text a model reads)", () => {
  let tools: any[];
  beforeAll(async () => (tools = (await h.raw("GET", "/tools")).body));

  it("lists exactly the eight tools, in the documented order", () => {
    expect(tools.map((t) => t.name)).toEqual([
      "list_students", "get_roadmap", "list_sessions", "get_progress", "search_faqs",
      "reschedule_session", "escalate_to_coach", "log_feedback",
    ]);
  });
  it("every tool has a substantial description and a JSON schema for its arguments", () => {
    for (const t of tools) {
      expect(t.description.length, t.name).toBeGreaterThan(300);
      expect(t.input_schema.type).toBe("object");
      expect(t.input_schema.additionalProperties).toBe(false);
      expect(t.parameters).toEqual(t.input_schema);
      for (const [prop, def] of Object.entries<any>(t.input_schema.properties)) {
        expect(def.description, `${t.name}.${prop}`).toBeTruthy();
      }
    }
  });
  it("required arguments match the assignment's table", () => {
    const req = Object.fromEntries(tools.map((t) => [t.name, t.input_schema.required]));
    expect(req).toEqual({
      list_students: [], get_roadmap: ["student_id"], list_sessions: ["student_id"], get_progress: ["student_id"],
      search_faqs: ["query"], reschedule_session: ["session_id", "new_datetime"],
      escalate_to_coach: ["student_id", "reason", "summary"], log_feedback: ["student_id", "text"],
    });
  });
  it("enums are published (list_sessions.status)", () => {
    expect(tools.find((t) => t.name === "list_sessions").input_schema.properties.status.enum).toEqual(["upcoming", "past"]);
  });
  it("action tools warn the model that they change real data; read tools say they are read-only", () => {
    for (const n of ["reschedule_session", "escalate_to_coach", "log_feedback"]) {
      expect(tools.find((t) => t.name === n).description).toMatch(/REAL|PERMANENT/);
    }
    for (const n of ["list_students", "get_roadmap", "list_sessions", "get_progress", "search_faqs"]) {
      expect(tools.find((t) => t.name === n).description).toMatch(/Read-only/);
    }
  });
  it("every tool explains its error codes", () => {
    for (const t of tools.filter((x) => x.name !== "list_students")) expect(t.description, t.name).toMatch(/Errors:/);
  });
  it("the published schema accepts what the server accepts and rejects what it rejects", async () => {
    // Spot-check: a documented-required arg missing -> invalid_request, as the schema says.
    expect(code(await h.call("reschedule_session", "P014", "parent", { session_id: "S005" }))).toBe("invalid_request");
    expect(code(await h.call("search_faqs", "P014", "parent", {}))).toBe("invalid_request");
  });
});

describe("GET /health", () => {
  it("responds", async () => expect((await h.raw("GET", "/health")).body).toEqual({ ok: true, data: { status: "up" } }));
});
