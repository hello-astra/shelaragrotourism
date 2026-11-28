/**
 * No-show protection for website bookings.
 *
 * - UPI bookings (ADVANCE) stay PENDING until an advance is verified; unpaid ones are
 *   released after `advanceDueHours`.
 * - Pay-at-hotel bookings (PAY_AT_HOTEL) need a verified mobile number, are limited per
 *   guest, start PENDING when made well ahead and must be reconfirmed by the guest before
 *   a deadline; unpaid ones not checked in by the release time on arrival day become no-shows.
 * - Guests with past no-shows must use the advance.
 *
 * The releases themselves run in booking.service (they move inventory); this module holds
 * the rules, the guest-facing state and the payment hook.
 */
import { Types, type ClientSession } from 'mongoose';
import {
  formatMoney,
  percentOf,
  zonedDateTime,
  type BookingStatus,
  type DateOnly,
  type GuaranteeStateDTO,
  type GuestPaymentMethod,
  type SettingsDTO,
} from '@hms/shared';
import type { Actor } from '@/core/context';
import { badRequest, unprocessable } from '@/core/errors';
import { logger } from '@/core/logger';
import { writeAudit } from '@/modules/audit/audit.service';
import { dispatchSoon, notifyBookingEvent } from '@/modules/notifications/notifications.service';
import { getSettings } from '@/modules/settings/settings.service';
import { Booking, type BookingDoc, type BookingFinance, type BookingGuarantee } from './booking.model';

type GuaranteeSettings = SettingsDTO['guarantee'];

/** Last 10 digits of a phone number: the key used to recognise a guest across bookings. */
export function phoneKeyOf(phone: string | null | undefined): string | undefined {
  const digits = phone?.replace(/\D/g, '') ?? '';
  return digits.length >= 7 ? digits.slice(-10) : undefined;
}

/** Advance (paise) that secures a booking: max(percent of total, minimum), in whole rupees, capped at the total. */
export function requiredAdvance(total: number, g: GuaranteeSettings): number {
  if (total <= 0) return 0;
  const byPercent = Math.ceil(percentOf(total, g.advancePercent) / 100) * 100;
  return Math.min(total, Math.max(byPercent, g.minAdvance));
}

export function advanceEnabled(settings: SettingsDTO): boolean {
  const g = settings.guarantee;
  return Boolean(settings.payments.upiVpa) && (g.advancePercent > 0 || g.minAdvance > 0);
}

export function checkInInstant(checkIn: DateOnly, settings: SettingsDTO): Date {
  return zonedDateTime(checkIn, settings.hotel.checkInTime, settings.hotel.timezone);
}

export function arrivalReleaseInstant(checkIn: DateOnly, settings: SettingsDTO): Date | null {
  const time = settings.guarantee.arrivalReleaseTime;
  return time ? zonedDateTime(checkIn, time, settings.hotel.timezone) : null;
}

const HOUR_MS = 3_600_000;

/* ───────── Planning a new website booking ───────── */

export interface GuaranteePlan {
  status: BookingStatus;
  guarantee: BookingGuarantee;
}

/**
 * Status and guarantee for a website booking. Returns null when no protection applies
 * (UPI chosen but no advance configured): the booking then follows the plain settings.
 */
export function planGuarantee(args: {
  method: GuestPaymentMethod;
  total: number;
  checkIn: DateOnly;
  phoneVerifiedAt?: Date;
  defaultStatus: 'PENDING' | 'CONFIRMED';
  settings: SettingsDTO;
  now?: Date;
}): GuaranteePlan | null {
  const { settings } = args;
  const g = settings.guarantee;
  const now = args.now ?? new Date();
  const advanceAmount = requiredAdvance(args.total, g);

  if (args.method === 'UPI') {
    if (!advanceEnabled(settings) || advanceAmount <= 0) return null;
    return {
      status: 'PENDING',
      guarantee: { kind: 'ADVANCE', advanceAmount, deadline: new Date(now.getTime() + g.advanceDueHours * HOUR_MS) },
    };
  }

  const guarantee: BookingGuarantee = { kind: 'PAY_AT_HOTEL', advanceAmount, phoneVerifiedAt: args.phoneVerifiedAt };
  if (g.reconfirmHours > 0) {
    const arrival = checkInInstant(args.checkIn, settings).getTime();
    const reconfirmFrom = new Date(arrival - g.reconfirmHours * HOUR_MS);
    if (now < reconfirmFrom) {
      // Booked well ahead: tentative until the guest reconfirms close to arrival.
      return { status: 'PENDING', guarantee: { ...guarantee, reconfirmFrom, deadline: new Date(arrival - g.reconfirmDeadlineHours * HOUR_MS) } };
    }
    // Booked inside the reconfirmation window: the verified checkout itself is the confirmation.
    if (args.defaultStatus === 'CONFIRMED') return { status: 'CONFIRMED', guarantee: { ...guarantee, securedAt: now, securedBy: 'GUEST' } };
  }
  return { status: args.defaultStatus, guarantee };
}

/* ───────── Pay-at-hotel eligibility ───────── */

/** Past no-shows of a guest (by phone or email), including bookings released because they were never reconfirmed. */
export async function guestNoShowCount(guest: { phoneKey?: string; email?: string | null }): Promise<number> {
  const who: Record<string, unknown>[] = [];
  if (guest.phoneKey) who.push({ phoneKey: guest.phoneKey });
  if (guest.email) who.push({ 'guest.email': guest.email.trim().toLowerCase() });
  if (!who.length) return 0;
  return Booking.countDocuments({
    source: { $ne: 'OTA' },
    $and: [{ $or: who }, { $or: [{ status: 'NO_SHOW' }, { 'guarantee.released': 'NOT_RECONFIRMED' }] }],
  });
}

/** Upcoming pay-at-hotel bookings of this phone with nothing paid yet. */
export async function activeUnpaidPayAtHotelCount(phoneKey: string): Promise<number> {
  return Booking.countDocuments({
    phoneKey,
    'guarantee.kind': 'PAY_AT_HOTEL',
    status: { $in: ['PENDING', 'CONFIRMED'] },
    'finance.netPaid': { $lte: 0 },
  });
}

export type PayAtHotelBlock = 'METHOD_DISABLED' | 'TOO_MANY_ROOMS' | 'TOO_MANY_NIGHTS' | 'NO_SHOW_HISTORY' | 'ACTIVE_LIMIT';

export interface PayAtHotelEligibility {
  allowed: boolean;
  reason?: PayAtHotelBlock;
  message?: string;
}

/** Whether a guest may book without paying online. `rooms`/`nights` are checked when given. */
export async function payAtHotelEligibility(args: {
  phoneKey?: string;
  email?: string | null;
  rooms?: number;
  nights?: number;
  settings?: SettingsDTO;
}): Promise<PayAtHotelEligibility> {
  const settings = args.settings ?? (await getSettings());
  const g = settings.guarantee;
  const deny = (reason: PayAtHotelBlock, message: string): PayAtHotelEligibility => ({ allowed: false, reason, message });
  const upiHint = advanceEnabled(settings) ? ' Please choose UPI and pay the advance instead.' : ' Please contact the hotel to book.';
  if (!settings.payments.guestMethods.includes('CASH')) return deny('METHOD_DISABLED', `Pay at hotel is not available.${upiHint}`);
  if (args.rooms != null && args.rooms > g.payAtHotelMaxRooms) {
    return deny('TOO_MANY_ROOMS', `Pay at hotel is available for up to ${g.payAtHotelMaxRooms} room${g.payAtHotelMaxRooms > 1 ? 's' : ''} per booking.${upiHint}`);
  }
  if (args.nights != null && args.nights > g.payAtHotelMaxNights) {
    return deny('TOO_MANY_NIGHTS', `Pay at hotel is available for stays of up to ${g.payAtHotelMaxNights} night${g.payAtHotelMaxNights > 1 ? 's' : ''}.${upiHint}`);
  }
  if (g.noShowLimit > 0 && (await guestNoShowCount({ phoneKey: args.phoneKey, email: args.email })) >= g.noShowLimit) {
    return deny('NO_SHOW_HISTORY', `Because of an earlier booking where the guest did not arrive, this mobile number or email needs an online advance.${upiHint}`);
  }
  if (g.payAtHotelMaxActive > 0 && args.phoneKey && (await activeUnpaidPayAtHotelCount(args.phoneKey)) >= g.payAtHotelMaxActive) {
    return deny(
      'ACTIVE_LIMIT',
      `This mobile number already has ${g.payAtHotelMaxActive === 1 ? 'an unpaid pay-at-hotel booking' : `${g.payAtHotelMaxActive} unpaid pay-at-hotel bookings`}. Pay for it by UPI or cancel it first, or pay this booking's advance online.`,
    );
  }
  return { allowed: true };
}

export async function assertPayAtHotelAllowed(args: Parameters<typeof payAtHotelEligibility>[0]): Promise<void> {
  const result = await payAtHotelEligibility(args);
  if (!result.allowed) throw unprocessable('PAY_AT_HOTEL_NOT_ALLOWED', result.message!, { reason: result.reason });
}

export function assertGuestMethodEnabled(method: GuestPaymentMethod, settings: SettingsDTO): void {
  if (!settings.payments.guestMethods.includes(method)) throw badRequest('PAYMENT_METHOD_DISABLED', `${method === 'CASH' ? 'Pay at hotel' : 'UPI'} is not available`);
}

/* ───────── Guest-facing state ───────── */

type StateInput = Pick<BookingDoc, 'status' | 'guarantee' | 'finance' | 'checkIn'>;

const isUnpaid = (finance: Pick<BookingFinance, 'netPaid' | 'pendingVerification'>) => finance.netPaid <= 0 && finance.pendingVerification <= 0;

/** Whether the arrival-day release applies to this booking right now (ignoring the clock). */
export function arrivalReleaseApplies(b: StateInput): boolean {
  return b.guarantee?.kind === 'PAY_AT_HOTEL' && ['PENDING', 'CONFIRMED'].includes(b.status) && !b.guarantee.holdForArrival && isUnpaid(b.finance);
}

export function guaranteeState(b: StateInput, settings: SettingsDTO, now = new Date()): GuaranteeStateDTO | null {
  const g = b.guarantee;
  if (!g) return null;
  const secured = Boolean(g.securedAt) || b.status !== 'PENDING';
  const paidOrPending = b.finance.netPaid + b.finance.pendingVerification;
  let action: GuaranteeStateDTO['action'] = null;
  if (b.status === 'PENDING' && !g.securedAt) {
    if (g.kind === 'ADVANCE') {
      if (b.finance.netPaid < g.advanceAmount) action = paidOrPending >= g.advanceAmount ? 'AWAIT_VERIFICATION' : 'PAY_ADVANCE';
    } else if (g.deadline) {
      action = g.reconfirmFrom && now < g.reconfirmFrom ? 'WAIT_TO_RECONFIRM' : 'RECONFIRM';
    }
  }
  // Mirrors releaseUnsecuredBookings: anything paid or awaiting verification is never released automatically.
  const releasable = (action === 'PAY_ADVANCE' || action === 'RECONFIRM' || action === 'WAIT_TO_RECONFIRM') && paidOrPending <= 0;
  const arrival = arrivalReleaseApplies(b) ? arrivalReleaseInstant(b.checkIn, settings) : null;
  return {
    kind: g.kind,
    action,
    advanceAmount: g.advanceAmount,
    advanceOutstanding: Math.max(0, g.advanceAmount - paidOrPending),
    deadline: releasable && g.deadline && !g.holdForArrival ? g.deadline.toISOString() : null,
    reconfirmFrom: g.reconfirmFrom ? g.reconfirmFrom.toISOString() : null,
    arrivalReleaseAt: arrival ? arrival.toISOString() : null,
    secured,
  };
}

/* ───────── Policy text (shown at checkout and on the booking page) ───────── */

export function to12h(time: string): string {
  const [h, m] = time.split(':').map(Number);
  const suffix = h >= 12 ? 'PM' : 'AM';
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${suffix}`;
}

function hoursLabel(hours: number): string {
  if (hours % 24 === 0 && hours >= 48) return `${hours / 24} days`;
  return `${hours} hour${hours === 1 ? '' : 's'}`;
}

function advanceLabel(g: GuaranteeSettings): string {
  if (g.advancePercent > 0 && g.minAdvance > 0) return `${g.advancePercent}% of the total (at least ${formatMoney(g.minAdvance)})`;
  if (g.advancePercent > 0) return `${g.advancePercent}% of the total`;
  return formatMoney(g.minAdvance);
}

/** The hotel's no-show rules in plain language, generated from the live settings. */
export function guaranteePolicyLines(settings: SettingsDTO): string[] {
  const g = settings.guarantee;
  const lines: string[] = [];
  const upi = settings.payments.guestMethods.includes('UPI') && Boolean(settings.payments.upiVpa);
  const cash = settings.payments.guestMethods.includes('CASH');
  if (upi && advanceEnabled(settings)) {
    lines.push(
      `Pay by UPI: an advance of ${advanceLabel(g)} confirms your booking. Pay it within ${hoursLabel(g.advanceDueHours)} of booking — unpaid bookings are released automatically. The rest is paid at the hotel.`,
    );
  }
  if (cash) {
    const parts = [`Pay at the hotel: available for up to ${g.payAtHotelMaxRooms} room${g.payAtHotelMaxRooms > 1 ? 's' : ''} and ${g.payAtHotelMaxNights} night${g.payAtHotelMaxNights > 1 ? 's' : ''}`];
    if (g.payAtHotelMaxActive > 0) parts.push(`${g.payAtHotelMaxActive === 1 ? 'one unpaid booking' : `${g.payAtHotelMaxActive} unpaid bookings`} per mobile number at a time`);
    lines.push(`${parts.join(', ')}${g.payAtHotelOtp ? '. We verify your mobile number with a one-time code.' : '.'}`);
    if (g.reconfirmHours > 0) {
      lines.push(
        `Bookings made more than ${hoursLabel(g.reconfirmHours)} ahead must be reconfirmed: we send you a link ${hoursLabel(g.reconfirmHours)} before check-in. Bookings not reconfirmed ${hoursLabel(g.reconfirmDeadlineHours)} before check-in are released.`,
      );
    }
    if (g.arrivalReleaseTime) {
      lines.push(`Unpaid bookings are held until ${to12h(g.arrivalReleaseTime)} on the arrival day. Arriving later? Tell us, or pay the advance online, and we will keep your room.`);
    }
    if (g.noShowLimit > 0 && upi && advanceEnabled(settings)) {
      lines.push(`After ${g.noShowLimit === 1 ? 'a no-show' : `${g.noShowLimit} no-shows`} (including a booking released for not being reconfirmed), future bookings need the online advance.`);
    }
  }
  if (lines.length) lines.push('Change of plans? Cancel from the link in your booking message so the room can go to another guest — cancelling an unconfirmed, unpaid booking is always free.');
  return lines;
}

/* ───────── Payments ───────── */

/**
 * Inside a payment transaction: confirms a PENDING guaranteed booking once verified payments
 * reach its advance. Returns the guest notification ids to dispatch after commit.
 */
export async function secureByPayment(
  session: ClientSession,
  booking: Pick<BookingDoc, '_id' | 'ref' | 'status' | 'guarantee'>,
  finance: BookingFinance,
  actor: Actor,
): Promise<{ confirmed: boolean; notificationIds: string[] }> {
  const g = booking.guarantee;
  if (booking.status !== 'PENDING' || !g || g.securedAt || finance.netPaid < Math.max(1, g.advanceAmount)) return { confirmed: false, notificationIds: [] };
  const now = new Date();
  const updated = await Booking.findOneAndUpdate(
    { _id: booking._id, status: 'PENDING' },
    { $set: { status: 'CONFIRMED', confirmedAt: now, 'guarantee.securedAt': now, 'guarantee.securedBy': 'PAYMENT' }, $inc: { version: 1 } },
    { session, new: true },
  ).lean();
  if (!updated) return { confirmed: false, notificationIds: [] };
  await writeAudit({
    actor,
    action: 'booking.confirmed',
    entityType: 'Booking',
    entityId: String(booking._id),
    entityRef: booking.ref,
    summary: `Booking confirmed automatically: ${formatMoney(finance.netPaid)} received (advance ${formatMoney(g.advanceAmount)})`,
    session,
  });
  const notificationIds = await notifyBookingEvent(session, updated, 'BOOKING_CONFIRMED', { dedupeSuffix: 'secured' });
  return { confirmed: true, notificationIds };
}

/** A submitted UPI advance was rejected: give the guest a fresh window to pay before the booking is released. */
export async function extendAdvanceDeadline(session: ClientSession, bookingId: Types.ObjectId, settings: SettingsDTO): Promise<void> {
  const deadline = new Date(Date.now() + settings.guarantee.advanceDueHours * HOUR_MS);
  await Booking.updateOne(
    { _id: bookingId, status: 'PENDING', 'guarantee.kind': 'ADVANCE', 'guarantee.securedAt': { $exists: false }, 'guarantee.deadline': { $lt: deadline } },
    { $set: { 'guarantee.deadline': deadline } },
    { session },
  );
}

/* ───────── Maintenance ───────── */

/** Asks pay-at-hotel guests to reconfirm once their reconfirmation window opens. */
export async function sendReconfirmationRequests(): Promise<number> {
  const now = new Date();
  const due = await Booking.find({
    status: 'PENDING',
    'guarantee.kind': 'PAY_AT_HOTEL',
    'guarantee.reconfirmFrom': { $lte: now },
    'guarantee.reconfirmRequestedAt': { $exists: false },
    'guarantee.securedAt': { $exists: false },
    'guarantee.deadline': { $gt: now },
  })
    .limit(200)
    .lean();
  let ids: string[] = [];
  for (const b of due) {
    // Claim first so two workers never message the same guest twice.
    const claimed = await Booking.updateOne({ _id: b._id, 'guarantee.reconfirmRequestedAt': { $exists: false } }, { $set: { 'guarantee.reconfirmRequestedAt': now } });
    if (claimed.modifiedCount) ids = ids.concat(await notifyBookingEvent(undefined, b, 'RECONFIRM_REQUEST', { dedupeSuffix: 'reconfirm' }));
  }
  await dispatchSoon(ids);
  return due.length;
}

/** Fills `phoneKey` on bookings created before it existed, a batch at a time. */
export async function backfillPhoneKeys(limit = 500): Promise<number> {
  const docs = await Booking.find({ phoneKey: { $exists: false } }, { 'guest.phone': 1 }).limit(limit).lean();
  if (!docs.length) return 0;
  await Booking.bulkWrite(
    docs.map((d) => ({
      updateOne: { filter: { _id: d._id, phoneKey: { $exists: false } }, update: { $set: { phoneKey: phoneKeyOf(d.guest?.phone) ?? '' } } },
    })),
    { timestamps: false },
  ).catch((err) => logger.warn({ err }, 'phone key backfill failed'));
  return docs.length;
}
