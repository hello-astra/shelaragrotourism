/**
 * End-to-end booking lifecycle demonstration against a running API (local only; needs rooms and a UPI ID).
 *   npm run demo:lifecycle      (from the repository root)
 * Every step goes through the public HTTP API exactly as the website and admin apps do.
 */
import crypto from 'node:crypto';
import 'dotenv/config';
import { addDays, formatMoney, monthKey, todayInTimeZone } from '@hms/shared';

const API = `${process.env.API_PUBLIC_URL ?? 'http://localhost:4000'}/api/v1`;
const ADMIN = { email: process.env.ADMIN_EMAIL ?? '', password: process.env.ADMIN_PASSWORD ?? '' };
if (!['localhost', '127.0.0.1'].includes(new URL(API).hostname)) throw new Error('This script creates bookings; run it against a local API only.');
if (!ADMIN.email || !ADMIN.password) throw new Error('Set ADMIN_EMAIL and ADMIN_PASSWORD to a staff account on the local API.');

let step = 0;
const log = (title: string, detail = '') => console.log(`\n${String(++step).padStart(2, '0')}. ${title}${detail ? `\n    ${detail.split('\n').join('\n    ')}` : ''}`);

async function call<T = any>(method: string, path: string, opts: { body?: unknown; token?: string; headers?: Record<string, string> } = {}): Promise<{ status: number; body: T; headers: Headers }> {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
      ...opts.headers,
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  const body = text ? JSON.parse(text) : undefined;
  if (res.status >= 400 && !opts.headers?.['x-expect-error']) throw new Error(`${method} ${path} → ${res.status} ${text.slice(0, 300)}`);
  return { status: res.status, body, headers: res.headers };
}

async function main() {
  const today = todayInTimeZone('Asia/Kolkata');
  const checkIn = addDays(today, 45);
  const checkOut = addDays(today, 47);
  const guest = { name: 'Demo Guest', email: `demo.${crypto.randomBytes(3).toString('hex')}@example.com`, phone: '+91 98765 01234' };

  const search = await call('GET', `/public/availability?checkIn=${checkIn}&checkOut=${checkOut}&adults=2`);
  const option = search.body.categories.find((c: any) => c.bookable);
  if (!option) throw new Error('Nothing bookable for the demo dates');
  log('Guest searches availability', `${checkIn} → ${checkOut}, 2 adults: ${search.body.categories.map((c: any) => `${c.category.name} ${c.available} left @ ${formatMoney(c.stayTotal)}`).join('; ')}`);

  const rooms = [{ categoryId: option.category._id, adults: 2, children: 0 }];
  const hold = await call('POST', '/public/holds', { body: { checkIn, checkOut, rooms } });
  log('Rooms held during checkout', `hold ${hold.body._id} expires ${hold.body.expiresAt}; quote ${formatMoney(hold.body.quote.grandTotal)}`);

  const quote = await call('POST', '/public/quote', { body: { checkIn, checkOut, rooms, couponCode: 'WELCOME10', email: guest.email } });
  log('Coupon WELCOME10 checked', `${quote.body.coupon?.applied ? 'applied' : `not applied (${quote.body.coupon?.message})`}; total ${formatMoney(quote.body.grandTotal)}`);

  // The guest pays the full total by UPI first, then books with the transaction reference.
  const key = crypto.randomUUID();
  const utr = `UTR${Date.now()}`.slice(0, 16);
  const payment = { amount: quote.body.grandTotal, reference: utr };
  const payload = { checkIn, checkOut, rooms, holdId: hold.body._id, holdToken: hold.body.holdToken, guest, couponCode: 'WELCOME10', paymentMethod: 'UPI', payment };
  const booked = await call('POST', '/public/bookings', { body: payload, headers: { 'Idempotency-Key': key } });
  const replay = await call('POST', '/public/bookings', { body: payload, headers: { 'Idempotency-Key': key } });
  const ref = booked.body.booking.ref;
  const bookingToken = booked.body.bookingToken;
  log(
    'Guest pays by UPI and books (idempotent)',
    `${formatMoney(payment.amount)} paid (UTR ${utr}) → ref ${ref}, status ${booked.body.booking.status}, payment pending verification\nretry with the same Idempotency-Key → same ref ${replay.body.booking.ref}, Idempotent-Replayed: ${replay.headers.get('idempotent-replayed')}`,
  );

  const login = await call('POST', '/auth/login', { body: { ...ADMIN, audience: 'admin' } });
  const token = login.body.accessToken;
  const list = await call('GET', `/admin/bookings?q=${ref}`, { token });
  const id = list.body.items[0]._id;
  const detail = await call('GET', `/admin/bookings/${id}`, { token });
  const pending = detail.body.payments.find((p: any) => p.status === 'PENDING_VERIFICATION');
  await call('POST', `/admin/payments/${pending._id}/verify`, { token });
  log('Staff verify the UPI payment against the bank statement', `payment ${pending._id} → VERIFIED, booking confirmed`);

  const changed = await call('POST', `/admin/bookings/${id}/dates`, { token, body: { checkIn, checkOut: addDays(checkOut, 1), expectedVersion: detail.body.booking.version } });
  log('Guest extends the stay by one night', `${changed.body.booking.nights} nights, new total ${formatMoney(changed.body.booking.pricing.grandTotal)}, balance ${formatMoney(changed.body.booking.finance.balanceDue)}${changed.body.warnings.length ? `\nwarnings: ${changed.body.warnings.join('; ')}` : ''}`);

  const cash = await call('POST', `/admin/bookings/${id}/payments`, { token, headers: { 'Idempotency-Key': crypto.randomUUID() }, body: { method: 'CASH', amount: 200000, stage: 'ADVANCE', note: 'Paid at the desk' } });
  log('Cash part-payment recorded', `bank advance ${formatMoney(cash.body.finance.bankAdvance)}, cash ${formatMoney(cash.body.finance.cashTotal)}, balance ${formatMoney(cash.body.finance.balanceDue)} (${cash.body.finance.paymentStatus})`);

  const cancel = await call('POST', `/public/bookings/${ref}/cancellation`, { headers: { 'X-Booking-Token': bookingToken }, body: { reason: 'Plans changed' } });
  log('Guest requests cancellation', `status ${cancel.body.status}, request ${cancel.body.cancellation?.requestStatus ?? '—'}, policy fee ${cancel.body.cancellation?.feePercent ?? 0}%`);

  let after = cancel.body;
  if (cancel.body.status !== 'CANCELLED') {
    const decided = await call('POST', `/admin/bookings/${id}/cancellation-request/decision`, { token, body: { approve: true, note: 'Approved per policy' } });
    after = decided.body.booking;
    log('Staff approve the request', `status ${after.status}, fee ${formatMoney(after.cancellation.fee)}, refund due ${formatMoney(after.finance.refundDue)}`);
  }
  if (after.finance.refundDue > 0) {
    const refund = await call('POST', `/admin/bookings/${id}/refunds`, { token, headers: { 'Idempotency-Key': crypto.randomUUID() }, body: { method: 'UPI', amount: after.finance.refundDue, reference: `RF${Date.now()}`.slice(0, 14) } });
    log('Refund paid back by UPI', `refunded ${formatMoney(refund.body.finance.refunded)}, payment status ${refund.body.finance.paymentStatus}`);
  }

  // A walk-in for tonight: check in, then leave a night early.
  const avail = await call('GET', `/admin/bookings/availability?checkIn=${today}&checkOut=${addDays(today, 2)}&adults=2`, { token });
  const tonight = avail.body.categories.find((c: any) => c.bookable);
  if (tonight) {
    const walkIn = await call('POST', '/admin/bookings', {
      token,
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: {
        checkIn: today,
        checkOut: addDays(today, 2),
        rooms: [{ categoryId: tonight.category._id, adults: 2, children: 0 }],
        guest: { name: 'Walk-in Guest', phone: '+91 90000 11111' },
        initialPayment: { method: 'CASH', amount: tonight.stayTotal },
      },
    });
    await call('POST', `/admin/bookings/${walkIn.body._id}/status`, { token, body: { action: 'check-in' } });
    const out = await call('POST', `/admin/bookings/${walkIn.body._id}/status`, { token, body: { action: 'check-out' } });
    log('Walk-in checked in and out a night early', `${walkIn.body.ref}: room ${out.body.booking.rooms[0].roomNumber}, stay shortened to ${out.body.booking.nights} night(s); refund due ${formatMoney(out.body.booking.finance.refundDue)}`);
  }

  const register = await call('GET', `/admin/finance/register?month=${monthKey(checkIn)}&includeCancelled=true&q=${ref}`, { token });
  const row = register.body.rows[0];
  log('Booking register row', `Sr ${row.srNo} | ${row.guestName} | rate ${formatMoney(row.rate)} | ${row.checkIn}→${row.checkOut} | rooms ${row.rooms} × nights ${row.nights} = RNS ${row.roomNights} | total ${formatMoney(row.totalAmount)} | bank adv ${formatMoney(row.bankAdvance)} | cash ${formatMoney(row.cash)} | refunded ${formatMoney(row.refunded)} | ${row.status}`);

  const summary = await call('GET', `/admin/finance/summary?fromMonth=${monthKey(today)}&toMonth=${monthKey(today)}`, { token });
  const m = summary.body.months[0];
  log(`Monthly summary ${m.period} (${summary.body.basis.period} basis)`, `RNS ${m.roomNights} | bank ${formatMoney(m.bankTotal)} | room revenue ${formatMoney(m.roomRevenue)} | total revenue ${formatMoney(m.totalRevenue)} | cash (${summary.body.cashHolderLabel}) ${formatMoney(m.cash)}`);

  const audit = await call('GET', `/admin/audit-logs/bookings/${id}`, { token });
  log('Audit trail', audit.body.slice().reverse().map((a: any) => `${a.at.slice(11, 19)} ${a.actor.name}: ${a.summary}`).join('\n'));

  const reconcile = await call('GET', '/admin/inventory/reconcile', { token });
  log('Inventory reconciliation', `${reconcile.body.count} discrepancies between counters and bookings/holds/blocks`);
}

main().catch((err) => {
  console.error(`\nDemo failed: ${err.message}`);
  process.exit(1);
});
