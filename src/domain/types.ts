/**
 * Clean domain model. NOTE what is deliberately absent: phone numbers, e-mail addresses
 * and session `internal_note`s are never loaded, so no code path can leak them.
 */
export type Role = "teen" | "parent" | "coach";
export const ROLES: readonly Role[] = ["teen", "parent", "coach"];

export interface Student {
  id: string;
  name: string;
  grade: number;
  coachId: string;
  parentIds: string[];
  status: string;
  joinedOn: string;
}

export interface Parent {
  id: string;
  studentIds: string[];
}

export interface Coach {
  id: string;
  studentIds: string[];
}

export type StoredSessionStatus = "scheduled" | "completed" | "cancelled";

export interface Session {
  id: string;
  studentId: string;
  mentorId: string;
  mentorName: string;
  type: string;
  /** Absolute instant. */
  start: Date;
  durationMin: number;
  status: StoredSessionStatus;
  /** `summary_for_family`, normalised: empty string and null both become null. */
  summary: string | null;
}

export interface Milestone {
  milestone_id: string;
  title: string;
  status: string;
  due_date: string;
}
export interface Goal {
  goal_id: string;
  title: string;
  milestones: Milestone[];
}
export interface Roadmap {
  studentId: string;
  updatedAt: string;
  goals: Goal[];
}

export interface ProgressEntry {
  logId: string;
  studentId: string;
  /** ISO calendar date, YYYY-MM-DD. */
  date: string;
  text: string;
}

export interface Faq {
  id: string;
  question: string;
  answer: string;
  category: string;
  updatedAt: string;
  audience: string;
  /** Id of a newer FAQ that answers the same question, if any. */
  supersededBy: string | null;
}

export interface Meta {
  now: Date;
  timezone: string;
}

export interface Dataset {
  meta: Meta;
  students: Student[];
  parents: Parent[];
  coaches: Coach[];
  sessions: Session[];
  roadmaps: Roadmap[];
  progress: ProgressEntry[];
  faqs: Faq[];
  /** Human-readable list of data problems found and how they were handled. */
  quality: string[];
}

export interface Caller {
  id: string;
  role: Role;
}
