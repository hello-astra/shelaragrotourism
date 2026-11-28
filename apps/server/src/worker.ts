import { logger } from '@/core/logger';
import { connectMongo, disconnectMongo } from '@/db/mongo';
import { closeRedis } from '@/db/redis';
import { materialiseInventoryHorizon } from '@/jobs/maintenance';
import { closeQueues, startWorkers } from '@/jobs/queue';
import { RECURRING_JOBS } from '@/jobs/registry';
import { wireSubscribers } from '@/wiring';

/** Dedicated background worker process: queues, recurring jobs, channel sync. */
async function main() {
  await connectMongo();
  wireSubscribers();
  await startWorkers(RECURRING_JOBS);
  await materialiseInventoryHorizon();
  logger.info('worker started');

  const shutdown = async () => {
    await closeQueues();
    await disconnectMongo();
    await closeRedis();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
}

main().catch((err) => {
  logger.fatal({ err }, 'worker failed to start');
  process.exit(1);
});
