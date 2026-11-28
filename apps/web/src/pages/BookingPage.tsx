import { formatMoney, PAYMENT_METHOD_LABELS } from '@hms/shared';
import { Check, Copy, Printer } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { CancelPanel } from '@/components/booking/CancelPanel';
import { GuaranteePanel } from '@/components/booking/GuaranteePanel';
import { PaymentBadge, StatusBadge } from '@/components/booking/BookingBits';
import { PriceBreakdown, bookingBreakdown } from '@/components/booking/PriceBreakdown';
import { UpiPanel } from '@/components/booking/UpiPanel';
import { Button, ButtonLink } from '@/components/ui/Button';
import { ErrorState, Notice, PageLoader } from '@/components/ui/States';
import { isApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth-store';
import { guestsLabel, longDate, plural, to12h } from '@/lib/format';
import { useGuestBooking, useSite } from '@/lib/queries';
import { usePageMeta } from '@/lib/seo';
import { saveBookingToken } from '@/lib/session-storage';

const PAYMENT_STATUS_LABEL: Record<string, string> = {
  PENDING_VERIFICATION: 'Awaiting verification',
  VERIFIED: 'Received',
  REJECTED: 'Not received',
  VOIDED: 'Voided',
};

export default function BookingPage() {
  const { ref } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const reduce = useReducedMotion();
  const { data: site } = useSite();
  const user = useAuth((s) => s.user);
  const authStatus = useAuth((s) => s.status);
  const isNew = params.get('new') === '1';
  // Links in our messages carry an access token (?t=) and what the guest came to do (?action=confirm|cancel).
  // The token is stored before the booking is fetched, then removed from the address bar.
  const [intent] = useState(() => {
    const token = params.get('t');
    if (token && ref) saveBookingToken(ref, token);
    const action = params.get('action');
    return action === 'confirm' || action === 'cancel' ? action : null;
  });
  const query = useGuestBooking(authStatus === 'ready' ? ref : undefined);
  const [copied, setCopied] = useState(false);
  const [showUpi, setShowUpi] = useState(false);
  const [cancelKey, setCancelKey] = useState(0);
  usePageMeta({ title: ref ? `Booking ${ref}` : 'Your booking' });

  useEffect(() => {
    if (!params.has('t') && !params.has('action')) return;
    const next = new URLSearchParams(params);
    next.delete('t');
    next.delete('action');
    setParams(next, { replace: true });
  }, [params, setParams]);

  // Followed a cancel link: open the cancellation dialog once the booking has loaded.
  useEffect(() => {
    if (intent === 'cancel' && query.data) setCancelKey((k) => (k === 0 ? 1 : k));
  }, [intent, query.data]);

  useEffect(() => {
    if (intent === 'confirm' && query.data?.guaranteeState?.action === 'RECONFIRM') document.getElementById('reconfirm')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [intent, query.data]);

  useEffect(() => {
    if (query.error && isApiError(query.error) && query.error.status === 404) {
      navigate(`/find-booking?ref=${encodeURIComponent(ref ?? '')}`, { replace: true });
    }
  }, [query.error, navigate, ref]);

  if (authStatus !== 'ready' || query.isPending) return <PageLoader label="Loading your booking" />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} title="We could not load this booking" />;

  const b = query.data;
  const firstName = b.guest.name.split(' ')[0];
  const outstanding = Math.max(0, b.finance.balanceDue - b.finance.pendingVerification);
  const active = ['PENDING', 'CONFIRMED', 'CHECKED_IN'].includes(b.status);
  const upiAvailable = !!b.upi && outstanding > 0 && active;
  const policies = site?.content.policies;
  const gs = b.guaranteeState;
  const advanceDue = gs?.action === 'PAY_ADVANCE' ? gs.advanceOutstanding : 0;
  const heroText =
    gs?.action === 'PAY_ADVANCE'
      ? 'Your room is reserved. Pay the advance below to confirm it — we have sent the details to you as well.'
      : gs?.action === 'WAIT_TO_RECONFIRM'
        ? 'Your room is reserved. We will ask you to reconfirm closer to your arrival, and we have sent the details to you.'
        : b.status === 'PENDING'
          ? 'We have received your booking request and will confirm it shortly.'
          : 'Your stay is confirmed. We have sent the details to you and look forward to welcoming you.';

  const copyRef = async () => {
    try {
      await navigator.clipboard.writeText(b.ref);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('Copy failed');
    }
  };

  return (
    <div className="container-page py-10 md:py-14">
      {isNew && (
        <motion.section
          initial={reduce ? false : { opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
          className="mb-12 bg-forest px-6 py-12 text-center text-ivory sm:px-12"
          aria-live="polite"
        >
          <motion.span
            initial={reduce ? false : { scale: 0.4, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ delay: 0.25, type: 'spring', stiffness: 200, damping: 14 }}
            className="mx-auto grid h-16 w-16 place-items-center rounded-full border border-brass-light text-brass-light"
          >
            <Check className="h-8 w-8" aria-hidden="true" />
          </motion.span>
          <h1 className="mt-6 text-4xl sm:text-5xl">Thank you, {firstName}.</h1>
          <p className="mx-auto mt-4 max-w-xl text-ivory/80">{heroText}</p>
        </motion.section>
      )}

      <div className="flex flex-col justify-between gap-6 md:flex-row md:items-end">
        <div>
          <p className="eyebrow text-brass-dark">Booking reference</p>
          <div className="mt-2 flex items-center gap-3">
            <h1 className="font-sans text-3xl font-semibold tracking-wider sm:text-4xl">{b.ref}</h1>
            <button type="button" onClick={copyRef} className="p-1 text-ink-muted hover:text-ink no-print" aria-label="Copy booking reference">
              {copied ? <Check className="h-5 w-5" /> : <Copy className="h-5 w-5" />}
            </button>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <StatusBadge status={b.status} />
            {b.status !== 'CANCELLED' && <PaymentBadge status={b.finance.paymentStatus} />}
          </div>
        </div>
        <div className="flex gap-3 no-print">
          <Button variant="outline" size="sm" icon={<Printer className="h-4 w-4" />} onClick={() => window.print()}>
            Print
          </Button>
          {user && (
            <ButtonLink to="/account/bookings" variant="ghost" size="sm">
              My bookings
            </ButtonLink>
          )}
        </div>
      </div>

      <div className="mt-10 grid gap-10 lg:grid-cols-[1fr_400px]">
        <div className="space-y-10">
          <section aria-labelledby="stay-title" className="border border-sand bg-white/70 p-6 sm:p-8 print-plain">
            <h2 id="stay-title" className="text-2xl">
              Your stay
            </h2>
            <dl className="mt-6 grid gap-6 sm:grid-cols-3">
              <div>
                <dt className="eyebrow text-ink-muted">Check-in</dt>
                <dd className="mt-1 font-medium">{longDate(b.checkIn)}</dd>
                <dd className="text-sm text-ink-muted">from {policies?.checkInTime || to12h(site?.booking.checkInTime ?? '')}</dd>
              </div>
              <div>
                <dt className="eyebrow text-ink-muted">Check-out</dt>
                <dd className="mt-1 font-medium">{longDate(b.checkOut)}</dd>
                <dd className="text-sm text-ink-muted">until {policies?.checkOutTime || to12h(site?.booking.checkOutTime ?? '')}</dd>
              </div>
              <div>
                <dt className="eyebrow text-ink-muted">Guests</dt>
                <dd className="mt-1 font-medium">{guestsLabel(b.adults, b.children)}</dd>
                <dd className="text-sm text-ink-muted">
                  {plural(b.rooms.length, 'room')} · {plural(b.nights, 'night')}
                </dd>
              </div>
            </dl>
            <div className="mt-6 border-t border-sand pt-6 text-sm">
              <p className="eyebrow text-ink-muted">Lead guest</p>
              <p className="mt-1 font-medium">{b.guest.name}</p>
              <p className="text-ink-soft">{[b.guest.phone, b.guest.email].filter(Boolean).join(' · ')}</p>
              {b.specialRequests && <p className="mt-3 text-ink-soft">Special requests: {b.specialRequests}</p>}
            </div>
            {b.channel !== 'DIRECT' && b.channelRef?.otaReservationId && (
              <Notice className="mt-6">
                Booked through {b.channel.replace('_', '.').toLowerCase()} (reference {b.channelRef.otaReservationId}). Changes and cancellations are handled by the booking site.
              </Notice>
            )}
          </section>

          <GuaranteePanel booking={b} timeZone={site?.booking.timezone ?? 'Asia/Kolkata'} onCancel={() => setCancelKey((k) => k + 1)} />

          {upiAvailable && (b.preferredPaymentMethod === 'UPI' || showUpi || advanceDue > 0) ? (
            <UpiPanel booking={b} advance={advanceDue || undefined} />
          ) : upiAvailable ? (
            <section className="border border-sand p-6 sm:p-8">
              <h2 className="text-2xl">Payment</h2>
              <p className="mt-2 text-sm text-ink-soft">
                You chose to pay at the hotel. The balance of {formatMoney(outstanding)} can be settled at check-in — or pay ahead by UPI.
              </p>
              <Button variant="outline" className="mt-5 no-print" onClick={() => setShowUpi(true)}>
                Pay by UPI instead
              </Button>
            </section>
          ) : null}

          {b.payments.length > 0 && (
            <section aria-labelledby="payments-title">
              <h2 id="payments-title" className="text-2xl">
                Payments
              </h2>
              <ul className="mt-4 divide-y divide-sand border-y border-sand">
                {b.payments.map((p) => (
                  <li key={p._id} className="flex flex-wrap items-center justify-between gap-3 py-4 text-sm">
                    <div>
                      <p className="font-medium">
                        {p.type === 'REFUND' ? 'Refund' : 'Payment'} · {PAYMENT_METHOD_LABELS[p.method]}
                        {p.reference && <span className="text-ink-muted"> · {p.reference}</span>}
                      </p>
                      <p className="text-ink-muted">{new Date(p.paidAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</p>
                    </div>
                    <div className="text-right">
                      <p className="tabular font-medium">
                        {p.type === 'REFUND' ? '−' : ''}
                        {formatMoney(p.amount)}
                      </p>
                      <p className={p.status === 'PENDING_VERIFICATION' ? 'text-brass-dark' : 'text-ink-muted'}>{PAYMENT_STATUS_LABEL[p.status] ?? p.status}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {b.source !== 'OTA' && <CancelPanel booking={b} openKey={cancelKey} />}
        </div>

        <aside aria-label="Price summary">
          <div className="sticky top-28 space-y-6">
            <div className="border border-sand bg-white/75 p-6 shadow-[var(--shadow-soft)] print-plain">
              <p className="eyebrow text-brass-dark">Price</p>
              <PriceBreakdown data={bookingBreakdown(b)} className="mt-5" />
              <dl className="mt-6 space-y-2 border-t border-sand pt-5 text-sm">
                <div className="flex justify-between">
                  <dt className="text-ink-soft">Paid</dt>
                  <dd className="tabular">{formatMoney(b.finance.netPaid)}</dd>
                </div>
                {b.finance.pendingVerification > 0 && (
                  <div className="flex justify-between text-brass-dark">
                    <dt>Awaiting verification</dt>
                    <dd className="tabular">{formatMoney(b.finance.pendingVerification)}</dd>
                  </div>
                )}
                {b.status === 'CANCELLED' ? (
                  <div className="flex justify-between font-semibold">
                    <dt>{b.finance.refundDue > 0 ? 'Refund due' : 'Cancellation charge'}</dt>
                    <dd className="tabular">{formatMoney(b.finance.refundDue > 0 ? b.finance.refundDue : b.finance.chargeable)}</dd>
                  </div>
                ) : (
                  <div className="flex justify-between font-semibold">
                    <dt>Balance due</dt>
                    <dd className="tabular">{formatMoney(b.finance.balanceDue)}</dd>
                  </div>
                )}
              </dl>
            </div>
            <div className="text-sm text-ink-soft no-print">
              <p>
                Questions about your stay?{' '}
                <Link to="/contact" className="text-brass-dark underline underline-offset-4">
                  Contact us
                </Link>
                .
              </p>
              {b.status === 'CHECKED_OUT' && (
                <p className="mt-2">
                  Enjoyed your stay?{' '}
                  <Link to={`/feedback?ref=${b.ref}`} className="text-brass-dark underline underline-offset-4">
                    Share your feedback
                  </Link>
                  .
                </p>
              )}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
