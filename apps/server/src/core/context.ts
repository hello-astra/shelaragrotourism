import { AsyncLocalStorage } from 'node:async_hooks';
import type { Permission } from '@hms/shared';

/** Who performed an action. Passed explicitly into services that write audit logs. */
export interface Actor {
  type: 'USER' | 'GUEST' | 'SYSTEM' | 'CHANNEL';
  userId?: string;
  name: string;
  email?: string;
  roles?: string[];
  permissions?: string[];
  isStaff?: boolean;
  ip?: string;
  connectionId?: string;
}

export interface AuthenticatedActor extends Actor {
  type: 'USER';
  userId: string;
  email: string;
  roles: string[];
  permissions: string[];
  isStaff: boolean;
  audience: 'web' | 'admin';
}

export const SYSTEM_ACTOR: Actor = { type: 'SYSTEM', name: 'System' };

export function channelActor(connectionId: string, name: string): Actor {
  return { type: 'CHANNEL', name, connectionId };
}

export function can(actor: Actor | null | undefined, permission: Permission): boolean {
  if (!actor?.permissions) return false;
  return actor.permissions.includes('*') || actor.permissions.includes(permission);
}

interface RequestContext {
  requestId: string;
  ip?: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

export function runWithContext<T>(ctx: RequestContext, fn: () => T): T {
  return storage.run(ctx, fn);
}

export function currentRequestId(): string | undefined {
  return storage.getStore()?.requestId;
}
