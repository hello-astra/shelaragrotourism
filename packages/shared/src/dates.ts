/**
 * Date-only helpers. Stay dates are calendar dates in the hotel's local calendar,
 * represented as 'YYYY-MM-DD' strings. Arithmetic is done on UTC midnights so it
 * is never affected by the machine's time zone or daylight saving.
 */

export type DateOnly = string;

const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const DAY_MS = 86_400_000;

export function isDateOnly(value: unknown): value is DateOnly {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function parseDateOnly(value: DateOnly): Date {
  if (!isDateOnly(value)) throw new RangeError(`Invalid date '${value}', expected YYYY-MM-DD`);
  return new Date(`${value}T00:00:00Z`);
}

export function formatDateOnly(date: Date): DateOnly {
  return date.toISOString().slice(0, 10);
}

export function addDays(date: DateOnly, days: number): DateOnly {
  return formatDateOnly(new Date(parseDateOnly(date).getTime() + days * DAY_MS));
}

/** Whole days from `from` to `to` (positive when `to` is later). */
export function diffDays(from: DateOnly, to: DateOnly): number {
  return Math.round((parseDateOnly(to).getTime() - parseDateOnly(from).getTime()) / DAY_MS);
}

/** Nights of a stay: every date from check-in (inclusive) to check-out (exclusive). */
export function eachNight(checkIn: DateOnly, checkOut: DateOnly): DateOnly[] {
  const n = diffDays(checkIn, checkOut);
  const out: DateOnly[] = [];
  for (let i = 0; i < n; i++) out.push(addDays(checkIn, i));
  return out;
}

/** Every date in [from, to] inclusive. */
export function eachDate(from: DateOnly, to: DateOnly): DateOnly[] {
  return eachNight(from, addDays(to, 1));
}

/** 0 = Sunday … 6 = Saturday. */
export function dayOfWeek(date: DateOnly): number {
  return parseDateOnly(date).getUTCDay();
}

export function monthKey(date: DateOnly): string {
  return date.slice(0, 7);
}

/** First day of the month containing `date`. */
export function startOfMonth(date: DateOnly): DateOnly {
  return `${date.slice(0, 7)}-01`;
}

/** First day of the following month (exclusive end of the month containing `date`). */
export function startOfNextMonth(date: DateOnly): DateOnly {
  const d = parseDateOnly(startOfMonth(date));
  d.setUTCMonth(d.getUTCMonth() + 1);
  return formatDateOnly(d);
}

export function maxDate(a: DateOnly, b: DateOnly): DateOnly {
  return a > b ? a : b;
}

export function minDate(a: DateOnly, b: DateOnly): DateOnly {
  return a < b ? a : b;
}

/** Today's calendar date in an IANA time zone (e.g. 'Asia/Kolkata'). */
export function todayInTimeZone(timeZone: string, now: Date = new Date()): DateOnly {
  return dateInTimeZone(now, timeZone);
}

/** Calendar date of an instant in an IANA time zone. */
export function dateInTimeZone(instant: Date, timeZone: string): DateOnly {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Milliseconds the zone is ahead of UTC at `instant`. */
function zoneOffsetMs(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(instant));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return asUtc - Math.floor(instant / 1000) * 1000;
}

/** The instant of a wall-clock time ('HH:MM') on a calendar date in an IANA time zone. */
export function zonedDateTime(date: DateOnly, time: string, timeZone: string): Date {
  const [h, m] = time.split(':').map(Number);
  const d = parseDateOnly(date);
  const wall = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h || 0, m || 0);
  const first = wall - zoneOffsetMs(wall, timeZone);
  // Second pass settles times next to a daylight-saving change.
  const second = wall - zoneOffsetMs(first, timeZone);
  return new Date(second);
}

/** Human format: '24 Dec 2026'. */
export function formatDisplayDate(date: DateOnly | null | undefined, opts: { weekday?: boolean } = {}): string {
  if (!date) return '';
  const d = parseDateOnly(date.slice(0, 10));
  return d.toLocaleDateString('en-IN', {
    timeZone: 'UTC',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    ...(opts.weekday ? { weekday: 'short' } : {}),
  });
}

export function monthLabel(month: string): string {
  const d = parseDateOnly(`${month}-01`);
  return d.toLocaleDateString('en-IN', { timeZone: 'UTC', month: 'long', year: 'numeric' });
}
