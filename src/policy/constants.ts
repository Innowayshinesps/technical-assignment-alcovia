/**
 * Programme rules, in one place. Each value is taken from the most recently updated FAQ that
 * states it; tests/policy-constants.test.ts re-derives these numbers from data/faqs.json so a
 * change in the FAQ data that is not reflected here fails loudly.
 */

/** FAQ F017 (updated 2026-09-01) supersedes F002 (2025-08-10): 12 hours' notice, 3 per month. */
export const RESCHEDULE_MIN_NOTICE_HOURS = 12;
export const RESCHEDULE_MAX_PER_MONTH = 3;

/** FAQ F016: no sessions from 30 December to 3 January (inclusive), every year. */
export const WINTER_BREAK = {
  start: { month: 12, day: 30 },
  end: { month: 1, day: 3 },
} as const;
