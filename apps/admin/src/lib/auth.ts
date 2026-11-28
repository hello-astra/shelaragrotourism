import type { AuthResponse, Permission } from '@hms/shared';
import { hasAnyPermission, hasPermission } from '@hms/shared';
import { api } from './api';
import { queryClient } from './query';
import { useAuth } from './store';

export async function login(email: string, password: string): Promise<void> {
  const data = await api<AuthResponse>('/auth/login', { method: 'POST', body: { email, password, audience: 'admin' } });
  useAuth.getState().setSession(data.accessToken, data.user);
}

export async function logout(): Promise<void> {
  await api('/auth/logout', { method: 'POST', body: { audience: 'admin' }, headers: { 'X-Requested-With': 'XMLHttpRequest' } }).catch(() => undefined);
  useAuth.getState().clear();
  queryClient.clear();
}

/** Permission checks for UI affordances (the API enforces the same rules). */
export function useCan() {
  const permissions = useAuth((s) => s.user?.permissions ?? []);
  return (permission: Permission | Permission[]) => hasPermission(permissions, permission);
}

export function useCanAny() {
  const permissions = useAuth((s) => s.user?.permissions ?? []);
  return (list: Permission[]) => hasAnyPermission(permissions, list);
}
