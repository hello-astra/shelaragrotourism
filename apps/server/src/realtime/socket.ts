import type { Server as HttpServer } from 'node:http';
import { createAdapter } from '@socket.io/redis-adapter';
import { Server } from 'socket.io';
import { env } from '@/config/env';
import { logger } from '@/core/logger';
import { createRedisConnection, redisEnabled } from '@/db/redis';
import { actorFromAccessToken } from '@/middleware/auth';
import { subscribeAll } from './events';

/**
 * Websocket gateway. Anonymous sockets join `public` (availability changes for the
 * website); staff sockets authenticated with an admin access token also join `staff`.
 */
export function attachSocket(server: HttpServer): Server {
  const io = new Server(server, {
    cors: { origin: env.CORS_ORIGINS, credentials: true },
    path: '/socket.io',
    transports: ['websocket', 'polling'],
  });
  if (redisEnabled()) {
    io.adapter(createAdapter(createRedisConnection(), createRedisConnection()));
  }

  io.use(async (socket, next) => {
    const token = (socket.handshake.auth as { token?: string } | undefined)?.token;
    if (!token) {
      socket.data.actor = null;
      return next();
    }
    try {
      socket.data.actor = await actorFromAccessToken(token, socket.handshake.address);
      next();
    } catch {
      next(new Error('unauthorized'));
    }
  });

  io.on('connection', (socket) => {
    const actor = socket.data.actor as Awaited<ReturnType<typeof actorFromAccessToken>> | null;
    void socket.join('public');
    if (actor) void socket.join(`user:${actor.userId}`);
    if (actor?.isStaff && actor.audience === 'admin') void socket.join('staff');
  });

  subscribeAll((event) => {
    switch (event.type) {
      case 'inventory.changed':
        io.to('public').emit('inventory:changed', { categoryIds: event.categoryIds, from: event.from, to: event.to });
        break;
      case 'booking.created':
      case 'booking.updated':
      case 'booking.status':
        io.to('staff').emit('booking:changed', event);
        break;
      case 'payment.changed':
        io.to('staff').emit('payment:changed', event);
        break;
      case 'notification.created':
        if (event.audience === 'STAFF') io.to('staff').emit('notification:new', { id: event.notificationId });
        break;
      case 'channel.synced':
        io.to('staff').emit('channel:synced', event);
        break;
    }
  });

  logger.info({ redisAdapter: redisEnabled() }, 'socket.io gateway ready');
  return io;
}
