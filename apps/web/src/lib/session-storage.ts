/** sessionStorage helpers that never throw (private mode, disabled storage). */

export function readSession<T>(key: string): T | null {
  try {
    const raw = window.sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function writeSession(key: string, value: unknown): void {
  try {
    window.sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable: the feature degrades to in-memory only */
  }
}

export function removeSession(key: string): void {
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

/* ── Content preview token (?previewToken=… from the admin "Preview" button) ── */

const PREVIEW_KEY = 'hms_preview_token';

export function initPreviewFromUrl(): void {
  const url = new URL(window.location.href);
  const token = url.searchParams.get('previewToken');
  if (!token) return;
  writeSession(PREVIEW_KEY, token);
  url.searchParams.delete('previewToken');
  window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
}

export function getPreviewToken(): string | null {
  return readSession<string>(PREVIEW_KEY);
}

export function clearPreviewToken(): void {
  removeSession(PREVIEW_KEY);
}

/* ── Booking access tokens (guest checkout without an account) ── */

const BOOKING_TOKENS_KEY = 'hms_booking_tokens';

export function saveBookingToken(ref: string, token: string): void {
  const tokens = readSession<Record<string, string>>(BOOKING_TOKENS_KEY) ?? {};
  tokens[ref.toUpperCase()] = token;
  writeSession(BOOKING_TOKENS_KEY, tokens);
}

export function getBookingToken(ref: string): string | null {
  return readSession<Record<string, string>>(BOOKING_TOKENS_KEY)?.[ref.toUpperCase()] ?? null;
}
