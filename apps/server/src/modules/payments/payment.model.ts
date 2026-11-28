import { Schema, model, type Types } from 'mongoose';
import {
  COLLECTION_BUCKETS,
  PAYMENT_METHODS,
  PAYMENT_STAGES,
  PAYMENT_STATUSES,
  PAYMENT_TYPES,
  type CollectionBucket,
  type PaymentMethod,
  type PaymentStage,
  type PaymentStatus,
  type PaymentType,
} from '@hms/shared';

export interface PaymentDoc {
  _id: Types.ObjectId;
  bookingId: Types.ObjectId;
  bookingRef: string;
  guestName?: string;
  type: PaymentType;
  method: PaymentMethod;
  collection: CollectionBucket;
  stage: PaymentStage;
  amount: number;
  reference?: string;
  /** `${method}:${normalised reference}` while the payment is active; unset when voided/rejected. */
  referenceKey?: string;
  paidAt: Date;
  paidOn: string;
  status: PaymentStatus;
  note?: string;
  recordedBy?: { userId?: string; name: string };
  submittedByGuest: boolean;
  verifiedBy?: { userId?: string; name: string };
  verifiedAt?: Date;
  voidedBy?: { userId?: string; name: string };
  voidedAt?: Date;
  voidReason?: string;
  idempotencyKey?: string;
  createdAt: Date;
  updatedAt: Date;
}

const actor = { _id: false, userId: String, name: String };

const paymentSchema = new Schema<PaymentDoc>(
  {
    bookingId: { type: Schema.Types.ObjectId, ref: 'Booking', required: true },
    bookingRef: { type: String, required: true },
    guestName: String,
    type: { type: String, enum: PAYMENT_TYPES, required: true },
    method: { type: String, enum: PAYMENT_METHODS, required: true },
    collection: { type: String, enum: COLLECTION_BUCKETS, required: true },
    stage: { type: String, enum: PAYMENT_STAGES, required: true },
    amount: { type: Number, required: true, min: 1 },
    reference: { type: String, trim: true, maxlength: 64 },
    referenceKey: String,
    paidAt: { type: Date, required: true },
    paidOn: { type: String, required: true },
    status: { type: String, enum: PAYMENT_STATUSES, required: true },
    note: { type: String, maxlength: 500 },
    recordedBy: actor,
    submittedByGuest: { type: Boolean, default: false },
    verifiedBy: actor,
    verifiedAt: Date,
    voidedBy: actor,
    voidedAt: Date,
    voidReason: String,
    idempotencyKey: String,
  },
  // `collection` is a field name here, so Mongoose's reserved-key warning is suppressed.
  { timestamps: true, versionKey: false, suppressReservedKeysWarning: true },
);

paymentSchema.index({ bookingId: 1, createdAt: 1 });
paymentSchema.index({ paidOn: 1, status: 1 });
paymentSchema.index({ status: 1, createdAt: -1 });
paymentSchema.index({ idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } });
// The same UPI UTR / bank reference cannot be recorded twice while active.
paymentSchema.index({ referenceKey: 1 }, { unique: true, partialFilterExpression: { referenceKey: { $type: 'string' } } });

export const Payment = model<PaymentDoc>('Payment', paymentSchema, 'payments');
