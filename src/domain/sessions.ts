import type { Session, StoredSessionStatus } from "./types.js";

/** What the API reports. `unconfirmed` = start time has passed but nobody recorded the outcome. */
export type PublicSessionStatus = StoredSessionStatus | "unconfirmed";

/**
 * The stored `status` is a spreadsheet column that is sometimes stale (S006 is "scheduled" but
 * took place on 15 Dec). Time is the source of truth: a session that has started cannot still
 * be "scheduled". If it has a family summary, a session demonstrably took place -> "completed";
 * otherwise we honestly say we do not know.
 */
export function effectiveStatus(s: Session, now: Date): PublicSessionStatus {
  if (s.status === "scheduled" && s.start.getTime() <= now.getTime()) {
    return s.summary ? "completed" : "unconfirmed";
  }
  return s.status;
}

/** Still ahead of us and still on. Cancelled and stale-scheduled sessions are not upcoming. */
export const isUpcoming = (s: Session, now: Date): boolean =>
  s.status === "scheduled" && s.start.getTime() > now.getTime();

export const hasStarted = (s: Session, now: Date): boolean => s.start.getTime() <= now.getTime();

export const sessionEnd = (s: Session): number => s.start.getTime() + s.durationMin * 60_000;
