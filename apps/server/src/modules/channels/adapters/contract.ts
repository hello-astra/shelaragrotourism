import { z } from 'zod';
import { CHANNEL_CODES, CHANNEL_EVENT_TYPES } from '@hms/shared';
import { isProd } from '@/config/env';
import { hmacSha256Hex, timingSafeEqualStr } from '@/core/crypto';
import { AppError, badRequest, unauthorized } from '@/core/errors';
import { ChannelTransientError, type AriPushOptions, type AriUpdate, type NormalizedReservation, type OutboundReservation, type WebhookRequest } from './types';

/*
 * The channel-manager contract: an open, documented JSON format (docs/06-ota-integration.md)
 * shared by every channel-manager adapter.
 *
 * Inbound  (channel manager → us): POST /api/v1/webhooks/channels/:connectionId
 *          X-HMS-Timestamp: <unix seconds>
 *          X-HMS-Signature: sha256=<hex HMAC-SHA256(webhookSecret, `${timestamp}.${rawBody}`)>
 *          (adapters may also accept `Authorization: Bearer <webhookSecret>` for senders that cannot sign)
 * Outbound (us → channel manager): POST settings.endpointUrl with the same signature headers,
 *          plus `Authorization: Bearer <token>` when the channel manager issued one.
 *          Message types: PING · ARI_UPDATE · RESERVATION_PUSH
 */

const SIGNATURE_TOLERANCE_S = 300;
const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const amount = z.number().int().min(0);

const reservationSchema = z.object({
  id: z.string().trim().min(1).max(60),
  confirmationCode: z.string().trim().max(60).optional(),
  /** Set when the channel manager reports a booking this system pushed to it (our booking ref). */
  externalRef: z.string().trim().max(60).optional(),
  version: z.union([z.string(), z.number()]).optional(),
  channel: z.enum(CHANNEL_CODES).optional(),
  checkIn: dateOnly,
  checkOut: dateOnly,
  guest: z.object({ name: z.string().trim().min(1).max(120), email: z.string().trim().max(200).optional(), phone: z.string().trim().max(30).optional() }),
  rooms: z
    .array(
      z.object({
        roomTypeCode: z.string().trim().min(1).max(60),
        ratePlanCode: z.string().trim().max(60).optional(),
        adults: z.number().int().min(1).max(10),
        children: z.number().int().min(0).max(10).default(0),
        nightly: z.array(z.object({ date: dateOnly, amount })).optional(),
        total: amount.optional(),
      }),
    )
    .min(1)
    .max(20),
  total: amount.optional(),
  commission: z.object({ amount: amount.optional(), percent: z.number().min(0).max(50).optional() }).optional(),
  paymentModel: z.enum(['HOTEL_COLLECT', 'OTA_COLLECT']).optional(),
  specialRequests: z.string().max(1000).optional(),
  cancellationFee: amount.optional(),
});

export const contractWebhookSchema = z.object({
  events: z
    .array(
      z.object({
        eventId: z.string().trim().min(1).max(200),
        type: z.enum(CHANNEL_EVENT_TYPES),
        reservation: reservationSchema,
      }),
    )
    .min(1)
    .max(50),
});

export function signPayload(secret: string, timestamp: number, body: string | Buffer): string {
  return `sha256=${hmacSha256Hex(secret, Buffer.concat([Buffer.from(`${timestamp}.`), Buffer.isBuffer(body) ? body : Buffer.from(body)]))}`;
}

export function assertEndpoint(url: string | undefined, what = 'the endpoint URL'): string {
  if (!url) throw badRequest('NO_ENDPOINT', `Set ${what} to send bookings and availability`);
  const parsed = new URL(url);
  if (isProd && parsed.protocol !== 'https:') throw badRequest('INSECURE_ENDPOINT', 'The endpoint must use HTTPS');
  return url;
}

/** POSTs a signed JSON message. 429/5xx and network errors are transient (retried); other 4xx are permanent. */
export async function postSigned(url: string, body: unknown, auth: { signingSecret?: string; bearerToken?: string }): Promise<Response> {
  const json = JSON.stringify(body);
  const timestamp = Math.floor(Date.now() / 1000);
  if (!auth.signingSecret) throw badRequest('NO_SECRET', 'The connection has no signing secret');
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'HMS-ChannelSync/2.0',
        'X-HMS-Timestamp': String(timestamp),
        'X-HMS-Signature': signPayload(auth.signingSecret, timestamp, json),
        ...(auth.bearerToken ? { Authorization: `Bearer ${auth.bearerToken}` } : {}),
      },
      body: json,
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    throw new ChannelTransientError(`Endpoint unreachable: ${(err as Error).message}`);
  }
  if (res.status === 429 || res.status >= 500) {
    const retryAfter = Number(res.headers.get('retry-after'));
    throw new ChannelTransientError(`Endpoint responded ${res.status}`, Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : undefined);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new AppError(502, 'CHANNEL_REJECTED', `Endpoint rejected the request (${res.status}): ${text.slice(0, 200)}`);
  }
  return res;
}

export function pingPayload(propertyCode: string | undefined) {
  return { type: 'PING', propertyCode: propertyCode ?? null, at: new Date().toISOString() };
}

export function ariPayload(propertyCode: string | undefined, updates: AriUpdate[], opts: AriPushOptions) {
  return {
    type: 'ARI_UPDATE',
    propertyCode: propertyCode ?? null,
    currency: 'INR',
    amountsIn: 'paise',
    generatedAt: new Date().toISOString(),
    updates: updates.map((u) => ({
      roomTypeCode: u.otaRoomTypeCode,
      ratePlanCode: u.otaRatePlanCode ?? null,
      days: u.days.map((d) => ({
        date: d.date,
        ...(opts.availability ? { available: d.available } : {}),
        ...(opts.rates ? { rate: d.rate, extraAdultRate: d.extraAdultRate, extraChildRate: d.extraChildRate } : {}),
        ...(opts.restrictions
          ? { stopSell: d.stopSell, closedToArrival: d.closedToArrival, closedToDeparture: d.closedToDeparture, minStay: d.minStay, maxStay: d.maxStay }
          : {}),
      })),
    })),
  };
}

/** A booking made on the website or at the front desk. Booking details only — never amounts or payment data. */
export function reservationPayload(propertyCode: string | undefined, r: OutboundReservation) {
  return {
    type: 'RESERVATION_PUSH',
    propertyCode: propertyCode ?? null,
    generatedAt: new Date().toISOString(),
    event: {
      eventId: r.eventId,
      type: r.type,
      reservation: {
        id: r.reservation.id,
        version: r.reservation.version,
        source: r.reservation.source,
        status: r.reservation.status,
        checkIn: r.reservation.checkIn,
        checkOut: r.reservation.checkOut,
        guest: r.reservation.guest,
        rooms: r.reservation.rooms.map((room) => ({
          roomTypeCode: room.roomTypeCode,
          ratePlanCode: room.ratePlanCode ?? null,
          adults: room.adults,
          children: room.children,
        })),
        specialRequests: r.reservation.specialRequests ?? null,
        createdAt: r.reservation.createdAt,
      },
    },
  };
}

/**
 * Verifies an inbound request: an HMAC signature with a fresh timestamp, or — when the adapter
 * allows it, for senders that cannot sign — the webhook secret as a bearer token.
 */
export function verifyContractRequest(req: WebhookRequest, secret: string | undefined, opts: { allowBearer?: boolean } = {}): void {
  if (!secret) throw unauthorized('Connection has no webhook secret', 'INVALID_SIGNATURE');
  const signature = req.headers['x-hms-signature'];
  if (!signature && opts.allowBearer) {
    const bearer = /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? '')?.[1]?.trim();
    if (bearer && timingSafeEqualStr(bearer, secret)) return;
    throw unauthorized('Missing signature or token', 'INVALID_SIGNATURE');
  }
  const timestamp = Number(req.headers['x-hms-timestamp']);
  if (!Number.isFinite(timestamp) || Math.abs(Date.now() / 1000 - timestamp) > SIGNATURE_TOLERANCE_S) {
    throw unauthorized('Missing or stale X-HMS-Timestamp', 'INVALID_SIGNATURE');
  }
  if (!timingSafeEqualStr(signature ?? '', signPayload(secret, timestamp, req.rawBody))) {
    throw unauthorized('Signature does not match', 'INVALID_SIGNATURE');
  }
}

export function parseContractEvents(rawBody: Buffer): NormalizedReservation[] {
  let json: unknown;
  try {
    json = JSON.parse(rawBody.toString('utf8'));
  } catch {
    throw badRequest('INVALID_JSON', 'Body is not valid JSON');
  }
  const parsed = contractWebhookSchema.safeParse(json);
  if (!parsed.success) {
    throw badRequest('INVALID_PAYLOAD', 'Webhook payload does not match the contract', parsed.error.issues.slice(0, 10).map((i) => ({ path: i.path.join('.'), message: i.message })));
  }
  return parsed.data.events.map(
    (e): NormalizedReservation => ({
      eventId: e.eventId,
      type: e.type,
      otaReservationId: e.reservation.id,
      otaConfirmationCode: e.reservation.confirmationCode,
      externalRef: e.reservation.externalRef,
      version: e.reservation.version != null ? String(e.reservation.version) : undefined,
      sourceChannel: e.reservation.channel,
      checkIn: e.reservation.checkIn,
      checkOut: e.reservation.checkOut,
      guest: e.reservation.guest,
      rooms: e.reservation.rooms.map((r) => ({
        otaRoomTypeCode: r.roomTypeCode,
        otaRatePlanCode: r.ratePlanCode,
        adults: r.adults,
        children: r.children,
        nightly: r.nightly,
        total: r.total,
      })),
      total: e.reservation.total,
      commission: e.reservation.commission,
      paymentModel: e.reservation.paymentModel,
      specialRequests: e.reservation.specialRequests,
      cancellationFee: e.reservation.cancellationFee,
    }),
  );
}
