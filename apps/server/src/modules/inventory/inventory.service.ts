import { Types, type ClientSession } from 'mongoose';
import { addDays, eachNight, type DateOnly } from '@hms/shared';
import { conflict } from '@/core/errors';
import { logger } from '@/core/logger';
import { Room, type RoomDoc } from '@/modules/rooms/rooms.models';
import { InventoryDay, type InventoryDayDoc, RoomNight } from './inventory.models';

export type CounterField = 'booked' | 'held' | 'blocked';

export interface CategoryQuantity {
  categoryId: Types.ObjectId | string;
  quantity: number;
}

const oid = (id: Types.ObjectId | string) => (typeof id === 'string' ? new Types.ObjectId(id) : id);

/** Collapse lines into one quantity per category. */
export function groupByCategory(lines: CategoryQuantity[]): { categoryId: Types.ObjectId; quantity: number }[] {
  const map = new Map<string, number>();
  for (const l of lines) map.set(String(l.categoryId), (map.get(String(l.categoryId)) ?? 0) + l.quantity);
  return [...map.entries()].filter(([, q]) => q !== 0).map(([id, quantity]) => ({ categoryId: new Types.ObjectId(id), quantity }));
}

export async function activeRoomCounts(categoryIds: (Types.ObjectId | string)[], session?: ClientSession): Promise<Map<string, number>> {
  const rows = await Room.aggregate<{ _id: Types.ObjectId; n: number }>([
    { $match: { categoryId: { $in: categoryIds.map(oid) }, status: 'ACTIVE' } },
    { $group: { _id: '$categoryId', n: { $sum: 1 } } },
  ]).session(session ?? null);
  const out = new Map<string, number>(categoryIds.map((id) => [String(id), 0]));
  rows.forEach((r) => out.set(String(r._id), r.n));
  return out;
}

/**
 * Creates any missing inventoryDays for [from, toExclusive). Existing documents are
 * untouched ($setOnInsert). Every writer calls this before incrementing counters,
 * so a missing document always means "nothing consumed yet".
 */
export async function ensureInventoryDays(categoryIds: (Types.ObjectId | string)[], from: DateOnly, toExclusive: DateOnly): Promise<void> {
  if (!categoryIds.length || from >= toExclusive) return;
  const counts = await activeRoomCounts(categoryIds);
  const dates = eachNight(from, toExclusive);
  const ops = categoryIds.flatMap((categoryId) =>
    dates.map((date) => ({
      updateOne: {
        filter: { categoryId: oid(categoryId), date },
        update: {
          $setOnInsert: {
            categoryId: oid(categoryId),
            date,
            totalRooms: counts.get(String(categoryId)) ?? 0,
            booked: 0,
            held: 0,
            blocked: 0,
            stopSell: false,
            closedToArrival: false,
            closedToDeparture: false,
            minStay: null,
            maxStay: null,
          },
        },
        upsert: true,
      },
    })),
  );
  for (let i = 0; i < ops.length; i += 1000) {
    await InventoryDay.bulkWrite(ops.slice(i, i + 1000), { ordered: false });
  }
}

export function availableOf(day: Pick<InventoryDayDoc, 'totalRooms' | 'booked' | 'held' | 'blocked'>): number {
  return Math.max(0, day.totalRooms - day.booked - day.held - day.blocked);
}

export type DayView = Pick<
  InventoryDayDoc,
  'totalRooms' | 'booked' | 'held' | 'blocked' | 'stopSell' | 'closedToArrival' | 'closedToDeparture' | 'minStay' | 'maxStay'
> & { date: DateOnly; categoryId: string };

/**
 * Reads inventory for [from, toExclusive) without writing. Dates without a document
 * are synthesised from the category's active room count (nothing consumed yet).
 */
export async function readInventory(
  categoryIds: (Types.ObjectId | string)[],
  from: DateOnly,
  toExclusive: DateOnly,
  session?: ClientSession,
): Promise<Map<string, Map<DateOnly, DayView>>> {
  const [docs, counts] = await Promise.all([
    InventoryDay.find({ categoryId: { $in: categoryIds.map(oid) }, date: { $gte: from, $lt: toExclusive } })
      .session(session ?? null)
      .lean(),
    activeRoomCounts(categoryIds, session),
  ]);
  const out = new Map<string, Map<DateOnly, DayView>>();
  for (const id of categoryIds) out.set(String(id), new Map());
  for (const d of docs) {
    out.get(String(d.categoryId))?.set(d.date, { ...d, categoryId: String(d.categoryId) });
  }
  for (const id of categoryIds) {
    const byDate = out.get(String(id))!;
    for (const date of eachNight(from, toExclusive)) {
      if (!byDate.has(date)) {
        byDate.set(date, {
          date,
          categoryId: String(id),
          totalRooms: counts.get(String(id)) ?? 0,
          booked: 0,
          held: 0,
          blocked: 0,
          stopSell: false,
          closedToArrival: false,
          closedToDeparture: false,
          minStay: null,
          maxStay: null,
        });
      }
    }
  }
  return out;
}

/** Stay-level restriction reasons for one category (arrival rules are read from the check-in date). */
export function stayRestrictions(days: Map<DateOnly, DayView>, checkIn: DateOnly, checkOut: DateOnly): string[] {
  const reasons: string[] = [];
  const nights = eachNight(checkIn, checkOut);
  const arrival = days.get(checkIn);
  const departure = days.get(checkOut);
  if (nights.some((n) => days.get(n)?.stopSell)) reasons.push('STOP_SELL');
  if (arrival?.closedToArrival) reasons.push('CLOSED_TO_ARRIVAL');
  if (departure?.closedToDeparture) reasons.push('CLOSED_TO_DEPARTURE');
  if (arrival?.minStay && nights.length < arrival.minStay) reasons.push(`MIN_STAY:${arrival.minStay}`);
  if (arrival?.maxStay && nights.length > arrival.maxStay) reasons.push(`MAX_STAY:${arrival.maxStay}`);
  return reasons;
}

/**
 * Atomically consumes `quantity` rooms per category on every night, inside the
 * caller's transaction. Fails the whole operation if any night lacks capacity.
 */
export async function consumeInventory(
  session: ClientSession,
  lines: CategoryQuantity[],
  nights: DateOnly[],
  field: CounterField,
  opts: { respectStopSell?: boolean } = {},
): Promise<void> {
  if (!nights.length) return;
  for (const { categoryId, quantity } of groupByCategory(lines)) {
    if (quantity <= 0) continue;
    const filter: Record<string, unknown> = {
      categoryId,
      date: { $in: nights },
      $expr: { $lte: [{ $add: ['$booked', '$held', '$blocked', quantity] }, '$totalRooms'] },
    };
    if (opts.respectStopSell) filter.stopSell = false;
    const res = await InventoryDay.updateMany(filter, { $inc: { [field]: quantity } }, { session });
    if (res.modifiedCount !== nights.length) {
      const days = await InventoryDay.find({ categoryId, date: { $in: nights } }, null, { session }).lean();
      const byDate = new Map(days.map((d) => [d.date, d]));
      const failed = nights
        .map((date) => {
          const d = byDate.get(date);
          return { date, available: d ? availableOf(d) : 0, stopSell: d?.stopSell ?? false };
        })
        .filter((n) => n.available < quantity || (opts.respectStopSell && n.stopSell));
      throw conflict('ROOM_NOT_AVAILABLE', 'Not enough rooms are available for the selected dates', {
        categoryId: String(categoryId),
        requested: quantity,
        nights: failed,
      });
    }
  }
}

/** Releases previously consumed quantity (clamped at zero; drift is logged, never thrown). */
export async function releaseInventory(session: ClientSession, lines: CategoryQuantity[], nights: DateOnly[], field: CounterField): Promise<void> {
  if (!nights.length) return;
  for (const { categoryId, quantity } of groupByCategory(lines)) {
    if (quantity <= 0) continue;
    const res = await InventoryDay.updateMany(
      { categoryId, date: { $in: nights } },
      [{ $set: { [field]: { $max: [0, { $subtract: [`$${field}`, quantity] }] } } }],
      // Mongoose 9 rejects aggregation-pipeline updates unless they are opted into.
      { session, updatePipeline: true },
    );
    if (res.matchedCount !== nights.length) {
      logger.error({ categoryId: String(categoryId), field, quantity, expected: nights.length, matched: res.matchedCount }, 'inventory release matched fewer nights than expected');
    }
  }
}

/** Moves quantity between counters (hold → booking) without re-checking capacity. */
export async function transferInventory(
  session: ClientSession,
  lines: CategoryQuantity[],
  nights: DateOnly[],
  from: CounterField,
  to: CounterField,
): Promise<void> {
  for (const { categoryId, quantity } of groupByCategory(lines)) {
    const res = await InventoryDay.updateMany(
      { categoryId, date: { $in: nights }, [from]: { $gte: quantity } },
      { $inc: { [from]: -quantity, [to]: quantity } },
      { session },
    );
    if (res.modifiedCount !== nights.length) {
      throw conflict('INVENTORY_TRANSFER_FAILED', 'Held inventory could not be converted; please search again', {
        categoryId: String(categoryId),
      });
    }
  }
}

/* ───────── Room-level allocation ───────── */

const roomOrder = (a: Pick<RoomDoc, 'number'>, b: Pick<RoomDoc, 'number'>) =>
  a.number.localeCompare(b.number, undefined, { numeric: true });

/** Lowest-numbered active room of the category that is free on every night. */
export async function findFreeRoom(
  session: ClientSession,
  categoryId: Types.ObjectId | string,
  nights: DateOnly[],
  exclude: string[] = [],
): Promise<Pick<RoomDoc, '_id' | 'number'> | null> {
  const rooms = await Room.find({ categoryId: oid(categoryId), status: 'ACTIVE' }, { number: 1 }, { session }).lean();
  if (!rooms.length) return null;
  const taken = new Set(
    (await RoomNight.distinct('roomId', { roomId: { $in: rooms.map((r) => r._id) }, date: { $in: nights } }).session(session)).map(String),
  );
  return rooms.filter((r) => !taken.has(String(r._id)) && !exclude.includes(String(r._id))).sort(roomOrder)[0] ?? null;
}

export async function roomConflicts(
  session: ClientSession,
  roomId: Types.ObjectId | string,
  nights: DateOnly[],
  ignoreBookingRoomId?: string,
): Promise<{ date: DateOnly; kind: string; bookingId?: string }[]> {
  const rows = await RoomNight.find({ roomId: oid(roomId), date: { $in: nights } }, null, { session }).lean();
  return rows
    .filter((r) => !ignoreBookingRoomId || String(r.bookingRoomId) !== ignoreBookingRoomId)
    .map((r) => ({ date: r.date, kind: r.kind, bookingId: r.bookingId ? String(r.bookingId) : undefined }));
}

export async function insertRoomNights(
  session: ClientSession,
  entries: { roomId: Types.ObjectId; categoryId: Types.ObjectId; date: DateOnly; kind: 'BOOKING' | 'BLOCK'; bookingId?: Types.ObjectId; bookingRoomId?: Types.ObjectId; blockId?: Types.ObjectId }[],
): Promise<void> {
  if (!entries.length) return;
  await RoomNight.insertMany(entries, { session, ordered: true });
}

/* ───────── Room count changes ───────── */

/**
 * Adjusts totalRooms for all nights from `fromDate` when a room joins (+1) or
 * leaves (−1) a category. Leaving is refused if any night would become oversold.
 */
export async function adjustTotalRooms(session: ClientSession, categoryId: Types.ObjectId, delta: 1 | -1, fromDate: DateOnly): Promise<void> {
  if (delta < 0) {
    const oversold = await InventoryDay.find(
      { categoryId, date: { $gte: fromDate }, $expr: { $gt: [{ $add: ['$booked', '$held', '$blocked'] }, { $subtract: ['$totalRooms', 1] }] } },
      { date: 1 },
      { session },
    )
      .sort({ date: 1 })
      .limit(10)
      .lean();
    if (oversold.length) {
      throw conflict('ROOM_REQUIRED_FOR_BOOKINGS', 'The category has bookings that need this room on some nights', {
        dates: oversold.map((d) => d.date),
      });
    }
  }
  await InventoryDay.updateMany({ categoryId, date: { $gte: fromDate } }, { $inc: { totalRooms: delta } }, { session });
}

/* ───────── Restrictions ───────── */

export interface RestrictionPatch {
  stopSell?: boolean;
  closedToArrival?: boolean;
  closedToDeparture?: boolean;
  minStay?: number | null;
  maxStay?: number | null;
}

export async function setRestrictions(
  categoryIds: string[],
  from: DateOnly,
  to: DateOnly,
  patch: RestrictionPatch,
  daysOfWeek?: number[],
): Promise<number> {
  const toExclusive = addDays(to, 1);
  await ensureInventoryDays(categoryIds, from, toExclusive);
  const dates = eachNight(from, toExclusive).filter((d) => !daysOfWeek?.length || daysOfWeek.includes(new Date(`${d}T00:00:00Z`).getUTCDay()));
  const res = await InventoryDay.updateMany({ categoryId: { $in: categoryIds.map(oid) }, date: { $in: dates } }, { $set: patch });
  return res.modifiedCount;
}

/* ───────── Reconciliation ───────── */

export interface InventoryDiscrepancy {
  categoryId: string;
  date: DateOnly;
  field: CounterField | 'totalRooms';
  stored: number;
  expected: number;
}

/**
 * Recomputes counters from their sources of truth (active bookings, active holds,
 * active blocks, active rooms) and reports differences. With `repair`, stored
 * counters are corrected. Used by tests and by the maintenance job.
 */
export async function reconcileInventory(
  from: DateOnly,
  toExclusive: DateOnly,
  opts: { repair?: boolean; checkTotalsFrom?: DateOnly } = {},
): Promise<InventoryDiscrepancy[]> {
  const { Booking } = await import('@/modules/bookings/booking.model');
  const { InventoryHold } = await import('./inventory.models');
  const { RoomBlock } = await import('@/modules/rooms/rooms.models');

  const expected = new Map<string, { booked: number; held: number; blocked: number }>();
  const bump = (categoryId: string, date: DateOnly, field: CounterField, n: number) => {
    if (date < from || date >= toExclusive) return;
    const k = `${categoryId}|${date}`;
    const e = expected.get(k) ?? { booked: 0, held: 0, blocked: 0 };
    e[field] += n;
    expected.set(k, e);
  };

  // Cancelled and no-show bookings release every night, so only these statuses hold inventory.
  const bookings = await Booking.find(
    {
      status: { $in: ['PENDING', 'CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT'] },
      checkIn: { $lt: toExclusive },
      checkOut: { $gt: from },
      // Historical rows imported from the Excel register never consumed inventory.
      'legacy.historical': { $ne: true },
    },
    { rooms: 1, checkIn: 1, checkOut: 1 },
  ).lean();
  for (const b of bookings) {
    for (const line of b.rooms) for (const night of eachNight(b.checkIn, b.checkOut)) bump(String(line.categoryId), night, 'booked', 1);
  }
  const holds = await InventoryHold.find({ status: 'ACTIVE', checkIn: { $lt: toExclusive }, checkOut: { $gt: from } }).lean();
  for (const h of holds) for (const l of h.lines) for (const night of eachNight(h.checkIn, h.checkOut)) bump(String(l.categoryId), night, 'held', l.quantity);
  const blocks = await RoomBlock.find({ status: 'ACTIVE', startDate: { $lt: toExclusive }, endDate: { $gt: from } }).lean();
  for (const bl of blocks) for (const night of eachNight(bl.startDate, bl.endDate)) bump(String(bl.categoryId), night, 'blocked', 1);

  const days = await InventoryDay.find({ date: { $gte: from, $lt: toExclusive } }).lean();
  const counts = await activeRoomCounts([...new Set(days.map((d) => String(d.categoryId)))]);
  const totalsFrom = opts.checkTotalsFrom ?? from;
  const issues: InventoryDiscrepancy[] = [];
  const seen = new Set<string>();
  for (const d of days) {
    const k = `${d.categoryId}|${d.date}`;
    seen.add(k);
    const e = expected.get(k) ?? { booked: 0, held: 0, blocked: 0 };
    const dayIssues: InventoryDiscrepancy[] = [];
    for (const field of ['booked', 'held', 'blocked'] as CounterField[]) {
      if (d[field] !== e[field]) dayIssues.push({ categoryId: String(d.categoryId), date: d.date, field, stored: d[field], expected: e[field] });
    }
    // Past nights keep the room count they had at the time; only current/future totals must match.
    const total = counts.get(String(d.categoryId)) ?? 0;
    const checkTotal = d.date >= totalsFrom;
    if (checkTotal && d.totalRooms !== total) {
      dayIssues.push({ categoryId: String(d.categoryId), date: d.date, field: 'totalRooms', stored: d.totalRooms, expected: total });
    }
    issues.push(...dayIssues);
    if (opts.repair && dayIssues.length) {
      await InventoryDay.updateOne(
        { _id: d._id },
        { $set: { booked: e.booked, held: e.held, blocked: e.blocked, ...(checkTotal ? { totalRooms: total } : {}) } },
      );
    }
  }
  for (const [k, e] of expected) {
    if (seen.has(k)) continue;
    const [categoryId, date] = k.split('|');
    for (const field of ['booked', 'held', 'blocked'] as CounterField[]) {
      if (e[field]) issues.push({ categoryId, date, field, stored: 0, expected: e[field] });
    }
  }
  return issues;
}
