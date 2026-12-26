/**
 * Contention check against a running API: N simultaneous booking requests for the
 * last rooms of a category. Exactly `rooms` must succeed; the rest must get
 * ROOM_NOT_AVAILABLE. Cleans up after itself.
 *   npm run load:contention -- [concurrency=40]      (from the repository root)
 */
import crypto from 'node:crypto';
import 'dotenv/config';
import { addDays, todayInTimeZone } from '@hms/shared';

const API = `${process.env.API_PUBLIC_URL ?? 'http://localhost:4000'}/api/v1`;
const ADMIN = { email: process.env.ADMIN_EMAIL ?? '', password: process.env.ADMIN_PASSWORD ?? '' };
if (!['localhost', '127.0.0.1'].includes(new URL(API).hostname)) throw new Error('This script creates bookings; run it against a local API only.');
if (!ADMIN.email || !ADMIN.password) throw new Error('Set ADMIN_EMAIL and ADMIN_PASSWORD to a staff account on the local API.');
const concurrency = Number(process.argv[2] ?? 40);

async function json(res: Response) {
  const text = await res.text();
  return text ? JSON.parse(text) : undefined;
}

async function main() {
  const login = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...ADMIN, audience: 'admin' }),
  });
  const token = (await json(login)).accessToken as string;
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  // Far-future dates so existing bookings do not interfere.
  const today = todayInTimeZone('Asia/Kolkata');
  const offset = 300 + Math.floor(Math.random() * 40);
  const checkIn = addDays(today, offset);
  const checkOut = addDays(today, offset + 2);
  const categories = await json(await fetch(`${API}/admin/rooms/categories`, { headers: auth }));
  const target = categories.reduce((a: any, b: any) => (b.activeRoomCount < a.activeRoomCount ? b : a));

  const started = Date.now();
  const results = await Promise.all(
    Array.from({ length: concurrency }, async (_, i) => {
      const t0 = performance.now();
      const res = await fetch(`${API}/admin/bookings`, {
        method: 'POST',
        headers: { ...auth, 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ checkIn, checkOut, rooms: [{ categoryId: target._id, adults: 2, children: 0 }], guest: { name: `Load Test ${i}`, phone: '+91 90000 00000' } }),
      });
      const body = await json(res);
      return { status: res.status, code: body?.error?.code as string | undefined, id: body?._id as string | undefined, ms: performance.now() - t0 };
    }),
  );
  const wall = Date.now() - started;
  const ok = results.filter((r) => r.status === 201);
  const conflicts = results.filter((r) => r.code === 'ROOM_NOT_AVAILABLE');
  const other = results.filter((r) => r.status !== 201 && r.code !== 'ROOM_NOT_AVAILABLE');
  const lat = results.map((r) => r.ms).sort((a, b) => a - b);
  const pct = (p: number) => Math.round(lat[Math.min(lat.length - 1, Math.floor((p / 100) * lat.length))]);

  const reconcile = await json(await fetch(`${API}/admin/inventory/reconcile?from=${checkIn}&to=${checkOut}`, { headers: auth }));
  console.log(`category        ${target.name} (${target.activeRoomCount} rooms), ${checkIn} → ${checkOut}`);
  console.log(`requests        ${concurrency} concurrent, wall time ${wall} ms`);
  console.log(`succeeded       ${ok.length} (expected ${target.activeRoomCount})`);
  console.log(`not available   ${conflicts.length}`);
  console.log(`other errors    ${other.length}${other.length ? ` ${JSON.stringify(other.slice(0, 3))}` : ''}`);
  console.log(`latency         p50 ${pct(50)} ms · p95 ${pct(95)} ms · max ${pct(100)} ms`);
  console.log(`reconciliation  ${reconcile.count} discrepancies`);

  for (const r of ok) {
    await fetch(`${API}/admin/bookings/${r.id}/cancel`, { method: 'POST', headers: auth, body: JSON.stringify({ reason: 'Load test clean-up', fee: 0 }) });
  }
  console.log(`clean-up        cancelled ${ok.length} test bookings`);
  if (ok.length !== target.activeRoomCount || other.length) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
