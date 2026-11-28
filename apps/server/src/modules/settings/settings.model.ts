import { Schema, model } from 'mongoose';
import type { SettingsDTO } from '@hms/shared';

export interface SettingsDoc extends Omit<SettingsDTO, 'updatedAt'> {
  _id: string;
  updatedBy?: { userId?: string; name: string };
  updatedAt?: Date;
}

/** Singleton document `{ _id: 'global' }`; sections are validated by zod at the API boundary. */
const schema = new Schema<SettingsDoc>(
  {
    _id: { type: String, default: 'global' },
    hotel: { type: Schema.Types.Mixed, default: {} },
    booking: { type: Schema.Types.Mixed, default: {} },
    cancellation: { type: Schema.Types.Mixed, default: {} },
    payments: { type: Schema.Types.Mixed, default: {} },
    finance: { type: Schema.Types.Mixed, default: {} },
    tax: { type: Schema.Types.Mixed, default: {} },
    notifications: { type: Schema.Types.Mixed, default: {} },
    guarantee: { type: Schema.Types.Mixed, default: {} },
    channels: { type: Schema.Types.Mixed, default: {} },
    updatedBy: { type: Schema.Types.Mixed },
  },
  { timestamps: { createdAt: false, updatedAt: true }, versionKey: false, minimize: false },
);

export const Settings = model<SettingsDoc>('Settings', schema, 'settings');
