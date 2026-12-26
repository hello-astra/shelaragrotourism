import { Types } from 'mongoose';
import { z } from 'zod';
import { addDays, ADJUSTMENT_KINDS, DISCOUNT_KINDS, RATE_RULE_TYPES, SALES_CHANNELS } from '@hms/shared';
import type { Actor } from '@/core/context';
import { badRequest, conflict, isDuplicateKeyError, notFound } from '@/core/errors';
import { dateOnly, defineModule, idParams, money, objectId, route } from '@/core/http';
import { slugify } from '@/core/strings';
import { writeAudit } from '@/modules/audit/audit.service';
import { hotelToday } from '@/modules/settings/settings.service';
import { publish } from '@/realtime/events';
import { Coupon, Promotion, RateRule } from './pricing.models';

const nullableDate = dateOnly.nullable().optional();

const ruleBody = z
  .object({
    name: z.string().trim().min(2).max(120),
    type: z.enum(RATE_RULE_TYPES),
    categoryIds: z.array(objectId).default([]),
    channels: z.array(z.enum(SALES_CHANNELS)).default([]),
    startDate: nullableDate,
    endDate: nullableDate,
    daysOfWeek: z.array(z.number().int().min(0).max(6)).default([]),
    adjustment: z.object({ kind: z.enum(ADJUSTMENT_KINDS), value: z.number().int().min(-10_000_000).max(10_000_000) }),
    conditions: z
      .object({
        minOccupancyPct: z.number().min(0).max(100).nullable().optional(),
        maxOccupancyPct: z.number().min(0).max(100).nullable().optional(),
        minLeadDays: z.number().int().min(0).max(730).nullable().optional(),
        maxLeadDays: z.number().int().min(0).max(730).nullable().optional(),
        minNights: z.number().int().min(1).max(90).nullable().optional(),
      })
      .default({}),
    priority: z.number().int().min(-100).max(100).default(0),
    isActive: z.boolean().default(true),
  })
  .superRefine((r, ctx) => {
    if (r.startDate && r.endDate && r.startDate > r.endDate) ctx.addIssue({ code: 'custom', message: 'startDate must not be after endDate', path: ['endDate'] });
    if (r.adjustment.kind === 'SET' && r.adjustment.value < 0) ctx.addIssue({ code: 'custom', message: 'A fixed rate cannot be negative', path: ['adjustment', 'value'] });
    if (r.adjustment.kind === 'PERCENT' && (r.adjustment.value < -90 || r.adjustment.value > 300)) {
      ctx.addIssue({ code: 'custom', message: 'Percent adjustments must be between −90 and 300', path: ['adjustment', 'value'] });
    }
    if (r.type === 'DATE_OVERRIDE' && (!r.startDate || !r.endDate)) ctx.addIssue({ code: 'custom', message: 'Date overrides need a start and end date', path: ['startDate'] });
    if (r.type === 'LENGTH_OF_STAY' && !r.conditions.minNights) ctx.addIssue({ code: 'custom', message: 'Length-of-stay rules need minNights', path: ['conditions', 'minNights'] });
  });

const discountBody = z
  .object({ kind: z.enum(DISCOUNT_KINDS), value: z.number().min(0), maxAmount: money.nullable().optional() })
  .refine((d) => d.kind !== 'PERCENT' || d.value <= 100, 'Percent discounts cannot exceed 100');

const promotionBody = z.object({
  name: z.string().trim().min(2).max(120),
  slug: z.string().trim().max(80).optional(),
  description: z.string().trim().max(2000).optional(),
  image: z.string().trim().max(500).optional(),
  discount: discountBody,
  bookFrom: nullableDate,
  bookTo: nullableDate,
  stayFrom: nullableDate,
  stayTo: nullableDate,
  minNights: z.number().int().min(1).max(90).nullable().optional(),
  categoryIds: z.array(objectId).default([]),
  channels: z.array(z.enum(SALES_CHANNELS)).min(1).default(['WEBSITE']),
  showOnWebsite: z.boolean().default(true),
  isActive: z.boolean().default(true),
  priority: z.number().int().min(-100).max(100).default(0),
});

const couponBody = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{3,30}$/, '3–30 letters, digits, - or _'),
  description: z.string().trim().max(500).optional(),
  discount: discountBody,
  validFrom: nullableDate,
  validTo: nullableDate,
  stayFrom: nullableDate,
  stayTo: nullableDate,
  minNights: z.number().int().min(1).max(90).nullable().optional(),
  minAmount: money.nullable().optional(),
  categoryIds: z.array(objectId).default([]),
  channels: z.array(z.enum(SALES_CHANNELS)).min(1).default(['WEBSITE']),
  usageLimit: z.number().int().min(1).nullable().optional(),
  perGuestLimit: z.number().int().min(1).nullable().optional(),
  isActive: z.boolean().default(true),
});

async function announceRateChange(categoryIds: (string | Types.ObjectId)[], startDate?: string | null, endDate?: string | null) {
  const today = await hotelToday();
  let ids = categoryIds.map(String);
  if (!ids.length) {
    const { RoomCategory } = await import('@/modules/rooms/rooms.models');
    ids = (await RoomCategory.find({}, { _id: 1 }).lean()).map((c) => String(c._id));
  }
  const from = startDate && startDate > today ? startDate : today;
  const to = endDate ? addDays(endDate, 1) : addDays(today, 365);
  if (from < to) publish({ type: 'inventory.changed', categoryIds: ids, from, to, reason: 'rates' });
}

function audited(actor: Actor, action: string, entityType: string, entityId: string, entityRef: string, summary: string, before?: unknown, after?: unknown) {
  return writeAudit({ actor, action, entityType, entityId, entityRef, summary, before, after });
}

export const pricingRoutes = defineModule({
  prefix: 'admin/pricing',
  tag: 'Pricing',
  routes: [
    /* ── Rate rules ── */
    route({ method: 'get', path: '/rules', summary: 'List rate rules', permission: 'pricing:read', handler: () => RateRule.find().sort({ type: 1, priority: -1, createdAt: -1 }).lean() }),
    route({
      method: 'post',
      path: '/rules',
      summary: 'Create a rate rule (seasonal, date override, occupancy, lead time, length of stay)',
      permission: 'pricing:manage',
      body: ruleBody,
      status: 201,
      handler: async ({ body, user }) => {
        const rule = await RateRule.create({ ...body, createdBy: { userId: user.userId, name: user.name } });
        await audited(user, 'pricing.rule_created', 'RateRule', String(rule._id), rule.name, `Created ${rule.type.toLowerCase()} rule "${rule.name}"`, undefined, body);
        await announceRateChange(rule.categoryIds, rule.startDate, rule.endDate);
        return rule.toObject();
      },
    }),
    route({
      method: 'put',
      path: '/rules/:id',
      summary: 'Replace a rate rule (full rule body)',
      permission: 'pricing:manage',
      params: idParams,
      body: ruleBody,
      handler: async ({ params, body, user }) => {
        const before = await RateRule.findById(params.id).lean();
        if (!before) throw notFound('Rate rule');
        const rule = await RateRule.findByIdAndUpdate(params.id, { $set: body }, { returnDocument: 'after' }).lean();
        await audited(user, 'pricing.rule_updated', 'RateRule', params.id, rule!.name, `Updated rule "${rule!.name}"`, before, rule);
        await announceRateChange([...before.categoryIds, ...rule!.categoryIds], before.startDate ?? rule!.startDate, rule!.endDate ?? before.endDate);
        return rule;
      },
    }),
    route({
      method: 'delete',
      path: '/rules/:id',
      summary: 'Delete a rate rule',
      permission: 'pricing:manage',
      params: idParams,
      handler: async ({ params, user }) => {
        const rule = await RateRule.findByIdAndDelete(params.id).lean();
        if (!rule) throw notFound('Rate rule');
        await audited(user, 'pricing.rule_deleted', 'RateRule', params.id, rule.name, `Deleted rule "${rule.name}"`);
        await announceRateChange(rule.categoryIds, rule.startDate, rule.endDate);
      },
    }),

    /* ── Base prices (pricing staff need not manage room content) ── */
    route({
      method: 'put',
      path: '/categories/:id/prices',
      summary: 'Set a category’s weekday, weekend and extra-guest prices',
      permission: 'pricing:manage',
      params: idParams,
      body: z.object({ basePrice: money, weekendPrice: money.nullable(), extraAdultPrice: money, extraChildPrice: money }),
      handler: async ({ params, body, user }) => {
        const { RoomCategory } = await import('@/modules/rooms/rooms.models');
        const before = await RoomCategory.findById(params.id, { name: 1, basePrice: 1, weekendPrice: 1, extraAdultPrice: 1, extraChildPrice: 1 }).lean();
        if (!before) throw notFound('Room category');
        const updated = await RoomCategory.findByIdAndUpdate(params.id, { $set: body }, { returnDocument: 'after' }).lean();
        await audited(user, 'pricing.base_prices_updated', 'RoomCategory', params.id, before.name, `Updated prices of ${before.name}`, before, body);
        await announceRateChange([params.id]);
        return updated;
      },
    }),

    /* ── Promotions ── */
    route({ method: 'get', path: '/promotions', summary: 'List promotions', permission: 'promotions:manage', handler: () => Promotion.find().sort({ isActive: -1, priority: -1, createdAt: -1 }).lean() }),
    route({
      method: 'post',
      path: '/promotions',
      summary: 'Create a promotion (auto-applied offer)',
      permission: 'promotions:manage',
      body: promotionBody,
      status: 201,
      handler: async ({ body, user }) => {
        try {
          const promo = await Promotion.create({ ...body, slug: slugify(body.slug || body.name) });
          await audited(user, 'pricing.promotion_created', 'Promotion', String(promo._id), promo.name, `Created promotion "${promo.name}"`);
          return promo.toObject();
        } catch (err) {
          if (isDuplicateKeyError(err, 'slug')) throw conflict('DUPLICATE_SLUG', 'Another promotion uses this slug');
          throw err;
        }
      },
    }),
    route({
      method: 'patch',
      path: '/promotions/:id',
      summary: 'Update a promotion',
      permission: 'promotions:manage',
      params: idParams,
      body: promotionBody.partial(),
      handler: async ({ params, body, user }) => {
        const before = await Promotion.findById(params.id).lean();
        if (!before) throw notFound('Promotion');
        const promo = await Promotion.findByIdAndUpdate(params.id, { $set: { ...body, ...(body.slug !== undefined ? { slug: slugify(body.slug || before.name) } : {}) } }, { returnDocument: 'after' }).lean();
        await audited(user, 'pricing.promotion_updated', 'Promotion', params.id, before.name, `Updated promotion "${before.name}"`, before, promo);
        return promo;
      },
    }),
    route({
      method: 'delete',
      path: '/promotions/:id',
      summary: 'Delete a promotion',
      permission: 'promotions:manage',
      params: idParams,
      handler: async ({ params, user }) => {
        const promo = await Promotion.findByIdAndDelete(params.id).lean();
        if (!promo) throw notFound('Promotion');
        await audited(user, 'pricing.promotion_deleted', 'Promotion', params.id, promo.name, `Deleted promotion "${promo.name}"`);
      },
    }),

    /* ── Coupons ── */
    route({ method: 'get', path: '/coupons', summary: 'List coupons', permission: 'promotions:manage', handler: () => Coupon.find().sort({ isActive: -1, createdAt: -1 }).lean() }),
    route({
      method: 'post',
      path: '/coupons',
      summary: 'Create a coupon',
      permission: 'promotions:manage',
      body: couponBody,
      status: 201,
      handler: async ({ body, user }) => {
        if (body.validFrom && body.validTo && body.validFrom > body.validTo) throw badRequest('INVALID_DATES', 'validFrom must not be after validTo');
        try {
          const coupon = await Coupon.create({ ...body, createdBy: { userId: user.userId, name: user.name } });
          await audited(user, 'pricing.coupon_created', 'Coupon', String(coupon._id), coupon.code, `Created coupon ${coupon.code}`);
          return coupon.toObject();
        } catch (err) {
          if (isDuplicateKeyError(err, 'code')) throw conflict('DUPLICATE_COUPON', 'A coupon with this code already exists');
          throw err;
        }
      },
    }),
    route({
      method: 'patch',
      path: '/coupons/:id',
      summary: 'Update a coupon',
      permission: 'promotions:manage',
      params: idParams,
      body: couponBody.partial(),
      handler: async ({ params, body, user }) => {
        const before = await Coupon.findById(params.id).lean();
        if (!before) throw notFound('Coupon');
        const coupon = await Coupon.findByIdAndUpdate(params.id, { $set: body }, { returnDocument: 'after' }).lean().catch((err) => {
          if (isDuplicateKeyError(err, 'code')) throw conflict('DUPLICATE_COUPON', 'A coupon with this code already exists');
          throw err;
        });
        await audited(user, 'pricing.coupon_updated', 'Coupon', params.id, before.code, `Updated coupon ${before.code}`, before, coupon);
        return coupon;
      },
    }),
    route({
      method: 'delete',
      path: '/coupons/:id',
      summary: 'Delete an unused coupon (deactivate used ones instead)',
      permission: 'promotions:manage',
      params: idParams,
      handler: async ({ params, user }) => {
        const coupon = await Coupon.findById(params.id).lean();
        if (!coupon) throw notFound('Coupon');
        if (coupon.usedCount > 0) throw conflict('COUPON_USED', 'This coupon has been used; deactivate it instead');
        await Coupon.deleteOne({ _id: coupon._id });
        await audited(user, 'pricing.coupon_deleted', 'Coupon', params.id, coupon.code, `Deleted coupon ${coupon.code}`);
      },
    }),
  ],
});
