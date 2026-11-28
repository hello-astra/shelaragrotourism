import type { FilterQuery } from 'mongoose';
import {
  addDays,
  allocateProportionally,
  formatMoney,
  monthKey,
  roundToRupee,
  startOfMonth,
  startOfNextMonth,
  type BookingSource,
  type BookingStatus,
  type ChannelCode,
  type DateOnly,
  type FinancialSummaryDTO,
  type FinancialSummaryResponseDTO,
  type RegisterResponseDTO,
  type RegisterRowDTO,
  type SettingsDTO,
} from '@hms/shared';
import { badRequest } from '@/core/errors';
import { searchRegex } from '@/core/strings';
import { Booking, type BookingDoc } from '@/modules/bookings/booking.model';
import { Payment } from '@/modules/payments/payment.model';
import { getSettings } from '@/modules/settings/settings.service';

/* ═════════════ Booking register (Excel replacement) ═════════════ */

export interface RegisterQuery {
  from: DateOnly;
  to: DateOnly;
  includeCancelled?: boolean;
  source?: BookingSource[];
  channel?: ChannelCode[];
  status?: BookingStatus[];
  q?: string;
}

const REGISTER_FIELDS = {
  ref: 1,
  guest: 1,
  source: 1,
  channel: 1,
  rooms: 1,
  checkIn: 1,
  checkOut: 1,
  nights: 1,
  roomNights: 1,
  pricing: 1,
  finance: 1,
  otaCommission: 1,
  remarks: 1,
  legacy: 1,
  status: 1,
} as const;

type RegisterBooking = Pick<BookingDoc, keyof typeof REGISTER_FIELDS | '_id'>;

function remarksText(b: RegisterBooking): string {
  const parts: string[] = [];
  for (const d of b.pricing.discounts) parts.push(`${d.label}: ${formatMoney(d.amount)}`);
  if (b.legacy?.remarks) parts.push(b.legacy.remarks);
  for (const r of b.remarks ?? []) parts.push(r.text);
  return parts.join(' | ').slice(0, 500);
}

export function toRegisterRow(b: RegisterBooking, srNo: number): RegisterRowDTO {
  return {
    srNo,
    bookingId: String(b._id),
    ref: b.ref,
    guestName: b.guest.name,
    source: b.source,
    channel: b.channel,
    categories: [...new Set(b.rooms.map((r) => r.categoryName))].join(', '),
    // Average nightly room rate per room, rounded to the rupee (Excel "Rate"); totals stay exact.
    rate: b.roomNights ? roundToRupee(b.pricing.roomCharges / b.roomNights) : 0,
    checkIn: b.checkIn,
    checkOut: b.checkOut,
    rooms: b.rooms.length,
    nights: b.nights,
    roomNights: b.roomNights,
    totalAmount: b.finance.chargeable,
    bankAdvance: b.finance.bankAdvance,
    bankFinal: b.finance.bankFinal,
    cash: b.finance.cashTotal,
    discount: b.pricing.discountTotal,
    otaCommission: b.otaCommission?.amount ?? 0,
    refunded: b.finance.refunded,
    balanceDue: b.finance.balanceDue,
    remarks: remarksText(b),
    status: b.status,
    paymentStatus: b.finance.paymentStatus,
  };
}

export async function bookingRegister(query: RegisterQuery): Promise<RegisterResponseDTO> {
  if (query.from > query.to) throw badRequest('INVALID_RANGE', '`from` must not be after `to`');
  const settings = await getSettings();
  const filter: FilterQuery<BookingDoc> = { checkIn: { $gte: query.from, $lte: query.to } };
  if (query.status?.length) filter.status = { $in: query.status };
  else if (!query.includeCancelled) filter.status = { $ne: 'CANCELLED' };
  if (query.source?.length) filter.source = { $in: query.source };
  if (query.channel?.length) filter.channel = { $in: query.channel };
  if (query.q) {
    const rx = searchRegex(query.q);
    filter.$or = [{ ref: rx }, { 'guest.name': rx }, { 'guest.phone': rx }];
  }
  const bookings = (await Booking.find(filter, REGISTER_FIELDS).sort({ checkIn: 1, createdAt: 1 }).lean()) as RegisterBooking[];
  const rows = bookings.map((b, i) => toRegisterRow(b, i + 1));
  const totals = rows.reduce(
    (t, r) => ({
      bookings: t.bookings + 1,
      rooms: t.rooms + r.rooms,
      roomNights: t.roomNights + r.roomNights,
      totalAmount: t.totalAmount + r.totalAmount,
      bankAdvance: t.bankAdvance + r.bankAdvance,
      bankFinal: t.bankFinal + r.bankFinal,
      cash: t.cash + r.cash,
      discount: t.discount + r.discount,
      otaCommission: t.otaCommission + r.otaCommission,
      refunded: t.refunded + r.refunded,
      balanceDue: t.balanceDue + r.balanceDue,
    }),
    { bookings: 0, rooms: 0, roomNights: 0, totalAmount: 0, bankAdvance: 0, bankFinal: 0, cash: 0, discount: 0, otaCommission: 0, refunded: 0, balanceDue: 0 },
  );
  return { from: query.from, to: query.to, basis: 'CHECK_IN', cashHolderLabel: settings.finance.cashHolderLabel, rows, totals };
}

/* ═════════════ Monthly financial summary ═════════════ */

type SummaryBooking = Pick<
  BookingDoc,
  '_id' | 'status' | 'source' | 'checkIn' | 'checkOut' | 'rooms' | 'roomNights' | 'pricing' | 'finance' | 'otaCommission' | 'cancellation' | 'cancelledAt' | 'noShowFee'
>;

function emptySummary(period: string, from: DateOnly, to: DateOnly): FinancialSummaryDTO {
  return {
    period,
    from,
    to,
    bookings: 0,
    roomNights: 0,
    bankAdvance: 0,
    bankFinal: 0,
    bankTotal: 0,
    cash: 0,
    roomRevenue: 0,
    extraGuestRevenue: 0,
    feeRevenue: 0,
    totalRevenue: 0,
    discounts: 0,
    taxes: 0,
    otaCommission: 0,
    netRevenue: 0,
    refunds: 0,
    outstanding: 0,
    directBookings: 0,
    otaBookings: 0,
    legacyBookings: 0,
    cancelledBookings: 0,
  };
}

export function recognisedStatuses(settings: SettingsDTO): BookingStatus[] {
  return settings.finance.recognisePending ? ['PENDING', 'CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT'] : ['CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT'];
}

/**
 * Splits a booking's revenue into per-night parts (room and extra-guest), with
 * discounts allocated proportionally so the parts add up exactly to the totals.
 */
export function nightlyRevenue(b: SummaryBooking): { date: DateOnly; room: number; extra: number; tax: number; commission: number }[] {
  const nights = b.rooms.flatMap((line) => line.nightly.map((n) => ({ date: n.date, room: n.rate, extra: line.extraGuestPerNight })));
  const weights = nights.map((n) => n.room + n.extra);
  const discountShares = allocateProportionally(b.pricing.discountTotal, weights);
  const taxShares = allocateProportionally(b.pricing.taxTotal, weights);
  const commissionShares = allocateProportionally(b.otaCommission?.amount ?? 0, weights);
  return nights.map((n, i) => {
    const [roomDiscount, extraDiscount] = allocateProportionally(discountShares[i], [n.room, n.extra]);
    return { date: n.date, room: n.room - roomDiscount, extra: n.extra - extraDiscount, tax: taxShares[i], commission: commissionShares[i] };
  });
}

function monthsBetween(fromMonth: string, toMonth: string): string[] {
  const out: string[] = [];
  let cursor = `${fromMonth}-01`;
  const end = `${toMonth}-01`;
  while (cursor <= end && out.length < 60) {
    out.push(monthKey(cursor));
    cursor = startOfNextMonth(cursor);
  }
  return out;
}

export async function financialSummary(range: { fromMonth: string; toMonth: string }): Promise<FinancialSummaryResponseDTO> {
  const settings = await getSettings();
  const { periodBasis, collectionsBasis, extraGuestRevenue, otaCommissionTreatment } = settings.finance;
  const months = monthsBetween(range.fromMonth, range.toMonth);
  if (!months.length) throw badRequest('INVALID_RANGE', 'Invalid month range');
  const rangeStart = `${months[0]}-01`;
  const rangeEnd = startOfNextMonth(`${months[months.length - 1]}-01`); // exclusive

  const byMonth = new Map(months.map((m) => [m, emptySummary(m, `${m}-01`, addDays(startOfNextMonth(`${m}-01`), -1))]));
  const bucket = (date: DateOnly) => byMonth.get(monthKey(date));
  const recognised = new Set(recognisedStatuses(settings));

  const bookings = (await Booking.find(
    {
      $or: [
        { checkIn: { $gte: rangeStart, $lt: rangeEnd } },
        { checkIn: { $lt: rangeEnd }, checkOut: { $gt: rangeStart } },
        { status: 'CANCELLED', cancelledAt: { $gte: new Date(`${rangeStart}T00:00:00Z`), $lt: new Date(`${rangeEnd}T00:00:00Z`) } },
      ],
    },
    { status: 1, source: 1, checkIn: 1, checkOut: 1, rooms: 1, roomNights: 1, pricing: 1, finance: 1, otaCommission: 1, cancellation: 1, cancelledAt: 1, noShowFee: 1 },
  ).lean()) as SummaryBooking[];

  for (const b of bookings) {
    const arrival = bucket(b.checkIn);
    // Counts, collections and outstanding balances follow the booking's arrival month.
    if (arrival) {
      arrival.bookings++;
      if (b.source === 'OTA') arrival.otaBookings++;
      else if (b.source === 'LEGACY') arrival.legacyBookings++;
      else arrival.directBookings++;
      if (b.status === 'CANCELLED') arrival.cancelledBookings++;
      arrival.outstanding += b.finance.balanceDue;
      if (collectionsBasis === 'BOOKING_PERIOD') {
        arrival.bankAdvance += b.finance.bankAdvance;
        arrival.bankFinal += b.finance.bankFinal;
        arrival.cash += b.finance.cashTotal;
        arrival.refunds += b.finance.refunded;
      }
    }

    // Retained fees.
    if (b.status === 'CANCELLED' && b.cancellation?.fee) {
      const month = periodBasis === 'STAY_NIGHT' && b.cancelledAt ? bucket(b.cancelledAt.toISOString().slice(0, 10)) : arrival;
      if (month) month.feeRevenue += b.cancellation.fee;
    }
    if (b.status === 'NO_SHOW' && b.noShowFee && arrival) arrival.feeRevenue += b.noShowFee;

    if (!recognised.has(b.status)) continue;

    if (periodBasis === 'CHECK_IN') {
      if (!arrival) continue;
      const nights = nightlyRevenue(b);
      const room = nights.reduce((s, n) => s + n.room, 0);
      const extra = nights.reduce((s, n) => s + n.extra, 0);
      arrival.roomNights += b.roomNights;
      arrival.roomRevenue += extraGuestRevenue === 'ROOM' ? room + extra : room;
      arrival.extraGuestRevenue += extra;
      arrival.discounts += b.pricing.discountTotal;
      arrival.taxes += b.pricing.taxTotal;
      arrival.otaCommission += b.otaCommission?.amount ?? 0;
    } else {
      for (const n of nightlyRevenue(b)) {
        const month = bucket(n.date);
        if (!month) continue;
        month.roomNights += 1;
        month.roomRevenue += extraGuestRevenue === 'ROOM' ? n.room + n.extra : n.room;
        month.extraGuestRevenue += n.extra;
        month.taxes += n.tax;
        month.otaCommission += n.commission;
      }
      // Discounts are reported in the arrival month for readability.
      if (arrival) arrival.discounts += b.pricing.discountTotal;
    }
  }

  if (collectionsBasis === 'PAYMENT_DATE') {
    const payments = await Payment.aggregate<{ _id: { month: string; type: string; collection: string; stage: string }; amount: number }>([
      { $match: { status: 'VERIFIED', paidOn: { $gte: rangeStart, $lt: rangeEnd } } },
      {
        $group: {
          _id: { month: { $substrCP: ['$paidOn', 0, 7] }, type: '$type', collection: '$collection', stage: '$stage' },
          amount: { $sum: '$amount' },
        },
      },
    ]);
    for (const p of payments) {
      const month = byMonth.get(p._id.month);
      if (!month) continue;
      if (p._id.type === 'REFUND') month.refunds += p.amount;
      else if (p._id.collection === 'CASH') month.cash += p.amount;
      else if (p._id.stage === 'ADVANCE') month.bankAdvance += p.amount;
      else month.bankFinal += p.amount;
    }
  }

  for (const m of byMonth.values()) {
    m.bankTotal = m.bankAdvance + m.bankFinal;
    const extraOutside = extraGuestRevenue === 'OTHER' ? m.extraGuestRevenue : 0;
    if (otaCommissionTreatment === 'NET') {
      m.roomRevenue -= m.otaCommission;
      m.totalRevenue = m.roomRevenue + extraOutside + m.feeRevenue;
      m.netRevenue = m.totalRevenue;
    } else {
      m.totalRevenue = m.roomRevenue + extraOutside + m.feeRevenue;
      m.netRevenue = m.totalRevenue - m.otaCommission;
    }
  }

  const list = [...byMonth.values()];
  const totals = list.reduce((t, m) => {
    for (const k of Object.keys(t) as (keyof FinancialSummaryDTO)[]) {
      if (typeof t[k] === 'number') (t[k] as number) += m[k] as number;
    }
    return t;
  }, emptySummary(`${range.fromMonth}..${range.toMonth}`, rangeStart, addDays(rangeEnd, -1)));

  return { basis: { period: periodBasis, collections: collectionsBasis }, cashHolderLabel: settings.finance.cashHolderLabel, months: list, totals };
}

/** Summary for an arbitrary date range expressed in whole months containing it. */
export function monthRangeFor(from: DateOnly, to: DateOnly): { fromMonth: string; toMonth: string } {
  return { fromMonth: monthKey(startOfMonth(from)), toMonth: monthKey(startOfMonth(to)) };
}
