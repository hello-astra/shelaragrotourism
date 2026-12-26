import { AppError, badRequest, conflict, isDuplicateKeyError, unprocessable } from '@/core/errors';
import { IdempotencyKey } from '@/modules/idempotency/idempotency.model';

const KEY_RE = /^[A-Za-z0-9_\-:.]{8,128}$/;
const LOCK_MS = 60_000;
const TTL_MS = 24 * 60 * 60_000;

export interface IdempotencyOptions {
  key?: string;
  mode: 'required' | 'optional';
  scope: string;
  requestHash: string;
}

interface Outcome {
  status: number;
  body: unknown;
  replayed?: boolean;
}

/** Errors that are deterministic for a given request and therefore safe to replay. */
function isReplayableError(err: AppError): boolean {
  return err.status >= 400 && err.status < 500 && ![401, 403, 408, 409, 429].includes(err.status);
}

/**
 * Executes `run` at most once per (scope, key). Replays the stored response for
 * repeats with the same payload, rejects key reuse with a different payload and
 * reports in-flight duplicates. Business collections carry their own unique
 * idempotency indexes as well, which closes the crash window between the
 * business commit and storing the response here.
 */
export async function runIdempotent(opts: IdempotencyOptions, run: () => Promise<Outcome>): Promise<Outcome> {
  if (!opts.key) {
    if (opts.mode === 'required') {
      throw badRequest('IDEMPOTENCY_KEY_REQUIRED', 'This request requires an Idempotency-Key header');
    }
    return run();
  }
  if (!KEY_RE.test(opts.key)) {
    throw badRequest('IDEMPOTENCY_KEY_INVALID', 'Idempotency-Key must be 8–128 characters of [A-Za-z0-9_-:.]');
  }

  const now = Date.now();
  let recordId;
  try {
    const created = await IdempotencyKey.create({
      scope: opts.scope,
      key: opts.key,
      requestHash: opts.requestHash,
      status: 'PROCESSING',
      lockedUntil: new Date(now + LOCK_MS),
      expiresAt: new Date(now + TTL_MS),
    });
    recordId = created._id;
  } catch (err) {
    if (!isDuplicateKeyError(err)) throw err;
    const existing = await IdempotencyKey.findOne({ scope: opts.scope, key: opts.key }).lean();
    if (!existing) throw conflict('IDEMPOTENCY_IN_PROGRESS', 'A request with this Idempotency-Key is being processed');
    if (existing.requestHash !== opts.requestHash) {
      throw unprocessable('IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was already used with a different request');
    }
    if (existing.status === 'COMPLETED') {
      return { status: existing.responseStatus ?? 200, body: existing.responseBody, replayed: true };
    }
    // Still processing: take over only if the previous holder's lock expired (crashed worker).
    const takeover = await IdempotencyKey.findOneAndUpdate(
      { _id: existing._id, status: 'PROCESSING', lockedUntil: { $lt: new Date() } },
      { $set: { lockedUntil: new Date(Date.now() + LOCK_MS) } },
      { returnDocument: 'after' },
    ).lean();
    if (!takeover) throw conflict('IDEMPOTENCY_IN_PROGRESS', 'A request with this Idempotency-Key is being processed');
    recordId = takeover._id;
  }

  try {
    const outcome = await run();
    await IdempotencyKey.updateOne(
      { _id: recordId },
      { $set: { status: 'COMPLETED', responseStatus: outcome.status, responseBody: outcome.body ?? null } },
    );
    return outcome;
  } catch (err) {
    if (err instanceof AppError && isReplayableError(err)) {
      await IdempotencyKey.updateOne(
        { _id: recordId },
        {
          $set: {
            status: 'COMPLETED',
            responseStatus: err.status,
            responseBody: { error: { code: err.code, message: err.message, details: err.details } },
          },
        },
      );
    } else {
      // Transient or unexpected failure: allow the client to retry with the same key.
      await IdempotencyKey.deleteOne({ _id: recordId }).catch(() => undefined);
    }
    throw err;
  }
}
