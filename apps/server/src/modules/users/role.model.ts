import { Schema, model, type Types } from 'mongoose';

export interface RoleDoc {
  _id: Types.ObjectId;
  key: string;
  name: string;
  description?: string;
  permissions: string[];
  isSystem: boolean;
  isStaff: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const roleSchema = new Schema<RoleDoc>(
  {
    key: { type: String, required: true, uppercase: true, trim: true, match: /^[A-Z][A-Z0-9_]{1,40}$/ },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    description: { type: String, trim: true, maxlength: 300 },
    permissions: { type: [String], default: [] },
    isSystem: { type: Boolean, default: false },
    isStaff: { type: Boolean, default: true },
  },
  { timestamps: true, versionKey: false },
);

roleSchema.index({ key: 1 }, { unique: true });

export const Role = model<RoleDoc>('Role', roleSchema);
