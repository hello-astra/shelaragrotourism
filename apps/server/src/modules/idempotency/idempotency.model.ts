import { Schema, model, type Types } from 'mongoose';

export interface IdempotencyDoc {
  _id: Types.ObjectId;
  scope: string;
  key: string;
  requestHash: string;
  status: 'PROCESSING' | 'COMPLETED';
  responseStatus?: number;
  responseBody?: unknown;
  lockedUntil: Date;
  expiresAt: Date;
  createdAt: Date;
}

const schema = new Schema<IdempotencyDoc>(
  {
    scope: { type: String, required: true },
    key: { type: String, required: true },
    requestHash: { type: String, required: true },
    status: { type: String, enum: ['PROCESSING', 'COMPLETED'], required: true },
    responseStatus: Number,
    responseBody: Schema.Types.Mixed,
    lockedUntil: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false, minimize: false },
);

schema.index({ scope: 1, key: 1 }, { unique: true });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const IdempotencyKey = model<IdempotencyDoc>('IdempotencyKey', schema, 'idempotencyKeys');
