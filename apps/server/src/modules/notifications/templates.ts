import { formatDisplayDate, formatMoney, type NotificationEvent } from '@hms/shared';
import type { BookingDoc } from '@/modules/bookings/booking.model';

export interface RenderedMessage {
  subject: string;
  body: string;
  /**
   * Ordered values for the WhatsApp template `hms_<event>` (body variables {{1}}, {{2}}…).
   * The approved templates must use exactly these variables — see docs/09-operations.md.
   */
  templateParams: string[];
}

type BookingLike = Pick<
  BookingDoc,
  'ref' | 'guest' | 'checkIn' | 'checkOut' | 'nights' | 'rooms' | 'pricing' | 'finance' | 'status' | 'source' | 'channel' | 'cancellation' | 'guarantee'
>;

export interface MessageContext {
  hotelName: string;
  webUrl: string;
  timezone: string;
  /** Guest link with a booking access token: opens the booking without a login. */
  manageUrl?: string;
  /** 'HH:MM' on arrival day after which unpaid pay-at-hotel bookings are released ('' = off). */
  arrivalReleaseTime?: string;
  extra?: Record<string, string | number>;
}

function stayLine(b: BookingLike): string {
  const rooms = b.rooms.map((r) => r.categoryName).join(', ');
  return `${formatDisplayDate(b.checkIn)} → ${formatDisplayDate(b.checkOut)} (${b.nights} night${b.nights > 1 ? 's' : ''}), ${b.rooms.length} room${b.rooms.length > 1 ? 's' : ''}: ${rooms}`;
}

function when(date: Date | undefined, timeZone: string): string {
  if (!date) return '';
  return new Intl.DateTimeFormat('en-IN', { timeZone, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(date);
}

function to12h(time: string): string {
  const [h, m] = time.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}

const withAction = (url: string, action: 'confirm' | 'cancel') => `${url}${url.includes('?') ? '&' : '?'}action=${action}`;

/** Unpaid pay-at-hotel bookings are held only until the release time on arrival day. */
function arrivalNote(b: BookingLike, ctx: MessageContext): string {
  const g = b.guarantee;
  if (g?.kind !== 'PAY_AT_HOTEL' || g.holdForArrival || !ctx.arrivalReleaseTime || b.finance.netPaid > 0) return '';
  return `Your room is held until ${to12h(ctx.arrivalReleaseTime)} on the arrival day — if you will arrive later, please let us know.`;
}

export function renderBookingMessage(event: NotificationEvent, b: BookingLike, ctx: MessageContext): RenderedMessage {
  const link = ctx.manageUrl ?? `${ctx.webUrl}/booking/${b.ref}`;
  const cancelLink = withAction(link, 'cancel');
  const total = formatMoney(b.pricing.grandTotal);
  const balance = formatMoney(b.finance.balanceDue);
  const name = b.guest.name;
  const g = b.guarantee;
  switch (event) {
    case 'BOOKING_CONFIRMED': {
      const note = arrivalNote(b, ctx);
      return {
        subject: `Booking confirmed — ${b.ref} | ${ctx.hotelName}`,
        body: `Dear ${name},\n\nYour booking ${b.ref} at ${ctx.hotelName} is confirmed.\n${stayLine(b)}\nTotal: ${total}. Balance due: ${balance}.\n${note ? `${note}\n` : ''}\nView your booking: ${link}\nCan't make it? Cancel here so the room can go to another guest: ${cancelLink}\n\nWe look forward to welcoming you.`,
        templateParams: [name, b.ref, stayLine(b), total, link],
      };
    }
    case 'BOOKING_PENDING': {
      let next = 'Our team will confirm it shortly.';
      if (g?.kind === 'ADVANCE') {
        next = `To confirm it, pay the advance of ${formatMoney(g.advanceAmount)} by UPI before ${when(g.deadline, ctx.timezone)} and submit the UPI reference. Unpaid bookings are released automatically.`;
      } else if (g?.kind === 'PAY_AT_HOTEL' && g.deadline) {
        next = `We will ask you to reconfirm from ${when(g.reconfirmFrom, ctx.timezone)}. Bookings not reconfirmed by ${when(g.deadline, ctx.timezone)} are released.`;
      }
      return {
        subject: `Booking received — ${b.ref} | ${ctx.hotelName}`,
        body: `Dear ${name},\n\nWe have received your booking ${b.ref}. ${next}\n${stayLine(b)}\nTotal: ${total}.\n\nView your booking: ${link}\nChange of plans? Cancel free of charge: ${cancelLink}`,
        templateParams: [name, b.ref, stayLine(b), total, next, link],
      };
    }
    case 'RECONFIRM_REQUEST': {
      const confirmLink = withAction(link, 'confirm');
      const deadline = when(g?.deadline, ctx.timezone);
      return {
        subject: `Please confirm your stay — ${b.ref} | ${ctx.hotelName}`,
        body: `Dear ${name},\n\nAre you still coming? Please confirm your pay-at-hotel booking ${b.ref} (${stayLine(b)}) before ${deadline}, or it will be released for other guests.\n\nYes, I'm coming: ${confirmLink}\nCancel (free): ${cancelLink}`,
        templateParams: [name, b.ref, stayLine(b), deadline, confirmLink],
      };
    }
    case 'BOOKING_RELEASED': {
      const reason =
        g?.released === 'ADVANCE_UNPAID'
          ? 'the advance payment was not received in time'
          : g?.released === 'NOT_RECONFIRMED'
            ? 'it was not reconfirmed in time'
            : `you had not checked in by ${ctx.arrivalReleaseTime ? to12h(ctx.arrivalReleaseTime) : 'the release time'} on the arrival day`;
      return {
        subject: `Booking released — ${b.ref} | ${ctx.hotelName}`,
        body: `Dear ${name},\n\nYour booking ${b.ref} (${stayLine(b)}) was released because ${reason}. No charge applies.\n\nIf you still need a room, please book again or contact us.`,
        templateParams: [name, b.ref, stayLine(b), reason],
      };
    }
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
    case 'CHECKIN_REMINDER': {
      const note = arrivalNote(b, ctx) || 'We look forward to welcoming you.';
      return {
        subject: `See you soon — ${b.ref} | ${ctx.hotelName}`,
        body: `Dear ${name},\n\nA reminder of your upcoming stay at ${ctx.hotelName}: ${stayLine(b)}.\nBalance due at check-in: ${balance}.\n${note}\n\nBooking details: ${link}\nCan't make it? Cancel here so the room can go to another guest: ${cancelLink}`,
        templateParams: [name, b.ref, stayLine(b), balance, note, link],
      };
    }
    case 'ADMIN_NEW_BOOKING':
      return {
        subject: `New ${b.source.toLowerCase()} booking ${b.ref}`,
        body: `New booking ${b.ref} from ${name} via ${b.channel === 'DIRECT' ? b.source : b.channel}: ${stayLine(b)}. Total ${total}.${
          g?.kind === 'ADVANCE'
            ? ` Awaiting UPI advance of ${formatMoney(g.advanceAmount)}.`
            : g?.kind === 'PAY_AT_HOTEL'
              ? ` Pay at hotel${g.phoneVerifiedAt ? ' (mobile verified)' : ''}.`
              : ''
        }`,
        templateParams: [b.ref, name, stayLine(b), total],
      };
    default:
      return { subject: `${event} — ${b.ref}`, body: `${event} for booking ${b.ref}.`, templateParams: [b.ref] };
  }
}
