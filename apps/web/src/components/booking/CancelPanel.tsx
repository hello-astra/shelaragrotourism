import { formatMoney } from '@hms/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { api, errorMessage } from '@/lib/api';
import { getBookingToken } from '@/lib/session-storage';
import type { GuestBookingView } from '@/lib/types';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Field, Textarea } from '../ui/Field';
import { Notice } from '../ui/States';

/** Cancellation according to the hotel's policy: immediate (AUTO) or a request staff confirm (REQUEST). */
export function CancelPanel({ booking, openKey = 0 }: { booking: GuestBookingView; /** Changing this (e.g. a cancel link was followed) opens the dialog. */ openKey?: number }) {
  const qc = useQueryClient();
  const preview = booking.cancellationPreview;
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canCancel = !!preview?.allowed && booking.status !== 'CANCELLED' && booking.cancellation?.requestStatus !== 'REQUESTED';

  useEffect(() => {
    if (openKey > 0 && canCancel) setOpen(true);
  }, [openKey, canCancel]);

  if (booking.status === 'CANCELLED') {
    return (
      <Notice tone="danger">
        This booking was cancelled{booking.cancellation?.fee ? ` with a cancellation charge of ${formatMoney(booking.cancellation.fee)}` : ''}.
        {booking.finance.refundDue > 0 && ` A refund of ${formatMoney(booking.finance.refundDue)} is due and our team will process it.`}
      </Notice>
    );
  }
  if (booking.cancellation?.requestStatus === 'REQUESTED') {
    return <Notice tone="warning">Your cancellation request is being reviewed. We will be in touch shortly.</Notice>;
  }
  if (!preview) return null;

  const isRequest = preview.mode === 'REQUEST';
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const updated = await api<GuestBookingView>(`/public/bookings/${encodeURIComponent(booking.ref)}/cancellation`, {
        method: 'POST',
        body: { reason },
        headers: { 'X-Booking-Token': getBookingToken(booking.ref) },
      });
      setOpen(false);
      toast.success(updated.status === 'CANCELLED' ? 'Your booking has been cancelled.' : 'Your cancellation request has been sent.');
      await qc.invalidateQueries({ queryKey: ['booking'] });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="cancel-title" className="border border-sand p-6 sm:p-8 no-print">
      <h2 id="cancel-title" className="text-2xl">
        Change of plans?
      </h2>
      {booking.cancellation?.requestStatus === 'REJECTED' && (
        <Notice tone="warning" className="mt-4">
          Your earlier cancellation request was not approved{booking.cancellation.decisionNote ? `: ${booking.cancellation.decisionNote}` : '.'}
        </Notice>
      )}
      {preview.allowed ? (
        <>
          <p className="mt-2 text-sm text-ink-soft">
            {preview.fee > 0
              ? `Cancelling now carries a charge of ${formatMoney(preview.fee)} (${preview.feePercent}% of the booking).`
              : 'You can cancel now free of charge.'}{' '}
            {booking.finance.netPaid > 0 && `Of the ${formatMoney(booking.finance.netPaid)} you have paid, ${formatMoney(preview.refundable)} would be refunded.`}
          </p>
          <Button variant="outline" className="mt-5" onClick={() => setOpen(true)}>
            {isRequest ? 'Request cancellation' : 'Cancel booking'}
          </Button>
        </>
      ) : (
        <p className="mt-2 text-sm text-ink-soft">{preview.reason}</p>
      )}
      {booking.cancellationPolicy && <p className="mt-4 text-xs leading-relaxed text-ink-muted">{booking.cancellationPolicy}</p>}

      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={isRequest ? 'Request cancellation' : 'Cancel this booking?'}
        description={
          isRequest
            ? 'We will review your request and confirm by email or phone.'
            : 'Your booking will be cancelled immediately and the rooms released.'
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Keep booking
            </Button>
            <Button variant="primary" onClick={submit} loading={busy}>
              {isRequest ? 'Send request' : 'Cancel booking'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="flex justify-between border-b border-sand pb-3 text-sm">
            <span>Cancellation charge</span>
            <span className="tabular font-semibold">{formatMoney(preview.fee)}</span>
          </div>
          {booking.finance.netPaid > 0 && (
            <div className="flex justify-between border-b border-sand pb-3 text-sm">
              <span>Refundable</span>
              <span className="tabular font-semibold">{formatMoney(preview.refundable)}</span>
            </div>
          )}
          <Field label="Reason (optional)">{(p) => <Textarea {...p} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder="Let us know why — it helps us improve." />}</Field>
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
        </div>
      </Dialog>
    </section>
  );
}
