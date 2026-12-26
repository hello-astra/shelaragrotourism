/**
 * Website bookings are paid by UPI at checkout, before the booking exists:
 *   - "Pay by UPI": the full total.
 *   - "Pay at the hotel": an advance (settings.payments.cashAdvance*), the rest at the hotel.
 * The guest pays the exact amount to the hotel's UPI ID and submits the transaction reference;
 * only then is the booking created, PENDING with that payment awaiting staff verification.
 * Verifying it confirms the booking; rejecting it cancels the booking and releases the room.
 */
import type { ClientSession } from 'mongoose';
import { cashAdvanceAmount, formatMoney, type GuestPaymentMethod, type SettingsDTO } from '@hms/shared';
import type { Actor } from '@/core/context';
import { writeAudit } from '@/modules/audit/audit.service';
import { notifyBookingEvent } from '@/modules/notifications/notifications.service';
import { Booking, type BookingDoc, type BookingFinance } from './booking.model';

/** Amount the guest must pay by UPI at checkout for the chosen option. */
export function checkoutAmount(choice: GuestPaymentMethod, total: number, settings: SettingsDTO): number {
  return choice === 'CASH' ? cashAdvanceAmount(total, settings.payments) : total;
}

/**
 * Inside a payment transaction: confirms a PENDING booking once verified payments reach the amount
 * paid at checkout. Returns the guest notification ids to dispatch after commit.
 */
export async function confirmIfPrepaid(
  session: ClientSession,
  booking: Pick<BookingDoc, '_id' | 'ref' | 'status' | 'prepaymentRequired'>,
  finance: BookingFinance,
  actor: Actor,
): Promise<{ confirmed: boolean; notificationIds: string[] }> {
  const required = booking.prepaymentRequired;
  if (booking.status !== 'PENDING' || !required || finance.netPaid < required) return { confirmed: false, notificationIds: [] };
  const updated = await Booking.findOneAndUpdate(
    { _id: booking._id, status: 'PENDING' },
    // Status changes bump the edit version so concurrent staff edits are detected.
    { $set: { status: 'CONFIRMED', confirmedAt: new Date() }, $inc: { version: 1 } },
    { session, returnDocument: 'after' },
  ).lean();
  if (!updated) return { confirmed: false, notificationIds: [] };
  await writeAudit({
    actor,
    action: 'booking.confirmed',
    entityType: 'Booking',
    entityId: String(booking._id),
    entityRef: booking.ref,
    summary: `Booking confirmed automatically: UPI payment of ${formatMoney(required)} verified`,
    session,
  });
  const notificationIds = await notifyBookingEvent(session, updated, 'BOOKING_CONFIRMED', { dedupeSuffix: 'prepaid' });
  return { confirmed: true, notificationIds };
}

/** True when a PENDING prepaid booking no longer has its checkout payment received or awaiting verification. */
export function prepaymentFailed(b: Pick<BookingDoc, 'status' | 'prepaymentRequired' | 'finance'>): boolean {
  return b.status === 'PENDING' && !!b.prepaymentRequired && b.finance.netPaid + b.finance.pendingVerification < b.prepaymentRequired;
}
