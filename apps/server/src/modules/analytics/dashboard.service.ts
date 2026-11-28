import {
  addDays,
  monthKey,
  startOfMonth,
  startOfNextMonth,
  type DashboardOverviewDTO,
  type DashboardStayDTO,
  type DateOnly,
} from '@hms/shared';
import { AuditLog } from '@/modules/audit/audit.model';
import { Booking, type BookingDoc } from '@/modules/bookings/booking.model';
import { financialSummary } from '@/modules/finance/finance.service';
import { Payment } from '@/modules/payments/payment.model';
import { roomBoard } from '@/modules/rooms/rooms.service';
import { getSettings, hotelToday } from '@/modules/settings/settings.service';

function stay(b: Pick<BookingDoc, '_id' | 'ref' | 'guest' | 'rooms' | 'status' | 'finance' | 'channel'>): DashboardStayDTO {
  return {
    _id: String(b._id),
    ref: b.ref,
    guestName: b.guest.name,
    phone: b.guest.phone,
    rooms: b.rooms.map((r) => r.roomNumber ?? r.categoryName).join(', '),
    status: b.status,
    balanceDue: b.finance.balanceDue,
    channel: b.channel,
  };
}

function monthsBack(today: DateOnly, count: number): string {
  let cursor = startOfMonth(today);
  for (let i = 0; i < count; i++) cursor = startOfMonth(addDays(cursor, -1));
  return monthKey(cursor);
}

export async function dashboardOverview(range?: { from?: DateOnly; to?: DateOnly }): Promise<DashboardOverviewDTO> {
  const settings = await getSettings();
  const today = await hotelToday();
  const from = range?.from ?? startOfMonth(today);
  const to = range?.to ?? addDays(startOfNextMonth(today), -1);
  const toExclusive = addDays(to, 1);
  const year = Number(today.slice(0, 4));

  const [board, periodBookings, outstanding, pendingVerification, collections, arrivals, departures, monthly, yearly, activity] = await Promise.all([
    roomBoard(today),
    Booking.aggregate<{ _id: string; n: number }>([
      { $match: { checkIn: { $gte: from, $lt: toExclusive }, status: { $ne: 'CANCELLED' } } },
      { $group: { _id: '$source', n: { $sum: 1 } } },
    ]),
    Booking.aggregate<{ total: number }>([{ $match: { 'finance.balanceDue': { $gt: 0 }, status: { $ne: 'CANCELLED' } } }, { $group: { _id: null, total: { $sum: '$finance.balanceDue' } } }]),
    Payment.aggregate<{ total: number }>([{ $match: { status: 'PENDING_VERIFICATION' } }, { $group: { _id: null, total: { $sum: '$amount' } } }]),
    Payment.aggregate<{ _id: string; total: number }>([
      { $match: { status: 'VERIFIED', type: 'PAYMENT', paidOn: { $gte: from, $lt: toExclusive } } },
      { $group: { _id: '$collection', total: { $sum: '$amount' } } },
    ]),
    Booking.find({ checkIn: today, status: { $in: ['PENDING', 'CONFIRMED', 'CHECKED_IN'] } }).sort({ 'guest.name': 1 }).lean(),
    Booking.find({ checkOut: today, status: { $in: ['CHECKED_IN', 'CHECKED_OUT'] } }).sort({ 'guest.name': 1 }).lean(),
    financialSummary({ fromMonth: monthsBack(today, 11), toMonth: monthKey(today) }),
    financialSummary({ fromMonth: `${year - 4}-01`, toMonth: `${year}-12` }),
    AuditLog.find({ entityType: { $in: ['Booking', 'Room'] } }).sort({ at: -1 }).limit(15).lean(),
  ]);

  const period = await financialSummary({ fromMonth: monthKey(from), toMonth: monthKey(to) });
  const counts = { OCCUPIED: 0, RESERVED: 0, BLOCKED: 0, AVAILABLE: 0 };
  for (const entry of board.rooms) counts[entry.state] += 1;
  // Unallocated reservations still take a room tonight.
  const unassignedTonight = board.unassigned.length;
  const sourceCount = (s: string) => periodBookings.find((p) => p._id === s)?.n ?? 0;

  const byYear = new Map<string, { year: string; roomRevenue: number; totalRevenue: number }>();
  for (const m of yearly.months) {
    const y = m.period.slice(0, 4);
    const e = byYear.get(y) ?? { year: y, roomRevenue: 0, totalRevenue: 0 };
    e.roomRevenue += m.roomRevenue;
    e.totalRevenue += m.totalRevenue;
    byYear.set(y, e);
  }

  return {
    today,
    period: { from, to },
    kpis: {
      totalBookings: periodBookings.reduce((s, p) => s + p.n, 0),
      totalRooms: board.rooms.length,
      availableRooms: Math.max(0, counts.AVAILABLE - unassignedTonight),
      occupiedRooms: counts.OCCUPIED,
      reservedRooms: counts.RESERVED + unassignedTonight,
      blockedRooms: counts.BLOCKED,
      roomRevenue: period.totals.roomRevenue,
      totalRevenue: period.totals.totalRevenue,
      bankCollections: collections.find((c) => c._id === 'BANK')?.total ?? 0,
      cashCollections: collections.find((c) => c._id === 'CASH')?.total ?? 0,
      pendingPayments: outstanding[0]?.total ?? 0,
      pendingVerification: pendingVerification[0]?.total ?? 0,
      otaBookings: sourceCount('OTA'),
      directBookings: sourceCount('WEBSITE') + sourceCount('ADMIN'),
      arrivalsToday: arrivals.length,
      departuresToday: departures.length,
    },
    arrivals: arrivals.map(stay),
    departures: departures.map(stay),
    monthlyRevenue: monthly.months.map((m) => ({ month: m.period, roomRevenue: m.roomRevenue, totalRevenue: m.totalRevenue, bank: m.bankTotal, cash: m.cash })),
    yearlyRevenue: [...byYear.values()],
    recentActivity: activity.map((a) => ({ ...a, _id: String(a._id), at: a.at.toISOString() })),
    cashHolderLabel: settings.finance.cashHolderLabel,
  };
}
