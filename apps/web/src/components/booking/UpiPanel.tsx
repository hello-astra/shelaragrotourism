import { formatMoney } from '@hms/shared';
import { useQueryClient } from '@tanstack/react-query';
import { QrCode } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { api, errorMessage } from '@/lib/api';
import { getBookingToken } from '@/lib/session-storage';
import type { GuestBookingView } from '@/lib/types';
import { Button } from '../ui/Button';
import { Field, Input } from '../ui/Field';
import { parseUtr, UpiQr } from './UpiQr';

/**
 * Paying the remaining balance of an existing booking by UPI (e.g. a pay-at-hotel guest paying ahead).
 * The amount is the full outstanding balance and cannot be changed; staff verify the reference.
 */
export function UpiPanel({ booking }: { booking: GuestBookingView }) {
  const qc = useQueryClient();
  const amount = Math.max(0, booking.finance.balanceDue - booking.finance.pendingVerification);
  const [utr, setUtr] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const reference = parseUtr(utr);
    if (!reference) return setError('Enter the UPI transaction reference (UTR) — usually 12 digits.');
    setBusy(true);
    try {
      await api(`/public/bookings/${encodeURIComponent(booking.ref)}/upi-payment`, {
        method: 'POST',
        body: { amount, reference },
        headers: { 'X-Booking-Token': getBookingToken(booking.ref) },
      });
      toast.success('Thank you! We will confirm your payment shortly.');
      setUtr('');
      await qc.invalidateQueries({ queryKey: ['booking'] });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (!booking.upi || amount <= 0) return null;
  return (
    <section aria-labelledby="upi-title" className="border border-sand bg-white/70 p-6 sm:p-8 print-plain">
      <div className="flex items-center gap-3">
        <QrCode className="h-5 w-5 text-brass" strokeWidth={1.5} aria-hidden="true" />
        <h2 id="upi-title" className="text-2xl">
          Pay the balance by UPI
        </h2>
      </div>
      <p className="mt-2 text-sm text-ink-soft">
        Scan the code with any UPI app (Google Pay, PhonePe, Paytm, BHIM…) to pay the balance of {formatMoney(amount)}, then send us the transaction reference so we can match your payment.
      </p>
      <div className="mt-6">
        <UpiQr upi={booking.upi} amount={amount} note={`Booking ${booking.ref}`} />
      </div>
      <form onSubmit={submit} className="mt-6 space-y-4 border-t border-sand pt-6">
        <Field label="UPI reference (UTR)" required hint="12-digit number shown in your UPI app after paying" className="max-w-sm">
          {(p) => <Input {...p} value={utr} onChange={(e) => setUtr(e.target.value)} placeholder="e.g. 412345678901" autoComplete="off" />}
        </Field>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <Button type="submit" variant="primary" loading={busy}>
          Submit payment reference
        </Button>
      </form>
    </section>
  );
}
