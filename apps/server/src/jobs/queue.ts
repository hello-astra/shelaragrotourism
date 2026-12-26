import { Queue, Worker, type JobsOptions } from 'bullmq';
import { queueDriver } from '@/config/env';
import { track } from '@/core/background';
import { logger } from '@/core/logger';
import { createRedisConnection } from '@/db/redis';

/**
 * Queue abstraction. Production uses BullMQ (Redis). Without Redis — tests and
 * single-process development — the inline driver executes jobs in-process with
 * the same retry semantics. Handlers must be idempotent either way.
 */

export const QUEUE_NAMES = ['notifications', 'channels', 'maintenance'] as const;
export type QueueName = (typeof QUEUE_NAMES)[number];

export interface EnqueueOptions {
  /** Deterministic id: a second enqueue with the same id while the first is pending is ignored. */
  jobId?: string;
  delayMs?: number;
  attempts?: number;
  backoffMs?: number;
}

type Handler = (data: any) => Promise<void>; // eslint-disable-line @typescript-eslint/no-explicit-any

const handlers = new Map<string, Handler>();
const key = (queue: QueueName, name: string) => `${queue}:${name}`;

export function registerJobHandler<T>(queue: QueueName, name: string, handler: (data: T) => Promise<void>): void {
  handlers.set(key(queue, name), handler as Handler);
}

/* ───────── BullMQ driver ───────── */

const bullQueues = new Map<QueueName, Queue>();
const bullWorkers: Worker[] = [];

function bullQueue(name: QueueName): Queue {
  let q = bullQueues.get(name);
  if (!q) {
    q = new Queue(name, { connection: createRedisConnection(), prefix: 'hms' });
    bullQueues.set(name, q);
  }
  return q;
}

/* ───────── Inline driver ───────── */

const inlinePending = new Set<Promise<void>>();
const inlineJobIds = new Set<string>();
const inlineTimers = new Set<NodeJS.Timeout>();
let inlinePaused = false;
const inlineDeferred: (() => void)[] = [];

function runInline(queue: QueueName, name: string, data: unknown, opts: EnqueueOptions): void {
  const handler = handlers.get(key(queue, name));
  if (!handler) {
    logger.warn({ queue, name }, 'no handler registered for job');
    return;
  }
  const attempts = opts.attempts ?? 3;
  const backoff = opts.backoffMs ?? 1000;
  const dedupeId = opts.jobId ? key(queue, opts.jobId) : null;
  if (dedupeId) {
    if (inlineJobIds.has(dedupeId)) return;
    inlineJobIds.add(dedupeId);
  }

  const execute = async () => {
    try {
      for (let attempt = 1; attempt <= attempts; attempt++) {
        try {
          await handler(data);
          return;
        } catch (err) {
          if (attempt === attempts) {
            logger.error({ err, queue, name }, 'inline job failed');
            return;
          }
          await new Promise((r) => setTimeout(r, Math.min(backoff * 2 ** (attempt - 1), 10_000)));
        }
      }
    } finally {
      if (dedupeId) inlineJobIds.delete(dedupeId);
    }
  };

  const start = () => {
    const p = execute().finally(() => inlinePending.delete(p));
    inlinePending.add(p);
    return p;
  };

  const schedule = () => {
    if (opts.delayMs && opts.delayMs > 0) {
      track(
        new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            inlineTimers.delete(timer);
            void start().then(resolve);
          }, opts.delayMs);
          inlineTimers.add(timer);
        }),
      );
    } else {
      track(new Promise<void>((resolve) => setImmediate(() => void start().then(resolve))));
    }
  };

  if (inlinePaused) inlineDeferred.push(schedule);
  else schedule();
}

/** Test helper: wait until every in-flight inline job (including ones they enqueue) has finished. */
export async function drainInlineJobs(): Promise<void> {
  for (let i = 0; i < 50; i++) {
    await new Promise((r) => setImmediate(r));
    if (inlinePending.size === 0) return;
    await Promise.allSettled([...inlinePending]);
  }
}

/** Test helper: hold inline jobs instead of running them. */
export function pauseInlineJobs(paused: boolean): void {
  inlinePaused = paused;
  if (!paused) inlineDeferred.splice(0).forEach((fn) => fn());
}

/* ───────── Public API ───────── */

/** BullMQ uses ':' as its key separator, so custom job ids must not contain it. */
export function safeJobId(id: string | undefined): string | undefined {
  return id?.replace(/:/g, '_');
}

export async function enqueue(queue: QueueName, name: string, data: unknown, opts: EnqueueOptions = {}): Promise<void> {
  const jobId = safeJobId(opts.jobId);
  if (queueDriver() === 'inline') {
    runInline(queue, name, data, { ...opts, jobId });
    return;
  }
  const jobOpts: JobsOptions = {
    jobId,
    delay: opts.delayMs,
    attempts: opts.attempts ?? 5,
    backoff: { type: 'exponential', delay: opts.backoffMs ?? 2000 },
    removeOnComplete: { age: 24 * 3600, count: 5000 },
    removeOnFail: { age: 14 * 24 * 3600 },
  };
  await bullQueue(queue).add(name, data, jobOpts);
}

export interface RecurringJob {
  queue: QueueName;
  name: string;
  everyMs: number;
  data?: unknown;
}

/** Runs a job's handler now, in this process. */
export async function runJob(job: RecurringJob): Promise<void> {
  const handler = handlers.get(key(job.queue, job.name));
  if (!handler) throw new Error(`No handler for ${job.queue}:${job.name}`);
  await handler(job.data ?? {});
}

let inlineIntervals: NodeJS.Timeout[] = [];

/** Starts workers for all queues and registers recurring jobs. */
export async function startWorkers(recurring: RecurringJob[], concurrency = 5): Promise<void> {
  if (queueDriver() === 'inline') {
    inlineIntervals = recurring.map((job) =>
      setInterval(() => runInline(job.queue, job.name, job.data ?? {}, { jobId: `recurring_${job.name}`, attempts: 1 }), job.everyMs),
    );
    logger.info({ driver: 'inline', recurring: recurring.length }, 'job processing started');
    return;
  }
  for (const name of QUEUE_NAMES) {
    const worker = new Worker(
      name,
      async (job) => {
        const handler = handlers.get(key(name, job.name));
        if (!handler) throw new Error(`No handler for ${name}:${job.name}`);
        await handler(job.data);
      },
      { connection: createRedisConnection(), prefix: 'hms', concurrency },
    );
    worker.on('failed', (job, err) =>
      logger.warn({ queue: name, job: job?.name, jobId: job?.id, attempts: job?.attemptsMade, err: err.message }, 'job failed'),
    );
    worker.on('error', (err) => logger.error({ err, queue: name }, 'worker error'));
    bullWorkers.push(worker);
  }
  for (const job of recurring) {
    await bullQueue(job.queue).upsertJobScheduler(`recurring_${job.name}`, { every: job.everyMs }, { name: job.name, data: job.data ?? {} });
  }
  logger.info({ driver: 'bullmq', queues: QUEUE_NAMES.length, recurring: recurring.length }, 'job processing started');
}

export async function queueStats(): Promise<Record<string, Record<string, number>>> {
  if (queueDriver() === 'inline') return { inline: { active: inlinePending.size } };
  const out: Record<string, Record<string, number>> = {};
  for (const name of QUEUE_NAMES) {
    out[name] = await bullQueue(name).getJobCounts('waiting', 'active', 'delayed', 'failed', 'completed');
  }
  return out;
}

export async function closeQueues(): Promise<void> {
  inlineIntervals.forEach(clearInterval);
  inlineIntervals = [];
  inlineTimers.forEach(clearTimeout);
  inlineTimers.clear();
  await Promise.allSettled(bullWorkers.map((w) => w.close()));
  bullWorkers.length = 0;
  await Promise.allSettled([...bullQueues.values()].map((q) => q.close()));
  bullQueues.clear();
}
