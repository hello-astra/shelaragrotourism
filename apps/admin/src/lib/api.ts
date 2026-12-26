import type { AuthResponse } from '@hms/shared';
import { useAuth } from './store';

export const API_BASE = '/api/v1';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
    public readonly requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export type QueryValue = string | number | boolean | null | undefined | string[];
export type Query = Record<string, QueryValue>;

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  query?: Query;
  headers?: Record<string, string>;
  idempotencyKey?: string;
  signal?: AbortSignal;
}

export function buildUrl(path: string, query?: Query): string {
  const params = new URLSearchParams();
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null || value === '') continue;
      if (Array.isArray(value)) {
        if (value.length) params.set(key, value.join(','));
        continue;
      }
      params.set(key, String(value));
    }
  }
  const qs = params.toString();
  return `${API_BASE}${path}${qs ? `?${qs}` : ''}`;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let refreshing: Promise<boolean> | null = null;

/**
 * Rotates the refresh cookie and stores the new access token. Single-flight: concurrent
 * callers share one request. A REFRESH_RACE (another tab rotated first) retries once.
 */
export function refreshSession(): Promise<boolean> {
  refreshing ??= (async () => {
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        const res = await fetch(`${API_BASE}/auth/refresh`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
          body: JSON.stringify({ audience: 'admin' }),
        });
        if (res.ok) {
          const data = (await res.json()) as AuthResponse;
          useAuth.getState().setSession(data.accessToken, data.user);
          return true;
        }
        const err = (await res.json().catch(() => null)) as { error?: { code?: string } } | null;
        if (err?.error?.code === 'REFRESH_RACE' && attempt === 0) {
          await sleep(300);
          continue;
        }
        break;
      }
    } catch {
      // network failure: fall through to signed-out
    }
    useAuth.getState().clear();
    return false;
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

const RETRYABLE_AUTH = new Set(['TOKEN_EXPIRED', 'INVALID_TOKEN', 'UNAUTHENTICATED']);

async function send(path: string, opts: RequestOptions, allowRefresh: boolean): Promise<Response> {
  const token = useAuth.getState().token;
  const headers: Record<string, string> = { Accept: 'application/json', ...opts.headers };
  let body: BodyInit | undefined;
  if (opts.body instanceof FormData) body = opts.body;
  else if (opts.body !== undefined) {
    body = JSON.stringify(opts.body);
    headers['Content-Type'] = 'application/json';
  }
  if (token) headers.Authorization = `Bearer ${token}`;
  if (opts.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;
  const res = await fetch(buildUrl(path, opts.query), { method: opts.method ?? 'GET', headers, body, credentials: 'include', signal: opts.signal });
  if (res.status === 401 && allowRefresh) {
    const err = (await res.clone().json().catch(() => null)) as { error?: { code?: string } } | null;
    if (RETRYABLE_AUTH.has(err?.error?.code ?? '') && (await refreshSession())) return send(path, opts, false);
  }
  return res;
}

async function toError(res: Response): Promise<ApiError> {
  const data = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string; details?: unknown; requestId?: string } } | null;
  const e = data?.error;
  return new ApiError(res.status, e?.code ?? `HTTP_${res.status}`, e?.message ?? (res.status === 413 ? 'The file is too large' : `Request failed (${res.status})`), e?.details, e?.requestId);
}

export async function api<T = unknown>(path: string, opts: RequestOptions = {}): Promise<T> {
  const isAuthCall = path.startsWith('/auth/login') || path.startsWith('/auth/refresh');
  const res = await send(path, opts, !isAuthCall);
  if (res.status === 204) return undefined as T;
  if (!res.ok) {
    const error = await toError(res);
    if (res.status === 401 && !isAuthCall) useAuth.getState().clear();
    throw error;
  }
  return (await res.json()) as T;
}

/** Downloads a file response (exports) using the server-provided file name. */
export async function download(path: string, query?: Query): Promise<void> {
  const res = await send(path, { query }, true);
  if (!res.ok) throw await toError(res);
  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') ?? '';
  const name = /filename="?([^";]+)"?/i.exec(disposition)?.[1] ?? 'export';
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}
