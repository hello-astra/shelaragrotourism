/**
 * Application error model. Services throw AppError; the central error handler
 * turns it into `{ error: { code, message, details, requestId } }`.
 */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const badRequest = (code: string, message: string, details?: unknown) => new AppError(400, code, message, details);
export const unauthorized = (message = 'Authentication required', code = 'UNAUTHENTICATED') => new AppError(401, code, message);
export const forbidden = (message = 'You do not have permission to perform this action', code = 'FORBIDDEN') =>
  new AppError(403, code, message);
export const notFound = (entity: string, code = 'NOT_FOUND') => new AppError(404, code, `${entity} not found`);
export const conflict = (code: string, message: string, details?: unknown) => new AppError(409, code, message, details);
export const unprocessable = (code: string, message: string, details?: unknown) => new AppError(422, code, message, details);
export const tooManyRequests = (message = 'Too many requests, please slow down') => new AppError(429, 'RATE_LIMITED', message);
export const serviceUnavailable = (code: string, message: string) => new AppError(503, code, message);

export function isAppError(err: unknown): err is AppError {
  return err instanceof AppError;
}

/** MongoDB duplicate-key error, optionally restricted to one index (by name fragment). */
export function isDuplicateKeyError(err: unknown, indexFragment?: string): boolean {
  const e = err as { code?: number; message?: string; writeErrors?: { code?: number; errmsg?: string }[] } | null;
  if (!e) return false;
  const dup =
    e.code === 11000 ||
    (Array.isArray(e.writeErrors) && e.writeErrors.some((w) => w.code === 11000));
  if (!dup) return false;
  if (!indexFragment) return true;
  const text = `${e.message ?? ''} ${(e.writeErrors ?? []).map((w) => w.errmsg ?? '').join(' ')}`;
  return text.includes(indexFragment);
}
