import mongoose, { type ClientSession } from 'mongoose';
import { env } from '@/config/env';
import { isDuplicateKeyError } from '@/core/errors';
import { logger } from '@/core/logger';

mongoose.set('strictQuery', true);

export async function connectMongo(uri = env.MONGODB_URI): Promise<typeof mongoose> {
  const conn = await mongoose.connect(uri, {
    maxPoolSize: env.SERVERLESS ? 10 : 50,
    // Serverless: indexes are created once per deployment (jobs/cron.ts), not on every cold start.
    ...(env.SERVERLESS ? { autoIndex: false, autoCreate: false, maxIdleTimeMS: 10_000 } : {}),
    serverSelectionTimeoutMS: 10_000,
    retryWrites: true,
  });
  logger.info({ db: conn.connection.name }, 'mongodb connected');
  return conn;
}

export async function disconnectMongo(): Promise<void> {
  await mongoose.disconnect();
}

export function mongoReady(): boolean {
  return mongoose.connection.readyState === 1;
}

/** Ensures every model's indexes exist (unique indexes are part of correctness). */
export async function syncIndexes(): Promise<void> {
  for (const model of Object.values(mongoose.models)) {
    await model.createIndexes();
  }
}

function hasLabel(err: unknown, label: string): boolean {
  const e = err as { hasErrorLabel?: (l: string) => boolean; errorLabels?: string[] } | null;
  if (!e) return false;
  if (typeof e.hasErrorLabel === 'function') return e.hasErrorLabel(label);
  return Array.isArray(e.errorLabels) && e.errorLabels.includes(label);
}

export function isTransientTransactionError(err: unknown): boolean {
  const code = (err as { code?: number })?.code;
  // 112 WriteConflict, 251 NoSuchTransaction (aborted by a conflicting txn), 244 TransactionTooOld
  return hasLabel(err, 'TransientTransactionError') || code === 112 || code === 251;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface TransactionOptions {
  /** Used in logs. */
  label?: string;
  maxAttempts?: number;
  /** Extra errors to retry, e.g. allocation duplicate keys caused by a concurrent writer. */
  retryOn?: (err: unknown) => boolean;
}

export interface TxnStats {
  attempts: number;
}

/**
 * Runs `fn` in a snapshot-isolated MongoDB transaction. Retries the whole
 * callback on transient errors (write conflicts) and on `retryOn` matches with
 * jittered exponential back-off; retries the commit on unknown commit results.
 * Business errors abort the transaction and propagate unchanged.
 */
export async function runInTransaction<T>(
  fn: (session: ClientSession, stats: TxnStats) => Promise<T>,
  opts: TransactionOptions = {},
): Promise<T> {
  const maxAttempts = opts.maxAttempts ?? 10;
  for (let attempt = 1; ; attempt++) {
    const session = await mongoose.startSession();
    try {
      session.startTransaction({
        readConcern: { level: 'snapshot' },
        writeConcern: { w: 'majority' },
        readPreference: 'primary',
      });
      const result = await fn(session, { attempts: attempt });
      await commitWithRetry(session);
      return result;
    } catch (err) {
      if (session.inTransaction()) await session.abortTransaction().catch(() => undefined);
      const retryable = isTransientTransactionError(err) || (opts.retryOn?.(err) ?? false);
      if (retryable && attempt < maxAttempts) {
        const delay = Math.min(1000, 15 * 2 ** (attempt - 1)) * (0.5 + Math.random());
        logger.debug({ label: opts.label, attempt, delay: Math.round(delay) }, 'retrying transaction');
        await sleep(delay);
        continue;
      }
      throw err;
    } finally {
      await session.endSession();
    }
  }
}

async function commitWithRetry(session: ClientSession): Promise<void> {
  for (let i = 0; ; i++) {
    try {
      await session.commitTransaction();
      return;
    } catch (err) {
      if (hasLabel(err, 'UnknownTransactionCommitResult') && i < 5) continue;
      throw err;
    }
  }
}

/** Retry predicate for room-allocation races (unique roomId+date). */
export const retryOnAllocationRace = (err: unknown) => isDuplicateKeyError(err, 'roomId_1_date_1');
