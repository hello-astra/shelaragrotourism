import { Schema, model, type Types } from 'mongoose';
import { HOLD_STATUSES, type HoldStatus } from '@hms/shared';

/* ───────── Category-level sellability ledger (one doc per category per night) ───────── */

export interface InventoryDayDoc {
  _id: Types.ObjectId;
  categoryId: Types.ObjectId;
  date: string;
  totalRooms: number;
  booked: number;
  held: number;
  blocked: number;
  stopSell: boolean;
  closedToArrival: boolean;
  closedToDeparture: boolean;
  minStay?: number | null;
  maxStay?: number | null;
  updatedAt: Date;
}

const inventoryDaySchema = new Schema<InventoryDayDoc>(
  {
    categoryId: { type: Schema.Types.ObjectId, ref: 'RoomCategory', required: true },
    date: { type: String, required: true },
    totalRooms: { type: Number, required: true, min: 0 },
    booked: { type: Number, default: 0, min: 0 },
    held: { type: Number, default: 0, min: 0 },
    blocked: { type: Number, default: 0, min: 0 },
    stopSell: { type: Boolean, default: false },
    closedToArrival: { type: Boolean, default: false },
    closedToDeparture: { type: Boolean, default: false },
    minStay: { type: Number, default: null },
    maxStay: { type: Number, default: null },
  },
  { timestamps: { createdAt: false, updatedAt: true }, versionKey: false },
);
inventoryDaySchema.index({ categoryId: 1, date: 1 }, { unique: true });
inventoryDaySchema.index({ date: 1 });

export const InventoryDay = model<InventoryDayDoc>('InventoryDay', inventoryDaySchema, 'inventoryDays');

/* ───────── Room-level allocation ledger (one doc per room per allocated night) ───────── */

export interface RoomNightDoc {
  _id: Types.ObjectId;
  roomId: Types.ObjectId;
  date: string;
  categoryId: Types.ObjectId;
  kind: 'BOOKING' | 'BLOCK';
  bookingId?: Types.ObjectId;
  bookingRoomId?: Types.ObjectId;
  blockId?: Types.ObjectId;
}

const roomNightSchema = new Schema<RoomNightDoc>(
  {
    roomId: { type: Schema.Types.ObjectId, ref: 'Room', required: true },
    date: { type: String, required: true },
    categoryId: { type: Schema.Types.ObjectId, ref: 'RoomCategory', required: true },
    kind: { type: String, enum: ['BOOKING', 'BLOCK'], required: true },
    bookingId: { type: Schema.Types.ObjectId, ref: 'Booking' },
    bookingRoomId: Schema.Types.ObjectId,
    blockId: { type: Schema.Types.ObjectId, ref: 'RoomBlock' },
  },
  { versionKey: false },
);
// THE double-booking guard: a physical room can be allocated at most once per night.
roomNightSchema.index({ roomId: 1, date: 1 }, { unique: true });
roomNightSchema.index({ bookingId: 1 });
roomNightSchema.index({ blockId: 1 });
roomNightSchema.index({ date: 1, categoryId: 1 });

export const RoomNight = model<RoomNightDoc>('RoomNight', roomNightSchema, 'roomNights');

/* ───────── Temporary inventory hold ───────── */

export interface InventoryHoldDoc {
  _id: Types.ObjectId;
  lines: { categoryId: Types.ObjectId; quantity: number }[];
  checkIn: string;
  checkOut: string;
  status: HoldStatus;
  expiresAt: Date;
  tokenHash: string;
  userId?: Types.ObjectId;
  bookingId?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const holdSchema = new Schema<InventoryHoldDoc>(
  {
    lines: [{ _id: false, categoryId: { type: Schema.Types.ObjectId, required: true }, quantity: { type: Number, required: true, min: 1 } }],
    checkIn: { type: String, required: true },
    checkOut: { type: String, required: true },
    status: { type: String, enum: HOLD_STATUSES, default: 'ACTIVE' },
    expiresAt: { type: Date, required: true },
    tokenHash: { type: String, required: true },
    userId: Schema.Types.ObjectId,
    bookingId: Schema.Types.ObjectId,
  },
  { timestamps: true, versionKey: false },
);
holdSchema.index({ status: 1, expiresAt: 1 });

export const InventoryHold = model<InventoryHoldDoc>('InventoryHold', holdSchema, 'inventoryHolds');
