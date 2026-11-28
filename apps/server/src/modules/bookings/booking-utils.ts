import {
  diffDays,
  percentOf,
  type BookingSource,
  type CancellationPreviewDTO,
  type DateOnly,
  type SalesChannel,
  type SettingsDTO,
} from '@hms/shared';
import { randomCode } from '@/core/crypto';
import type { Actor } from '@/core/context';
import type { ActorSnapshot, BookingDoc } from './booking.model';

export function generateBookingRef(prefix: string, today: DateOnly): string {
  return `${prefix.toUpperCase()}-${today.slice(2, 4)}${today.slice(5, 7)}${today.slice(8, 10)}-${randomCode(5)}`;
}

export function salesChannelOf(source: BookingSource): SalesChannel {
  if (source === 'WEBSITE') return 'WEBSITE';
  if (source === 'OTA') return 'OTA';
  return 'ADMIN';
}

export function snapshot(actor: Actor): ActorSnapshot {
  return actor.userId ? { userId: actor.userId, name: actor.name } : { name: actor.name };
}

/** Policy fee for cancelling on `today` (rules ordered by days before arrival). */
export function cancellationPolicyFee(
  booking: Pick<BookingDoc, 'checkIn' | 'pricing'>,
  today: DateOnly,
  settings: SettingsDTO,
): { feePercent: number; fee: number; daysBefore: number } {
  const daysBefore = diffDays(today, booking.checkIn);
  const rules = [...settings.cancellation.rules].sort((a, b) => b.daysBefore - a.daysBefore);
  const rule = rules.find((r) => daysBefore >= r.daysBefore);
  const feePercent = rule ? rule.feePercent : (rules[rules.length - 1]?.feePercent ?? 100);
  return { feePercent, fee: percentOf(booking.pricing.grandTotal, feePercent), daysBefore };
}

export function guestCancellationPreview(
  booking: Pick<BookingDoc, 'checkIn' | 'pricing' | 'status' | 'source' | 'finance' | 'cancellation'>,
  today: DateOnly,
  settings: SettingsDTO,
): CancellationPreviewDTO {
  // An unconfirmed booking with nothing paid is cancelled at once and free, so guests release rooms instead of not turning up.
  const tentative = booking.status === 'PENDING' && booking.finance.netPaid <= 0 && booking.finance.pendingVerification <= 0;
  const { feePercent, fee } = tentative ? { feePercent: 0, fee: 0 } : cancellationPolicyFee(booking, today, settings);
  const base = { mode: tentative ? ('AUTO' as const) : settings.cancellation.mode, feePercent, fee, refundable: Math.max(0, booking.finance.netPaid - fee) };
  if (!settings.cancellation.allowGuestCancellation) return { ...base, allowed: false, reason: 'Please contact the hotel to cancel this booking.' };
  if (booking.source === 'OTA') return { ...base, allowed: false, reason: 'This booking was made through an online travel agency. Please cancel it there.' };
  if (!['PENDING', 'CONFIRMED'].includes(booking.status)) return { ...base, allowed: false, reason: 'This booking can no longer be cancelled online.' };
  if (booking.cancellation?.requestStatus === 'REQUESTED') return { ...base, allowed: false, reason: 'A cancellation request is already being reviewed.' };
  if (today > booking.checkIn) return { ...base, allowed: false, reason: 'The check-in date has passed.' };
  return { ...base, allowed: true };
}

/* ───────── Serialisation ───────── */

type LeanBooking = BookingDoc | (Record<string, unknown> & Partial<BookingDoc>);

const INTERNAL_FIELDS = ['guestKey', 'phoneKey', 'idempotencyKey', 'holdId'] as const;
const OPTIONAL_OBJECTS = ['legacy', 'channelRef', 'cancellation', 'otaCommission'] as const;

/** Staff view: everything except purely internal bookkeeping fields. */
export function toStaffBooking(b: LeanBooking): Record<string, unknown> {
  const out: Record<string, unknown> = { ...(b as Record<string, unknown>) };
  for (const f of INTERNAL_FIELDS) delete out[f];
  // Older documents may hold {} for optional sub-objects; clients test these for presence.
  for (const f of OPTIONAL_OBJECTS) {
    const v = out[f];
    if (v && typeof v === 'object' && Object.values(v).every((x) => x === undefined || x === null)) delete out[f];
  }
  const pricing = out.pricing as BookingDoc['pricing'] | undefined;
  // List endpoints project only some pricing fields, so discounts may be absent.
  if (pricing?.discounts) out.pricing = { ...pricing, discounts: pricing.discounts.map(({ type, code, label, amount }) => ({ type, code, label, amount })) };
  return out;
}

/** Guest view: hides internal remarks, commission, audit actors and channel internals. */
export function toGuestBooking(b: LeanBooking): Record<string, unknown> {
  const out = toStaffBooking(b);
  for (const f of ['remarks', 'otaCommission', 'legacy', 'createdBy', 'updatedBy', 'userId']) delete out[f];
  const channelRef = out.channelRef as BookingDoc['channelRef'];
  if (channelRef) out.channelRef = { otaReservationId: channelRef.otaReservationId, otaConfirmationCode: channelRef.otaConfirmationCode };
  const guarantee = out.guarantee as BookingDoc['guarantee'];
  if (guarantee) {
    const { holdForArrivalBy: _staff, ...rest } = guarantee;
    out.guarantee = rest;
  }
  const cancellation = out.cancellation as BookingDoc['cancellation'];
  if (cancellation) {
    out.cancellation = {
      requestedAt: cancellation.requestedAt,
      requestReason: cancellation.requestReason,
      requestStatus: cancellation.requestStatus,
      feePercent: cancellation.feePercent,
      fee: cancellation.fee,
      cancelledAt: cancellation.cancelledAt,
      decisionNote: cancellation.decisionNote,
    };
  }
  return out;
}
