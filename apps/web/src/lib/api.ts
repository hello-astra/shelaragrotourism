import type { AuthResponse } from '@hms/shared';
import { useAuth } from './auth-store';

const BASE = '/api/v1';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function isApiError(err: unknown, code?: string): err is ApiError {
  return err instanceof ApiError && (!code || err.code === code);
}

/** True when the request never got a definitive answer (worth retrying with the same idempotency key). */
export function isTransientError(err: unknown): boolean {
  if (!(err instanceof ApiError)) return true;
  return err.status === 0 || err.status >= 500 || err.code === 'IDEMPOTENCY_IN_PROGRESS';
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string | undefined | null>;
  /** Attach the guest access token when signed in (default true). */
  auth?: boolean;
  signal?: AbortSignal;
}

async function parse(res: Response): Promise<unknown> {
  if (res.status === 204) return undefined;
  const text = await res.text();
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function send(path: string, opts: RequestOptions, token: string | null): Promise<Response> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  for (const [k, v] of Object.entries(opts.headers ?? {})) if (v) headers[k] = v;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (token && opts.auth !== false) headers.Authorization = `Bearer ${token}`;
  try {
    return await fetch(`${BASE}${path}`, {
      method: opts.method ?? 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      credentials: 'include',
      signal: opts.signal,
    });
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw new ApiError(0, 'NETWORK_ERROR', 'We could not reach the server. Check your connection and try again.');
  }
}

function toError(status: number, body: unknown): ApiError {
  const e = (body as { error?: { code?: string; message?: string; details?: unknown } } | undefined)?.error;
  return new ApiError(status, e?.code ?? 'UNKNOWN_ERROR', e?.message ?? 'Something went wrong. Please try again.', e?.details);
}

/* ── Silent refresh (single flight) ── */

let refreshing: Promise<boolean> | null = null;

async function doRefresh(attempt = 1): Promise<boolean> {
  const res = await fetch(`${BASE}/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    body: JSON.stringify({ audience: 'web' }),
    credentials: 'include',
  }).catch(() => null);
  if (!res) return false;
  const body = await parse(res);
  if (res.ok) {
    const session = body as AuthResponse;
    useAuth.getState().setSession(session.accessToken, session.user);
    return true;
  }
  const code = (body as { error?: { code?: string } } | undefined)?.error?.code;
  if (code === 'REFRESH_RACE' && attempt === 1) {
    // Another tab rotated the token a moment ago; its new cookie is already set.
    await new Promise((r) => setTimeout(r, 300));
    return doRefresh(2);
  }
  useAuth.getState().clear();
  return false;
}

export function refreshSession(): Promise<boolean> {
  refreshing ??= doRefresh().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

export async function api<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const token = useAuth.getState().accessToken;
  let res = await send(path, opts, token);
  let body = await parse(res);
  if (res.status === 401 && token && opts.auth !== false) {
    const code = (body as { error?: { code?: string } } | undefined)?.error?.code;
    if (code === 'TOKEN_EXPIRED' || code === 'INVALID_TOKEN' || code === 'TOKEN_REVOKED') {
      const ok = await refreshSession();
      res = await send(path, opts, ok ? useAuth.getState().accessToken : null);
      body = await parse(res);
    }
  }
  if (!res.ok) throw toError(res.status, body);
  return body as T;
}

/** Friendly message for an error from any call. */
export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return 'Something went wrong. Please try again.';
}
