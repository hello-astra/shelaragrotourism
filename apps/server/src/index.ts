import http from 'node:http';
import { env } from '@/config/env';
import { logger } from '@/core/logger';
import { connectMongo, disconnectMongo, syncIndexes } from '@/db/mongo';
import { closeRedis } from '@/db/redis';
import { RECURRING_JOBS } from '@/jobs/registry';
import { closeQueues, startWorkers } from '@/jobs/queue';
import { materialiseInventoryHorizon } from '@/jobs/maintenance';
import { initBot } from '@/modules/chatbot/bot-engine.service';
import { ensureSystemRoles } from '@/modules/users/users.service';
import { attachSocket } from '@/realtime/socket';
import { wireSubscribers } from '@/wiring';
import { createApp } from './app';

async function main() {
  await connectMongo();
  await syncIndexes();
  // FAQ assistant: train in memory before taking traffic. It is not critical to the API, so a failure is
  // logged and the assistant retries on its first question instead of blocking startup.
  await initBot().catch((err) => logger.error({ err }, 'faq assistant training failed; it will retry on first use'));
  await ensureSystemRoles();
  wireSubscribers();

  const app = createApp();
  const server = http.createServer(app);
  const io = attachSocket(server);

  if (env.RUN_WORKERS_IN_API) {
    await startWorkers(RECURRING_JOBS);
    void materialiseInventoryHorizon().catch((err) => logger.error({ err }, 'inventory horizon failed'));
  }

  server.listen(env.PORT, () => logger.info({ port: env.PORT, docs: env.API_DOCS_ENABLED ? `${env.API_PUBLIC_URL}/api/docs` : undefined }, 'api listening'));

  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, 'shutting down');
    const force = setTimeout(() => process.exit(1), 15_000);
    force.unref();
    io.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeQueues();
    await disconnectMongo();
    await closeRedis();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  logger.fatal({ err }, 'failed to start');
  process.exit(1);
});
