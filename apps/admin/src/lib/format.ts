import {
  CHANNEL_LABELS,
  formatDisplayDate,
  formatMoney,
  PAYMENT_METHOD_LABELS,
  todayInTimeZone,
  type BookingPaymentStatus,
  type BookingSource,
  type BookingStatus,
  type ChannelCode,
  type PaymentStatus,
} from '@hms/shared';
import { useUi } from './store';

export type Tone = 'gray' | 'indigo' | 'emerald' | 'amber' | 'rose' | 'sky' | 'violet';

export const money = (paise: number | null | undefined) => formatMoney(paise ?? 0);
export const fmtDate = (d: string | null | undefined, weekday = false) => (d ? formatDisplayDate(d.slice(0, 10), { weekday }) : '—');

export function fmtDateTime(iso: string | Date | null | undefined): string {
  if (!iso) return '—';
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true });
}

export function fmtRelative(iso: string | Date): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  const diff = (Date.now() - d.getTime()) / 1000;
  if (diff < 60) return 'just now';
  if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} h ago`;
  if (diff < 7 * 86400) return `${Math.floor(diff / 86400)} d ago`;
  return fmtDate(d.toISOString());
}

export const BOOKING_STATUS: Record<BookingStatus, { label: string; tone: Tone }> = {
  PENDING: { label: 'Pending', tone: 'amber' },
  CONFIRMED: { label: 'Confirmed', tone: 'indigo' },
  CHECKED_IN: { label: 'Checked in', tone: 'sky' },
  CHECKED_OUT: { label: 'Checked out', tone: 'gray' },
  CANCELLED: { label: 'Cancelled', tone: 'rose' },
  NO_SHOW: { label: 'No-show', tone: 'rose' },
};

export const BOOKING_PAYMENT_STATUS: Record<BookingPaymentStatus, { label: string; tone: Tone }> = {
  UNPAID: { label: 'Unpaid', tone: 'rose' },
  PARTIALLY_PAID: { label: 'Partially paid', tone: 'amber' },
  PAID: { label: 'Paid', tone: 'emerald' },
  REFUND_DUE: { label: 'Refund due', tone: 'violet' },
};

export const PAYMENT_STATUS: Record<PaymentStatus, { label: string; tone: Tone }> = {
  PENDING_VERIFICATION: { label: 'To verify', tone: 'amber' },
  VERIFIED: { label: 'Verified', tone: 'emerald' },
  REJECTED: { label: 'Rejected', tone: 'rose' },
  VOIDED: { label: 'Voided', tone: 'gray' },
};

export const SOURCE_LABEL: Record<BookingSource, string> = {
  WEBSITE: 'Website',
  ADMIN: 'Front desk',
  OTA: 'OTA',
  LEGACY: 'Excel import',
};

export function sourceLabel(source: BookingSource, channel: ChannelCode): string {
  if (source === 'OTA') return CHANNEL_LABELS[channel] ?? 'OTA';
  return SOURCE_LABEL[source];
}

export const methodLabel = (m: keyof typeof PAYMENT_METHOD_LABELS) => PAYMENT_METHOD_LABELS[m] ?? m;

export function humanize(code: string): string {
  return code
    .toLowerCase()
    .replace(/[_.]/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Today's date in the hotel's time zone. */
export function useToday(): string {
  const tz = useUi((s) => s.timeZone);
  return todayInTimeZone(tz);
}

export function hotelToday(): string {
  return todayInTimeZone(useUi.getState().timeZone);
}

/** Rupees typed in a form → integer paise. Returns NaN for invalid input. */
export function toPaise(value: string | number | null | undefined): number {
  if (value === null || value === undefined || value === '') return NaN;
  const n = typeof value === 'number' ? value : Number(String(value).replace(/[,\s₹]/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
}

/** Paise → rupees string for editing (no grouping). */
export function toRupeesInput(paise: number | null | undefined): string {
  if (paise === null || paise === undefined) return '';
  const r = paise / 100;
  return Number.isInteger(r) ? String(r) : r.toFixed(2);
}

export const pct = (n: number) => `${Math.round(n * 10) / 10}%`;
