import path from 'node:path';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import { env } from '@/config/env';
import { timingSafeEqualStr } from '@/core/crypto';
import { buildApiRouter } from '@/core/http';
import { logger } from '@/core/logger';
import { buildOpenApi } from '@/core/openapi';
import { mongoReady } from '@/db/mongo';
import { pingRedis } from '@/db/redis';
import { runDueJobs, setupDeployment } from '@/jobs/cron';
import { RECURRING_JOBS } from '@/jobs/registry';
import { errorHandler, notFoundHandler, requestContext, sanitizeBody } from '@/middleware/common';
import { apiModules } from './routes';

export function createApp(): Express {
  const app = express();
  app.set('trust proxy', env.TRUST_PROXY);
  app.disable('x-powered-by');

  app.use(requestContext);
  app.use(
    pinoHttp({
      logger,
      genReqId: (_req, res) => String(res.locals.requestId),
      autoLogging: { ignore: (req) => req.url === '/health' || req.url?.startsWith('/uploads/') === true },
      customLogLevel: (_req, res, err) => (err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info'),
      serializers: { req: (req) => ({ method: req.method, url: req.url }), res: (res) => ({ statusCode: res.statusCode }) },
    }),
  );
  app.use(
    helmet({
      // Uploaded images are embedded by the website and admin, which run on other origins.
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );
  app.use(
    cors({
      origin: env.CORS_ORIGINS,
      credentials: true,
      exposedHeaders: ['X-Request-Id', 'Idempotent-Replayed', 'Content-Disposition', 'RateLimit', 'RateLimit-Policy'],
    }),
  );
  app.use(compression());
  app.use(cookieParser());
  // Webhook signatures are computed over the exact bytes received.
  app.use('/api/v1/webhooks', express.raw({ type: () => true, limit: '1mb' }));
  app.use(express.json({ limit: '1mb' }));
  app.use(sanitizeBody);

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', uptime: Math.round(process.uptime()) });
  });
  app.get('/ready', async (_req, res) => {
    const [mongo, redis] = [mongoReady(), await pingRedis()];
    res.status(mongo && redis ? 200 : 503).json({ mongo, redis });
  });

  if (env.CRON_SECRET) {
    const expected = `Bearer ${env.CRON_SECRET}`;
    app.get('/api/cron', async (req, res) => {
      if (!timingSafeEqualStr(req.header('Authorization') ?? '', expected)) {
        res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Invalid cron secret' } });
        return;
      }
      await setupDeployment(process.env.VERCEL_DEPLOYMENT_ID ?? 'default');
      res.json({ ran: await runDueJobs(RECURRING_JOBS) });
    });
  }

  app.use(
    '/uploads',
    express.static(path.resolve(env.UPLOAD_DIR), { maxAge: '30d', immutable: true, index: false, dotfiles: 'deny', fallthrough: false }),
  );

  if (env.API_DOCS_ENABLED) {
    const openapi = buildOpenApi(apiModules);
    app.get('/api/docs/openapi.json', (_req, res) => {
      res.json(openapi);
    });
    app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openapi, { customSiteTitle: 'HMS API', swaggerOptions: { persistAuthorization: true } }));
  }

  app.use('/api/v1', buildApiRouter(apiModules));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
