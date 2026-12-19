import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startHarness, type Harness } from "./helpers.js";

/**
 * The published sample calls are our compatibility contract: same shapes, same fields,
 * same omissions (no phone numbers, no internal notes).
 */
const samples = JSON.parse(fs.readFileSync(path.join(process.cwd(), "data", "sample_calls.json"), "utf8"));

let h: Harness;
beforeAll(async () => (h = await startHarness()));
afterAll(() => h.close());
beforeEach(() => h.raw("POST", "/reset"));

describe("sample_calls.json parity", () => {
  for (const s of samples) {
    it(`${s.tool} returns exactly the documented response`, async () => {
      const res = await h.call(s.tool, s.request.caller_id, s.request.role, s.request.args);
      if (s.tool === "reschedule_session") {
        // The sample moves S005 to 28 Dec 17:30, which is allowed.
        expect(res).toEqual(s.response);
      } else if (s.tool === "escalate_to_coach") {
        expect(res.ok).toBe(true);
        expect(res.data.task).toMatchObject({ student_id: "ST009", coach_id: "C02", reason: "mentor_change" });
        expect(typeof res.data.task.task_id).toBe("string");
        expect(Object.keys(res.data.task).sort()).toEqual(["coach_id", "reason", "student_id", "task_id"]);
      } else if (s.tool === "log_feedback") {
        expect(res.ok).toBe(true);
        expect(res.data.feedback.student_id).toBe("ST010");
        expect(Object.keys(res.data.feedback).sort()).toEqual(["feedback_id", "student_id"]);
      } else {
        expect(res).toEqual(s.response);
      }
    });
  }
});
