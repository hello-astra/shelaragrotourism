import { describe, expect, it } from 'vitest';
import { InventoryDay, RoomNight } from '@/modules/inventory/inventory.models';
import { reconcileInventory } from '@/modules/inventory/inventory.service';
import { assignRoom } from '@/modules/bookings/booking.service';
import { ADMIN, adminBooking, api, day, seedCategory } from './helpers';

const codeOf = (r: PromiseSettledResult<unknown>) => (r.status === 'rejected' ? (r.reason as { code?: string }).code : 'OK');

describe('concurrent booking protection', () => {
  it('never sells more rooms than exist when many requests race for the same nights', async () => {
    const { categoryId } = await seedCategory({ rooms: 3 });
    const results = await Promise.allSettled(Array.from({ length: 12 }, () => adminBooking(categoryId, day(20), day(23))));

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(3);
    expect(results.filter((r) => r.status === 'rejected').map(codeOf)).toEqual(Array(9).fill('ROOM_NOT_AVAILABLE'));

    const nights = await RoomNight.find({ categoryId, kind: 'BOOKING' }).lean();
    expect(nights).toHaveLength(9); // 3 bookings × 3 nights, each on a distinct room/night
    expect(new Set(nights.map((n) => `${n.roomId}|${n.date}`)).size).toBe(9);
    const days = await InventoryDay.find({ categoryId, date: { $in: [day(20), day(21), day(22)] } }).lean();
    expect(days.every((d) => d.booked === 3 && d.booked <= d.totalRooms)).toBe(true);
    expect(await reconcileInventory(day(0), day(60))).toEqual([]);
  });

  it('keeps overlapping stays from sharing the last room', async () => {
    const { categoryId } = await seedCategory({ rooms: 1 });
    const stays: [number, number][] = [
      [10, 13],
      [12, 15],
      [14, 16],
      [9, 11],
      [13, 14],
    ];
    const attempts = stays.flatMap(([a, b]) => Array.from({ length: 3 }, () => adminBooking(categoryId, day(a), day(b))));
    const results = await Promise.allSettled(attempts);
    const won = results.filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof adminBooking>>> => r.status === 'fulfilled').map((r) => r.value);
    expect(won.length).toBeGreaterThan(0);
    // No two confirmed stays overlap on any night.
    const nightsTaken = won.flatMap((b) => b.rooms[0].nightly.map((n) => n.date));
    expect(new Set(nightsTaken).size).toBe(nightsTaken.length);
    const days = await InventoryDay.find({ categoryId }).lean();
    expect(days.every((d) => d.booked <= 1)).toBe(true);
    expect(await reconcileInventory(day(0), day(60))).toEqual([]);
  });

  it('lets only as many website holds succeed as there are rooms', async () => {
    const { categoryId } = await seedCategory({ rooms: 2 });
    const body = { checkIn: day(40), checkOut: day(42), rooms: [{ categoryId, adults: 2, children: 0 }] };
    const responses = await Promise.all(Array.from({ length: 8 }, () => api().post('/api/v1/public/holds').send(body)));
    expect(responses.filter((r) => r.status === 201)).toHaveLength(2);
    const rejected = responses.filter((r) => r.status !== 201);
    expect(rejected.every((r) => r.status === 409 && r.body.error.code === 'ROOM_NOT_AVAILABLE')).toBe(true);
    // A staff booking for the same nights is refused too: holds count against inventory.
    await expect(adminBooking(categoryId, day(40), day(42))).rejects.toMatchObject({ code: 'ROOM_NOT_AVAILABLE' });
    expect(await reconcileInventory(day(0), day(60))).toEqual([]);
  });

  it('allocates distinct physical rooms and refuses double-assigning one', async () => {
    const { categoryId } = await seedCategory({ rooms: 2 });
    const [a, b] = await Promise.all([adminBooking(categoryId, day(50), day(52)), adminBooking(categoryId, day(50), day(52))]);
    expect(a.rooms[0].roomId).toBeTruthy();
    expect(b.rooms[0].roomId).toBeTruthy();
    expect(String(a.rooms[0].roomId)).not.toBe(String(b.rooms[0].roomId));
    await expect(assignRoom(String(b._id), String(b.rooms[0]._id), { roomId: String(a.rooms[0].roomId) }, ADMIN)).rejects.toMatchObject({
      code: 'ROOM_OCCUPIED',
    });
  });

  it('serialises concurrent moves into the same free room', async () => {
    const { categoryId, rooms } = await seedCategory({ rooms: 3 });
    const [a, b] = await Promise.all([adminBooking(categoryId, day(55), day(57)), adminBooking(categoryId, day(55), day(57))]);
    const used = new Set([String(a.rooms[0].roomId), String(b.rooms[0].roomId)]);
    const free = rooms.find((r) => !used.has(String(r._id)))!;
    const results = await Promise.allSettled([
      assignRoom(String(a._id), String(a.rooms[0]._id), { roomId: String(free._id) }, ADMIN),
      assignRoom(String(b._id), String(b.rooms[0]._id), { roomId: String(free._id) }, ADMIN),
    ]);
    expect(results.map(codeOf).sort()).toEqual(['OK', 'ROOM_OCCUPIED']);
    const nights = await RoomNight.find({ roomId: free._id }).lean();
    expect(nights).toHaveLength(2);
    expect(new Set(nights.map((n) => String(n.bookingId))).size).toBe(1);
  });
});
