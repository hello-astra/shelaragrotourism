import type { Request, RequestHandler, Response } from 'express';
import { rateLimit as expressRateLimit, type Options } from 'express-rate-limit';
import { RedisStore, type RedisReply } from 'rate-limit-redis';
import { isProd, isTest } from '@/config/env';
import { getRedis, redisEnabled } from '@/db/redis';

export type RateLimitClass = 'default' | 'auth' | 'refresh' | 'sensitive' | 'publicWrite' | 'webhook' | 'export' | 'otp';

/*
 * Keys: hotel staff typically share one public IP, so authenticated traffic is limited
 * per user, credential endpoints per IP + account, and everything else per IP.
 */
const actorKey = (req: Request, res: Response) => {
  const userId = (res.locals.actor as { userId?: string } | null | undefined)?.userId;
  return userId ? `u:${userId}` : `ip:${req.ip}`;
};
const credentialKey = (req: Request) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase().slice(0, 200) : '';
  return `ip:${req.ip}:${email}`;
};

// Development and staging get 10× headroom (frequent sign-ins while building); production uses the strict values.
const factor = isProd ? 1 : 10;

const LIMITS: Record<RateLimitClass, { windowMs: number; limit: number; key: (req: Request, res: Response) => string }> = {
  default: { windowMs: 60_000, limit: 600 * factor, key: actorKey },
  auth: { windowMs: 15 * 60_000, limit: 10 * factor, key: credentialKey },
  refresh: { windowMs: 15 * 60_000, limit: 300 * factor, key: (req) => `ip:${req.ip}` },
  sensitive: { windowMs: 60 * 60_000, limit: 5 * factor, key: credentialKey },
  publicWrite: { windowMs: 60_000, limit: 30 * factor, key: actorKey },
  webhook: { windowMs: 60_000, limit: 600 * factor, key: (req) => `hook:${req.params?.connectionId ?? ''}:${req.ip}` },
  export: { windowMs: 60_000, limit: 10 * factor, key: actorKey },
  // One-time codes: per IP (the service also caps codes per phone number).
  otp: { windowMs: 15 * 60_000, limit: 10 * factor, key: (req) => `ip:${req.ip}` },
};

const limiters = new Map<RateLimitClass, RequestHandler>();

function build(cls: RateLimitClass): RequestHandler {
  const { windowMs, limit, key } = LIMITS[cls];
  const options: Partial<Options> = {
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: key,
    skip: () => isTest,
    handler: (_req, res) => {
      res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many requests, please try again shortly.' } });
    },
  };
  if (redisEnabled()) {
    options.store = new RedisStore({
      prefix: `rl:${cls}:`,
      sendCommand: (command: string, ...args: string[]) => getRedis().call(command, ...args) as Promise<RedisReply>,
    });
  }
  return expressRateLimit(options);
}

export function rateLimit(cls: RateLimitClass): RequestHandler {
  let limiter = limiters.get(cls);
  if (!limiter) {
    limiter = build(cls);
    limiters.set(cls, limiter);
  }
  return limiter;
}
