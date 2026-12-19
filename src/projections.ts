import type { Goal, ProgressEntry, Roadmap, Session, Student } from "./domain/types.js";
import { effectiveStatus } from "./domain/sessions.js";
import { formatIst } from "./domain/time.js";

/**
 * The ONLY place domain objects become API output. Every field is listed explicitly, so a new
 * field added to the domain can never reach a caller by accident. Shapes match sample_calls.json.
 */

export const projectStudent = (s: Student) => ({
  student_id: s.id,
  name: s.name,
  grade: s.grade,
  coach_id: s.coachId,
  status: s.status,
});

export const projectSession = (s: Session, now: Date) => ({
  session_id: s.id,
  student_id: s.studentId,
  type: s.type,
  mentor_name: s.mentorName,
  start: formatIst(s.start),
  duration_min: s.durationMin,
  status: effectiveStatus(s, now),
  summary: s.summary,
});

export const projectProgress = (p: ProgressEntry) => ({
  log_id: p.logId,
  student_id: p.studentId,
  date: p.date,
  text: p.text,
});

const projectGoal = (g: Goal) => ({
  goal_id: g.goal_id,
  title: g.title,
  milestones: g.milestones.map((m) => ({
    milestone_id: m.milestone_id,
    title: m.title,
    status: m.status,
    due_date: m.due_date,
  })),
});

export const projectRoadmap = (r: Roadmap) => ({
  student_id: r.studentId,
  updated_at: r.updatedAt,
  goals: r.goals.map(projectGoal),
});
