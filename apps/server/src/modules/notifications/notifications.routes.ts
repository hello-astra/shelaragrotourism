import type { FilterQuery } from 'mongoose';
import { z } from 'zod';
import { NOTIFICATION_CHANNELS, NOTIFICATION_EVENTS, NOTIFICATION_STATUSES } from '@hms/shared';
import { defineModule, idParams, pagination, route } from '@/core/http';
import { Notification, type NotificationDoc } from './notification.model';
import { providers } from './providers';
import { retryNotification } from './notifications.service';

export const notificationRoutes = defineModule({
  prefix: 'admin/notifications',
  tag: 'Notifications',
  routes: [
    route({
      method: 'get',
      path: '/',
      summary: 'Notification outbox (all channels)',
      permission: 'notifications:read',
      query: z.object({
        status: z.enum(NOTIFICATION_STATUSES).optional(),
        channel: z.enum(NOTIFICATION_CHANNELS).optional(),
        event: z.enum(NOTIFICATION_EVENTS).optional(),
        audience: z.enum(['GUEST', 'STAFF']).optional(),
        ...pagination,
      }),
      handler: async ({ query }) => {
        const filter: FilterQuery<NotificationDoc> = {};
        if (query.status) filter.status = query.status;
        if (query.channel) filter.channel = query.channel;
        if (query.event) filter.event = query.event;
        if (query.audience) filter.audience = query.audience;
        const [items, total] = await Promise.all([
          Notification.find(filter).sort({ createdAt: -1 }).skip((query.page - 1) * query.pageSize).limit(query.pageSize).lean(),
          Notification.countDocuments(filter),
        ]);
        return {
          items,
          total,
          page: query.page,
          pageSize: query.pageSize,
          providers: { EMAIL: providers.EMAIL.isConfigured(), WHATSAPP: providers.WHATSAPP.isConfigured() },
        };
      },
    }),
    route({
      method: 'get',
      path: '/inbox',
      summary: 'Staff in-app notifications (latest 30) with unread count',
      staffOnly: true,
      handler: async () => {
        const [items, unread] = await Promise.all([
          Notification.find({ audience: 'STAFF', channel: 'IN_APP' }).sort({ createdAt: -1 }).limit(30).lean(),
          Notification.countDocuments({ audience: 'STAFF', channel: 'IN_APP', readAt: null }),
        ]);
        return { items, unread };
      },
    }),
    route({
      method: 'post',
      path: '/inbox/read-all',
      summary: 'Mark all staff in-app notifications as read',
      staffOnly: true,
      handler: async () => {
        await Notification.updateMany({ audience: 'STAFF', channel: 'IN_APP', readAt: null }, { $set: { readAt: new Date() } });
      },
    }),
    route({
      method: 'post',
      path: '/:id/retry',
      summary: 'Retry a failed or skipped notification',
      permission: 'notifications:read',
      params: idParams,
      handler: async ({ params }) => {
        await retryNotification(params.id);
      },
    }),
  ],
});
