import { Types, type ClientSession, type QueryFilter } from 'mongoose';
import {
  collectionBucketOf,
  dateInTimeZone,
  formatMoney,
  type DateOnly,
  type PaymentMethod,
  type PaymentStage,
  type PaymentStatus,
  type PaymentType,
  type SettingsDTO,
} from '@hms/shared';
import type { Actor } from '@/core/context';
import { badRequest, conflict, isDuplicateKeyError, notFound, unprocessable } from '@/core/errors';
import { runInTransaction } from '@/db/mongo';
import { writeAudit } from '@/modules/audit/audit.service';
import { financeFromLedger } from '@/modules/bookings/booking-finance';
import { Booking, type BookingDoc } from '@/modules/bookings/booking.model';
import { confirmIfPrepaid } from '@/modules/bookings/prepayment';
import { dispatchSoon, notifyBookingEvent } from '@/modules/notifications/notifications.service';
import { getSettings } from '@/modules/settings/settings.service';
import { publish } from '@/realtime/events';
import { Payment, type PaymentDoc } from './payment.model';

export interface RecordPaymentInput {
  type?: PaymentType;
  method: PaymentMethod;
  amount: number;
  reference?: string | null;
  paidAt?: string | null;
  stage?: PaymentStage | null;
  note?: string | null;
}

export function normaliseReference(ref: string | null | undefined): string | undefined {
  const cleaned = ref?.replace(/\s+/g, '').toUpperCase();
  return cleaned ? cleaned : undefined;
}

function resolvePaidAt(value: string | null | undefined, timeZone: string): Date {
  if (!value) return new Date();
  const now = new Date();
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    // A bare date means "received that day": use midday in the hotel's zone, or now if that is still ahead today.
    const today = dateInTimeZone(now, timeZone);
    if (value > today) throw badRequest('INVALID_DATE', 'Payment date cannot be in the future');
    const midday = new Date(`${value}T06:30:00Z`);
    return value === today && midday > now ? now : midday;
  }
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) throw badRequest('INVALID_DATE', 'Invalid payment date');
  if (d.getTime() > now.getTime() + 5 * 60_000) throw badRequest('INVALID_DATE', 'Payment date cannot be in the future');
  return d;
}

export function resolveStage(settings: SettingsDTO, paidOn: DateOnly, checkIn: DateOnly, explicit?: PaymentStage | null): PaymentStage {
  if (explicit) return explicit;
  return paidOn < checkIn ? 'ADVANCE' : 'FINAL';
}

/** Inserts a payment row inside the caller's transaction. */
export async function insertPayment(
  session: ClientSession,
  booking: Pick<BookingDoc, '_id' | 'ref' | 'guest' | 'checkIn'>,
  input: RecordPaymentInput,
  actor: Actor,
  opts: { status: PaymentStatus; submittedByGuest?: boolean; idempotencyKey?: string; settings: SettingsDTO },
): Promise<PaymentDoc> {
  const { settings } = opts;
  // Guests can only send UPI, to the hotel's UPI ID (also for pay-at-hotel advances at checkout).
  const allowed = opts.submittedByGuest ? (settings.payments.upiVpa ? ['UPI'] : []) : settings.payments.enabledMethods;
  if (!(allowed as string[]).includes(input.method)) throw badRequest('PAYMENT_METHOD_DISABLED', `${input.method} payments are not enabled`);
  if (!Number.isInteger(input.amount) || input.amount <= 0) throw badRequest('INVALID_AMOUNT', 'Amount must be a positive whole number of paise');
  const reference = normaliseReference(input.reference);
  if (reference && !/^[A-Z0-9\-_/]{4,40}$/.test(reference)) throw badRequest('INVALID_REFERENCE', 'Reference must be 4–40 letters or digits');
  const paidAt = resolvePaidAt(input.paidAt, settings.hotel.timezone);
  const paidOn = dateInTimeZone(paidAt, settings.hotel.timezone);
  const stage =
    settings.finance.advanceRule === 'MANUAL' ? (input.stage ?? resolveStage(settings, paidOn, booking.checkIn)) : resolveStage(settings, paidOn, booking.checkIn, input.stage);
  const [payment] = await Payment.create(
    [
      {
        bookingId: booking._id,
        bookingRef: booking.ref,
        guestName: booking.guest.name,
        type: input.type ?? 'PAYMENT',
        method: input.method,
        collection: collectionBucketOf(input.method),
        stage,
        amount: input.amount,
        reference,
        referenceKey: reference ? `${input.method}:${reference}` : undefined,
        paidAt,
        paidOn,
        status: opts.status,
        note: input.note ?? undefined,
        recordedBy: opts.submittedByGuest ? undefined : { userId: actor.userId, name: actor.name },
        submittedByGuest: !!opts.submittedByGuest,
        ...(opts.status === 'VERIFIED' && !opts.submittedByGuest ? { verifiedBy: { userId: actor.userId, name: actor.name }, verifiedAt: new Date() } : {}),
        idempotencyKey: opts.idempotencyKey,
      },
    ],
    { session },
  );
  return payment.toObject();
}

async function saveFinance(session: ClientSession, booking: BookingDoc): Promise<BookingDoc['finance']> {
  const finance = await financeFromLedger(session, booking);
  // Direct update (not save) so payment activity never bumps the booking's edit version.
  await Booking.updateOne({ _id: booking._id }, { $set: { finance } }, { session });
  return finance;
}

function mapPaymentErrors(err: unknown): never {
  if (isDuplicateKeyError(err, 'referenceKey')) {
    throw conflict('DUPLICATE_PAYMENT_REFERENCE', 'A payment with this reference has already been recorded');
  }
  throw err;
}

export async function recordPayment(
  bookingId: string,
  input: RecordPaymentInput,
  actor: Actor,
  idempotencyKey?: string,
): Promise<{ payment: PaymentDoc; finance: BookingDoc['finance'] }> {
  const settings = await getSettings();
  if (idempotencyKey) {
    const existing = await Payment.findOne({ idempotencyKey }).lean();
    if (existing) {
      const booking = await Booking.findById(existing.bookingId, { finance: 1 }).lean();
      return { payment: existing, finance: booking!.finance };
    }
  }
  let notificationIds: string[] = [];
  const result = await runInTransaction(
    async (session) => {
      const booking = await Booking.findById(bookingId).session(session).lean();
      if (!booking) throw notFound('Booking');
      const type = input.type ?? 'PAYMENT';
      if (type === 'REFUND' && input.amount > booking.finance.netPaid) {
        throw unprocessable('REFUND_EXCEEDS_PAID', `Refund cannot exceed the net amount received (${formatMoney(booking.finance.netPaid)})`);
      }
      const payment = await insertPayment(session, booking, input, actor, { status: 'VERIFIED', idempotencyKey, settings });
      const finance = await saveFinance(session, booking);
      await writeAudit({
        actor,
        action: type === 'REFUND' ? 'payment.refund_recorded' : 'payment.recorded',
        entityType: 'Booking',
        entityId: String(booking._id),
        entityRef: booking.ref,
        summary: `${type === 'REFUND' ? 'Refund' : 'Payment'} of ${formatMoney(payment.amount)} by ${payment.method}${payment.reference ? ` (ref ${payment.reference})` : ''}`,
        meta: { paymentId: String(payment._id), stage: payment.stage, paidOn: payment.paidOn },
        session,
      });
      let confirmed = false;
      if (type === 'PAYMENT') {
        notificationIds = await notifyBookingEvent(session, { ...booking, finance }, 'PAYMENT_RECEIVED', {
          dedupeSuffix: String(payment._id),
          extra: { amount: formatMoney(payment.amount), method: payment.method },
        });
        const advance = await confirmIfPrepaid(session, booking, finance, actor);
        confirmed = advance.confirmed;
        notificationIds = notificationIds.concat(advance.notificationIds);
      }
      return { payment, finance, ref: booking.ref, confirmed };
    },
    { label: 'record-payment' },
  ).catch(mapPaymentErrors);
  await dispatchSoon(notificationIds);
  publish({ type: 'payment.changed', bookingId, paymentId: String(result.payment._id), ref: result.ref, action: 'recorded' });
  if (result.confirmed) publish({ type: 'booking.status', bookingId, ref: result.ref, status: 'CONFIRMED' });
  return { payment: result.payment, finance: result.finance };
}

/** Guest submits a UPI transaction reference (UTR) for staff to verify. */
export async function submitGuestUpiPayment(bookingId: string, input: { amount: number; reference: string }, actor: Actor): Promise<PaymentDoc> {
  const settings = await getSettings();
  if (!settings.payments.allowGuestUpiReference) throw badRequest('NOT_ALLOWED', 'UPI reference submission is disabled');
  let notificationIds: string[] = [];
  const payment = await runInTransaction(
    async (session) => {
      const booking = await Booking.findById(bookingId).session(session).lean();
      if (!booking) throw notFound('Booking');
      if (['CANCELLED', 'NO_SHOW'].includes(booking.status)) throw unprocessable('BOOKING_CLOSED', 'This booking is no longer active');
      // Guests pay the whole outstanding balance, never an amount of their choosing.
      const outstanding = booking.finance.balanceDue - booking.finance.pendingVerification;
      if (outstanding <= 0) throw unprocessable('NOTHING_DUE', 'There is nothing left to pay on this booking');
      if (input.amount !== outstanding) {
        throw unprocessable('AMOUNT_MISMATCH', `Please pay the full balance of ${formatMoney(outstanding)}`, { required: outstanding });
      }
      const p = await insertPayment(session, booking, { method: 'UPI', amount: input.amount, reference: input.reference }, actor, {
        status: 'PENDING_VERIFICATION',
        submittedByGuest: true,
        settings,
      });
      const finance = await saveFinance(session, booking);
      await writeAudit({
        actor,
        action: 'payment.submitted',
        entityType: 'Booking',
        entityId: String(booking._id),
        entityRef: booking.ref,
        summary: `Guest submitted UPI payment of ${formatMoney(p.amount)} (UTR ${p.reference})`,
        meta: { paymentId: String(p._id) },
        session,
      });
      notificationIds = await notifyBookingEvent(session, { ...booking, finance }, 'PAYMENT_SUBMITTED', {
        dedupeSuffix: String(p._id),
        extra: { amount: formatMoney(p.amount), reference: p.reference ?? '' },
      });
      return p;
    },
    { label: 'guest-upi' },
  ).catch(mapPaymentErrors);
  await dispatchSoon(notificationIds);
  publish({ type: 'payment.changed', bookingId, paymentId: String(payment._id), ref: payment.bookingRef, action: 'submitted' });
  return payment;
}

type StatusAction = 'verify' | 'reject' | 'void';

const PAST_TENSE: Record<StatusAction, string> = { verify: 'verified', reject: 'rejected', void: 'voided' };

const TRANSITIONS: Record<StatusAction, { from: PaymentStatus[]; to: PaymentStatus }> = {
  verify: { from: ['PENDING_VERIFICATION'], to: 'VERIFIED' },
  reject: { from: ['PENDING_VERIFICATION'], to: 'REJECTED' },
  void: { from: ['VERIFIED'], to: 'VOIDED' },
};

export async function changePaymentStatus(paymentId: string, action: StatusAction, actor: Actor, reason?: string): Promise<PaymentDoc> {
  if ((action === 'void' || action === 'reject') && !reason?.trim()) throw badRequest('REASON_REQUIRED', 'A reason is required');
  const { from, to } = TRANSITIONS[action];
  let notificationIds: string[] = [];
  let confirmed = false;
  const updated = await runInTransaction(
    async (session) => {
      confirmed = false;
      const by = { userId: actor.userId, name: actor.name };
      const set: Record<string, unknown> = { status: to };
      if (action === 'verify') Object.assign(set, { verifiedBy: by, verifiedAt: new Date() });
      if (action === 'void') Object.assign(set, { voidedBy: by, voidedAt: new Date(), voidReason: reason });
      if (action === 'reject') Object.assign(set, { voidedBy: by, voidedAt: new Date(), voidReason: reason });
      const payment = await Payment.findOneAndUpdate(
        { _id: new Types.ObjectId(paymentId), status: { $in: from } },
        { $set: set, ...(to === 'VERIFIED' ? {} : { $unset: { referenceKey: 1 } }) },
        { returnDocument: 'after', session },
      ).lean();
      if (!payment) {
        const exists = await Payment.exists({ _id: paymentId }).session(session);
        if (!exists) throw notFound('Payment');
        throw conflict('INVALID_PAYMENT_STATE', `Only ${from.join(' or ').toLowerCase().replace('_', ' ')} payments can be ${PAST_TENSE[action]}`);
      }
      const booking = await Booking.findById(payment.bookingId).session(session).lean();
      if (!booking) throw notFound('Booking');
      const finance = await saveFinance(session, booking);
      await writeAudit({
        actor,
        action: `payment.${PAST_TENSE[action]}`,
        entityType: 'Booking',
        entityId: String(booking._id),
        entityRef: booking.ref,
        summary: `${payment.type === 'REFUND' ? 'Refund' : 'Payment'} of ${formatMoney(payment.amount)} (${payment.method}) ${PAST_TENSE[action]}${reason ? `: ${reason}` : ''}`,
        meta: { paymentId },
        session,
      });
      if (action === 'verify' && payment.type === 'PAYMENT') {
        notificationIds = await notifyBookingEvent(session, { ...booking, finance }, 'PAYMENT_RECEIVED', {
          dedupeSuffix: `${paymentId}:verified`,
          extra: { amount: formatMoney(payment.amount), method: payment.method },
        });
        const advance = await confirmIfPrepaid(session, booking, finance, actor);
        confirmed = advance.confirmed;
        notificationIds = notificationIds.concat(advance.notificationIds);
      }
      return payment;
    },
    { label: `payment-${action}` },
  );
  await dispatchSoon(notificationIds);
  publish({ type: 'payment.changed', bookingId: String(updated.bookingId), paymentId, ref: updated.bookingRef, action });
  if (confirmed) publish({ type: 'booking.status', bookingId: String(updated.bookingId), ref: updated.bookingRef, status: 'CONFIRMED' });
  if (action === 'reject' && updated.type === 'PAYMENT') {
    // A website booking whose checkout UPI payment never arrived is not kept. (Imported lazily: the booking service imports this module.)
    const { cancelIfPrepaymentFailed } = await import('@/modules/bookings/booking.service');
    await cancelIfPrepaymentFailed(String(updated.bookingId), actor);
  }
  return updated;
}

export interface PaymentListQuery {
  from?: DateOnly;
  to?: DateOnly;
  status?: PaymentStatus[];
  method?: PaymentMethod[];
  type?: PaymentType;
  collection?: 'BANK' | 'CASH';
  bookingId?: string;
  q?: string;
  page: number;
  pageSize: number;
}

export async function listPayments(query: PaymentListQuery) {
  const filter: QueryFilter<PaymentDoc> = {};
  if (query.from || query.to) filter.paidOn = { ...(query.from ? { $gte: query.from } : {}), ...(query.to ? { $lte: query.to } : {}) };
  if (query.status?.length) filter.status = { $in: query.status };
  if (query.method?.length) filter.method = { $in: query.method };
  if (query.type) filter.type = query.type;
  if (query.collection) filter.collection = query.collection;
  if (query.bookingId) filter.bookingId = new Types.ObjectId(query.bookingId);
  if (query.q) {
    const rx = new RegExp(query.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ bookingRef: rx }, { guestName: rx }, { reference: rx }];
  }
  const [items, total, sums] = await Promise.all([
    Payment.find(filter)
      .sort({ paidAt: -1, _id: -1 })
      .skip((query.page - 1) * query.pageSize)
      .limit(query.pageSize)
      .lean(),
    Payment.countDocuments(filter),
    Payment.aggregate<{ _id: { type: string; collection: string; status: string }; amount: number }>([
      { $match: filter },
      { $group: { _id: { type: '$type', collection: '$collection', status: '$status' }, amount: { $sum: '$amount' } } },
    ]),
  ]);
  const totals = { bank: 0, cash: 0, refunds: 0, pendingVerification: 0 };
  for (const s of sums) {
    if (s._id.status === 'PENDING_VERIFICATION') totals.pendingVerification += s.amount;
    if (s._id.status !== 'VERIFIED') continue;
    if (s._id.type === 'REFUND') totals.refunds += s.amount;
    else if (s._id.collection === 'CASH') totals.cash += s.amount;
    else totals.bank += s.amount;
  }
  return { items, total, page: query.page, pageSize: query.pageSize, totals };
}

export async function bookingPayments(bookingId: string): Promise<PaymentDoc[]> {
  return Payment.find({ bookingId: new Types.ObjectId(bookingId) }).sort({ paidAt: 1, _id: 1 }).lean();
}
