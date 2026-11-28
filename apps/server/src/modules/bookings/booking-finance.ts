import type { ClientSession, Types } from 'mongoose';
import type { BookingPaymentStatus } from '@hms/shared';
import { Payment, type PaymentDoc } from '@/modules/payments/payment.model';
import type { BookingDoc, BookingFinance } from './booking.model';

type ChargeableInput = Pick<BookingDoc, 'status' | 'pricing' | 'cancellation' | 'noShowFee'>;

/** What the guest owes for the booking in its current state. */
export function computeChargeable(b: ChargeableInput): number {
  if (b.status === 'CANCELLED') return b.cancellation?.fee ?? 0;
  if (b.status === 'NO_SHOW') return b.noShowFee ?? 0;
  return b.pricing.grandTotal;
}

/**
 * Booking ledger summary from its payment transactions. Only VERIFIED rows count;
 * PENDING_VERIFICATION is reported separately; REJECTED/VOIDED are ignored.
 */
export function computeFinance(b: ChargeableInput, payments: Pick<PaymentDoc, 'type' | 'collection' | 'stage' | 'amount' | 'status'>[]): BookingFinance {
  let paid = 0;
  let refunded = 0;
  let bankAdvance = 0;
  let bankFinal = 0;
  let cashTotal = 0;
  let pendingVerification = 0;
  for (const p of payments) {
    if (p.status === 'PENDING_VERIFICATION' && p.type === 'PAYMENT') pendingVerification += p.amount;
    if (p.status !== 'VERIFIED') continue;
    if (p.type === 'REFUND') {
      refunded += p.amount;
      continue;
    }
    paid += p.amount;
    if (p.collection === 'CASH') cashTotal += p.amount;
    else if (p.stage === 'ADVANCE') bankAdvance += p.amount;
    else bankFinal += p.amount;
  }
  const chargeable = computeChargeable(b);
  const netPaid = paid - refunded;
  const balanceDue = Math.max(0, chargeable - netPaid);
  const refundDue = Math.max(0, netPaid - chargeable);
  let paymentStatus: BookingPaymentStatus;
  if (refundDue > 0) paymentStatus = 'REFUND_DUE';
  else if (balanceDue === 0) paymentStatus = 'PAID';
  else if (netPaid <= 0) paymentStatus = 'UNPAID';
  else paymentStatus = 'PARTIALLY_PAID';
  return {
    chargeable,
    paid,
    refunded,
    netPaid,
    bankAdvance,
    bankFinal,
    bankTotal: bankAdvance + bankFinal,
    cashTotal,
    pendingVerification,
    balanceDue,
    refundDue,
    paymentStatus,
  };
}

/** Reloads the booking's payments inside the transaction and recomputes `finance`. */
export async function financeFromLedger(session: ClientSession | undefined, booking: ChargeableInput & { _id: Types.ObjectId }): Promise<BookingFinance> {
  const payments = await Payment.find({ bookingId: booking._id }, { type: 1, collection: 1, stage: 1, amount: 1, status: 1 })
    .session(session ?? null)
    .lean();
  return computeFinance(booking, payments);
}
