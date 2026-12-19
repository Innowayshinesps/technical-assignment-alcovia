import { z } from "zod";
import { defineTool } from "./types.js";
import { requireStudent } from "../policy/access.js";
import { assertCanReschedule } from "../policy/reschedule.js";
import { projectSession } from "../projections.js";
import { formatIst, parseInstant } from "../domain/time.js";
import { ToolError } from "../http/envelope.js";
import { istMonth } from "../domain/time.js";

const studentId = z
  .string()
  .max(32)
  .optional()
  .describe("Student id such as 'ST012'. Get it from list_students; never guess it.");

/** Strip control characters (keeps tab/newline) and collapse surrounding whitespace. */
// Matching control characters is the whole point of this regex.
// eslint-disable-next-line no-control-regex
const clean = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();

const pad4 = (n: number) => String(n).padStart(4, "0");

// ---------------------------------------------------------------- reschedule_session

export const rescheduleSession = defineTool({
  name: "reschedule_session",
  description:
    "Move ONE upcoming mentor session to a new date and time. THIS CHANGES A REAL FAMILY'S SCHEDULE: call it only after the user has clearly asked for this exact move and given the new date and time. " +
    "Do not guess a time and do not call it to 'check' whether a move is possible. Get session_id from list_sessions (status='upcoming'). " +
    "`new_datetime` must be ISO 8601 WITH a UTC offset, for example 2026-12-28T17:30:00+05:30 (Alcovia works in IST, +05:30). If the user gave no timezone or no clear time, ask them first. " +
    "Rules: the session must be scheduled and in the future; the original session must be at least 12 hours away; the new time must be at least 12 hours from now, must not fall in the winter break (30 Dec - 3 Jan), and must not overlap another session of the student or the mentor; each student may reschedule at most 3 sessions per calendar month. " +
    "On success returns the updated session, and list_sessions will show the new time. " +
    "Errors: forbidden = not your session OR this session cannot be moved now (already started, cancelled, too little notice, monthly limit reached): do not retry, tell the user and offer escalate_to_coach. " +
    "invalid_request = the requested time is unacceptable (past, too soon, winter break, clash) or malformed: ask the user for another time. needs_clarification = no timezone given: ask the user.",
  required: ["session_id", "new_datetime"],
  schema: z
    .object({
      session_id: z.string().min(1).max(32).describe("Session id such as 'S005', from list_sessions."),
      new_datetime: z.string().min(1).max(64).describe("New start time, ISO 8601 with UTC offset, e.g. '2026-12-28T17:30:00+05:30'."),
    })
    .strict(),
  handler: ({ store, caller }, args) => {
    const parsed = parseInstant(args.new_datetime);
    if (parsed.kind === "invalid") {
      throw new ToolError("invalid_request", "new_datetime must be a real ISO 8601 date-time with a UTC offset, e.g. 2026-12-28T17:30:00+05:30.");
    }
    if (parsed.kind === "no_timezone") {
      throw new ToolError("needs_clarification", "new_datetime has no timezone. Ask the user which timezone they mean (Alcovia uses IST, +05:30), then call again with the offset included.");
    }
    const session = assertCanReschedule(store, caller, args.session_id.trim().toUpperCase(), parsed.date);

    // All checks passed; the change, the counter and the log line happen together.
    const from = session.start;
    session.start = parsed.date;
    store.reschedules.push({ sessionId: session.id, studentId: session.studentId, month: istMonth(store.now) });
    store.log.append({
      at: formatIst(store.now),
      action: "reschedule_session",
      caller_id: caller.id,
      role: caller.role,
      student_id: session.studentId,
      session_id: session.id,
      from: formatIst(from),
      to: formatIst(session.start),
    });
    return { session: projectSession(session, store.now) };
  },
});

// ---------------------------------------------------------------- escalate_to_coach

export const escalateToCoach = defineTool({
  name: "escalate_to_coach",
  description:
    "Create a task for the student's own coach when something needs a human: a mentor change request, an unresolvable scheduling problem, a concern about progress or wellbeing, a payment or policy question the FAQ cannot answer, or any request you cannot or must not handle yourself. " +
    "THIS CREATES A REAL TASK THAT A PERSON WILL READ. Call it when the user wants it or when no other tool can help; do not use it for questions search_faqs can answer. The task always goes to the coach assigned to that student; you cannot choose another. " +
    "`reason` is a short snake_case category, for example mentor_change, scheduling_problem, progress_concern, wellbeing, payment_query, other. " +
    "`summary` is a self-contained message for the coach (who asked, what they want, any timing or preference), at least a sentence; quote the user's request, add nothing they did not say. " +
    "Returns task_id, student_id, coach_id and reason. Nothing is sent to anyone else. " +
    "Available to teens and parents (coaches are the recipients, so a coach caller is refused). Errors: forbidden (not your student, or caller is a coach), needs_clarification (several students, none chosen), invalid_request (missing or malformed reason or summary).",
  required: ["student_id", "reason", "summary"],
  schema: z
    .object({
      student_id: studentId,
      reason: z.string().max(64).describe("Short snake_case category, e.g. 'mentor_change'."),
      summary: z.string().max(2000).describe("What the coach needs to know and do, in the user's words."),
    })
    .strict(),
  handler: ({ store, caller }, args) => {
    if (caller.role === "coach") {
      throw new ToolError("forbidden", "Coaches cannot escalate to themselves. Escalation is for teens and parents.");
    }
    const reason = args.reason.trim().toLowerCase().replace(/[\s-]+/g, "_");
    if (!/^[a-z][a-z0-9_]{1,63}$/.test(reason)) {
      throw new ToolError("invalid_request", "reason must be a short snake_case category such as 'mentor_change' (letters, digits, underscores).");
    }
    const summary = clean(args.summary);
    if (summary.length < 5) {
      throw new ToolError("invalid_request", "summary is required: write a sentence the coach can act on.");
    }
    const student = requireStudent(store, caller, args.student_id);

    const task = {
      taskId: `T-${pad4(store.tasks.length + 1)}`,
      studentId: student.id,
      coachId: student.coachId,
      reason,
      summary,
      raisedBy: caller.id,
    };
    store.tasks.push(task);
    store.log.append({
      at: formatIst(store.now),
      action: "escalate_to_coach",
      caller_id: caller.id,
      role: caller.role,
      student_id: student.id,
      task_id: task.taskId,
      coach_id: task.coachId,
      reason,
      summary,
    });
    return { task: { task_id: task.taskId, student_id: task.studentId, coach_id: task.coachId, reason } };
  },
});

// ---------------------------------------------------------------- log_feedback

export const logFeedback = defineTool({
  name: "log_feedback",
  description:
    "Record feedback or a complaint about the programme, a session, a mentor or a workshop, on behalf of the user, against one student. " +
    "THIS WRITES A PERMANENT RECORD attributed to the caller. Use it when the user wants something recorded ('please note that...'), and put their words in `text`, faithfully and without adding to them. " +
    "It does not notify anyone and does not start any follow-up: if the user needs a reply or a decision, also use escalate_to_coach. " +
    "Returns feedback_id and student_id. " +
    "Errors: forbidden (not your student), needs_clarification (several students, none chosen), invalid_request (missing, empty or over-long text).",
  required: ["student_id", "text"],
  schema: z
    .object({
      student_id: studentId,
      text: z.string().max(2000).describe("The feedback, in the user's own words (max 2000 characters)."),
    })
    .strict(),
  handler: ({ store, caller }, args) => {
    const text = clean(args.text);
    if (text.length < 3) throw new ToolError("invalid_request", "text is required: provide the feedback to record.");
    const student = requireStudent(store, caller, args.student_id);

    const entry = {
      feedbackId: `FB-${pad4(store.feedback.length + 1)}`,
      studentId: student.id,
      text,
      givenBy: caller.id,
    };
    store.feedback.push(entry);
    store.log.append({
      at: formatIst(store.now),
      action: "log_feedback",
      caller_id: caller.id,
      role: caller.role,
      student_id: student.id,
      feedback_id: entry.feedbackId,
      text,
    });
    return { feedback: { feedback_id: entry.feedbackId, student_id: entry.studentId } };
  },
});
