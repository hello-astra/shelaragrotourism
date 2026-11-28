import { Schema, model, type Types } from 'mongoose';

export interface AuditDoc {
  _id: Types.ObjectId;
  at: Date;
  actor: { type: 'USER' | 'GUEST' | 'SYSTEM' | 'CHANNEL'; userId?: string; name: string; ip?: string };
  action: string;
  entityType: string;
  entityId: string;
  entityRef?: string;
  summary: string;
  changes?: { path: string; before: unknown; after: unknown }[];
  meta?: Record<string, unknown>;
  requestId?: string;
}

const schema = new Schema<AuditDoc>(
  {
    at: { type: Date, default: () => new Date() },
    actor: {
      type: { type: String, enum: ['USER', 'GUEST', 'SYSTEM', 'CHANNEL'], required: true },
      userId: String,
      name: { type: String, required: true },
      ip: String,
    },
    action: { type: String, required: true },
    entityType: { type: String, required: true },
    entityId: { type: String, required: true },
    entityRef: String,
    summary: { type: String, required: true },
    changes: [{ _id: false, path: String, before: Schema.Types.Mixed, after: Schema.Types.Mixed }],
    meta: Schema.Types.Mixed,
    requestId: String,
  },
  { versionKey: false },
);

schema.index({ entityType: 1, entityId: 1, at: -1 });
schema.index({ at: -1 });
schema.index({ 'actor.userId': 1, at: -1 });
schema.index({ action: 1, at: -1 });

export const AuditLog = model<AuditDoc>('AuditLog', schema, 'auditLogs');
