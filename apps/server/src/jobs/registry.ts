/**
 * Importing this module registers every job handler (modules register theirs at
 * import time) and exposes the recurring schedule. Both the API (when it runs
 * workers in-process) and the dedicated worker process import it.
 */
import '@/modules/notifications/notifications.service';
import '@/modules/channels/channels.service';
import { MAINTENANCE_JOBS } from './maintenance';
import type { RecurringJob } from './queue';

export const RECURRING_JOBS: RecurringJob[] = [...MAINTENANCE_JOBS];
