import crypto from 'node:crypto';
import { Types } from 'mongoose';
import {
  addDays,
  allocateProportionally,
  eachNight,
  maxDate,
  minDate,
  type ChannelCode,
  type ChannelConnectionDTO,
  type ChannelConnectionStatus,
  type ChannelEventType,
  type ChannelReservationPushDTO,
  type DateOnly,
  type ReservationPushStatus,
  type SyncOperation,
  type SyncStatus,
} from '@hms/shared';
import { env } from '@/config/env';
import { channelActor, type Actor } from '@/core/context';
import { decryptJson, encryptJson } from '@/core/crypto';
import { AppError, badRequest, conflict, isAppError, notFound, unprocessable } from '@/core/errors';
import { logger } from '@/core/logger';
import { enqueue, registerJobHandler } from '@/jobs/queue';
import { writeAudit } from '@/modules/audit/audit.service';
import { Booking, type BookingDoc } from '@/modules/bookings/booking.model';
import { addRoom, cancelBooking, changeDates, createBooking, removeRoom, updateGuest, updatePricing } from '@/modules/bookings/booking.service';
import { availableOf, readInventory } from '@/modules/inventory/inventory.service';
import { notifyStaff } from '@/modules/notifications/notifications.service';
import { loadPricingContext, resolveNightlyRate } from '@/modules/pricing/pricing.service';
import { RoomCategory, type RoomCategoryDoc } from '@/modules/rooms/rooms.models';
import { getSettings, hotelToday } from '@/modules/settings/settings.service';
import { publish, subscribe } from '@/realtime/events';
import { getAdapter } from './adapters/registry';
import { ChannelTransientError, type AdapterContext, type AriUpdate, type ChannelAdapter, type NormalizedReservation, type OutboundReservation, type WebhookRequest } from './adapters/types';
import { ChannelAriQueue, ChannelConnection, ChannelEvent, ChannelReservationPush, ChannelSyncLog, type ChannelConnectionDoc, type ChannelReservationPushDoc } from './channel.models';

/* ═════════════ Connections ═════════════ */

function requireAdapter(channel: ChannelCode): ChannelAdapter {
  const adapter = getAdapter(channel);
  if (!adapter) {
    throw badRequest(
      'NO_ADAPTER',
      `${channel} is not a channel manager. OTAs are connected through your channel manager (Stayflexi), not directly — delete this connection and manage the OTA in Stayflexi.`,
    );
  }
  return adapter;
}

async function loadConnection(id: string, withSecrets = false): Promise<ChannelConnectionDoc> {
  const query = ChannelConnection.findById(id);
  if (withSecrets) query.select('+credentials');
  const conn = await query.lean();
  if (!conn) throw notFound('Channel connection');
  return conn as ChannelConnectionDoc;
}

async function context(id: string): Promise<{ conn: ChannelConnectionDoc; adapter: ChannelAdapter; ctx: AdapterContext }> {
  const conn = await loadConnection(id, true);
  const adapter = requireAdapter(conn.channel);
  return { conn, adapter, ctx: { connection: conn, credentials: decryptJson<Record<string, string>>(conn.credentials) ?? {} } };
}

export async function toConnectionDTO(conn: ChannelConnectionDoc, withStats = false): Promise<ChannelConnectionDTO> {
  const categories = await RoomCategory.find({ _id: { $in: conn.mappings.map((m) => m.categoryId) } }, { name: 1 }).lean();
  const names = new Map(categories.map((c) => [String(c._id), c.name]));
  let stats: ChannelConnectionDTO['stats'];
  if (withStats) {
    const since = new Date(Date.now() - 30 * 86_400_000);
    const [agg, failedEvents, pushed30d, failedPushes] = await Promise.all([
      Booking.aggregate<{ n: number; revenue: number }>([
        { $match: { 'channelRef.connectionId': conn._id, createdAt: { $gte: since }, status: { $ne: 'CANCELLED' } } },
        { $group: { _id: null, n: { $sum: 1 }, revenue: { $sum: '$pricing.grandTotal' } } },
      ]),
      ChannelEvent.countDocuments({ connectionId: conn._id, status: 'FAILED' }),
      ChannelReservationPush.countDocuments({ connectionId: conn._id, status: 'SENT', sentAt: { $gte: since } }),
      ChannelReservationPush.countDocuments({ connectionId: conn._id, status: 'FAILED' }),
    ]);
    stats = { bookings30d: agg[0]?.n ?? 0, revenue30d: agg[0]?.revenue ?? 0, failedEvents, pushed30d, failedPushes };
  }
  return {
    _id: String(conn._id),
    channel: conn.channel,
    name: conn.name,
    status: conn.status,
    propertyCode: conn.propertyCode,
    supported: Boolean(getAdapter(conn.channel)),
    settings: { ...conn.settings, pushReservations: conn.settings.pushReservations ?? true },
    mappings: conn.mappings.map((m) => ({
      categoryId: String(m.categoryId),
      categoryName: names.get(String(m.categoryId)),
      otaRoomTypeCode: m.otaRoomTypeCode,
      otaRatePlanCode: m.otaRatePlanCode,
      active: m.active,
    })),
    credentialKeys: conn.credentialKeys,
    webhookUrl: getAdapter(conn.channel)?.capabilities.receiveReservations === 'WEBHOOK' ? `${env.API_PUBLIC_URL}/api/v1/webhooks/channels/${conn._id}` : undefined,
    lastSync: {
      availabilityAt: conn.lastSync?.availabilityAt?.toISOString(),
      ratesAt: conn.lastSync?.ratesAt?.toISOString(),
      reservationsAt: conn.lastSync?.reservationsAt?.toISOString(),
      reservationPushedAt: conn.lastSync?.reservationPushedAt?.toISOString(),
      lastStatus: conn.lastSync?.lastStatus,
      lastError: conn.lastSync?.lastError,
    },
    health: { consecutiveFailures: conn.health?.consecutiveFailures ?? 0, lastError: conn.health?.lastError, lastErrorAt: conn.health?.lastErrorAt?.toISOString() },
    stats,
    createdAt: conn.createdAt.toISOString(),
  };
}

export async function listConnections(): Promise<ChannelConnectionDTO[]> {
  const conns = (await ChannelConnection.find().sort({ createdAt: 1 }).lean()) as ChannelConnectionDoc[];
  return Promise.all(conns.map((c) => toConnectionDTO(c, true)));
}

export async function getConnection(id: string) {
  return toConnectionDTO(await loadConnection(id), true);
}

function cleanCredentials(input: Record<string, string | null | undefined>): Record<string, string> {
  return Object.fromEntries(Object.entries(input).filter(([, v]) => typeof v === 'string' && v.trim() !== '').map(([k, v]) => [k, (v as string).trim()]));
}

export async function createConnection(
  input: { channel: ChannelCode; name: string; propertyCode?: string; settings?: Partial<ChannelConnectionDoc['settings']>; credentials?: Record<string, string> },
  actor: Actor,
): Promise<{ connection: ChannelConnectionDTO; generatedSecret?: string }> {
  const adapter = requireAdapter(input.channel);
  const credentials = cleanCredentials(input.credentials ?? {});
  let generatedSecret: string | undefined;
  if (adapter.credentialFields.some((f) => f.key === 'webhookSecret') && !credentials.webhookSecret) {
    generatedSecret = crypto.randomBytes(32).toString('base64url');
    credentials.webhookSecret = generatedSecret;
  }
  const settings = await getSettings();
  const conn = await ChannelConnection.create({
    channel: input.channel,
    name: input.name,
    propertyCode: input.propertyCode,
    status: 'DRAFT',
    credentials: Object.keys(credentials).length ? encryptJson(credentials) : null,
    credentialKeys: Object.keys(credentials),
    // Channel-manager defaults: share bookings and availability; rates and restrictions stay managed
    // in the channel manager unless switched on.
    settings: {
      pushAvailability: adapter.capabilities.pushAvailability,
      pushReservations: adapter.capabilities.pushReservations,
      pushRates: false,
      pushRestrictions: false,
      rateAdjustmentPercent: settings.channels.defaultRateAdjustmentPercent,
      ...input.settings,
    },
    createdBy: { userId: actor.userId, name: actor.name },
  });
  await writeAudit({ actor, action: 'channel.connection_created', entityType: 'ChannelConnection', entityId: String(conn._id), entityRef: conn.name, summary: `Created ${adapter.displayName} channel-manager connection "${conn.name}"` });
  return { connection: await toConnectionDTO(conn.toObject()), generatedSecret };
}

export async function updateConnection(
  id: string,
  patch: { name?: string; propertyCode?: string; settings?: Partial<ChannelConnectionDoc['settings']>; credentials?: Record<string, string | null> },
  actor: Actor,
) {
  const conn = await loadConnection(id, true);
  const set: Record<string, unknown> = {};
  if (patch.name) set.name = patch.name;
  if (patch.propertyCode !== undefined) set.propertyCode = patch.propertyCode;
  if (patch.settings) for (const [k, v] of Object.entries(patch.settings)) set[`settings.${k}`] = v;
  if (patch.credentials) {
    const merged = { ...(decryptJson<Record<string, string>>(conn.credentials) ?? {}) } as Record<string, string | null>;
    for (const [k, v] of Object.entries(patch.credentials)) merged[k] = v;
    const clean = cleanCredentials(merged);
    set.credentials = encryptJson(clean);
    set.credentialKeys = Object.keys(clean);
  }
  await ChannelConnection.updateOne({ _id: conn._id }, { $set: set });
  await writeAudit({
    actor,
    action: 'channel.connection_updated',
    entityType: 'ChannelConnection',
    entityId: id,
    entityRef: conn.name,
    summary: `Updated connection "${conn.name}"${patch.credentials ? ' (credentials changed)' : ''}`,
  });
  return getConnection(id);
}

export async function rotateWebhookSecret(id: string, actor: Actor): Promise<{ secret: string }> {
  const secret = crypto.randomBytes(32).toString('base64url');
  await updateConnection(id, { credentials: { webhookSecret: secret } }, actor);
  return { secret };
}

export async function setMappings(id: string, mappings: { categoryId: string; otaRoomTypeCode: string; otaRatePlanCode?: string; active?: boolean }[], actor: Actor) {
  const conn = await loadConnection(id);
  const categories = await RoomCategory.countDocuments({ _id: { $in: mappings.map((m) => m.categoryId) } });
  if (categories !== new Set(mappings.map((m) => m.categoryId)).size) throw badRequest('UNKNOWN_CATEGORY', 'A mapped category does not exist');
  const keys = mappings.map((m) => `${m.otaRoomTypeCode}|${m.otaRatePlanCode ?? ''}`);
  if (new Set(keys).size !== keys.length) throw badRequest('DUPLICATE_MAPPING', 'Each OTA room type / rate plan can be mapped once');
  await ChannelConnection.updateOne(
    { _id: conn._id },
    { $set: { mappings: mappings.map((m) => ({ ...m, categoryId: new Types.ObjectId(m.categoryId), active: m.active ?? true })) } },
  );
  await writeAudit({ actor, action: 'channel.mappings_updated', entityType: 'ChannelConnection', entityId: id, entityRef: conn.name, summary: `Updated ${mappings.length} room mapping(s)` });
  return getConnection(id);
}

export async function setConnectionStatus(id: string, status: ChannelConnectionStatus, actor: Actor) {
  const conn = await loadConnection(id);
  if (status === 'ACTIVE') {
    requireAdapter(conn.channel);
    if (!conn.mappings.some((m) => m.active)) throw unprocessable('NO_MAPPINGS', 'Map at least one room category before activating');
  }
  await ChannelConnection.updateOne({ _id: conn._id }, { $set: { status, ...(status === 'ACTIVE' ? { 'health.consecutiveFailures': 0 } : {}) } });
  await writeAudit({ actor, action: 'channel.status_changed', entityType: 'ChannelConnection', entityId: id, entityRef: conn.name, summary: `Connection "${conn.name}" ${conn.status} → ${status}` });
  if (status === 'ACTIVE') await scheduleFullAriSync(id);
  return getConnection(id);
}

export async function deleteConnection(id: string, actor: Actor) {
  const conn = await loadConnection(id);
  if (await Booking.exists({ 'channelRef.connectionId': conn._id })) {
    throw conflict('CONNECTION_IN_USE', 'Bookings reference this connection; pause it instead of deleting');
  }
  await ChannelConnection.deleteOne({ _id: conn._id });
  await ChannelAriQueue.deleteOne({ connectionId: conn._id });
  await ChannelReservationPush.deleteMany({ connectionId: conn._id });
  await writeAudit({ actor, action: 'channel.connection_deleted', entityType: 'ChannelConnection', entityId: id, entityRef: conn.name, summary: `Deleted connection "${conn.name}"` });
}

/* ═════════════ Sync logging & health ═════════════ */

async function logSync(
  conn: Pick<ChannelConnectionDoc, '_id' | 'channel'>,
  entry: { direction: 'OUTBOUND' | 'INBOUND'; operation: SyncOperation; status: SyncStatus; items?: number; summary?: string; error?: string; startedAt: Date; attempt?: number },
) {
  await ChannelSyncLog.create({ connectionId: conn._id, channel: conn.channel, ...entry, durationMs: Date.now() - entry.startedAt.getTime() });
  publish({ type: 'channel.synced', connectionId: String(conn._id), operation: entry.operation, status: entry.status });
}

async function recordHealth(conn: ChannelConnectionDoc, ok: boolean, error?: string) {
  if (ok) {
    await ChannelConnection.updateOne({ _id: conn._id }, { $set: { 'health.consecutiveFailures': 0, 'lastSync.lastStatus': 'SUCCESS' }, $unset: { 'lastSync.lastError': 1 } });
    return;
  }
  const updated = await ChannelConnection.findOneAndUpdate(
    { _id: conn._id },
    { $inc: { 'health.consecutiveFailures': 1 }, $set: { 'health.lastError': error, 'health.lastErrorAt': new Date(), 'lastSync.lastStatus': 'FAILED', 'lastSync.lastError': error } },
    { returnDocument: 'after' },
  ).lean();
  if (updated && updated.health.consecutiveFailures === 3) {
    await notifyStaff('CHANNEL_SYNC_ERROR', `Channel sync failing: ${conn.name}`, `Synchronisation with "${conn.name}" has failed 3 times in a row. Last error: ${error}`, `channel-failing:${conn._id}:${new Date().toISOString().slice(0, 10)}`);
  }
}

/* ═════════════ ARI (availability, rates, restrictions) ═════════════ */

export async function computeAri(conn: ChannelConnectionDoc, from: DateOnly, toExclusive: DateOnly, categoryIds?: string[]): Promise<AriUpdate[]> {
  const mappings = conn.mappings.filter((m) => m.active && (!categoryIds || categoryIds.includes(String(m.categoryId))));
  if (!mappings.length || from >= toExclusive) return [];
  const ids = [...new Set(mappings.map((m) => String(m.categoryId)))];
  const categories = new Map(((await RoomCategory.find({ _id: { $in: ids } }).lean()) as RoomCategoryDoc[]).map((c) => [String(c._id), c]));
  const [inventory, pricing] = await Promise.all([
    readInventory(ids, from, toExclusive),
    loadPricingContext({ categoryIds: ids, checkIn: from, checkOut: toExclusive, channel: 'OTA', rateAdjustmentPercent: conn.settings.rateAdjustmentPercent }),
  ]);
  return mappings
    .filter((m) => categories.has(String(m.categoryId)))
    .map((m) => {
      const category = categories.get(String(m.categoryId))!;
      const days = inventory.get(String(m.categoryId))!;
      return {
        categoryId: String(m.categoryId),
        otaRoomTypeCode: m.otaRoomTypeCode,
        otaRatePlanCode: m.otaRatePlanCode,
        days: eachNight(from, toExclusive).map((date) => {
          const d = days.get(date)!;
          return {
            date,
            available: availableOf(d),
            rate: resolveNightlyRate(category, date, pricing).rate,
            extraAdultRate: category.extraAdultPrice,
            extraChildRate: category.extraChildPrice,
            stopSell: d.stopSell || !category.isActive,
            closedToArrival: d.closedToArrival,
            closedToDeparture: d.closedToDeparture,
            minStay: d.minStay ?? null,
            maxStay: d.maxStay ?? null,
          };
        }),
      };
    });
}

/** Pushes ARI for a range, chunked to the adapter's limits. Throws on failure (callers decide on retry). */
export async function pushAri(connectionId: string, from: DateOnly, toExclusive: DateOnly, categoryIds?: string[], attempt = 1): Promise<{ days: number }> {
  const { conn, adapter, ctx } = await context(connectionId);
  if (conn.status !== 'ACTIVE') return { days: 0 };
  const opts = { availability: conn.settings.pushAvailability, rates: conn.settings.pushRates, restrictions: conn.settings.pushRestrictions };
  if (!opts.availability && !opts.rates && !opts.restrictions) return { days: 0 };
  const today = await hotelToday();
  const start = maxDate(from, today);
  const end = minDate(toExclusive, addDays(today, adapter.limits?.maxDaysAhead ?? 365));
  if (start >= end) return { days: 0 };
  const chunk = adapter.limits?.maxDaysPerRequest ?? 90;
  const startedAt = new Date();
  let days = 0;
  try {
    for (let cursor = start; cursor < end; cursor = addDays(cursor, chunk)) {
      const chunkEnd = minDate(addDays(cursor, chunk), end);
      const updates = await computeAri(conn, cursor, chunkEnd, categoryIds);
      if (!updates.length) continue;
      const result = await adapter.pushAri(ctx, updates, opts);
      days += result.accepted;
    }
    const now = new Date();
    await ChannelConnection.updateOne(
      { _id: conn._id },
      { $set: { ...(opts.availability ? { 'lastSync.availabilityAt': now } : {}), ...(opts.rates ? { 'lastSync.ratesAt': now } : {}) } },
    );
    await recordHealth(conn, true);
    await logSync(conn, { direction: 'OUTBOUND', operation: 'PUSH_AVAILABILITY', status: 'SUCCESS', items: days, summary: `${start} → ${end}${categoryIds ? ` (${categoryIds.length} categories)` : ''}`, startedAt, attempt });
    return { days };
  } catch (err) {
    const message = (err as Error).message;
    await recordHealth(conn, false, message);
    await logSync(conn, { direction: 'OUTBOUND', operation: 'PUSH_AVAILABILITY', status: 'FAILED', items: days, summary: `${start} → ${end}`, error: message, startedAt, attempt });
    throw err;
  }
}

/** Merges a changed range into the connection's pending ARI and schedules a debounced push. */
export async function scheduleAriPush(connectionId: string, categoryIds: string[], from: DateOnly, to: DateOnly): Promise<void> {
  await ChannelAriQueue.updateOne(
    { connectionId: new Types.ObjectId(connectionId) },
    { $min: { from }, $max: { to }, $addToSet: { categoryIds: { $each: categoryIds } } },
    { upsert: true },
  );
  const settings = await getSettings();
  const windowMs = settings.channels.ariPushDebounceSeconds * 1000;
  await enqueue('channels', 'ari-push', { connectionId }, { jobId: `ari:${connectionId}:${Math.floor(Date.now() / windowMs)}`, delayMs: windowMs, attempts: 8, backoffMs: 30_000 });
}

export async function scheduleFullAriSync(connectionId: string): Promise<void> {
  const today = await hotelToday();
  const conn = await loadConnection(connectionId);
  await scheduleAriPush(connectionId, conn.mappings.map((m) => String(m.categoryId)), today, addDays(today, 365));
}

async function runPendingAriPush(connectionId: string): Promise<void> {
  const pending = await ChannelAriQueue.findOneAndDelete({ connectionId: new Types.ObjectId(connectionId) }).lean();
  if (!pending) return;
  try {
    await pushAri(connectionId, pending.from, pending.to, pending.categoryIds);
  } catch (err) {
    // Put the range back so the retry (or the next change) includes it.
    await ChannelAriQueue.updateOne(
      { connectionId: pending.connectionId },
      { $min: { from: pending.from }, $max: { to: pending.to }, $addToSet: { categoryIds: { $each: pending.categoryIds } } },
      { upsert: true },
    );
    if (err instanceof ChannelTransientError || !isAppError(err)) throw err; // retried by the queue
    logger.warn({ connectionId, err: (err as Error).message }, 'ARI push rejected by channel');
  }
}

registerJobHandler<{ connectionId: string }>('channels', 'ari-push', (data) => runPendingAriPush(data.connectionId));

/**
 * Two-way sync wiring:
 * inventory / rate changes → debounced availability pushes to every active channel manager;
 * website / front-desk bookings created or changed → debounced reservation pushes.
 */
export function wireChannelSync(): void {
  subscribe('inventory.changed', async (event) => {
    const conns = await ChannelConnection.find({ status: 'ACTIVE', 'mappings.categoryId': { $in: event.categoryIds.map((id) => new Types.ObjectId(id)) } }, { _id: 1, channel: 1 }).lean();
    for (const c of conns) {
      if (!getAdapter(c.channel)) continue;
      await scheduleAriPush(String(c._id), event.categoryIds, event.from, event.to);
    }
  });
  subscribe('booking.created', (event) => scheduleReservationPush(event.bookingId));
  subscribe('booking.updated', (event) => scheduleReservationPush(event.bookingId));
  subscribe('booking.status', (event) => scheduleReservationPush(event.bookingId));
}

/* ═════════════ Inbound reservations ═════════════ */

export interface ProcessResult {
  eventId: string;
  status: 'PROCESSED' | 'DUPLICATE' | 'FAILED' | 'IGNORED';
  bookingId?: string;
  bookingRef?: string;
  error?: string;
  errorCode?: string;
}

function mapRooms(conn: ChannelConnectionDoc, r: NormalizedReservation) {
  return r.rooms.map((room) => {
    const mapping =
      conn.mappings.find((m) => m.active && m.otaRoomTypeCode === room.otaRoomTypeCode && (m.otaRatePlanCode ?? '') === (room.otaRatePlanCode ?? '')) ??
      conn.mappings.find((m) => m.active && m.otaRoomTypeCode === room.otaRoomTypeCode);
    if (!mapping) throw unprocessable('UNMAPPED_ROOM_TYPE', `OTA room type "${room.otaRoomTypeCode}" is not mapped to a room category`);
    return { categoryId: String(mapping.categoryId), room };
  });
}

/** Per-line nightly amounts from the channel (nightly → line total → reservation total), or null to use our prices. */
function channelNightly(r: NormalizedReservation, nights: DateOnly[]): ({ date: DateOnly; rate: number }[] | undefined)[] | null {
  const perLine = r.rooms.map((room) => {
    if (room.nightly?.length) {
      const byDate = new Map(room.nightly.map((n) => [n.date, n.amount]));
      if (nights.every((d) => byDate.has(d))) return nights.map((date) => ({ date, rate: byDate.get(date)! }));
    }
    if (room.total != null) return allocateProportionally(room.total, nights.map(() => 1)).map((rate, i) => ({ date: nights[i], rate }));
    return undefined;
  });
  if (perLine.every(Boolean)) return perLine;
  if (r.total != null) {
    const shares = allocateProportionally(r.total, r.rooms.map(() => 1));
    return shares.map((share) => allocateProportionally(share, nights.map(() => 1)).map((rate, i) => ({ date: nights[i], rate })));
  }
  return null;
}

/** Bookings this system shares with the channel manager. OTA bookings already live there; imports are history. */
const PUSHABLE_SOURCES: BookingDoc['source'][] = ['WEBSITE', 'ADMIN'];

/**
 * The channel manager reporting a website / front-desk booking that we pushed to it. An echo that
 * matches our booking is ignored. A real change made on the channel manager's side is not applied
 * automatically (the booking, its payments and the guest's guarantee are managed here): it fails
 * with OWN_BOOKING_CHANGED so staff review it, and their change here is then pushed back.
 */
async function handleOwnBookingEcho(conn: ChannelConnectionDoc, r: NormalizedReservation): Promise<{ bookingId: string; bookingRef: string; ignored: true } | null> {
  const refs = [...new Set([r.externalRef, r.otaReservationId].filter((x): x is string => Boolean(x)))];
  const own = await Booking.findOne({ ref: { $in: refs }, source: { $in: PUSHABLE_SOURCES } }, { ref: 1, source: 1, status: 1, checkIn: 1, checkOut: 1, rooms: 1 }).lean();
  if (!own) return null;
  const cancelledThere = r.type === 'RESERVATION_CANCELLED';
  const cancelledHere = own.status === 'CANCELLED' || own.status === 'NO_SHOW';
  const sameStay = own.checkIn === r.checkIn && own.checkOut === r.checkOut && own.rooms.length === r.rooms.length;
  if (cancelledThere === cancelledHere && (cancelledHere || sameStay)) return { bookingId: String(own._id), bookingRef: own.ref, ignored: true };
  const change = cancelledThere ? 'a cancellation' : cancelledHere ? 'the booking as active, but it is cancelled here' : `${r.checkIn} → ${r.checkOut}, ${r.rooms.length} room(s)`;
  throw unprocessable(
    'OWN_BOOKING_CHANGED',
    `${conn.name} reports ${change} for ${own.ref}, a ${own.source === 'WEBSITE' ? 'website' : 'front-desk'} booking managed here. It was not applied automatically: review the booking and make the change here if it is intended — ${conn.name} is then updated.`,
  );
}

async function applyReservation(conn: ChannelConnectionDoc, r: NormalizedReservation): Promise<{ bookingId: string; bookingRef: string; ignored?: boolean }> {
  const echo = await handleOwnBookingEcho(conn, r);
  if (echo) return echo;
  const actor = channelActor(String(conn._id), `${conn.name} (${conn.channel})`);
  // "DIRECT" from a channel manager means its own booking engine or front desk, not an OTA.
  const channel: ChannelCode = r.sourceChannel === 'DIRECT' ? conn.channel : (r.sourceChannel ?? conn.settings.defaultSourceChannel ?? conn.channel);
  const existing = await Booking.findOne({ channel, 'channelRef.otaReservationId': r.otaReservationId }).lean();

  if (r.type === 'RESERVATION_CANCELLED') {
    if (!existing) throw unprocessable('UNKNOWN_RESERVATION', `No booking found for ${channel} reservation ${r.otaReservationId}`);
    if (existing.status === 'CANCELLED') return { bookingId: String(existing._id), bookingRef: existing.ref, ignored: true };
    const result = await cancelBooking(String(existing._id), { reason: `Cancelled on ${channel}`, fee: r.cancellationFee ?? 0 }, actor);
    return { bookingId: String(result.booking._id), bookingRef: result.booking.ref };
  }

  const nights = eachNight(r.checkIn, r.checkOut);
  const mapped = mapRooms(conn, r);
  const amounts = channelNightly(r, nights);
  const commission = r.commission ? { amount: r.commission.amount ?? 0, percent: r.commission.percent ?? null, note: `${channel} commission` } : null;

  if (!existing) {
    const booking = await createBooking(
      {
        source: 'OTA',
        channel,
        createdVia: 'INTEGRATION',
        checkIn: r.checkIn,
        checkOut: r.checkOut,
        lines: mapped.map((m, i) => ({ categoryId: m.categoryId, adults: m.room.adults, children: m.room.children, explicitNightly: amounts?.[i] })),
        guest: { name: r.guest.name, email: r.guest.email, phone: r.guest.phone || 'Not provided' },
        specialRequests: r.specialRequests,
        channelRef: { connectionId: String(conn._id), otaReservationId: r.otaReservationId, otaConfirmationCode: r.otaConfirmationCode },
        otaCommission: commission,
        status: 'CONFIRMED',
        rateAdjustmentPercent: conn.settings.rateAdjustmentPercent,
        remark: r.paymentModel ? `Payment model: ${r.paymentModel === 'OTA_COLLECT' ? 'prepaid to the OTA (expect the OTA payout)' : 'pay at hotel'}` : undefined,
        idempotencyKey: `ota:${channel}:${r.otaReservationId}`,
      },
      actor,
    );
    return { bookingId: String(booking._id), bookingRef: booking.ref };
  }

  // Modification: dates first, then the room set, then guest and price details.
  const id = String(existing._id);
  if (existing.status === 'CANCELLED') throw unprocessable('BOOKING_CANCELLED', 'The booking was already cancelled; modification ignored');
  if (existing.checkIn !== r.checkIn || existing.checkOut !== r.checkOut) await changeDates(id, { checkIn: r.checkIn, checkOut: r.checkOut }, actor);
  let current = (await Booking.findById(id).lean())!;
  const wanted = mapped.map((m) => m.categoryId);
  const have = current.rooms.map((l) => ({ lineId: String(l._id), categoryId: String(l.categoryId) }));
  for (const categoryId of wanted) {
    const idx = have.findIndex((h) => h.categoryId === categoryId);
    if (idx >= 0) have.splice(idx, 1);
    else {
      const m = mapped.find((x) => x.categoryId === categoryId)!;
      await addRoom(id, { categoryId, adults: m.room.adults, children: m.room.children }, actor);
    }
  }
  for (const extra of have) await removeRoom(id, extra.lineId, actor);
  current = (await Booking.findById(id).lean())!;
  if (amounts) {
    const lineRates = current.rooms.map((line, i) => {
      const rates = amounts[Math.min(i, amounts.length - 1)] ?? [];
      const avg = rates.length ? Math.round(rates.reduce((s, n) => s + n.rate, 0) / rates.length) : line.nightly[0]?.rate ?? 0;
      return { lineId: String(line._id), nightlyRate: avg };
    });
    await updatePricing(id, { lineRates, ...(commission ? { otaCommission: commission } : {}) }, actor);
  }
  await updateGuest(id, { guest: { name: r.guest.name, email: r.guest.email, ...(r.guest.phone ? { phone: r.guest.phone } : {}) }, specialRequests: r.specialRequests ?? null }, actor);
  return { bookingId: id, bookingRef: current.ref };
}

export async function processReservation(conn: ChannelConnectionDoc, r: NormalizedReservation): Promise<ProcessResult> {
  const startedAt = new Date();
  let event = await ChannelEvent.findOneAndUpdate(
    { connectionId: conn._id, eventId: r.eventId },
    {
      $setOnInsert: { channel: conn.channel, type: r.type, otaReservationId: r.otaReservationId, version: r.version, payload: r, status: 'RECEIVED', receivedAt: new Date() },
    },
    { upsert: true, returnDocument: 'after' },
  ).lean();
  if (event.status === 'PROCESSED' || event.status === 'IGNORED') {
    return { eventId: r.eventId, status: 'DUPLICATE', bookingId: event.bookingId ? String(event.bookingId) : undefined, bookingRef: event.bookingRef };
  }
  // Exclusive claim so concurrent deliveries of the same event are processed once.
  const claim = await ChannelEvent.findOneAndUpdate(
    { _id: event._id, status: { $in: ['RECEIVED', 'FAILED'] }, attempts: event.attempts },
    { $inc: { attempts: 1 } },
    { returnDocument: 'after' },
  ).lean();
  if (!claim) return { eventId: r.eventId, status: 'DUPLICATE' };
  event = claim;

  // Out-of-order protection: ignore versions older than one already processed.
  if (r.version && r.type !== 'RESERVATION_NEW') {
    const newer = await ChannelEvent.findOne({ channel: conn.channel, otaReservationId: r.otaReservationId, status: 'PROCESSED', version: { $exists: true } }).sort({ processedAt: -1 }).lean();
    if (newer?.version && Number(newer.version) > Number(r.version)) {
      await ChannelEvent.updateOne({ _id: event._id }, { $set: { status: 'IGNORED', error: `Older than processed version ${newer.version}`, processedAt: new Date() } });
      return { eventId: r.eventId, status: 'IGNORED', error: 'Out-of-order event' };
    }
  }

  try {
    const result = await applyReservation(conn, r);
    await ChannelEvent.updateOne(
      { _id: event._id },
      { $set: { status: result.ignored ? 'IGNORED' : 'PROCESSED', bookingId: new Types.ObjectId(result.bookingId), bookingRef: result.bookingRef, processedAt: new Date() }, $unset: { error: 1, errorCode: 1 } },
    );
    await ChannelConnection.updateOne({ _id: conn._id }, { $set: { 'lastSync.reservationsAt': new Date() } });
    await logSync(conn, { direction: 'INBOUND', operation: 'PROCESS_RESERVATION', status: 'SUCCESS', items: 1, summary: `${r.type} ${r.otaReservationId} → ${result.bookingRef}`, startedAt });
    return { eventId: r.eventId, status: result.ignored ? 'IGNORED' : 'PROCESSED', ...result };
  } catch (err) {
    const code = isAppError(err) ? err.code : 'PROCESSING_ERROR';
    const message = code === 'ROOM_NOT_AVAILABLE' ? `Overbooking: no room available for ${r.checkIn} → ${r.checkOut}. Resolve manually with the OTA.` : (err as Error).message;
    await ChannelEvent.updateOne({ _id: event._id }, { $set: { status: 'FAILED', error: message, errorCode: code } });
    await logSync(conn, { direction: 'INBOUND', operation: 'PROCESS_RESERVATION', status: 'FAILED', items: 1, summary: `${r.type} ${r.otaReservationId}`, error: message, startedAt });
    await notifyStaff(
      'CHANNEL_SYNC_ERROR',
      `${conn.name}: reservation ${r.otaReservationId} needs attention`,
      `${r.type.replace('RESERVATION_', '').toLowerCase()} for ${r.guest.name} (${r.checkIn} → ${r.checkOut}) could not be applied: ${message}`,
      `channel-event:${event._id}:${event.attempts}`,
    );
    if (!isAppError(err)) logger.error({ err, eventId: r.eventId }, 'reservation processing crashed');
    return { eventId: r.eventId, status: 'FAILED', error: message, errorCode: code };
  }
}

export async function handleWebhook(connectionId: string, req: WebhookRequest): Promise<{ results: ProcessResult[] }> {
  if (!Types.ObjectId.isValid(connectionId)) throw notFound('Channel connection');
  const { conn, adapter, ctx } = await context(connectionId);
  if (!adapter.parseWebhook) throw notFound('Webhook');
  if (conn.status !== 'ACTIVE') throw new AppError(503, 'CONNECTION_INACTIVE', 'This connection is not active');
  const startedAt = new Date();
  let reservations: NormalizedReservation[];
  try {
    reservations = await adapter.parseWebhook(ctx, req);
  } catch (err) {
    await logSync(conn, { direction: 'INBOUND', operation: 'RECEIVE_WEBHOOK', status: 'FAILED', error: (err as Error).message, startedAt });
    throw err;
  }
  const results: ProcessResult[] = [];
  for (const r of reservations) results.push(await processReservation(conn, r));
  await logSync(conn, {
    direction: 'INBOUND',
    operation: 'RECEIVE_WEBHOOK',
    status: results.every((r) => r.status !== 'FAILED') ? 'SUCCESS' : results.some((r) => r.status !== 'FAILED') ? 'PARTIAL' : 'FAILED',
    items: results.length,
    startedAt,
  });
  return { results };
}

export async function retryEvent(eventId: string): Promise<ProcessResult> {
  const event = await ChannelEvent.findById(eventId).lean();
  if (!event) throw notFound('Channel event');
  if (event.status !== 'FAILED') throw unprocessable('NOT_FAILED', 'Only failed events can be retried');
  const conn = await loadConnection(String(event.connectionId));
  return processReservation(conn, event.payload as NormalizedReservation);
}

export async function testConnection(connectionId: string) {
  const { conn, adapter, ctx } = await context(connectionId);
  const startedAt = new Date();
  try {
    const result = await adapter.testConnection(ctx);
    await logSync(conn, { direction: 'OUTBOUND', operation: 'TEST_CONNECTION', status: result.ok ? 'SUCCESS' : 'FAILED', summary: result.message, startedAt });
    return result;
  } catch (err) {
    await logSync(conn, { direction: 'OUTBOUND', operation: 'TEST_CONNECTION', status: 'FAILED', error: (err as Error).message, startedAt });
    if (isAppError(err)) throw err;
    return { ok: false, message: (err as Error).message };
  }
}

/** What needs attention for a connection: failed inbound events, pending ARI and recent bookings. */
export async function reconciliationReport(connectionId: string) {
  const conn = await loadConnection(connectionId);
  const [failed, failedPushes, pendingPushes, pendingAri, recentBookings, lastLogs] = await Promise.all([
    ChannelEvent.find({ connectionId: conn._id, status: 'FAILED' }).sort({ receivedAt: -1 }).limit(100).lean(),
    ChannelReservationPush.find({ connectionId: conn._id, status: 'FAILED' }).sort({ updatedAt: -1 }).limit(100).lean(),
    ChannelReservationPush.countDocuments({ connectionId: conn._id, status: 'PENDING' }),
    ChannelAriQueue.findOne({ connectionId: conn._id }).lean(),
    Booking.find({ 'channelRef.connectionId': conn._id }, { ref: 1, guest: 1, checkIn: 1, checkOut: 1, status: 1, channelRef: 1, 'pricing.grandTotal': 1 }).sort({ createdAt: -1 }).limit(50).lean(),
    ChannelSyncLog.find({ connectionId: conn._id }).sort({ startedAt: -1 }).limit(20).lean(),
  ]);
  const adapter = getAdapter(conn.channel);
  return {
    connection: await toConnectionDTO(conn),
    pullReconciliationSupported: Boolean(adapter?.fetchReservations),
    failedEvents: failed,
    failedPushes: failedPushes.map(toPushDTO),
    pendingPushes,
    pendingAri,
    recentBookings,
    lastLogs,
  };
}

/* ═════════════ Outbound reservations (website / front desk → channel manager) ═════════════ */

const PUSH_LEASE_MS = 60_000;
const isCancelled = (status: BookingDoc['status']) => status === 'CANCELLED' || status === 'NO_SHOW';

export function toPushDTO(p: ChannelReservationPushDoc): ChannelReservationPushDTO {
  return {
    _id: String(p._id),
    connectionId: String(p.connectionId),
    bookingId: String(p.bookingId),
    bookingRef: p.bookingRef,
    guestName: p.guestName,
    checkIn: p.checkIn,
    checkOut: p.checkOut,
    status: p.status,
    type: p.type,
    version: p.version,
    attempts: p.attempts,
    error: p.error,
    sentAt: p.sentAt?.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

/** Records the booking as pending for one connection and queues a (debounced) send. */
async function queueReservationPush(connectionId: Types.ObjectId, booking: Pick<BookingDoc, '_id' | 'ref' | 'guest' | 'checkIn' | 'checkOut'>, delayMs: number): Promise<void> {
  await ChannelReservationPush.updateOne(
    { connectionId, bookingId: booking._id },
    {
      $set: { bookingRef: booking.ref, guestName: booking.guest.name, checkIn: booking.checkIn, checkOut: booking.checkOut, status: 'PENDING' },
      $setOnInsert: { type: 'RESERVATION_NEW', version: 0, attempts: 0 },
    },
    { upsert: true },
  );
  const window = Math.max(1000, delayMs);
  await enqueue(
    'channels',
    'reservation-push',
    { connectionId: String(connectionId), bookingId: String(booking._id) },
    { jobId: `resv:${connectionId}:${booking._id}:${Math.floor(Date.now() / window)}`, delayMs, attempts: 8, backoffMs: 30_000 },
  );
}

/**
 * A website or front-desk booking was created or changed: share it with every active channel
 * manager so the room is closed on all OTAs, whatever its payment status. OTA bookings (they came
 * from the channel manager) and imported history are never sent back.
 */
export async function scheduleReservationPush(bookingId: string): Promise<void> {
  if (!Types.ObjectId.isValid(bookingId)) return;
  const booking = await Booking.findById(bookingId, { ref: 1, source: 1, status: 1, guest: 1, checkIn: 1, checkOut: 1 }).lean();
  if (!booking || !PUSHABLE_SOURCES.includes(booking.source)) return;
  const conns = await ChannelConnection.find({ status: 'ACTIVE', 'settings.pushReservations': { $ne: false } }, { _id: 1, channel: 1 }).lean();
  if (!conns.length) return;
  const delayMs = (await getSettings()).channels.ariPushDebounceSeconds * 1000;
  for (const c of conns) {
    const adapter = getAdapter(c.channel);
    if (!adapter?.pushReservation || !adapter.capabilities.pushReservations) continue;
    // A booking cancelled before it was ever shared has nothing to cancel on the other side.
    if (isCancelled(booking.status) && !(await ChannelReservationPush.exists({ connectionId: c._id, bookingId: booking._id, sentAt: { $exists: true } }))) continue;
    await queueReservationPush(c._id, booking, delayMs);
  }
}

/**
 * Sends the booking's current state (NEW the first time, then MODIFIED, CANCELLED once cancelled).
 * Unchanged snapshots are not re-sent. Throws transient errors so the queue retries.
 */
export async function runReservationPush(connectionId: string, bookingId: string, attempt = 1): Promise<{ status: ReservationPushStatus; type?: ChannelEventType; error?: string }> {
  const now = new Date();
  const claim = await ChannelReservationPush.findOneAndUpdate(
    { connectionId: new Types.ObjectId(connectionId), bookingId: new Types.ObjectId(bookingId), $or: [{ lockedUntil: null }, { lockedUntil: { $lt: now } }] },
    { $set: { lockedUntil: new Date(now.getTime() + PUSH_LEASE_MS) } },
    { returnDocument: 'after' },
  ).lean();
  if (!claim) {
    if (!(await ChannelReservationPush.exists({ connectionId, bookingId }))) return { status: 'SKIPPED' };
    throw new ChannelTransientError('This booking is being sent by another worker');
  }
  const finish = async (set: Record<string, unknown>, opts: { clearError?: boolean; countAttempt?: boolean } = {}) => {
    await ChannelReservationPush.updateOne(
      { _id: claim._id },
      { $set: set, $unset: { lockedUntil: 1, ...(opts.clearError ? { error: 1 } : {}) }, ...(opts.countAttempt ? { $inc: { attempts: 1 } } : {}) },
    );
  };
  try {
    const conn = await loadConnection(connectionId, true);
    const adapter = getAdapter(conn.channel);
    const booking = await Booking.findById(bookingId).lean();
    if (!booking || conn.status !== 'ACTIVE' || conn.settings.pushReservations === false || !adapter?.pushReservation) {
      const reason = !booking ? 'The booking no longer exists' : conn.status !== 'ACTIVE' ? 'The connection is not active' : 'Booking sharing is switched off for this connection';
      await finish({ status: 'SKIPPED', error: reason });
      return { status: 'SKIPPED', error: reason };
    }
    if (isCancelled(booking.status) && !claim.sentAt) {
      await finish({ status: 'SKIPPED', error: 'Cancelled before it was shared' });
      return { status: 'SKIPPED' };
    }
    const type: ChannelEventType = isCancelled(booking.status) ? 'RESERVATION_CANCELLED' : claim.sentAt ? 'RESERVATION_MODIFIED' : 'RESERVATION_NEW';

    const mappedLines = booking.rooms.map((line) => ({ line, mapping: conn.mappings.find((m) => m.active && String(m.categoryId) === String(line.categoryId)) }));
    const unmapped = [...new Set(mappedLines.filter((x) => !x.mapping).map((x) => x.line.categoryName))];
    const rooms = mappedLines
      .filter((x) => x.mapping)
      .map(({ line, mapping }) => ({ roomTypeCode: mapping!.otaRoomTypeCode, ratePlanCode: mapping!.otaRatePlanCode, adults: line.adults, children: line.children }));
    if (!rooms.length && type !== 'RESERVATION_CANCELLED') {
      const error = `Not mapped: ${unmapped.join(', ')}. Map the room categor${unmapped.length === 1 ? 'y' : 'ies'}, then retry.`;
      await finish({ status: 'FAILED', error, type }, { countAttempt: true });
      await logSync(conn, { direction: 'OUTBOUND', operation: 'PUSH_RESERVATION', status: 'FAILED', items: 1, summary: `${type} ${booking.ref}`, error, startedAt: now, attempt });
      return { status: 'FAILED', type, error };
    }

    // Booking details only: no amounts, payment method, payment status or references.
    const snapshot = {
      status: booking.status,
      checkIn: booking.checkIn,
      checkOut: booking.checkOut,
      guest: { name: booking.guest.name, ...(booking.guest.phone ? { phone: booking.guest.phone } : {}), ...(booking.guest.email ? { email: booking.guest.email } : {}) },
      rooms,
      ...(booking.specialRequests ? { specialRequests: booking.specialRequests } : {}),
    };
    // The snapshot carries the status, so cancellation changes the hash; the message type is derived.
    const hash = crypto.createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
    if (claim.sentAt && claim.hash === hash) {
      await finish({ status: 'SENT' }, { clearError: true });
      return { status: 'SENT', type };
    }
    const version = claim.version + 1;
    const message: OutboundReservation = {
      eventId: `${booking.ref}:v${version}`,
      type,
      reservation: { id: booking.ref, version, source: booking.source === 'WEBSITE' ? 'WEBSITE' : 'FRONT_DESK', ...snapshot, createdAt: booking.createdAt.toISOString() },
    };
    const startedAt = new Date();
    try {
      await adapter.pushReservation({ connection: conn, credentials: decryptJson<Record<string, string>>(conn.credentials) ?? {} }, message);
    } catch (err) {
      const error = (err as Error).message;
      await finish({ status: 'FAILED', error, type }, { countAttempt: true });
      await recordHealth(conn, false, error);
      await logSync(conn, { direction: 'OUTBOUND', operation: 'PUSH_RESERVATION', status: 'FAILED', items: 1, summary: `${type} ${booking.ref}`, error, startedAt, attempt });
      if (err instanceof ChannelTransientError || !isAppError(err)) throw err;
      return { status: 'FAILED', type, error };
    }
    await finish({ status: 'SENT', type, version, hash, sentAt: new Date() }, { clearError: true, countAttempt: true });
    await ChannelConnection.updateOne({ _id: conn._id }, { $set: { 'lastSync.reservationPushedAt': new Date() } });
    await recordHealth(conn, true);
    await logSync(conn, {
      direction: 'OUTBOUND',
      operation: 'PUSH_RESERVATION',
      status: unmapped.length ? 'PARTIAL' : 'SUCCESS',
      items: 1,
      summary: `${type.replace('RESERVATION_', '').toLowerCase()} ${booking.ref} (v${version})${unmapped.length ? ` · not mapped: ${unmapped.join(', ')}` : ''}`,
      startedAt,
      attempt,
    });
    return { status: 'SENT', type };
  } catch (err) {
    await ChannelReservationPush.updateOne({ _id: claim._id }, { $unset: { lockedUntil: 1 } });
    throw err;
  }
}

registerJobHandler<{ connectionId: string; bookingId: string }>('channels', 'reservation-push', async (data) => {
  await runReservationPush(data.connectionId, data.bookingId);
});

/** Pushes left waiting this long lost their queued job (restart, or a serverless instance that stopped). */
const STRANDED_AFTER_MS = 3 * 60_000;

/** Re-queues pending channel work whose job was lost. Claims in the job handlers prevent double sends. */
export async function sweepChannelQueue(): Promise<number> {
  const before = new Date(Date.now() - STRANDED_AFTER_MS);
  const [ari, reservations] = await Promise.all([
    ChannelAriQueue.find({ updatedAt: { $lt: before } }, { connectionId: 1 }).limit(50).lean(),
    ChannelReservationPush.find({ status: 'PENDING', updatedAt: { $lt: before } }, { connectionId: 1, bookingId: 1 }).limit(50).lean(),
  ]);
  // Completed BullMQ jobs keep their id for a day, so ids are per minute.
  const run = Math.floor(Date.now() / 60_000);
  for (const q of ari) await enqueue('channels', 'ari-push', { connectionId: String(q.connectionId) }, { jobId: `ari:${q.connectionId}:sweep:${run}`, attempts: 1 });
  for (const p of reservations) {
    await enqueue('channels', 'reservation-push', { connectionId: String(p.connectionId), bookingId: String(p.bookingId) }, { jobId: `resv:${p.connectionId}:${p.bookingId}:sweep:${run}`, attempts: 1 });
  }
  return ari.length + reservations.length;
}

registerJobHandler('channels', 'channel-sweep', async () => {
  const n = await sweepChannelQueue();
  if (n) logger.info({ requeued: n }, 'picked up stranded channel pushes');
});

/** Staff retry from the dashboard: sends now and reports the outcome. */
export async function retryReservationPush(pushId: string): Promise<ChannelReservationPushDTO> {
  const push = await ChannelReservationPush.findById(pushId).lean();
  if (!push) throw notFound('Booking share');
  await ChannelReservationPush.updateOne({ _id: push._id }, { $set: { status: 'PENDING' }, $unset: { lockedUntil: 1 } });
  try {
    await runReservationPush(String(push.connectionId), String(push.bookingId));
  } catch (err) {
    // Transient failures are recorded on the push; the dashboard shows the stored error.
    if (!(err instanceof ChannelTransientError) && isAppError(err)) throw err;
  }
  return toPushDTO((await ChannelReservationPush.findById(push._id).lean())!);
}

/**
 * Shares every current and upcoming website / front-desk booking that has not been sent yet — for
 * the first sync after connecting. Bookings already entered by hand in the channel manager would
 * be duplicated there, which is why this is an explicit action rather than automatic.
 */
export async function pushUpcomingReservations(connectionId: string, actor: Actor): Promise<{ queued: number }> {
  const conn = await loadConnection(connectionId);
  const adapter = requireAdapter(conn.channel);
  if (conn.status !== 'ACTIVE') throw unprocessable('CONNECTION_INACTIVE', 'Activate the connection first');
  if (conn.settings.pushReservations === false || !adapter.pushReservation) throw unprocessable('PUSH_DISABLED', 'Booking sharing is switched off for this connection');
  const today = await hotelToday();
  const sent = await ChannelReservationPush.distinct('bookingId', { connectionId: conn._id, sentAt: { $exists: true } });
  const bookings = await Booking.find(
    { source: { $in: PUSHABLE_SOURCES }, status: { $in: ['PENDING', 'CONFIRMED', 'CHECKED_IN'] }, checkOut: { $gt: today }, _id: { $nin: sent } },
    { ref: 1, guest: 1, checkIn: 1, checkOut: 1 },
  )
    .sort({ checkIn: 1 })
    .limit(2000)
    .lean();
  for (const [i, b] of bookings.entries()) await queueReservationPush(conn._id, b, 1000 + i * 200);
  await writeAudit({ actor, action: 'channel.reservations_shared', entityType: 'ChannelConnection', entityId: connectionId, entityRef: conn.name, summary: `Queued ${bookings.length} upcoming booking(s) to share with "${conn.name}"` });
  return { queued: bookings.length };
}

export async function listReservationPushes(query: { connectionId?: string; bookingId?: string; status?: ReservationPushStatus; q?: string; page: number; pageSize: number }) {
  const filter: Record<string, unknown> = {};
  if (query.connectionId) filter.connectionId = new Types.ObjectId(query.connectionId);
  if (query.bookingId) filter.bookingId = new Types.ObjectId(query.bookingId);
  if (query.status) filter.status = query.status;
  if (query.q) filter.bookingRef = query.q.trim().toUpperCase();
  const [items, total] = await Promise.all([
    ChannelReservationPush.find(filter).sort({ updatedAt: -1 }).skip((query.page - 1) * query.pageSize).limit(query.pageSize).lean(),
    ChannelReservationPush.countDocuments(filter),
  ]);
  return { items: items.map(toPushDTO), total, page: query.page, pageSize: query.pageSize };
}

export function _testing() {
  return { applyReservation, mapRooms, channelNightly };
}
