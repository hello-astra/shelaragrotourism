import { Schema, model, type Types } from 'mongoose';
import {
  ADJUSTMENT_KINDS,
  DISCOUNT_KINDS,
  RATE_RULE_TYPES,
  SALES_CHANNELS,
  type AdjustmentKind,
  type DiscountKind,
  type RateRuleType,
  type SalesChannel,
} from '@hms/shared';

/* ───────── Rate rules ───────── */

export interface RateRuleDoc {
  _id: Types.ObjectId;
  name: string;
  type: RateRuleType;
  categoryIds: Types.ObjectId[];
  channels: SalesChannel[];
  startDate?: string | null;
  endDate?: string | null;
  daysOfWeek: number[];
  adjustment: { kind: AdjustmentKind; value: number };
  conditions: {
    minOccupancyPct?: number | null;
    maxOccupancyPct?: number | null;
    minLeadDays?: number | null;
    maxLeadDays?: number | null;
    minNights?: number | null;
  };
  priority: number;
  isActive: boolean;
  createdBy?: { userId?: string; name: string };
  createdAt: Date;
  updatedAt: Date;
}

const rateRuleSchema = new Schema<RateRuleDoc>(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    type: { type: String, enum: RATE_RULE_TYPES, required: true },
    categoryIds: { type: [Schema.Types.ObjectId], default: [] },
    channels: { type: [String], enum: SALES_CHANNELS, default: [] },
    startDate: { type: String, default: null },
    endDate: { type: String, default: null },
    daysOfWeek: { type: [Number], default: [] },
    adjustment: {
      kind: { type: String, enum: ADJUSTMENT_KINDS, required: true },
      value: { type: Number, required: true },
    },
    conditions: {
      minOccupancyPct: { type: Number, default: null },
      maxOccupancyPct: { type: Number, default: null },
      minLeadDays: { type: Number, default: null },
      maxLeadDays: { type: Number, default: null },
      minNights: { type: Number, default: null },
    },
    priority: { type: Number, default: 0 },
    isActive: { type: Boolean, default: true },
    createdBy: { userId: String, name: String },
  },
  { timestamps: true, versionKey: false },
);
rateRuleSchema.index({ isActive: 1, type: 1, startDate: 1, endDate: 1 });

export const RateRule = model<RateRuleDoc>('RateRule', rateRuleSchema, 'rateRules');

/* ───────── Promotions (auto-applied offers) ───────── */

const discountSchema = new Schema(
  {
    kind: { type: String, enum: DISCOUNT_KINDS, required: true },
    value: { type: Number, required: true, min: 0 },
    maxAmount: { type: Number, default: null },
  },
  { _id: false },
);

export interface DiscountRule {
  kind: DiscountKind;
  value: number;
  maxAmount?: number | null;
}

export interface PromotionDoc {
  _id: Types.ObjectId;
  name: string;
  slug: string;
  description?: string;
  image?: string;
  discount: DiscountRule;
  bookFrom?: string | null;
  bookTo?: string | null;
  stayFrom?: string | null;
  stayTo?: string | null;
  minNights?: number | null;
  categoryIds: Types.ObjectId[];
  channels: SalesChannel[];
  showOnWebsite: boolean;
  isActive: boolean;
  priority: number;
  createdAt: Date;
  updatedAt: Date;
}

const promotionSchema = new Schema<PromotionDoc>(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    slug: { type: String, required: true, lowercase: true, trim: true },
    description: { type: String, maxlength: 2000 },
    image: String,
    discount: { type: discountSchema, required: true },
    bookFrom: { type: String, default: null },
    bookTo: { type: String, default: null },
    stayFrom: { type: String, default: null },
    stayTo: { type: String, default: null },
    minNights: { type: Number, default: null },
    categoryIds: { type: [Schema.Types.ObjectId], default: [] },
    channels: { type: [String], enum: SALES_CHANNELS, default: ['WEBSITE'] },
    showOnWebsite: { type: Boolean, default: true },
    isActive: { type: Boolean, default: true },
    priority: { type: Number, default: 0 },
  },
  { timestamps: true, versionKey: false },
);
promotionSchema.index({ slug: 1 }, { unique: true });
promotionSchema.index({ isActive: 1 });

export const Promotion = model<PromotionDoc>('Promotion', promotionSchema, 'promotions');

/* ───────── Coupons ───────── */

export interface CouponDoc {
  _id: Types.ObjectId;
  code: string;
  description?: string;
  discount: DiscountRule;
  validFrom?: string | null;
  validTo?: string | null;
  stayFrom?: string | null;
  stayTo?: string | null;
  minNights?: number | null;
  minAmount?: number | null;
  categoryIds: Types.ObjectId[];
  channels: SalesChannel[];
  usageLimit?: number | null;
  perGuestLimit?: number | null;
  usedCount: number;
  isActive: boolean;
  createdBy?: { userId?: string; name: string };
  createdAt: Date;
  updatedAt: Date;
}

const couponSchema = new Schema<CouponDoc>(
  {
    code: { type: String, required: true, uppercase: true, trim: true, match: /^[A-Z0-9_-]{3,30}$/ },
    description: { type: String, maxlength: 500 },
    discount: { type: discountSchema, required: true },
    validFrom: { type: String, default: null },
    validTo: { type: String, default: null },
    stayFrom: { type: String, default: null },
    stayTo: { type: String, default: null },
    minNights: { type: Number, default: null },
    minAmount: { type: Number, default: null },
    categoryIds: { type: [Schema.Types.ObjectId], default: [] },
    channels: { type: [String], enum: SALES_CHANNELS, default: ['WEBSITE'] },
    usageLimit: { type: Number, default: null },
    perGuestLimit: { type: Number, default: null },
    usedCount: { type: Number, default: 0, min: 0 },
    isActive: { type: Boolean, default: true },
    createdBy: { userId: String, name: String },
  },
  { timestamps: true, versionKey: false },
);
couponSchema.index({ code: 1 }, { unique: true });

export const Coupon = model<CouponDoc>('Coupon', couponSchema, 'coupons');

export interface CouponUsageDoc {
  _id: Types.ObjectId;
  couponId: Types.ObjectId;
  guestKey: string;
  count: number;
}

const couponUsageSchema = new Schema<CouponUsageDoc>(
  {
    couponId: { type: Schema.Types.ObjectId, required: true },
    guestKey: { type: String, required: true },
    count: { type: Number, default: 0, min: 0 },
  },
  { versionKey: false },
);
couponUsageSchema.index({ couponId: 1, guestKey: 1 }, { unique: true });

export const CouponUsage = model<CouponUsageDoc>('CouponUsage', couponUsageSchema, 'couponUsages');
