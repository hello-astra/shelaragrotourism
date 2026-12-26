import { Types } from 'mongoose';
import { addDays, diffDays, eachNight, type DateOnly, type HoldDTO } from '@hms/shared';
import { randomToken, sha256, timingSafeEqualStr } from '@/core/crypto';
import { badRequest, conflict, notFound, unprocessable } from '@/core/errors';
import { logger } from '@/core/logger';
import { runInTransaction } from '@/db/mongo';
import { InventoryHold } from '@/modules/inventory/inventory.models';
import {
  consumeInventory,
  ensureInventoryDays,
  groupByCategory,
  readInventory,
  releaseInventory,
  stayRestrictions,
} from '@/modules/inventory/inventory.service';
import { buildQuote, loadCategories, toQuoteDTO, type QuoteRequestLine } from '@/modules/pricing/pricing.service';
import { getSettings, hotelToday } from '@/modules/settings/settings.service';
import { publish } from '@/realtime/events';

export interface HoldRequest {
  checkIn: DateOnly;
  checkOut: DateOnly;
  lines: QuoteRequestLine[];
  userId?: string;
}

/** Website rules shared by holds and bookings: dates in the bookable window, room limits, restrictions. */
export async function assertWebsiteStayAllowed(checkIn: DateOnly, checkOut: DateOnly, lines: { categoryId: string }[]): Promise<void> {
  const settings = await getSettings();
  const today = await hotelToday();
  if (checkIn < today) throw badRequest('INVALID_DATES', 'Check-in cannot be in the past');
  if (diffDays(today, checkIn) > settings.booking.maxAdvanceDays) {
    throw badRequest('INVALID_DATES', `Bookings can be made up to ${settings.booking.maxAdvanceDays} days in advance`);
  }
  if (lines.length > settings.booking.maxRoomsPerBooking) {
    throw badRequest('TOO_MANY_ROOMS', `At most ${settings.booking.maxRoomsPerBooking} rooms can be booked online`);
  }
  const categories = await loadCategories(lines.map((l) => l.categoryId));
  for (const c of categories.values()) if (!c.isActive) throw unprocessable('CATEGORY_UNAVAILABLE', `${c.name} is not available for online booking`);
  const inventory = await readInventory([...categories.keys()], checkIn, addDays(checkOut, 1));
  for (const [categoryId, days] of inventory) {
    const reasons = stayRestrictions(days, checkIn, checkOut);
    if (reasons.length) {
      throw unprocessable('STAY_RESTRICTED', `${categories.get(categoryId)!.name} cannot be booked for these dates`, { categoryId, reasons });
    }
  }
}

export async function createHold(req: HoldRequest): Promise<HoldDTO> {
  const settings = await getSettings();
  await assertWebsiteStayAllowed(req.checkIn, req.checkOut, req.lines);
  const quote = await buildQuote({ checkIn: req.checkIn, checkOut: req.checkOut, lines: req.lines, channel: 'WEBSITE' });
  const quantities = groupByCategory(req.lines.map((l) => ({ categoryId: l.categoryId, quantity: 1 })));
  const nights = eachNight(req.checkIn, req.checkOut);
  await ensureInventoryDays(
    quantities.map((q) => q.categoryId),
    req.checkIn,
    req.checkOut,
  );
  const token = randomToken(24);
  const expiresAt = new Date(Date.now() + settings.booking.holdMinutes * 60_000);

  const hold = await runInTransaction(
    async (session) => {
      await consumeInventory(session, quantities, nights, 'held', { respectStopSell: true });
      const [doc] = await InventoryHold.create(
        [
          {
            lines: quantities,
            checkIn: req.checkIn,
            checkOut: req.checkOut,
            status: 'ACTIVE',
            expiresAt,
            tokenHash: sha256(token),
            userId: req.userId ? new Types.ObjectId(req.userId) : undefined,
          },
        ],
        { session },
      );
      return doc;
    },
    { label: 'create-hold' },
  );

  publish({ type: 'inventory.changed', categoryIds: quantities.map((q) => String(q.categoryId)), from: req.checkIn, to: req.checkOut, reason: 'hold' });
  return {
    _id: String(hold._id),
    holdToken: token,
    checkIn: hold.checkIn,
    checkOut: hold.checkOut,
    lines: hold.lines.map((l) => ({ categoryId: String(l.categoryId), quantity: l.quantity })),
    status: hold.status,
    expiresAt: hold.expiresAt.toISOString(),
    quote: toQuoteDTO(quote),
  };
}

export function verifyHoldToken(stored: string, token: string | undefined): boolean {
  return !!token && timingSafeEqualStr(stored, sha256(token));
}

export async function getHold(holdId: string, token: string): Promise<HoldDTO> {
  const hold = await InventoryHold.findById(holdId).lean();
  if (!hold || !verifyHoldToken(hold.tokenHash, token)) throw notFound('Hold');
  return {
    _id: String(hold._id),
    checkIn: hold.checkIn,
    checkOut: hold.checkOut,
    lines: hold.lines.map((l) => ({ categoryId: String(l.categoryId), quantity: l.quantity })),
    status: hold.status === 'ACTIVE' && hold.expiresAt < new Date() ? 'EXPIRED' : hold.status,
    expiresAt: hold.expiresAt.toISOString(),
  };
}

/**
 * A fresh hold window while the guest pays by UPI at checkout, so the room is not lost mid-payment.
 * A hold never lasts more than twice settings.booking.holdMinutes from its creation.
 */
export async function extendHold(holdId: string, token: string): Promise<{ expiresAt: string }> {
  const settings = await getSettings();
  const hold = await InventoryHold.findById(holdId).lean();
  if (!hold || !verifyHoldToken(hold.tokenHash, token)) throw notFound('Hold');
  const now = Date.now();
  if (hold.status !== 'ACTIVE' || hold.expiresAt.getTime() <= now) throw conflict('HOLD_EXPIRED', 'Your room hold has expired. Please check availability again.');
  const windowMs = settings.booking.holdMinutes * 60_000;
  const latest = hold.createdAt.getTime() + 2 * windowMs;
  const expiresAt = new Date(Math.max(hold.expiresAt.getTime(), Math.min(now + windowMs, latest)));
  await InventoryHold.updateOne({ _id: hold._id, status: 'ACTIVE' }, { $set: { expiresAt } });
  return { expiresAt: expiresAt.toISOString() };
}

/** Guest-initiated release (e.g. changed their mind); idempotent. */
export async function releaseHold(holdId: string, token: string): Promise<void> {
  const existing = await InventoryHold.findById(holdId).lean();
  if (!existing || !verifyHoldToken(existing.tokenHash, token)) throw notFound('Hold');
  if (existing.status !== 'ACTIVE') return;
  await endHold(existing._id, 'RELEASED');
}

async function endHold(holdId: Types.ObjectId, status: 'RELEASED' | 'EXPIRED'): Promise<boolean> {
  const ended = await runInTransaction(
    async (session) => {
      const hold = await InventoryHold.findOneAndUpdate({ _id: holdId, status: 'ACTIVE' }, { $set: { status } }, { session, returnDocument: 'after' }).lean();
      if (!hold) return null;
      await releaseInventory(session, hold.lines, eachNight(hold.checkIn, hold.checkOut), 'held');
      return hold;
    },
    { label: `hold-${status.toLowerCase()}` },
  );
  if (ended) {
    publish({ type: 'inventory.changed', categoryIds: ended.lines.map((l) => String(l.categoryId)), from: ended.checkIn, to: ended.checkOut, reason: 'hold-ended' });
  }
  return !!ended;
}

/** Maintenance job: release inventory of expired holds. */
export async function expireHolds(limit = 200): Promise<number> {
  const expired = await InventoryHold.find({ status: 'ACTIVE', expiresAt: { $lt: new Date() } }, { _id: 1 }).limit(limit).lean();
  let count = 0;
  for (const h of expired) {
    try {
      if (await endHold(h._id, 'EXPIRED')) count++;
    } catch (err) {
      logger.error({ err, holdId: String(h._id) }, 'failed to expire hold');
    }
  }
  return count;
}

/** Throws unless the hold is active, unexpired, owned by `token` and matches the requested stay. */
export function assertHoldUsable(
  hold: { status: string; expiresAt: Date; tokenHash: string; checkIn: string; checkOut: string; lines: { categoryId: Types.ObjectId; quantity: number }[] },
  token: string | undefined,
  request: { checkIn: DateOnly; checkOut: DateOnly; lines: { categoryId: string }[] },
): void {
  if (!verifyHoldToken(hold.tokenHash, token)) throw notFound('Hold');
  if (hold.status !== 'ACTIVE' || hold.expiresAt < new Date()) {
    throw conflict('HOLD_EXPIRED', 'Your room hold has expired. Please check availability again.');
  }
  if (hold.checkIn !== request.checkIn || hold.checkOut !== request.checkOut) {
    throw badRequest('HOLD_MISMATCH', 'The booking dates do not match the held rooms');
  }
  const requested = groupByCategory(request.lines.map((l) => ({ categoryId: l.categoryId, quantity: 1 })));
  const held = new Map(hold.lines.map((l) => [String(l.categoryId), l.quantity]));
  if (requested.length !== held.size || requested.some((r) => held.get(String(r.categoryId)) !== r.quantity)) {
    throw badRequest('HOLD_MISMATCH', 'The selected rooms do not match the held rooms');
  }
}
