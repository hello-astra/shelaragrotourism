import crypto from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { Booking } from '@/modules/bookings/booking.model';
import { InventoryDay, InventoryHold } from '@/modules/inventory/inventory.models';
import { Notification } from '@/modules/notifications/notification.model';
import { Payment } from '@/modules/payments/payment.model';
import { updateSettingsSection } from '@/modules/settings/settings.service';
import { ADMIN, api, day, idem, seedCategory, staffToken } from './helpers';

const guest = { name: 'Sneha Patil', phone: '+91 98220 45678', email: 'sneha@example.com' };
const utr = () => `UTR${crypto.randomInt(1e9, 9e9)}`;

async function hold(categoryId: string, checkIn: string, checkOut: string) {
  const rooms = [{ categoryId, adults: 2, children: 0 }];
  const res = await api().post('/api/v1/public/holds').send({ checkIn, checkOut, rooms }).expect(201);
  return { rooms, checkIn, checkOut, id: res.body._id as string, token: res.body.holdToken as string, total: res.body.quote.grandTotal as number };
}

function book(h: Awaited<ReturnType<typeof hold>>, paymentMethod: 'CASH' | 'UPI', payment?: { amount: number; reference: string }) {
  return api()
    .post('/api/v1/public/bookings')
    .set('Idempotency-Key', idem())
    .send({ checkIn: h.checkIn, checkOut: h.checkOut, rooms: h.rooms, holdId: h.id, holdToken: h.token, guest, paymentMethod, payment });
}

const booked = async (categoryId: string, date: string) => (await InventoryDay.findOne({ categoryId, date }).lean())?.booked ?? 0;

beforeAll(async () => {
  await updateSettingsSection('payments', { upiVpa: 'hotel@okaxis', upiPayeeName: 'Test Hotel' }, ADMIN);
});

describe('checkout payment', () => {
  it('pay at hotel: books only with the ₹1,500 advance paid, and confirms once staff verify it', async () => {
    const { categoryId } = await seedCategory({ rooms: 1, basePrice: 300000 });
    const h = await hold(categoryId, day(20), day(21));
    expect(h.total).toBe(300000);

    // No payment, or the wrong amount: no booking.
    expect((await book(h, 'CASH').expect(400)).body.error.code).toBe('VALIDATION_ERROR');
    const wrong = await book(h, 'CASH', { amount: 100000, reference: utr() }).expect(409);
    expect(wrong.body.error).toMatchObject({ code: 'PAYMENT_AMOUNT_MISMATCH', details: { required: 150000 } });
    expect(await Booking.countDocuments({ checkIn: day(20), 'rooms.categoryId': categoryId })).toBe(0);

    const res = await book(h, 'CASH', { amount: 150000, reference: utr() }).expect(201);
    const b = res.body.booking;
    expect(b).toMatchObject({ status: 'PENDING', preferredPaymentMethod: 'CASH', prepaymentRequired: 150000, finance: { pendingVerification: 150000, balanceDue: 300000 } });
    expect(b.payments).toEqual([expect.objectContaining({ method: 'UPI', amount: 150000, status: 'PENDING_VERIFICATION' })]);
    expect(await booked(categoryId, day(20))).toBe(1);

    const payment = await Payment.findOne({ bookingId: b._id }).lean();
    const { token } = await staffToken();
    await api().post(`/api/v1/admin/payments/${payment!._id}/verify`).set('Authorization', `Bearer ${token}`).expect(200);
    expect(await Booking.findById(b._id).lean()).toMatchObject({ status: 'CONFIRMED', finance: { netPaid: 150000, balanceDue: 150000 } });
  });

  it('pay at hotel: ₹1,500 at exactly ₹4,000, ₹2,000 above it', async () => {
    const { categoryId } = await seedCategory({ rooms: 2, basePrice: 400000 });
    const oneNight = await hold(categoryId, day(22), day(23));
    expect((await book(oneNight, 'CASH', { amount: 150000, reference: utr() }).expect(201)).body.booking.prepaymentRequired).toBe(150000);
    const twoNights = await hold(categoryId, day(24), day(26));
    const res = await book(twoNights, 'CASH', { amount: 150000, reference: utr() }).expect(409);
    expect(res.body.error.details.required).toBe(200000);
    expect((await book(twoNights, 'CASH', { amount: 200000, reference: utr() }).expect(201)).body.booking.prepaymentRequired).toBe(200000);
  });

  it('pay by UPI: the full total must be paid', async () => {
    const { categoryId } = await seedCategory({ rooms: 1, basePrice: 300000 });
    const h = await hold(categoryId, day(27), day(29));
    expect((await book(h, 'UPI', { amount: 150000, reference: utr() }).expect(409)).body.error.details.required).toBe(600000);
    const b = (await book(h, 'UPI', { amount: 600000, reference: utr() }).expect(201)).body.booking;
    expect(b).toMatchObject({ status: 'PENDING', prepaymentRequired: 600000, finance: { pendingVerification: 600000 } });

    const payment = await Payment.findOne({ bookingId: b._id }).lean();
    const { token } = await staffToken();
    await api().post(`/api/v1/admin/payments/${payment!._id}/verify`).set('Authorization', `Bearer ${token}`).expect(200);
    expect(await Booking.findById(b._id).lean()).toMatchObject({ status: 'CONFIRMED', finance: { paymentStatus: 'PAID', balanceDue: 0 } });
  });

  it('cancels the booking and releases the room when staff reject the payment', async () => {
    const { categoryId } = await seedCategory({ rooms: 1, basePrice: 300000 });
    const h = await hold(categoryId, day(30), day(31));
    const b = (await book(h, 'CASH', { amount: 150000, reference: utr() }).expect(201)).body.booking;
    const payment = await Payment.findOne({ bookingId: b._id }).lean();
    const { token } = await staffToken();
    await api().post(`/api/v1/admin/payments/${payment!._id}/reject`).set('Authorization', `Bearer ${token}`).send({ reason: 'Not on bank statement' }).expect(200);
    expect(await Booking.findById(b._id).lean()).toMatchObject({ status: 'CANCELLED', cancellation: { fee: 0, reason: 'UPI payment not received' } });
    expect(await booked(categoryId, day(30))).toBe(0);
  });

  it('refuses a UPI reference that was already used', async () => {
    const { categoryId } = await seedCategory({ rooms: 2, basePrice: 300000 });
    const reference = utr();
    await book(await hold(categoryId, day(32), day(33)), 'CASH', { amount: 150000, reference }).expect(201);
    const again = await book(await hold(categoryId, day(32), day(33)), 'CASH', { amount: 150000, reference }).expect(409);
    expect(again.body.error.code).toBe('DUPLICATE_PAYMENT_REFERENCE');
  });

  it('alerts staff when a guest paid but the booking could not be made', async () => {
    const { categoryId } = await seedCategory({ rooms: 1, basePrice: 300000 });
    const h = await hold(categoryId, day(34), day(35));
    await InventoryHold.updateOne({ _id: h.id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    const reference = utr();
    expect((await book(h, 'CASH', { amount: 150000, reference }).expect(409)).body.error.code).toBe('HOLD_EXPIRED');
    expect(await Notification.countDocuments({ audience: 'STAFF', subject: `Paid by UPI but not booked — UTR ${reference}` })).toBeGreaterThan(0);
  });

  it('extends the room hold while the guest pays, up to twice the hold time', async () => {
    const { categoryId } = await seedCategory({ rooms: 1 });
    const h = await hold(categoryId, day(36), day(37));
    await InventoryHold.updateOne({ _id: h.id }, { $set: { expiresAt: new Date(Date.now() + 60_000) } });
    const res = await api().post(`/api/v1/public/holds/${h.id}/extend`).set('X-Hold-Token', h.token).expect(200);
    const expiresAt = new Date(res.body.expiresAt).getTime();
    expect(expiresAt).toBeGreaterThan(Date.now() + 14 * 60_000);
    expect(expiresAt).toBeLessThanOrEqual(Date.now() + 15 * 60_000 + 1000);
    await api().post(`/api/v1/public/holds/${h.id}/extend`).set('X-Hold-Token', 'x'.repeat(32)).expect(404);
  });

  it('takes no website bookings while the hotel has no UPI ID', async () => {
    await updateSettingsSection('payments', { upiVpa: '' }, ADMIN);
    try {
      const { categoryId } = await seedCategory({ rooms: 1, basePrice: 300000 });
      const h = await hold(categoryId, day(38), day(39));
      expect((await book(h, 'CASH', { amount: 150000, reference: utr() }).expect(422)).body.error.code).toBe('ONLINE_PAYMENT_UNAVAILABLE');
    } finally {
      await updateSettingsSection('payments', { upiVpa: 'hotel@okaxis' }, ADMIN);
    }
  });
});
