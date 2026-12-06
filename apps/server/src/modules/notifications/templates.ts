import { formatDisplayDate, formatMoney, type NotificationEvent } from '@hms/shared';
import type { BookingDoc } from '@/modules/bookings/booking.model';

export interface RenderedMessage {
  subject: string;
  body: string;
  templateParams: string[];
}

type BookingLike = Pick<
  BookingDoc,
  'ref' | 'guest' | 'checkIn' | 'checkOut' | 'nights' | 'rooms' | 'pricing' | 'finance' | 'status' | 'source' | 'channel' | 'cancellation' | 'prepaymentRequired'
>;

function stayLine(b: BookingLike): string {
  const rooms = b.rooms.map((r) => r.categoryName).join(', ');
  return `${formatDisplayDate(b.checkIn)} → ${formatDisplayDate(b.checkOut)} (${b.nights} night${b.nights > 1 ? 's' : ''}), ${b.rooms.length} room${b.rooms.length > 1 ? 's' : ''}: ${rooms}`;
}

export function renderBookingMessage(
  event: NotificationEvent,
  b: BookingLike,
  ctx: { hotelName: string; webUrl: string; extra?: Record<string, string | number> },
): RenderedMessage {
  const link = `${ctx.webUrl}/booking/${b.ref}`;
  const total = formatMoney(b.pricing.grandTotal);
  const balance = formatMoney(b.finance.balanceDue);
  const name = b.guest.name;
  switch (event) {
    case 'BOOKING_CONFIRMED':
      return {
        subject: `Booking confirmed — ${b.ref} | ${ctx.hotelName}`,
        body: `Dear ${name},\n\nYour booking ${b.ref} at ${ctx.hotelName} is confirmed.\n${stayLine(b)}\nTotal: ${total}. Balance due: ${balance}.\n\nView your booking: ${link}\n\nWe look forward to welcoming you.`,
        templateParams: [name, b.ref, stayLine(b), total],
      };
    case 'BOOKING_PENDING':
      return {
        subject: `Booking received — ${b.ref} | ${ctx.hotelName}`,
        body: `Dear ${name},\n\nWe have received your booking request ${b.ref}. ${
          b.prepaymentRequired
            ? `We have your UPI payment of ${formatMoney(b.prepaymentRequired)}; your booking is confirmed as soon as we verify it.${
                b.prepaymentRequired < b.pricing.grandTotal ? ` The rest (${formatMoney(b.pricing.grandTotal - b.prepaymentRequired)}) is paid at the hotel.` : ''
              }`
            : 'Our team will confirm it shortly.'
        }\n${stayLine(b)}\nTotal: ${total}.\n\nView your booking: ${link}`,
        templateParams: [name, b.ref, stayLine(b), total],
      };
    case 'BOOKING_MODIFIED':
      return {
        subject: `Booking updated — ${b.ref} | ${ctx.hotelName}`,
        body: `Dear ${name},\n\nYour booking ${b.ref} has been updated.\n${stayLine(b)}\nNew total: ${total}. Balance due: ${balance}.\n\nView your booking: ${link}`,
        templateParams: [name, b.ref, stayLine(b), total],
      };
    case 'BOOKING_CANCELLED':
      return {
        subject: `Booking cancelled — ${b.ref} | ${ctx.hotelName}`,
        body: `Dear ${name},\n\nYour booking ${b.ref} (${stayLine(b)}) has been cancelled.${
          b.cancellation?.fee ? ` A cancellation charge of ${formatMoney(b.cancellation.fee)} applies.` : ''
        }${b.finance.refundDue ? ` A refund of ${formatMoney(b.finance.refundDue)} is due and will be processed by our team.` : ''}\n\nWe hope to host you another time.`,
        templateParams: [name, b.ref, stayLine(b), formatMoney(b.finance.refundDue)],
      };
    case 'CANCELLATION_REQUESTED':
      return {
        subject: `Cancellation request — ${b.ref}`,
        body: `${name} requested cancellation of ${b.ref} (${stayLine(b)}). Reason: ${b.cancellation?.requestReason ?? '—'}`,
        templateParams: [name, b.ref, stayLine(b), b.cancellation?.requestReason ?? ''],
      };
    case 'PAYMENT_RECEIVED':
      return {
        subject: `Payment received — ${b.ref} | ${ctx.hotelName}`,
        body: `Dear ${name},\n\nWe have received ${ctx.extra?.amount ?? ''} (${ctx.extra?.method ?? ''}) for booking ${b.ref}. Balance due: ${balance}.\n\nThank you.`,
        templateParams: [name, b.ref, String(ctx.extra?.amount ?? ''), balance],
      };
    case 'PAYMENT_SUBMITTED':
      return {
        subject: `UPI payment to verify — ${b.ref}`,
        body: `${name} submitted a UPI payment of ${ctx.extra?.amount ?? ''} (UTR ${ctx.extra?.reference ?? '—'}) for ${b.ref}. Verify it against the bank statement.`,
        templateParams: [name, b.ref, String(ctx.extra?.amount ?? ''), String(ctx.extra?.reference ?? '')],
      };
    case 'CHECKIN_REMINDER':
      return {
        subject: `See you soon — ${b.ref} | ${ctx.hotelName}`,
        body: `Dear ${name},\n\nA reminder of your upcoming stay at ${ctx.hotelName}: ${stayLine(b)}.\nBalance due at check-in: ${balance}.\n\nBooking details: ${link}`,
        templateParams: [name, b.ref, stayLine(b), balance],
      };
    case 'ADMIN_NEW_BOOKING':
      return {
        subject: `New ${b.source.toLowerCase()} booking ${b.ref}`,
        body: `New booking ${b.ref} from ${name} via ${b.channel === 'DIRECT' ? b.source : b.channel}: ${stayLine(b)}. Total ${total}.${
          b.prepaymentRequired
            ? ` Paid ${formatMoney(b.prepaymentRequired)} by UPI at checkout (${b.prepaymentRequired < b.pricing.grandTotal ? 'advance, rest at the hotel' : 'full amount'}) — verify it to confirm the booking.`
            : ''
        }`,
        templateParams: [b.ref, name, stayLine(b), total],
      };
    default:
      return { subject: `${event} — ${b.ref}`, body: `${event} for booking ${b.ref}.`, templateParams: [b.ref] };
  }
}
