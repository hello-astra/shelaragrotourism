import { zodResolver } from '@hookform/resolvers/zod';
import { cashAdvanceAmount, formatMoney, type GuestPaymentMethod, type QuoteDTO } from '@hms/shared';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Banknote, QrCode, ShieldCheck, Smartphone, Tag, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate } from 'react-router';
import { toast } from 'sonner';
import { z } from 'zod';
import { HoldCountdown } from '@/components/booking/BookingBits';
import { PriceBreakdown, quoteBreakdown } from '@/components/booking/PriceBreakdown';
import { StayflexiEnginePage } from '@/components/booking/StayflexiEngine';
import { parseUtr, UpiQr } from '@/components/booking/UpiQr';
import { Button, ButtonLink } from '@/components/ui/Button';
import { Field, Input, Textarea } from '@/components/ui/Field';
import { EmptyState, Notice } from '@/components/ui/States';
import { api, isApiError, isTransientError } from '@/lib/api';
import { useAuth } from '@/lib/auth-store';
import { useCheckout } from '@/lib/checkout-store';
import { cn, guestsLabel, longDate, plural, searchToParams, sized } from '@/lib/format';
import { useSite } from '@/lib/queries';
import { usePageMeta } from '@/lib/seo';
import { saveBookingToken } from '@/lib/session-storage';
import type { BookingWithToken, PublicBookingSettings } from '@/lib/types';

const schema = z.object({
  name: z.string().trim().min(2, 'Enter the lead guest’s full name').max(120),
  email: z.union([z.string().trim().email('Enter a valid email address').max(200), z.literal('')]),
  phone: z.string().trim().regex(/^[+\d][\d\s-]{6,18}$/, 'Enter a valid phone number with country code if outside India'),
  address: z.string().trim().max(300),
  city: z.string().trim().max(80),
  country: z.string().trim().max(80),
  specialRequests: z.string().trim().max(1000),
  paymentMethod: z.enum(['CASH', 'UPI']),
  terms: z.boolean().refine((v) => v, 'Please accept the booking terms to continue'),
});
type FormValues = z.infer<typeof schema>;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** What the guest pays by UPI before booking: the full total, or the advance to pay the rest at the hotel. Same rule as the server. */
function amountToPay(method: GuestPaymentMethod, total: number, booking: PublicBookingSettings): number {
  if (method === 'UPI') return total;
  const { threshold, below, above } = booking.cashAdvance;
  return cashAdvanceAmount(total, { cashAdvanceThreshold: threshold, cashAdvanceBelow: below, cashAdvanceAbove: above });
}

/** Server errors that mean the reference itself must be corrected (the booking can still be made). */
const FIXABLE_PAYMENT_ERRORS = ['DUPLICATE_PAYMENT_REFERENCE', 'INVALID_REFERENCE', 'VALIDATION_ERROR'];

/** /book: this site's checkout, or the hotel's Stayflexi booking engine when the website is switched to it. */
export default function CheckoutPage() {
  const { data: site } = useSite();
  const engine = site?.booking.engine;
  if (engine?.mode === 'STAYFLEXI_EMBED') return <StayflexiEnginePage engine={engine} />;
  return <NativeCheckout />;
}

/**
 * Two steps: guest details and payment choice, then payment. The room is booked only when the guest
 * has paid by UPI (the full total, or the advance for "pay at the hotel") and submitted the reference.
 */
function NativeCheckout() {
  const { data: site } = useSite();
  const booking = site!.booking;
  const user = useAuth((s) => s.user);
  const accessToken = useAuth((s) => s.accessToken);
  const checkout = useCheckout();
  const { hold, search, selection } = checkout;
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [expired, setExpired] = useState(() => !!hold && new Date(hold.expiresAt) <= new Date());
  const [quote, setQuote] = useState<QuoteDTO | null>(hold?.quote ?? null);
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<string | null>(null);
  const [couponMessage, setCouponMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const [couponBusy, setCouponBusy] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  // Payment step: the guest's details and the exact amount they were asked to pay.
  const [payment, setPayment] = useState<{ values: FormValues; amount: number } | null>(null);
  const [utr, setUtr] = useState('');
  const [paying, setPaying] = useState(false);
  const [holdTimeUp, setHoldTimeUp] = useState(false);
  // Paid, but the booking could not be made: staff have the reference and will follow up.
  const [paidNotBooked, setPaidNotBooked] = useState<{ reference: string; reason: string } | null>(null);
  usePageMeta({ title: 'Complete your booking' });

  const methods = booking.guestPaymentMethods;
  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { name: '', email: '', phone: '', address: '', city: '', country: 'India', specialRequests: '', paymentMethod: methods[0] ?? 'CASH', terms: false },
  });
  const { register, handleSubmit, formState, setValue, watch, getValues } = form;
  const paymentMethod = watch('paymentMethod');

  useEffect(() => {
    if (!user) return;
    if (!getValues('name')) setValue('name', user.name);
    if (!getValues('email')) setValue('email', user.email);
    if (!getValues('phone') && user.phone) setValue('phone', user.phone);
  }, [user, getValues, setValue]);

  const rooms = useMemo(() => selection.map((r) => ({ categoryId: r.categoryId, adults: r.adults, children: r.children })), [selection]);

  if (!hold || !search || !selection.length) {
    return (
      <EmptyState title="Your selection has expired" className="py-32" action={<ButtonLink to="/rooms">Find a room</ButtonLink>}>
        Choose your dates and rooms again to continue.
      </EmptyState>
    );
  }

  const searchAgain = () => {
    checkout.clearHold();
    navigate(`/rooms?${new URLSearchParams(searchToParams(search))}`);
  };

  const changeSelection = async () => {
    await api(`/public/holds/${hold.id}`, { method: 'DELETE', headers: { 'X-Hold-Token': hold.token }, auth: false }).catch(() => undefined);
    searchAgain();
  };

  const fetchQuote = (code: string | null) =>
    api<QuoteDTO>('/public/quote', {
      method: 'POST',
      auth: false,
      body: { checkIn: search.checkIn, checkOut: search.checkOut, rooms, couponCode: code, email: getValues('email') || undefined, phone: getValues('phone') || undefined },
    });

  const applyCoupon = async (code: string | null) => {
    setCouponBusy(true);
    setCouponMessage(null);
    try {
      const q = await fetchQuote(code);
      if (code && q.coupon && !q.coupon.applied) {
        setCouponMessage({ tone: 'danger', text: q.coupon.message ?? 'This code cannot be used for your stay.' });
        return;
      }
      setQuote(q);
      setAppliedCoupon(code ? (q.coupon?.code ?? code.toUpperCase()) : null);
      if (code) {
        setCouponMessage({ tone: 'success', text: `Code ${q.coupon?.code ?? code.toUpperCase()} applied.` });
        setCouponInput('');
      }
    } catch (err) {
      setCouponMessage({ tone: 'danger', text: isApiError(err) ? err.message : 'Could not check this code.' });
    } finally {
      setCouponBusy(false);
    }
  };

  /** Step 1 → 2: price the stay exactly as the server will, give a fresh hold window, then show the UPI payment. */
  const continueToPayment = async (values: FormValues) => {
    setSubmitError(null);
    if (!booking.upi) return setSubmitError('Online booking is not available right now. Please call us to book.');
    try {
      const fresh = await fetchQuote(appliedCoupon);
      if (appliedCoupon && fresh.coupon && !fresh.coupon.applied) {
        setAppliedCoupon(null);
        setCouponMessage({ tone: 'danger', text: fresh.coupon.message ?? 'This code cannot be used for your stay.' });
        setQuote(await fetchQuote(null));
        return setSubmitError('The discount code cannot be used with these details, so it has been removed. Please review the total and continue again.');
      }
      setQuote(fresh);
      const extended = await api<{ expiresAt: string }>(`/public/holds/${hold.id}/extend`, { method: 'POST', headers: { 'X-Hold-Token': hold.token }, auth: false });
      checkout.setHoldExpiry(extended.expiresAt);
      setPayment({ values, amount: amountToPay(values.paymentMethod, fresh.grandTotal, booking) });
      setUtr('');
      setHoldTimeUp(false);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      if (isApiError(err, 'HOLD_EXPIRED') || isApiError(err, 'NOT_FOUND')) return setExpired(true);
      setSubmitError(isApiError(err) ? err.message : 'Something went wrong. Please try again.');
    }
  };

  /** Step 2: the guest has paid; book the room with the payment reference. */
  const confirmBooking = async () => {
    if (!payment) return;
    setSubmitError(null);
    const reference = parseUtr(utr);
    if (!reference) return setSubmitError('Enter the UPI transaction reference (UTR) from your UPI app — usually 12 digits.');
    const { values, amount } = payment;
    const body = {
      holdId: hold.id,
      holdToken: hold.token,
      checkIn: search.checkIn,
      checkOut: search.checkOut,
      rooms,
      guest: {
        name: values.name,
        email: values.email || undefined,
        phone: values.phone,
        address: values.address || undefined,
        city: values.city || undefined,
        country: values.country || undefined,
      },
      specialRequests: values.specialRequests || undefined,
      couponCode: appliedCoupon,
      paymentMethod: values.paymentMethod,
      payment: { amount, reference },
    };
    setPaying(true);
    try {
      for (let attempt = 1; attempt <= 3; attempt++) {
        const key = checkout.ensureIdempotencyKey();
        try {
          const res = await api<BookingWithToken>('/public/bookings', { method: 'POST', body, headers: { 'Idempotency-Key': key } });
          saveBookingToken(res.booking.ref, res.bookingToken);
          qc.setQueryData(['booking', res.booking.ref.toUpperCase(), !!accessToken], res.booking);
          checkout.clearAll();
          navigate(`/booking/${res.booking.ref}?new=1`, { replace: true });
          return;
        } catch (err) {
          if (isApiError(err, 'IDEMPOTENCY_IN_PROGRESS') && attempt < 3) {
            await sleep(1200);
            continue;
          }
          if (isTransientError(err)) {
            // Keep the same key: retrying can never create a second booking.
            setSubmitError('We lost the connection while booking. Please press “Confirm booking” again — you will not be booked or charged twice.');
            return;
          }
          checkout.resetIdempotencyKey();
          if (isApiError(err) && FIXABLE_PAYMENT_ERRORS.includes(err.code)) {
            setSubmitError(err.message);
            return;
          }
          // The guest has paid but there is no booking: the server has alerted our team with the reference.
          setPaidNotBooked({ reference, reason: isApiError(err) ? err.message : 'The booking could not be completed.' });
          toast.error('We could not complete your booking.');
          return;
        }
      }
    } finally {
      setPaying(false);
    }
  };

  const backToDetails = () => {
    setPayment(null);
    setSubmitError(null);
  };

  const shown = quote ?? hold.quote;
  const firstImage = selection[0]?.image;
  const onlineBooking = !!booking.upi;

  if (paidNotBooked) {
    return (
      <div className="container-page py-16">
        <div className="mx-auto max-w-xl border border-sand bg-white/70 p-8 text-center" role="alert">
          <h1 className="text-3xl">We could not complete your booking</h1>
          <p className="mt-3 text-ink-soft">{paidNotBooked.reason}</p>
          <p className="mt-3 text-ink-soft">
            Your payment reference <strong className="tabular text-ink">{paidNotBooked.reference}</strong> has been passed to our team. We will check the payment and contact you on{' '}
            {payment?.values.phone ?? 'your mobile number'} to confirm a room or refund you. Please keep the reference.
          </p>
          <ButtonLink to="/contact" className="mt-6">
            Contact us
          </ButtonLink>
        </div>
      </div>
    );
  }

  return (
    <div className="container-page py-10 md:py-14">
      <button type="button" onClick={payment ? backToDetails : changeSelection} className="eyebrow inline-flex items-center gap-2 text-ink-muted hover:text-ink">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" /> {payment ? 'Back to your details' : 'Change selection'}
      </button>
      <h1 className="mt-5 text-5xl md:text-6xl">{payment ? 'Pay to book your room' : 'Complete your booking'}</h1>

      {expired ? (
        <div className="mx-auto mt-12 max-w-xl border border-sand bg-white/70 p-8 text-center" role="alert">
          <h2 className="text-3xl">Your rooms are no longer held</h2>
          <p className="mt-3 text-ink-soft">The hold expired or the rooms were taken. Search again to see what is available now — it only takes a moment.</p>
          <Button className="mt-6" onClick={searchAgain}>
            Search again
          </Button>
        </div>
      ) : (
        <div className="mt-10 grid gap-12 lg:grid-cols-[1fr_400px] lg:gap-16">
          <div>
            {/* Step 1: details and payment choice. Hidden (not unmounted) during payment so "Back" keeps what was typed. */}
            <form onSubmit={handleSubmit(continueToPayment)} noValidate className={cn('space-y-12', payment && 'hidden')}>
              <HoldCountdown expiresAt={hold.expiresAt} onExpire={() => !payment && setExpired(true)} />

              <section aria-labelledby="guest-title">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <h2 id="guest-title" className="text-3xl">
                    Guest details
                  </h2>
                  {!user && (
                    <Link to="/login?next=/book" className="text-sm text-brass-dark underline underline-offset-4">
                      Sign in to save this booking to your account
                    </Link>
                  )}
                </div>
                <div className="mt-6 grid gap-5 sm:grid-cols-2">
                  <Field label="Full name" required error={formState.errors.name?.message} className="sm:col-span-2">
                    {(p) => <Input {...p} {...register('name')} autoComplete="name" />}
                  </Field>
                  <Field label="Mobile number" required error={formState.errors.phone?.message} hint="For arrival details and updates">
                    {(p) => <Input {...p} {...register('phone')} type="tel" autoComplete="tel" placeholder="+91 98xxx xxxxx" />}
                  </Field>
                  <Field label="Email" error={formState.errors.email?.message} hint="We send your confirmation here">
                    {(p) => <Input {...p} {...register('email')} type="email" autoComplete="email" />}
                  </Field>
                  <Field label="Address" error={formState.errors.address?.message} className="sm:col-span-2">
                    {(p) => <Input {...p} {...register('address')} autoComplete="street-address" />}
                  </Field>
                  <Field label="City" error={formState.errors.city?.message}>
                    {(p) => <Input {...p} {...register('city')} autoComplete="address-level2" />}
                  </Field>
                  <Field label="Country" error={formState.errors.country?.message}>
                    {(p) => <Input {...p} {...register('country')} autoComplete="country-name" />}
                  </Field>
                  <Field label="Special requests" hint="Arrival time, dietary needs, celebrations — we’ll do our best." className="sm:col-span-2" error={formState.errors.specialRequests?.message}>
                    {(p) => <Textarea {...p} {...register('specialRequests')} maxLength={1000} />}
                  </Field>
                </div>
              </section>

              <section aria-labelledby="pay-title">
                <h2 id="pay-title" className="text-3xl">
                  How would you like to pay?
                </h2>
                <p className="mt-2 text-sm text-ink-soft">Your room is booked once you pay by UPI on the next step — the full amount, or an advance with the rest paid at the hotel.</p>
                {!onlineBooking && (
                  <Notice tone="warning" className="mt-4">
                    Online booking is not available right now. Please call us to book.
                  </Notice>
                )}
                <div className="mt-6 grid gap-4 sm:grid-cols-2" role="radiogroup" aria-labelledby="pay-title">
                  {methods.map((m) => {
                    const active = paymentMethod === m;
                    const Icon = m === 'UPI' ? Smartphone : Banknote;
                    const now = amountToPay(m, shown.grandTotal, booking);
                    return (
                      <label key={m} className={cn('flex cursor-pointer gap-4 border p-5 transition-colors', active ? 'border-forest bg-forest/5' : 'border-sand bg-white/60 hover:border-ink/40')}>
                        <input type="radio" value={m} {...register('paymentMethod')} className="mt-1 accent-[var(--color-forest)]" />
                        <span>
                          <span className="flex items-center gap-2 font-medium">
                            <Icon className="h-4 w-4 text-brass" aria-hidden="true" />
                            {m === 'UPI' ? 'Pay by UPI' : 'Pay at the hotel'}
                          </span>
                          <span className="mt-1 block text-sm text-ink-muted">
                            {m === 'UPI'
                              ? `Pay the full ${formatMoney(now)} now by UPI. Nothing to pay at the hotel.`
                              : `Pay a ${formatMoney(now)} advance now by UPI; the remaining ${formatMoney(shown.grandTotal - now)} at the hotel.`}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </section>

              <section aria-labelledby="policy-title" className="border-t border-sand pt-8">
                <h2 id="policy-title" className="text-2xl">
                  Cancellation policy
                </h2>
                <p className="mt-3 text-sm leading-relaxed text-ink-soft">{booking.cancellationPolicy}</p>
                <label className="mt-6 flex cursor-pointer items-start gap-3 text-sm">
                  <input type="checkbox" {...register('terms')} className="mt-0.5 h-4 w-4 accent-[var(--color-forest)]" aria-invalid={!!formState.errors.terms} />
                  <span>I have read the cancellation policy and agree to the booking terms. Government photo ID is required for every adult at check-in.</span>
                </label>
                {formState.errors.terms && (
                  <p role="alert" className="mt-2 text-sm text-danger">
                    {formState.errors.terms.message}
                  </p>
                )}
              </section>

              {submitError && !payment && (
                <Notice tone="danger">
                  <span role="alert">{submitError}</span>
                </Notice>
              )}
              <Button type="submit" size="lg" className="w-full sm:w-auto" loading={formState.isSubmitting} disabled={!onlineBooking}>
                Continue to payment
              </Button>
            </form>

            {/* Step 2: pay the exact amount by UPI, then book with the transaction reference. */}
            {payment && booking.upi && (
              <section aria-labelledby="upi-pay-title" className="space-y-8">
                {holdTimeUp ? (
                  <Notice tone="warning">
                    Your hold time is up. If you have already paid, still enter your reference below — we will confirm a room if one is free, or our team will contact you.
                  </Notice>
                ) : (
                  <HoldCountdown expiresAt={hold.expiresAt} onExpire={() => setHoldTimeUp(true)} />
                )}
                <div className="border border-sand bg-white/70 p-6 sm:p-8">
                  <div className="flex items-center gap-3">
                    <QrCode className="h-5 w-5 text-brass" strokeWidth={1.5} aria-hidden="true" />
                    <h2 id="upi-pay-title" className="text-2xl">
                      {payment.values.paymentMethod === 'UPI' ? 'Pay the full amount by UPI' : 'Pay the advance by UPI'}
                    </h2>
                  </div>
                  <p className="mt-2 text-sm text-ink-soft">
                    {payment.values.paymentMethod === 'UPI'
                      ? `You chose to pay the full ${formatMoney(payment.amount)} now. Nothing is left to pay at the hotel.`
                      : `You chose to pay at the hotel: pay the ${formatMoney(payment.amount)} advance now, and the remaining ${formatMoney(shown.grandTotal - payment.amount)} at the hotel.`}
                  </p>
                  <div className="mt-6">
                    <UpiQr upi={booking.upi} amount={payment.amount} note={`Booking ${payment.values.name}`.slice(0, 50)} />
                  </div>
                  <ol className="mt-6 list-decimal space-y-1 border-t border-sand pt-6 pl-5 text-sm text-ink-soft">
                    <li>Scan the code with any UPI app (Google Pay, PhonePe, Paytm, BHIM…) and pay exactly {formatMoney(payment.amount)}.</li>
                    <li>Copy the UPI transaction reference (UTR) from your UPI app.</li>
                    <li>Enter it below and confirm. Your room is booked only then.</li>
                  </ol>
                  <form
                    className="mt-6 space-y-4"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void confirmBooking();
                    }}
                  >
                    <Field label="UPI reference (UTR)" required hint="12-digit number shown in your UPI app after paying" className="max-w-sm">
                      {(p) => <Input {...p} value={utr} onChange={(e) => setUtr(e.target.value)} placeholder="e.g. 412345678901" autoComplete="off" inputMode="text" />}
                    </Field>
                    {submitError && (
                      <Notice tone="danger">
                        <span role="alert">{submitError}</span>
                      </Notice>
                    )}
                    <div className="flex flex-wrap gap-3">
                      <Button type="submit" size="lg" loading={paying}>
                        Confirm booking
                      </Button>
                      <Button type="button" variant="ghost" size="lg" onClick={backToDetails} disabled={paying}>
                        Back
                      </Button>
                    </div>
                  </form>
                  <p className="mt-6 text-xs text-ink-muted">
                    We check every payment against our bank statement. If a payment has not reached us, the booking is cancelled.
                  </p>
                </div>
              </section>
            )}
          </div>

          <aside aria-label="Booking summary" className="lg:order-none">
            <div className="sticky top-28 border border-sand bg-white/75 shadow-[var(--shadow-soft)]">
              {firstImage && <img src={sized(firstImage, 800)} alt="" className="aspect-[3/2] w-full object-cover" />}
              <div className="p-6">
                <p className="eyebrow text-brass-dark">Your stay</p>
                <dl className="mt-4 grid grid-cols-2 gap-4 text-sm">
                  <div>
                    <dt className="text-ink-muted">Check-in</dt>
                    <dd className="font-medium">{longDate(search.checkIn)}</dd>
                  </div>
                  <div>
                    <dt className="text-ink-muted">Check-out</dt>
                    <dd className="font-medium">{longDate(search.checkOut)}</dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-ink-muted">Guests</dt>
                    <dd className="font-medium">
                      {guestsLabel(
                        selection.reduce((s, r) => s + r.adults, 0),
                        selection.reduce((s, r) => s + r.children, 0),
                      )}{' '}
                      · {plural(selection.length, 'room')}
                    </dd>
                  </div>
                </dl>
                <PriceBreakdown data={quoteBreakdown(shown)} className="mt-6 border-t border-sand pt-6" />
                {payment && (
                  <dl className="mt-4 space-y-1 border-t border-sand pt-4 text-sm">
                    <div className="flex justify-between font-semibold">
                      <dt>Pay now by UPI</dt>
                      <dd className="tabular">{formatMoney(payment.amount)}</dd>
                    </div>
                    {shown.grandTotal > payment.amount && (
                      <div className="flex justify-between text-ink-soft">
                        <dt>Pay at the hotel</dt>
                        <dd className="tabular">{formatMoney(shown.grandTotal - payment.amount)}</dd>
                      </div>
                    )}
                  </dl>
                )}

                {/* The total is fixed once the guest moves on to pay. */}
                {!payment && (
                  <div className="mt-6 border-t border-sand pt-5">
                    {appliedCoupon ? (
                      <div className="flex items-center justify-between gap-3 text-sm">
                        <span className="inline-flex items-center gap-2 text-success">
                          <Tag className="h-4 w-4" aria-hidden="true" /> {appliedCoupon} applied
                        </span>
                        <button type="button" className="inline-flex items-center gap-1 text-ink-muted hover:text-danger" onClick={() => void applyCoupon(null)} disabled={couponBusy}>
                          <X className="h-4 w-4" /> Remove
                        </button>
                      </div>
                    ) : (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (couponInput.trim()) void applyCoupon(couponInput.trim());
                        }}
                        className="flex gap-2"
                      >
                        <label htmlFor="coupon" className="sr-only">
                          Discount code
                        </label>
                        <Input id="coupon" value={couponInput} onChange={(e) => setCouponInput(e.target.value.toUpperCase())} placeholder="Discount code" className="py-2.5 text-sm uppercase" autoComplete="off" />
                        <Button type="submit" variant="outline" size="md" loading={couponBusy} disabled={!couponInput.trim()}>
                          Apply
                        </Button>
                      </form>
                    )}
                    {couponMessage && (
                      <p role="status" className={cn('mt-2 text-sm', couponMessage.tone === 'success' ? 'text-success' : 'text-danger')}>
                        {couponMessage.text}
                      </p>
                    )}
                  </div>
                )}
                <p className="mt-6 flex items-start gap-2 text-xs text-ink-muted">
                  <ShieldCheck className="h-4 w-4 shrink-0 text-brass" aria-hidden="true" /> Booking direct means our best rate and no booking fees.
                </p>
              </div>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
