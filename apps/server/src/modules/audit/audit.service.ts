import type { ClientSession } from 'mongoose';
import { currentRequestId, type Actor } from '@/core/context';
import { AuditLog } from './audit.model';

export interface AuditInput {
  actor: Actor;
  action: string;
  entityType: string;
  entityId: string;
  entityRef?: string;
  summary: string;
  before?: unknown;
  after?: unknown;
  changes?: { path: string; before: unknown; after: unknown }[];
  meta?: Record<string, unknown>;
  session?: ClientSession;
}

const IGNORED_KEYS = new Set(['updatedAt', 'createdAt', 'version', '__v', 'passwordHash']);

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date) && !isObjectIdLike(v);
}

function isObjectIdLike(v: unknown): boolean {
  return !!v && typeof v === 'object' && (v as { _bsontype?: string })._bsontype === 'ObjectId';
}

function normalise(v: unknown): unknown {
  if (v === undefined) return null;
  if (v instanceof Date) return v.toISOString();
  if (isObjectIdLike(v)) return String(v);
  if (Array.isArray(v)) return v.map(normalise);
  if (isPlainObject(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, normalise(x)]));
  return v;
}

/** Field-level diff of two plain values (objects are walked, arrays compared as a whole). */
export function diffValues(before: unknown, after: unknown, path = '', depth = 0): { path: string; before: unknown; after: unknown }[] {
  const b = normalise(before);
  const a = normalise(after);
  if (isPlainObject(b) && isPlainObject(a) && depth < 4) {
    const keys = new Set([...Object.keys(b), ...Object.keys(a)]);
    const out: { path: string; before: unknown; after: unknown }[] = [];
    for (const k of keys) {
      if (IGNORED_KEYS.has(k)) continue;
      out.push(...diffValues(b[k], a[k], path ? `${path}.${k}` : k, depth + 1));
    }
    return out;
  }
  return JSON.stringify(b) === JSON.stringify(a) ? [] : [{ path: path || '(value)', before: b, after: a }];
}

export async function writeAudit(input: AuditInput): Promise<void> {
  const changes = input.changes ?? (input.before !== undefined || input.after !== undefined ? diffValues(input.before, input.after) : undefined);
  await AuditLog.create(
    [
      {
        actor: { type: input.actor.type, userId: input.actor.userId, name: input.actor.name, ip: input.actor.ip },
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId,
        entityRef: input.entityRef,
        summary: input.summary,
        changes: changes?.slice(0, 200),
        meta: input.meta,
        requestId: currentRequestId(),
      },
    ],
    { session: input.session },
  );
}
