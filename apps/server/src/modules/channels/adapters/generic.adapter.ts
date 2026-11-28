import { z } from 'zod';
import { CHANNEL_CODES, CHANNEL_EVENT_TYPES } from '@hms/shared';
import { isProd } from '@/config/env';
import { hmacSha256Hex, timingSafeEqualStr } from '@/core/crypto';
import { AppError, badRequest, unauthorized } from '@/core/errors';
import { ChannelTransientError, type AriPushOptions, type AriUpdate, type ChannelAdapter, type NormalizedReservation } from './types';

/*
 * Generic API connection — an open, documented JSON contract (see docs/06-ota-integration.md)
 * for any system that can relay reservations and receive ARI: the hotel's existing channel
 * manager (if it supports custom endpoints), middleware such as an iPaaS, or future partners.
 *
 * Inbound:  POST /api/v1/webhooks/channels/:connectionId
 *           X-HMS-Timestamp: <unix seconds>
 *           X-HMS-Signature: sha256=<hex HMAC-SHA256(webhookSecret, `${timestamp}.${rawBody}`)>
 * Outbound: POST settings.endpointUrl with the same signature scheme (outboundSecret).
 */

const SIGNATURE_TOLERANCE_S = 300;
const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const amount = z.number().int().min(0);

const reservationSchema = z.object({
  id: z.string().trim().min(1).max(60),
  confirmationCode: z.string().trim().max(60).optional(),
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

export const genericWebhookSchema = z.object({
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

function assertEndpoint(url: string | undefined): string {
  if (!url) throw badRequest('NO_ENDPOINT', 'Set the endpoint URL to push availability and rates');
  const parsed = new URL(url);
  if (isProd && parsed.protocol !== 'https:') throw badRequest('INSECURE_ENDPOINT', 'The endpoint must use HTTPS');
  return url;
}

async function post(url: string, body: unknown, secrets: { outboundSecret?: string; webhookSecret?: string; outboundToken?: string }) {
  const json = JSON.stringify(body);
  const timestamp = Math.floor(Date.now() / 1000);
  const secret = secrets.outboundSecret || secrets.webhookSecret;
  if (!secret) throw badRequest('NO_SECRET', 'The connection has no signing secret');
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'HMS-ChannelSync/1.0',
        'X-HMS-Timestamp': String(timestamp),
        'X-HMS-Signature': signPayload(secret, timestamp, json),
        ...(secrets.outboundToken ? { Authorization: `Bearer ${secrets.outboundToken}` } : {}),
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

function ariPayload(propertyCode: string | undefined, updates: AriUpdate[], opts: AriPushOptions) {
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

export const genericAdapter: ChannelAdapter = {
  channel: 'GENERIC_API',
  displayName: 'Generic API (signed JSON)',
  availability: 'AVAILABLE',
  description:
    'Open JSON contract with HMAC-SHA256 signatures. Receives reservations, modifications and cancellations by webhook and pushes availability, rates and restrictions to an endpoint you configure.',
  accessNotes:
    'Works with any system that implements the documented contract: a channel manager that supports custom endpoints, an integration platform, or a future partner. No OTA approval is needed.',
  capabilities: { pushAvailability: true, pushRates: true, pushRestrictions: true, receiveReservations: 'WEBHOOK', reconcile: false },
  credentialFields: [
    { key: 'webhookSecret', label: 'Inbound webhook secret', secret: true, required: true },
    { key: 'outboundSecret', label: 'Outbound signing secret (defaults to the inbound secret)', secret: true, required: false },
    { key: 'outboundToken', label: 'Outbound bearer token (optional)', secret: true, required: false },
  ],
  limits: { maxDaysAhead: 730, maxDaysPerRequest: 120 },

  async testConnection(ctx) {
    if (!ctx.credentials.webhookSecret) return { ok: false, message: 'Missing inbound webhook secret' };
    if (!ctx.connection.settings.endpointUrl) {
      return { ok: true, message: 'Inbound-only: share the webhook URL and secret with the sending system. Set an endpoint URL to push ARI.' };
    }
    await post(assertEndpoint(ctx.connection.settings.endpointUrl), { type: 'PING', propertyCode: ctx.connection.propertyCode ?? null, at: new Date().toISOString() }, ctx.credentials);
    return { ok: true, message: 'Endpoint accepted a signed ping' };
  },

  async pushAri(ctx, updates, opts) {
    const url = assertEndpoint(ctx.connection.settings.endpointUrl);
    await post(url, ariPayload(ctx.connection.propertyCode, updates, opts), ctx.credentials);
    return { accepted: updates.reduce((s, u) => s + u.days.length, 0) };
  },

  async parseWebhook(ctx, req) {
    const secret = ctx.credentials.webhookSecret;
    if (!secret) throw unauthorized('Connection has no webhook secret', 'INVALID_SIGNATURE');
    const timestamp = Number(req.headers['x-hms-timestamp']);
    const signature = req.headers['x-hms-signature'] ?? '';
    if (!Number.isFinite(timestamp) || Math.abs(Date.now() / 1000 - timestamp) > SIGNATURE_TOLERANCE_S) {
      throw unauthorized('Missing or stale X-HMS-Timestamp', 'INVALID_SIGNATURE');
    }
    if (!timingSafeEqualStr(signature, signPayload(secret, timestamp, req.rawBody))) {
      throw unauthorized('Signature does not match', 'INVALID_SIGNATURE');
    }
    let json: unknown;
    try {
      json = JSON.parse(req.rawBody.toString('utf8'));
    } catch {
      throw badRequest('INVALID_JSON', 'Body is not valid JSON');
    }
    const parsed = genericWebhookSchema.safeParse(json);
    if (!parsed.success) {
      throw badRequest('INVALID_PAYLOAD', 'Webhook payload does not match the contract', parsed.error.issues.slice(0, 10).map((i) => ({ path: i.path.join('.'), message: i.message })));
    }
    return parsed.data.events.map(
      (e): NormalizedReservation => ({
        eventId: e.eventId,
        type: e.type,
        otaReservationId: e.reservation.id,
        otaConfirmationCode: e.reservation.confirmationCode,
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
  },
};
