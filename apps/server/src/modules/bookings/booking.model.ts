import { Schema, model, type Types } from 'mongoose';
import {
  BOOKING_PAYMENT_STATUSES,
  BOOKING_SOURCES,
  BOOKING_STATUSES,
  CANCELLATION_REQUEST_STATUSES,
  CHANNEL_CODES,
  CREATED_VIA,
  DISCOUNT_TYPES,
  GUARANTEE_KINDS,
  GUARANTEE_RELEASE_REASONS,
  GUARANTEE_SECURED_BY,
  PAYMENT_METHODS,
  type BookingPaymentStatus,
  type BookingSource,
  type BookingStatus,
  type CancellationRequestStatus,
  type ChannelCode,
  type CreatedVia,
  type DiscountKind,
  type DiscountType,
  type GuaranteeKind,
  type GuaranteeReleaseReason,
  type GuaranteeSecuredBy,
  type PaymentMethod,
} from '@hms/shared';

export interface ActorSnapshot {
  userId?: string;
  name: string;
}

export interface BookingRoomLine {
  _id: Types.ObjectId;
  categoryId: Types.ObjectId;
  categoryName: string;
  roomId?: Types.ObjectId | null;
  roomNumber?: string | null;
  adults: number;
  children: number;
  nightly: { date: string; rate: number }[];
  extraGuestPerNight: number;
  roomCharge: number;
  extraGuestCharge: number;
  lineTotal: number;
}

export interface BookingDiscount {
  type: DiscountType;
  code?: string;
  label: string;
  amount: number;
  /** How the amount was derived, so it can be recomputed when the stay changes. */
  basis?: { kind: DiscountKind; value: number; maxAmount?: number | null; categoryIds?: string[] };
  refId?: string;
}

export interface BookingFinance {
  chargeable: number;
  paid: number;
  refunded: number;
  netPaid: number;
  bankAdvance: number;
  bankFinal: number;
  bankTotal: number;
  cashTotal: number;
  pendingVerification: number;
  balanceDue: number;
  refundDue: number;
  paymentStatus: BookingPaymentStatus;
}

/** No-show protection of a website booking. See guarantee.ts for the rules. */
export interface BookingGuarantee {
  kind: GuaranteeKind;
  advanceAmount: number;
  phoneVerifiedAt?: Date;
  deadline?: Date;
  reconfirmFrom?: Date;
  reconfirmRequestedAt?: Date;
  securedAt?: Date;
  securedBy?: GuaranteeSecuredBy;
  holdForArrival?: boolean;
  holdForArrivalBy?: ActorSnapshot;
  released?: GuaranteeReleaseReason;
}

export interface BookingDoc {
  _id: Types.ObjectId;
  ref: string;
  source: BookingSource;
  channel: ChannelCode;
  createdVia: CreatedVia;
  channelRef?: { connectionId?: Types.ObjectId; otaReservationId?: string; otaConfirmationCode?: string };
  userId?: Types.ObjectId;
  guest: { name: string; email?: string; phone: string; address?: string; city?: string; country?: string };
  guestKey?: string;
  /** Last 10 digits of the guest's phone, for matching a guest across bookings (no-show history, limits). */
  phoneKey?: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  adults: number;
  children: number;
  rooms: BookingRoomLine[];
  roomNights: number;
  pricing: {
    roomCharges: number;
    extraGuestCharges: number;
    discounts: BookingDiscount[];
    discountTotal: number;
    taxes: { label: string; ratePercent: number; amount: number }[];
    taxTotal: number;
    grandTotal: number;
    rateOverridden: boolean;
    couponId?: Types.ObjectId;
    promotionId?: Types.ObjectId;
  };
  otaCommission?: { amount: number; percent?: number | null; note?: string };
  noShowFee?: number;
  status: BookingStatus;
  preferredPaymentMethod?: PaymentMethod;
  finance: BookingFinance;
  guarantee?: BookingGuarantee;
  cancellation?: {
    requestedAt?: Date;
    requestReason?: string;
    requestStatus?: CancellationRequestStatus;
    requestedBy?: ActorSnapshot;
    feePercent?: number;
    fee?: number;
    reason?: string;
    cancelledAt?: Date;
    cancelledBy?: ActorSnapshot;
    decidedAt?: Date;
    decidedBy?: ActorSnapshot;
    decisionNote?: string;
  };
  specialRequests?: string;
  remarks: { _id: Types.ObjectId; text: string; by?: ActorSnapshot; at: Date }[];
  needsRoomAssignment: boolean;
  /** Rows imported from the Excel register. `historical` stays (already completed) never consumed inventory. */
  legacy?: { srNo?: number; sheet?: string; remarks?: string; rowHash?: string; historical?: boolean };
  holdId?: Types.ObjectId;
  idempotencyKey?: string;
  confirmedAt?: Date;
  checkedInAt?: Date;
  checkedOutAt?: Date;
  cancelledAt?: Date;
  noShowAt?: Date;
  createdBy?: ActorSnapshot;
  updatedBy?: ActorSnapshot;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

const actorSnapshot = { _id: false, userId: String, name: String };

const roomLineSchema = new Schema<BookingRoomLine>({
  categoryId: { type: Schema.Types.ObjectId, ref: 'RoomCategory', required: true },
  categoryName: { type: String, required: true },
  roomId: { type: Schema.Types.ObjectId, ref: 'Room', default: null },
  roomNumber: { type: String, default: null },
  adults: { type: Number, required: true, min: 1 },
  children: { type: Number, default: 0, min: 0 },
  nightly: [{ _id: false, date: { type: String, required: true }, rate: { type: Number, required: true, min: 0 } }],
  extraGuestPerNight: { type: Number, default: 0 },
  roomCharge: { type: Number, required: true },
  extraGuestCharge: { type: Number, default: 0 },
  lineTotal: { type: Number, required: true },
});

const discountSchema = new Schema<BookingDiscount>(
  {
    type: { type: String, enum: DISCOUNT_TYPES, required: true },
    code: String,
    label: { type: String, required: true },
    amount: { type: Number, required: true, min: 0 },
    basis: { _id: false, kind: String, value: Number, maxAmount: Number, categoryIds: [String] },
    refId: String,
  },
  { _id: false },
);

const bookingSchema = new Schema<BookingDoc>(
  {
    ref: { type: String, required: true },
    source: { type: String, enum: BOOKING_SOURCES, required: true },
    channel: { type: String, enum: CHANNEL_CODES, required: true, default: 'DIRECT' },
    createdVia: { type: String, enum: CREATED_VIA, required: true },
    channelRef: {
      _id: false,
      connectionId: { type: Schema.Types.ObjectId, ref: 'ChannelConnection' },
      otaReservationId: String,
      otaConfirmationCode: String,
    },
    userId: { type: Schema.Types.ObjectId, ref: 'User' },
    guest: {
      _id: false,
      name: { type: String, required: true, trim: true },
      email: { type: String, trim: true, lowercase: true },
      phone: { type: String, required: true, trim: true },
      address: String,
      city: String,
      country: String,
    },
    guestKey: String,
    phoneKey: String,
    checkIn: { type: String, required: true },
    checkOut: { type: String, required: true },
    nights: { type: Number, required: true, min: 1 },
    adults: { type: Number, required: true, min: 1 },
    children: { type: Number, default: 0 },
    rooms: { type: [roomLineSchema], validate: [(v: unknown[]) => v.length > 0, 'A booking needs at least one room'] },
    roomNights: { type: Number, required: true },
    pricing: {
      _id: false,
      roomCharges: { type: Number, required: true },
      extraGuestCharges: { type: Number, default: 0 },
      discounts: { type: [discountSchema], default: [] },
      discountTotal: { type: Number, default: 0 },
      taxes: [{ _id: false, label: String, ratePercent: Number, amount: Number }],
      taxTotal: { type: Number, default: 0 },
      grandTotal: { type: Number, required: true },
      rateOverridden: { type: Boolean, default: false },
      couponId: Schema.Types.ObjectId,
      promotionId: Schema.Types.ObjectId,
    },
    otaCommission: { _id: false, amount: { type: Number, default: 0 }, percent: Number, note: String },
    noShowFee: Number,
    status: { type: String, enum: BOOKING_STATUSES, required: true },
    preferredPaymentMethod: { type: String, enum: PAYMENT_METHODS },
    finance: {
      _id: false,
      chargeable: { type: Number, default: 0 },
      paid: { type: Number, default: 0 },
      refunded: { type: Number, default: 0 },
      netPaid: { type: Number, default: 0 },
      bankAdvance: { type: Number, default: 0 },
      bankFinal: { type: Number, default: 0 },
      bankTotal: { type: Number, default: 0 },
      cashTotal: { type: Number, default: 0 },
      pendingVerification: { type: Number, default: 0 },
      balanceDue: { type: Number, default: 0 },
      refundDue: { type: Number, default: 0 },
      paymentStatus: { type: String, enum: BOOKING_PAYMENT_STATUSES, default: 'UNPAID' },
    },
    guarantee: {
      type: new Schema<BookingGuarantee>(
        {
          kind: { type: String, enum: GUARANTEE_KINDS, required: true },
          advanceAmount: { type: Number, default: 0, min: 0 },
          phoneVerifiedAt: Date,
          deadline: Date,
          reconfirmFrom: Date,
          reconfirmRequestedAt: Date,
          securedAt: Date,
          securedBy: { type: String, enum: GUARANTEE_SECURED_BY },
          holdForArrival: Boolean,
          holdForArrivalBy: actorSnapshot,
          released: { type: String, enum: GUARANTEE_RELEASE_REASONS },
        },
        { _id: false },
      ),
      default: undefined,
    },
    cancellation: {
      _id: false,
      requestedAt: Date,
      requestReason: String,
      requestStatus: { type: String, enum: CANCELLATION_REQUEST_STATUSES },
      requestedBy: actorSnapshot,
      feePercent: Number,
      fee: Number,
      reason: String,
      cancelledAt: Date,
      cancelledBy: actorSnapshot,
      decidedAt: Date,
      decidedBy: actorSnapshot,
      decisionNote: String,
    },
    specialRequests: { type: String, maxlength: 1000 },
    remarks: [{ text: { type: String, required: true, maxlength: 2000 }, by: actorSnapshot, at: { type: Date, default: () => new Date() } }],
    needsRoomAssignment: { type: Boolean, default: false },
    legacy: { _id: false, srNo: Number, sheet: String, remarks: String, rowHash: String, historical: Boolean },
    holdId: Schema.Types.ObjectId,
    idempotencyKey: String,
    confirmedAt: Date,
    checkedInAt: Date,
    checkedOutAt: Date,
    cancelledAt: Date,
    noShowAt: Date,
    createdBy: actorSnapshot,
    updatedBy: actorSnapshot,
  },
  // minimize (default) drops empty optional sub-objects (legacy, channelRef, cancellation) instead of storing {}.
  { timestamps: true, versionKey: 'version', optimisticConcurrency: true },
);

bookingSchema.index({ ref: 1 }, { unique: true });
bookingSchema.index({ status: 1, checkIn: 1 });
bookingSchema.index({ checkIn: 1 });
bookingSchema.index({ checkOut: 1 });
bookingSchema.index({ createdAt: -1 });
bookingSchema.index({ userId: 1, createdAt: -1 });
bookingSchema.index({ 'guest.phone': 1 });
bookingSchema.index({ 'guest.email': 1 });
bookingSchema.index({ phoneKey: 1, status: 1 });
// Maintenance sweeps of unsecured website bookings (deadlines, reconfirmation requests, arrival-day release).
bookingSchema.index({ 'guarantee.kind': 1, status: 1, checkIn: 1 }, { partialFilterExpression: { 'guarantee.kind': { $exists: true } } });
bookingSchema.index({ source: 1, channel: 1, checkIn: 1 });
bookingSchema.index({ 'finance.paymentStatus': 1, checkIn: 1 });
bookingSchema.index({ idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } });
// One booking per OTA reservation id per channel — whether it was entered by staff
// (during the channel-manager transition) or delivered by an integration.
bookingSchema.index(
  { channel: 1, 'channelRef.otaReservationId': 1 },
  { unique: true, partialFilterExpression: { 'channelRef.otaReservationId': { $type: 'string' } } },
);
bookingSchema.index({ 'legacy.rowHash': 1 }, { unique: true, partialFilterExpression: { 'legacy.rowHash': { $type: 'string' } } });

export const Booking = model<BookingDoc>('Booking', bookingSchema, 'bookings');
