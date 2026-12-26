import { Types } from 'mongoose';
import { addDays, diffDays, eachNight, maxDate, type DateOnly, type HousekeepingStatus, type RoomBoardEntryDTO } from '@hms/shared';
import type { Actor } from '@/core/context';
import { badRequest, conflict, isDuplicateKeyError, notFound, unprocessable } from '@/core/errors';
import { slugify } from '@/core/strings';
import { runInTransaction } from '@/db/mongo';
import { writeAudit } from '@/modules/audit/audit.service';
import { Booking } from '@/modules/bookings/booking.model';
import { InventoryDay, RoomNight } from '@/modules/inventory/inventory.models';
import {
  adjustTotalRooms,
  consumeInventory,
  ensureInventoryDays,
  insertRoomNights,
  releaseInventory,
  roomConflicts,
} from '@/modules/inventory/inventory.service';
import { hotelToday } from '@/modules/settings/settings.service';
import { publish } from '@/realtime/events';
import { Room, RoomBlock, RoomCategory, type RoomBlockDoc, type RoomCategoryDoc, type RoomDoc } from './rooms.models';

/* ═════════════ Categories ═════════════ */

export type CategoryInput = Omit<RoomCategoryDoc, '_id' | 'createdAt' | 'updatedAt' | 'slug' | 'images'> & {
  slug?: string;
  images?: { url: string; alt?: string; mediaId?: string }[];
};

function validateCategory(input: Partial<CategoryInput>, existing?: RoomCategoryDoc) {
  const merged = { ...existing, ...input };
  if (merged.maxAdults! > merged.maxOccupancy!) throw badRequest('INVALID_OCCUPANCY', 'Max adults cannot exceed max occupancy');
  if (merged.baseOccupancy! > merged.maxOccupancy!) throw badRequest('INVALID_OCCUPANCY', 'Base occupancy cannot exceed max occupancy');
}

function mapDuplicate(err: unknown): never {
  if (isDuplicateKeyError(err, 'slug')) throw conflict('DUPLICATE_SLUG', 'Another category already uses this URL slug');
  if (isDuplicateKeyError(err, 'number')) throw conflict('DUPLICATE_ROOM_NUMBER', 'A room with this number already exists');
  throw err;
}

export async function listCategories(opts: { activeOnly?: boolean } = {}) {
  const categories = await RoomCategory.find(opts.activeOnly ? { isActive: true } : {}).sort({ sortOrder: 1, name: 1 }).lean();
  const counts = await Room.aggregate<{ _id: Types.ObjectId; total: number; active: number }>([
    { $group: { _id: '$categoryId', total: { $sum: 1 }, active: { $sum: { $cond: [{ $eq: ['$status', 'ACTIVE'] }, 1, 0] } } } },
  ]);
  const byId = new Map(counts.map((c) => [String(c._id), c]));
  return categories.map((c) => ({ ...c, roomCount: byId.get(String(c._id))?.total ?? 0, activeRoomCount: byId.get(String(c._id))?.active ?? 0 }));
}

export async function getCategory(idOrSlug: string) {
  const filter = Types.ObjectId.isValid(idOrSlug) && idOrSlug.length === 24 ? { _id: idOrSlug } : { slug: idOrSlug.toLowerCase() };
  const category = await RoomCategory.findOne(filter).lean();
  if (!category) throw notFound('Room category');
  return category;
}

export async function createCategory(input: CategoryInput, actor: Actor) {
  validateCategory(input);
  const doc = await RoomCategory.create({ ...input, slug: slugify(input.slug || input.name) }).catch(mapDuplicate);
  await writeAudit({ actor, action: 'category.created', entityType: 'RoomCategory', entityId: String(doc._id), entityRef: doc.name, summary: `Created category ${doc.name}` });
  return doc.toObject();
}

export async function updateCategory(id: string, patch: Partial<CategoryInput>, actor: Actor) {
  const existing = await RoomCategory.findById(id).lean();
  if (!existing) throw notFound('Room category');
  validateCategory(patch, existing as RoomCategoryDoc);
  const update: Record<string, unknown> = { ...patch };
  if (patch.slug !== undefined) update.slug = slugify(patch.slug || patch.name || existing.name);
  const updated = await RoomCategory.findByIdAndUpdate(id, { $set: update }, { returnDocument: 'after', runValidators: true }).lean().catch(mapDuplicate);
  await writeAudit({ actor, action: 'category.updated', entityType: 'RoomCategory', entityId: id, entityRef: existing.name, summary: `Updated category ${existing.name}`, before: existing, after: updated });
  if (patch.basePrice !== undefined || patch.weekendPrice !== undefined) {
    const today = await hotelToday();
    publish({ type: 'inventory.changed', categoryIds: [id], from: today, to: addDays(today, 365), reason: 'price-change' });
  }
  return updated!;
}

export async function deleteCategory(id: string, actor: Actor) {
  const [rooms, bookings] = await Promise.all([Room.countDocuments({ categoryId: id }), Booking.countDocuments({ 'rooms.categoryId': id })]);
  if (rooms || bookings) {
    throw conflict('CATEGORY_IN_USE', 'This category has rooms or bookings. Deactivate it instead of deleting.', { rooms, bookings });
  }
  const deleted = await RoomCategory.findByIdAndDelete(id).lean();
  if (!deleted) throw notFound('Room category');
  await InventoryDay.deleteMany({ categoryId: deleted._id });
  await writeAudit({ actor, action: 'category.deleted', entityType: 'RoomCategory', entityId: id, entityRef: deleted.name, summary: `Deleted category ${deleted.name}` });
}

/* ═════════════ Rooms ═════════════ */

export async function listRooms(filter: { categoryId?: string; status?: string } = {}) {
  const query: Record<string, unknown> = {};
  if (filter.categoryId) query.categoryId = new Types.ObjectId(filter.categoryId);
  if (filter.status) query.status = filter.status;
  const [rooms, categories] = await Promise.all([Room.find(query).lean(), RoomCategory.find({}, { name: 1 }).lean()]);
  const names = new Map(categories.map((c) => [String(c._id), c.name]));
  return rooms
    .map((r) => ({ ...r, categoryName: names.get(String(r.categoryId)) }))
    .sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }));
}

export async function createRoom(input: { number: string; categoryId: string; floor?: string; status?: 'ACTIVE' | 'INACTIVE'; notes?: string }, actor: Actor) {
  const category = await RoomCategory.findById(input.categoryId).lean();
  if (!category) throw notFound('Room category');
  const today = await hotelToday();
  const room = await runInTransaction(async (session) => {
    const [doc] = await Room.create([{ ...input, categoryId: category._id, status: input.status ?? 'ACTIVE' }], { session });
    if (doc.status === 'ACTIVE') await adjustTotalRooms(session, category._id, 1, today);
    await writeAudit({ actor, action: 'room.created', entityType: 'Room', entityId: String(doc._id), entityRef: doc.number, summary: `Created room ${doc.number} (${category.name})`, session });
    return doc.toObject();
  }).catch(mapDuplicate);
  publish({ type: 'inventory.changed', categoryIds: [String(category._id)], from: today, to: addDays(today, 400), reason: 'room-created' });
  return room;
}

export async function updateRoom(id: string, patch: { number?: string; floor?: string; notes?: string; housekeeping?: HousekeepingStatus }, actor: Actor) {
  const before = await Room.findById(id).lean();
  if (!before) throw notFound('Room');
  const updated = await Room.findByIdAndUpdate(id, { $set: patch }, { returnDocument: 'after', runValidators: true }).lean().catch(mapDuplicate);
  if (patch.number && patch.number !== before.number) {
    await Booking.updateMany({ 'rooms.roomId': before._id }, { $set: { 'rooms.$[l].roomNumber': patch.number } }, { arrayFilters: [{ 'l.roomId': before._id }] });
    await RoomBlock.updateMany({ roomId: before._id }, { $set: { roomNumber: patch.number } });
  }
  await writeAudit({ actor, action: 'room.updated', entityType: 'Room', entityId: id, entityRef: before.number, summary: `Updated room ${before.number}`, before, after: updated });
  return updated!;
}

/** Activates/deactivates a room or moves it to another category, keeping inventory totals consistent. */
export async function changeRoomInventory(id: string, change: { status?: 'ACTIVE' | 'INACTIVE'; categoryId?: string }, actor: Actor) {
  const today = await hotelToday();
  const result = await runInTransaction(async (session) => {
    const room = await Room.findById(id).session(session);
    if (!room) throw notFound('Room');
    const before = room.toObject();
    const nextStatus = change.status ?? room.status;
    const nextCategory = change.categoryId ? new Types.ObjectId(change.categoryId) : room.categoryId;
    if (nextStatus === room.status && String(nextCategory) === String(room.categoryId)) return { room: before, categories: [] as string[] };

    const future = await RoomNight.find({ roomId: room._id, date: { $gte: today } }, { date: 1, kind: 1, bookingId: 1 }, { session }).limit(5).lean();
    if (future.length) {
      throw conflict('ROOM_HAS_ALLOCATIONS', `Room ${room.number} has upcoming bookings or blocks. Move them first.`, {
        nights: future.map((f) => ({ date: f.date, kind: f.kind })),
      });
    }
    if (change.categoryId && !(await RoomCategory.exists({ _id: nextCategory }).session(session))) throw notFound('Room category');
    if (room.status === 'ACTIVE') await adjustTotalRooms(session, room.categoryId, -1, today);
    if (nextStatus === 'ACTIVE') await adjustTotalRooms(session, nextCategory, 1, today);
    room.status = nextStatus;
    room.categoryId = nextCategory;
    await room.save({ session });
    await writeAudit({
      actor,
      action: 'room.inventory_changed',
      entityType: 'Room',
      entityId: id,
      entityRef: room.number,
      summary: `Room ${room.number}: ${before.status} → ${nextStatus}${String(before.categoryId) !== String(nextCategory) ? ', category changed' : ''}`,
      before,
      after: room.toObject(),
      session,
    });
    return { room: room.toObject(), categories: [...new Set([String(before.categoryId), String(nextCategory)])] };
  });
  if (result.categories.length) {
    publish({ type: 'inventory.changed', categoryIds: result.categories, from: today, to: addDays(today, 400), reason: 'room-inventory' });
  }
  return result.room;
}

export async function deleteRoom(id: string, actor: Actor) {
  const today = await hotelToday();
  await runInTransaction(async (session) => {
    const room = await Room.findById(id).session(session);
    if (!room) throw notFound('Room');
    const used = (await RoomNight.exists({ roomId: room._id }).session(session)) || (await Booking.exists({ 'rooms.roomId': room._id }).session(session));
    if (used) throw conflict('ROOM_IN_USE', 'This room has booking history. Set it to inactive instead of deleting.');
    if (room.status === 'ACTIVE') await adjustTotalRooms(session, room.categoryId, -1, today);
    await room.deleteOne({ session });
    await writeAudit({ actor, action: 'room.deleted', entityType: 'Room', entityId: id, entityRef: room.number, summary: `Deleted room ${room.number}`, session });
  });
}

/* ═════════════ Blocks (maintenance / owner use) ═════════════ */

export async function listBlocks(filter: { status?: 'ACTIVE' | 'RELEASED'; roomId?: string; from?: DateOnly; to?: DateOnly }) {
  const query: Record<string, unknown> = {};
  if (filter.status) query.status = filter.status;
  if (filter.roomId) query.roomId = new Types.ObjectId(filter.roomId);
  if (filter.from) query.endDate = { $gt: filter.from };
  if (filter.to) query.startDate = { $lte: filter.to };
  return RoomBlock.find(query).sort({ startDate: 1 }).limit(500).lean();
}

export async function createBlock(
  input: { roomId: string; startDate: DateOnly; endDate: DateOnly; reason: RoomBlockDoc['reason']; note?: string },
  actor: Actor,
) {
  const length = diffDays(input.startDate, input.endDate);
  if (length < 1) throw badRequest('INVALID_DATES', 'The block must cover at least one night (end date is exclusive)');
  if (length > 366) throw badRequest('INVALID_DATES', 'Blocks are limited to one year; deactivate the room for longer periods');
  const room = await Room.findById(input.roomId).lean();
  if (!room) throw notFound('Room');
  if (room.status !== 'ACTIVE') throw unprocessable('ROOM_INACTIVE', 'Inactive rooms are already out of inventory');
  const nights = eachNight(input.startDate, input.endDate);
  await ensureInventoryDays([room.categoryId], input.startDate, input.endDate);

  const block = await runInTransaction(async (session) => {
    const clashes = await roomConflicts(session, room._id, nights);
    if (clashes.length) {
      const refs = await Booking.find({ _id: { $in: clashes.flatMap((c) => (c.bookingId ? [c.bookingId] : [])) } }, { ref: 1 }, { session }).lean();
      throw conflict('ROOM_OCCUPIED', `Room ${room.number} is allocated on ${clashes.map((c) => c.date).join(', ')}`, {
        nights: clashes,
        bookings: refs.map((r) => r.ref),
      });
    }
    await consumeInventory(session, [{ categoryId: room.categoryId, quantity: 1 }], nights, 'blocked');
    const [doc] = await RoomBlock.create(
      [{ roomId: room._id, roomNumber: room.number, categoryId: room.categoryId, startDate: input.startDate, endDate: input.endDate, reason: input.reason, note: input.note, createdBy: { userId: actor.userId, name: actor.name } }],
      { session },
    );
    await insertRoomNights(session, nights.map((date) => ({ roomId: room._id, categoryId: room.categoryId, date, kind: 'BLOCK' as const, blockId: doc._id })));
    await writeAudit({
      actor,
      action: 'room.blocked',
      entityType: 'Room',
      entityId: String(room._id),
      entityRef: room.number,
      summary: `Room ${room.number} blocked ${input.startDate} → ${input.endDate} (${input.reason.toLowerCase().replace('_', ' ')})`,
      session,
    });
    return doc.toObject();
  });
  publish({ type: 'inventory.changed', categoryIds: [String(room.categoryId)], from: input.startDate, to: input.endDate, reason: 'room-blocked' });
  return block;
}

/** Ends a block today (past nights stay recorded as blocked) or removes a future block entirely. */
export async function releaseBlock(id: string, actor: Actor) {
  const today = await hotelToday();
  const result = await runInTransaction(async (session) => {
    const block = await RoomBlock.findOne({ _id: id, status: 'ACTIVE' }).session(session);
    if (!block) throw notFound('Active block');
    const releaseFrom = maxDate(block.startDate, today);
    const nights = releaseFrom < block.endDate ? eachNight(releaseFrom, block.endDate) : [];
    await releaseInventory(session, [{ categoryId: block.categoryId, quantity: 1 }], nights, 'blocked');
    await RoomNight.deleteMany({ blockId: block._id, date: { $in: nights } }, { session });
    if (block.startDate >= today) {
      block.status = 'RELEASED';
    } else {
      block.endDate = releaseFrom;
    }
    block.releasedAt = new Date();
    block.releasedBy = { userId: actor.userId, name: actor.name };
    await block.save({ session });
    await writeAudit({ actor, action: 'room.block_released', entityType: 'Room', entityId: String(block.roomId), entityRef: block.roomNumber, summary: `Block on room ${block.roomNumber} released from ${releaseFrom}`, session });
    return { block: block.toObject(), from: releaseFrom };
  });
  publish({ type: 'inventory.changed', categoryIds: [String(result.block.categoryId)], from: result.from, to: addDays(result.from, 366), reason: 'block-released' });
  return result.block;
}

/* ═════════════ Room board (front desk) ═════════════ */

export async function roomBoard(date: DateOnly): Promise<{ date: DateOnly; rooms: RoomBoardEntryDTO[]; unassigned: unknown[] }> {
  const rooms = await listRooms({ status: 'ACTIVE' });
  const previous = addDays(date, -1);
  const nights = await RoomNight.find({ date: { $in: [date, previous] }, roomId: { $in: rooms.map((r) => r._id) } }).lean();
  const bookingIds = [...new Set(nights.filter((n) => n.bookingId).map((n) => String(n.bookingId)))];
  const blockIds = [...new Set(nights.filter((n) => n.blockId).map((n) => String(n.blockId)))];
  const [bookings, blocks, unassignedBookings] = await Promise.all([
    Booking.find({ _id: { $in: bookingIds } }, { ref: 1, guest: 1, status: 1, checkIn: 1, checkOut: 1 }).lean(),
    RoomBlock.find({ _id: { $in: blockIds } }, { reason: 1, note: 1 }).lean(),
    Booking.find(
      { status: { $in: ['PENDING', 'CONFIRMED', 'CHECKED_IN'] }, needsRoomAssignment: true, checkIn: { $lte: date }, checkOut: { $gt: date } },
      { ref: 1, guest: 1, rooms: 1, checkIn: 1, checkOut: 1, status: 1 },
    ).lean(),
  ]);
  const bookingById = new Map(bookings.map((b) => [String(b._id), b]));
  const blockById = new Map(blocks.map((b) => [String(b._id), b]));

  const entries: RoomBoardEntryDTO[] = rooms.map((room) => {
    const tonight = nights.find((n) => String(n.roomId) === String(room._id) && n.date === date);
    const lastNight = nights.find((n) => String(n.roomId) === String(room._id) && n.date === previous && n.bookingId);
    const departing = lastNight ? bookingById.get(String(lastNight.bookingId)) : undefined;
    const departingToday = !!departing && departing.checkOut === date && departing.status === 'CHECKED_IN';
    const roomDto = { ...room, _id: String(room._id), categoryId: String(room.categoryId) } as RoomBoardEntryDTO['room'];
    if (tonight?.kind === 'BLOCK') {
      const block = blockById.get(String(tonight.blockId));
      return { room: roomDto, state: 'BLOCKED', block: block ? { _id: String(block._id), reason: block.reason, note: block.note } : undefined, departingToday };
    }
    const booking = tonight?.bookingId ? bookingById.get(String(tonight.bookingId)) : departingToday ? departing : undefined;
    if (booking) {
      const occupied = booking.status === 'CHECKED_IN';
      return {
        room: roomDto,
        state: occupied ? 'OCCUPIED' : 'RESERVED',
        booking: { _id: String(booking._id), ref: booking.ref, guestName: booking.guest.name, status: booking.status, checkIn: booking.checkIn, checkOut: booking.checkOut },
        arrivingToday: booking.checkIn === date,
        departingToday,
      };
    }
    return { room: roomDto, state: 'AVAILABLE', departingToday: false };
  });

  const unassigned = unassignedBookings.flatMap((b) =>
    b.rooms
      .filter((l) => !l.roomId)
      .map((l) => ({ bookingId: String(b._id), ref: b.ref, guestName: b.guest.name, lineId: String(l._id), categoryId: String(l.categoryId), categoryName: l.categoryName, checkIn: b.checkIn, checkOut: b.checkOut, status: b.status })),
  );
  return { date, rooms: entries, unassigned };
}

export async function setHousekeeping(id: string, housekeeping: HousekeepingStatus, actor: Actor): Promise<RoomDoc> {
  return updateRoom(id, { housekeeping }, actor);
}
