import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays } from '@hms/shared';
import { signPayload } from '@/modules/channels/adapters/generic.adapter';
import { ChannelEvent } from '@/modules/channels/channel.models';
import { Booking } from '@/modules/bookings/booking.model';
import { cancelBooking } from '@/modules/bookings/booking.service';
import { InventoryDay } from '@/modules/inventory/inventory.models';
import { reconcileInventory } from '@/modules/inventory/inventory.service';
import { Notification } from '@/modules/notifications/notification.model';
import { ADMIN, adminBooking, api, day, seedCategory, staffToken } from './helpers';

let token: string;
let categoryId: string;
let connectionId: string;
let secret: string;

function signedPost(connId: string, key: string, body: unknown, opts: { timestamp?: number; badSignature?: boolean } = {}) {
  const raw = JSON.stringify(body);
  const ts = opts.timestamp ?? Math.floor(Date.now() / 1000);
  return api()
    .post(`/api/v1/webhooks/channels/${connId}`)
    .set('Content-Type', 'application/json')
    .set('X-HMS-Timestamp', String(ts))
    .set('X-HMS-Signature', opts.badSignature ? 'sha256=deadbeef' : signPayload(key, ts, raw))
    .send(raw);
}

function reservation(id: string, checkIn: string, checkOut: string, extra: Record<string, unknown> = {}) {
  const nights: { date: string; amount: number }[] = [];
  for (let d = checkIn; d < checkOut; d = addDays(d, 1)) nights.push({ date: d, amount: 520000 });
  return {
    id,
    checkIn,
    checkOut,
    guest: { name: 'Karan Mehta', email: 'relay+karan@ota.example', phone: '9811111111' },
    rooms: [{ roomTypeCode: 'DLX', ratePlanCode: 'EP', adults: 2, children: 0, nightly: nights }],
    commission: { percent: 18 },
    paymentModel: 'OTA_COLLECT',
    ...extra,
  };
}

const booked = async (cat: string, date: string) => (await InventoryDay.findOne({ categoryId: cat, date }).lean())?.booked ?? 0;

beforeAll(async () => {
  ({ token } = await staffToken());
  ({ categoryId } = await seedCategory({ rooms: 2, basePrice: 450000 }));
  const created = await api()
    .post('/api/v1/admin/channels')
    .set('Authorization', `Bearer ${token}`)
    .send({ channel: 'GENERIC_API', name: 'Channel manager relay', settings: { defaultSourceChannel: 'MAKEMYTRIP' } })
    .expect(201);
  connectionId = created.body.connection._id;
  secret = created.body.generatedSecret;
  expect(secret).toBeTruthy();
  expect(created.body.connection.credentialKeys).toContain('webhookSecret');
  await api().put(`/api/v1/admin/channels/${connectionId}/mappings`).set('Authorization', `Bearer ${token}`).send({ mappings: [{ categoryId, otaRoomTypeCode: 'DLX', otaRatePlanCode: 'EP' }] }).expect(200);
  await api().post(`/api/v1/admin/channels/${connectionId}/status`).set('Authorization', `Bearer ${token}`).send({ status: 'ACTIVE' }).expect(200);
});

describe('inbound OTA reservations (Generic API adapter)', () => {
  it('creates one booking per reservation and treats redeliveries as duplicates', async () => {
    const body = { events: [{ eventId: 'evt-new-1', type: 'RESERVATION_NEW', reservation: reservation('MMT-1001', day(20), day(22)) }] };
    const first = await signedPost(connectionId, secret, body).expect(200);
    expect(first.body.results[0]).toMatchObject({ status: 'PROCESSED' });
    const again = await signedPost(connectionId, secret, body).expect(200);
    expect(again.body.results[0]).toMatchObject({ status: 'DUPLICATE', bookingRef: first.body.results[0].bookingRef });

    const bookings = await Booking.find({ 'channelRef.otaReservationId': 'MMT-1001' }).lean();
    expect(bookings).toHaveLength(1);
    expect(bookings[0]).toMatchObject({ source: 'OTA', channel: 'MAKEMYTRIP', createdVia: 'INTEGRATION', status: 'CONFIRMED' });
    expect(bookings[0].pricing.grandTotal).toBe(1040000); // OTA amounts, not our prices
    expect(bookings[0].otaCommission?.amount).toBe(187200);
    expect(await booked(categoryId, day(20))).toBe(1);
  });

  it('rejects unsigned, mis-signed and replayed-old requests', async () => {
    const body = { events: [{ eventId: 'evt-bad', type: 'RESERVATION_NEW', reservation: reservation('MMT-BAD', day(24), day(25)) }] };
    expect((await signedPost(connectionId, secret, body, { badSignature: true }).expect(401)).body.error.code).toBe('INVALID_SIGNATURE');
    expect((await signedPost(connectionId, secret, body, { timestamp: Math.floor(Date.now() / 1000) - 3600 }).expect(401)).body.error.code).toBe('INVALID_SIGNATURE');
    expect((await signedPost(connectionId, 'wrong-secret', body).expect(401)).body.error.code).toBe('INVALID_SIGNATURE');
    expect(await Booking.countDocuments({ 'channelRef.otaReservationId': 'MMT-BAD' })).toBe(0);
  });

  it('applies modifications and cancellations to the shared inventory, ignoring stale versions', async () => {
    await signedPost(connectionId, secret, { events: [{ eventId: 'evt-n-2', type: 'RESERVATION_NEW', reservation: reservation('MMT-2002', day(30), day(32), { version: 1 }) }] }).expect(200);
    const modified = await signedPost(connectionId, secret, {
      events: [{ eventId: 'evt-m-2', type: 'RESERVATION_MODIFIED', reservation: reservation('MMT-2002', day(30), day(33), { version: 3 }) }],
    }).expect(200);
    expect(modified.body.results[0].status).toBe('PROCESSED');
    let booking = (await Booking.findOne({ 'channelRef.otaReservationId': 'MMT-2002' }).lean())!;
    expect(booking).toMatchObject({ checkOut: day(33), nights: 3 });
    expect(await booked(categoryId, day(32))).toBe(1);

    const stale = await signedPost(connectionId, secret, {
      events: [{ eventId: 'evt-m-2-old', type: 'RESERVATION_MODIFIED', reservation: reservation('MMT-2002', day(30), day(31), { version: 2 }) }],
    }).expect(200);
    expect(stale.body.results[0].status).toBe('IGNORED');

    await signedPost(connectionId, secret, { events: [{ eventId: 'evt-c-2', type: 'RESERVATION_CANCELLED', reservation: reservation('MMT-2002', day(30), day(33), { version: 4 }) }] }).expect(200);
    booking = (await Booking.findOne({ 'channelRef.otaReservationId': 'MMT-2002' }).lean())!;
    expect(booking.status).toBe('CANCELLED');
    expect(await booked(categoryId, day(30))).toBe(0);
    expect(await reconcileInventory(day(0), day(60))).toEqual([]);
  });

  it('never oversells: an OTA reservation for a full night is flagged, not booked', async () => {
    const a = await adminBooking(categoryId, day(40), day(41));
    await adminBooking(categoryId, day(40), day(41));
    const res = await signedPost(connectionId, secret, { events: [{ eventId: 'evt-over', type: 'RESERVATION_NEW', reservation: reservation('MMT-3003', day(40), day(41)) }] }).expect(200);
    expect(res.body.results[0]).toMatchObject({ status: 'FAILED', errorCode: 'ROOM_NOT_AVAILABLE' });
    expect(await booked(categoryId, day(40))).toBe(2);
    expect(await Notification.countDocuments({ event: 'CHANNEL_SYNC_ERROR', channel: 'IN_APP' })).toBeGreaterThan(0);

    // After staff free a room, the stored event can be retried from the inbox.
    await cancelBooking(String(a._id), { reason: 'Guest moved', fee: 0 }, ADMIN);
    const event = await ChannelEvent.findOne({ eventId: 'evt-over' }).lean();
    const retried = await api().post(`/api/v1/admin/channels/events/${event!._id}/retry`).set('Authorization', `Bearer ${token}`).expect(200);
    expect(retried.body.status).toBe('PROCESSED');
    expect(await booked(categoryId, day(40))).toBe(2);
  });

  it('fails clearly on unmapped room types', async () => {
    const r = reservation('MMT-4004', day(45), day(46));
    r.rooms[0].roomTypeCode = 'SUITE-X';
    const res = await signedPost(connectionId, secret, { events: [{ eventId: 'evt-unmapped', type: 'RESERVATION_NEW', reservation: r }] }).expect(200);
    expect(res.body.results[0]).toMatchObject({ status: 'FAILED', errorCode: 'UNMAPPED_ROOM_TYPE' });
  });
});

describe('outbound ARI and partner gating', () => {
  let server: http.Server;
  const received: { headers: http.IncomingHttpHeaders; body: string }[] = [];

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        received.push({ headers: req.headers, body });
        res.writeHead(200).end('{}');
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  it('pushes signed availability, rates and restrictions to the configured endpoint', async () => {
    const port = (server.address() as AddressInfo).port;
    await api()
      .patch(`/api/v1/admin/channels/${connectionId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ settings: { endpointUrl: `http://127.0.0.1:${port}/ari`, rateAdjustmentPercent: 10 } })
      .expect(200);
    const test = await api().post(`/api/v1/admin/channels/${connectionId}/test`).set('Authorization', `Bearer ${token}`).expect(200);
    expect(test.body.ok).toBe(true);
    const sync = await api().post(`/api/v1/admin/channels/${connectionId}/sync`).set('Authorization', `Bearer ${token}`).send({ from: day(20), to: day(21) }).expect(200);
    expect(sync.body.days).toBe(2);

    const push = received.find((r) => r.body.includes('ARI_UPDATE'))!;
    const ts = Number(push.headers['x-hms-timestamp']);
    expect(push.headers['x-hms-signature']).toBe(signPayload(secret, ts, push.body));
    const payload = JSON.parse(push.body);
    const days = payload.updates[0].days;
    expect(payload.updates[0]).toMatchObject({ roomTypeCode: 'DLX', ratePlanCode: 'EP' });
    expect(days[0]).toMatchObject({ date: day(20), available: 1, rate: 495000 }); // 1 of 2 rooms sold; +10% markup
  });

  it('describes partner OTAs honestly and refuses to activate them', async () => {
    const adapters = await api().get('/api/v1/admin/channels/adapters').set('Authorization', `Bearer ${token}`).expect(200);
    const mmt = adapters.body.find((a: { channel: string }) => a.channel === 'MAKEMYTRIP');
    expect(mmt.availability).toBe('REQUIRES_PARTNER_ACCESS');
    const created = await api().post('/api/v1/admin/channels').set('Authorization', `Bearer ${token}`).send({ channel: 'AGODA', name: 'Agoda' }).expect(201);
    await api().put(`/api/v1/admin/channels/${created.body.connection._id}/mappings`).set('Authorization', `Bearer ${token}`).send({ mappings: [{ categoryId, otaRoomTypeCode: '1234' }] }).expect(200);
    const activate = await api().post(`/api/v1/admin/channels/${created.body.connection._id}/status`).set('Authorization', `Bearer ${token}`).send({ status: 'ACTIVE' }).expect(503);
    expect(activate.body.error.code).toBe('CHANNEL_REQUIRES_PARTNER_ACCESS');
  });
});
