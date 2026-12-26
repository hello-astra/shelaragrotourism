import { Types } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { backgroundIdle } from '@/core/background';
import { runDueJobs, setupDeployment } from '@/jobs/cron';
import { enqueue, registerJobHandler, type RecurringJob } from '@/jobs/queue';
import { ChannelAriQueue } from '@/modules/channels/channel.models';
import { sweepChannelQueue } from '@/modules/channels/channels.service';
import { Notification } from '@/modules/notifications/notification.model';
import { dispatchNotification } from '@/modules/notifications/notifications.service';
import { publish, subscribe } from '@/realtime/events';

describe('recurring jobs run by an external scheduler', () => {
  const minute: RecurringJob = { queue: 'maintenance', name: 'test-minute', everyMs: 60_000 };
  const hour: RecurringJob = { queue: 'maintenance', name: 'test-hour', everyMs: 3_600_000 };

  it('runs each job once per period, even when calls overlap', async () => {
    const calls: string[] = [];
    registerJobHandler('maintenance', 'test-minute', async () => void calls.push('minute'));
    registerJobHandler('maintenance', 'test-hour', async () => void calls.push('hour'));
    const at = (iso: string) => new Date(`2030-01-01T${iso}Z`);

    await Promise.all(Array.from({ length: 8 }, () => runDueJobs([minute, hour], at('10:00:05'))));
    expect(calls.sort()).toEqual(['hour', 'minute']);
    expect(await runDueJobs([minute, hour], at('10:00:50'))).toEqual([]);
    expect(await runDueJobs([minute, hour], at('10:01:00'))).toEqual(['test-minute']);
    expect(await runDueJobs([minute, hour], at('11:00:59'))).toEqual(['test-minute', 'test-hour']);
  });

  it('keeps running the other jobs when one fails', async () => {
    registerJobHandler('maintenance', 'test-bad', async () => {
      throw new Error('boom');
    });
    const later = new Date('2031-01-01T00:00:00Z');
    expect(await runDueJobs([{ ...minute, name: 'test-bad' }, minute], later)).toEqual(['test-bad', 'test-minute']);
  });

  it('can set up a deployment repeatedly', async () => {
    await setupDeployment('dpl_1');
    await setupDeployment('dpl_1');
  });
});

describe('background work', () => {
  it('is waited for, including events, their jobs and delays', async () => {
    let done = false;
    registerJobHandler('maintenance', 'test-late', async () => {
      done = true;
    });
    subscribe('channel.synced', () => enqueue('maintenance', 'test-late', {}, { delayMs: 60 }));
    publish({ type: 'channel.synced', connectionId: 'c', operation: 'x', status: 'SUCCESS' });
    await backgroundIdle();
    expect(done).toBe(true);
  });

  it('sends a notification once when two instances pick it up', async () => {
    const n = await Notification.create({ event: 'BOOKING_CONFIRMED', channel: 'EMAIL', audience: 'GUEST', to: 'g@hotel.test', subject: 's', body: 'b', status: 'PENDING', dedupeKey: 'serverless-test' });
    await Promise.all([1, 2, 3].map(() => dispatchNotification(String(n._id))));
    expect((await Notification.findById(n._id).lean())?.attempts).toBe(1);
  });

  it('picks up channel changes whose job was lost, but not fresh ones', async () => {
    const connectionId = new Types.ObjectId();
    const row = { categoryIds: [], from: '2030-01-01', to: '2030-01-02' };
    await ChannelAriQueue.collection.insertOne({ _id: new Types.ObjectId(), connectionId, ...row, updatedAt: new Date() });
    expect(await sweepChannelQueue()).toBe(0);
    await ChannelAriQueue.collection.updateOne({ connectionId }, { $set: { updatedAt: new Date(Date.now() - 10 * 60_000) } });
    expect(await sweepChannelQueue()).toBe(1);
    await ChannelAriQueue.deleteOne({ connectionId });
    await backgroundIdle();
  });
});

describe('Vercel Blob storage', () => {
  it('stores and removes images by the same path', async () => {
    const put = vi.fn(async (path: string) => ({ url: `https://store.public.blob.vercel-storage.com/${path}` }));
    const del = vi.fn(async () => undefined);
    vi.doMock('@vercel/blob', () => ({ put, del }));
    vi.resetModules();
    vi.stubEnv('BLOB_READ_WRITE_TOKEN', 'token');
    const { objectStore } = await import('@/modules/content/storage');
    expect(await objectStore.put('2030/01/a.webp', Buffer.from('x'), 'image/webp')).toBe('https://store.public.blob.vercel-storage.com/uploads/2030/01/a.webp');
    await objectStore.remove('2030/01/a.webp');
    expect(put.mock.calls[0][0]).toBe('uploads/2030/01/a.webp');
    expect(del).toHaveBeenCalledWith('uploads/2030/01/a.webp');
    vi.unstubAllEnvs();
  });
});
