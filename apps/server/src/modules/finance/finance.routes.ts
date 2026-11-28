import { z } from 'zod';
import { addDays, BOOKING_SOURCES, BOOKING_STATUSES, CHANNEL_CODES, startOfMonth, startOfNextMonth } from '@hms/shared';
import { badRequest } from '@/core/errors';
import { boolQuery, csvList, dateOnly, defineModule, month, route } from '@/core/http';
import { getSettings, hotelToday } from '@/modules/settings/settings.service';
import { registerCsv, registerWorkbook, summaryWorkbook } from './excel';
import { bookingRegister, financialSummary, monthRangeFor } from './finance.service';

const registerQuery = z.object({
  month: month.optional(),
  from: dateOnly.optional(),
  to: dateOnly.optional(),
  includeCancelled: boolQuery.optional(),
  source: csvList(z.enum(BOOKING_SOURCES)).optional(),
  channel: csvList(z.enum(CHANNEL_CODES)).optional(),
  status: csvList(z.enum(BOOKING_STATUSES)).optional(),
  q: z.string().trim().max(100).optional(),
});

async function resolveRange(q: { month?: string; from?: string; to?: string }) {
  if (q.month) return { from: `${q.month}-01`, to: addDays(startOfNextMonth(`${q.month}-01`), -1) };
  if (q.from && q.to) return { from: q.from, to: q.to };
  if (q.from || q.to) throw badRequest('INVALID_RANGE', 'Provide both from and to, or a month');
  const today = await hotelToday();
  return { from: startOfMonth(today), to: addDays(startOfNextMonth(today), -1) };
}

const summaryQuery = z.object({ fromMonth: month.optional(), toMonth: month.optional(), year: z.coerce.number().int().min(2000).max(2100).optional() });

async function resolveMonths(q: z.infer<typeof summaryQuery>) {
  if (q.year) return { fromMonth: `${q.year}-01`, toMonth: `${q.year}-12` };
  if (q.fromMonth && q.toMonth) {
    if (q.fromMonth > q.toMonth) throw badRequest('INVALID_RANGE', 'fromMonth must not be after toMonth');
    return { fromMonth: q.fromMonth, toMonth: q.toMonth };
  }
  const today = await hotelToday();
  return { fromMonth: `${today.slice(0, 4)}-01`, toMonth: `${today.slice(0, 4)}-12` };
}

export const financeRoutes = defineModule({
  prefix: 'admin/finance',
  tag: 'Finance',
  description: 'Booking register (Excel replacement), monthly financial summary and exports',
  routes: [
    route({
      method: 'get',
      path: '/register',
      summary: 'Booking register for a month or date range (by check-in date)',
      permission: 'finance:read',
      query: registerQuery,
      handler: async ({ query }) => bookingRegister({ ...query, ...(await resolveRange(query)) }),
    }),
    route({
      method: 'get',
      path: '/register/export',
      summary: 'Download the register as Excel (with monthly summary sheet) or CSV',
      permission: 'finance:export',
      rateLimit: 'export',
      query: registerQuery.extend({ format: z.enum(['xlsx', 'csv']).default('xlsx') }),
      openapi: { produces: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/csv'] },
      handler: async ({ query, res }) => {
        const range = await resolveRange(query);
        const register = await bookingRegister({ ...query, ...range });
        const name = `register-${range.from}-to-${range.to}`;
        if (query.format === 'csv') {
          res.setHeader('Content-Type', 'text/csv; charset=utf-8');
          res.setHeader('Content-Disposition', `attachment; filename="${name}.csv"`);
          res.send(registerCsv(register));
          return;
        }
        const [settings, summary] = await Promise.all([getSettings(), financialSummary(monthRangeFor(range.from, range.to))]);
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="${name}.xlsx"`);
        res.send(await registerWorkbook(register, settings.hotel.name, summary));
      },
    }),
    route({
      method: 'get',
      path: '/summary',
      summary: 'Monthly financial summary (RNS, bank, room revenue, total revenue, cash) under the configured rules',
      permission: 'finance:read',
      query: summaryQuery,
      handler: async ({ query }) => financialSummary(await resolveMonths(query)),
    }),
    route({
      method: 'get',
      path: '/summary/export',
      summary: 'Download the monthly summary as Excel',
      permission: 'finance:export',
      rateLimit: 'export',
      query: summaryQuery,
      openapi: { produces: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'] },
      handler: async ({ query, res }) => {
        const months = await resolveMonths(query);
        const [settings, summary] = await Promise.all([getSettings(), financialSummary(months)]);
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="summary-${months.fromMonth}-to-${months.toMonth}.xlsx"`);
        res.send(await summaryWorkbook(summary, settings.hotel.name));
      },
    }),
  ],
});
