import { Types } from 'mongoose';
import {
  addDays,
  eachDate,
  type AnalyticsKpisDTO,
  type BookingSource,
  type CategoryPerformanceDTO,
  type ChannelCode,
  type DateOnly,
  type OccupancyPointDTO,
  type SourceBreakdownDTO,
  type TimeSeriesPointDTO,
} from '@hms/shared';
import { badRequest } from '@/core/errors';
import { Booking, type BookingDoc } from '@/modules/bookings/booking.model';
import { nightlyRevenue, recognisedStatuses } from '@/modules/finance/finance.service';
import { readInventory } from '@/modules/inventory/inventory.service';
import { Payment } from '@/modules/payments/payment.model';
import { RoomCategory } from '@/modules/rooms/rooms.models';
import { getSettings } from '@/modules/settings/settings.service';

/*
 * Analytics use the industry convention of stay-night accounting: a night counts
 * in the period it is slept, whatever the arrival date. (Financial reports follow
 * settings.finance instead.)
 */

type StayBooking = Pick<
  BookingDoc,
  '_id' | 'status' | 'source' | 'channel' | 'checkIn' | 'checkOut' | 'rooms' | 'roomNights' | 'pricing' | 'finance' | 'otaCommission' | 'cancellation' | 'cancelledAt' | 'noShowFee' | 'createdAt'
>;

const MAX_RANGE_DAYS = 3 * 366;

function checkRange(from: DateOnly, to: DateOnly) {
  if (from > to) throw badRequest('INVALID_RANGE', '`from` must not be after `to`');
  if (eachDate(from, to).length > MAX_RANGE_DAYS) throw badRequest('RANGE_TOO_LONG', 'Analytics ranges are limited to three years');
}

async function stayBookings(from: DateOnly, toExclusive: DateOnly): Promise<StayBooking[]> {
  const settings = await getSettings();
  return (await Booking.find(
    { status: { $in: recognisedStatuses(settings) }, checkIn: { $lt: toExclusive }, checkOut: { $gt: from } },
    { status: 1, source: 1, channel: 1, checkIn: 1, checkOut: 1, rooms: 1, roomNights: 1, pricing: 1, finance: 1, otaCommission: 1, createdAt: 1 },
  ).lean()) as StayBooking[];
}

interface NightFact {
  date: DateOnly;
  categoryId: string;
  room: number;
  extra: number;
  booking: StayBooking;
}

/** Every sold room-night inside [from, toExclusive) with its net revenue. */
function nightFacts(bookings: StayBooking[], from: DateOnly, toExclusive: DateOnly): NightFact[] {
  const out: NightFact[] = [];
  for (const b of bookings) {
    const revenue = nightlyRevenue(b);
    let i = 0;
    for (const line of b.rooms) {
      for (const n of line.nightly) {
        const r = revenue[i++];
        if (n.date >= from && n.date < toExclusive) out.push({ date: n.date, categoryId: String(line.categoryId), room: r.room, extra: r.extra, booking: b });
      }
    }
  }
  return out;
}

async function availableNights(from: DateOnly, toExclusive: DateOnly, categoryIds?: string[]): Promise<Map<string, Map<DateOnly, number>>> {
  const ids = categoryIds ?? (await RoomCategory.find({}, { _id: 1 }).lean()).map((c) => String(c._id));
  const inventory = await readInventory(ids, from, toExclusive);
  const out = new Map<string, Map<DateOnly, number>>();
  for (const [categoryId, days] of inventory) {
    out.set(categoryId, new Map([...days].map(([date, d]) => [date, Math.max(0, d.totalRooms - d.blocked)])));
  }
  return out;
}

async function feesInRange(from: DateOnly, toExclusive: DateOnly): Promise<number> {
  const [cancelled, noShows] = await Promise.all([
    Booking.find(
      { status: 'CANCELLED', 'cancellation.fee': { $gt: 0 }, cancelledAt: { $gte: new Date(`${from}T00:00:00+05:30`), $lt: new Date(`${toExclusive}T00:00:00+05:30`) } },
      { 'cancellation.fee': 1 },
    ).lean(),
    Booking.find({ status: 'NO_SHOW', checkIn: { $gte: from, $lt: toExclusive } }, { noShowFee: 1 }).lean(),
  ]);
  return cancelled.reduce((s, b) => s + (b.cancellation?.fee ?? 0), 0) + noShows.reduce((s, b) => s + (b.noShowFee ?? 0), 0);
}

export async function kpis(from: DateOnly, to: DateOnly): Promise<AnalyticsKpisDTO> {
  checkRange(from, to);
  const toExclusive = addDays(to, 1);
  const settings = await getSettings();
  const [bookings, available, fees, created, cancelled, collections] = await Promise.all([
    stayBookings(from, toExclusive),
    availableNights(from, toExclusive),
    feesInRange(from, toExclusive),
    Booking.countDocuments({ createdAt: { $gte: new Date(`${from}T00:00:00+05:30`), $lt: new Date(`${toExclusive}T00:00:00+05:30`) } }),
    Booking.countDocuments({ status: 'CANCELLED', createdAt: { $gte: new Date(`${from}T00:00:00+05:30`), $lt: new Date(`${toExclusive}T00:00:00+05:30`) } }),
    Payment.aggregate<{ _id: { collection: string; stage: string }; amount: number }>([
      { $match: { status: 'VERIFIED', type: 'PAYMENT', paidOn: { $gte: from, $lt: toExclusive } } },
      { $group: { _id: { collection: '$collection', stage: '$stage' }, amount: { $sum: '$amount' } } },
    ]),
  ]);
  const facts = nightFacts(bookings, from, toExclusive);
  const roomRevenue = facts.reduce((s, f) => s + f.room + (settings.finance.extraGuestRevenue === 'ROOM' ? f.extra : 0), 0);
  const extraOutside = settings.finance.extraGuestRevenue === 'OTHER' ? facts.reduce((s, f) => s + f.extra, 0) : 0;
  const sold = facts.length;
  let availableTotal = 0;
  for (const byDate of available.values()) for (const n of byDate.values()) availableTotal += n;
  const sum = (pred: (c: { collection: string; stage: string }) => boolean) => collections.filter((c) => pred(c._id)).reduce((s, c) => s + c.amount, 0);
  return {
    from,
    to,
    roomNightsSold: sold,
    roomNightsAvailable: availableTotal,
    occupancyPct: availableTotal ? Math.round((sold / availableTotal) * 1000) / 10 : 0,
    roomRevenue,
    totalRevenue: roomRevenue + extraOutside + fees,
    adr: sold ? Math.round(roomRevenue / sold) : 0,
    revpar: availableTotal ? Math.round(roomRevenue / availableTotal) : 0,
    bookings: created,
    cancellations: cancelled,
    cancellationRatePct: created ? Math.round((cancelled / created) * 1000) / 10 : 0,
    bankCollections: sum((c) => c.collection === 'BANK'),
    cashCollections: sum((c) => c.collection === 'CASH'),
    advanceCollections: sum((c) => c.stage === 'ADVANCE'),
    finalCollections: sum((c) => c.stage === 'FINAL'),
  };
}

function bucketOf(date: DateOnly, granularity: 'day' | 'week' | 'month' | 'year'): string {
  if (granularity === 'day') return date;
  if (granularity === 'month') return date.slice(0, 7);
  if (granularity === 'year') return date.slice(0, 4);
  // ISO-like week bucket: the Monday starting the week.
  const d = new Date(`${date}T00:00:00Z`);
  const offset = (d.getUTCDay() + 6) % 7;
  return addDays(date, -offset);
}

export async function revenueSeries(from: DateOnly, to: DateOnly, granularity: 'day' | 'week' | 'month' | 'year'): Promise<TimeSeriesPointDTO[]> {
  checkRange(from, to);
  const toExclusive = addDays(to, 1);
  const settings = await getSettings();
  const bookings = await stayBookings(from, toExclusive);
  const buckets = new Map<string, TimeSeriesPointDTO>();
  for (const date of eachDate(from, to)) {
    const key = bucketOf(date, granularity);
    if (!buckets.has(key)) buckets.set(key, { bucket: key, roomRevenue: 0, totalRevenue: 0, roomNights: 0, bookings: 0 });
  }
  for (const f of nightFacts(bookings, from, toExclusive)) {
    const b = buckets.get(bucketOf(f.date, granularity))!;
    const room = f.room + (settings.finance.extraGuestRevenue === 'ROOM' ? f.extra : 0);
    b.roomRevenue += room;
    b.totalRevenue += room + (settings.finance.extraGuestRevenue === 'OTHER' ? f.extra : 0);
    b.roomNights += 1;
  }
  for (const booking of bookings) {
    if (booking.checkIn >= from && booking.checkIn < toExclusive) buckets.get(bucketOf(booking.checkIn, granularity))!.bookings += 1;
  }
  return [...buckets.values()];
}

export async function occupancySeries(from: DateOnly, to: DateOnly, categoryId?: string): Promise<OccupancyPointDTO[]> {
  checkRange(from, to);
  const toExclusive = addDays(to, 1);
  const [bookings, available] = await Promise.all([stayBookings(from, toExclusive), availableNights(from, toExclusive, categoryId ? [categoryId] : undefined)]);
  const sold = new Map<DateOnly, number>();
  for (const f of nightFacts(bookings, from, toExclusive)) {
    if (categoryId && f.categoryId !== categoryId) continue;
    sold.set(f.date, (sold.get(f.date) ?? 0) + 1);
  }
  return eachDate(from, to).map((date) => {
    let avail = 0;
    for (const byDate of available.values()) avail += byDate.get(date) ?? 0;
    const s = sold.get(date) ?? 0;
    return { date, sold: s, available: avail, occupancyPct: avail ? Math.round((s / avail) * 1000) / 10 : 0 };
  });
}

export async function sourceBreakdown(from: DateOnly, to: DateOnly): Promise<SourceBreakdownDTO[]> {
  checkRange(from, to);
  const settings = await getSettings();
  const rows = await Booking.aggregate<{ _id: { source: BookingSource; channel: ChannelCode }; bookings: number; roomNights: number; revenue: number }>([
    { $match: { status: { $in: recognisedStatuses(settings) }, checkIn: { $gte: from, $lte: to } } },
    {
      $group: {
        _id: { source: '$source', channel: '$channel' },
        bookings: { $sum: 1 },
        roomNights: { $sum: '$roomNights' },
        revenue: { $sum: { $subtract: [{ $add: ['$pricing.roomCharges', '$pricing.extraGuestCharges'] }, '$pricing.discountTotal'] } },
      },
    },
    { $sort: { revenue: -1 } },
  ]);
  return rows.map((r) => ({ source: r._id.source, channel: r._id.channel, bookings: r.bookings, roomNights: r.roomNights, revenue: r.revenue }));
}

export async function categoryPerformance(from: DateOnly, to: DateOnly): Promise<CategoryPerformanceDTO[]> {
  checkRange(from, to);
  const toExclusive = addDays(to, 1);
  const categories = await RoomCategory.find({}, { name: 1 }).sort({ sortOrder: 1 }).lean();
  const [bookings, available] = await Promise.all([stayBookings(from, toExclusive), availableNights(from, toExclusive, categories.map((c) => String(c._id)))]);
  const stats = new Map(categories.map((c) => [String(c._id), { roomNights: 0, revenue: 0, bookingIds: new Set<string>() }]));
  for (const f of nightFacts(bookings, from, toExclusive)) {
    const s = stats.get(f.categoryId);
    if (!s) continue;
    s.roomNights += 1;
    s.revenue += f.room + f.extra;
    s.bookingIds.add(String(f.booking._id));
  }
  return categories.map((c) => {
    const s = stats.get(String(c._id))!;
    let avail = 0;
    for (const n of available.get(String(c._id))?.values() ?? []) avail += n;
    return {
      categoryId: String(c._id),
      categoryName: c.name,
      roomNights: s.roomNights,
      revenue: s.revenue,
      adr: s.roomNights ? Math.round(s.revenue / s.roomNights) : 0,
      bookings: s.bookingIds.size,
      occupancyPct: avail ? Math.round((s.roomNights / avail) * 1000) / 10 : 0,
    };
  });
}

export async function collectionsSeries(from: DateOnly, to: DateOnly, granularity: 'day' | 'week' | 'month') {
  checkRange(from, to);
  const payments = await Payment.find({ status: 'VERIFIED', paidOn: { $gte: from, $lte: to } }, { type: 1, collection: 1, stage: 1, amount: 1, paidOn: 1 }).lean();
  const buckets = new Map<string, { bucket: string; bank: number; cash: number; advance: number; final: number; refunds: number }>();
  for (const date of eachDate(from, to)) {
    const key = bucketOf(date, granularity);
    if (!buckets.has(key)) buckets.set(key, { bucket: key, bank: 0, cash: 0, advance: 0, final: 0, refunds: 0 });
  }
  for (const p of payments) {
    const b = buckets.get(bucketOf(p.paidOn, granularity));
    if (!b) continue;
    if (p.type === 'REFUND') {
      b.refunds += p.amount;
      continue;
    }
    if (p.collection === 'CASH') b.cash += p.amount;
    else b.bank += p.amount;
    if (p.stage === 'ADVANCE') b.advance += p.amount;
    else b.final += p.amount;
  }
  return [...buckets.values()];
}

export const toObjectId = (id: string) => new Types.ObjectId(id);
