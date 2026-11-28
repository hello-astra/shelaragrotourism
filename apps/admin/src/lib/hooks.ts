import { useEffect, useState } from 'react';

export function useDebounced<T>(value: T, delay = 400): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return debounced;
}

export const PHONE_RE = /^[+\d][\d\s-]{6,18}$/;
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Reuses the same Idempotency-Key while the payload is unchanged (safe retries). */
export function idempotencyFor(holder: { current: { key: string; body: string } | null }, body: unknown): string {
  const serialized = JSON.stringify(body);
  if (!holder.current || holder.current.body !== serialized) holder.current = { key: crypto.randomUUID(), body: serialized };
  return holder.current.key;
}
