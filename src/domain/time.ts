/**
 * All time handling lives here. The programme runs in IST (UTC+05:30, no DST), and every
 * comparison is done on absolute instants, never on strings.
 */
const IST_OFFSET_MIN = 330;
const IST_MS = IST_OFFSET_MIN * 60_000;

export const HOUR_MS = 3_600_000;

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

function validCalendar(y: number, m: number, d: number): boolean {
  return m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m);
}

const ISO_DATETIME =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:?\d{2})?$/i;

export type InstantParse =
  | { kind: "ok"; date: Date }
  | { kind: "no_timezone" }
  | { kind: "invalid" };

/**
 * Strict ISO-8601 date-time parser. `Date.parse` is far too forgiving ("Dec 5", "2026-02-30"),
 * so the format is validated by hand. A date-time with no UTC offset is reported separately
 * because the right response is to ask, not to guess a timezone.
 */
export function parseInstant(input: string): InstantParse {
  const m = ISO_DATETIME.exec(input.trim());
  if (!m) return { kind: "invalid" };
  const [, ys, mos, ds, hs, mins, ss, frac, tz] = m;
  const y = Number(ys), mo = Number(mos), d = Number(ds);
  const h = Number(hs), mi = Number(mins), s = Number(ss ?? 0);
  if (!validCalendar(y, mo, d) || h > 23 || mi > 59 || s > 59) return { kind: "invalid" };
  if (tz === undefined) return { kind: "no_timezone" };
  let offsetMin = 0;
  if (tz.toUpperCase() !== "Z") {
    const sign = tz.startsWith("-") ? -1 : 1;
    const digits = tz.slice(1).replace(":", "");
    const oh = Number(digits.slice(0, 2)), om = Number(digits.slice(2, 4));
    if (oh > 14 || om > 59) return { kind: "invalid" };
    offsetMin = sign * (oh * 60 + om);
  }
  const ms = frac ? Number(`0.${frac}`) * 1000 : 0;
  const utc = Date.UTC(y, mo - 1, d, h, mi, s) + Math.floor(ms) - offsetMin * 60_000;
  return { kind: "ok", date: new Date(utc) };
}

/** Parse data-file timestamps, which are always offset-qualified. Throws on a corrupt value. */
export function parseStoredInstant(input: string): Date {
  const r = parseInstant(input);
  if (r.kind !== "ok") throw new Error(`Unparseable stored timestamp: ${JSON.stringify(input)}`);
  return r.date;
}

/** `2026-12-22T18:00:00+05:30` */
export function formatIst(date: Date): string {
  const t = new Date(date.getTime() + IST_MS);
  return (
    `${pad(t.getUTCFullYear(), 4)}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}` +
    `T${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}:${pad(t.getUTCSeconds())}+05:30`
  );
}

/** IST calendar date of an instant, `YYYY-MM-DD`. */
export function istDate(date: Date): string {
  return formatIst(date).slice(0, 10);
}

/** IST calendar month of an instant, `YYYY-MM`. */
export function istMonth(date: Date): string {
  return formatIst(date).slice(0, 7);
}

/** IST month (1-12) and day-of-month of an instant. */
export function istMonthDay(date: Date): { month: number; day: number } {
  const t = new Date(date.getTime() + IST_MS);
  return { month: t.getUTCMonth() + 1, day: t.getUTCDate() };
}

/**
 * Accepts `YYYY-MM-DD` (ISO) and `DD/MM/YYYY` (the Indian style that appears in the progress
 * logs). Returns the ISO date, or null if it is not a real calendar date. `DD/MM` is the only
 * reading consistent with the data (`17/12/2026` cannot be MM/DD).
 */
export function normalizeDate(input: string): string | null {
  const s = input.trim();
  let y: number, m: number, d: number;
  let match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (match) {
    y = Number(match[1]); m = Number(match[2]); d = Number(match[3]);
  } else if ((match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s))) {
    d = Number(match[1]); m = Number(match[2]); y = Number(match[3]);
  } else {
    return null;
  }
  if (!validCalendar(y, m, d)) return null;
  return `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
}
