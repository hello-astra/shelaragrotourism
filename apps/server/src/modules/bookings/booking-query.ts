import { Types, type QueryFilter } from 'mongoose';
import { z } from 'zod';
import {
  BOOKING_PAYMENT_STATUSES,
  BOOKING_SOURCES,
  BOOKING_STATUSES,
  CHANNEL_CODES,
  CHANNEL_LABELS,
  formatDisplayDate,
  toMajor,
  type DateOnly,
} from '@hms/shared';
import { boolQuery, csvList, dateOnly, objectId, pagination } from '@/core/http';
import { searchRegex } from '@/core/strings';
import { Booking, type BookingDoc } from './booking.model';
import { toStaffBooking } from './booking-utils';

export const bookingListQuery = z.object({
  q: z.string().trim().max(100).optional(),
  status: csvList(z.enum(BOOKING_STATUSES)).optional(),
  source: csvList(z.enum(BOOKING_SOURCES)).optional(),
  channel: csvList(z.enum(CHANNEL_CODES)).optional(),
  paymentStatus: csvList(z.enum(BOOKING_PAYMENT_STATUSES)).optional(),
  categoryId: objectId.optional(),
  dateField: z.enum(['checkIn', 'checkOut', 'createdAt', 'stay']).default('checkIn'),
  from: dateOnly.optional(),
  to: dateOnly.optional(),
  needsAssignment: boolQuery.optional(),
  cancellationRequested: boolQuery.optional(),
  sort: z.enum(['checkIn', '-checkIn', 'createdAt', '-createdAt', 'guest', '-balance']).default('-createdAt'),
  ...pagination,
});

export type BookingListQuery = z.infer<typeof bookingListQuery>;

export function buildBookingFilter(q: Omit<BookingListQuery, 'page' | 'pageSize' | 'sort'>): QueryFilter<BookingDoc> {
  const filter: QueryFilter<BookingDoc> = {};
  if (q.q) {
    const rx = searchRegex(q.q);
    filter.$or = [{ ref: rx }, { 'guest.name': rx }, { 'guest.phone': rx }, { 'guest.email': rx }, { 'channelRef.otaReservationId': rx }];
  }
  if (q.status?.length) filter.status = { $in: q.status };
  if (q.source?.length) filter.source = { $in: q.source };
  if (q.channel?.length) filter.channel = { $in: q.channel };
  if (q.paymentStatus?.length) filter['finance.paymentStatus'] = { $in: q.paymentStatus };
  if (q.categoryId) filter['rooms.categoryId'] = new Types.ObjectId(q.categoryId);
  if (q.needsAssignment !== undefined) filter.needsRoomAssignment = q.needsAssignment;
  if (q.cancellationRequested) filter['cancellation.requestStatus'] = 'REQUESTED';
  if (q.from || q.to) {
    if (q.dateField === 'stay') {
      // Bookings in house on any night of [from, to].
      if (q.to) filter.checkIn = { $lte: q.to };
      if (q.from) filter.checkOut = { $gt: q.from };
    } else if (q.dateField === 'createdAt') {
      filter.createdAt = {
        ...(q.from ? { $gte: new Date(`${q.from}T00:00:00+05:30`) } : {}),
        ...(q.to ? { $lt: new Date(new Date(`${q.to}T00:00:00+05:30`).getTime() + 86_400_000) } : {}),
      };
    } else {
      filter[q.dateField] = { ...(q.from ? { $gte: q.from } : {}), ...(q.to ? { $lte: q.to } : {}) };
    }
  }
  return filter;
}

const SORTS: Record<BookingListQuery['sort'], Record<string, 1 | -1>> = {
  checkIn: { checkIn: 1, _id: 1 },
  '-checkIn': { checkIn: -1, _id: -1 },
  createdAt: { createdAt: 1 },
  '-createdAt': { createdAt: -1 },
  guest: { 'guest.name': 1 },
  '-balance': { 'finance.balanceDue': -1, checkIn: 1 },
};

const LIST_PROJECTION = {
  ref: 1,
  source: 1,
  channel: 1,
  channelRef: 1,
  guest: 1,
  checkIn: 1,
  checkOut: 1,
  nights: 1,
  adults: 1,
  children: 1,
  'rooms._id': 1,
  'rooms.categoryName': 1,
  'rooms.roomNumber': 1,
  roomNights: 1,
  'pricing.grandTotal': 1,
  'pricing.discountTotal': 1,
  finance: 1,
  status: 1,
  needsRoomAssignment: 1,
  cancellation: 1,
  createdAt: 1,
  version: 1,
};

export async function listBookings(q: BookingListQuery) {
  const filter = buildBookingFilter(q);
  const [items, total, sums] = await Promise.all([
    Booking.find(filter, LIST_PROJECTION).sort(SORTS[q.sort]).skip((q.page - 1) * q.pageSize).limit(q.pageSize).lean(),
    Booking.countDocuments(filter),
    Booking.aggregate<{ grandTotal: number; balanceDue: number; paid: number; roomNights: number }>([
      { $match: filter },
      { $group: { _id: null, grandTotal: { $sum: '$finance.chargeable' }, balanceDue: { $sum: '$finance.balanceDue' }, paid: { $sum: '$finance.netPaid' }, roomNights: { $sum: '$roomNights' } } },
    ]),
  ]);
  return {
    items: items.map((b) => toStaffBooking(b as Parameters<typeof toStaffBooking>[0])),
    total,
    page: q.page,
    pageSize: q.pageSize,
    totals: sums[0] ? { chargeable: sums[0].grandTotal, balanceDue: sums[0].balanceDue, paid: sums[0].paid, roomNights: sums[0].roomNights } : { chargeable: 0, balanceDue: 0, paid: 0, roomNights: 0 },
  };
}

export const BOOKING_EXPORT_COLUMNS = [
  { header: 'Booking Ref', key: 'ref', width: 18 },
  { header: 'Status', key: 'status', width: 12 },
  { header: 'Source', key: 'source', width: 12 },
  { header: 'Channel', key: 'channel', width: 12 },
  { header: 'OTA Reservation', key: 'otaRef', width: 16 },
  { header: 'Guest', key: 'guest', width: 24 },
  { header: 'Phone', key: 'phone', width: 14 },
  { header: 'Email', key: 'email', width: 24 },
  { header: 'Check In', key: 'checkIn', width: 13 },
  { header: 'Check Out', key: 'checkOut', width: 13 },
  { header: 'Nights', key: 'nights', width: 8 },
  { header: 'Rooms', key: 'rooms', width: 8 },
  { header: 'Room Nights', key: 'roomNights', width: 10 },
  { header: 'Categories', key: 'categories', width: 22 },
  { header: 'Room Numbers', key: 'roomNumbers', width: 14 },
  { header: 'Total', key: 'total', width: 12, money: true },
  { header: 'Discount', key: 'discount', width: 12, money: true },
  { header: 'Paid (net)', key: 'paid', width: 12, money: true },
  { header: 'Bank', key: 'bank', width: 12, money: true },
  { header: 'Cash', key: 'cash', width: 12, money: true },
  { header: 'Balance Due', key: 'balance', width: 12, money: true },
  { header: 'Payment Status', key: 'paymentStatus', width: 14 },
  { header: 'Created', key: 'createdAt', width: 18 },
];

export async function exportRows(q: Omit<BookingListQuery, 'page' | 'pageSize'>) {
  const bookings = await Booking.find(buildBookingFilter(q)).sort(SORTS[q.sort]).limit(20_000).lean();
  return bookings.map((b) => ({
    ref: b.ref,
    status: b.status,
    source: b.source,
    channel: CHANNEL_LABELS[b.channel],
    otaRef: b.channelRef?.otaReservationId ?? '',
    guest: b.guest.name,
    phone: b.guest.phone,
    email: b.guest.email ?? '',
    checkIn: formatDisplayDate(b.checkIn as DateOnly),
    checkOut: formatDisplayDate(b.checkOut as DateOnly),
    nights: b.nights,
    rooms: b.rooms.length,
    roomNights: b.roomNights,
    categories: [...new Set(b.rooms.map((r) => r.categoryName))].join(', '),
    roomNumbers: b.rooms.map((r) => r.roomNumber ?? '—').join(', '),
    total: toMajor(b.finance.chargeable),
    discount: toMajor(b.pricing.discountTotal),
    paid: toMajor(b.finance.netPaid),
    bank: toMajor(b.finance.bankTotal),
    cash: toMajor(b.finance.cashTotal),
    balance: toMajor(b.finance.balanceDue),
    paymentStatus: b.finance.paymentStatus,
    createdAt: b.createdAt.toISOString().replace('T', ' ').slice(0, 16),
  }));
}
