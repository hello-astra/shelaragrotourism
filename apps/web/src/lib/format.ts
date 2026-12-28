import { addDays, diffDays, formatDisplayDate, isDateOnly, type BookingStatus, type DateOnly } from '@hms/shared';
import type { PublicCategory, SearchParams } from './types';

export { clsx as cn } from 'clsx';

/* ── Dates (stay dates are YYYY-MM-DD in the hotel's calendar) ── */

export function toLocalDate(date: DateOnly): Date {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d);
}

/** Calendar date of a local Date (what the date picker hands back) as YYYY-MM-DD. */
export function fromLocalDate(date: Date): DateOnly {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function shortDate(date: DateOnly): string {
  return toLocalDate(date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

export function longDate(date: DateOnly): string {
  return formatDisplayDate(date, { weekday: true });
}

export function stayLabel(checkIn: DateOnly, checkOut: DateOnly): string {
  const nights = diffDays(checkIn, checkOut);
  return `${shortDate(checkIn)} – ${shortDate(checkOut)} · ${nights} night${nights === 1 ? '' : 's'}`;
}

export const plural = (n: number, word: string, pluralWord = `${word}s`) => `${n} ${n === 1 ? word : pluralWord}`;

/** Averages are shown to the nearest rupee (₹5,467 rather than ₹5,466.67). */
export const roundRupee = (minor: number) => Math.round(minor / 100) * 100;

export function guestsLabel(adults: number, children: number, rooms?: number): string {
  const parts = [plural(adults, 'adult')];
  if (children) parts.push(plural(children, 'child', 'children'));
  if (rooms) parts.push(plural(rooms, 'room'));
  return parts.join(' · ');
}

/** Reads a search from URL params; returns null when the dates are missing or invalid. */
export function searchFromParams(params: URLSearchParams, today: DateOnly): SearchParams | null {
  const checkIn = params.get('checkIn') ?? '';
  const checkOut = params.get('checkOut') ?? '';
  if (!isDateOnly(checkIn) || !isDateOnly(checkOut) || checkIn < today || diffDays(checkIn, checkOut) < 1) return null;
  const int = (key: string, def: number, min: number, max: number) => {
    const n = Number(params.get(key));
    return Number.isFinite(n) && n >= min ? Math.min(Math.floor(n), max) : def;
  };
  const rooms = int('rooms', 1, 1, 10);
  return { checkIn, checkOut, rooms, adults: Math.max(int('adults', 2, 1, 40), rooms), children: int('children', 0, 0, 20) };
}

export function searchToParams(search: SearchParams): Record<string, string> {
  return {
    checkIn: search.checkIn,
    checkOut: search.checkOut,
    adults: String(search.adults),
    children: String(search.children),
    rooms: String(search.rooms),
  };
}

export function defaultSearch(today: DateOnly): SearchParams {
  return { checkIn: addDays(today, 7), checkOut: addDays(today, 9), adults: 2, children: 0, rooms: 1 };
}

/* ── Availability restrictions → guest language ── */

export function restrictionMessage(code: string): string {
  if (code === 'SOLD_OUT') return 'Sold out for these dates';
  if (code === 'NO_ROOMS') return 'Not open for online booking yet';
  if (code === 'STOP_SELL') return 'Not available for these dates';
  if (code === 'CLOSED_TO_ARRIVAL') return 'Arrivals are not possible on this date';
  if (code === 'CLOSED_TO_DEPARTURE') return 'Departures are not possible on this date';
  if (code === 'OCCUPANCY') return 'Too many guests per room — add a room';
  const min = /^MIN_STAY:(\d+)$/.exec(code);
  if (min) return `Minimum stay of ${min[1]} nights`;
  const max = /^MAX_STAY:(\d+)$/.exec(code);
  if (max) return `Maximum stay of ${max[1]} nights`;
  const left = /^ONLY_(\d+)_LEFT$/.exec(code);
  if (left) return `Only ${left[1]} left for your dates`;
  return 'Not available';
}

export function stayRestrictionMessages(reasons: unknown): string[] {
  return Array.isArray(reasons) ? reasons.map((r) => restrictionMessage(String(r))) : [];
}

/* ── Occupancy pricing (mirrors the server: base occupancy filled by adults first) ── */

export function extraGuestPerNight(category: Pick<PublicCategory, 'baseOccupancy' | 'extraAdultPrice' | 'extraChildPrice'>, adults: number, children: number): number {
  const extraAdults = Math.max(0, adults - category.baseOccupancy);
  const freeSlots = Math.max(0, category.baseOccupancy - adults);
  const extraChildren = Math.max(0, children - freeSlots);
  return extraAdults * category.extraAdultPrice + extraChildren * category.extraChildPrice;
}

/* ── Status labels ── */

export const STATUS_LABEL: Record<BookingStatus, string> = {
  PENDING: 'Awaiting confirmation',
  CONFIRMED: 'Confirmed',
  CHECKED_IN: 'Checked in',
  CHECKED_OUT: 'Completed',
  CANCELLED: 'Cancelled',
  NO_SHOW: 'No-show',
};

/* ── Images ── */

/** Requests a smaller rendition from image CDNs that support width parameters. */
export function sized(url: string | undefined, width: number): string | undefined {
  if (!url) return url;
  if (url.includes('images.unsplash.com')) {
    try {
      const u = new URL(url);
      u.searchParams.set('w', String(width));
      u.searchParams.set('q', width > 1200 ? '80' : '75');
      return u.toString();
    } catch {
      return url;
    }
  }
  return url;
}

export function to12h(time: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!m) return time;
  const h = Number(m[1]);
  return `${((h + 11) % 12) + 1}:${m[2]} ${h < 12 ? 'am' : 'pm'}`;
}
