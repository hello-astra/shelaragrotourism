import { addDays, dateInTimeZone } from '@hms/shared';
import { SYSTEM_ACTOR } from '@/core/context';
import { logger } from '@/core/logger';
import { Booking } from '@/modules/bookings/booking.model';
import { expirePendingBookings, releaseNoArrivals, releaseUnsecuredBookings } from '@/modules/bookings/booking.service';
import { backfillPhoneKeys, sendReconfirmationRequests } from '@/modules/bookings/guarantee';
import { expireHolds } from '@/modules/bookings/holds.service';
import { ensureInventoryDays, reconcileInventory } from '@/modules/inventory/inventory.service';
import { dispatchSoon, notifyBookingEvent, notifyStaff } from '@/modules/notifications/notifications.service';
import { RoomCategory } from '@/modules/rooms/rooms.models';
import { getSettings, hotelToday } from '@/modules/settings/settings.service';
import { registerJobHandler, type RecurringJob } from './queue';

export async function materialiseInventoryHorizon(): Promise<void> {
  const settings = await getSettings();
  const today = await hotelToday();
  const categories = await RoomCategory.find({}, { _id: 1 }).lean();
  await ensureInventoryDays(
    categories.map((c) => c._id),
    today,
    addDays(today, settings.booking.inventoryHorizonDays),
  );
}

export async function sendCheckInReminders(force = false): Promise<number> {
  const settings = await getSettings();
  const now = new Date();
  const localHour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: settings.hotel.timezone, hour: '2-digit', hour12: false }).format(now));
  if (!force && localHour !== settings.notifications.reminderHour) return 0;
  const target = addDays(dateInTimeZone(now, settings.hotel.timezone), settings.notifications.reminderDaysBefore);
  const bookings = await Booking.find({ checkIn: target, status: { $in: ['CONFIRMED', 'PENDING'] }, source: { $ne: 'OTA' } }).lean();
  let ids: string[] = [];
  for (const b of bookings) {
    ids = ids.concat(await notifyBookingEvent(undefined, b, 'CHECKIN_REMINDER', { dedupeSuffix: `reminder:${b.checkIn}` }));
  }
  await dispatchSoon(ids);
  return bookings.length;
}

export async function dailyInventoryCheck(): Promise<void> {
  const settings = await getSettings();
  const today = await hotelToday();
  const issues = await reconcileInventory(today, addDays(today, settings.booking.inventoryHorizonDays), { checkTotalsFrom: today });
  if (issues.length) {
    logger.error({ count: issues.length, sample: issues.slice(0, 5) }, 'inventory counters differ from bookings');
    await notifyStaff(
      'CHANNEL_SYNC_ERROR',
      'Inventory check found differences',
      `${issues.length} inventory counter(s) differ from bookings/holds/blocks. Review them under Inventory → Reconcile.`,
      `inventory-check:${today}`,
    );
  }
}

registerJobHandler('maintenance', 'expire-holds', async () => {
  const n = await expireHolds();
  if (n) logger.info({ expired: n }, 'expired inventory holds');
});
registerJobHandler('maintenance', 'expire-pending', async () => {
  const n = await expirePendingBookings({ ...SYSTEM_ACTOR, name: 'System (pending expiry)' });
  if (n) logger.info({ cancelled: n }, 'auto-cancelled unconfirmed bookings');
});
/** No-show protection: ask for reconfirmation, release unpaid / unconfirmed bookings, arrival-day release. */
export async function runGuaranteeSweep(): Promise<{ requested: number; released: number; noShows: number }> {
  const actor = { ...SYSTEM_ACTOR, name: 'System (no-show protection)' };
  await backfillPhoneKeys();
  const requested = await sendReconfirmationRequests();
  const released = await releaseUnsecuredBookings(actor);
  const noShows = await releaseNoArrivals(actor);
  return { requested, released, noShows };
}

registerJobHandler('maintenance', 'guarantees', async () => {
  const result = await runGuaranteeSweep();
  if (result.requested || result.released || result.noShows) logger.info(result, 'no-show protection sweep');
});
registerJobHandler('maintenance', 'inventory-horizon', () => materialiseInventoryHorizon());
registerJobHandler('maintenance', 'checkin-reminders', async () => {
  await sendCheckInReminders();
});
registerJobHandler('maintenance', 'inventory-check', () => dailyInventoryCheck());

export const MAINTENANCE_JOBS: RecurringJob[] = [
  { queue: 'maintenance', name: 'expire-holds', everyMs: 60_000 },
  { queue: 'maintenance', name: 'expire-pending', everyMs: 15 * 60_000 },
  { queue: 'maintenance', name: 'guarantees', everyMs: 5 * 60_000 },
  { queue: 'maintenance', name: 'inventory-horizon', everyMs: 6 * 3600_000 },
  { queue: 'maintenance', name: 'checkin-reminders', everyMs: 3600_000 },
  { queue: 'maintenance', name: 'inventory-check', everyMs: 24 * 3600_000 },
  { queue: 'notifications', name: 'sweep', everyMs: 60_000 },
];
