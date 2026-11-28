import { Types, type ClientSession } from 'mongoose';
import {
  allocateProportionally,
  dayOfWeek,
  diffDays,
  eachNight,
  percentOf,
  roundToRupee,
  type DateOnly,
  type DiscountDTO,
  type DiscountType,
  type QuoteDTO,
  type QuoteLineDTO,
  type SalesChannel,
  type SettingsDTO,
  type TaxDTO,
} from '@hms/shared';
import { badRequest, notFound, unprocessable } from '@/core/errors';
import { readInventory } from '@/modules/inventory/inventory.service';
import { RoomCategory, type RoomCategoryDoc } from '@/modules/rooms/rooms.models';
import { getSettings, hotelToday } from '@/modules/settings/settings.service';
import { Coupon, CouponUsage, Promotion, RateRule, type CouponDoc, type DiscountRule, type RateRuleDoc } from './pricing.models';

export type CategoryPricing = Pick<
  RoomCategoryDoc,
  | '_id'
  | 'name'
  | 'basePrice'
  | 'weekendPrice'
  | 'extraAdultPrice'
  | 'extraChildPrice'
  | 'baseOccupancy'
  | 'maxAdults'
  | 'maxChildren'
  | 'maxOccupancy'
>;

export interface PricingContext {
  channel: SalesChannel;
  bookingDate: DateOnly;
  checkIn: DateOnly;
  stayNights: number;
  rateAdjustmentPercent: number;
  weekendNights: number[];
  rules: RateRuleDoc[];
  /** categoryId → date → occupancy % (only loaded when occupancy rules exist). */
  occupancy: Map<string, Map<DateOnly, number>>;
}

/* ───────── Rule matching ───────── */

function ruleMatches(rule: RateRuleDoc, categoryId: string, date: DateOnly, ctx: PricingContext): boolean {
  if (!rule.isActive) return false;
  if (rule.categoryIds.length && !rule.categoryIds.some((c) => String(c) === categoryId)) return false;
  if (rule.channels.length && !rule.channels.includes(ctx.channel)) return false;
  if (rule.startDate && date < rule.startDate) return false;
  if (rule.endDate && date > rule.endDate) return false;
  if (rule.daysOfWeek.length && !rule.daysOfWeek.includes(dayOfWeek(date))) return false;
  const c = rule.conditions ?? {};
  switch (rule.type) {
    case 'OCCUPANCY': {
      const pct = ctx.occupancy.get(categoryId)?.get(date) ?? 0;
      if (c.minOccupancyPct != null && pct < c.minOccupancyPct) return false;
      if (c.maxOccupancyPct != null && pct > c.maxOccupancyPct) return false;
      return true;
    }
    case 'LEAD_TIME': {
      const lead = diffDays(ctx.bookingDate, ctx.checkIn);
      if (c.minLeadDays != null && lead < c.minLeadDays) return false;
      if (c.maxLeadDays != null && lead > c.maxLeadDays) return false;
      return true;
    }
    case 'LENGTH_OF_STAY':
      return c.minNights == null || ctx.stayNights >= c.minNights;
    default:
      return true;
  }
}

function pickTop(rules: RateRuleDoc[]): RateRuleDoc | undefined {
  return [...rules].sort((a, b) => b.priority - a.priority || b.createdAt.getTime() - a.createdAt.getTime())[0];
}

function applyAdjustment(rate: number, adj: { kind: string; value: number }): number {
  switch (adj.kind) {
    case 'SET':
      return adj.value;
    case 'PERCENT':
      return rate + (rate * adj.value) / 100;
    case 'AMOUNT':
      return rate + adj.value;
    default:
      return rate;
  }
}

/** Order in which rule types are applied; each type contributes at most one (highest-priority) rule. */
export const RULE_PIPELINE = ['SEASONAL', 'DATE_OVERRIDE', 'OCCUPANCY', 'LEAD_TIME', 'LENGTH_OF_STAY'] as const;

/**
 * Nightly room rate for one category/date/channel:
 * base (weekday or weekend) → seasonal → date override → occupancy → lead time →
 * length of stay → channel markup, rounded to the rupee and never negative.
 */
export function resolveNightlyRate(category: CategoryPricing, date: DateOnly, ctx: PricingContext): { rate: number; ruleIds: string[] } {
  const weekend = ctx.weekendNights.includes(dayOfWeek(date));
  let rate = weekend && category.weekendPrice != null ? category.weekendPrice : category.basePrice;
  const ruleIds: string[] = [];
  const categoryId = String(category._id);
  for (const type of RULE_PIPELINE) {
    const rule = pickTop(ctx.rules.filter((r) => r.type === type && ruleMatches(r, categoryId, date, ctx)));
    if (rule) {
      rate = applyAdjustment(rate, rule.adjustment);
      ruleIds.push(String(rule._id));
    }
  }
  if (ctx.rateAdjustmentPercent) rate += (rate * ctx.rateAdjustmentPercent) / 100;
  return { rate: Math.max(0, roundToRupee(rate)), ruleIds };
}

export function occupancyError(category: CategoryPricing, adults: number, children: number): string | null {
  if (adults < 1) return 'At least one adult is required per room';
  if (adults > category.maxAdults) return `${category.name} allows at most ${category.maxAdults} adults per room`;
  if (children > category.maxChildren) return `${category.name} allows at most ${category.maxChildren} children per room`;
  if (adults + children > category.maxOccupancy) return `${category.name} allows at most ${category.maxOccupancy} guests per room`;
  return null;
}

/** Extra-guest charge per night: base occupancy is filled by adults first, then children. */
export function extraGuestPerNight(category: CategoryPricing, adults: number, children: number): number {
  const extraAdults = Math.max(0, adults - category.baseOccupancy);
  const freeSlots = Math.max(0, category.baseOccupancy - adults);
  const extraChildren = Math.max(0, children - freeSlots);
  return extraAdults * category.extraAdultPrice + extraChildren * category.extraChildPrice;
}

export interface PricedLine extends QuoteLineDTO {}

export function priceLine(
  category: CategoryPricing,
  nights: DateOnly[],
  adults: number,
  children: number,
  ctx: PricingContext,
  opts: { nightlyOverride?: number | null; explicitNightly?: { date: DateOnly; rate: number }[] } = {},
): PricedLine {
  const nightly =
    opts.explicitNightly ??
    nights.map((date) => ({ date, rate: opts.nightlyOverride != null ? opts.nightlyOverride : resolveNightlyRate(category, date, ctx).rate }));
  const extra = extraGuestPerNight(category, adults, children);
  const roomCharge = nightly.reduce((s, n) => s + n.rate, 0);
  const extraGuestCharge = extra * nightly.length;
  return {
    categoryId: String(category._id),
    categoryName: category.name,
    adults,
    children,
    nightly,
    roomCharge,
    extraGuestPerNight: extra,
    extraGuestCharge,
    lineTotal: roomCharge + extraGuestCharge,
  };
}

/* ───────── Discounts & taxes ───────── */

export interface DiscountEntry extends DiscountDTO {
  basis?: DiscountRule & { categoryIds?: string[] };
  refId?: string;
}

/** Re-derives a stored discount for changed lines (percent discounts follow the new eligible amount). */
export function recomputeDiscount(entry: DiscountEntry, lines: PricedLine[]): DiscountEntry {
  if (!entry.basis || entry.type === 'OTA') return entry;
  return { ...entry, amount: discountAmount(entry.basis, eligibleBase(lines, entry.basis.categoryIds ?? [])) };
}

export function discountAmount(rule: DiscountRule, base: number): number {
  if (base <= 0) return 0;
  let amount = rule.kind === 'PERCENT' ? percentOf(base, Math.min(100, rule.value)) : rule.value;
  if (rule.maxAmount != null) amount = Math.min(amount, rule.maxAmount);
  return Math.max(0, Math.min(amount, base));
}

function eligibleBase(lines: PricedLine[], categoryIds: (Types.ObjectId | string)[]): number {
  const allowed = new Set(categoryIds.map(String));
  return lines.filter((l) => !allowed.size || allowed.has(l.categoryId)).reduce((s, l) => s + l.lineTotal, 0);
}

export function computeTaxes(lines: PricedLine[], discountTotal: number, tax: SettingsDTO['tax']): TaxDTO[] {
  if (!tax.enabled || !tax.slabs.length) return [];
  const nights = lines.flatMap((l) => l.nightly.map((n) => n.rate + l.extraGuestPerNight));
  const shares = allocateProportionally(discountTotal, nights);
  const slabs = [...tax.slabs].sort((a, b) => (a.maxNightlyRate ?? Infinity) - (b.maxNightlyRate ?? Infinity));
  const grouped = new Map<string, TaxDTO>();
  nights.forEach((amount, i) => {
    const net = Math.max(0, amount - shares[i]);
    const slab = slabs.find((s) => s.maxNightlyRate == null || net <= s.maxNightlyRate);
    if (!slab || slab.ratePercent <= 0) return;
    const key = `${slab.label}|${slab.ratePercent}`;
    const entry = grouped.get(key) ?? { label: slab.label, ratePercent: slab.ratePercent, amount: 0 };
    entry.amount += percentOf(net, slab.ratePercent);
    grouped.set(key, entry);
  });
  return [...grouped.values()];
}

export interface Totals {
  roomNights: number;
  roomCharges: number;
  extraGuestCharges: number;
  discounts: DiscountEntry[];
  discountTotal: number;
  taxes: TaxDTO[];
  taxTotal: number;
  grandTotal: number;
}

/** Caps discounts at the chargeable amount (in the given order) and computes taxes and the total. */
export function computeTotals(lines: PricedLine[], discounts: DiscountEntry[], tax: SettingsDTO['tax']): Totals {
  const roomCharges = lines.reduce((s, l) => s + l.roomCharge, 0);
  const extraGuestCharges = lines.reduce((s, l) => s + l.extraGuestCharge, 0);
  let remaining = roomCharges + extraGuestCharges;
  const capped: DiscountEntry[] = [];
  for (const d of discounts) {
    const amount = Math.min(Math.max(0, d.amount), remaining);
    remaining -= amount;
    if (amount > 0) capped.push({ ...d, amount });
  }
  const discountTotal = capped.reduce((s, d) => s + d.amount, 0);
  const taxes = computeTaxes(lines, discountTotal, tax);
  const taxTotal = taxes.reduce((s, t) => s + t.amount, 0);
  return {
    roomNights: lines.reduce((s, l) => s + l.nightly.length, 0),
    roomCharges,
    extraGuestCharges,
    discounts: capped,
    discountTotal,
    taxes,
    taxTotal,
    grandTotal: roomCharges + extraGuestCharges - discountTotal + taxTotal,
  };
}

/* ───────── Context loading ───────── */

export async function loadCategories(ids: string[], session?: ClientSession): Promise<Map<string, RoomCategoryDoc>> {
  const unique = [...new Set(ids)];
  const docs = await RoomCategory.find({ _id: { $in: unique.map((i) => new Types.ObjectId(i)) } })
    .session(session ?? null)
    .lean();
  const map = new Map(docs.map((d) => [String(d._id), d as RoomCategoryDoc]));
  for (const id of unique) if (!map.has(id)) throw notFound('Room category');
  return map;
}

export async function loadPricingContext(args: {
  categoryIds: string[];
  checkIn: DateOnly;
  checkOut: DateOnly;
  channel: SalesChannel;
  rateAdjustmentPercent?: number;
  bookingDate?: DateOnly;
  settings?: SettingsDTO;
  session?: ClientSession;
}): Promise<PricingContext> {
  const settings = args.settings ?? (await getSettings());
  const nights = eachNight(args.checkIn, args.checkOut);
  const lastNight = nights[nights.length - 1] ?? args.checkIn;
  const rules = await RateRule.find({
    isActive: true,
    $and: [
      { $or: [{ startDate: null }, { startDate: { $lte: lastNight } }] },
      { $or: [{ endDate: null }, { endDate: { $gte: args.checkIn } }] },
    ],
  })
    .session(args.session ?? null)
    .lean();
  const occupancy = new Map<string, Map<DateOnly, number>>();
  if (rules.some((r) => r.type === 'OCCUPANCY') && args.categoryIds.length) {
    const inv = await readInventory(args.categoryIds, args.checkIn, args.checkOut, args.session);
    for (const [categoryId, days] of inv) {
      const byDate = new Map<DateOnly, number>();
      for (const [date, d] of days) {
        const sellable = d.totalRooms - d.blocked;
        byDate.set(date, sellable > 0 ? Math.round(((d.booked + d.held) / sellable) * 100) : 100);
      }
      occupancy.set(categoryId, byDate);
    }
  }
  return {
    channel: args.channel,
    bookingDate: args.bookingDate ?? (await hotelToday()),
    checkIn: args.checkIn,
    stayNights: nights.length,
    rateAdjustmentPercent: args.rateAdjustmentPercent ?? 0,
    weekendNights: settings.booking.weekendNights,
    rules: rules as RateRuleDoc[],
    occupancy,
  };
}

/* ───────── Promotions & coupons ───────── */

export async function bestPromotion(args: {
  channel: SalesChannel;
  bookingDate: DateOnly;
  checkIn: DateOnly;
  nights: number;
  lines: PricedLine[];
}): Promise<{ entry: DiscountEntry; promotionId: string } | null> {
  const promos = await Promotion.find({ isActive: true, channels: args.channel }).lean();
  let best: { entry: DiscountEntry; promotionId: string; priority: number } | null = null;
  for (const p of promos) {
    if (p.bookFrom && args.bookingDate < p.bookFrom) continue;
    if (p.bookTo && args.bookingDate > p.bookTo) continue;
    if (p.stayFrom && args.checkIn < p.stayFrom) continue;
    if (p.stayTo && args.checkIn > p.stayTo) continue;
    if (p.minNights && args.nights < p.minNights) continue;
    const amount = discountAmount(p.discount, eligibleBase(args.lines, p.categoryIds));
    if (amount <= 0) continue;
    if (!best || amount > best.entry.amount || (amount === best.entry.amount && p.priority > best.priority)) {
      best = {
        entry: {
          type: 'PROMOTION',
          label: p.name,
          amount,
          basis: { ...p.discount, categoryIds: p.categoryIds.map(String) },
          refId: String(p._id),
        },
        promotionId: String(p._id),
        priority: p.priority,
      };
    }
  }
  return best ? { entry: best.entry, promotionId: best.promotionId } : null;
}

export type CouponEvaluation =
  | { ok: true; coupon: CouponDoc; entry: DiscountEntry }
  | { ok: false; code: string; message: string };

export function normaliseGuestKey(guest: { email?: string | null; phone?: string | null }): string | undefined {
  if (guest.email) return `e:${guest.email.trim().toLowerCase()}`;
  if (guest.phone) return `p:${guest.phone.replace(/\D/g, '').slice(-10)}`;
  return undefined;
}

export async function evaluateCoupon(
  rawCode: string,
  args: { channel: SalesChannel; bookingDate: DateOnly; checkIn: DateOnly; nights: number; lines: PricedLine[]; guestKey?: string },
): Promise<CouponEvaluation> {
  const code = rawCode.trim().toUpperCase();
  const coupon = await Coupon.findOne({ code }).lean();
  if (!coupon || !coupon.isActive) return { ok: false, code: 'COUPON_INVALID', message: 'This coupon code is not valid' };
  if (coupon.validFrom && args.bookingDate < coupon.validFrom) return { ok: false, code: 'COUPON_NOT_STARTED', message: 'This coupon is not active yet' };
  if (coupon.validTo && args.bookingDate > coupon.validTo) return { ok: false, code: 'COUPON_EXPIRED', message: 'This coupon has expired' };
  if (coupon.channels.length && !coupon.channels.includes(args.channel)) {
    return { ok: false, code: 'COUPON_NOT_APPLICABLE', message: 'This coupon cannot be used for this booking' };
  }
  if ((coupon.stayFrom && args.checkIn < coupon.stayFrom) || (coupon.stayTo && args.checkIn > coupon.stayTo)) {
    return { ok: false, code: 'COUPON_DATES', message: 'This coupon is not valid for the selected dates' };
  }
  if (coupon.minNights && args.nights < coupon.minNights) {
    return { ok: false, code: 'COUPON_MIN_NIGHTS', message: `This coupon needs a stay of at least ${coupon.minNights} nights` };
  }
  const subtotal = args.lines.reduce((s, l) => s + l.lineTotal, 0);
  if (coupon.minAmount && subtotal < coupon.minAmount) {
    return { ok: false, code: 'COUPON_MIN_AMOUNT', message: 'The booking amount is below this coupon’s minimum' };
  }
  const base = eligibleBase(args.lines, coupon.categoryIds);
  if (base <= 0) return { ok: false, code: 'COUPON_ROOMS', message: 'This coupon does not apply to the selected rooms' };
  if (coupon.usageLimit != null && coupon.usedCount >= coupon.usageLimit) {
    return { ok: false, code: 'COUPON_EXHAUSTED', message: 'This coupon has reached its usage limit' };
  }
  if (coupon.perGuestLimit != null && args.guestKey) {
    const usage = await CouponUsage.findOne({ couponId: coupon._id, guestKey: args.guestKey }).lean();
    if (usage && usage.count >= coupon.perGuestLimit) {
      return { ok: false, code: 'COUPON_GUEST_LIMIT', message: 'You have already used this coupon' };
    }
  }
  return {
    ok: true,
    coupon: coupon as CouponDoc,
    entry: {
      type: 'COUPON',
      code: coupon.code,
      label: `Coupon ${coupon.code}`,
      amount: discountAmount(coupon.discount, base),
      basis: { ...coupon.discount, categoryIds: coupon.categoryIds.map(String) },
      refId: String(coupon._id),
    },
  };
}

/** Consumes one use of a coupon inside the booking transaction (limits enforced atomically). */
export async function redeemCoupon(session: ClientSession, couponId: string, guestKey: string | undefined): Promise<void> {
  const res = await Coupon.updateOne(
    {
      _id: new Types.ObjectId(couponId),
      isActive: true,
      $or: [{ usageLimit: null }, { $expr: { $lt: ['$usedCount', '$usageLimit'] } }],
    },
    { $inc: { usedCount: 1 } },
    { session },
  );
  if (res.modifiedCount !== 1) throw unprocessable('COUPON_EXHAUSTED', 'This coupon has reached its usage limit');
  const coupon = await Coupon.findById(couponId, { perGuestLimit: 1 }, { session }).lean();
  if (coupon?.perGuestLimit != null && guestKey) {
    await CouponUsage.updateOne(
      { couponId: new Types.ObjectId(couponId), guestKey },
      { $setOnInsert: { count: 0 } },
      { upsert: true, session },
    );
    const r2 = await CouponUsage.updateOne(
      { couponId: new Types.ObjectId(couponId), guestKey, count: { $lt: coupon.perGuestLimit } },
      { $inc: { count: 1 } },
      { session },
    );
    if (r2.modifiedCount !== 1) throw unprocessable('COUPON_GUEST_LIMIT', 'This coupon has already been used by this guest');
  }
}

export async function restoreCoupon(session: ClientSession, couponId: string, guestKey: string | undefined): Promise<void> {
  await Coupon.updateOne({ _id: new Types.ObjectId(couponId), usedCount: { $gt: 0 } }, { $inc: { usedCount: -1 } }, { session });
  if (guestKey) {
    await CouponUsage.updateOne({ couponId: new Types.ObjectId(couponId), guestKey, count: { $gt: 0 } }, { $inc: { count: -1 } }, { session });
  }
}

/* ───────── Quotes ───────── */

export interface QuoteRequestLine {
  categoryId: string;
  adults: number;
  children: number;
  /** Staff override of the nightly room rate for this line. */
  nightlyRate?: number | null;
}

export interface QuoteInput {
  checkIn: DateOnly;
  checkOut: DateOnly;
  lines: QuoteRequestLine[];
  channel: SalesChannel;
  couponCode?: string | null;
  guestKey?: string;
  manualDiscount?: { kind: 'PERCENT' | 'AMOUNT'; value: number; reason?: string } | null;
  rateAdjustmentPercent?: number;
  skipPromotions?: boolean;
  /** Fail when the coupon is invalid (booking) instead of reporting it (quote). */
  strictCoupon?: boolean;
}

export interface QuoteResult extends QuoteDTO {
  pricedLines: PricedLine[];
  discountEntries: DiscountEntry[];
  couponId?: string;
  promotionId?: string;
  rateOverridden: boolean;
}

export function validateStay(checkIn: DateOnly, checkOut: DateOnly, maxNights: number): number {
  const nights = diffDays(checkIn, checkOut);
  if (nights < 1) throw badRequest('INVALID_DATES', 'Check-out must be after check-in');
  if (nights > maxNights) throw badRequest('STAY_TOO_LONG', `Stays are limited to ${maxNights} nights`);
  return nights;
}

export async function buildQuote(input: QuoteInput): Promise<QuoteResult> {
  const settings = await getSettings();
  const nightsCount = validateStay(input.checkIn, input.checkOut, settings.booking.maxNights);
  if (!input.lines.length) throw badRequest('NO_ROOMS', 'Select at least one room');
  const nights = eachNight(input.checkIn, input.checkOut);
  const categories = await loadCategories(input.lines.map((l) => l.categoryId));
  const ctx = await loadPricingContext({
    categoryIds: [...categories.keys()],
    checkIn: input.checkIn,
    checkOut: input.checkOut,
    channel: input.channel,
    rateAdjustmentPercent: input.rateAdjustmentPercent,
    settings,
  });

  const pricedLines = input.lines.map((line) => {
    const category = categories.get(line.categoryId)!;
    const err = occupancyError(category, line.adults, line.children);
    if (err) throw badRequest('OCCUPANCY_EXCEEDED', err);
    return priceLine(category, nights, line.adults, line.children, ctx, { nightlyOverride: line.nightlyRate });
  });
  const rateOverridden = input.lines.some((l) => l.nightlyRate != null);

  const discounts: DiscountEntry[] = [];
  let couponId: string | undefined;
  let promotionId: string | undefined;
  let couponResult: QuoteDTO['coupon'];

  const promo = input.skipPromotions
    ? null
    : await bestPromotion({ channel: input.channel, bookingDate: ctx.bookingDate, checkIn: input.checkIn, nights: nightsCount, lines: pricedLines });

  if (input.couponCode) {
    const evaluation = await evaluateCoupon(input.couponCode, {
      channel: input.channel,
      bookingDate: ctx.bookingDate,
      checkIn: input.checkIn,
      nights: nightsCount,
      lines: pricedLines,
      guestKey: input.guestKey,
    });
    if (!evaluation.ok) {
      if (input.strictCoupon) throw unprocessable(evaluation.code, evaluation.message);
      couponResult = { code: input.couponCode.toUpperCase(), applied: false, message: evaluation.message };
      if (promo) {
        discounts.push(promo.entry);
        promotionId = promo.promotionId;
      }
    } else if (promo && !settings.booking.allowCouponWithPromotion && promo.entry.amount > evaluation.entry.amount) {
      discounts.push(promo.entry);
      promotionId = promo.promotionId;
      couponResult = { code: evaluation.coupon.code, applied: false, message: `A better offer (${promo.entry.label}) is already applied` };
    } else {
      if (promo && settings.booking.allowCouponWithPromotion) {
        discounts.push(promo.entry);
        promotionId = promo.promotionId;
      }
      discounts.push(evaluation.entry);
      couponId = String(evaluation.coupon._id);
      couponResult = { code: evaluation.coupon.code, applied: true };
    }
  } else if (promo) {
    discounts.push(promo.entry);
    promotionId = promo.promotionId;
  }

  if (input.manualDiscount && input.manualDiscount.value > 0) {
    const base = pricedLines.reduce((s, l) => s + l.lineTotal, 0) - discounts.reduce((s, d) => s + d.amount, 0);
    discounts.push({
      type: 'MANUAL' as DiscountType,
      label: input.manualDiscount.reason?.trim() || 'Discount',
      amount: discountAmount({ kind: input.manualDiscount.kind, value: input.manualDiscount.value }, base),
      basis: { kind: input.manualDiscount.kind, value: input.manualDiscount.value },
    });
  }

  const totals = computeTotals(pricedLines, discounts, settings.tax);
  return {
    checkIn: input.checkIn,
    checkOut: input.checkOut,
    nights: nightsCount,
    channel: input.channel,
    lines: pricedLines,
    roomNights: totals.roomNights,
    roomCharges: totals.roomCharges,
    extraGuestCharges: totals.extraGuestCharges,
    discounts: totals.discounts.map(({ type, code, label, amount }) => ({ type, code, label, amount })),
    discountTotal: totals.discountTotal,
    taxes: totals.taxes,
    taxTotal: totals.taxTotal,
    grandTotal: totals.grandTotal,
    coupon: couponResult,
    pricedLines,
    discountEntries: totals.discounts,
    couponId: totals.discounts.some((d) => d.type === 'COUPON') ? couponId : undefined,
    promotionId: totals.discounts.some((d) => d.type === 'PROMOTION') ? promotionId : undefined,
    rateOverridden,
  };
}

/** Public projection of a quote (drops internal bookkeeping fields). */
export function toQuoteDTO(q: QuoteResult): QuoteDTO {
  const { pricedLines: _p, discountEntries: _d, couponId: _c, promotionId: _pr, rateOverridden: _r, ...dto } = q;
  return dto;
}
