import { beforeAll, describe, expect, it } from 'vitest';
import { addDays, eachNight, percentOf } from '@hms/shared';
import { Booking } from '@/modules/bookings/booking.model';
import {
  addRoom,
  assignRoom,
  cancelBooking,
  changeDates,
  decideCancellationRequest,
  removeRoom,
  requestCancellation,
  transitionStatus,
  updateGuest,
} from '@/modules/bookings/booking.service';
import { expireHolds } from '@/modules/bookings/holds.service';
import { InventoryDay, InventoryHold, RoomNight } from '@/modules/inventory/inventory.models';
import { reconcileInventory, setRestrictions } from '@/modules/inventory/inventory.service';
import { updateSettingsSection } from '@/modules/settings/settings.service';
import { ADMIN, adminBooking, api, day, idem, seedCategory, staffToken } from './helpers';

const guest = { name: 'Rohan Deshmukh', email: 'rohan@example.com', phone: '+91 98200 12345' };

async function booked(categoryId: string, date: string) {
  return (await InventoryDay.findOne({ categoryId, date }).lean())?.booked ?? 0;
}

describe('website checkout', () => {
  beforeAll(async () => {
    // Website bookings are paid by UPI at checkout, which needs the hotel's UPI ID.
    await updateSettingsSection('payments', { upiVpa: 'hotel@okaxis' }, ADMIN);
  });

  it('tells a room type without rooms (not on sale yet) from one that is fully booked', async () => {
    const stay = { checkIn: day(200), checkOut: day(201) };
    const look = async (categoryId: string) => {
      const { body } = await api().get('/api/v1/public/availability').query({ ...stay, adults: 2, categoryId }).expect(200);
      const { slug } = body.categories[0].category;
      const calendar = await api().get(`/api/v1/public/categories/${slug}/calendar`).query({ from: stay.checkIn, to: stay.checkIn }).expect(200);
      return { ...body.categories[0], day: calendar.body[0] };
    };

    const empty = await look((await seedCategory({ rooms: 0 })).categoryId);
    expect(empty).toMatchObject({ available: 0, bookable: false, day: { available: 0, onSale: false } });
    expect(empty.restrictions).toContain('NO_ROOMS');

    const { categoryId } = await seedCategory({ rooms: 1 });
    expect(await look(categoryId)).toMatchObject({ available: 1, bookable: true, restrictions: [], day: { available: 1, onSale: true } });
    await api().post('/api/v1/public/holds').send({ ...stay, rooms: [{ categoryId, adults: 2, children: 0 }] }).expect(201);
    const full = await look(categoryId);
    expect(full).toMatchObject({ available: 0, bookable: false, day: { available: 0, onSale: true } });
    expect(full.restrictions).not.toContain('NO_ROOMS');
  });

  it('holds rooms, books idempotently and replays the original response', async () => {
    const { categoryId } = await seedCategory({ rooms: 2 });
    const stay = { checkIn: day(30), checkOut: day(32), rooms: [{ categoryId, adults: 2, children: 1 }] };

    const availability = await api().get('/api/v1/public/availability').query({ checkIn: stay.checkIn, checkOut: stay.checkOut, adults: 2, children: 1 }).expect(200);
    const option = availability.body.categories.find((c: { category: { _id: string } }) => c.category._id === categoryId);
    expect(option).toMatchObject({ available: 2, bookable: true });

    const hold = await api().post('/api/v1/public/holds').send(stay).expect(201);
    expect(hold.body.holdToken).toBeTruthy();
    expect(hold.body.quote.grandTotal).toBe(option.stayTotal);

    const key = idem();
    // Paid in full by UPI at checkout: booked, pending until staff verify the payment.
    const payment = { amount: hold.body.quote.grandTotal, reference: 'UTR500000000001' };
    const payload = { ...stay, holdId: hold.body._id, holdToken: hold.body.holdToken, guest, paymentMethod: 'UPI', payment };
    const first = await api().post('/api/v1/public/bookings').set('Idempotency-Key', key).send(payload).expect(201);
    expect(first.body.booking).toMatchObject({ status: 'PENDING', source: 'WEBSITE', nights: 2, roomNights: 2, prepaymentRequired: payment.amount });
    expect(first.body.booking.finance).toMatchObject({ pendingVerification: payment.amount, netPaid: 0 });
    expect(first.body.booking.remarks).toBeUndefined(); // guest view hides internal fields
    expect(first.body.bookingToken).toBeTruthy();

    const replay = await api().post('/api/v1/public/bookings').set('Idempotency-Key', key).send(payload).expect(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body.booking.ref).toBe(first.body.booking.ref);

    const misuse = await api().post('/api/v1/public/bookings').set('Idempotency-Key', key).send({ ...payload, specialRequests: 'Late arrival' }).expect(422);
    expect(misuse.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');

    expect(await Booking.countDocuments({ 'guest.email': guest.email, checkIn: stay.checkIn })).toBe(1);
    const day1 = await InventoryDay.findOne({ categoryId, date: stay.checkIn }).lean();
    expect(day1).toMatchObject({ booked: 1, held: 0 });
    expect((await InventoryHold.findById(hold.body._id).lean())?.status).toBe('CONVERTED');

    // The guest can open the booking with the returned token, but not without it.
    await api().get(`/api/v1/public/bookings/${first.body.booking.ref}`).expect(404);
    const view = await api().get(`/api/v1/public/bookings/${first.body.booking.ref}`).set('X-Booking-Token', first.body.bookingToken).expect(200);
    expect(view.body.cancellationPreview.allowed).toBe(true);
    expect(await reconcileInventory(day(0), day(60))).toEqual([]);
  });

  it('requires an Idempotency-Key and a matching hold', async () => {
    const { categoryId } = await seedCategory({ rooms: 1 });
    const stay = { checkIn: day(33), checkOut: day(34), rooms: [{ categoryId, adults: 2, children: 0 }] };
    const hold = await api().post('/api/v1/public/holds').send(stay).expect(201);
    const payment = { amount: hold.body.quote.grandTotal, reference: 'UTR500000000002' };
    const payload = { ...stay, holdId: hold.body._id, holdToken: hold.body.holdToken, guest, paymentMethod: 'UPI', payment };
    expect((await api().post('/api/v1/public/bookings').send(payload).expect(400)).body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    const wrongToken = await api().post('/api/v1/public/bookings').set('Idempotency-Key', idem()).send({ ...payload, holdToken: 'x'.repeat(32) }).expect(404);
    expect(wrongToken.body.error.code).toBe('NOT_FOUND');
    const wrongDates = await api().post('/api/v1/public/bookings').set('Idempotency-Key', idem()).send({ ...payload, checkOut: day(35) }).expect(400);
    expect(wrongDates.body.error.code).toBe('HOLD_MISMATCH');
  });

  it('expires abandoned holds and releases their inventory', async () => {
    const { categoryId } = await seedCategory({ rooms: 1 });
    const stay = { checkIn: day(36), checkOut: day(38), rooms: [{ categoryId, adults: 1, children: 0 }] };
    const hold = await api().post('/api/v1/public/holds').send(stay).expect(201);
    expect((await InventoryDay.findOne({ categoryId, date: stay.checkIn }).lean())?.held).toBe(1);
    await api().post('/api/v1/public/holds').send(stay).expect(409); // sold out while held

    await InventoryHold.updateOne({ _id: hold.body._id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    const late = await api()
      .post('/api/v1/public/bookings')
      .set('Idempotency-Key', idem())
      .send({ ...stay, holdId: hold.body._id, holdToken: hold.body.holdToken, guest, paymentMethod: 'UPI', payment: { amount: hold.body.quote.grandTotal, reference: 'UTR500000000003' } })
      .expect(409);
    expect(late.body.error.code).toBe('HOLD_EXPIRED');

    expect(await expireHolds()).toBeGreaterThanOrEqual(1);
    expect((await InventoryDay.findOne({ categoryId, date: stay.checkIn }).lean())?.held).toBe(0);
    await api().post('/api/v1/public/holds').send(stay).expect(201); // available again
    expect(await reconcileInventory(day(0), day(60))).toEqual([]);
  });

  it('applies stop-sell and minimum-stay restrictions to the website only', async () => {
    const { categoryId } = await seedCategory({ rooms: 2 });
    await setRestrictions([categoryId], day(45), day(45), { minStay: 3 });
    await setRestrictions([categoryId], day(50), day(50), { stopSell: true });
    const minStay = await api().post('/api/v1/public/holds').send({ checkIn: day(45), checkOut: day(46), rooms: [{ categoryId, adults: 2 }] }).expect(422);
    expect(minStay.body.error.details.reasons).toContain('MIN_STAY:3');
    const stop = await api().post('/api/v1/public/holds').send({ checkIn: day(49), checkOut: day(51), rooms: [{ categoryId, adults: 2 }] }).expect(422);
    expect(stop.body.error.details.reasons).toContain('STOP_SELL');
    // Staff can still sell a closed date (capacity is still enforced).
    await expect(adminBooking(categoryId, day(50), day(51))).resolves.toBeTruthy();
  });

  it('rejects past dates and stays beyond the booking window', async () => {
    const { categoryId } = await seedCategory({ rooms: 1 });
    const past = await api().post('/api/v1/public/holds').send({ checkIn: day(-1), checkOut: day(1), rooms: [{ categoryId, adults: 1 }] }).expect(400);
    expect(past.body.error.code).toBe('INVALID_DATES');
    const far = await api().post('/api/v1/public/holds').send({ checkIn: day(400), checkOut: day(401), rooms: [{ categoryId, adults: 1 }] }).expect(400);
    expect(far.body.error.code).toBe('INVALID_DATES');
  });
});

describe('staff booking list', () => {
  it('searches, filters and totals bookings server-side', async () => {
    const { categoryId } = await seedCategory({ rooms: 2, basePrice: 300000 });
    const b = await adminBooking(categoryId, day(95), day(97), { manualDiscount: { kind: 'AMOUNT', value: 50000, reason: 'Loyalty' } });
    const { token } = await staffToken();
    const byRef = await api().get('/api/v1/admin/bookings').query({ q: b.ref }).set('Authorization', `Bearer ${token}`).expect(200);
    expect(byRef.body.total).toBe(1);
    expect(byRef.body.items[0]).toMatchObject({ ref: b.ref, nights: 2, status: 'CONFIRMED' });
    expect(byRef.body.totals).toMatchObject({ chargeable: 550000, roomNights: 2 });
    const filtered = await api()
      .get('/api/v1/admin/bookings')
      .query({ status: 'CANCELLED,NO_SHOW', from: day(95), to: day(95) })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(filtered.body.items.find((i: { ref: string }) => i.ref === b.ref)).toBeUndefined();
  });
});

describe('modifications', () => {
  it('extends and shortens a stay, touching only the changed nights', async () => {
    const { categoryId } = await seedCategory({ rooms: 2, basePrice: 300000 });
    const b = await adminBooking(categoryId, day(60), day(62));
    const roomId = String(b.rooms[0].roomId);

    const extended = await changeDates(String(b._id), { checkIn: day(60), checkOut: day(64) }, ADMIN);
    expect(extended.booking).toMatchObject({ nights: 4, roomNights: 4 });
    expect(String(extended.booking.rooms[0].roomId)).toBe(roomId); // same room kept when free
    expect(extended.booking.pricing.roomCharges).toBe(4 * 300000);
    expect(await RoomNight.countDocuments({ bookingId: b._id })).toBe(4);
    expect(await booked(categoryId, day(63))).toBe(1);

    const shortened = await changeDates(String(b._id), { checkIn: day(61), checkOut: day(63) }, ADMIN);
    expect(shortened.booking.nights).toBe(2);
    expect(await booked(categoryId, day(60))).toBe(0);
    expect(await booked(categoryId, day(63))).toBe(0);
    expect((await RoomNight.find({ bookingId: b._id }).lean()).map((n) => n.date).sort()).toEqual([day(61), day(62)]);
    expect(await reconcileInventory(day(0), day(90))).toEqual([]);
  });

  it('moves the guest to another room when their room is taken on new dates', async () => {
    const { categoryId } = await seedCategory({ rooms: 2 });
    const a = await adminBooking(categoryId, day(70), day(72));
    const b = await adminBooking(categoryId, day(72), day(74));
    // Put B in A's room, then extend A over B's nights.
    await assignRoom(String(b._id), String(b.rooms[0]._id), { roomId: String(a.rooms[0].roomId) }, ADMIN);
    const result = await changeDates(String(a._id), { checkIn: day(70), checkOut: day(73) }, ADMIN);
    expect(String(result.booking.rooms[0].roomId)).not.toBe(String(a.rooms[0].roomId));
    expect(result.warnings[0]).toMatch(/moved to room/);
    expect(await reconcileInventory(day(0), day(90))).toEqual([]);
  });

  it('refuses a date change when the category is full', async () => {
    const { categoryId } = await seedCategory({ rooms: 1 });
    const a = await adminBooking(categoryId, day(80), day(81));
    await adminBooking(categoryId, day(81), day(82));
    await expect(changeDates(String(a._id), { checkIn: day(80), checkOut: day(82) }, ADMIN)).rejects.toMatchObject({ code: 'ROOM_NOT_AVAILABLE' });
    const unchanged = await Booking.findById(a._id).lean();
    expect(unchanged?.checkOut).toBe(day(81)); // transaction rolled back
    expect(await reconcileInventory(day(0), day(90))).toEqual([]);
  });

  it('adds and removes rooms and keeps totals consistent', async () => {
    const { categoryId } = await seedCategory({ rooms: 3, basePrice: 250000 });
    const b = await adminBooking(categoryId, day(85), day(87));
    const added = await addRoom(String(b._id), { categoryId, adults: 3, children: 0 }, ADMIN);
    expect(added.booking.rooms).toHaveLength(2);
    expect(added.booking.roomNights).toBe(4);
    // 3 adults in a base-2 room → one extra adult per night
    expect(added.booking.pricing.extraGuestCharges).toBe(2 * 100000);
    expect(await booked(categoryId, day(85))).toBe(2);
    const removed = await removeRoom(String(b._id), String(added.booking.rooms[1]._id), ADMIN);
    expect(removed.booking.rooms).toHaveLength(1);
    expect(removed.booking.pricing.grandTotal).toBe(2 * 250000);
    await expect(removeRoom(String(b._id), String(removed.booking.rooms[0]._id), ADMIN)).rejects.toMatchObject({ code: 'LAST_ROOM' });
    expect(await reconcileInventory(day(0), day(120))).toEqual([]);
  });

  it('rejects edits based on a stale version', async () => {
    const { categoryId } = await seedCategory({ rooms: 1 });
    const b = await adminBooking(categoryId, day(90), day(91));
    await updateGuest(String(b._id), { guest: { name: 'First Editor' }, expectedVersion: b.version }, ADMIN);
    await expect(updateGuest(String(b._id), { guest: { name: 'Second Editor' }, expectedVersion: b.version }, ADMIN)).rejects.toMatchObject({
      code: 'BOOKING_VERSION_CONFLICT',
    });
  });
});

describe('status transitions and cancellation', () => {
  it('requires room allocation to check in and releases unused nights on early check-out', async () => {
    const { categoryId } = await seedCategory({ rooms: 1 });
    const b = await adminBooking(categoryId, day(0), day(3));
    await assignRoom(String(b._id), String(b.rooms[0]._id), { roomId: null }, ADMIN);
    await expect(transitionStatus(String(b._id), 'check-in', ADMIN)).rejects.toMatchObject({ code: 'ROOMS_NOT_ASSIGNED' });
    await assignRoom(String(b._id), String(b.rooms[0]._id), { roomId: String(b.rooms[0].roomId) }, ADMIN);
    const inHouse = await transitionStatus(String(b._id), 'check-in', ADMIN);
    expect(inHouse.booking.status).toBe('CHECKED_IN');
    const out = await transitionStatus(String(b._id), 'check-out', ADMIN);
    expect(out.booking).toMatchObject({ status: 'CHECKED_OUT', checkOut: day(1), nights: 1 });
    expect(await booked(categoryId, day(1))).toBe(0);
    expect(await reconcileInventory(day(-1), day(10))).toEqual([]);
  });

  it('cannot check in before the arrival date', async () => {
    const { categoryId } = await seedCategory({ rooms: 1 });
    const b = await adminBooking(categoryId, day(5), day(6));
    await expect(transitionStatus(String(b._id), 'check-in', ADMIN)).rejects.toMatchObject({ code: 'TOO_EARLY' });
  });

  it('cancels with the policy fee, releases inventory and computes the refund due', async () => {
    const { categoryId } = await seedCategory({ rooms: 1, basePrice: 500000 });
    const b = await adminBooking(categoryId, day(5), day(7), {
      initialPayment: { method: 'UPI', amount: 600000, reference: 'UTR500000001' },
    });
    const result = await cancelBooking(String(b._id), { reason: 'Change of plans' }, ADMIN);
    // 5 days before arrival → 50% rule
    expect(result.booking.cancellation).toMatchObject({ feePercent: 50, fee: percentOf(1000000, 50) });
    expect(result.booking.finance).toMatchObject({ chargeable: 500000, netPaid: 600000, refundDue: 100000, paymentStatus: 'REFUND_DUE' });
    expect(await booked(categoryId, day(5))).toBe(0);
    expect(await RoomNight.countDocuments({ bookingId: b._id })).toBe(0);
    await expect(cancelBooking(String(b._id), { reason: 'again' }, ADMIN)).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
  });

  it('handles a guest cancellation request with staff approval', async () => {
    await updateSettingsSection('cancellation', { mode: 'REQUEST' }, ADMIN);
    const { categoryId } = await seedCategory({ rooms: 1 });
    const b = await adminBooking(categoryId, day(20), day(21));
    const requested = await requestCancellation(String(b._id), 'Flight cancelled', { type: 'GUEST', name: 'Asha' });
    expect(requested.booking.status).toBe('CONFIRMED');
    expect(requested.booking.cancellation).toMatchObject({ requestStatus: 'REQUESTED', feePercent: 0 });
    await expect(requestCancellation(String(b._id), 'again', { type: 'GUEST', name: 'Asha' })).rejects.toMatchObject({ code: 'CANCELLATION_NOT_ALLOWED' });
    const approved = await decideCancellationRequest(String(b._id), { approve: true, note: 'Approved' }, ADMIN);
    expect(approved.booking.status).toBe('CANCELLED');
    expect(approved.booking.cancellation).toMatchObject({ requestStatus: 'APPROVED', fee: 0 });
    expect(await booked(categoryId, day(20))).toBe(0);
  });

  it('marks no-shows and charges the configured fee', async () => {
    const { categoryId } = await seedCategory({ rooms: 1, basePrice: 200000 });
    const b = await adminBooking(categoryId, day(0), day(2));
    const r = await transitionStatus(String(b._id), 'no-show', ADMIN);
    expect(r.booking).toMatchObject({ status: 'NO_SHOW', noShowFee: 400000 });
    expect(r.booking.finance.chargeable).toBe(400000);
    for (const night of eachNight(day(0), day(2))) expect(await booked(categoryId, night)).toBe(0);
    expect(await reconcileInventory(day(-1), addDays(day(0), 10))).toEqual([]);
  });
});
