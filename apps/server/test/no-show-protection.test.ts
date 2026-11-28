import crypto from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { runGuaranteeSweep } from '@/jobs/maintenance';
import { Booking } from '@/modules/bookings/booking.model';
import { DEFAULT_SETTINGS } from '@/modules/settings/settings.defaults';
import { requiredAdvance } from '@/modules/bookings/guarantee';
import { PhoneVerification } from '@/modules/bookings/phone-verification';
import { InventoryDay } from '@/modules/inventory/inventory.models';
import { reconcileInventory } from '@/modules/inventory/inventory.service';
import { Notification } from '@/modules/notifications/notification.model';
import { Payment } from '@/modules/payments/payment.model';
import { updateSettingsSection } from '@/modules/settings/settings.service';
import { ADMIN, api, day, idem, seedCategory, staffToken } from './helpers';

const newPhone = () => `+91 9${crypto.randomInt(100_000_000, 999_999_999)}`;
const HOUR = 3_600_000;

async function verifyPhone(phone: string, email?: string) {
  const started = await api().post('/api/v1/public/phone-verifications').send({ phone }).expect(201);
  expect(started.body.devCode).toMatch(/^\d{6}$/); // WhatsApp is not configured in tests
  const confirmed = await api()
    .post(`/api/v1/public/phone-verifications/${started.body.verificationId}/confirm`)
    .send({ code: started.body.devCode, email })
    .expect(200);
  return confirmed.body as { phoneToken: string; payAtHotel: { allowed: boolean; reason?: string } };
}

interface BookOpts {
  method: 'UPI' | 'CASH';
  phone: string;
  email?: string;
  phoneToken?: string | null;
  rooms?: number;
}

async function book(categoryId: string, checkIn: string, checkOut: string, opts: BookOpts) {
  const rooms = Array.from({ length: opts.rooms ?? 1 }, () => ({ categoryId, adults: 2, children: 0 }));
  const hold = await api().post('/api/v1/public/holds').send({ checkIn, checkOut, rooms }).expect(201);
  return api()
    .post('/api/v1/public/bookings')
    .set('Idempotency-Key', idem())
    .send({
      checkIn,
      checkOut,
      rooms,
      holdId: hold.body._id,
      holdToken: hold.body.holdToken,
      guest: { name: 'Meera Joshi', phone: opts.phone, email: opts.email },
      paymentMethod: opts.method,
      phoneToken: opts.phoneToken,
    });
}

const booked = async (categoryId: string, date: string) => (await InventoryDay.findOne({ categoryId, date }).lean())?.booked ?? 0;

beforeAll(async () => {
  await updateSettingsSection('payments', { upiVpa: 'hotel@okaxis', upiPayeeName: 'Test Hotel' }, ADMIN);
});

describe('UPI advance', () => {
  it('keeps the booking pending until the advance is verified, then confirms it', async () => {
    const { categoryId } = await seedCategory({ rooms: 2 });
    const res = await book(categoryId, day(20), day(22), { method: 'UPI', phone: newPhone() });
    expect(res.status).toBe(201);
    const b = res.body.booking;
    const advance = requiredAdvance(b.pricing.grandTotal, DEFAULT_SETTINGS.guarantee);
    expect(b).toMatchObject({ status: 'PENDING', guarantee: { kind: 'ADVANCE', advanceAmount: advance } });
    expect(b.guaranteeState).toMatchObject({ action: 'PAY_ADVANCE', advanceOutstanding: advance });
    expect(new Date(b.guarantee.deadline).getTime()).toBeGreaterThan(Date.now() + 2.9 * HOUR);
    expect(b.guaranteePolicy.join(' ')).toMatch(/advance/i);

    const submitted = await api()
      .post(`/api/v1/public/bookings/${b.ref}/upi-payment`)
      .set('X-Booking-Token', res.body.bookingToken)
      .send({ amount: advance, reference: `UTR${crypto.randomInt(1e9, 9e9)}` })
      .expect(201);
    expect(submitted.body.guaranteeState).toMatchObject({ action: 'AWAIT_VERIFICATION', advanceOutstanding: 0 });

    // A reference waiting for verification keeps the booking even after the deadline.
    await Booking.updateOne({ _id: b._id }, { $set: { 'guarantee.deadline': new Date(Date.now() - 60_000) } });
    await runGuaranteeSweep();
    expect((await Booking.findById(b._id).lean())!.status).toBe('PENDING');

    const payment = await Payment.findOne({ bookingId: b._id }).lean();
    const { token } = await staffToken();
    await api().post(`/api/v1/admin/payments/${payment!._id}/verify`).set('Authorization', `Bearer ${token}`).expect(200);
    const after = await Booking.findById(b._id).lean();
    expect(after).toMatchObject({ status: 'CONFIRMED', guarantee: { securedBy: 'PAYMENT' } });
    expect(after!.confirmedAt).toBeTruthy();
    expect(await Notification.countDocuments({ bookingId: b._id, event: 'BOOKING_CONFIRMED', audience: 'GUEST' })).toBeGreaterThan(0);
  });

  it('releases a booking whose advance was not paid in time', async () => {
    const { categoryId } = await seedCategory({ rooms: 1 });
    const res = await book(categoryId, day(24), day(25), { method: 'UPI', phone: newPhone(), email: 'late.payer@example.com' });
    const b = res.body.booking;
    expect(await booked(categoryId, day(24))).toBe(1);

    await Booking.updateOne({ _id: b._id }, { $set: { 'guarantee.deadline': new Date(Date.now() - 60_000) } });
    const sweep = await runGuaranteeSweep();
    expect(sweep.released).toBeGreaterThanOrEqual(1);
    const after = await Booking.findById(b._id).lean();
    expect(after).toMatchObject({ status: 'CANCELLED', guarantee: { released: 'ADVANCE_UNPAID' }, cancellation: { fee: 0 } });
    expect(after!.finance.balanceDue).toBe(0);
    expect(await booked(categoryId, day(24))).toBe(0);
    expect(await Notification.countDocuments({ bookingId: b._id, event: 'BOOKING_RELEASED', audience: 'GUEST' })).toBeGreaterThan(0);
    expect(await reconcileInventory(day(0), day(60))).toEqual([]);
  });

  it('gives the guest a fresh window when a submitted reference is rejected', async () => {
    const { categoryId } = await seedCategory({ rooms: 1 });
    const res = await book(categoryId, day(26), day(27), { method: 'UPI', phone: newPhone() });
    const b = res.body.booking;
    await api()
      .post(`/api/v1/public/bookings/${b.ref}/upi-payment`)
      .set('X-Booking-Token', res.body.bookingToken)
      .send({ amount: b.guarantee.advanceAmount, reference: `UTR${crypto.randomInt(1e9, 9e9)}` })
      .expect(201);
    await Booking.updateOne({ _id: b._id }, { $set: { 'guarantee.deadline': new Date(Date.now() - 60_000) } });
    const payment = await Payment.findOne({ bookingId: b._id }).lean();
    const { token } = await staffToken();
    await api().post(`/api/v1/admin/payments/${payment!._id}/reject`).set('Authorization', `Bearer ${token}`).send({ reason: 'Not on statement' }).expect(200);
    const after = await Booking.findById(b._id).lean();
    expect(after!.status).toBe('PENDING');
    expect(after!.guarantee!.deadline!.getTime()).toBeGreaterThan(Date.now() + HOUR);
  });
});

describe('pay at hotel', () => {
  it('requires a mobile number verified by a one-time code', async () => {
    // Refused attempts leave their room holds in place until they expire.
    const { categoryId } = await seedCategory({ rooms: 3 });
    const phone = newPhone();
    const missing = await book(categoryId, day(30), day(31), { method: 'CASH', phone });
    expect(missing.status).toBe(400);
    expect(missing.body.error.code).toBe('PHONE_NOT_VERIFIED');

    const other = await verifyPhone(newPhone());
    const wrongPhone = await book(categoryId, day(30), day(31), { method: 'CASH', phone, phoneToken: other.phoneToken });
    expect(wrongPhone.body.error.code).toBe('PHONE_NOT_VERIFIED');

    const started = await api().post('/api/v1/public/phone-verifications').send({ phone }).expect(201);
    const tooSoon = await api().post('/api/v1/public/phone-verifications').send({ phone }).expect(429);
    expect(tooSoon.body.error.code).toBe('OTP_TOO_SOON');
    const wrongCode = started.body.devCode === '000000' ? '111111' : '000000';
    const bad = await api().post(`/api/v1/public/phone-verifications/${started.body.verificationId}/confirm`).send({ code: wrongCode }).expect(422);
    expect(bad.body.error).toMatchObject({ code: 'OTP_INVALID', message: expect.stringMatching(/4 attempts left/) });
    const ok = await api().post(`/api/v1/public/phone-verifications/${started.body.verificationId}/confirm`).send({ code: started.body.devCode }).expect(200);
    expect(ok.body.payAtHotel.allowed).toBe(true);
    const reused = await api().post(`/api/v1/public/phone-verifications/${started.body.verificationId}/confirm`).send({ code: started.body.devCode }).expect(422);
    expect(reused.body.error.code).toBe('OTP_USED');

    const res = await book(categoryId, day(30), day(31), { method: 'CASH', phone, phoneToken: ok.body.phoneToken });
    expect(res.status).toBe(201);
    expect(res.body.booking.guarantee).toMatchObject({ kind: 'PAY_AT_HOTEL' });
    expect(res.body.booking.guarantee.phoneVerifiedAt).toBeTruthy();
  });

  it('keeps an early booking tentative until the guest reconfirms in the window', async () => {
    const { categoryId } = await seedCategory({ rooms: 1 });
    const phone = newPhone();
    const { phoneToken } = await verifyPhone(phone);
    const res = await book(categoryId, day(32), day(33), { method: 'CASH', phone, phoneToken, email: 'meera@example.com' });
    const b = res.body.booking;
    expect(b.status).toBe('PENDING');
    expect(b.guaranteeState).toMatchObject({ action: 'WAIT_TO_RECONFIRM', secured: false });
    expect(new Date(b.guarantee.deadline).getTime()).toBeGreaterThan(new Date(b.guarantee.reconfirmFrom).getTime());

    // The confirmation message carries a link that opens the booking without signing in.
    const pending = await Notification.findOne({ bookingId: b._id, event: 'BOOKING_PENDING', channel: 'EMAIL' }).lean();
    const token = decodeURIComponent(pending!.body.match(/\?t=([^\s&]+)/)![1]);
    await api().get(`/api/v1/public/bookings/${b.ref}`).set('X-Booking-Token', token).expect(200);

    const early = await api().post(`/api/v1/public/bookings/${b.ref}/reconfirm`).set('X-Booking-Token', token).expect(422);
    expect(early.body.error.code).toBe('RECONFIRM_NOT_OPEN');

    // The window opens: the guest is asked once.
    await Booking.updateOne({ _id: b._id }, { $set: { 'guarantee.reconfirmFrom': new Date(Date.now() - 60_000) } });
    await runGuaranteeSweep();
    await runGuaranteeSweep();
    expect(await Notification.countDocuments({ bookingId: b._id, event: 'RECONFIRM_REQUEST', channel: 'EMAIL' })).toBe(1);
    const request = await Notification.findOne({ bookingId: b._id, event: 'RECONFIRM_REQUEST', channel: 'EMAIL' }).lean();
    expect(request!.body).toMatch(/action=confirm/);

    const ok = await api().post(`/api/v1/public/bookings/${b.ref}/reconfirm`).set('X-Booking-Token', token).expect(200);
    expect(ok.body).toMatchObject({ status: 'CONFIRMED', guarantee: { securedBy: 'GUEST' }, guaranteeState: { action: null, secured: true } });
    await api().post(`/api/v1/public/bookings/${b.ref}/reconfirm`).set('X-Booking-Token', token).expect(200);
  });

  it('confirms at once when booked inside the reconfirmation window', async () => {
    const { categoryId } = await seedCategory({ rooms: 1 });
    const phone = newPhone();
    const { phoneToken } = await verifyPhone(phone);
    const res = await book(categoryId, day(1), day(2), { method: 'CASH', phone, phoneToken });
    expect(res.body.booking).toMatchObject({ status: 'CONFIRMED', guarantee: { kind: 'PAY_AT_HOTEL', securedBy: 'GUEST' } });
    expect(res.body.booking.guaranteeState.arrivalReleaseAt).toBeTruthy();
  });

  it('releases unconfirmed bookings and then asks that guest for an advance', async () => {
    const { categoryId } = await seedCategory({ rooms: 2 });
    const phone = newPhone();
    const { phoneToken } = await verifyPhone(phone);
    const res = await book(categoryId, day(34), day(35), { method: 'CASH', phone, phoneToken });
    const b = res.body.booking;
    await Booking.updateOne(
      { _id: b._id },
      { $set: { 'guarantee.reconfirmFrom': new Date(Date.now() - 2 * HOUR), 'guarantee.deadline': new Date(Date.now() - HOUR) } },
    );
    await runGuaranteeSweep();
    expect(await Booking.findById(b._id).lean()).toMatchObject({ status: 'CANCELLED', guarantee: { released: 'NOT_RECONFIRMED' } });
    expect(await booked(categoryId, day(34))).toBe(0);

    await PhoneVerification.deleteMany({ phoneKey: phone.replace(/\D/g, '').slice(-10) }); // past the resend interval
    const again = await verifyPhone(phone);
    expect(again.payAtHotel).toMatchObject({ allowed: false, reason: 'NO_SHOW_HISTORY' });
    const refused = await book(categoryId, day(36), day(37), { method: 'CASH', phone, phoneToken: again.phoneToken });
    expect(refused.status).toBe(422);
    expect(refused.body.error).toMatchObject({ code: 'PAY_AT_HOTEL_NOT_ALLOWED', details: { reason: 'NO_SHOW_HISTORY' } });
    expect((await book(categoryId, day(36), day(37), { method: 'UPI', phone })).status).toBe(201);
  });

  it('limits rooms, nights and unpaid bookings per mobile number', async () => {
    const { categoryId } = await seedCategory({ rooms: 4 });
    const phone = newPhone();
    const { phoneToken } = await verifyPhone(phone);
    const rooms = await book(categoryId, day(40), day(41), { method: 'CASH', phone, phoneToken, rooms: 3 });
    expect(rooms.body.error).toMatchObject({ code: 'PAY_AT_HOTEL_NOT_ALLOWED', details: { reason: 'TOO_MANY_ROOMS' } });
    const nights = await book(categoryId, day(42), day(46), { method: 'CASH', phone, phoneToken });
    expect(nights.body.error).toMatchObject({ code: 'PAY_AT_HOTEL_NOT_ALLOWED', details: { reason: 'TOO_MANY_NIGHTS' } });
    expect((await book(categoryId, day(47), day(48), { method: 'CASH', phone, phoneToken })).status).toBe(201);
    const second = await book(categoryId, day(49), day(50), { method: 'CASH', phone, phoneToken });
    expect(second.body.error).toMatchObject({ code: 'PAY_AT_HOTEL_NOT_ALLOWED', details: { reason: 'ACTIVE_LIMIT' } });
  });

  it('cancels an unconfirmed, unpaid booking immediately and free of charge', async () => {
    const { categoryId } = await seedCategory({ rooms: 1 });
    const phone = newPhone();
    const { phoneToken } = await verifyPhone(phone);
    const res = await book(categoryId, day(52), day(53), { method: 'CASH', phone, phoneToken });
    expect(res.body.booking.cancellationPreview).toMatchObject({ allowed: true, mode: 'AUTO', fee: 0 });
    const cancelled = await api()
      .post(`/api/v1/public/bookings/${res.body.booking.ref}/cancellation`)
      .set('X-Booking-Token', res.body.bookingToken)
      .send({ reason: 'Plans changed' })
      .expect(200);
    expect(cancelled.body).toMatchObject({ status: 'CANCELLED', cancellation: { fee: 0 } });
    expect(await booked(categoryId, day(52))).toBe(0);
  });
});

describe('arrival-day release', () => {
  it('turns unpaid pay-at-hotel bookings into no-shows after the release time, unless staff hold the room', async () => {
    const { categoryId } = await seedCategory({ rooms: 2 });
    const first = newPhone();
    const second = newPhone();
    const a = (await book(categoryId, day(0), day(1), { method: 'CASH', phone: first, phoneToken: (await verifyPhone(first)).phoneToken })).body.booking;
    const b = (await book(categoryId, day(0), day(1), { method: 'CASH', phone: second, phoneToken: (await verifyPhone(second)).phoneToken })).body.booking;
    const { token } = await staffToken();
    await api().post(`/api/v1/admin/bookings/${b._id}/hold-for-arrival`).set('Authorization', `Bearer ${token}`).send({ hold: true }).expect(200);

    await updateSettingsSection('guarantee', { arrivalReleaseTime: '00:00' }, ADMIN);
    try {
      const sweep = await runGuaranteeSweep();
      expect(sweep.noShows).toBe(1);
    } finally {
      await updateSettingsSection('guarantee', { arrivalReleaseTime: '18:00' }, ADMIN);
    }
    expect(await Booking.findById(a._id).lean()).toMatchObject({ status: 'NO_SHOW', noShowFee: 0, guarantee: { released: 'NOT_ARRIVED' } });
    expect(await Booking.findById(b._id).lean()).toMatchObject({ status: 'CONFIRMED', guarantee: { holdForArrival: true } });
    expect(await booked(categoryId, day(0))).toBe(1);

    const detail = await api().get(`/api/v1/admin/bookings/${a._id}`).set('Authorization', `Bearer ${token}`).expect(200);
    expect(detail.body.guestHistory.noShows).toBe(1);
    expect(detail.body.booking.phoneKey).toBeUndefined();
  });
});

describe('settings', () => {
  it('rejects a release deadline that is not after the reconfirmation request', async () => {
    const { token } = await staffToken();
    const res = await api().put('/api/v1/admin/settings/guarantee').set('Authorization', `Bearer ${token}`).send({ reconfirmDeadlineHours: 48 }).expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});
