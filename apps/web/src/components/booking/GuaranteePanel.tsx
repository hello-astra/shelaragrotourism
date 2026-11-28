import { formatMoney } from '@hms/shared';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarCheck } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { api, errorMessage } from '@/lib/api';
import { getBookingToken } from '@/lib/session-storage';
import type { GuestBookingView } from '@/lib/types';
import { Button } from '../ui/Button';
import { Notice } from '../ui/States';

/** '12 Dec, 6:00 pm' in the hotel's time zone. */
export function formatInstant(iso: string | null | undefined, timeZone: string): string {
  if (!iso) return '';
  return new Intl.DateTimeFormat('en-IN', { timeZone, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
}

/**
 * What the guest must do to keep the room (pay the advance, reconfirm) and when an
 * unpaid booking is released, plus the hotel's rules in plain language.
 */
export function GuaranteePanel({ booking, timeZone, onCancel }: { booking: GuestBookingView; timeZone: string; onCancel: () => void }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const gs = booking.guaranteeState;
  if (!gs || !['PENDING', 'CONFIRMED'].includes(booking.status)) return null;
  const at = (iso: string | null | undefined) => formatInstant(iso, timeZone);

  const reconfirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/public/bookings/${encodeURIComponent(booking.ref)}/reconfirm`, { method: 'POST', headers: { 'X-Booking-Token': getBookingToken(booking.ref) } });
      toast.success('Thank you — your booking is confirmed.');
      await qc.invalidateQueries({ queryKey: ['booking'] });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="hold-title" className="space-y-4 no-print">
      <h2 id="hold-title" className="sr-only">
        Keeping your room
      </h2>
      {gs.action === 'PAY_ADVANCE' && (
        <Notice tone="warning">
          Your room is reserved. Pay the advance of <strong>{formatMoney(gs.advanceOutstanding)}</strong> by UPI{gs.deadline ? <> before <strong>{at(gs.deadline)}</strong></> : null} and submit the
          transaction reference below to confirm it. Unpaid bookings are released automatically.
        </Notice>
      )}
      {gs.action === 'AWAIT_VERIFICATION' && (
        <Notice tone="info">Thank you — we have your UPI reference. Your booking is confirmed as soon as we match the payment, and we will let you know.</Notice>
      )}
      {gs.action === 'WAIT_TO_RECONFIRM' && (
        <Notice tone="info">
          Your room is reserved. From <strong>{at(gs.reconfirmFrom)}</strong> we will ask you to confirm you are still coming. Bookings not confirmed by{' '}
          <strong>{at(gs.deadline)}</strong> are released.
        </Notice>
      )}
      {gs.action === 'RECONFIRM' && (
        <div className="border border-brass/50 bg-brass/10 p-6 sm:p-8" id="reconfirm">
          <div className="flex items-center gap-3">
            <CalendarCheck className="h-5 w-5 text-brass-dark" aria-hidden="true" />
            <p className="text-2xl">Are you still coming?</p>
          </div>
          <p className="mt-2 text-sm text-ink-soft">
            Please confirm your stay{gs.deadline ? <> before <strong>{at(gs.deadline)}</strong></> : null}, otherwise the room is released for other guests. If your plans have changed, cancelling is free.
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <Button onClick={reconfirm} loading={busy}>
              Yes, I&rsquo;m coming
            </Button>
            <Button variant="outline" onClick={onCancel} disabled={busy}>
              I can&rsquo;t make it
            </Button>
          </div>
          {error && (
            <p role="alert" className="mt-3 text-sm text-danger">
              {error}
            </p>
          )}
        </div>
      )}
      {gs.arrivalReleaseAt && (
        <Notice tone="info">
          Pay at the hotel: your room is held until <strong>{at(gs.arrivalReleaseAt)}</strong> on the arrival day. Arriving later? Let us know, or pay the advance by UPI, and we will keep it for you.
        </Notice>
      )}
      {booking.guaranteePolicy && booking.guaranteePolicy.length > 0 && (
        <details className="text-sm text-ink-soft">
          <summary className="cursor-pointer text-brass-dark underline underline-offset-4">How we hold your room</summary>
          <ul className="mt-3 list-disc space-y-1.5 pl-5 leading-relaxed">
            {booking.guaranteePolicy.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
