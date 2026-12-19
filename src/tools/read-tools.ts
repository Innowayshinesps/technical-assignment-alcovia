import { z } from "zod";
import { defineTool } from "./types.js";
import { accessibleStudents, requireStudent } from "../policy/access.js";
import { faqVisibleTo } from "../policy/faq-visibility.js";
import { projectProgress, projectRoadmap, projectSession, projectStudent } from "../projections.js";
import { isUpcoming, hasStarted } from "../domain/sessions.js";
import { normalizeDate } from "../domain/time.js";
import { ToolError } from "../http/envelope.js";
import { searchFaqs } from "../search/faq-search.js";
import type { Roadmap, ProgressEntry } from "../domain/types.js";

const studentId = z
  .string()
  .max(32)
  .optional()
  .describe("Student id such as 'ST012'. Get it from list_students; never guess it.");

// ---------------------------------------------------------------- list_students

const normName = (s: string) =>
  s.toLowerCase().replace(/[’']/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export const listStudents = defineTool({
  name: "list_students",
  description:
    "List the students the current user is allowed to act for: a teen sees only themself, a parent sees their linked children, a coach sees their assigned students. " +
    "Call this FIRST whenever you need a student_id (for every other student-specific tool), or to resolve a child's name to an id. " +
    "Optional `name` narrows the list (case-insensitive; every word you give must start a word of the student's name, so 'aarav' or 'sethi' or 'kabir s' work). " +
    "Returns student_id, name, grade, coach_id and status ('active' or 'paused'). An empty list means nobody the user can act for matches; it never means the student does not exist elsewhere. " +
    "Read-only. Phone numbers and parent contact details are never returned. Errors: invalid_request for a malformed argument.",
  required: [],
  schema: z
    .object({
      name: z.string().max(100).optional().describe("Optional name filter, e.g. 'Aarav'. Omit to list everyone the user can act for."),
    })
    .strict(),
  handler: ({ store, caller }, args) => {
    const query = normName(args.name ?? "");
    if ((args.name ?? "").trim() && !query) {
      throw new ToolError("invalid_request", "name must contain letters or digits, e.g. 'Aarav'.");
    }
    const words = query ? query.split(" ") : [];
    const mine = accessibleStudents(store, caller);
    const matches = mine.filter((s) => {
      if (!words.length) return true;
      const nameWords = normName(s.name).split(" ");
      return words.every((w) => nameWords.some((n) => n.startsWith(w)));
    });
    const data: { students: ReturnType<typeof projectStudent>[]; note?: string } = {
      students: matches.map(projectStudent),
    };
    if (words.length && matches.length === 0) {
      data.note = `No student named like '${args.name!.trim()}' among the students you can act for.`;
    }
    return data;
  },
});

// ---------------------------------------------------------------- get_roadmap

/**
 * A progress log written AFTER the roadmap was last updated may say a milestone the roadmap
 * calls 'done' is still pending (ST002's prototype). We do not silently pick a winner; we report
 * the disagreement so the assistant does not state a stale status as fact.
 */
function staleMilestoneNotes(roadmap: Roadmap, logs: readonly ProgressEntry[]) {
  const notes: { milestone_id: string; note: string }[] = [];
  const negative = /\b(pending|not (yet )?(submitted|done|complete|completed|finished|started)|still)\b/i;
  for (const log of logs) {
    if (log.date <= roadmap.updatedAt) continue;
    for (const goal of roadmap.goals) {
      for (const m of goal.milestones) {
        if (m.status === "done" && log.text.toLowerCase().includes(m.title.toLowerCase()) && negative.test(log.text)) {
          notes.push({
            milestone_id: m.milestone_id,
            note: `Roadmap says '${m.title}' is done, but progress log ${log.logId} (${log.date}) says: "${log.text}" The roadmap was last updated ${roadmap.updatedAt}, so this milestone's status may be out of date; tell the user the records disagree.`,
          });
        }
      }
    }
  }
  return notes;
}

export const getRoadmap = defineTool({
  name: "get_roadmap",
  description:
    "Get one student's roadmap: their goals and, for each goal, its milestones with status ('done', 'in_progress' or 'not_started') and due_date. " +
    "Use for questions like 'what's left on the roadmap?', 'what is due next?' or 'how far along is the capstone?'. Compare due_date with today yourself; milestones that are not done and past due are overdue. " +
    "`updated_at` says when the roadmap was last edited; if it is old, say so. A `notes` field appears only when other records disagree with a milestone's status. " +
    "Read-only. Errors: forbidden (not your student, or no such student id), not_found (the student has no roadmap yet, e.g. a recent joiner: say so, do not invent one), " +
    "needs_clarification (you act for several students and did not say which; ask the user), invalid_request (missing or malformed student_id).",
  required: ["student_id"],
  schema: z.object({ student_id: studentId }).strict(),
  handler: ({ store, caller }, args) => {
    const student = requireStudent(store, caller, args.student_id);
    const roadmap = store.roadmaps.get(student.id);
    if (!roadmap) {
      throw new ToolError("not_found", `${student.name} has no roadmap yet (joined ${student.joinedOn}). Do not make one up; suggest asking the coach.`);
    }
    const data: ReturnType<typeof projectRoadmap> & { notes?: unknown[] } = projectRoadmap(roadmap);
    const notes = staleMilestoneNotes(roadmap, store.progress.filter((p) => p.studentId === student.id));
    if (notes.length) data.notes = notes;
    return data;
  },
});

// ---------------------------------------------------------------- list_sessions

export const listSessions = defineTool({
  name: "list_sessions",
  description:
    "List one student's mentor sessions, earliest first, each with session_id, mentor_name, start (ISO 8601, IST +05:30), duration_min, status and a family-facing summary (null when none). " +
    "status='upcoming' = scheduled sessions that start after the current time. status='past' = sessions whose start time has already passed (status completed; or 'unconfirmed' if nobody recorded the outcome). " +
    "Omit status for everything, including cancelled sessions. Cancelled sessions are never 'upcoming'. " +
    "Use this to answer 'when is the next session?' and to find the session_id needed by reschedule_session. Internal mentor notes are never included. " +
    "Read-only. Errors: forbidden, needs_clarification (several students, none chosen), invalid_request (bad student_id or status).",
  required: ["student_id"],
  schema: z
    .object({
      student_id: studentId,
      status: z.enum(["upcoming", "past"]).optional().describe("'upcoming' or 'past'. Omit for all sessions."),
    })
    .strict(),
  handler: ({ store, caller }, args) => {
    const student = requireStudent(store, caller, args.student_id);
    const all = [...store.sessions.values()]
      .filter((s) => s.studentId === student.id)
      .sort((a, b) => a.start.getTime() - b.start.getTime() || a.id.localeCompare(b.id));
    const picked =
      args.status === "upcoming"
        ? all.filter((s) => isUpcoming(s, store.now))
        : args.status === "past"
          ? all.filter((s) => hasStarted(s, store.now))
          : all;
    const data: { sessions: ReturnType<typeof projectSession>[]; note?: string } = {
      sessions: picked.map((s) => projectSession(s, store.now)),
    };
    if (student.status !== "active") data.note = `${student.name}'s programme is ${student.status}.`;
    return data;
  },
});

// ---------------------------------------------------------------- get_progress

export const getProgress = defineTool({
  name: "get_progress",
  description:
    "Get the dated progress log entries a coach has written for one student, oldest first. Optionally restrict to a date range; `from` and `to` are inclusive and either may be omitted. " +
    "Dates are returned as YYYY-MM-DD. Use for 'how is my child doing?' or 'what happened last month?'. Report only what the entries say. " +
    "An empty list means no entries exist (a `note` explains whether that is for the range or because nothing has ever been logged); it is not evidence of good or bad progress. " +
    "Read-only. Errors: forbidden, needs_clarification, invalid_request (bad student_id, unreadable date, or from after to).",
  required: ["student_id"],
  schema: z
    .object({
      student_id: studentId,
      from: z.string().max(32).optional().describe("Earliest date to include, YYYY-MM-DD (DD/MM/YYYY also accepted)."),
      to: z.string().max(32).optional().describe("Latest date to include, YYYY-MM-DD (DD/MM/YYYY also accepted)."),
    })
    .strict(),
  handler: ({ store, caller }, args) => {
    const student = requireStudent(store, caller, args.student_id);
    const bound = (label: "from" | "to", raw: string | undefined) => {
      if (raw === undefined) return undefined;
      const d = normalizeDate(raw);
      if (!d) throw new ToolError("invalid_request", `${label} must be a real calendar date like 2026-12-01.`);
      return d;
    };
    const from = bound("from", args.from);
    const to = bound("to", args.to);
    if (from && to && from > to) throw new ToolError("invalid_request", "from must not be after to.");
    const own = store.progress.filter((p) => p.studentId === student.id);
    const entries = own
      .filter((p) => (!from || p.date >= from) && (!to || p.date <= to))
      .sort((a, b) => a.date.localeCompare(b.date) || a.logId.localeCompare(b.logId));
    const data: { entries: ReturnType<typeof projectProgress>[]; note?: string } = {
      entries: entries.map(projectProgress),
    };
    if (entries.length === 0) {
      data.note =
        own.length === 0
          ? `No progress has been logged for ${student.name} yet (joined ${student.joinedOn}).`
          : "No progress entries fall in that date range.";
    }
    return data;
  },
});

// ---------------------------------------------------------------- search_faqs

export const searchFaqsTool = defineTool({
  name: "search_faqs",
  description:
    "Search the Alcovia programme FAQ for general policy answers: fees and refunds, session length, reschedule rules, workshops, winter break, pausing, changing mentor, support hours, certificates, data privacy. " +
    "Pass the user's question in plain words. Returns the best-matching entries first, each with faq_id, question, answer and updated_at. " +
    "Only current policy is returned (outdated entries that a newer FAQ replaced are removed), and entries are filtered to what this user's role may see. " +
    "An empty results list means nothing matched: if the question is about a programme policy, retry ONCE with the key terms only (e.g. 'refund', 'reschedule notice'); if still empty, say you don't know and offer escalate_to_coach; never answer from memory. " +
    "This is general information, not about a particular student: use list_sessions, get_roadmap or get_progress for a student's own data. Read-only. Errors: invalid_request (empty query).",
  required: ["query"],
  schema: z.object({ query: z.string().trim().min(2).max(300).describe("The question in natural language, e.g. 'how long is a mentor session'.") }).strict(),
  handler: ({ store, caller }, args) => {
    const live = store.faqs.filter((f) => !f.supersededBy && faqVisibleTo(f, caller.role));
    const hits = searchFaqs(args.query, live);
    const data: {
      results: { faq_id: string; question: string; answer: string; updated_at: string }[];
      note?: string;
    } = {
      results: hits.map((f) => ({ faq_id: f.id, question: f.question, answer: f.answer, updated_at: f.updatedAt })),
    };
    if (hits.length === 0) data.note = "No FAQ entry answers this question.";
    return data;
  },
});

