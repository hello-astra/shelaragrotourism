import { afterEach, describe, expect, it } from 'vitest';
import { addDays, monthKey, startOfNextMonth } from '@hms/shared';
import { cancelBooking, createBooking } from '@/modules/bookings/booking.service';
import { bookingRegister, financialSummary } from '@/modules/finance/finance.service';
import { Payment } from '@/modules/payments/payment.model';
import { changePaymentStatus, recordPayment } from '@/modules/payments/payments.service';
import { DEFAULT_SETTINGS } from '@/modules/settings/settings.defaults';
import { updateSettingsSection } from '@/modules/settings/settings.service';
import { ADMIN, adminBooking, api, day, idem, seedCategory, staffToken } from './helpers';

afterEach(async () => {
  await updateSettingsSection('finance', DEFAULT_SETTINGS.finance, ADMIN);
});

describe('payment ledger', () => {
  it('keeps advance (bank), final (bank) and cash collections separate', async () => {
    const { categoryId } = await seedCategory({ rooms: 2, basePrice: 350000 });
    const b = await adminBooking(categoryId, day(10), day(13)); // 3 nights × ₹3,500
    expect(b.pricing.grandTotal).toBe(1050000);
    await recordPayment(String(b._id), { method: 'UPI', amount: 300000, reference: 'UTR100000000001' }, ADMIN);
    await recordPayment(String(b._id), { method: 'BANK_TRANSFER', amount: 250000, reference: 'NEFT2000001', stage: 'FINAL' }, ADMIN);
    const last = await recordPayment(String(b._id), { method: 'CASH', amount: 500000, stage: 'FINAL' }, ADMIN);
    expect(last.finance).toMatchObject({
      bankAdvance: 300000,
      bankFinal: 250000,
      bankTotal: 550000,
      cashTotal: 500000,
      paid: 1050000,
      netPaid: 1050000,
      balanceDue: 0,
      paymentStatus: 'PAID',
    });
  });

  it('is idempotent and refuses a UTR recorded twice', async () => {
    const { categoryId } = await seedCategory({ rooms: 1 });
    const b = await adminBooking(categoryId, day(14), day(15));
    const { token } = await staffToken();
    const key = idem();
    const body = { method: 'UPI', amount: 100000, reference: 'UTR300000000009' };
    const first = await api().post(`/api/v1/admin/bookings/${b._id}/payments`).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', key).send(body).expect(201);
    const replay = await api().post(`/api/v1/admin/bookings/${b._id}/payments`).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', key).send(body).expect(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body.payment._id).toBe(first.body.payment._id);
    const dup = await api().post(`/api/v1/admin/bookings/${b._id}/payments`).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', idem()).send(body).expect(409);
    expect(dup.body.error.code).toBe('DUPLICATE_PAYMENT_REFERENCE');
    expect(await Payment.countDocuments({ bookingId: b._id })).toBe(1);
  });

  it('voids wrong entries and limits refunds to what was received', async () => {
    const { categoryId } = await seedCategory({ rooms: 1, basePrice: 200000 });
    const b = await adminBooking(categoryId, day(16), day(17));
    const wrong = await recordPayment(String(b._id), { method: 'CASH', amount: 150000 }, ADMIN);
    await recordPayment(String(b._id), { method: 'CASH', amount: 50000 }, ADMIN);
    await changePaymentStatus(String(wrong.payment._id), 'void', ADMIN, 'Entered twice');
    await expect(recordPayment(String(b._id), { type: 'REFUND', method: 'CASH', amount: 60000 }, ADMIN)).rejects.toMatchObject({ code: 'REFUND_EXCEEDS_PAID' });
    const refund = await recordPayment(String(b._id), { type: 'REFUND', method: 'CASH', amount: 20000 }, ADMIN);
    expect(refund.finance).toMatchObject({ paid: 50000, refunded: 20000, netPaid: 30000, cashTotal: 50000, balanceDue: 170000, paymentStatus: 'PARTIALLY_PAID' });
    await expect(changePaymentStatus(String(wrong.payment._id), 'void', ADMIN, 'again')).rejects.toMatchObject({ code: 'INVALID_PAYMENT_STATE' });
  });

  it('counts a guest-submitted UPI payment only after staff verification', async () => {
    await updateSettingsSection('payments', { upiVpa: 'hotel@okaxis' }, ADMIN); // guests pay by UPI to the hotel's UPI ID
    const { categoryId } = await seedCategory({ rooms: 1, basePrice: 300000 });
    const b = await adminBooking(categoryId, day(18), day(19));
    const lookup = await api().post('/api/v1/public/bookings/lookup').send({ ref: b.ref, contact: '98765 43210' }).expect(200);
    const submitted = await api()
      .post(`/api/v1/public/bookings/${b.ref}/upi-payment`)
      .set('X-Booking-Token', lookup.body.bookingToken)
      .send({ amount: 300000, reference: 'UTR777777777777' })
      .expect(201);
    expect(submitted.body.finance).toMatchObject({ paid: 0, pendingVerification: 300000 });
    const pending = await Payment.findOne({ bookingId: b._id }).lean();
    const { token } = await staffToken();
    const verified = await api().post(`/api/v1/admin/payments/${pending!._id}/verify`).set('Authorization', `Bearer ${token}`).expect(200);
    expect(verified.body.status).toBe('VERIFIED');
    const detail = await api().get(`/api/v1/admin/bookings/${b._id}`).set('Authorization', `Bearer ${token}`).expect(200);
    expect(detail.body.booking.finance).toMatchObject({ paid: 300000, pendingVerification: 0, bankAdvance: 300000 });
  });

  it('only accepts the full outstanding balance from a guest, never an amount of their choosing', async () => {
    const { categoryId } = await seedCategory({ rooms: 1, basePrice: 300000 });
    const b = await adminBooking(categoryId, day(40), day(41));
    const lookup = await api().post('/api/v1/public/bookings/lookup').send({ ref: b.ref, contact: '98765 43210' }).expect(200);
    const partial = await api()
      .post(`/api/v1/public/bookings/${b.ref}/upi-payment`)
      .set('X-Booking-Token', lookup.body.bookingToken)
      .send({ amount: 100000, reference: 'UTR888888888888' })
      .expect(422);
    expect(partial.body.error).toMatchObject({ code: 'AMOUNT_MISMATCH', details: { required: 300000 } });
  });
});

describe('booking register and monthly summary', () => {
  it('reproduces the Excel register: RNS = rooms × nights, separate bank and cash columns', async () => {
    const { categoryId } = await seedCategory({ rooms: 3, basePrice: 300000 });
    const b = await createBooking(
      {
        source: 'ADMIN',
        createdVia: 'STAFF',
        checkIn: day(100),
        checkOut: day(103),
        lines: [
          { categoryId, adults: 2, children: 0 },
          { categoryId, adults: 2, children: 0 },
        ],
        guest: { name: 'Meera Joshi', phone: '9822000000' },
        manualDiscount: { kind: 'AMOUNT', value: 100000, reason: 'Regular guest' },
      },
      ADMIN,
    );
    await recordPayment(String(b._id), { method: 'UPI', amount: 500000, reference: 'UTR424242424242' }, ADMIN);
    await recordPayment(String(b._id), { method: 'CASH', amount: 600000, stage: 'FINAL' }, ADMIN);

    const register = await bookingRegister({ from: day(100), to: day(100) });
    const row = register.rows.find((r) => r.ref === b.ref)!;
    expect(row).toMatchObject({
      guestName: 'Meera Joshi',
      rate: 300000,
      rooms: 2,
      nights: 3,
      roomNights: 6,
      totalAmount: 6 * 300000 - 100000,
      bankAdvance: 500000,
      bankFinal: 0,
      cash: 600000,
      discount: 100000,
      balanceDue: 1700000 - 1100000,
    });
    expect(row.remarks).toContain('Regular guest');
    expect(register.cashHolderLabel).toBe('Kaka');
    expect(register.totals.roomNights).toBe(register.rows.reduce((s, r) => s + r.roomNights, 0));
  });

  it('splits revenue by arrival month or by night, and collections by booking or payment date', async () => {
    const { categoryId } = await seedCategory({ rooms: 2, basePrice: 400000 });
    const boundary = startOfNextMonth(day(150)); // first day of a future month
    const checkIn = addDays(boundary, -2);
    const monthA = monthKey(checkIn);
    const monthB = monthKey(boundary);
    const b = await adminBooking(categoryId, checkIn, addDays(boundary, 1)); // 2 nights in A, 1 in B
    await recordPayment(String(b._id), { method: 'UPI', amount: 400000, reference: 'UTR515151515151' }, ADMIN);

    const cancelled = await adminBooking(categoryId, checkIn, addDays(checkIn, 1));
    await cancelBooking(String(cancelled._id), { reason: 'Test', fee: 150000 }, ADMIN);

    const byArrival = await financialSummary({ fromMonth: monthA, toMonth: monthB });
    const a = byArrival.months.find((m) => m.period === monthA)!;
    const bMonth = byArrival.months.find((m) => m.period === monthB)!;
    expect(a).toMatchObject({ roomNights: 3, roomRevenue: 1200000, feeRevenue: 150000, totalRevenue: 1350000, bankAdvance: 400000, cancelledBookings: 1 });
    expect(bMonth.roomNights).toBe(0);

    await updateSettingsSection('finance', { periodBasis: 'STAY_NIGHT', collectionsBasis: 'PAYMENT_DATE' }, ADMIN);
    const byNight = await financialSummary({ fromMonth: monthA, toMonth: monthB });
    const a2 = byNight.months.find((m) => m.period === monthA)!;
    const b2 = byNight.months.find((m) => m.period === monthB)!;
    expect(a2.roomNights).toBe(2);
    expect(b2.roomNights).toBe(1);
    expect(a2.roomRevenue + b2.roomRevenue).toBe(1200000);
    // The payment was received today, which is before both months → not in either under PAYMENT_DATE.
    expect(a2.bankAdvance + b2.bankAdvance).toBe(0);
    const thisMonth = await financialSummary({ fromMonth: monthKey(day(0)), toMonth: monthKey(day(0)) });
    expect(thisMonth.months[0].bankAdvance).toBeGreaterThanOrEqual(400000);
  });

  it('keeps OTA commission separate from revenue unless configured as net', async () => {
    const { categoryId } = await seedCategory({ rooms: 1, basePrice: 500000 });
    const b = await adminBooking(categoryId, day(200), day(201), {
      source: 'OTA',
      channel: 'MAKEMYTRIP',
      channelRef: { otaReservationId: 'MMT-TEST-1' },
      otaCommission: { amount: 0, percent: 18 },
    });
    expect(b.otaCommission?.amount).toBe(90000);
    const m = monthKey(day(200));
    const gross = (await financialSummary({ fromMonth: m, toMonth: m })).months[0];
    expect(gross.otaCommission).toBeGreaterThanOrEqual(90000);
    expect(gross.netRevenue).toBe(gross.totalRevenue - gross.otaCommission);
    await updateSettingsSection('finance', { otaCommissionTreatment: 'NET' }, ADMIN);
    const net = (await financialSummary({ fromMonth: m, toMonth: m })).months[0];
    expect(net.totalRevenue).toBe(gross.totalRevenue - gross.otaCommission);
    await expect(
      adminBooking(categoryId, day(202), day(203), { source: 'OTA', channel: 'MAKEMYTRIP', channelRef: { otaReservationId: 'MMT-TEST-1' } }),
    ).rejects.toMatchObject({ code: 'DUPLICATE_OTA_RESERVATION' });
  });

  it('exports the register as an Excel workbook', async () => {
    const { token } = await staffToken();
    const res = await api()
      .get('/api/v1/admin/finance/register/export')
      .query({ from: day(0), to: day(250), format: 'xlsx' })
      .set('Authorization', `Bearer ${token}`)
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(res.headers['content-type']).toContain('spreadsheetml');
    expect((res.body as Buffer).subarray(0, 2).toString()).toBe('PK'); // xlsx is a zip
  });
});
