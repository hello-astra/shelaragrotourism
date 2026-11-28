import { Schema, model, type Types } from 'mongoose';
import {
  NOTIFICATION_CHANNELS,
  NOTIFICATION_EVENTS,
  NOTIFICATION_STATUSES,
  type NotificationChannel,
  type NotificationEvent,
  type NotificationStatus,
} from '@hms/shared';

/** Transactional outbox for guest/staff messages and the staff in-app inbox. */
export interface NotificationDoc {
  _id: Types.ObjectId;
  event: NotificationEvent;
  channel: NotificationChannel;
  audience: 'GUEST' | 'STAFF';
  to?: string;
  subject?: string;
  body: string;
  data?: Record<string, unknown>;
  bookingId?: Types.ObjectId;
  status: NotificationStatus;
  attempts: number;
  lastError?: string;
  sendAfter: Date;
  sentAt?: Date;
  readAt?: Date;
  dedupeKey: string;
  createdAt: Date;
  updatedAt: Date;
}

const schema = new Schema<NotificationDoc>(
  {
    event: { type: String, enum: NOTIFICATION_EVENTS, required: true },
    channel: { type: String, enum: NOTIFICATION_CHANNELS, required: true },
    audience: { type: String, enum: ['GUEST', 'STAFF'], required: true },
    to: String,
    subject: String,
    body: { type: String, required: true },
    data: Schema.Types.Mixed,
    bookingId: { type: Schema.Types.ObjectId, ref: 'Booking' },
    status: { type: String, enum: NOTIFICATION_STATUSES, default: 'PENDING' },
    attempts: { type: Number, default: 0 },
    lastError: String,
    sendAfter: { type: Date, default: () => new Date() },
    sentAt: Date,
    readAt: Date,
    dedupeKey: { type: String, required: true },
  },
  { timestamps: true, versionKey: false },
);

schema.index({ dedupeKey: 1 }, { unique: true });
schema.index({ status: 1, sendAfter: 1 });
schema.index({ audience: 1, channel: 1, createdAt: -1 });
schema.index({ bookingId: 1, createdAt: -1 });

export const Notification = model<NotificationDoc>('Notification', schema, 'notifications');
