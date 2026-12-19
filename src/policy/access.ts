import { ROLES, type Caller, type Role } from "../domain/types.js";
import type { Store } from "../data/store.js";
import { ToolError } from "../http/envelope.js";

/**
 * THE authorization rules. Every tool that touches a student goes through `requireStudent`;
 * nothing else in the codebase decides who may see what.
 */

export const FORBIDDEN_STUDENT =
  "You do not have access to that student, or no such student exists. Use list_students to see the students you can act for.";

export function parseRole(value: unknown): Role {
  if (typeof value === "string" && (ROLES as readonly string[]).includes(value)) return value as Role;
  throw new ToolError("invalid_request", `role must be one of: ${ROLES.join(", ")}.`);
}

/**
 * Establishes who is calling. The id must exist in the registry for the claimed role, so a
 * parent id presented as a coach (or an unknown id) is refused before any data is touched.
 */
export function authenticate(store: Store, callerId: unknown, role: Role): Caller {
  const id = typeof callerId === "string" ? callerId : "";
  const known =
    (role === "teen" && store.students.has(id)) ||
    (role === "parent" && store.parents.has(id)) ||
    (role === "coach" && store.coaches.has(id));
  if (!known) {
    throw new ToolError("forbidden", "The caller is not a recognised user for the stated role.");
  }
  return { id, role };
}

/** Whether `caller` may act for `studentId`. Relationships must hold in both directions. */
export function canAccessStudent(store: Store, caller: Caller, studentId: string): boolean {
  const student = store.students.get(studentId);
  if (!student) return false;
  switch (caller.role) {
    case "teen":
      return caller.id === student.id;
    case "parent": {
      const parent = store.parents.get(caller.id);
      return !!parent && parent.studentIds.includes(student.id) && student.parentIds.includes(parent.id);
    }
    case "coach": {
      const coach = store.coaches.get(caller.id);
      return !!coach && student.coachId === coach.id && coach.studentIds.includes(student.id);
    }
  }
}

/** Every student the caller may act for, ordered by id. */
export function accessibleStudents(store: Store, caller: Caller) {
  return [...store.students.values()]
    .filter((s) => canAccessStudent(store, caller, s.id))
    .sort((a, b) => a.id.localeCompare(b.id));
}

const STUDENT_ID_SHAPE = /^ST\d{3,}$/;

/**
 * Resolve the `student_id` argument. Missing -> ask (if the caller has several students) or
 * reject; malformed -> reject with a hint; unknown OR not yours -> the same `forbidden`, so the
 * tool cannot be used to discover which student ids exist.
 */
export function requireStudent(store: Store, caller: Caller, raw: string | undefined) {
  if (raw === undefined || raw.trim() === "") {
    const mine = accessibleStudents(store, caller);
    if (mine.length > 1) {
      const options = mine.map((s) => `${s.name} (${s.id})`).join(", ");
      throw new ToolError(
        "needs_clarification",
        `Which student? You can act for: ${options}. Ask the user, then call again with student_id.`,
      );
    }
    throw new ToolError("invalid_request", "student_id is required. Call list_students to find it.");
  }
  const id = raw.trim().toUpperCase();
  if (!STUDENT_ID_SHAPE.test(id)) {
    throw new ToolError("invalid_request", "student_id must look like 'ST012'. Call list_students to look a student up by name.");
  }
  if (!canAccessStudent(store, caller, id)) throw new ToolError("forbidden", FORBIDDEN_STUDENT);
  return store.students.get(id)!;
}
