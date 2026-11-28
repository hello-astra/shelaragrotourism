import { z } from 'zod';
import { addDays, startOfMonth } from '@hms/shared';
import { dateOnly, defineModule, objectId, route } from '@/core/http';
import { hotelToday } from '@/modules/settings/settings.service';
import { categoryPerformance, collectionsSeries, kpis, occupancySeries, revenueSeries, sourceBreakdown } from './analytics.service';
import { dashboardOverview } from './dashboard.service';

const range = z.object({ from: dateOnly.optional(), to: dateOnly.optional() });

async function resolve(q: { from?: string; to?: string }) {
  const today = await hotelToday();
  return { from: q.from ?? startOfMonth(today), to: q.to ?? addDays(today, 0) };
}

export const analyticsRoutes = defineModule({
  prefix: 'admin',
  tag: 'Dashboard & analytics',
  routes: [
    route({
      method: 'get',
      path: '/dashboard',
      summary: 'Overview: KPIs, room status, arrivals/departures, revenue charts, recent activity',
      permission: 'dashboard:view',
      query: range,
      handler: ({ query }) => dashboardOverview(query),
    }),
    route({
      method: 'get',
      path: '/analytics/kpis',
      summary: 'Occupancy, ADR, RevPAR, revenue, cancellations and collections for a period',
      permission: 'analytics:read',
      query: range,
      handler: async ({ query }) => {
        const r = await resolve(query);
        return kpis(r.from, r.to);
      },
    }),
    route({
      method: 'get',
      path: '/analytics/revenue',
      summary: 'Revenue and room nights by day, week, month or year (stay-night basis)',
      permission: 'analytics:read',
      query: range.extend({ granularity: z.enum(['day', 'week', 'month', 'year']).default('day') }),
      handler: async ({ query }) => {
        const r = await resolve(query);
        return revenueSeries(r.from, r.to, query.granularity);
      },
    }),
    route({
      method: 'get',
      path: '/analytics/occupancy',
      summary: 'Daily occupancy',
      permission: 'analytics:read',
      query: range.extend({ categoryId: objectId.optional() }),
      handler: async ({ query }) => {
        const r = await resolve(query);
        return occupancySeries(r.from, r.to, query.categoryId);
      },
    }),
    route({
      method: 'get',
      path: '/analytics/sources',
      summary: 'Bookings, room nights and revenue by source and channel (direct vs OTA)',
      permission: 'analytics:read',
      query: range,
      handler: async ({ query }) => {
        const r = await resolve(query);
        return sourceBreakdown(r.from, r.to);
      },
    }),
    route({
      method: 'get',
      path: '/analytics/categories',
      summary: 'Room category performance',
      permission: 'analytics:read',
      query: range,
      handler: async ({ query }) => {
        const r = await resolve(query);
        return categoryPerformance(r.from, r.to);
      },
    }),
    route({
      method: 'get',
      path: '/analytics/collections',
      summary: 'Bank vs cash and advance vs remaining collections over time',
      permission: 'analytics:read',
      query: range.extend({ granularity: z.enum(['day', 'week', 'month']).default('day') }),
      handler: async ({ query }) => {
        const r = await resolve(query);
        return collectionsSeries(r.from, r.to, query.granularity);
      },
    }),
  ],
});
