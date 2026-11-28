import { z } from 'zod';
import { COLLECTION_BUCKETS, PAYMENT_METHODS, PAYMENT_STATUSES, PAYMENT_TYPES } from '@hms/shared';
import { csvList, dateOnly, defineModule, idParams, objectId, pagination, route } from '@/core/http';
import { changePaymentStatus, listPayments } from './payments.service';

export const paymentRoutes = defineModule({
  prefix: 'admin/payments',
  tag: 'Payments',
  routes: [
    route({
      method: 'get',
      path: '/',
      summary: 'Search payment transactions with bank/cash totals',
      permission: 'payments:read',
      query: z.object({
        from: dateOnly.optional(),
        to: dateOnly.optional(),
        status: csvList(z.enum(PAYMENT_STATUSES)).optional(),
        method: csvList(z.enum(PAYMENT_METHODS)).optional(),
        type: z.enum(PAYMENT_TYPES).optional(),
        collection: z.enum(COLLECTION_BUCKETS).optional(),
        bookingId: objectId.optional(),
        q: z.string().trim().max(100).optional(),
        ...pagination,
      }),
      handler: ({ query }) => listPayments(query),
    }),
    route({
      method: 'post',
      path: '/:id/verify',
      summary: 'Verify a guest-submitted UPI payment against the bank statement',
      permission: 'payments:verify',
      params: idParams,
      handler: ({ params, user }) => changePaymentStatus(params.id, 'verify', user),
    }),
    route({
      method: 'post',
      path: '/:id/reject',
      summary: 'Reject a guest-submitted payment that was not received',
      permission: 'payments:verify',
      params: idParams,
      body: z.object({ reason: z.string().trim().min(3).max(300) }),
      handler: ({ params, body, user }) => changePaymentStatus(params.id, 'reject', user, body.reason),
    }),
    route({
      method: 'post',
      path: '/:id/void',
      summary: 'Void a wrongly recorded transaction (it stays in the ledger as VOIDED)',
      permission: 'payments:refund',
      params: idParams,
      body: z.object({ reason: z.string().trim().min(3).max(300) }),
      handler: ({ params, body, user }) => changePaymentStatus(params.id, 'void', user, body.reason),
    }),
  ],
});
