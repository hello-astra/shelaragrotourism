import { z } from 'zod';
import { addDays, SALES_CHANNELS } from '@hms/shared';
import { badRequest } from '@/core/errors';
import { csvList, dateOnly, defineModule, objectId, route } from '@/core/http';
import { publish } from '@/realtime/events';
import { hotelToday } from '@/modules/settings/settings.service';
import { inventoryGrid } from './availability.service';
import { reconcileInventory, setRestrictions } from './inventory.service';

export const inventoryRoutes = defineModule({
  prefix: 'admin/inventory',
  tag: 'Inventory',
  routes: [
    route({
      method: 'get',
      path: '/grid',
      summary: 'Category × date availability, restrictions and resolved rates',
      anyPermission: ['inventory:read', 'pricing:read'],
      query: z.object({ from: dateOnly.optional(), to: dateOnly.optional(), channel: z.enum(SALES_CHANNELS).default('WEBSITE') }),
      handler: async ({ query }) => {
        const from = query.from ?? (await hotelToday());
        return inventoryGrid(from, query.to ?? addDays(from, 13), query.channel);
      },
    }),
    route({
      method: 'put',
      path: '/restrictions',
      summary: 'Set stop-sell, closed-to-arrival/departure and min/max stay for a date range',
      permission: 'inventory:manage',
      body: z
        .object({
          categoryIds: z.array(objectId).min(1),
          from: dateOnly,
          to: dateOnly,
          daysOfWeek: z.array(z.number().int().min(0).max(6)).optional(),
          stopSell: z.boolean().optional(),
          closedToArrival: z.boolean().optional(),
          closedToDeparture: z.boolean().optional(),
          minStay: z.number().int().min(1).max(30).nullable().optional(),
          maxStay: z.number().int().min(1).max(90).nullable().optional(),
        })
        .refine((b) => b.from <= b.to, 'from must not be after to'),
      handler: async ({ body }) => {
        const { categoryIds, from, to, daysOfWeek, ...patch } = body;
        if (!Object.keys(patch).length) throw badRequest('NO_CHANGES', 'Nothing to update');
        const updated = await setRestrictions(categoryIds, from, to, patch, daysOfWeek);
        publish({ type: 'inventory.changed', categoryIds, from, to: addDays(to, 1), reason: 'restrictions' });
        return { updated };
      },
    }),
    route({
      method: 'get',
      path: '/reconcile',
      summary: 'Compare stored inventory counters with bookings, holds, blocks and rooms (read-only)',
      permission: 'inventory:manage',
      query: z.object({ from: dateOnly.optional(), to: dateOnly.optional() }),
      handler: async ({ query }) => {
        const today = await hotelToday();
        const from = query.from ?? today;
        const to = query.to ?? addDays(from, 365);
        const issues = await reconcileInventory(from, addDays(to, 1), { checkTotalsFrom: today });
        return { from, to, issues: issues.slice(0, 500), count: issues.length, repaired: false };
      },
    }),
    route({
      method: 'post',
      path: '/reconcile/repair',
      summary: 'Rewrite drifted inventory counters from bookings, holds, blocks and rooms',
      permission: 'inventory:manage',
      body: z.object({ from: dateOnly.optional(), to: dateOnly.optional() }),
      handler: async ({ body, user }) => {
        const today = await hotelToday();
        const from = body.from ?? today;
        const to = body.to ?? addDays(from, 365);
        const issues = await reconcileInventory(from, addDays(to, 1), { repair: true, checkTotalsFrom: today });
        if (issues.length) {
          const { writeAudit } = await import('@/modules/audit/audit.service');
          await writeAudit({ actor: user, action: 'inventory.repaired', entityType: 'Inventory', entityId: `${from}..${to}`, summary: `Repaired ${issues.length} inventory counter(s)`, meta: { sample: issues.slice(0, 20) } });
          publish({ type: 'inventory.changed', categoryIds: [...new Set(issues.map((i) => i.categoryId))], from, to: addDays(to, 1), reason: 'repair' });
        }
        return { from, to, issues: issues.slice(0, 500), count: issues.length, repaired: true };
      },
    }),
    route({
      method: 'get',
      path: '/categories-summary',
      summary: 'Lightweight category list for filters',
      staffOnly: true,
      query: z.object({ ids: csvList(objectId).optional() }),
      handler: async () => {
        const { RoomCategory } = await import('@/modules/rooms/rooms.models');
        return RoomCategory.find({}, { name: 1, isActive: 1 }).sort({ sortOrder: 1, name: 1 }).lean();
      },
    }),
  ],
});
