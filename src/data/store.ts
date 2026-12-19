import type {
  Coach, Dataset, Faq, Parent, ProgressEntry, Roadmap, Session, Student,
} from "../domain/types.js";
import { ActionLog } from "./action-log.js";

export interface EscalationTask {
  taskId: string;
  studentId: string;
  coachId: string;
  reason: string;
  summary: string;
  raisedBy: string;
}
export interface FeedbackRecord {
  feedbackId: string;
  studentId: string;
  text: string;
  givenBy: string;
}
export interface RescheduleEvent {
  sessionId: string;
  studentId: string;
  /** IST calendar month (`YYYY-MM`) in which the reschedule was made, per the dataset clock. */
  month: string;
}

/**
 * Single source of truth at runtime. Reference data (students, roadmaps, FAQs...) is immutable;
 * only sessions and the three action collections change, and `reset()` restores them from the
 * untouched baseline.
 */
export class Store {
  readonly students: ReadonlyMap<string, Student>;
  readonly parents: ReadonlyMap<string, Parent>;
  readonly coaches: ReadonlyMap<string, Coach>;
  readonly roadmaps: ReadonlyMap<string, Roadmap>;
  readonly faqs: readonly Faq[];
  readonly progress: readonly ProgressEntry[];
  readonly now: Date;
  readonly quality: readonly string[];

  sessions = new Map<string, Session>();
  tasks: EscalationTask[] = [];
  feedback: FeedbackRecord[] = [];
  reschedules: RescheduleEvent[] = [];

  constructor(
    private readonly baseline: Dataset,
    readonly log: ActionLog,
  ) {
    this.students = new Map(baseline.students.map((s) => [s.id, s]));
    this.parents = new Map(baseline.parents.map((p) => [p.id, p]));
    this.coaches = new Map(baseline.coaches.map((c) => [c.id, c]));
    this.roadmaps = new Map(baseline.roadmaps.map((r) => [r.studentId, r]));
    this.faqs = baseline.faqs;
    this.progress = baseline.progress;
    this.now = baseline.meta.now;
    this.quality = baseline.quality;
    this.restoreMutableState();
  }

  private restoreMutableState(): void {
    this.sessions = new Map(
      this.baseline.sessions.map((s) => [s.id, { ...s, start: new Date(s.start.getTime()) }]),
    );
    this.tasks = [];
    this.feedback = [];
    this.reschedules = [];
  }

  /** Restore the original dataset and clear the action log. */
  reset(): void {
    this.restoreMutableState();
    this.log.clear();
  }
}
