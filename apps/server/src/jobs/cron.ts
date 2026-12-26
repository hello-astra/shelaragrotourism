import { model, Schema } from 'mongoose';
import { isDuplicateKeyError } from '@/core/errors';
import { logger } from '@/core/logger';
import { syncIndexes } from '@/db/mongo';
import { ensureSystemRoles } from '@/modules/users/users.service';
import { runJob, type RecurringJob } from './queue';

/**
 * Recurring jobs without a long-running process: an external scheduler calls /api/cron every
 * minute and each job runs once per period. The period is claimed in MongoDB, so overlapping or
 * repeated calls never run a job twice, and a missed call is made up by the next one.
 */
interface CronRunDoc {
  _id: string;
  /** Number of the last period (epoch ms / everyMs) this job was started for. */
  slot: number;
  at: Date;
}

const CronRun = model<CronRunDoc>(
  'CronRun',
  new Schema<CronRunDoc>({ _id: { type: String, required: true }, slot: { type: Number, required: true }, at: { type: Date, required: true } }, { versionKey: false }),
  'cronRuns',
);

async function claim(name: string, slot: number, now: Date): Promise<boolean> {
  try {
    const res = await CronRun.updateOne({ _id: name, slot: { $lt: slot } }, { $set: { slot, at: now } }, { upsert: true });
    return res.modifiedCount + res.upsertedCount > 0;
  } catch (err) {
    // The row exists with this slot already: another call has the job.
    if (isDuplicateKeyError(err)) return false;
    throw err;
  }
}

/** Runs every job whose period has not been run yet and returns their names. */
export async function runDueJobs(jobs: RecurringJob[], now = new Date()): Promise<string[]> {
  const ran: string[] = [];
  for (const job of jobs) {
    if (!(await claim(job.name, Math.floor(now.getTime() / job.everyMs), now))) continue;
    ran.push(job.name);
    try {
      await runJob(job);
    } catch (err) {
      logger.error({ err, job: job.name }, 'recurring job failed');
    }
  }
  return ran;
}

/** Indexes and built-in roles, once per deployment (a normal server does this at startup). */
export async function setupDeployment(deploymentId: string): Promise<void> {
  const id = `setup:${deploymentId}`;
  if (await CronRun.exists({ _id: id })) return;
  await syncIndexes();
  await ensureSystemRoles();
  await CronRun.updateOne({ _id: id }, { $set: { slot: 0, at: new Date() } }, { upsert: true });
}
