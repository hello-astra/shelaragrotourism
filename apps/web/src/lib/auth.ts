import type { AuthResponse, UserDTO } from '@hms/shared';
import { api, refreshSession } from './api';
import { hasSessionHint, useAuth } from './auth-store';

export async function bootstrapAuth(): Promise<void> {
  try {
    if (hasSessionHint()) await refreshSession();
  } finally {
    useAuth.getState().markReady();
  }
}

export async function login(email: string, password: string): Promise<UserDTO> {
  const res = await api<AuthResponse>('/auth/login', { method: 'POST', body: { email, password, audience: 'web' }, auth: false });
  useAuth.getState().setSession(res.accessToken, res.user);
  return res.user;
}

export async function register(input: { name: string; email: string; phone?: string; password: string }): Promise<UserDTO> {
  const res = await api<AuthResponse>('/auth/register', { method: 'POST', body: input, auth: false });
  useAuth.getState().setSession(res.accessToken, res.user);
  return res.user;
}

export async function logout(): Promise<void> {
  try {
    await api('/auth/logout', { method: 'POST', body: { audience: 'web' }, headers: { 'X-Requested-With': 'XMLHttpRequest' } });
  } finally {
    useAuth.getState().clear();
  }
}

export function requestPasswordReset(email: string) {
  return api('/auth/forgot-password', { method: 'POST', body: { email, audience: 'web' }, auth: false });
}

export function resetPassword(token: string, password: string) {
  return api('/auth/reset-password', { method: 'POST', body: { token, password }, auth: false });
}
