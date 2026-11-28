import { Schema, model, type Types } from 'mongoose';
import { BLOCK_REASONS, HOUSEKEEPING_STATUSES, ROOM_STATUSES, type BlockReason, type HousekeepingStatus, type RoomStatus } from '@hms/shared';

/* ───────── Room category (room type) ───────── */

export interface RoomCategoryDoc {
  _id: Types.ObjectId;
  name: string;
  slug: string;
  shortDescription: string;
  description: string;
  images: { url: string; alt?: string; mediaId?: Types.ObjectId }[];
  amenities: string[];
  bedType?: string;
  sizeSqft?: number;
  view?: string;
  baseOccupancy: number;
  maxAdults: number;
  maxChildren: number;
  maxOccupancy: number;
  basePrice: number;
  weekendPrice?: number | null;
  extraAdultPrice: number;
  extraChildPrice: number;
  isActive: boolean;
  featured: boolean;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

const categorySchema = new Schema<RoomCategoryDoc>(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    slug: { type: String, required: true, trim: true, lowercase: true },
    shortDescription: { type: String, default: '', maxlength: 300 },
    description: { type: String, default: '', maxlength: 5000 },
    images: [{ _id: false, url: { type: String, required: true }, alt: String, mediaId: Schema.Types.ObjectId }],
    amenities: { type: [String], default: [] },
    bedType: String,
    sizeSqft: Number,
    view: String,
    baseOccupancy: { type: Number, required: true, min: 1 },
    maxAdults: { type: Number, required: true, min: 1 },
    maxChildren: { type: Number, default: 0, min: 0 },
    maxOccupancy: { type: Number, required: true, min: 1 },
    basePrice: { type: Number, required: true, min: 0 },
    weekendPrice: { type: Number, default: null, min: 0 },
    extraAdultPrice: { type: Number, default: 0, min: 0 },
    extraChildPrice: { type: Number, default: 0, min: 0 },
    isActive: { type: Boolean, default: true },
    featured: { type: Boolean, default: false },
    sortOrder: { type: Number, default: 0 },
  },
  { timestamps: true, versionKey: false },
);
categorySchema.index({ slug: 1 }, { unique: true });
categorySchema.index({ isActive: 1, sortOrder: 1 });

export const RoomCategory = model<RoomCategoryDoc>('RoomCategory', categorySchema, 'roomCategories');

/* ───────── Physical room ───────── */

export interface RoomDoc {
  _id: Types.ObjectId;
  number: string;
  categoryId: Types.ObjectId;
  floor?: string;
  status: RoomStatus;
  housekeeping: HousekeepingStatus;
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
}

const roomSchema = new Schema<RoomDoc>(
  {
    number: { type: String, required: true, trim: true, maxlength: 20 },
    categoryId: { type: Schema.Types.ObjectId, ref: 'RoomCategory', required: true },
    floor: { type: String, trim: true, maxlength: 20 },
    status: { type: String, enum: ROOM_STATUSES, default: 'ACTIVE' },
    housekeeping: { type: String, enum: HOUSEKEEPING_STATUSES, default: 'CLEAN' },
    notes: { type: String, maxlength: 500 },
  },
  { timestamps: true, versionKey: false },
);
roomSchema.index({ number: 1 }, { unique: true });
roomSchema.index({ categoryId: 1, status: 1, number: 1 });

export const Room = model<RoomDoc>('Room', roomSchema, 'rooms');

/* ───────── Room block (maintenance / owner use) ───────── */

export interface RoomBlockDoc {
  _id: Types.ObjectId;
  roomId: Types.ObjectId;
  roomNumber: string;
  categoryId: Types.ObjectId;
  startDate: string;
  endDate: string;
  reason: BlockReason;
  note?: string;
  status: 'ACTIVE' | 'RELEASED';
  createdBy?: { userId?: string; name: string };
  releasedAt?: Date;
  releasedBy?: { userId?: string; name: string };
  createdAt: Date;
  updatedAt: Date;
}

const blockSchema = new Schema<RoomBlockDoc>(
  {
    roomId: { type: Schema.Types.ObjectId, ref: 'Room', required: true },
    roomNumber: { type: String, required: true },
    categoryId: { type: Schema.Types.ObjectId, ref: 'RoomCategory', required: true },
    startDate: { type: String, required: true },
    endDate: { type: String, required: true },
    reason: { type: String, enum: BLOCK_REASONS, required: true },
    note: { type: String, maxlength: 500 },
    status: { type: String, enum: ['ACTIVE', 'RELEASED'], default: 'ACTIVE' },
    createdBy: { userId: String, name: String },
    releasedAt: Date,
    releasedBy: { userId: String, name: String },
  },
  { timestamps: true, versionKey: false },
);
blockSchema.index({ roomId: 1, status: 1, startDate: 1 });
blockSchema.index({ status: 1, endDate: 1 });

export const RoomBlock = model<RoomBlockDoc>('RoomBlock', blockSchema, 'roomBlocks');
