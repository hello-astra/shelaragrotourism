import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays } from '@hms/shared';
import { pauseInlineJobs } from '@/jobs/queue';
import { signPayload } from '@/modules/channels/adapters/contract';
import { ChannelEvent, ChannelReservationPush } from '@/modules/channels/channel.models';
import { runReservationPush, scheduleReservationPush } from '@/modules/channels/channels.service';
import { Booking } from '@/modules/bookings/booking.model';
import { cancelBooking, changeDates } from '@/modules/bookings/booking.service';
import { InventoryDay } from '@/modules/inventory/inventory.models';
import { reconcileInventory } from '@/modules/inventory/inventory.service';
import { Notification } from '@/modules/notifications/notification.model';
import { ADMIN, adminBooking, api, day, seedCategory, staffToken } from './helpers';

let token: string;
let categoryId: string;
let connectionId: string;
let secret: string;

/* A fake channel-manager endpoint that records every message it receives. */
let server: http.Server;
let respondStatus = 200;
const received: { headers: http.IncomingHttpHeaders; body: string }[] = [];
const endpoint = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}/stayflexi`;
const messages = (type: string) => received.filter((r) => r.body.includes(`"type":"${type}"`)).map((r) => ({ ...r, json: JSON.parse(r.body) }));
/** Latest availability push starting on `date` (activation also schedules a background full-year push). */
const ariFrom = (date: string) => messages('ARI_UPDATE').filter((m) => m.json.updates[0]?.days[0]?.date === date).at(-1)!;

const auth = (req: ReturnType<ReturnType<typeof api>['get']>) => req.set('Authorization', `Bearer ${token}`);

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

/** Every key anywhere in a JSON value. */
function keysOf(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((v) => keysOf(v, out));
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) (out.add(k), keysOf(v, out));
  return out;
}

const booked = async (cat: string, date: string) => (await InventoryDay.findOne({ categoryId: cat, date }).lean())?.booked ?? 0;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      received.push({ headers: req.headers, body });
      res.writeHead(respondStatus).end('{}');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));

  ({ token } = await staffToken());
  ({ categoryId } = await seedCategory({ rooms: 2, basePrice: 450000 }));
  const created = await auth(api().post('/api/v1/admin/channels'))
    .send({ channel: 'STAYFLEXI', name: 'Stayflexi', propertyCode: 'SFX-4821', settings: { defaultSourceChannel: 'MAKEMYTRIP' } })
    .expect(201);
  connectionId = created.body.connection._id;
  secret = created.body.generatedSecret;
  expect(secret).toBeTruthy();
  expect(created.body.connection.credentialKeys).toContain('webhookSecret');
  await auth(api().put(`/api/v1/admin/channels/${connectionId}/mappings`)).send({ mappings: [{ categoryId, otaRoomTypeCode: 'DLX', otaRatePlanCode: 'EP' }] }).expect(200);
  await auth(api().post(`/api/v1/admin/channels/${connectionId}/status`)).send({ status: 'ACTIVE' }).expect(200);
});

afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe('connecting a channel manager', () => {
  it('only connects channel managers, never an OTA directly', async () => {
    const adapters = await auth(api().get('/api/v1/admin/channels/adapters')).expect(200);
    expect(adapters.body.map((a: { channel: string }) => a.channel).sort()).toEqual(['GENERIC_API', 'STAYFLEXI']);
    const ota = await auth(api().post('/api/v1/admin/channels')).send({ channel: 'AGODA', name: 'Agoda' }).expect(400);
    expect(ota.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('shares bookings and availability by default; rates and restrictions stay in the channel manager', async () => {
    const conn = await auth(api().get(`/api/v1/admin/channels/${connectionId}`)).expect(200);
    expect(conn.body).toMatchObject({ channel: 'STAYFLEXI', supported: true, settings: { pushAvailability: true, pushReservations: true, pushRates: false, pushRestrictions: false } });
    expect(conn.body.webhookUrl).toContain(`/api/v1/webhooks/channels/${connectionId}`);
  });
});

describe('inbound OTA reservations (Stayflexi → us)', () => {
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

  it('attributes the channel manager’s own bookings (channel DIRECT) to Stayflexi', async () => {
    const res = await signedPost(connectionId, secret, { events: [{ eventId: 'evt-sfx-be', type: 'RESERVATION_NEW', reservation: reservation('SFX-77', day(26), day(27), { channel: 'DIRECT' }) }] }).expect(200);
    expect(res.body.results[0].status).toBe('PROCESSED');
    expect(await Booking.findOne({ 'channelRef.otaReservationId': 'SFX-77' }).lean()).toMatchObject({ source: 'OTA', channel: 'STAYFLEXI' });
  });

  it('rejects unsigned, mis-signed and replayed-old requests; accepts the secret as a bearer token', async () => {
    const body = { events: [{ eventId: 'evt-bad', type: 'RESERVATION_NEW', reservation: reservation('MMT-BAD', day(24), day(25)) }] };
    expect((await signedPost(connectionId, secret, body, { badSignature: true }).expect(401)).body.error.code).toBe('INVALID_SIGNATURE');
    expect((await signedPost(connectionId, secret, body, { timestamp: Math.floor(Date.now() / 1000) - 3600 }).expect(401)).body.error.code).toBe('INVALID_SIGNATURE');
    expect((await signedPost(connectionId, 'wrong-secret', body).expect(401)).body.error.code).toBe('INVALID_SIGNATURE');
    const raw = JSON.stringify(body);
    await api().post(`/api/v1/webhooks/channels/${connectionId}`).set('Content-Type', 'application/json').send(raw).expect(401);
    await api().post(`/api/v1/webhooks/channels/${connectionId}`).set('Content-Type', 'application/json').set('Authorization', 'Bearer nope').send(raw).expect(401);
    expect(await Booking.countDocuments({ 'channelRef.otaReservationId': 'MMT-BAD' })).toBe(0);

    const ok = await api().post(`/api/v1/webhooks/channels/${connectionId}`).set('Content-Type', 'application/json').set('Authorization', `Bearer ${secret}`).send(raw).expect(200);
    expect(ok.body.results[0].status).toBe('PROCESSED');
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
    const retried = await auth(api().post(`/api/v1/admin/channels/events/${event!._id}/retry`)).expect(200);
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

describe('outbound to Stayflexi (us → channel manager)', () => {
  beforeAll(async () => {
    // Run pushes explicitly instead of from the debounced queue.
    pauseInlineJobs(true);
    await auth(api().patch(`/api/v1/admin/channels/${connectionId}`))
      .send({ settings: { endpointUrl: endpoint() }, credentials: { apiKey: 'sfx-api-key' } })
      .expect(200);
  });

  it('pushes availability with the Stayflexi API key; rates only once switched on', async () => {
    const test = await auth(api().post(`/api/v1/admin/channels/${connectionId}/test`)).expect(200);
    expect(test.body.ok).toBe(true);
    await auth(api().post(`/api/v1/admin/channels/${connectionId}/sync`)).send({ from: day(20), to: day(21) }).expect(200);
    let push = ariFrom(day(20));
    expect(push.headers.authorization).toBe('Bearer sfx-api-key');
    expect(push.headers['x-hms-signature']).toBe(signPayload(secret, Number(push.headers['x-hms-timestamp']), push.body));
    expect(push.json).toMatchObject({ propertyCode: 'SFX-4821', updates: [{ roomTypeCode: 'DLX' }] });
    expect(push.json.updates[0].days[0]).toEqual({ date: day(20), available: 1 }); // 1 of 2 rooms sold; no rate

    await auth(api().patch(`/api/v1/admin/channels/${connectionId}`)).send({ settings: { pushRates: true, rateAdjustmentPercent: 10 } }).expect(200);
    await auth(api().post(`/api/v1/admin/channels/${connectionId}/sync`)).send({ from: day(20), to: day(21) }).expect(200);
    push = ariFrom(day(20));
    expect(push.json.updates[0].days[0]).toMatchObject({ date: day(20), available: 1, rate: 495000 }); // +10%
    await auth(api().patch(`/api/v1/admin/channels/${connectionId}`)).send({ settings: { pushRates: false } }).expect(200);
  });

  it('shares a front-desk booking — booking details only, never payment data — then its changes and cancellation', async () => {
    // Pending (unpaid) bookings hold the room too, so they are shared regardless of payment.
    const booking = await adminBooking(categoryId, day(50), day(52), { status: 'PENDING', specialRequests: 'Ground floor please' });
    const id = String(booking._id);
    await scheduleReservationPush(id);
    expect(await ChannelReservationPush.findOne({ bookingId: id }).lean()).toMatchObject({ status: 'PENDING', bookingRef: booking.ref });

    expect(await runReservationPush(connectionId, id)).toMatchObject({ status: 'SENT', type: 'RESERVATION_NEW' });
    const sent = messages('RESERVATION_PUSH').at(-1)!;
    expect(sent.headers.authorization).toBe('Bearer sfx-api-key');
    expect(sent.json.event).toMatchObject({
      eventId: `${booking.ref}:v1`,
      type: 'RESERVATION_NEW',
      reservation: {
        id: booking.ref,
        version: 1,
        source: 'FRONT_DESK',
        status: 'PENDING',
        checkIn: day(50),
        checkOut: day(52),
        guest: { name: 'Asha Kulkarni', phone: '9876543210', email: 'asha@example.com' },
        rooms: [{ roomTypeCode: 'DLX', ratePlanCode: 'EP', adults: 2, children: 0 }],
        specialRequests: 'Ground floor please',
      },
    });
    const forbidden = ['amount', 'total', 'grandTotal', 'pricing', 'rate', 'nightly', 'paid', 'payment', 'paymentStatus', 'paymentMethod', 'balance', 'balanceDue', 'finance', 'upi', 'utr', 'reference'];
    expect([...keysOf(sent.json)].filter((k) => forbidden.includes(k))).toEqual([]);

    // Nothing the channel manager sees changed: nothing is re-sent.
    const before = messages('RESERVATION_PUSH').length;
    await scheduleReservationPush(id);
    expect(await runReservationPush(connectionId, id)).toMatchObject({ status: 'SENT' });
    expect(messages('RESERVATION_PUSH').length).toBe(before);
    expect(await ChannelReservationPush.findOne({ bookingId: id }).lean()).toMatchObject({ status: 'SENT', version: 1 });

    await changeDates(id, { checkIn: day(50), checkOut: day(53) }, ADMIN);
    await scheduleReservationPush(id);
    expect(await runReservationPush(connectionId, id)).toMatchObject({ status: 'SENT', type: 'RESERVATION_MODIFIED' });
    expect(messages('RESERVATION_PUSH').at(-1)!.json.event).toMatchObject({ eventId: `${booking.ref}:v2`, reservation: { checkOut: day(53), version: 2 } });

    await cancelBooking(id, { reason: 'Plans changed', fee: 0 }, ADMIN);
    await scheduleReservationPush(id);
    expect(await runReservationPush(connectionId, id)).toMatchObject({ status: 'SENT', type: 'RESERVATION_CANCELLED' });
    expect(messages('RESERVATION_PUSH').at(-1)!.json.event).toMatchObject({ type: 'RESERVATION_CANCELLED', reservation: { status: 'CANCELLED', version: 3 } });
  });

  it('never sends OTA bookings back to the channel manager', async () => {
    const ota = (await Booking.findOne({ 'channelRef.otaReservationId': 'MMT-1001' }).lean())!;
    await scheduleReservationPush(String(ota._id));
    expect(await ChannelReservationPush.countDocuments({ bookingId: ota._id })).toBe(0);
  });

  it('ignores the channel manager’s echo of a booking we shared, and flags a real change for staff instead of applying it', async () => {
    const booking = await adminBooking(categoryId, day(60), day(61));
    const echo = { events: [{ eventId: 'evt-echo-1', type: 'RESERVATION_NEW', reservation: reservation('SFX-90001', day(60), day(61), { externalRef: booking.ref }) }] };
    const res = await signedPost(connectionId, secret, echo).expect(200);
    expect(res.body.results[0]).toMatchObject({ status: 'IGNORED', bookingRef: booking.ref });
    expect(await booked(categoryId, day(60))).toBe(1); // not double-booked

    const changed = { events: [{ eventId: 'evt-echo-2', type: 'RESERVATION_MODIFIED', reservation: reservation('SFX-90001', day(60), day(63), { externalRef: booking.ref }) }] };
    const flagged = await signedPost(connectionId, secret, changed).expect(200);
    expect(flagged.body.results[0]).toMatchObject({ status: 'FAILED', errorCode: 'OWN_BOOKING_CHANGED' });
    expect((await Booking.findById(booking._id).lean())!.checkOut).toBe(day(61));
  });

  it('records unmapped categories and transient failures, and retries from the dashboard', async () => {
    const other = await seedCategory({ rooms: 1 });
    const booking = await adminBooking(other.categoryId, day(70), day(71));
    await scheduleReservationPush(String(booking._id));
    const failed = await runReservationPush(connectionId, String(booking._id));
    expect(failed).toMatchObject({ status: 'FAILED' });
    expect(failed.error).toMatch(/Not mapped/);

    await auth(api().put(`/api/v1/admin/channels/${connectionId}/mappings`))
      .send({ mappings: [{ categoryId, otaRoomTypeCode: 'DLX', otaRatePlanCode: 'EP' }, { categoryId: other.categoryId, otaRoomTypeCode: 'STD' }] })
      .expect(200);
    respondStatus = 503;
    const push = (await ChannelReservationPush.findOne({ bookingId: booking._id }).lean())!;
    const stillFailing = await auth(api().post(`/api/v1/admin/channels/pushes/${push._id}/retry`)).expect(200);
    expect(stillFailing.body).toMatchObject({ status: 'FAILED', error: expect.stringContaining('503') });

    respondStatus = 200;
    const retried = await auth(api().post(`/api/v1/admin/channels/pushes/${push._id}/retry`)).expect(200);
    expect(retried.body).toMatchObject({ status: 'SENT', type: 'RESERVATION_NEW', version: 1 });
    const list = await auth(api().get('/api/v1/admin/channels/pushes')).query({ bookingId: String(booking._id) }).expect(200);
    expect(list.body.items[0]).toMatchObject({ bookingRef: booking.ref, status: 'SENT' });
  });
});

describe('website booking engine mode', () => {
  it('switches the website to the embedded Stayflexi booking engine only with a link', async () => {
    const noLink = await auth(api().put('/api/v1/admin/channels/booking-engine')).send({ websiteBookingMode: 'STAYFLEXI_EMBED', bookingEngineUrl: '' }).expect(400);
    expect(noLink.body.error.code).toBe('VALIDATION_ERROR');
    await auth(api().put('/api/v1/admin/channels/booking-engine')).send({ bookingEngineUrl: 'http://insecure.example' }).expect(400);

    const url = 'https://bookingengine.stayflexi.com/?hotel_id=12345';
    await auth(api().put('/api/v1/admin/channels/booking-engine')).send({ websiteBookingMode: 'STAYFLEXI_EMBED', bookingEngineUrl: url, bookingEngineDisplay: 'NEW_TAB' }).expect(200);
    const site = await api().get('/api/v1/public/site').expect(200);
    expect(site.body.booking.engine).toEqual({ mode: 'STAYFLEXI_EMBED', url, display: 'NEW_TAB' });

    await auth(api().put('/api/v1/admin/channels/booking-engine')).send({ websiteBookingMode: 'NATIVE' }).expect(200);
    expect((await api().get('/api/v1/public/site').expect(200)).body.booking.engine).toEqual({ mode: 'NATIVE' });
  });
});
