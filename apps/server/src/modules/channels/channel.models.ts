import { Schema, model, type Types } from 'mongoose';
import {
  CHANNEL_CODES,
  CHANNEL_CONNECTION_STATUSES,
  CHANNEL_EVENT_STATUSES,
  CHANNEL_EVENT_TYPES,
  RESERVATION_PUSH_STATUSES,
  SYNC_OPERATIONS,
  SYNC_STATUSES,
  type ChannelCode,
  type ChannelConnectionStatus,
  type ChannelEventStatus,
  type ChannelEventType,
  type ReservationPushStatus,
  type SyncOperation,
  type SyncStatus,
} from '@hms/shared';
import type { EncryptedBlob } from '@/core/crypto';

/* ───────── Connection (one per channel manager account / property) ───────── */

export interface ChannelMapping {
  categoryId: Types.ObjectId;
  otaRoomTypeCode: string;
  otaRatePlanCode?: string;
  active: boolean;
}

export interface ChannelConnectionDoc {
  _id: Types.ObjectId;
  channel: ChannelCode;
  name: string;
  status: ChannelConnectionStatus;
  propertyCode?: string;
  credentials?: EncryptedBlob | null;
  credentialKeys: string[];
  settings: {
    pushAvailability: boolean;
    pushRates: boolean;
    pushRestrictions: boolean;
    /** Send website / front-desk bookings to the channel manager (booking details only, never payment data). */
    pushReservations: boolean;
    rateAdjustmentPercent: number;
    endpointUrl?: string;
    /** Attribute bookings to this OTA when the sender does not say (e.g. a channel manager relaying MMT). */
    defaultSourceChannel?: ChannelCode;
  };
  mappings: ChannelMapping[];
  lastSync: { availabilityAt?: Date; ratesAt?: Date; reservationsAt?: Date; reservationPushedAt?: Date; lastStatus?: SyncStatus; lastError?: string };
  health: { consecutiveFailures: number; lastError?: string; lastErrorAt?: Date };
  createdBy?: { userId?: string; name: string };
  createdAt: Date;
  updatedAt: Date;
}

const connectionSchema = new Schema<ChannelConnectionDoc>(
  {
    channel: { type: String, enum: CHANNEL_CODES, required: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    status: { type: String, enum: CHANNEL_CONNECTION_STATUSES, default: 'DRAFT' },
    propertyCode: { type: String, trim: true, maxlength: 60 },
    credentials: { type: Schema.Types.Mixed, default: null, select: false },
    credentialKeys: { type: [String], default: [] },
    settings: {
      pushAvailability: { type: Boolean, default: true },
      pushRates: { type: Boolean, default: true },
      pushRestrictions: { type: Boolean, default: true },
      pushReservations: { type: Boolean, default: true },
      rateAdjustmentPercent: { type: Number, default: 0 },
      endpointUrl: String,
      defaultSourceChannel: { type: String, enum: CHANNEL_CODES },
    },
    mappings: [
      {
        _id: false,
        categoryId: { type: Schema.Types.ObjectId, ref: 'RoomCategory', required: true },
        otaRoomTypeCode: { type: String, required: true, trim: true, maxlength: 60 },
        otaRatePlanCode: { type: String, trim: true, maxlength: 60 },
        active: { type: Boolean, default: true },
      },
    ],
    lastSync: { availabilityAt: Date, ratesAt: Date, reservationsAt: Date, reservationPushedAt: Date, lastStatus: String, lastError: String },
    health: { consecutiveFailures: { type: Number, default: 0 }, lastError: String, lastErrorAt: Date },
    createdBy: { _id: false, userId: String, name: String },
  },
  { timestamps: true, versionKey: false },
);
connectionSchema.index({ channel: 1, status: 1 });

export const ChannelConnection = model<ChannelConnectionDoc>('ChannelConnection', connectionSchema, 'channelConnections');

/* ───────── Inbound event inbox (idempotent on connection + eventId) ───────── */

export interface ChannelEventDoc {
  _id: Types.ObjectId;
  connectionId: Types.ObjectId;
  channel: ChannelCode;
  eventId: string;
  type: ChannelEventType;
  otaReservationId: string;
  version?: string;
  payload: unknown;
  status: ChannelEventStatus;
  bookingId?: Types.ObjectId;
  bookingRef?: string;
  error?: string;
  errorCode?: string;
  attempts: number;
  receivedAt: Date;
  processedAt?: Date;
}

const eventSchema = new Schema<ChannelEventDoc>(
  {
    connectionId: { type: Schema.Types.ObjectId, required: true },
    channel: { type: String, enum: CHANNEL_CODES, required: true },
    eventId: { type: String, required: true, maxlength: 200 },
    type: { type: String, enum: CHANNEL_EVENT_TYPES, required: true },
    otaReservationId: { type: String, required: true },
    version: String,
    payload: Schema.Types.Mixed,
    status: { type: String, enum: CHANNEL_EVENT_STATUSES, default: 'RECEIVED' },
    bookingId: Schema.Types.ObjectId,
    bookingRef: String,
    error: String,
    errorCode: String,
    attempts: { type: Number, default: 0 },
    receivedAt: { type: Date, default: () => new Date() },
    processedAt: Date,
  },
  { versionKey: false },
);
eventSchema.index({ connectionId: 1, eventId: 1 }, { unique: true });
eventSchema.index({ status: 1, receivedAt: -1 });
eventSchema.index({ channel: 1, otaReservationId: 1, receivedAt: -1 });

export const ChannelEvent = model<ChannelEventDoc>('ChannelEvent', eventSchema, 'channelEvents');

/* ───────── Sync log ───────── */

export interface ChannelSyncLogDoc {
  _id: Types.ObjectId;
  connectionId: Types.ObjectId;
  channel: ChannelCode;
  direction: 'OUTBOUND' | 'INBOUND';
  operation: SyncOperation;
  status: SyncStatus;
  items: number;
  summary?: string;
  error?: string;
  attempt: number;
  durationMs?: number;
  startedAt: Date;
}

const syncLogSchema = new Schema<ChannelSyncLogDoc>(
  {
    connectionId: { type: Schema.Types.ObjectId, required: true },
    channel: { type: String, enum: CHANNEL_CODES, required: true },
    direction: { type: String, enum: ['OUTBOUND', 'INBOUND'], required: true },
    operation: { type: String, enum: SYNC_OPERATIONS, required: true },
    status: { type: String, enum: SYNC_STATUSES, required: true },
    items: { type: Number, default: 0 },
    summary: String,
    error: String,
    attempt: { type: Number, default: 1 },
    durationMs: Number,
    startedAt: { type: Date, default: () => new Date() },
  },
  { versionKey: false },
);
syncLogSchema.index({ connectionId: 1, startedAt: -1 });
syncLogSchema.index({ status: 1, startedAt: -1 });
syncLogSchema.index({ startedAt: 1 }, { expireAfterSeconds: 180 * 86_400 });

export const ChannelSyncLog = model<ChannelSyncLogDoc>('ChannelSyncLog', syncLogSchema, 'channelSyncLogs');

/* ───────── Pending ARI changes (debounced, merged per connection) ───────── */

export interface ChannelAriQueueDoc {
  _id: Types.ObjectId;
  connectionId: Types.ObjectId;
  categoryIds: string[];
  from: string;
  to: string;
  updatedAt: Date;
}

const ariQueueSchema = new Schema<ChannelAriQueueDoc>(
  {
    connectionId: { type: Schema.Types.ObjectId, required: true },
    categoryIds: { type: [String], default: [] },
    from: { type: String, required: true },
    to: { type: String, required: true },
  },
  { timestamps: { createdAt: false, updatedAt: true }, versionKey: false },
);
ariQueueSchema.index({ connectionId: 1 }, { unique: true });

export const ChannelAriQueue = model<ChannelAriQueueDoc>('ChannelAriQueue', ariQueueSchema, 'channelAriQueue');

/* ───────── Outbound reservations (latest state per connection + booking) ───────── */

export interface ChannelReservationPushDoc {
  _id: Types.ObjectId;
  connectionId: Types.ObjectId;
  bookingId: Types.ObjectId;
  bookingRef: string;
  guestName: string;
  checkIn: string;
  checkOut: string;
  status: ReservationPushStatus;
  type: ChannelEventType;
  /** Incremented on every send; the channel manager can drop out-of-order updates. */
  version: number;
  /** Hash of the last snapshot sent, so unchanged bookings are not re-sent. */
  hash?: string;
  attempts: number;
  error?: string;
  sentAt?: Date;
  /** Short exclusive lease so two workers never send the same booking concurrently. */
  lockedUntil?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const reservationPushSchema = new Schema<ChannelReservationPushDoc>(
  {
    connectionId: { type: Schema.Types.ObjectId, required: true },
    bookingId: { type: Schema.Types.ObjectId, required: true },
    bookingRef: { type: String, required: true },
    guestName: { type: String, default: '' },
    checkIn: String,
    checkOut: String,
    status: { type: String, enum: RESERVATION_PUSH_STATUSES, default: 'PENDING' },
    type: { type: String, enum: CHANNEL_EVENT_TYPES, default: 'RESERVATION_NEW' },
    version: { type: Number, default: 0 },
    hash: String,
    attempts: { type: Number, default: 0 },
    error: String,
    sentAt: Date,
    lockedUntil: Date,
  },
  { timestamps: true, versionKey: false },
);
reservationPushSchema.index({ connectionId: 1, bookingId: 1 }, { unique: true });
reservationPushSchema.index({ connectionId: 1, status: 1, updatedAt: -1 });
reservationPushSchema.index({ bookingId: 1 });

export const ChannelReservationPush = model<ChannelReservationPushDoc>('ChannelReservationPush', reservationPushSchema, 'channelReservationPushes');
