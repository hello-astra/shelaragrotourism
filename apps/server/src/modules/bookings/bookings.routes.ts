import { z } from 'zod';
import { CHANNEL_CODES, GUEST_PAYMENT_METHODS, PAYMENT_METHODS, PAYMENT_STAGES, SALES_CHANNELS } from '@hms/shared';
import { notFound } from '@/core/errors';
import { dateOnly, defineModule, idParams, money, objectId, route } from '@/core/http';
import { AuditLog } from '@/modules/audit/audit.model';
import { genericWorkbook, toCsv } from '@/modules/finance/excel';
import { searchAvailability } from '@/modules/inventory/availability.service';
import { bookingPayments, recordPayment } from '@/modules/payments/payments.service';
import { buildQuote, toQuoteDTO } from '@/modules/pricing/pricing.service';
import { getSettings, hotelToday } from '@/modules/settings/settings.service';
import { bookingListQuery, BOOKING_EXPORT_COLUMNS, exportRows, listBookings } from './booking-query';
import { guestCancellationPreview, toStaffBooking } from './booking-utils';
import { Booking } from './booking.model';
import * as engine from './booking.service';
import { guaranteeState, guestNoShowCount } from './guarantee';

export const guestSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email().max(200).optional().or(z.literal('').transform(() => undefined)),
  phone: z.string().trim().regex(/^[+\d][\d\s-]{6,18}$/, 'Enter a valid phone number'),
  address: z.string().trim().max(300).optional(),
  city: z.string().trim().max(80).optional(),
  country: z.string().trim().max(80).optional(),
});

const lineSchema = z.object({
  categoryId: objectId,
  adults: z.number().int().min(1).max(10),
  children: z.number().int().min(0).max(10).default(0),
  nightlyRate: money.nullable().optional(),
  roomId: objectId.nullable().optional(),
});

const manualDiscount = z
  .object({ kind: z.enum(['PERCENT', 'AMOUNT']), value: z.number().min(0), reason: z.string().trim().max(120).optional() })
  .refine((d) => d.kind !== 'PERCENT' || d.value <= 100, 'Percent discounts cannot exceed 100');

const paymentBody = z.object({
  method: z.enum(PAYMENT_METHODS),
  amount: z.number().int().positive(),
  reference: z.string().trim().max(40).nullable().optional(),
  paidAt: z.string().max(40).nullable().optional(),
  stage: z.enum(PAYMENT_STAGES).nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
});

const version = { expectedVersion: z.number().int().min(0).nullable().optional() };
const lineParams = z.object({ id: objectId, lineId: objectId });

async function bookingDetail(id: string) {
  const booking = await Booking.findById(id).lean();
  if (!booking) throw notFound('Booking');
  const [payments, audit, settings, today, noShows] = await Promise.all([
    bookingPayments(id),
    AuditLog.find({ entityType: 'Booking', entityId: id }).sort({ at: -1 }).limit(200).lean(),
    getSettings(),
    hotelToday(),
    booking.source === 'OTA' ? Promise.resolve(0) : guestNoShowCount({ phoneKey: booking.phoneKey || undefined, email: booking.guest.email }),
  ]);
  return {
    booking: toStaffBooking(booking),
    payments,
    audit,
    cancellationPreview: guestCancellationPreview(booking, today, settings),
    policyFee: (await import('./booking-utils')).cancellationPolicyFee(booking, today, settings),
    guaranteeState: guaranteeState(booking, settings),
    // No-shows by the same phone or email, this booking included.
    guestHistory: { noShows },
  };
}

export const bookingRoutes = defineModule({
  prefix: 'admin/bookings',
  tag: 'Bookings',
  routes: [
    route({ method: 'get', path: '/', summary: 'Search bookings (server-side filters, pagination, totals)', permission: 'bookings:read', query: bookingListQuery, handler: ({ query }) => listBookings(query) }),
    route({
      method: 'get',
      path: '/export',
      summary: 'Export filtered bookings as CSV or Excel',
      permission: 'bookings:export',
      rateLimit: 'export',
      query: bookingListQuery.omit({ page: true, pageSize: true }).extend({ format: z.enum(['csv', 'xlsx']).default('xlsx') }),
      openapi: { produces: ['text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'] },
      handler: async ({ query, res }) => {
        const rows = await exportRows(query);
        const stamp = (await hotelToday()).replace(/-/g, '');
        if (query.format === 'csv') {
          res.setHeader('Content-Type', 'text/csv; charset=utf-8');
          res.setHeader('Content-Disposition', `attachment; filename="bookings-${stamp}.csv"`);
          res.send(toCsv(BOOKING_EXPORT_COLUMNS.map((c) => c.header), rows.map((r) => BOOKING_EXPORT_COLUMNS.map((c) => (r as Record<string, string | number>)[c.key]))));
          return;
        }
        const settings = await getSettings();
        const buffer = await genericWorkbook('Bookings', `${settings.hotel.name} — Bookings export`, BOOKING_EXPORT_COLUMNS, rows);
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="bookings-${stamp}.xlsx"`);
        res.send(buffer);
      },
    }),
    route({
      method: 'get',
      path: '/availability',
      summary: 'Staff availability search (all categories, all channels)',
      anyPermission: ['bookings:create', 'bookings:update'],
      query: z.object({
        checkIn: dateOnly,
        checkOut: dateOnly,
        adults: z.coerce.number().int().min(1).max(40).default(2),
        children: z.coerce.number().int().min(0).max(20).default(0),
        rooms: z.coerce.number().int().min(1).max(20).default(1),
        channel: z.enum(SALES_CHANNELS).default('ADMIN'),
      }),
      handler: ({ query }) => searchAvailability({ ...query, staff: true }),
    }),
    route({
      method: 'post',
      path: '/quote',
      summary: 'Price a prospective booking',
      anyPermission: ['bookings:create', 'bookings:update'],
      body: z.object({
        checkIn: dateOnly,
        checkOut: dateOnly,
        rooms: z.array(lineSchema).min(1).max(20),
        source: z.enum(['ADMIN', 'OTA']).default('ADMIN'),
        couponCode: z.string().trim().max(30).nullable().optional(),
        manualDiscount: manualDiscount.nullable().optional(),
      }),
      handler: async ({ body }) =>
        toQuoteDTO(
          await buildQuote({
            checkIn: body.checkIn,
            checkOut: body.checkOut,
            lines: body.rooms,
            channel: body.source === 'OTA' ? 'OTA' : 'ADMIN',
            couponCode: body.couponCode,
            manualDiscount: body.manualDiscount,
            skipPromotions: body.source === 'OTA',
          }),
        ),
    }),
    route({
      method: 'post',
      path: '/',
      summary: 'Create a booking manually (walk-in, phone, or an OTA booking received elsewhere)',
      permission: 'bookings:create',
      idempotency: 'required',
      body: z.object({
        checkIn: dateOnly,
        checkOut: dateOnly,
        rooms: z.array(lineSchema).min(1).max(20),
        guest: guestSchema,
        source: z.enum(['ADMIN', 'OTA']).default('ADMIN'),
        channel: z.enum(CHANNEL_CODES).optional(),
        otaReservationId: z.string().trim().max(60).optional(),
        otaCommission: z.object({ amount: money.default(0), percent: z.number().min(0).max(50).nullable().optional(), note: z.string().max(200).optional() }).nullable().optional(),
        status: z.enum(['PENDING', 'CONFIRMED']).default('CONFIRMED'),
        couponCode: z.string().trim().max(30).nullable().optional(),
        manualDiscount: manualDiscount.nullable().optional(),
        specialRequests: z.string().trim().max(1000).nullable().optional(),
        remark: z.string().trim().max(2000).nullable().optional(),
        preferredPaymentMethod: z.enum(PAYMENT_METHODS).nullable().optional(),
        initialPayment: paymentBody.nullable().optional(),
      }),
      status: 201,
      handler: async ({ body, user, req }) => {
        const booking = await engine.createBooking(
          {
            source: body.source,
            channel: body.source === 'OTA' ? (body.channel && body.channel !== 'DIRECT' ? body.channel : 'OTHER_OTA') : 'DIRECT',
            createdVia: 'STAFF',
            checkIn: body.checkIn,
            checkOut: body.checkOut,
            lines: body.rooms,
            guest: body.guest,
            status: body.status,
            couponCode: body.couponCode,
            manualDiscount: body.manualDiscount,
            specialRequests: body.specialRequests,
            remark: body.remark,
            preferredPaymentMethod: body.preferredPaymentMethod,
            channelRef: body.source === 'OTA' && body.otaReservationId ? { otaReservationId: body.otaReservationId } : undefined,
            otaCommission: body.otaCommission,
            initialPayment: body.initialPayment,
            idempotencyKey: `staff:${req.header('Idempotency-Key')}`,
          },
          user,
        );
        return toStaffBooking(booking);
      },
    }),
    route({ method: 'get', path: '/:id', summary: 'Booking detail with payments and audit timeline', permission: 'bookings:read', params: idParams, handler: ({ params }) => bookingDetail(params.id) }),
    route({
      method: 'get',
      path: '/:id/invoice',
      summary: 'Invoice data for printing',
      permission: 'bookings:read',
      params: idParams,
      handler: async ({ params }) => {
        const booking = await Booking.findById(params.id).lean();
        if (!booking) throw notFound('Booking');
        const [payments, settings] = await Promise.all([bookingPayments(params.id), getSettings()]);
        return {
          booking: toStaffBooking(booking),
          payments: payments.filter((p) => p.status === 'VERIFIED'),
          hotel: settings.hotel,
          tax: settings.tax,
          cashHolderLabel: settings.finance.cashHolderLabel,
          issuedAt: new Date().toISOString(),
        };
      },
    }),
    route({
      method: 'patch',
      path: '/:id/guest',
      summary: 'Update guest details, special requests or preferred payment method',
      permission: 'bookings:update',
      params: idParams,
      body: z.object({ guest: guestSchema.partial().optional(), specialRequests: z.string().trim().max(1000).nullable().optional(), preferredPaymentMethod: z.enum(PAYMENT_METHODS).nullable().optional(), ...version }),
      handler: ({ params, body, user }) => engine.updateGuest(params.id, body, user),
    }),
    route({
      method: 'post',
      path: '/:id/dates',
      summary: 'Change check-in / check-out dates',
      permission: 'bookings:update',
      params: idParams,
      body: z.object({ checkIn: dateOnly, checkOut: dateOnly, ...version }),
      handler: ({ params, body, user }) => engine.changeDates(params.id, body, user),
    }),
    route({
      method: 'post',
      path: '/:id/rooms',
      summary: 'Add a room to the booking',
      permission: 'bookings:update',
      params: idParams,
      body: lineSchema.extend(version),
      handler: ({ params, body, user }) => engine.addRoom(params.id, body, user),
    }),
    route({
      method: 'delete',
      path: '/:id/rooms/:lineId',
      summary: 'Remove a room from the booking',
      permission: 'bookings:update',
      params: lineParams,
      query: z.object({ expectedVersion: z.coerce.number().int().optional() }),
      handler: ({ params, query, user }) => engine.removeRoom(params.id, params.lineId, user, query.expectedVersion),
    }),
    route({
      method: 'post',
      path: '/:id/rooms/:lineId/assign',
      summary: 'Assign, move or un-assign the physical room of a line',
      permission: 'bookings:update',
      params: lineParams,
      body: z.object({ roomId: objectId.nullable(), keepRate: z.boolean().default(true), ...version }),
      handler: ({ params, body, user }) => engine.assignRoom(params.id, params.lineId, body, user),
    }),
    route({
      method: 'patch',
      path: '/:id/rooms/:lineId/occupancy',
      summary: 'Change adults/children of a room line',
      permission: 'bookings:update',
      params: lineParams,
      body: z.object({ adults: z.number().int().min(1).max(10), children: z.number().int().min(0).max(10), ...version }),
      handler: ({ params, body, user }) => engine.updateOccupancy(params.id, params.lineId, body, user),
    }),
    route({
      method: 'patch',
      path: '/:id/pricing',
      summary: 'Override nightly rates, set a manual discount or OTA commission',
      permission: 'bookings:update',
      params: idParams,
      body: z.object({
        manualDiscount: manualDiscount.nullable().optional(),
        lineRates: z.array(z.object({ lineId: objectId, nightlyRate: money })).max(20).optional(),
        otaCommission: z.object({ amount: money.default(0), percent: z.number().min(0).max(50).nullable().optional(), note: z.string().max(200).optional() }).nullable().optional(),
        ...version,
      }),
      handler: ({ params, body, user }) => engine.updatePricing(params.id, body, user),
    }),
    route({
      method: 'post',
      path: '/:id/status',
      summary: 'Confirm, check in, check out or mark no-show',
      permission: 'bookings:status',
      params: idParams,
      body: z.object({ action: z.enum(['confirm', 'check-in', 'check-out', 'no-show']), noShowFee: money.nullable().optional(), ...version }),
      handler: ({ params, body, user }) => engine.transitionStatus(params.id, body.action, user, body),
    }),
    route({
      method: 'post',
      path: '/:id/hold-for-arrival',
      summary: 'Keep (or stop keeping) an unpaid website booking for a late arrival: no automatic release',
      permission: 'bookings:status',
      params: idParams,
      body: z.object({ hold: z.boolean(), ...version }),
      handler: ({ params, body, user }) => engine.setHoldForArrival(params.id, body, user),
    }),
    route({
      method: 'post',
      path: '/:id/cancel',
      summary: 'Cancel the booking (policy fee by default; override with fee or feePercent)',
      permission: 'bookings:cancel',
      params: idParams,
      body: z.object({ reason: z.string().trim().min(3).max(500), fee: money.nullable().optional(), feePercent: z.number().min(0).max(100).nullable().optional(), ...version }),
      handler: ({ params, body, user }) => engine.cancelBooking(params.id, body, user),
    }),
    route({
      method: 'post',
      path: '/:id/cancellation-request/decision',
      summary: 'Approve or reject a guest cancellation request',
      permission: 'bookings:cancel',
      params: idParams,
      body: z.object({ approve: z.boolean(), note: z.string().trim().max(500).nullable().optional(), fee: money.nullable().optional(), ...version }),
      handler: ({ params, body, user }) => engine.decideCancellationRequest(params.id, body, user),
    }),
    route({
      method: 'post',
      path: '/:id/remarks',
      summary: 'Add an internal remark',
      permission: 'bookings:update',
      params: idParams,
      body: z.object({ text: z.string().trim().min(1).max(2000) }),
      handler: async ({ params, body, user }) => toStaffBooking(await engine.addRemark(params.id, body.text, user)),
    }),
    route({ method: 'get', path: '/:id/payments', summary: 'Payment ledger of a booking', permission: 'payments:read', params: idParams, handler: ({ params }) => bookingPayments(params.id) }),
    route({
      method: 'post',
      path: '/:id/payments',
      summary: 'Record a payment received (cash, UPI or bank transfer)',
      permission: 'payments:record',
      idempotency: 'required',
      params: idParams,
      body: paymentBody,
      status: 201,
      handler: ({ params, body, user, req }) => recordPayment(params.id, { ...body, type: 'PAYMENT' }, user, `staff:${req.header('Idempotency-Key')}`),
    }),
    route({
      method: 'post',
      path: '/:id/refunds',
      summary: 'Record a refund paid back to the guest',
      permission: 'payments:refund',
      idempotency: 'required',
      params: idParams,
      body: paymentBody.omit({ stage: true }),
      status: 201,
      handler: ({ params, body, user, req }) => recordPayment(params.id, { ...body, type: 'REFUND' }, user, `staff-refund:${req.header('Idempotency-Key')}`),
    }),
  ],
});

export { GUEST_PAYMENT_METHODS };
