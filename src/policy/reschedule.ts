import type { Caller, Session } from "../domain/types.js";
import type { Store } from "../data/store.js";
import { effectiveStatus, hasStarted, isUpcoming, sessionEnd } from "../domain/sessions.js";
import { HOUR_MS, istMonth, istMonthDay } from "../domain/time.js";
import { ToolError } from "../http/envelope.js";
import { RESCHEDULE_MAX_PER_MONTH, RESCHEDULE_MIN_NOTICE_HOURS, WINTER_BREAK } from "./constants.js";
import { canAccessStudent } from "./access.js";

export const FORBIDDEN_SESSION =
  "You do not have access to that session, or no such session exists. Use list_sessions to find a session_id.";

export function inWinterBreak(d: Date): boolean {
  const { month, day } = istMonthDay(d);
  const { start, end } = WINTER_BREAK;
  return (month === start.month && day >= start.day) || (month === end.month && day <= end.day);
}

/**
 * Every rule for moving a session, evaluated before anything changes. Returns the session if
 * the move is allowed; throws a ToolError describing the first violated rule otherwise.
 *
 * Error-code convention: `forbidden` = this session cannot be moved right now whatever time you
 * ask for (state, notice, quota); `invalid_request` = the requested new time is the problem.
 */
export function assertCanReschedule(store: Store, caller: Caller, sessionId: string, newStart: Date): Session {
  const session = store.sessions.get(sessionId);
  if (!session || !canAccessStudent(store, caller, session.studentId)) {
    throw new ToolError("forbidden", FORBIDDEN_SESSION);
  }
  const student = store.students.get(session.studentId)!;
  const now = store.now;

  if (student.status !== "active") {
    throw new ToolError("forbidden", `${student.name}'s programme is ${student.status}; sessions cannot be rescheduled. Escalate to the coach instead.`);
  }
  if (!isUpcoming(session, now)) {
    const why = hasStarted(session, now) ? `already started (${effectiveStatus(session, now)})` : session.status;
    throw new ToolError("forbidden", `Session ${session.id} is ${why}; only upcoming scheduled sessions can be rescheduled.`);
  }
  const hoursAway = (session.start.getTime() - now.getTime()) / HOUR_MS;
  if (hoursAway < RESCHEDULE_MIN_NOTICE_HOURS) {
    throw new ToolError(
      "forbidden",
      `Rescheduling needs at least ${RESCHEDULE_MIN_NOTICE_HOURS} hours' notice; session ${session.id} starts in ${hoursAway.toFixed(1)} hours. Escalate to the coach if it is urgent.`,
    );
  }
  const thisMonth = istMonth(now);
  const used = store.reschedules.filter((r) => r.studentId === session.studentId && r.month === thisMonth).length;
  if (used >= RESCHEDULE_MAX_PER_MONTH) {
    throw new ToolError(
      "forbidden",
      `${student.name} has already rescheduled ${used} sessions this month (limit ${RESCHEDULE_MAX_PER_MONTH}). Escalate to the coach if it is urgent.`,
    );
  }

  if (newStart.getTime() === session.start.getTime()) {
    throw new ToolError("invalid_request", "The session is already scheduled at that time.");
  }
  if ((newStart.getTime() - now.getTime()) / HOUR_MS < RESCHEDULE_MIN_NOTICE_HOURS) {
    throw new ToolError("invalid_request", `The new time must be at least ${RESCHEDULE_MIN_NOTICE_HOURS} hours from now and in the future.`);
  }
  if (inWinterBreak(newStart)) {
    throw new ToolError("invalid_request", "There are no sessions from 30 December to 3 January (winter break). Choose another date.");
  }
  const newEnd = newStart.getTime() + session.durationMin * 60_000;
  for (const other of store.sessions.values()) {
    if (other.id === session.id || !isUpcoming(other, now)) continue;
    const clash = newStart.getTime() < sessionEnd(other) && other.start.getTime() < newEnd;
    if (!clash) continue;
    if (other.studentId === session.studentId) {
      throw new ToolError("invalid_request", `The new time overlaps ${student.name}'s other session ${other.id}. Choose another time.`);
    }
    if (other.mentorId === session.mentorId) {
      throw new ToolError("invalid_request", `Mentor ${session.mentorName} is not free at that time. Choose another time.`);
    }
  }
  return session;
}
