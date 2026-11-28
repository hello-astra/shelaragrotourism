import { z } from 'zod';
import {
  addDays,
  BOOKING_ENGINE_DISPLAYS,
  CHANNEL_CONNECTION_STATUSES,
  CHANNEL_EVENT_STATUSES,
  CHANNEL_MANAGER_CODES,
  OTA_CHANNEL_CODES,
  RESERVATION_PUSH_STATUSES,
  SYNC_OPERATIONS,
  SYNC_STATUSES,
  WEBSITE_BOOKING_MODES,
} from '@hms/shared';
import { badRequest } from '@/core/errors';
import { dateOnly, defineModule, idParams, objectId, pagination, route } from '@/core/http';
import { getSettings, hotelToday, updateSettingsSection } from '@/modules/settings/settings.service';
import { listAdapters } from './adapters/registry';
import { ChannelEvent, ChannelSyncLog } from './channel.models';
import * as channels from './channels.service';

const settingsBody = z
  .object({
    pushAvailability: z.boolean(),
    pushRates: z.boolean(),
    pushRestrictions: z.boolean(),
    pushReservations: z.boolean(),
    rateAdjustmentPercent: z.number().min(-50).max(100),
    endpointUrl: z.string().trim().url().max(500).or(z.literal('')),
    defaultSourceChannel: z.enum(OTA_CHANNEL_CODES),
  })
  .partial();

const credentialsBody = z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9]{1,40}$/), z.string().max(2000).nullable());

export const channelRoutes = defineModule({
  prefix: 'admin/channels',
  tag: 'Channels',
  description: 'Channel-manager connection (Stayflexi): two-way sync of bookings and availability, mappings, logs. OTAs are reached through the channel manager.',
  routes: [
    route({ method: 'get', path: '/adapters', summary: 'Supported channel managers', permission: 'channels:read', handler: () => listAdapters() }),
    route({ method: 'get', path: '/', summary: 'Connections with health and 30-day stats', permission: 'channels:read', handler: () => channels.listConnections() }),
    route({
      method: 'post',
      path: '/',
      summary: 'Connect a channel manager (starts as DRAFT). A webhook secret is generated and returned once.',
      permission: 'channels:manage',
      body: z.object({
        channel: z.enum(CHANNEL_MANAGER_CODES),
        name: z.string().trim().min(2).max(120),
        propertyCode: z.string().trim().max(60).optional(),
        settings: settingsBody.optional(),
        credentials: z.record(z.string(), z.string().max(2000)).optional(),
      }),
      status: 201,
      handler: ({ body, user }) => channels.createConnection(body, user),
    }),
    route({
      method: 'put',
      path: '/booking-engine',
      summary: 'Choose how guests book on the website: this system’s checkout, or the embedded Stayflexi booking engine',
      permission: 'channels:manage',
      body: z
        .object({
          websiteBookingMode: z.enum(WEBSITE_BOOKING_MODES),
          bookingEngineUrl: z.string().trim().max(500).url().refine((u) => /^https:\/\//i.test(u), 'Use the https:// link from Stayflexi').or(z.literal('')),
          bookingEngineDisplay: z.enum(BOOKING_ENGINE_DISPLAYS),
        })
        .partial(),
      handler: async ({ body, user }) => {
        const next = { ...(await getSettings()).channels, ...body };
        if (next.websiteBookingMode === 'STAYFLEXI_EMBED' && !next.bookingEngineUrl) {
          throw badRequest('VALIDATION_ERROR', 'Add your Stayflexi booking-engine link before switching the website to it');
        }
        return (await updateSettingsSection('channels', body, user)).channels;
      },
    }),
    route({
      method: 'get',
      path: '/pushes',
      summary: 'Website / front-desk bookings shared with the channel manager (latest state per booking)',
      permission: 'channels:read',
      query: z.object({ connectionId: objectId.optional(), bookingId: objectId.optional(), status: z.enum(RESERVATION_PUSH_STATUSES).optional(), q: z.string().max(40).optional(), ...pagination }),
      handler: ({ query }) => channels.listReservationPushes(query),
    }),
    route({
      method: 'post',
      path: '/pushes/:id/retry',
      summary: 'Send a booking to the channel manager again now (e.g. after fixing a mapping)',
      permission: 'channels:manage',
      params: idParams,
      handler: ({ params }) => channels.retryReservationPush(params.id),
    }),
    route({
      method: 'get',
      path: '/logs',
      summary: 'Synchronisation log',
      permission: 'channels:read',
      query: z.object({
        connectionId: objectId.optional(),
        operation: z.enum(SYNC_OPERATIONS).optional(),
        status: z.enum(SYNC_STATUSES).optional(),
        ...pagination,
      }),
      handler: async ({ query }) => {
        const filter: Record<string, unknown> = {};
        if (query.connectionId) filter.connectionId = query.connectionId;
        if (query.operation) filter.operation = query.operation;
        if (query.status) filter.status = query.status;
        const [items, total] = await Promise.all([
          ChannelSyncLog.find(filter).sort({ startedAt: -1 }).skip((query.page - 1) * query.pageSize).limit(query.pageSize).lean(),
          ChannelSyncLog.countDocuments(filter),
        ]);
        return { items, total, page: query.page, pageSize: query.pageSize };
      },
    }),
    route({
      method: 'get',
      path: '/events',
      summary: 'Inbound reservation events (inbox)',
      permission: 'channels:read',
      query: z.object({ connectionId: objectId.optional(), status: z.enum(CHANNEL_EVENT_STATUSES).optional(), q: z.string().max(60).optional(), ...pagination }),
      handler: async ({ query }) => {
        const filter: Record<string, unknown> = {};
        if (query.connectionId) filter.connectionId = query.connectionId;
        if (query.status) filter.status = query.status;
        if (query.q) filter.otaReservationId = query.q;
        const [items, total] = await Promise.all([
          ChannelEvent.find(filter, { payload: 0 }).sort({ receivedAt: -1 }).skip((query.page - 1) * query.pageSize).limit(query.pageSize).lean(),
          ChannelEvent.countDocuments(filter),
        ]);
        return { items, total, page: query.page, pageSize: query.pageSize };
      },
    }),
    route({
      method: 'get',
      path: '/events/:id',
      summary: 'One inbound event with its normalised payload',
      permission: 'channels:read',
      params: idParams,
      handler: async ({ params }) => ChannelEvent.findById(params.id).lean(),
    }),
    route({
      method: 'post',
      path: '/events/:id/retry',
      summary: 'Re-process a failed inbound event (e.g. after fixing a mapping or freeing a room)',
      permission: 'channels:manage',
      params: idParams,
      handler: ({ params }) => channels.retryEvent(params.id),
    }),
    route({ method: 'get', path: '/:id', summary: 'Connection detail', permission: 'channels:read', params: idParams, handler: ({ params }) => channels.getConnection(params.id) }),
    route({
      method: 'patch',
      path: '/:id',
      summary: 'Update name, property code, sync settings or credentials (credentials are encrypted at rest and never returned)',
      permission: 'channels:manage',
      params: idParams,
      body: z.object({ name: z.string().trim().min(2).max(120).optional(), propertyCode: z.string().trim().max(60).optional(), settings: settingsBody.optional(), credentials: credentialsBody.optional() }),
      handler: ({ params, body, user }) => channels.updateConnection(params.id, body, user),
    }),
    route({
      method: 'put',
      path: '/:id/mappings',
      summary: 'Replace room-type / rate-plan mappings',
      permission: 'channels:manage',
      params: idParams,
      body: z.object({
        mappings: z
          .array(z.object({ categoryId: objectId, otaRoomTypeCode: z.string().trim().min(1).max(60), otaRatePlanCode: z.string().trim().max(60).optional(), active: z.boolean().default(true) }))
          .max(50),
      }),
      handler: ({ params, body, user }) => channels.setMappings(params.id, body.mappings, user),
    }),
    route({
      method: 'post',
      path: '/:id/status',
      summary: 'Activate, pause or return a connection to draft (needs at least one room mapping to activate)',
      permission: 'channels:manage',
      params: idParams,
      body: z.object({ status: z.enum(CHANNEL_CONNECTION_STATUSES).refine((s) => s !== 'ERROR', 'ERROR is set automatically') }),
      handler: ({ params, body, user }) => channels.setConnectionStatus(params.id, body.status, user),
    }),
    route({ method: 'post', path: '/:id/test', summary: 'Test the connection', permission: 'channels:manage', params: idParams, handler: ({ params }) => channels.testConnection(params.id) }),
    route({
      method: 'post',
      path: '/:id/sync',
      summary: 'Push availability (and rates / restrictions when enabled) now',
      permission: 'channels:manage',
      params: idParams,
      body: z.object({ from: dateOnly.optional(), to: dateOnly.optional() }),
      handler: async ({ params, body }) => {
        const today = await hotelToday();
        const from = body.from ?? today;
        const to = body.to ?? addDays(today, 365);
        if (from > to) throw badRequest('INVALID_RANGE', '`from` must not be after `to`');
        return channels.pushAri(params.id, from, addDays(to, 1));
      },
    }),
    route({
      method: 'post',
      path: '/:id/share-upcoming',
      summary: 'Share all current and upcoming website / front-desk bookings not yet sent (first sync after connecting)',
      permission: 'channels:manage',
      params: idParams,
      handler: ({ params, user }) => channels.pushUpcomingReservations(params.id, user),
    }),
    route({ method: 'post', path: '/:id/rotate-secret', summary: 'Generate a new inbound webhook secret (returned once)', permission: 'channels:manage', params: idParams, handler: ({ params, user }) => channels.rotateWebhookSecret(params.id, user) }),
    route({ method: 'get', path: '/:id/reconcile', summary: 'Reconciliation report: failed events, pending ARI, recent bookings, last sync attempts', permission: 'channels:read', params: idParams, handler: ({ params }) => channels.reconciliationReport(params.id) }),
    route({
      method: 'delete',
      path: '/:id',
      summary: 'Delete a connection without bookings',
      permission: 'channels:manage',
      params: idParams,
      handler: async ({ params, user }) => {
        await channels.deleteConnection(params.id, user);
      },
    }),
  ],
});

export const webhookRoutes = defineModule({
  prefix: 'webhooks',
  tag: 'Webhooks',
  description: 'Inbound channel webhooks (raw body, verified by the connection’s adapter)',
  routes: [
    route({
      method: 'post',
      path: '/channels/:connectionId',
      summary: 'Receive reservation events for a channel connection',
      description:
        'Generic API contract: headers `X-HMS-Timestamp` (unix seconds) and `X-HMS-Signature: sha256=<hex HMAC-SHA256(secret, timestamp + "." + rawBody)>`. Each event is processed once (inbox keyed by connection + eventId); repeats return DUPLICATE.',
      rateLimit: 'webhook',
      params: z.object({ connectionId: z.string().max(40) }),
      openapi: { requestBody: { required: true, content: { 'application/json': { schema: { type: 'object' } } } } },
      handler: ({ params, req }) =>
        channels.handleWebhook(params.connectionId, {
          headers: Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k.toLowerCase(), Array.isArray(v) ? v[0] : v])),
          rawBody: Buffer.isBuffer(req.body) ? req.body : Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {})),
        }),
    }),
  ],
});
