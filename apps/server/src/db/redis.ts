import { Redis, type RedisOptions } from 'ioredis';
import { env } from '@/config/env';
import { logger } from '@/core/logger';

let shared: Redis | null = null;

export function redisEnabled(): boolean {
  return Boolean(env.REDIS_URL);
}

const baseOptions: RedisOptions = {
  // Required by BullMQ for blocking connections; harmless for the others.
  maxRetriesPerRequest: null,
  enableReadyCheck: true,
};

/** Shared client for rate limiting, Socket.IO pub and ad-hoc commands. */
export function getRedis(): Redis {
  if (!env.REDIS_URL) throw new Error('REDIS_URL is not configured');
  if (!shared) {
    shared = new Redis(env.REDIS_URL, baseOptions);
    shared.on('error', (err) => logger.error({ err }, 'redis error'));
  }
  return shared;
}

/** A fresh connection (BullMQ workers and Socket.IO subscribers need their own). */
export function createRedisConnection(): Redis {
  if (!env.REDIS_URL) throw new Error('REDIS_URL is not configured');
  const conn = new Redis(env.REDIS_URL, baseOptions);
  conn.on('error', (err) => logger.error({ err }, 'redis error'));
  return conn;
}

export async function pingRedis(): Promise<boolean> {
  if (!redisEnabled()) return true;
  try {
    return (await getRedis().ping()) === 'PONG';
  } catch {
    return false;
  }
}

export async function closeRedis(): Promise<void> {
  if (shared) {
    await shared.quit().catch(() => undefined);
    shared = null;
  }
}
