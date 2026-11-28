import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { afterAll, beforeAll, inject } from 'vitest';
import { connectMongo, disconnectMongo, syncIndexes } from '@/db/mongo';
import { drainInlineJobs } from '@/jobs/queue';
import { invalidateSettingsCache } from '@/modules/settings/settings.service';
import { ensureSystemRoles } from '@/modules/users/users.service';

beforeAll(async () => {
  const url = new URL(inject('mongoUri'));
  url.pathname = `/hms_test_${crypto.randomBytes(4).toString('hex')}`;
  await connectMongo(url.toString());
  await syncIndexes();
  await ensureSystemRoles();
  invalidateSettingsCache();
});

afterAll(async () => {
  await drainInlineJobs();
  await mongoose.connection.dropDatabase().catch(() => undefined);
  await disconnectMongo();
});
