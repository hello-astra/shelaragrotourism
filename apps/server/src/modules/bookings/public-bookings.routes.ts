import type { Request } from 'express';
import { z } from 'zod';
import { GUEST_PAYMENT_METHODS } from '@hms/shared';
import type { Actor, AuthenticatedActor } from '@/core/context';
import { notFound } from '@/core/errors';
import { dateOnly, defineModule, money, objectId, route } from '@/core/http';
import { signPurposeToken, verifyPurposeToken } from '@/modules/auth/tokens';
import { availabilityCalendar, searchAvailability } from '@/modules/inventory/availability.service';
import { bookingPayments, submitGuestUpiPayment } from '@/modules/payments/payments.service';
import { buildQuote, normaliseGuestKey, toQuoteDTO } from '@/modules/pricing/pricing.service';
import { getCategory } from '@/modules/rooms/rooms.service';
import { getSettings, hotelToday } from '@/modules/settings/settings.service';
import { guestCancellationPreview, toGuestBooking } from './booking-utils';
import { Booking, type BookingDoc } from './booking.model';
import { createBooking, reconfirmBooking, requestCancellation } from './booking.service';
import { guestSchema } from './bookings.routes';
import { guaranteePolicyLines, guaranteeState } from './guarantee';
import { createHold, getHold, releaseHold } from './holds.service';
import { confirmPhoneVerification, startPhoneVerification, verifiedPhoneAt } from './phone-verification';

const roomRequest = z.object({
  categoryId: objectId,
  adults: z.number().int().min(1).max(10),
  children: z.number().int().min(0).max(10).default(0),
});

/** Booking access token returned after checkout / lookup (kept in the browser session). */
const BOOKING_TOKEN_TTL = 24 * 3600;

function guestActor(booking: Pick<BookingDoc, 'guest'>, actor: AuthenticatedActor | null, ip: string): Actor {
  return actor ? { ...actor, type: actor.isStaff ? 'USER' : 'GUEST' } : { type: 'GUEST', name: booking.guest.name, ip };
}

/** A guest may act on a booking they own (signed in) or hold a booking access token for. */
async function accessibleBooking(ref: string, req: Request, actor: AuthenticatedActor | null) {
  const booking = await Booking.findOne({ ref: ref.toUpperCase() }).lean();
  if (!booking) throw notFound('Booking');
  if (actor && booking.userId && String(booking.userId) === actor.userId) return booking;
  const token = req.header('X-Booking-Token');
  if (token) {
    const claims = verifyPurposeToken(token, 'booking');
    if (claims.sub === String(booking._id)) return booking;
  }
  throw notFound('Booking');
}

async function guestView(booking: BookingDoc) {
  const [settings, today, payments] = await Promise.all([getSettings(), hotelToday(), bookingPayments(String(booking._id))]);
  return {
    ...toGuestBooking(booking),
    payments: payments
      .filter((p) => p.status !== 'REJECTED' && p.status !== 'VOIDED')
      .map((p) => ({ _id: p._id, type: p.type, method: p.method, amount: p.amount, reference: p.reference, paidAt: p.paidAt, status: p.status })),
    cancellationPreview: guestCancellationPreview(booking, today, settings),
    guaranteeState: guaranteeState(booking, settings),
    guaranteePolicy: booking.guarantee ? guaranteePolicyLines(settings) : [],
    upi: settings.payments.upiVpa ? { vpa: settings.payments.upiVpa, payeeName: settings.payments.upiPayeeName || settings.hotel.name } : null,
    cancellationPolicy: settings.cancellation.policyText,
  };
}

export const publicBookingRoutes = defineModule({
  prefix: 'public',
  tag: 'Public booking',
  description: 'Unauthenticated website endpoints: availability, quotes, holds and checkout',
  routes: [
    route({
      method: 'get',
      path: '/availability',
      summary: 'Live availability and stay prices per room category',
      query: z.object({
        checkIn: dateOnly,
        checkOut: dateOnly,
        adults: z.coerce.number().int().min(1).max(40).default(2),
        children: z.coerce.number().int().min(0).max(20).default(0),
        rooms: z.coerce.number().int().min(1).max(10).default(1),
        categoryId: objectId.optional(),
        minPrice: z.coerce.number().int().min(0).optional(),
        maxPrice: z.coerce.number().int().min(0).optional(),
      }),
      handler: ({ query }) => searchAvailability({ ...query, channel: 'WEBSITE' }),
    }),
    route({
      method: 'get',
      path: '/categories/:slug/calendar',
      summary: 'Per-date availability and price for one room category',
      params: z.object({ slug: z.string().max(80) }),
      query: z.object({ from: dateOnly, to: dateOnly }),
      handler: async ({ params, query }) => {
        const category = await getCategory(params.slug);
        if (!category.isActive) throw notFound('Room category');
        return availabilityCalendar(String(category._id), query.from, query.to, 'WEBSITE');
      },
    }),
    route({
      method: 'post',
      path: '/quote',
      summary: 'Price a stay (with optional coupon)',
      rateLimit: 'publicWrite',
      body: z.object({
        checkIn: dateOnly,
        checkOut: dateOnly,
        rooms: z.array(roomRequest).min(1).max(10),
        couponCode: z.string().trim().max(30).nullable().optional(),
        email: z.string().email().optional(),
        phone: z.string().max(20).optional(),
      }),
      handler: async ({ body }) =>
        toQuoteDTO(
          await buildQuote({
            checkIn: body.checkIn,
            checkOut: body.checkOut,
            lines: body.rooms,
            channel: 'WEBSITE',
            couponCode: body.couponCode,
            guestKey: normaliseGuestKey({ email: body.email, phone: body.phone }),
          }),
        ),
    }),
    route({
      method: 'post',
      path: '/holds',
      summary: 'Hold rooms for checkout (returns a hold token; expires automatically)',
      auth: 'optional',
      rateLimit: 'publicWrite',
      body: z.object({ checkIn: dateOnly, checkOut: dateOnly, rooms: z.array(roomRequest).min(1).max(10) }),
      status: 201,
      handler: ({ body, actor }) => createHold({ checkIn: body.checkIn, checkOut: body.checkOut, lines: body.rooms, userId: actor?.userId }),
    }),
    route({
      method: 'get',
      path: '/holds/:id',
      summary: 'Hold status (requires X-Hold-Token)',
      params: z.object({ id: objectId }),
      handler: ({ params, req }) => getHold(params.id, req.header('X-Hold-Token') ?? ''),
    }),
    route({
      method: 'delete',
      path: '/holds/:id',
      summary: 'Release a hold (requires X-Hold-Token)',
      params: z.object({ id: objectId }),
      handler: async ({ params, req }) => {
        await releaseHold(params.id, req.header('X-Hold-Token') ?? '');
      },
    }),
    route({
      method: 'post',
      path: '/phone-verifications',
      summary: 'Send a one-time code to a mobile number on WhatsApp (required for pay-at-hotel bookings)',
      rateLimit: 'otp',
      body: z.object({ phone: z.string().trim().regex(/^[+\d][\d\s-]{6,18}$/, 'Enter a valid phone number') }),
      status: 201,
      handler: ({ body, ip }) => startPhoneVerification(body.phone, ip),
    }),
    route({
      method: 'post',
      path: '/phone-verifications/:id/confirm',
      summary: 'Check a one-time code; returns a phone token for checkout and whether pay-at-hotel is available',
      rateLimit: 'otp',
      params: z.object({ id: objectId }),
      body: z.object({ code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code'), email: z.string().trim().email().max(200).optional().or(z.literal('')) }),
      handler: ({ params, body }) => confirmPhoneVerification(params.id, body.code, body.email || null),
    }),
    route({
      method: 'post',
      path: '/bookings',
      summary: 'Confirm a reservation from a hold (Idempotency-Key required)',
      auth: 'optional',
      rateLimit: 'publicWrite',
      idempotency: 'required',
      body: z.object({
        holdId: objectId,
        holdToken: z.string().min(10).max(100),
        checkIn: dateOnly,
        checkOut: dateOnly,
        rooms: z.array(roomRequest).min(1).max(10),
        guest: guestSchema,
        specialRequests: z.string().trim().max(1000).optional(),
        couponCode: z.string().trim().max(30).nullable().optional(),
        paymentMethod: z.enum(GUEST_PAYMENT_METHODS),
        /** From POST /phone-verifications/:id/confirm; required to pay at the hotel. */
        phoneToken: z.string().max(1000).nullable().optional(),
      }),
      status: 201,
      handler: async ({ body, actor, req, ip }) => {
        const booking = await createBooking(
          {
            source: 'WEBSITE',
            channel: 'DIRECT',
            createdVia: 'GUEST',
            checkIn: body.checkIn,
            checkOut: body.checkOut,
            lines: body.rooms,
            guest: body.guest,
            userId: actor && !actor.isStaff ? actor.userId : undefined,
            specialRequests: body.specialRequests,
            preferredPaymentMethod: body.paymentMethod,
            couponCode: body.couponCode,
            hold: { id: body.holdId, token: body.holdToken },
            idempotencyKey: `web:${req.header('Idempotency-Key')}`,
            guaranteeRequest: { method: body.paymentMethod, phoneVerifiedAt: verifiedPhoneAt(body.phoneToken, body.guest.phone) },
          },
          actor ?? { type: 'GUEST', name: body.guest.name, ip },
        );
        return {
          booking: await guestView(booking),
          bookingToken: signPurposeToken({ typ: 'booking', sub: String(booking._id), ref: booking.ref }, BOOKING_TOKEN_TTL),
        };
      },
    }),
    route({
      method: 'post',
      path: '/bookings/lookup',
      summary: 'Find a booking by reference and email or phone',
      rateLimit: 'auth',
      body: z.object({ ref: z.string().trim().toUpperCase().min(6).max(30), contact: z.string().trim().min(5).max(200) }),
      handler: async ({ body }) => {
        const booking = await Booking.findOne({ ref: body.ref }).lean();
        const contact = body.contact.toLowerCase();
        const digits = contact.replace(/\D/g, '');
        const matches =
          booking &&
          ((booking.guest.email && booking.guest.email === contact) ||
            (digits.length >= 10 && booking.guest.phone.replace(/\D/g, '').slice(-10) === digits.slice(-10)));
        if (!booking || !matches) throw notFound('Booking');
        return {
          booking: await guestView(booking),
          bookingToken: signPurposeToken({ typ: 'booking', sub: String(booking._id), ref: booking.ref }, BOOKING_TOKEN_TTL),
        };
      },
    }),
    route({
      method: 'get',
      path: '/bookings/:ref',
      summary: 'Guest view of a booking (owner or X-Booking-Token)',
      auth: 'optional',
      params: z.object({ ref: z.string().max(30) }),
      handler: async ({ params, req, actor }) => guestView(await accessibleBooking(params.ref, req, actor)),
    }),
    route({
      method: 'post',
      path: '/bookings/:ref/upi-payment',
      summary: 'Submit a UPI transaction reference for staff verification',
      auth: 'optional',
      rateLimit: 'publicWrite',
      params: z.object({ ref: z.string().max(30) }),
      body: z.object({ amount: money.refine((v) => v > 0, 'Amount must be positive'), reference: z.string().trim().min(6).max(40) }),
      status: 201,
      handler: async ({ params, body, req, actor, ip }) => {
        const booking = await accessibleBooking(params.ref, req, actor);
        await submitGuestUpiPayment(String(booking._id), body, guestActor(booking, actor, ip));
        return guestView((await Booking.findById(booking._id).lean())!);
      },
    }),
    route({
      method: 'post',
      path: '/bookings/:ref/reconfirm',
      summary: 'Guest confirms they are still coming (pay-at-hotel bookings made well ahead)',
      auth: 'optional',
      rateLimit: 'publicWrite',
      params: z.object({ ref: z.string().max(30) }),
      handler: async ({ params, req, actor, ip }) => {
        const booking = await accessibleBooking(params.ref, req, actor);
        const result = await reconfirmBooking(String(booking._id), guestActor(booking, actor, ip));
        return guestView(result.booking);
      },
    }),
    route({
      method: 'post',
      path: '/bookings/:ref/cancellation',
      summary: 'Cancel (or request cancellation of) a booking under the hotel policy',
      auth: 'optional',
      rateLimit: 'publicWrite',
      params: z.object({ ref: z.string().max(30) }),
      body: z.object({ reason: z.string().trim().max(500).default('') }),
      handler: async ({ params, body, req, actor, ip }) => {
        const booking = await accessibleBooking(params.ref, req, actor);
        const result = await requestCancellation(String(booking._id), body.reason, guestActor(booking, actor, ip));
        return guestView(result.booking);
      },
    }),
  ],
});

export const meRoutes = defineModule({
  prefix: 'me',
  tag: 'My account',
  routes: [
    route({
      method: 'get',
      path: '/bookings',
      summary: 'My bookings',
      auth: 'required',
      handler: async ({ user }) => {
        const bookings = await Booking.find({ userId: user.userId }).sort({ checkIn: -1 }).limit(200).lean();
        return bookings.map((b) => toGuestBooking(b));
      },
    }),
    route({
      method: 'get',
      path: '/bookings/:ref',
      summary: 'One of my bookings',
      auth: 'required',
      params: z.object({ ref: z.string().max(30) }),
      handler: async ({ params, req, user }) => guestView(await accessibleBooking(params.ref, req, user)),
    }),
  ],
});
