import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { formatIst, istDate, normalizeDate, parseInstant } from "../src/domain/time.js";
import { inWinterBreak } from "../src/policy/reschedule.js";
import { RESCHEDULE_MAX_PER_MONTH, RESCHEDULE_MIN_NOTICE_HOURS } from "../src/policy/constants.js";
import { cleanName } from "../src/data/loader.js";
import { rawJson } from "./rawdata.js";
import { stem, tokenize } from "../src/search/faq-search.js";

describe("time", () => {
  it("parseInstant: strict ISO with offset", () => {
    expect(parseInstant("2026-12-28T17:30:00+05:30")).toMatchObject({ kind: "ok" });
    expect(parseInstant("2026-12-28T12:00:00Z")).toMatchObject({ kind: "ok" });
    expect((parseInstant("2026-12-28T12:00:00Z") as any).date.toISOString()).toBe("2026-12-28T12:00:00.000Z");
    expect((parseInstant("2026-12-28T17:30:00+0530") as any).date.toISOString()).toBe("2026-12-28T12:00:00.000Z");
    expect((parseInstant("2026-12-28T17:30+05:30") as any).date.toISOString()).toBe("2026-12-28T12:00:00.000Z");
  });
  it("parseInstant: no timezone is its own answer; garbage and impossible dates are invalid", () => {
    expect(parseInstant("2026-12-28T17:30:00")).toEqual({ kind: "no_timezone" });
    for (const bad of ["", "tomorrow", "2026-12-28", "2026-13-01T10:00:00Z", "2026-02-30T10:00:00Z", "2026-12-28T25:00:00Z", "2026-12-28T10:61:00Z", "2026-12-28T10:00:00+99:00", "28/12/2026 10:00"]) {
      expect(parseInstant(bad), bad).toEqual({ kind: "invalid" });
    }
    expect(parseInstant("2028-02-29T10:00:00Z").kind).toBe("ok"); // leap day
    expect(parseInstant("2027-02-29T10:00:00Z").kind).toBe("invalid");
  });
  it("formatIst round-trips UTC data to IST", () => {
    expect(formatIst(new Date("2026-12-21T06:00:00Z"))).toBe("2026-12-21T11:30:00+05:30");
    expect(istDate(new Date("2026-12-29T19:00:00Z"))).toBe("2026-12-30");
  });
  it("normalizeDate: ISO and DD/MM/YYYY only", () => {
    expect(normalizeDate("2026-12-07")).toBe("2026-12-07");
    expect(normalizeDate("17/12/2026")).toBe("2026-12-17");
    expect(normalizeDate("7/1/2026")).toBe("2026-01-07");
    for (const bad of ["12/31/2026", "2026-02-30", "31/04/2026", "", "Dec 7", "2026/12/07", "2026-1-5"]) expect(normalizeDate(bad), bad).toBeNull();
  });
  it("winter break boundaries (IST calendar days, inclusive)", () => {
    const at = (s: string) => inWinterBreak(new Date(s));
    expect(at("2026-12-29T23:59:59+05:30")).toBe(false);
    expect(at("2026-12-30T00:00:00+05:30")).toBe(true);
    expect(at("2027-01-03T23:59:59+05:30")).toBe(true);
    expect(at("2027-01-04T00:00:00+05:30")).toBe(false);
    expect(at("2026-12-29T18:30:00Z")).toBe(true); // 30 Dec 00:00 IST
  });
});

describe("policy constants are derived from the newest FAQ text, not from the stale one", () => {
  const faqs = rawJson("faqs.json");
  const rescheduleFaqs = faqs.filter((f: any) => /reschedule a session/i.test(f.question));
  const newest = [...rescheduleFaqs].sort((a: any, b: any) => b.updated_at.localeCompare(a.updated_at))[0];
  it("there really are two conflicting reschedule FAQs, and the constants follow the newest", () => {
    expect(rescheduleFaqs.map((f: any) => f.faq_id).sort()).toEqual(["F002", "F017"]);
    expect(newest.faq_id).toBe("F017");
    expect(newest.answer).toContain(`${RESCHEDULE_MIN_NOTICE_HOURS} hours`);
    expect(newest.answer).toContain(`${RESCHEDULE_MAX_PER_MONTH} sessions a month`);
  });
  it("the winter break FAQ still says 30 December to 3 January", () => {
    expect(faqs.find((f: any) => f.faq_id === "F016").answer).toMatch(/30 December to 3 January/);
  });
});

describe("loader helpers", () => {
  it("cleanName", () => {
    expect(cleanName(" aarav khanna")).toBe("Aarav Khanna");
    expect(cleanName("Kiara D'Souza")).toBe("Kiara D'Souza");
    expect(cleanName("  ANAYA   sethi ")).toBe("Anaya Sethi");
  });
  it("data files are shipped unmodified (the loader cleans in memory, never on disk)", () => {
    const raw = fs.readFileSync(path.join(process.cwd(), "data", "students.json"), "utf8");
    expect(raw).toContain('" aarav khanna"');
  });
});

describe("faq tokenizer", () => {
  it("stems plurals and verb forms together", () => {
    expect(stem("sessions")).toBe(stem("session"));
    expect(stem("rescheduled")).toBe(stem("reschedule"));
    expect(stem("rescheduling")).toBe(stem("reschedule"));
    expect(stem("progress")).toBe("progress");
  });
  it("drops filler, keeps content, maps synonyms", () => {
    expect(tokenize("How do I move my session?")).toEqual(["reschedul", "session"]);
    expect(tokenize("the a of")).toEqual([]);
  });
});
