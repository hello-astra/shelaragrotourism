import { Types, type ClientSession } from 'mongoose';
import { parseDateOnly, type NotificationChannel, type NotificationEvent } from '@hms/shared';
import { env } from '@/config/env';
import { logger } from '@/core/logger';
import { enqueue, registerJobHandler } from '@/jobs/queue';
import { publish } from '@/realtime/events';
import { signPurposeToken } from '@/modules/auth/tokens';
import type { BookingDoc } from '@/modules/bookings/booking.model';
import { getSettings } from '@/modules/settings/settings.service';
import { Notification } from './notification.model';
import { providers } from './providers';
import { renderBookingMessage } from './templates';

export interface OutboxItem {
  event: NotificationEvent;
  channel: NotificationChannel;
  audience: 'GUEST' | 'STAFF';
  to?: string;
  subject?: string;
  body: string;
  data?: Record<string, unknown>;
  bookingId?: Types.ObjectId;
  dedupeKey: string;
  sendAfter?: Date;
}

/** Inserts outbox rows (idempotent on dedupeKey) — call inside the business transaction. */
export async function addToOutbox(session: ClientSession | undefined, items: OutboxItem[]): Promise<string[]> {
  const ids: string[] = [];
  for (const item of items) {
    const res = await Notification.findOneAndUpdate(
      { dedupeKey: item.dedupeKey },
      {
        $setOnInsert: {
          ...item,
          status: item.channel === 'IN_APP' ? 'SENT' : 'PENDING',
          attempts: 0,
          sendAfter: item.sendAfter ?? new Date(),
          ...(item.channel === 'IN_APP' ? { sentAt: new Date() } : {}),
        },
      },
      { upsert: true, new: true, session, projection: { _id: 1 } },
    ).lean();
    if (res) ids.push(String(res._id));
  }
  return ids;
}

const GUEST_EVENTS: NotificationEvent[] = [
  'BOOKING_CONFIRMED',
  'BOOKING_PENDING',
  'BOOKING_MODIFIED',
  'BOOKING_CANCELLED',
  'PAYMENT_RECEIVED',
  'CHECKIN_REMINDER',
  'RECONFIRM_REQUEST',
  'BOOKING_RELEASED',
];
const STAFF_EVENTS: NotificationEvent[] = ['ADMIN_NEW_BOOKING', 'CANCELLATION_REQUESTED', 'PAYMENT_SUBMITTED', 'BOOKING_CANCELLED', 'BOOKING_RELEASED'];

/** Link that opens the booking for the guest without signing in (valid until a week after check-out). */
function manageUrl(booking: Pick<BookingDoc, '_id' | 'ref' | 'checkOut'>): string {
  const validUntil = parseDateOnly(booking.checkOut).getTime() + 7 * 86_400_000;
  const ttlSeconds = Math.max(86_400, Math.round((validUntil - Date.now()) / 1000));
  const token = signPurposeToken({ typ: 'booking', sub: String(booking._id), ref: booking.ref }, ttlSeconds);
  return `${env.WEB_URL}/booking/${booking.ref}?t=${encodeURIComponent(token)}`;
}

/**
 * Builds the guest (email + WhatsApp) and staff (in-app + email/WhatsApp to configured
 * staff contacts) messages for a booking event and writes them to the outbox.
 */
export async function notifyBookingEvent(
  session: ClientSession | undefined,
  booking: Pick<
    BookingDoc,
    '_id' | 'ref' | 'guest' | 'checkIn' | 'checkOut' | 'nights' | 'rooms' | 'pricing' | 'finance' | 'status' | 'source' | 'channel' | 'cancellation' | 'guarantee'
  > & { version?: number },
  event: NotificationEvent,
  opts: { dedupeSuffix?: string; extra?: Record<string, string | number>; guest?: boolean; staff?: boolean } = {},
): Promise<string[]> {
  const settings = await getSettings();
  const suffix = opts.dedupeSuffix ?? String(booking.version ?? Date.now());
  const toGuest = opts.guest ?? GUEST_EVENTS.includes(event);
  const msg = renderBookingMessage(event, booking, {
    hotelName: settings.hotel.name,
    webUrl: env.WEB_URL,
    timezone: settings.hotel.timezone,
    arrivalReleaseTime: settings.guarantee.arrivalReleaseTime,
    manageUrl: toGuest && booking.source !== 'OTA' ? manageUrl(booking) : undefined,
    extra: opts.extra,
  });
  const items: OutboxItem[] = [];
  const base = { event, bookingId: booking._id, subject: msg.subject, body: msg.body, data: { ref: booking.ref, templateParams: msg.templateParams } };

  // OTA guests are contacted by the OTA; their contact details are often masked relay addresses.
  if (toGuest && booking.source !== 'OTA') {
    if (booking.guest.email) {
      items.push({ ...base, channel: 'EMAIL', audience: 'GUEST', to: booking.guest.email, dedupeKey: `${event}:${booking._id}:${suffix}:email` });
    }
    if (booking.guest.phone) {
      items.push({ ...base, channel: 'WHATSAPP', audience: 'GUEST', to: booking.guest.phone, dedupeKey: `${event}:${booking._id}:${suffix}:wa` });
    }
  }
  const toStaff = opts.staff ?? STAFF_EVENTS.includes(event);
  if (toStaff) {
    items.push({ ...base, channel: 'IN_APP', audience: 'STAFF', dedupeKey: `${event}:${booking._id}:${suffix}:staff` });
    settings.notifications.staffEmails.forEach((to, i) =>
      items.push({ ...base, channel: 'EMAIL', audience: 'STAFF', to, dedupeKey: `${event}:${booking._id}:${suffix}:staff-email-${i}` }),
    );
    settings.notifications.staffWhatsApp.forEach((to, i) =>
      items.push({ ...base, channel: 'WHATSAPP', audience: 'STAFF', to, dedupeKey: `${event}:${booking._id}:${suffix}:staff-wa-${i}` }),
    );
  }
  return addToOutbox(session, items);
}

/** Staff-only alert not tied to a booking (e.g. channel sync failure, new enquiry). */
export async function notifyStaff(event: NotificationEvent, subject: string, body: string, dedupeKey: string, data?: Record<string, unknown>): Promise<void> {
  const settings = await getSettings();
  const items: OutboxItem[] = [{ event, channel: 'IN_APP', audience: 'STAFF', subject, body, data, dedupeKey: `${dedupeKey}:staff` }];
  settings.notifications.staffEmails.forEach((to, i) =>
    items.push({ event, channel: 'EMAIL', audience: 'STAFF', to, subject, body, data, dedupeKey: `${dedupeKey}:staff-email-${i}` }),
  );
  const ids = await addToOutbox(undefined, items);
  await dispatchSoon(ids);
}

/** After commit: schedule delivery and announce in-app notifications. */
export async function dispatchSoon(ids: string[]): Promise<void> {
  for (const id of ids) {
    await enqueue('notifications', 'dispatch', { id }, { jobId: `notify:${id}`, attempts: 5, backoffMs: 30_000 });
    publish({ type: 'notification.created', notificationId: id, audience: 'STAFF' });
  }
}

const MAX_ATTEMPTS = 5;

export async function dispatchNotification(id: string): Promise<void> {
  const n = await Notification.findOneAndUpdate(
    { _id: new Types.ObjectId(id), status: 'PENDING', sendAfter: { $lte: new Date() } },
    { $inc: { attempts: 1 } },
    { new: true },
  ).lean();
  if (!n || n.channel === 'IN_APP') return;
  const provider = providers[n.channel];
  try {
    const result = await provider.send({
      to: n.to ?? '',
      subject: n.subject,
      body: n.body,
      event: n.event,
      templateParams: (n.data?.templateParams as string[] | undefined) ?? [],
    });
    await Notification.updateOne(
      { _id: n._id },
      result.status === 'SENT'
        ? { $set: { status: 'SENT', sentAt: new Date() }, $unset: { lastError: 1 } }
        : { $set: { status: 'SKIPPED', lastError: result.reason } },
    );
  } catch (err) {
    const message = (err as Error).message;
    const failed = n.attempts >= MAX_ATTEMPTS;
    await Notification.updateOne(
      { _id: n._id },
      { $set: { status: failed ? 'FAILED' : 'PENDING', lastError: message, sendAfter: new Date(Date.now() + 60_000 * n.attempts) } },
    );
    logger.warn({ id, channel: n.channel, attempts: n.attempts, err: message }, 'notification delivery failed');
    if (!failed) throw err;
  }
}

/** Re-drives PENDING rows whose time has come (covers crashes between commit and enqueue). */
export async function sweepOutbox(): Promise<number> {
  const due = await Notification.find({ status: 'PENDING', sendAfter: { $lte: new Date() } }, { _id: 1 }).limit(200).lean();
  for (const n of due) await enqueue('notifications', 'dispatch', { id: String(n._id) }, { jobId: `notify:${n._id}` });
  return due.length;
}

export async function retryNotification(id: string): Promise<void> {
  await Notification.updateOne({ _id: new Types.ObjectId(id), status: { $in: ['FAILED', 'SKIPPED'] } }, { $set: { status: 'PENDING', sendAfter: new Date(), attempts: 0 } });
  await enqueue('notifications', 'dispatch', { id }, { jobId: `notify:${id}:retry:${Date.now()}` });
}

registerJobHandler<{ id: string }>('notifications', 'dispatch', (data) => dispatchNotification(data.id));
registerJobHandler('notifications', 'sweep', async () => {
  await sweepOutbox();
});
