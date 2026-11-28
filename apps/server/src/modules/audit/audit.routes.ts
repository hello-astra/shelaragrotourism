import type { FilterQuery } from 'mongoose';
import { z } from 'zod';
import { dateOnly, defineModule, pagination, route } from '@/core/http';
import { searchRegex } from '@/core/strings';
import { AuditLog, type AuditDoc } from './audit.model';

export const auditRoutes = defineModule({
  prefix: 'admin/audit-logs',
  tag: 'Audit',
  routes: [
    route({
      method: 'get',
      path: '/',
      summary: 'Search the audit trail',
      permission: 'audit:read',
      query: z.object({
        entityType: z.string().max(40).optional(),
        entityId: z.string().max(40).optional(),
        action: z.string().max(60).optional(),
        actorId: z.string().max(40).optional(),
        q: z.string().max(100).optional(),
        from: dateOnly.optional(),
        to: dateOnly.optional(),
        ...pagination,
      }),
      handler: async ({ query }) => {
        const filter: FilterQuery<AuditDoc> = {};
        if (query.entityType) filter.entityType = query.entityType;
        if (query.entityId) filter.entityId = query.entityId;
        if (query.action) filter.action = { $regex: `^${query.action.replace(/[^a-z_.]/gi, '')}` };
        if (query.actorId) filter['actor.userId'] = query.actorId;
        if (query.q) filter.$or = [{ summary: searchRegex(query.q) }, { entityRef: searchRegex(query.q) }, { 'actor.name': searchRegex(query.q) }];
        if (query.from || query.to) {
          filter.at = {
            ...(query.from ? { $gte: new Date(`${query.from}T00:00:00+05:30`) } : {}),
            ...(query.to ? { $lt: new Date(new Date(`${query.to}T00:00:00+05:30`).getTime() + 86_400_000) } : {}),
          };
        }
        const [items, total] = await Promise.all([
          AuditLog.find(filter).sort({ at: -1 }).skip((query.page - 1) * query.pageSize).limit(query.pageSize).lean(),
          AuditLog.countDocuments(filter),
        ]);
        return { items, total, page: query.page, pageSize: query.pageSize };
      },
    }),
    route({
      method: 'get',
      path: '/bookings/:id',
      summary: 'Timeline of one booking',
      permission: 'bookings:read',
      params: z.object({ id: z.string().regex(/^[0-9a-f]{24}$/i) }),
      handler: ({ params }) => AuditLog.find({ entityType: 'Booking', entityId: params.id }).sort({ at: -1 }).limit(500).lean(),
    }),
  ],
});
