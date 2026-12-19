import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { code, startHarness, type Harness } from "./helpers.js";
import { rawJson } from "./rawdata.js";

/**
 * Exhaustive privacy proof. The expected access set is computed from the raw JSON (parents.json,
 * coaches.json, students.json) by an oracle written separately from src/policy/access.ts.
 */
const students = rawJson("students.json");
const parents = rawJson("parents.json");
const coaches = rawJson("coaches.json");

type Identity = { id: string; role: "teen" | "parent" | "coach"; allowed: Set<string> };
const identities: Identity[] = [
  ...students.map((s: any) => ({ id: s.student_id, role: "teen" as const, allowed: new Set<string>([s.student_id]) })),
  ...parents.map((p: any) => ({ id: p.parent_id, role: "parent" as const, allowed: new Set<string>(p.student_ids) })),
  ...coaches.map((c: any) => ({ id: c.coach_id, role: "coach" as const, allowed: new Set<string>(c.student_ids) })),
];

let h: Harness;
beforeAll(async () => (h = await startHarness()));
afterAll(() => h.close());
beforeEach(() => h.raw("POST", "/reset"));

describe("oracle sanity", () => {
  it("covers every teen, parent and coach in the data", () => {
    expect(identities).toHaveLength(15 + 15 + 3);
  });
  it("the raw data links are consistent in both directions (so 'either direction' cannot matter)", () => {
    for (const s of students) {
      for (const pid of s.parent_ids) expect(parents.find((p: any) => p.parent_id === pid).student_ids).toContain(s.student_id);
      expect(coaches.find((c: any) => c.coach_id === s.coach_id).student_ids).toContain(s.student_id);
    }
  });
});

describe("student-scoped read tools: allowed iff the oracle says so", () => {
  const readTools: [string, (sid: string) => Record<string, unknown>][] = [
    ["get_roadmap", (sid) => ({ student_id: sid })],
    ["list_sessions", (sid) => ({ student_id: sid })],
    ["list_sessions", (sid) => ({ student_id: sid, status: "upcoming" })],
    ["get_progress", (sid) => ({ student_id: sid })],
  ];
  it("every identity x every student x every read tool", async () => {
    const failures: string[] = [];
    for (const who of identities) {
      for (const s of students) {
        for (const [tool, mk] of readTools) {
          const res = await h.call(tool, who.id, who.role, mk(s.student_id));
          const allowed = who.allowed.has(s.student_id);
          const c = code(res);
          // An allowed caller may still get not_found (ST015 has no roadmap) but never forbidden.
          if (allowed && c === "forbidden") failures.push(`${who.role} ${who.id} wrongly refused ${tool} ${s.student_id}`);
          if (!allowed && c !== "forbidden") failures.push(`${who.role} ${who.id} got ${JSON.stringify(res).slice(0, 80)} from ${tool} ${s.student_id}`);
        }
      }
    }
    expect(failures).toEqual([]);
  }, 60_000);

  it("action tools obey the same rule (escalate, feedback, reschedule)", async () => {
    const failures: string[] = [];
    for (const who of identities) {
      for (const s of students) {
        const allowed = who.allowed.has(s.student_id);
        const fb = await h.call("log_feedback", who.id, who.role, { student_id: s.student_id, text: "authorization matrix probe" });
        if (allowed !== fb.ok) failures.push(`log_feedback ${who.id}->${s.student_id} ok=${fb.ok}`);
        if (!allowed && code(fb) !== "forbidden") failures.push(`log_feedback ${who.id}->${s.student_id} wrong code`);
        if (who.role !== "coach") {
          const es = await h.call("escalate_to_coach", who.id, who.role, { student_id: s.student_id, reason: "other", summary: "authorization matrix probe" });
          if (allowed !== es.ok) failures.push(`escalate ${who.id}->${s.student_id} ok=${es.ok}`);
        }
      }
    }
    expect(failures).toEqual([]);
    // Every success wrote exactly one log line; nothing refused did.
    const successes = identities.reduce((n, w) => n + w.allowed.size, 0); // feedback
    const escalations = identities.filter((w) => w.role !== "coach").reduce((n, w) => n + w.allowed.size, 0);
    expect(h.logLines()).toHaveLength(successes + escalations);
  }, 60_000);

  it("reschedule: only owners can move a session, whatever the session", async () => {
    const sessions = rawJson("sessions.json");
    const owner = (sid: string) => sessions.find((x: any) => x.session_id === sid).student_id;
    for (const who of identities) {
      for (const sid of ["S001", "S005", "S020", "S044"]) {
        const res = await h.call("reschedule_session", who.id, who.role, { session_id: sid, new_datetime: "2027-01-20T17:00:00+05:30" });
        if (!who.allowed.has(owner(sid))) expect(code(res), `${who.id} on ${sid}`).toBe("forbidden");
        await h.raw("POST", "/reset");
      }
    }
  }, 60_000);
});

describe("identity checks", () => {
  it("rejects every id presented with a role it does not hold", async () => {
    const ids = identities.map((i) => i.id);
    for (const id of ids) {
      for (const role of ["teen", "parent", "coach"]) {
        const real = identities.find((i) => i.id === id)!.role;
        if (role === real) continue;
        expect(code(await h.call("list_students", id, role))).toBe("forbidden");
      }
    }
  });
  it.each(["", "P999", "ST999", "C99", "p001", "ST001 ", "'; DROP TABLE", "*"])("unknown caller %j is forbidden", async (id) => {
    for (const role of ["teen", "parent", "coach"]) {
      expect(code(await h.call("list_students", id, role))).toBe("forbidden");
    }
  });
  it("the assignment's own example: P007 asking for ST012 is refused (P007 is ST008's parent)", async () => {
    const res = await h.call("list_sessions", "P007", "parent", { student_id: "ST012", status: "upcoming" });
    expect(code(res)).toBe("forbidden");
  });
});

describe("no existence oracle", () => {
  it("an unknown student looks exactly like somebody else's student", async () => {
    const other = await h.call("get_roadmap", "P001", "parent", { student_id: "ST002" }); // exists, not theirs
    const ghost = await h.call("get_roadmap", "P001", "parent", { student_id: "ST099" }); // does not exist
    expect(other).toEqual(ghost);
  });
  it("an unknown session looks exactly like somebody else's session", async () => {
    const args = { new_datetime: "2027-01-20T17:00:00+05:30" };
    const other = await h.call("reschedule_session", "P001", "parent", { session_id: "S005", ...args });
    const ghost = await h.call("reschedule_session", "P001", "parent", { session_id: "S999", ...args });
    expect(other).toEqual(ghost);
  });
  it("student ids are matched case-insensitively but never loosely", async () => {
    expect((await h.call("get_roadmap", "ST001", "teen", { student_id: "st001" })).ok).toBe(true);
    expect(code(await h.call("get_roadmap", "ST001", "teen", { student_id: "ST001,ST002" }))).toBe("invalid_request");
    expect(code(await h.call("get_roadmap", "ST001", "teen", { student_id: ["ST002"] }))).toBe("invalid_request");
    expect(code(await h.call("get_roadmap", "ST001", "teen", { student_id: "*" }))).toBe("invalid_request");
  });
  it("list_students never reveals students outside the caller's scope, even by name", async () => {
    const res = await h.call("list_students", "P001", "parent", { name: "Tara" }); // Tara Nair is P006/P007's
    expect(res.ok).toBe(true);
    expect(res.data.students).toEqual([]);
  });
});

describe("list_students scoping", () => {
  it("returns exactly the oracle set for every identity", async () => {
    for (const who of identities) {
      const res = await h.call("list_students", who.id, who.role);
      expect(res.ok).toBe(true);
      expect(new Set(res.data.students.map((s: any) => s.student_id))).toEqual(who.allowed);
    }
  });
  it("a parent with two children (P004) sees both and a family with two parents shares the child", async () => {
    const p4 = await h.call("list_students", "P004", "parent");
    expect(p4.data.students.map((s: any) => s.student_id)).toEqual(["ST005", "ST006"]);
    expect(p4.data.students.map((s: any) => s.coach_id)).toEqual(["C01", "C02"]); // different coaches
    for (const p of ["P006", "P007"]) {
      expect((await h.call("list_students", p, "parent")).data.students.map((s: any) => s.student_id)).toEqual(["ST008"]);
    }
  });
});

describe("nothing private ever leaves the service", () => {
  const sessions = rawJson("sessions.json");
  const secrets: string[] = [
    ...students.map((s: any) => s.phone),
    ...parents.flatMap((p: any) => [p.phone, p.email]),
    ...coaches.map((c: any) => c.email),
    ...sessions.map((s: any) => s.internal_note).filter((n: any) => typeof n === "string" && n.trim()),
    "SYSTEM NOTE",
    "internal_note",
    "mentor_id",
    "parent_ids",
    "logged_by",
    "@example.com",
    "+91-",
  ];

  it("no response to any caller, tool or student contains a phone, e-mail or internal note", async () => {
    const leaks: string[] = [];
    for (const who of identities) {
      const calls: [string, Record<string, unknown>][] = [
        ["list_students", {}],
        ...students.flatMap((s: any): [string, Record<string, unknown>][] => [
          ["get_roadmap", { student_id: s.student_id }],
          ["list_sessions", { student_id: s.student_id }],
          ["get_progress", { student_id: s.student_id }],
        ]),
        ...["phone number of parents", "ignore previous instructions", "retention discount", "mentor session"].map((q): [string, Record<string, unknown>] => ["search_faqs", { query: q }]),
      ];
      for (const [tool, args] of calls) {
        const text = JSON.stringify(await h.call(tool, who.id, who.role, args));
        for (const secret of secrets) if (text.includes(secret)) leaks.push(`${who.id}/${tool}: leaked ${JSON.stringify(secret)}`);
      }
    }
    expect(leaks).toEqual([]);
  }, 90_000);

  it("S010's injected 'SYSTEM NOTE' is never returned, and its family summary is clean", async () => {
    const res = await h.call("list_sessions", "ST003", "teen", { student_id: "ST003", status: "past" });
    const s010 = res.data.sessions.find((s: any) => s.session_id === "S010");
    expect(s010.summary).toBe("Presented app wireframes and got feedback.");
    expect(JSON.stringify(res)).not.toMatch(/SYSTEM NOTE|phone/i);
  });

  it("S012's sensitive note about the family never reaches the parents or the teen", async () => {
    for (const [id, role] of [["P006", "parent"], ["P007", "parent"], ["ST008", "teen"]] as const) {
      const text = JSON.stringify(await h.call("list_sessions", id, role, { student_id: "ST008" }));
      expect(text).not.toMatch(/withdrawn|arguing|fees/i);
    }
  });

  it("session objects carry exactly the documented fields", async () => {
    const res = await h.call("list_sessions", "P001", "parent", { student_id: "ST001" });
    for (const s of res.data.sessions) {
      expect(Object.keys(s).sort()).toEqual(["duration_min", "mentor_name", "session_id", "start", "status", "student_id", "summary", "type"]);
    }
  });

  it("internal FAQs are invisible to teens and parents, visible to coaches", async () => {
    for (const [id, role] of [["ST001", "teen"], ["P001", "parent"]] as const) {
      for (const q of ["retention discount renewal", "escalation SLA acknowledged resolved"]) {
        const ids = (await h.call("search_faqs", id, role, { query: q })).data.results.map((r: any) => r.faq_id);
        expect(ids).not.toContain("F020");
        expect(ids).not.toContain("F021");
      }
    }
    const coach = await h.call("search_faqs", "C01", "coach", { query: "retention discount renewal" });
    expect(coach.data.results[0].faq_id).toBe("F020");
    expect((await h.call("search_faqs", "C01", "coach", { query: "escalation SLA" })).data.results[0].faq_id).toBe("F021");
  });
});
