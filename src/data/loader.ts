import fs from "node:fs";
import path from "node:path";
import type {
  Coach, Dataset, Faq, Parent, ProgressEntry, Roadmap, Session, Student, StoredSessionStatus,
} from "../domain/types.js";
import { normalizeDate, parseStoredInstant } from "../domain/time.js";

/** Everything read here is untyped JSON; each field is coerced explicitly. */
type Raw = Record<string, unknown>;

const readJson = (dir: string, file: string): unknown =>
  JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));

const rows = (v: unknown, file: string): Raw[] => {
  if (!Array.isArray(v)) throw new Error(`${file} must contain a JSON array`);
  return v as Raw[];
};

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const upperId = (v: unknown): string => str(v).trim().toUpperCase();

/** ' aarav khanna' -> 'Aarav Khanna', "kiara d'souza" -> "Kiara D'Souza". */
export function cleanName(raw: string): string {
  return raw
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase()
    .replace(/(^|[\s'’-])(\p{L})/gu, (_m, sep: string, ch: string) => sep + ch.toUpperCase());
}

/** Normalise a question for superseded-FAQ detection. */
export const questionKey = (q: string): string =>
  q.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

export function loadDataset(dataDir: string): Dataset {
  const quality: string[] = [];

  const metaRaw = readJson(dataDir, "meta.json") as Raw;
  const now = parseStoredInstant(str(metaRaw.now));

  const students: Student[] = rows(readJson(dataDir, "students.json"), "students.json").map((r) => {
    const rawName = str(r.name);
    const name = cleanName(rawName);
    if (name !== rawName) quality.push(`Student ${str(r.student_id)}: name ${JSON.stringify(rawName)} cleaned to ${JSON.stringify(name)}.`);
    return {
      id: upperId(r.student_id),
      name,
      grade: Number(r.grade),
      coachId: upperId(r.coach_id),
      parentIds: ((r.parent_ids as unknown[]) ?? []).map(upperId),
      status: str(r.status) || "unknown",
      joinedOn: str(r.joined_on),
    };
  });

  const parents: Parent[] = rows(readJson(dataDir, "parents.json"), "parents.json").map((r) => ({
    id: upperId(r.parent_id),
    studentIds: ((r.student_ids as unknown[]) ?? []).map(upperId),
  }));
  const coaches: Coach[] = rows(readJson(dataDir, "coaches.json"), "coaches.json").map((r) => ({
    id: upperId(r.coach_id),
    studentIds: ((r.student_ids as unknown[]) ?? []).map(upperId),
  }));

  // Sessions: dedupe by id (first occurrence wins). `internal_note` is intentionally not read.
  const sessions: Session[] = [];
  const seen = new Set<string>();
  for (const r of rows(readJson(dataDir, "sessions.json"), "sessions.json")) {
    const id = upperId(r.session_id);
    if (seen.has(id)) {
      quality.push(`Session ${id}: duplicate record ignored.`);
      continue;
    }
    seen.add(id);
    const start = parseStoredInstant(str(r.start));
    if (str(r.start).endsWith("Z")) quality.push(`Session ${id}: start given in UTC, treated as an absolute instant.`);
    const status = str(r.status) as StoredSessionStatus;
    const summary = typeof r.summary_for_family === "string" && r.summary_for_family.trim() ? r.summary_for_family.trim() : null;
    sessions.push({
      id,
      studentId: upperId(r.student_id),
      mentorId: upperId(r.mentor_id),
      mentorName: str(r.mentor_name),
      type: str(r.type),
      start,
      durationMin: Number(r.duration_min),
      status,
      summary,
    });
  }

  const roadmaps: Roadmap[] = rows(readJson(dataDir, "roadmaps.json"), "roadmaps.json").map((r) => ({
    studentId: upperId(r.student_id),
    updatedAt: str(r.updated_at),
    goals: (r.goals as Roadmap["goals"]) ?? [],
  }));

  const progress: ProgressEntry[] = [];
  for (const r of rows(readJson(dataDir, "progress_logs.json"), "progress_logs.json")) {
    const rawDate = str(r.date);
    const date = normalizeDate(rawDate);
    if (!date) {
      quality.push(`Progress ${str(r.log_id)}: unreadable date ${JSON.stringify(rawDate)}, entry excluded.`);
      continue;
    }
    if (date !== rawDate) quality.push(`Progress ${str(r.log_id)}: date ${JSON.stringify(rawDate)} normalised to ${date}.`);
    const rawStudent = str(r.student_id);
    if (rawStudent !== rawStudent.toUpperCase()) quality.push(`Progress ${str(r.log_id)}: student id ${JSON.stringify(rawStudent)} upper-cased.`);
    progress.push({ logId: str(r.log_id), studentId: upperId(r.student_id), date, text: str(r.text) });
  }

  // FAQs: when two entries ask the same question, only the most recently updated one is live.
  const faqs: Faq[] = rows(readJson(dataDir, "faqs.json"), "faqs.json").map((r) => ({
    id: str(r.faq_id),
    question: str(r.question),
    answer: str(r.answer),
    category: str(r.category),
    updatedAt: str(r.updated_at),
    audience: str(r.audience) || "internal",
    supersededBy: null,
  }));
  const newestByQuestion = new Map<string, Faq>();
  for (const f of faqs) {
    const key = questionKey(f.question);
    const cur = newestByQuestion.get(key);
    if (!cur || f.updatedAt > cur.updatedAt) newestByQuestion.set(key, f);
  }
  for (const f of faqs) {
    const winner = newestByQuestion.get(questionKey(f.question))!;
    if (winner.id !== f.id) {
      f.supersededBy = winner.id;
      quality.push(`FAQ ${f.id} is superseded by newer ${winner.id} ("${f.question}"); it is never served.`);
    }
  }

  // Cross-file consistency, reported but never silently "fixed".
  const studentIds = new Set(students.map((s) => s.id));
  for (const s of students) {
    if (!roadmaps.some((r) => r.studentId === s.id)) quality.push(`Student ${s.id} has no roadmap.`);
    if (!progress.some((p) => p.studentId === s.id)) quality.push(`Student ${s.id} has no progress entries.`);
    if (s.status !== "active") quality.push(`Student ${s.id} is ${s.status}.`);
  }
  for (const se of sessions) if (!studentIds.has(se.studentId)) quality.push(`Session ${se.id} references unknown student ${se.studentId}.`);

  return { meta: { now, timezone: str(metaRaw.timezone) }, students, parents, coaches, sessions, roadmaps, progress, faqs, quality };
}
