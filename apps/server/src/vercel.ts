import type { IncomingMessage, ServerResponse } from 'node:http';
import { attachDatabasePool, waitUntil } from '@vercel/functions';
import type { Express } from 'express';
import mongoose from 'mongoose';
import { createApp } from './app';
import { backgroundIdle } from '@/core/background';
import { logger } from '@/core/logger';
import { connectMongo } from '@/db/mongo';
import { wireSubscribers } from '@/wiring';

/** Vercel adds its own shortcuts to each request, hiding Express's methods and parsed body of the same name. */
function removeVercelHelpers(req: IncomingMessage, res: ServerResponse): void {
  for (const key of ['body', 'query', 'cookies']) Reflect.deleteProperty(req, key);
  for (const key of ['status', 'send', 'json', 'redirect']) Reflect.deleteProperty(res, key);
}

/**
 * Vercel Function entry: the whole API in one function, imported by apps/web/api and apps/admin/api.
 * Compared with index.ts there is no websocket gateway (the admin polls) and no job timers
 * (Vercel Cron calls /api/cron); the FAQ assistant trains on its first question.
 */
let booting: Promise<Express> | null = null;

function boot(): Promise<Express> {
  booting ??= (async () => {
    await connectMongo();
    attachDatabasePool(mongoose.connection.getClient());
    wireSubscribers();
    return createApp();
  })().catch((err: unknown) => {
    booting = null; // the next request tries again
    throw err;
  });
  return booting;
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  let app: Express;
  try {
    app = await boot();
  } catch (err) {
    logger.error({ err }, 'startup failed');
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: { code: 'UNAVAILABLE', message: 'The service is temporarily unavailable. Please try again shortly.' } }));
    return;
  }
  // Emails, channel pushes and other work started by this request finish after the response.
  waitUntil(new Promise<void>((resolve) => res.once('close', resolve)).then(backgroundIdle));
  removeVercelHelpers(req, res);
  app(req, res);
}
