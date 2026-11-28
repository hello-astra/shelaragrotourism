import { Types, type ClientSession, type HydratedDocument } from 'mongoose';
import {
  addDays,
  diffDays,
  eachNight,
  formatMoney,
  maxDate,
  minDate,
  percentOf,
  type BookingSource,
  type BookingStatus,
  type ChannelCode,
  type CreatedVia,
  type DateOnly,
  type GuestPaymentMethod,
  type NotificationEvent,
  type PaymentMethod,
  type SettingsDTO,
  zonedDateTime,
} from '@hms/shared';
import type { Actor } from '@/core/context';
import { badRequest, conflict, isDuplicateKeyError, notFound, unprocessable } from '@/core/errors';
import { logger } from '@/core/logger';
import { retryOnAllocationRace, runInTransaction } from '@/db/mongo';
import { writeAudit } from '@/modules/audit/audit.service';
import { InventoryHold, RoomNight } from '@/modules/inventory/inventory.models';
import {
  consumeInventory,
  ensureInventoryDays,
  findFreeRoom,
  insertRoomNights,
  releaseInventory,
  roomConflicts,
  transferInventory,
} from '@/modules/inventory/inventory.service';
import { dispatchSoon, notifyBookingEvent } from '@/modules/notifications/notifications.service';
import { insertPayment, type RecordPaymentInput } from '@/modules/payments/payments.service';
import {
  buildQuote,
  computeTotals,
  discountAmount,
  extraGuestPerNight,
  loadCategories,
  loadPricingContext,
  normaliseGuestKey,
  occupancyError,
  priceLine,
  recomputeDiscount,
  redeemCoupon,
  resolveNightlyRate,
  restoreCoupon,
  type DiscountEntry,
  type PricedLine,
  type PricingContext,
} from '@/modules/pricing/pricing.service';
import { Room } from '@/modules/rooms/rooms.models';
import { getSettings, hotelToday } from '@/modules/settings/settings.service';
import { publish } from '@/realtime/events';
import { computeFinance, financeFromLedger } from './booking-finance';
import { cancellationPolicyFee, generateBookingRef, guestCancellationPreview, salesChannelOf, snapshot } from './booking-utils';
import { Booking, type BookingDoc, type BookingRoomLine } from './booking.model';
import { arrivalReleaseApplies, assertGuestMethodEnabled, assertPayAtHotelAllowed, phoneKeyOf, planGuarantee, to12h, type GuaranteePlan } from './guarantee';
import { assertHoldUsable, assertWebsiteStayAllowed } from './holds.service';

type BookingDocument = HydratedDocument<BookingDoc>;

export interface GuestInput {
  name: string;
  email?: string | null;
  phone: string;
  address?: string | null;
  city?: string | null;
  country?: string | null;
}

export interface BookingLineInput {
  categoryId: string;
  adults: number;
  children: number;
  /** Staff override of the nightly rate. */
  nightlyRate?: number | null;
  /** Staff-chosen physical room. */
  roomId?: string | null;
  /** Channel-provided nightly amounts (OTA reservations). */
  explicitNightly?: { date: DateOnly; rate: number }[];
}

export interface CreateBookingInput {
  source: BookingSource;
  channel?: ChannelCode;
  createdVia: CreatedVia;
  checkIn: DateOnly;
  checkOut: DateOnly;
  lines: BookingLineInput[];
  guest: GuestInput;
  userId?: string;
  specialRequests?: string | null;
  preferredPaymentMethod?: PaymentMethod | null;
  couponCode?: string | null;
  manualDiscount?: { kind: 'PERCENT' | 'AMOUNT'; value: number; reason?: string } | null;
  status?: 'PENDING' | 'CONFIRMED';
  hold?: { id: string; token: string };
  idempotencyKey?: string;
  channelRef?: { connectionId?: string; otaReservationId?: string; otaConfirmationCode?: string };
  otaCommission?: { amount: number; percent?: number | null; note?: string } | null;
  remark?: string | null;
  initialPayment?: RecordPaymentInput | null;
  rateAdjustmentPercent?: number;
  legacy?: BookingDoc['legacy'];
  /** Skip guest/staff notifications (legacy import). */
  silent?: boolean;
  /** Internal (seed/migration only, never exposed by the API): allow staff bookings older than 30 days. */
  allowPastDates?: boolean;
  /** Website checkout: the guest's payment choice, which decides the no-show protection (see guarantee.ts). */
  guaranteeRequest?: { method: GuestPaymentMethod; phoneVerifiedAt?: Date | null };
}

export interface ModificationResult {
  booking: BookingDoc;
  warnings: string[];
}

const ACTIVE_STATUSES: BookingStatus[] = ['PENDING', 'CONFIRMED', 'CHECKED_IN'];

function toPricedLine(line: Pick<BookingRoomLine, 'categoryId' | 'categoryName' | 'adults' | 'children' | 'nightly' | 'extraGuestPerNight'>): PricedLine {
  const roomCharge = line.nightly.reduce((s, n) => s + n.rate, 0);
  const extraGuestCharge = line.extraGuestPerNight * line.nightly.length;
  return {
    categoryId: String(line.categoryId),
    categoryName: line.categoryName,
    adults: line.adults,
    children: line.children,
    nightly: line.nightly.map((n) => ({ date: n.date, rate: n.rate })),
    roomCharge,
    extraGuestPerNight: line.extraGuestPerNight,
    extraGuestCharge,
    lineTotal: roomCharge + extraGuestCharge,
  };
}

/** Recomputes line totals, discounts, taxes and the grand total from the booking's lines. */
function repriceBooking(booking: BookingDocument, settings: SettingsDTO): void {
  const priced = booking.rooms.map((l) => toPricedLine(l));
  booking.rooms.forEach((line, i) => {
    line.roomCharge = priced[i].roomCharge;
    line.extraGuestCharge = priced[i].extraGuestCharge;
    line.lineTotal = priced[i].lineTotal;
  });
  const discounts = (booking.pricing.discounts as DiscountEntry[]).map((d) => recomputeDiscount(d, priced));
  const totals = computeTotals(priced, discounts, settings.tax);
  booking.pricing.roomCharges = totals.roomCharges;
  booking.pricing.extraGuestCharges = totals.extraGuestCharges;
  booking.pricing.discounts = totals.discounts as BookingDoc['pricing']['discounts'];
  booking.pricing.discountTotal = totals.discountTotal;
  booking.pricing.taxes = totals.taxes;
  booking.pricing.taxTotal = totals.taxTotal;
  booking.pricing.grandTotal = totals.grandTotal;
  booking.roomNights = totals.roomNights;
  booking.adults = booking.rooms.reduce((s, l) => s + l.adults, 0);
  booking.children = booking.rooms.reduce((s, l) => s + l.children, 0);
  if (booking.otaCommission?.percent != null) {
    booking.otaCommission.amount = percentOf(booking.pricing.grandTotal, booking.otaCommission.percent);
  }
  booking.needsRoomAssignment = booking.rooms.some((l) => !l.roomId);
}

/** Allocates a physical room to a line for the given nights (explicit choice or auto-assign). */
async function allocateLine(
  session: ClientSession,
  bookingId: Types.ObjectId,
  line: { _id: Types.ObjectId; categoryId: Types.ObjectId },
  nights: DateOnly[],
  opts: { roomId?: string | null; exclude?: string[]; auto: boolean },
): Promise<{ roomId: Types.ObjectId; roomNumber: string } | null> {
  if (!nights.length) return null;
  let room: { _id: Types.ObjectId; number: string } | null = null;
  if (opts.roomId) {
    const doc = await Room.findOne({ _id: new Types.ObjectId(opts.roomId) }, { number: 1, categoryId: 1, status: 1 }, { session }).lean();
    if (!doc) throw notFound('Room');
    if (String(doc.categoryId) !== String(line.categoryId)) throw unprocessable('ROOM_CATEGORY_MISMATCH', `Room ${doc.number} belongs to a different category`);
    if (doc.status !== 'ACTIVE') throw unprocessable('ROOM_INACTIVE', `Room ${doc.number} is not in service`);
    const clashes = await roomConflicts(session, doc._id, nights, String(line._id));
    if (clashes.length) {
      throw conflict('ROOM_OCCUPIED', `Room ${doc.number} is not free on ${clashes.map((c) => c.date).join(', ')}`, { roomNumber: doc.number, nights: clashes });
    }
    room = doc;
  } else if (opts.auto) {
    room = await findFreeRoom(session, line.categoryId, nights, opts.exclude);
  }
  if (!room) return null;
  await insertRoomNights(
    session,
    nights.map((date) => ({ roomId: room!._id, categoryId: line.categoryId, date, kind: 'BOOKING' as const, bookingId, bookingRoomId: line._id })),
  );
  return { roomId: room._id, roomNumber: room.number };
}

function quantitiesOf(lines: { categoryId: Types.ObjectId | string }[]) {
  return lines.map((l) => ({ categoryId: l.categoryId, quantity: 1 }));
}

/* ═════════════════════════ Create ═════════════════════════ */

export async function createBooking(input: CreateBookingInput, actor: Actor): Promise<BookingDoc> {
  const settings = await getSettings();
  const today = await hotelToday();
  if (!input.lines.length) throw badRequest('NO_ROOMS', 'Select at least one room');
  if (input.idempotencyKey) {
    const existing = await Booking.findOne({ idempotencyKey: input.idempotencyKey }).lean();
    if (existing) return existing;
  }
  if (input.source === 'WEBSITE' && !input.allowPastDates) {
    await assertWebsiteStayAllowed(input.checkIn, input.checkOut, input.lines);
  } else if (input.source === 'ADMIN' && !input.allowPastDates && input.checkIn < addDays(today, -30)) {
    throw badRequest('INVALID_DATES', 'Check-in cannot be more than 30 days in the past; use the register import for older stays');
  }

  const channel: ChannelCode = input.channel ?? (input.source === 'OTA' ? 'OTHER_OTA' : 'DIRECT');
  const guestKey = normaliseGuestKey(input.guest);
  const nights = eachNight(input.checkIn, input.checkOut);
  const explicit = input.lines.every((l) => l.explicitNightly?.length);
  const quote = await buildQuote({
    checkIn: input.checkIn,
    checkOut: input.checkOut,
    lines: input.lines.map((l) => ({ categoryId: l.categoryId, adults: l.adults, children: l.children, nightlyRate: l.nightlyRate })),
    channel: salesChannelOf(input.source),
    couponCode: input.couponCode,
    guestKey,
    manualDiscount: input.manualDiscount,
    rateAdjustmentPercent: input.rateAdjustmentPercent,
    skipPromotions: input.source === 'OTA' || input.source === 'LEGACY' || explicit,
    strictCoupon: true,
  });

  // Channel-supplied amounts (OTA / legacy) replace engine prices.
  let pricedLines = quote.pricedLines;
  let discountEntries = quote.discountEntries;
  let rateOverridden = quote.rateOverridden;
  if (explicit) {
    const categories = await loadCategories(input.lines.map((l) => l.categoryId));
    pricedLines = input.lines.map((l) => {
      const category = categories.get(l.categoryId)!;
      const priced = priceLine(category, nights, l.adults, l.children, {} as PricingContext, { explicitNightly: l.explicitNightly });
      return { ...priced, extraGuestPerNight: 0, extraGuestCharge: 0, lineTotal: priced.roomCharge };
    });
    discountEntries = input.manualDiscount?.value
      ? [
          {
            type: 'MANUAL',
            label: input.manualDiscount.reason || 'Discount',
            amount: discountAmount(input.manualDiscount, pricedLines.reduce((s, l) => s + l.lineTotal, 0)),
            basis: { kind: input.manualDiscount.kind, value: input.manualDiscount.value },
          },
        ]
      : [];
    rateOverridden = true;
  }
  const totals = computeTotals(pricedLines, discountEntries, settings.tax);

  let plan: GuaranteePlan | null = null;
  if (input.guaranteeRequest) {
    const { method, phoneVerifiedAt } = input.guaranteeRequest;
    assertGuestMethodEnabled(method, settings);
    if (method === 'CASH') {
      if (settings.guarantee.payAtHotelOtp && !phoneVerifiedAt) throw badRequest('PHONE_NOT_VERIFIED', 'Verify your mobile number to pay at the hotel');
      await assertPayAtHotelAllowed({ phoneKey: phoneKeyOf(input.guest.phone), email: input.guest.email, rooms: input.lines.length, nights: nights.length, settings });
    }
    plan = planGuarantee({
      method,
      total: totals.grandTotal,
      checkIn: input.checkIn,
      phoneVerifiedAt: phoneVerifiedAt ?? undefined,
      defaultStatus: settings.booking.directBookingInitialStatus,
      settings,
    });
  }

  const status: BookingStatus =
    plan?.status ?? input.status ?? (input.source === 'WEBSITE' ? settings.booking.directBookingInitialStatus : 'CONFIRMED');
  const categoryIds = [...new Set(input.lines.map((l) => l.categoryId))];
  await ensureInventoryDays(categoryIds, input.checkIn, input.checkOut);

  let notificationIds: string[] = [];
  let created: BookingDoc;
  try {
    created = await runInTransaction(
      async (session) => {
        const bookingId = new Types.ObjectId();
        const lineIds = input.lines.map(() => new Types.ObjectId());

        // 1. Inventory: convert the guest's hold, or consume directly.
        if (input.hold) {
          const hold = await InventoryHold.findById(input.hold.id).session(session).lean();
          if (!hold) throw notFound('Hold');
          assertHoldUsable(hold, input.hold.token, { checkIn: input.checkIn, checkOut: input.checkOut, lines: input.lines });
          const converted = await InventoryHold.updateOne(
            { _id: hold._id, status: 'ACTIVE' },
            { $set: { status: 'CONVERTED', bookingId } },
            { session },
          );
          if (converted.modifiedCount !== 1) throw conflict('HOLD_EXPIRED', 'Your room hold has expired. Please check availability again.');
          await transferInventory(session, hold.lines, nights, 'held', 'booked');
        } else {
          await consumeInventory(session, quantitiesOf(input.lines), nights, 'booked', { respectStopSell: input.source === 'WEBSITE' });
        }

        // 2. Coupon usage (atomic, limit-checked).
        if (quote.couponId && totals.discounts.some((d) => d.type === 'COUPON')) await redeemCoupon(session, quote.couponId, guestKey);

        // 3. Room lines and physical allocation.
        const rooms: BookingRoomLine[] = [];
        const chosen: string[] = [];
        for (let i = 0; i < input.lines.length; i++) {
          const line = input.lines[i];
          const priced = pricedLines[i];
          const lineDoc = { _id: lineIds[i], categoryId: new Types.ObjectId(line.categoryId) };
          const allocation = await allocateLine(session, bookingId, lineDoc, nights, {
            roomId: line.roomId,
            exclude: chosen,
            auto: settings.booking.autoAssignRooms,
          });
          if (allocation) chosen.push(String(allocation.roomId));
          rooms.push({
            _id: lineIds[i],
            categoryId: lineDoc.categoryId,
            categoryName: priced.categoryName,
            roomId: allocation?.roomId ?? null,
            roomNumber: allocation?.roomNumber ?? null,
            adults: line.adults,
            children: line.children,
            nightly: priced.nightly,
            extraGuestPerNight: priced.extraGuestPerNight,
            roomCharge: priced.roomCharge,
            extraGuestCharge: priced.extraGuestCharge,
            lineTotal: priced.lineTotal,
          });
        }

        const now = new Date();
        const doc: Partial<BookingDoc> = {
          _id: bookingId,
          ref: generateBookingRef(settings.booking.refPrefix, today),
          source: input.source,
          channel,
          createdVia: input.createdVia,
          channelRef: input.channelRef
            ? {
                connectionId: input.channelRef.connectionId ? new Types.ObjectId(input.channelRef.connectionId) : undefined,
                otaReservationId: input.channelRef.otaReservationId,
                otaConfirmationCode: input.channelRef.otaConfirmationCode,
              }
            : undefined,
          userId: input.userId ? new Types.ObjectId(input.userId) : undefined,
          guest: {
            name: input.guest.name.trim(),
            email: input.guest.email?.trim().toLowerCase() || undefined,
            phone: input.guest.phone.trim(),
            address: input.guest.address ?? undefined,
            city: input.guest.city ?? undefined,
            country: input.guest.country ?? undefined,
          },
          guestKey,
          phoneKey: phoneKeyOf(input.guest.phone) ?? '',
          checkIn: input.checkIn,
          checkOut: input.checkOut,
          nights: nights.length,
          adults: input.lines.reduce((s, l) => s + l.adults, 0),
          children: input.lines.reduce((s, l) => s + l.children, 0),
          rooms,
          roomNights: totals.roomNights,
          pricing: {
            roomCharges: totals.roomCharges,
            extraGuestCharges: totals.extraGuestCharges,
            discounts: totals.discounts as BookingDoc['pricing']['discounts'],
            discountTotal: totals.discountTotal,
            taxes: totals.taxes,
            taxTotal: totals.taxTotal,
            grandTotal: totals.grandTotal,
            rateOverridden,
            couponId: quote.couponId ? new Types.ObjectId(quote.couponId) : undefined,
            promotionId: quote.promotionId ? new Types.ObjectId(quote.promotionId) : undefined,
          },
          otaCommission: input.otaCommission
            ? {
                amount: input.otaCommission.percent != null ? percentOf(totals.grandTotal, input.otaCommission.percent) : input.otaCommission.amount,
                percent: input.otaCommission.percent ?? null,
                note: input.otaCommission.note,
              }
            : undefined,
          status,
          preferredPaymentMethod: input.preferredPaymentMethod ?? undefined,
          guarantee: plan?.guarantee,
          specialRequests: input.specialRequests ?? undefined,
          remarks: input.remark ? [{ _id: new Types.ObjectId(), text: input.remark, by: snapshot(actor), at: now }] : [],
          needsRoomAssignment: rooms.some((r) => !r.roomId),
          legacy: input.legacy,
          holdId: input.hold ? new Types.ObjectId(input.hold.id) : undefined,
          idempotencyKey: input.idempotencyKey,
          confirmedAt: status === 'CONFIRMED' ? now : undefined,
          createdBy: snapshot(actor),
        };
        doc.finance = computeFinance(doc as BookingDoc, []);
        const [booking] = await Booking.create([doc], { session });

        // 4. Optional first payment (staff advance at booking time).
        if (input.initialPayment) {
          await insertPayment(session, booking, input.initialPayment, actor, { status: 'VERIFIED', settings });
          booking.finance = await financeFromLedger(session, booking);
          await Booking.updateOne({ _id: booking._id }, { $set: { finance: booking.finance } }, { session });
        }

        await writeAudit({
          actor,
          action: 'booking.created',
          entityType: 'Booking',
          entityId: String(booking._id),
          entityRef: booking.ref,
          summary: `Booking created via ${input.source}${channel !== 'DIRECT' ? ` (${channel})` : ''}: ${booking.rooms.length} room(s), ${input.checkIn} → ${input.checkOut}, ${formatMoney(totals.grandTotal)}`,
          session,
        });

        if (!input.silent) {
          const guestEvent: NotificationEvent = status === 'CONFIRMED' ? 'BOOKING_CONFIRMED' : 'BOOKING_PENDING';
          notificationIds = [
            ...(await notifyBookingEvent(session, booking.toObject(), guestEvent, { dedupeSuffix: 'created', staff: false })),
            ...(input.createdVia === 'STAFF' ? [] : await notifyBookingEvent(session, booking.toObject(), 'ADMIN_NEW_BOOKING', { dedupeSuffix: 'created' })),
          ];
        }
        return booking.toObject();
      },
      { label: 'create-booking', retryOn: (err) => retryOnAllocationRace(err) || isDuplicateKeyError(err, 'ref_1') },
    );
  } catch (err) {
    if (input.idempotencyKey && isDuplicateKeyError(err, 'idempotencyKey')) {
      const existing = await Booking.findOne({ idempotencyKey: input.idempotencyKey }).lean();
      if (existing) return existing;
    }
    if (isDuplicateKeyError(err, 'otaReservationId')) {
      throw conflict('DUPLICATE_OTA_RESERVATION', 'A booking for this OTA reservation already exists');
    }
    throw err;
  }

  await dispatchSoon(notificationIds);
  publish({
    type: 'booking.created',
    bookingId: String(created._id),
    ref: created.ref,
    source: created.source,
    guestName: created.guest.name,
    checkIn: created.checkIn,
    checkOut: created.checkOut,
  });
  publish({ type: 'inventory.changed', categoryIds, from: input.checkIn, to: input.checkOut, reason: 'booking-created' });
  return created;
}

/* ═════════════════════════ Modification framework ═════════════════════════ */

interface ModContext {
  session: ClientSession;
  settings: SettingsDTO;
  today: DateOnly;
  warnings: string[];
}

interface ModOutcome {
  action: string;
  summary: string;
  notify?: NotificationEvent | null;
  inventory?: { categoryIds: string[]; from: DateOnly; to: DateOnly } | null;
  statusChanged?: boolean;
}

function auditView(b: BookingDoc) {
  return {
    status: b.status,
    checkIn: b.checkIn,
    checkOut: b.checkOut,
    nights: b.nights,
    guest: b.guest,
    rooms: b.rooms.map((r) => ({ category: r.categoryName, room: r.roomNumber ?? null, adults: r.adults, children: r.children, rate: r.nightly[0]?.rate ?? 0 })),
    roomCharges: b.pricing.roomCharges,
    discountTotal: b.pricing.discountTotal,
    grandTotal: b.pricing.grandTotal,
    otaCommission: b.otaCommission?.amount ?? 0,
    specialRequests: b.specialRequests ?? null,
    cancellation: b.cancellation ?? null,
  };
}

async function modifyBooking(
  bookingId: string,
  actor: Actor,
  opts: { expectedVersion?: number | null; label: string; prepare?: () => Promise<void> },
  fn: (booking: BookingDocument, ctx: ModContext) => Promise<ModOutcome>,
): Promise<ModificationResult> {
  const settings = await getSettings();
  const today = await hotelToday();
  await opts.prepare?.();
  let notificationIds: string[] = [];
  let outcome!: ModOutcome;
  let warnings: string[] = [];
  const booking = await runInTransaction(
    async (session) => {
      warnings = [];
      const doc = await Booking.findById(bookingId).session(session);
      if (!doc) throw notFound('Booking');
      if (opts.expectedVersion != null && doc.version !== opts.expectedVersion) {
        throw conflict('BOOKING_VERSION_CONFLICT', 'This booking was changed by someone else. Reload it and try again.', { currentVersion: doc.version });
      }
      const before = auditView(doc.toObject());
      outcome = await fn(doc, { session, settings, today, warnings });
      doc.finance = await financeFromLedger(session, doc);
      doc.updatedBy = snapshot(actor);
      await doc.save({ session });
      const after = doc.toObject();
      await writeAudit({
        actor,
        action: outcome.action,
        entityType: 'Booking',
        entityId: String(doc._id),
        entityRef: doc.ref,
        summary: outcome.summary,
        before,
        after: auditView(after),
        meta: warnings.length ? { warnings } : undefined,
        session,
      });
      notificationIds = outcome.notify
        ? await notifyBookingEvent(session, after, outcome.notify, { dedupeSuffix: `${outcome.action}:${new Types.ObjectId()}` })
        : [];
      return after;
    },
    { label: opts.label, retryOn: retryOnAllocationRace },
  );
  await dispatchSoon(notificationIds);
  publish({ type: 'booking.updated', bookingId, ref: booking.ref, action: outcome.action });
  if (outcome.statusChanged) publish({ type: 'booking.status', bookingId, ref: booking.ref, status: booking.status });
  if (outcome.inventory) publish({ type: 'inventory.changed', ...outcome.inventory, reason: outcome.action });
  return { booking, warnings };
}

function assertModifiable(booking: BookingDoc, allowed: BookingStatus[] = ACTIVE_STATUSES): void {
  if (!allowed.includes(booking.status)) {
    throw unprocessable('BOOKING_NOT_MODIFIABLE', `A ${booking.status.toLowerCase().replace('_', ' ')} booking cannot be changed`);
  }
}

async function pricingContextFor(booking: BookingDocument, checkIn: DateOnly, checkOut: DateOnly, session: ClientSession, settings: SettingsDTO) {
  return loadPricingContext({
    categoryIds: [...new Set(booking.rooms.map((l) => String(l.categoryId)))],
    checkIn,
    checkOut,
    channel: salesChannelOf(booking.source),
    settings,
    session,
  });
}

/** Moves the stay to new dates, touching only nights that change. Shared by date changes and early check-out. */
async function applyDateChange(booking: BookingDocument, checkIn: DateOnly, checkOut: DateOnly, ctx: ModContext): Promise<void> {
  const { session, settings, warnings } = ctx;
  const oldNights = eachNight(booking.checkIn, booking.checkOut);
  const newNights = eachNight(checkIn, checkOut);
  const oldSet = new Set(oldNights);
  const newSet = new Set(newNights);
  const removed = oldNights.filter((n) => !newSet.has(n));
  const added = newNights.filter((n) => !oldSet.has(n));
  const qty = quantitiesOf(booking.rooms);

  await releaseInventory(session, qty, removed, 'booked');
  await consumeInventory(session, qty, added, 'booked');

  const categories = added.length ? await loadCategories(booking.rooms.map((l) => String(l.categoryId)), session) : null;
  const ctxPricing = added.length ? await pricingContextFor(booking, checkIn, checkOut, session, settings) : null;
  const assignedRooms = () => booking.rooms.filter((l) => l.roomId).map((l) => String(l.roomId));

  for (const line of booking.rooms) {
    const oldRates = new Map(line.nightly.map((n) => [n.date, n.rate]));
    const fallback = line.nightly.length ? line.nightly[line.nightly.length - 1].rate : 0;
    line.nightly = newNights.map((date) => ({
      date,
      rate:
        oldRates.get(date) ??
        (booking.pricing.rateOverridden ? fallback : resolveNightlyRate(categories!.get(String(line.categoryId))!, date, ctxPricing!).rate),
    }));

    if (line.roomId) {
      if (removed.length) await RoomNight.deleteMany({ bookingId: booking._id, bookingRoomId: line._id, date: { $in: removed } }, { session });
      const clashes = added.length ? await roomConflicts(session, line.roomId, added, String(line._id)) : [];
      if (!clashes.length) {
        await insertRoomNights(
          session,
          added.map((date) => ({ roomId: line.roomId!, categoryId: line.categoryId, date, kind: 'BOOKING' as const, bookingId: booking._id, bookingRoomId: line._id })),
        );
        continue;
      }
      const previous = line.roomNumber;
      await RoomNight.deleteMany({ bookingId: booking._id, bookingRoomId: line._id }, { session });
      line.roomId = null;
      line.roomNumber = null;
      const alt = await allocateLine(session, booking._id, line, newNights, { exclude: assignedRooms(), auto: true });
      if (alt) {
        line.roomId = alt.roomId;
        line.roomNumber = alt.roomNumber;
        warnings.push(`Room ${previous} is not free on the new dates; moved to room ${alt.roomNumber}.`);
      } else {
        warnings.push(`Room ${previous} is not free on the new dates and no single room is free for the whole stay; assign a room manually.`);
      }
    } else if (settings.booking.autoAssignRooms) {
      const alt = await allocateLine(session, booking._id, line, newNights, { exclude: assignedRooms(), auto: true });
      if (alt) {
        line.roomId = alt.roomId;
        line.roomNumber = alt.roomNumber;
      }
    }
  }
  booking.checkIn = checkIn;
  booking.checkOut = checkOut;
  booking.nights = newNights.length;
  repriceBooking(booking, settings);
}

/* ═════════════════════════ Modifications ═════════════════════════ */

export async function changeDates(
  bookingId: string,
  input: { checkIn: DateOnly; checkOut: DateOnly; expectedVersion?: number | null },
  actor: Actor,
): Promise<ModificationResult> {
  const settings = await getSettings();
  const nightsCount = diffDays(input.checkIn, input.checkOut);
  if (nightsCount < 1) throw badRequest('INVALID_DATES', 'Check-out must be after check-in');
  if (nightsCount > settings.booking.maxNights) throw badRequest('STAY_TOO_LONG', `Stays are limited to ${settings.booking.maxNights} nights`);
  const current = await Booking.findById(bookingId, { rooms: 1 }).lean();
  if (!current) throw notFound('Booking');
  return modifyBooking(
    bookingId,
    actor,
    {
      expectedVersion: input.expectedVersion,
      label: 'change-dates',
      prepare: () => ensureInventoryDays([...new Set(current.rooms.map((r) => String(r.categoryId)))], input.checkIn, input.checkOut),
    },
    async (booking, ctx) => {
      assertModifiable(booking.toObject());
      if (booking.status === 'CHECKED_IN' && input.checkIn !== booking.checkIn) {
        throw unprocessable('ALREADY_CHECKED_IN', 'The guest has checked in; only the check-out date can change');
      }
      if (input.checkIn === booking.checkIn && input.checkOut === booking.checkOut) throw badRequest('NO_CHANGE', 'The dates are unchanged');
      const old = { checkIn: booking.checkIn, checkOut: booking.checkOut };
      await applyDateChange(booking, input.checkIn, input.checkOut, ctx);
      return {
        action: 'booking.dates_changed',
        summary: `Dates changed from ${old.checkIn} → ${old.checkOut} to ${input.checkIn} → ${input.checkOut}`,
        notify: 'BOOKING_MODIFIED',
        inventory: {
          categoryIds: [...new Set(booking.rooms.map((l) => String(l.categoryId)))],
          from: minDate(old.checkIn, input.checkIn),
          to: maxDate(old.checkOut, input.checkOut),
        },
      };
    },
  );
}

export async function addRoom(
  bookingId: string,
  input: { categoryId: string; adults: number; children: number; nightlyRate?: number | null; roomId?: string | null; expectedVersion?: number | null },
  actor: Actor,
): Promise<ModificationResult> {
  const current = await Booking.findById(bookingId, { checkIn: 1, checkOut: 1 }).lean();
  if (!current) throw notFound('Booking');
  return modifyBooking(
    bookingId,
    actor,
    { expectedVersion: input.expectedVersion, label: 'add-room', prepare: () => ensureInventoryDays([input.categoryId], current.checkIn, current.checkOut) },
    async (booking, ctx) => {
      assertModifiable(booking.toObject());
      if (booking.rooms.length >= 20) throw badRequest('TOO_MANY_ROOMS', 'A booking can have at most 20 rooms');
      const nights = eachNight(booking.checkIn, booking.checkOut);
      const category = (await loadCategories([input.categoryId], ctx.session)).get(input.categoryId)!;
      const err = occupancyError(category, input.adults, input.children);
      if (err) throw badRequest('OCCUPANCY_EXCEEDED', err);
      await consumeInventory(ctx.session, [{ categoryId: input.categoryId, quantity: 1 }], nights, 'booked');
      const pricing = await loadPricingContext({
        categoryIds: [input.categoryId],
        checkIn: booking.checkIn,
        checkOut: booking.checkOut,
        channel: salesChannelOf(booking.source),
        settings: ctx.settings,
        session: ctx.session,
      });
      const priced = priceLine(category, nights, input.adults, input.children, pricing, { nightlyOverride: input.nightlyRate });
      const lineId = new Types.ObjectId();
      const allocation = await allocateLine(ctx.session, booking._id, { _id: lineId, categoryId: category._id }, nights, {
        roomId: input.roomId,
        exclude: booking.rooms.filter((l) => l.roomId).map((l) => String(l.roomId)),
        auto: ctx.settings.booking.autoAssignRooms,
      });
      booking.rooms.push({
        _id: lineId,
        categoryId: category._id,
        categoryName: category.name,
        roomId: allocation?.roomId ?? null,
        roomNumber: allocation?.roomNumber ?? null,
        adults: input.adults,
        children: input.children,
        nightly: priced.nightly,
        extraGuestPerNight: priced.extraGuestPerNight,
        roomCharge: priced.roomCharge,
        extraGuestCharge: priced.extraGuestCharge,
        lineTotal: priced.lineTotal,
      });
      if (input.nightlyRate != null) booking.pricing.rateOverridden = true;
      repriceBooking(booking, ctx.settings);
      return {
        action: 'booking.room_added',
        summary: `Added a ${category.name}${allocation ? ` (room ${allocation.roomNumber})` : ''}`,
        notify: 'BOOKING_MODIFIED',
        inventory: { categoryIds: [input.categoryId], from: booking.checkIn, to: booking.checkOut },
      };
    },
  );
}

export async function removeRoom(bookingId: string, lineId: string, actor: Actor, expectedVersion?: number | null): Promise<ModificationResult> {
  return modifyBooking(bookingId, actor, { expectedVersion, label: 'remove-room' }, async (booking, ctx) => {
    assertModifiable(booking.toObject(), ['PENDING', 'CONFIRMED']);
    const line = booking.rooms.find((l) => String(l._id) === lineId);
    if (!line) throw notFound('Room line');
    if (booking.rooms.length === 1) throw unprocessable('LAST_ROOM', 'A booking must keep at least one room; cancel the booking instead');
    await releaseInventory(ctx.session, [{ categoryId: line.categoryId, quantity: 1 }], eachNight(booking.checkIn, booking.checkOut), 'booked');
    await RoomNight.deleteMany({ bookingId: booking._id, bookingRoomId: line._id }, { session: ctx.session });
    const label = `${line.categoryName}${line.roomNumber ? ` (room ${line.roomNumber})` : ''}`;
    const categoryId = String(line.categoryId);
    booking.rooms = booking.rooms.filter((l) => String(l._id) !== lineId) as typeof booking.rooms;
    repriceBooking(booking, ctx.settings);
    return {
      action: 'booking.room_removed',
      summary: `Removed ${label}`,
      notify: 'BOOKING_MODIFIED',
      inventory: { categoryIds: [categoryId], from: booking.checkIn, to: booking.checkOut },
    };
  });
}

/** Assigns, moves or un-assigns the physical room of a line (a different category moves the inventory too). */
export async function assignRoom(
  bookingId: string,
  lineId: string,
  input: { roomId: string | null; keepRate?: boolean; expectedVersion?: number | null },
  actor: Actor,
): Promise<ModificationResult> {
  let targetCategory: string | null = null;
  if (input.roomId) {
    const room = await Room.findById(input.roomId, { categoryId: 1 }).lean();
    if (!room) throw notFound('Room');
    targetCategory = String(room.categoryId);
  }
  const current = await Booking.findById(bookingId, { checkIn: 1, checkOut: 1 }).lean();
  if (!current) throw notFound('Booking');
  return modifyBooking(
    bookingId,
    actor,
    {
      expectedVersion: input.expectedVersion,
      label: 'assign-room',
      prepare: async () => {
        if (targetCategory) await ensureInventoryDays([targetCategory], current.checkIn, current.checkOut);
      },
    },
    async (booking, ctx) => {
      assertModifiable(booking.toObject());
      const line = booking.rooms.find((l) => String(l._id) === lineId);
      if (!line) throw notFound('Room line');
      const nights = eachNight(booking.checkIn, booking.checkOut);
      // Nights already slept stay with the previous room; a move affects tonight onward.
      const movable = booking.status === 'CHECKED_IN' ? nights.filter((n) => n >= ctx.today) : nights;
      if (!movable.length) throw unprocessable('STAY_COMPLETED', 'There are no remaining nights to move');
      const previous = line.roomNumber;

      if (!input.roomId) {
        if (booking.status === 'CHECKED_IN') throw unprocessable('ALREADY_CHECKED_IN', 'A checked-in guest must stay allocated to a room');
        await RoomNight.deleteMany({ bookingId: booking._id, bookingRoomId: line._id }, { session: ctx.session });
        line.roomId = null;
        line.roomNumber = null;
        booking.needsRoomAssignment = true;
        return { action: 'booking.room_unassigned', summary: `Room ${previous ?? '—'} unassigned from ${line.categoryName}` };
      }

      let categoryChanged = false;
      if (targetCategory && targetCategory !== String(line.categoryId)) {
        // Category change: move the line's inventory to the new category.
        await consumeInventory(ctx.session, [{ categoryId: targetCategory, quantity: 1 }], movable, 'booked');
        await releaseInventory(ctx.session, [{ categoryId: line.categoryId, quantity: 1 }], movable, 'booked');
        const category = (await loadCategories([targetCategory], ctx.session)).get(targetCategory)!;
        const err = occupancyError(category, line.adults, line.children);
        if (err) throw badRequest('OCCUPANCY_EXCEEDED', err);
        if (!input.keepRate) {
          const pricing = await loadPricingContext({
            categoryIds: [targetCategory],
            checkIn: booking.checkIn,
            checkOut: booking.checkOut,
            channel: salesChannelOf(booking.source),
            settings: ctx.settings,
            session: ctx.session,
          });
          const movableSet = new Set(movable);
          line.nightly = line.nightly.map((n) => (movableSet.has(n.date) ? { date: n.date, rate: resolveNightlyRate(category, n.date, pricing).rate } : n));
          line.extraGuestPerNight = extraGuestPerNight(category, line.adults, line.children);
        }
        ctx.warnings.push(`Category changed from ${line.categoryName} to ${category.name}${input.keepRate ? ' (rate kept)' : ''}.`);
        line.categoryId = category._id;
        line.categoryName = category.name;
        categoryChanged = true;
      }

      await RoomNight.deleteMany({ bookingId: booking._id, bookingRoomId: line._id, date: { $in: movable } }, { session: ctx.session });
      const allocation = await allocateLine(ctx.session, booking._id, line, movable, { roomId: input.roomId, auto: false });
      line.roomId = allocation!.roomId;
      line.roomNumber = allocation!.roomNumber;
      repriceBooking(booking, ctx.settings);
      return {
        action: previous ? 'booking.room_moved' : 'booking.room_assigned',
        summary: previous ? `Moved from room ${previous} to ${allocation!.roomNumber}` : `Assigned room ${allocation!.roomNumber}`,
        inventory: categoryChanged ? { categoryIds: [targetCategory!], from: movable[0], to: booking.checkOut } : null,
      };
    },
  );
}

export async function updateOccupancy(
  bookingId: string,
  lineId: string,
  input: { adults: number; children: number; expectedVersion?: number | null },
  actor: Actor,
): Promise<ModificationResult> {
  return modifyBooking(bookingId, actor, { expectedVersion: input.expectedVersion, label: 'occupancy' }, async (booking, ctx) => {
    assertModifiable(booking.toObject());
    const line = booking.rooms.find((l) => String(l._id) === lineId);
    if (!line) throw notFound('Room line');
    const category = (await loadCategories([String(line.categoryId)], ctx.session)).get(String(line.categoryId))!;
    const err = occupancyError(category, input.adults, input.children);
    if (err) throw badRequest('OCCUPANCY_EXCEEDED', err);
    const before = `${line.adults}A/${line.children}C`;
    line.adults = input.adults;
    line.children = input.children;
    line.extraGuestPerNight = extraGuestPerNight(category, input.adults, input.children);
    repriceBooking(booking, ctx.settings);
    return {
      action: 'booking.occupancy_changed',
      summary: `Occupancy of ${line.categoryName} changed from ${before} to ${input.adults}A/${input.children}C`,
      notify: 'BOOKING_MODIFIED',
    };
  });
}

export async function updateGuest(
  bookingId: string,
  input: { guest?: Partial<GuestInput>; specialRequests?: string | null; preferredPaymentMethod?: PaymentMethod | null; expectedVersion?: number | null },
  actor: Actor,
): Promise<ModificationResult> {
  return modifyBooking(bookingId, actor, { expectedVersion: input.expectedVersion, label: 'guest' }, async (booking) => {
    if (input.guest) {
      const g = input.guest;
      if (g.name !== undefined) booking.guest.name = g.name.trim();
      if (g.phone !== undefined) booking.guest.phone = g.phone.trim();
      if (g.email !== undefined) booking.guest.email = g.email?.trim().toLowerCase() || undefined;
      if (g.address !== undefined) booking.guest.address = g.address ?? undefined;
      if (g.city !== undefined) booking.guest.city = g.city ?? undefined;
      if (g.country !== undefined) booking.guest.country = g.country ?? undefined;
      booking.guestKey = normaliseGuestKey(booking.guest);
      booking.phoneKey = phoneKeyOf(booking.guest.phone) ?? '';
    }
    if (input.specialRequests !== undefined) booking.specialRequests = input.specialRequests ?? undefined;
    if (input.preferredPaymentMethod !== undefined) booking.preferredPaymentMethod = input.preferredPaymentMethod ?? undefined;
    return { action: 'booking.guest_updated', summary: 'Guest details updated' };
  });
}

export async function updatePricing(
  bookingId: string,
  input: {
    manualDiscount?: { kind: 'PERCENT' | 'AMOUNT'; value: number; reason?: string } | null;
    lineRates?: { lineId: string; nightlyRate: number }[];
    otaCommission?: { amount: number; percent?: number | null; note?: string } | null;
    expectedVersion?: number | null;
  },
  actor: Actor,
): Promise<ModificationResult> {
  return modifyBooking(bookingId, actor, { expectedVersion: input.expectedVersion, label: 'pricing' }, async (booking, ctx) => {
    assertModifiable(booking.toObject(), ['PENDING', 'CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT']);
    const parts: string[] = [];
    if (input.lineRates?.length) {
      for (const { lineId, nightlyRate } of input.lineRates) {
        const line = booking.rooms.find((l) => String(l._id) === lineId);
        if (!line) throw notFound('Room line');
        line.nightly = line.nightly.map((n) => ({ date: n.date, rate: nightlyRate }));
        parts.push(`${line.categoryName} rate set to ${formatMoney(nightlyRate)}/night`);
      }
      booking.pricing.rateOverridden = true;
    }
    if (input.manualDiscount !== undefined) {
      const others = (booking.pricing.discounts as DiscountEntry[]).filter((d) => d.type !== 'MANUAL');
      if (input.manualDiscount && input.manualDiscount.value > 0) {
        others.push({
          type: 'MANUAL',
          label: input.manualDiscount.reason?.trim() || 'Discount',
          amount: 0,
          basis: { kind: input.manualDiscount.kind, value: input.manualDiscount.value },
        });
        parts.push(
          `Manual discount ${input.manualDiscount.kind === 'PERCENT' ? `${input.manualDiscount.value}%` : formatMoney(input.manualDiscount.value)}`,
        );
      } else parts.push('Manual discount removed');
      booking.pricing.discounts = others as BookingDoc['pricing']['discounts'];
    }
    if (input.otaCommission !== undefined) {
      booking.otaCommission = input.otaCommission
        ? { amount: input.otaCommission.amount, percent: input.otaCommission.percent ?? null, note: input.otaCommission.note }
        : undefined;
      parts.push('OTA commission updated');
    }
    repriceBooking(booking, ctx.settings);
    return { action: 'booking.pricing_changed', summary: parts.join('; ') || 'Pricing recalculated', notify: input.lineRates?.length || input.manualDiscount !== undefined ? 'BOOKING_MODIFIED' : null };
  });
}

export async function addRemark(bookingId: string, text: string, actor: Actor): Promise<BookingDoc> {
  const trimmed = text.trim();
  if (!trimmed) throw badRequest('EMPTY_REMARK', 'Remark cannot be empty');
  const updated = await runInTransaction(async (session) => {
    const booking = await Booking.findByIdAndUpdate(
      bookingId,
      { $push: { remarks: { _id: new Types.ObjectId(), text: trimmed, by: snapshot(actor), at: new Date() } } },
      { new: true, session },
    ).lean();
    if (!booking) throw notFound('Booking');
    await writeAudit({ actor, action: 'booking.remark_added', entityType: 'Booking', entityId: bookingId, entityRef: booking.ref, summary: `Remark: ${trimmed.slice(0, 200)}`, session });
    return booking;
  });
  publish({ type: 'booking.updated', bookingId, ref: updated.ref, action: 'booking.remark_added' });
  return updated;
}

/* ═════════════════════════ Status transitions ═════════════════════════ */

async function releaseAllInventory(booking: BookingDocument, session: ClientSession): Promise<void> {
  await releaseInventory(session, quantitiesOf(booking.rooms), eachNight(booking.checkIn, booking.checkOut), 'booked');
  await RoomNight.deleteMany({ bookingId: booking._id }, { session });
}

export type StatusAction = 'confirm' | 'check-in' | 'check-out' | 'no-show';

export async function transitionStatus(
  bookingId: string,
  action: StatusAction,
  actor: Actor,
  opts: { expectedVersion?: number | null; noShowFee?: number | null } = {},
): Promise<ModificationResult> {
  const now = new Date();
  return modifyBooking(bookingId, actor, { expectedVersion: opts.expectedVersion, label: `status-${action}` }, async (booking, ctx) => {
    const from = booking.status;
    const categoryIds = [...new Set(booking.rooms.map((l) => String(l.categoryId)))];
    switch (action) {
      case 'confirm': {
        if (from !== 'PENDING') throw unprocessable('INVALID_TRANSITION', 'Only pending bookings can be confirmed');
        booking.status = 'CONFIRMED';
        booking.confirmedAt = now;
        // Staff vouch for the guest: no advance / reconfirmation deadline applies any more.
        if (booking.guarantee && !booking.guarantee.securedAt) {
          booking.set('guarantee.securedAt', now);
          booking.set('guarantee.securedBy', 'STAFF');
        }
        return { action: 'booking.confirmed', summary: 'Booking confirmed', notify: 'BOOKING_CONFIRMED', statusChanged: true };
      }
      case 'check-in': {
        if (!['PENDING', 'CONFIRMED'].includes(from)) throw unprocessable('INVALID_TRANSITION', `A ${from.toLowerCase()} booking cannot be checked in`);
        if (ctx.today < booking.checkIn) throw unprocessable('TOO_EARLY', `Check-in opens on ${booking.checkIn}`);
        if (ctx.today >= booking.checkOut) throw unprocessable('STAY_ENDED', 'The stay dates have passed; modify the dates first');
        const unassigned = booking.rooms.filter((l) => !l.roomId);
        if (unassigned.length) throw unprocessable('ROOMS_NOT_ASSIGNED', `Assign rooms before check-in (${unassigned.map((l) => l.categoryName).join(', ')})`);
        booking.status = 'CHECKED_IN';
        booking.checkedInAt = now;
        if (!booking.confirmedAt) booking.confirmedAt = now;
        return { action: 'booking.checked_in', summary: `Guest checked in (rooms ${booking.rooms.map((l) => l.roomNumber).join(', ')})`, statusChanged: true };
      }
      case 'check-out': {
        if (from !== 'CHECKED_IN') throw unprocessable('INVALID_TRANSITION', 'Only checked-in bookings can be checked out');
        let summary = 'Guest checked out';
        let inventory: ModOutcome['inventory'] = null;
        if (ctx.today < booking.checkOut) {
          const newCheckOut = maxDate(addDays(booking.checkIn, 1), ctx.today);
          if (newCheckOut < booking.checkOut) {
            const oldCheckOut = booking.checkOut;
            await applyDateChange(booking, booking.checkIn, newCheckOut, ctx);
            summary = `Guest checked out early (stay shortened from ${oldCheckOut} to ${newCheckOut})`;
            inventory = { categoryIds, from: newCheckOut, to: oldCheckOut };
          }
        }
        booking.status = 'CHECKED_OUT';
        booking.checkedOutAt = now;
        const roomIds = booking.rooms.filter((l) => l.roomId).map((l) => l.roomId!);
        await Room.updateMany({ _id: { $in: roomIds } }, { $set: { housekeeping: 'DIRTY' } }, { session: ctx.session });
        return { action: 'booking.checked_out', summary, statusChanged: true, inventory };
      }
      case 'no-show': {
        if (!['PENDING', 'CONFIRMED'].includes(from)) throw unprocessable('INVALID_TRANSITION', `A ${from.toLowerCase()} booking cannot be marked as no-show`);
        if (ctx.today < booking.checkIn) throw unprocessable('TOO_EARLY', 'A booking can be marked as no-show only from its check-in date');
        await releaseAllInventory(booking, ctx.session);
        booking.status = 'NO_SHOW';
        booking.noShowAt = now;
        booking.noShowFee = opts.noShowFee ?? percentOf(booking.pricing.grandTotal, ctx.settings.cancellation.noShowFeePercent);
        return {
          action: 'booking.no_show',
          summary: `Marked as no-show (fee ${formatMoney(booking.noShowFee)})`,
          statusChanged: true,
          inventory: { categoryIds, from: booking.checkIn, to: booking.checkOut },
        };
      }
      default:
        throw badRequest('INVALID_ACTION', 'Unknown status action');
    }
  });
}

/* ═════════════════════════ Cancellation ═════════════════════════ */

/** Merges into the cancellation sub-document using plain values (never spread a Mongoose subdocument). */
function patchCancellation(booking: BookingDocument, patch: NonNullable<BookingDoc['cancellation']>): void {
  const current = (booking.toObject().cancellation ?? {}) as Record<string, unknown>;
  const next = Object.fromEntries(Object.entries({ ...current, ...patch }).filter(([, v]) => v !== undefined));
  booking.set('cancellation', next);
}

async function cancelInside(
  booking: BookingDocument,
  ctx: ModContext,
  actor: Actor,
  input: { reason: string; fee?: number | null; feePercent?: number | null },
): Promise<ModOutcome> {
  if (!['PENDING', 'CONFIRMED'].includes(booking.status)) {
    throw unprocessable('INVALID_TRANSITION', booking.status === 'CHECKED_IN' ? 'A checked-in booking cannot be cancelled; check the guest out instead' : `A ${booking.status.toLowerCase().replace('_', ' ')} booking cannot be cancelled`);
  }
  const policy = cancellationPolicyFee(booking, ctx.today, ctx.settings);
  let fee = policy.fee;
  let feePercent: number | undefined = policy.feePercent;
  if (input.fee != null) {
    fee = input.fee;
    feePercent = undefined;
  } else if (input.feePercent != null) {
    feePercent = input.feePercent;
    fee = percentOf(booking.pricing.grandTotal, input.feePercent);
  }
  if (fee < 0 || fee > booking.pricing.grandTotal) throw badRequest('INVALID_FEE', 'The cancellation fee must be between zero and the booking total');

  await releaseAllInventory(booking, ctx.session);
  if (booking.pricing.couponId) await restoreCoupon(ctx.session, String(booking.pricing.couponId), booking.guestKey);
  const now = new Date();
  booking.status = 'CANCELLED';
  booking.cancelledAt = now;
  patchCancellation(booking, {
    ...(booking.cancellation?.requestStatus === 'REQUESTED' ? { requestStatus: 'APPROVED' as const, decidedAt: now, decidedBy: snapshot(actor) } : {}),
    fee,
    feePercent,
    reason: input.reason,
    cancelledAt: now,
    cancelledBy: snapshot(actor),
  });
  return {
    action: 'booking.cancelled',
    summary: `Booking cancelled (${input.reason}); fee ${formatMoney(fee)}`,
    notify: 'BOOKING_CANCELLED',
    statusChanged: true,
    inventory: { categoryIds: [...new Set(booking.rooms.map((l) => String(l.categoryId)))], from: booking.checkIn, to: booking.checkOut },
  };
}

export async function cancelBooking(
  bookingId: string,
  input: { reason: string; fee?: number | null; feePercent?: number | null; expectedVersion?: number | null },
  actor: Actor,
): Promise<ModificationResult> {
  if (!input.reason?.trim()) throw badRequest('REASON_REQUIRED', 'A cancellation reason is required');
  return modifyBooking(bookingId, actor, { expectedVersion: input.expectedVersion, label: 'cancel' }, (booking, ctx) => cancelInside(booking, ctx, actor, input));
}

/** Guest-initiated cancellation: immediate (AUTO) or a request for staff (REQUEST), per settings. */
export async function requestCancellation(bookingId: string, reason: string, actor: Actor): Promise<ModificationResult> {
  return modifyBooking(bookingId, actor, { label: 'cancel-request' }, async (booking, ctx) => {
    const preview = guestCancellationPreview(booking, ctx.today, ctx.settings);
    if (!preview.allowed) throw unprocessable('CANCELLATION_NOT_ALLOWED', preview.reason ?? 'This booking cannot be cancelled online');
    const text = reason.trim() || 'Requested by guest';
    // AUTO by settings, or always for an unconfirmed booking with nothing paid (see guestCancellationPreview).
    if (preview.mode === 'AUTO') {
      patchCancellation(booking, { requestedAt: new Date(), requestReason: text, requestedBy: snapshot(actor), requestStatus: 'REQUESTED' });
      return cancelInside(booking, ctx, actor, { reason: `Guest cancellation: ${text}`, feePercent: preview.feePercent });
    }
    patchCancellation(booking, {
      requestedAt: new Date(),
      requestReason: text,
      requestStatus: 'REQUESTED',
      requestedBy: snapshot(actor),
      feePercent: preview.feePercent,
      fee: preview.fee,
    });
    return { action: 'booking.cancellation_requested', summary: `Guest requested cancellation: ${text}`, notify: 'CANCELLATION_REQUESTED' };
  });
}

export async function decideCancellationRequest(
  bookingId: string,
  input: { approve: boolean; note?: string | null; fee?: number | null; expectedVersion?: number | null },
  actor: Actor,
): Promise<ModificationResult> {
  return modifyBooking(bookingId, actor, { expectedVersion: input.expectedVersion, label: 'cancel-decision' }, async (booking, ctx) => {
    if (booking.cancellation?.requestStatus !== 'REQUESTED') throw unprocessable('NO_PENDING_REQUEST', 'There is no pending cancellation request');
    if (input.approve) {
      const fee = input.fee ?? booking.cancellation.fee ?? null;
      const outcome = await cancelInside(booking, ctx, actor, { reason: `Guest request approved${input.note ? `: ${input.note}` : ''}`, fee });
      patchCancellation(booking, { decisionNote: input.note ?? undefined });
      return outcome;
    }
    patchCancellation(booking, { requestStatus: 'REJECTED', decidedAt: new Date(), decidedBy: snapshot(actor), decisionNote: input.note ?? undefined });
    return { action: 'booking.cancellation_rejected', summary: `Cancellation request rejected${input.note ? `: ${input.note}` : ''}`, notify: 'BOOKING_MODIFIED' };
  });
}

/* ═════════════════════════ No-show protection ═════════════════════════ */

/** Guest confirms they are still coming (pay-at-hotel bookings made well ahead). Idempotent. */
export async function reconfirmBooking(bookingId: string, actor: Actor): Promise<ModificationResult> {
  const current = await Booking.findById(bookingId).lean();
  if (!current) throw notFound('Booking');
  if (current.status === 'CONFIRMED' && current.guarantee?.securedAt) return { booking: current, warnings: [] };
  return modifyBooking(bookingId, actor, { label: 'reconfirm' }, async (booking, ctx) => {
    const g = booking.guarantee;
    if (booking.status !== 'PENDING' || g?.kind !== 'PAY_AT_HOTEL' || !g.deadline) {
      throw unprocessable('NOTHING_TO_CONFIRM', 'This booking does not need to be confirmed.');
    }
    const now = new Date();
    if (g.reconfirmFrom && now < g.reconfirmFrom) {
      const opens = new Intl.DateTimeFormat('en-IN', { timeZone: ctx.settings.hotel.timezone, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(g.reconfirmFrom);
      throw unprocessable('RECONFIRM_NOT_OPEN', `You can confirm this booking from ${opens}. We will send you a reminder.`);
    }
    booking.status = 'CONFIRMED';
    booking.confirmedAt = now;
    booking.set('guarantee.securedAt', now);
    booking.set('guarantee.securedBy', 'GUEST');
    return { action: 'booking.reconfirmed', summary: 'Guest reconfirmed the booking', notify: 'BOOKING_CONFIRMED', statusChanged: true };
  });
}

/** Staff keep an unpaid / unconfirmed booking for a late or vouched-for guest: it is never released automatically. */
export async function setHoldForArrival(bookingId: string, input: { hold: boolean; expectedVersion?: number | null }, actor: Actor): Promise<ModificationResult> {
  return modifyBooking(bookingId, actor, { expectedVersion: input.expectedVersion, label: 'hold-for-arrival' }, async (booking) => {
    assertModifiable(booking.toObject(), ['PENDING', 'CONFIRMED']);
    if (!booking.guarantee) throw unprocessable('NO_GUARANTEE', 'Only website bookings are released automatically');
    booking.set('guarantee.holdForArrival', input.hold);
    booking.set('guarantee.holdForArrivalBy', input.hold ? snapshot(actor) : undefined);
    return input.hold
      ? { action: 'booking.held_for_arrival', summary: 'Room held for the guest’s arrival: it will not be released automatically' }
      : { action: 'booking.hold_for_arrival_removed', summary: 'Automatic release re-enabled' };
  });
}

/** Thrown inside a release when the booking changed since it was selected (the guest paid, staff confirmed…). */
class ReleaseSkipped extends Error {}

const RELEASE_TEXT = {
  ADVANCE_UNPAID: 'Released automatically: the advance was not paid in time',
  NOT_RECONFIRMED: 'Released automatically: the guest did not reconfirm in time',
} as const;

/** Releases PENDING website bookings whose deadline passed with no advance paid / no reconfirmation. */
export async function releaseUnsecuredBookings(actor: Actor): Promise<number> {
  const due = await Booking.find(
    {
      status: 'PENDING',
      'guarantee.kind': { $exists: true },
      'guarantee.deadline': { $lt: new Date() },
      'guarantee.securedAt': { $exists: false },
      'guarantee.holdForArrival': { $ne: true },
    },
    { _id: 1 },
  )
    .limit(100)
    .lean();
  let count = 0;
  for (const b of due) {
    try {
      await modifyBooking(String(b._id), actor, { label: 'guarantee-release' }, async (booking, ctx) => {
        const g = booking.guarantee;
        if (booking.status !== 'PENDING' || !g?.deadline || g.securedAt || g.holdForArrival || g.deadline > new Date()) throw new ReleaseSkipped();
        // Money paid or awaiting verification: never release automatically; staff decide.
        if (booking.finance.netPaid + booking.finance.pendingVerification > 0) throw new ReleaseSkipped();
        const reason = g.kind === 'ADVANCE' ? 'ADVANCE_UNPAID' : 'NOT_RECONFIRMED';
        booking.set('guarantee.released', reason);
        const outcome = await cancelInside(booking, ctx, actor, { reason: RELEASE_TEXT[reason], fee: 0 });
        return { ...outcome, action: 'booking.released', summary: RELEASE_TEXT[reason], notify: 'BOOKING_RELEASED' };
      });
      count++;
    } catch (err) {
      if (!(err instanceof ReleaseSkipped)) logger.warn({ err, bookingId: String(b._id) }, 'unsecured booking release skipped');
    }
  }
  return count;
}

/** Arrival day: unpaid pay-at-hotel bookings not checked in by the release time become no-shows (no fee: nothing was paid). */
export async function releaseNoArrivals(actor: Actor): Promise<number> {
  const settings = await getSettings();
  const time = settings.guarantee.arrivalReleaseTime;
  if (!time) return 0;
  const today = await hotelToday();
  const candidates = await Booking.find(
    {
      'guarantee.kind': 'PAY_AT_HOTEL',
      status: { $in: ['PENDING', 'CONFIRMED'] },
      checkIn: { $lte: today },
      'guarantee.holdForArrival': { $ne: true },
      'finance.netPaid': { $lte: 0 },
      'finance.pendingVerification': { $lte: 0 },
    },
    { _id: 1, checkIn: 1 },
  )
    .limit(100)
    .lean();
  let count = 0;
  for (const c of candidates) {
    if (zonedDateTime(c.checkIn, time, settings.hotel.timezone) > new Date()) continue;
    try {
      await modifyBooking(String(c._id), actor, { label: 'arrival-release' }, async (booking, ctx) => {
        if (!arrivalReleaseApplies(booking)) throw new ReleaseSkipped();
        await releaseAllInventory(booking, ctx.session);
        booking.status = 'NO_SHOW';
        booking.noShowAt = new Date();
        booking.noShowFee = 0;
        booking.set('guarantee.released', 'NOT_ARRIVED');
        return {
          action: 'booking.no_show',
          summary: `Released automatically: not checked in by ${to12h(time)} on the arrival day (no fee — nothing was paid)`,
          notify: 'BOOKING_RELEASED',
          statusChanged: true,
          inventory: { categoryIds: [...new Set(booking.rooms.map((l) => String(l.categoryId)))], from: booking.checkIn, to: booking.checkOut },
        };
      });
      count++;
    } catch (err) {
      if (!(err instanceof ReleaseSkipped)) logger.warn({ err, bookingId: String(c._id) }, 'arrival-day release skipped');
    }
  }
  return count;
}

/* ═════════════════════════ Maintenance ═════════════════════════ */

/**
 * Auto-cancels PENDING bookings older than settings.booking.pendingExpiryHours (0 disables).
 * Bookings with a no-show-protection deadline follow that deadline instead.
 */
export async function expirePendingBookings(actor: Actor): Promise<number> {
  const settings = await getSettings();
  const hours = settings.booking.pendingExpiryHours;
  if (!hours) return 0;
  const cutoff = new Date(Date.now() - hours * 3600_000);
  const stale = await Booking.find(
    { status: 'PENDING', createdAt: { $lt: cutoff }, 'guarantee.deadline': { $exists: false }, 'guarantee.holdForArrival': { $ne: true } },
    { _id: 1 },
  )
    .limit(100)
    .lean();
  let count = 0;
  for (const b of stale) {
    try {
      await modifyBooking(String(b._id), actor, { label: 'pending-expiry' }, (booking, ctx) =>
        cancelInside(booking, ctx, actor, { reason: `Not confirmed within ${hours} hours`, fee: 0 }),
      );
      count++;
    } catch (err) {
      logger.warn({ err, bookingId: String(b._id) }, 'pending booking expiry skipped');
    }
  }
  return count;
}
