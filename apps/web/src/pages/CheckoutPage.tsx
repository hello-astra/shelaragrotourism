import { zodResolver } from '@hookform/resolvers/zod';
import { diffDays, formatMoney, type QuoteDTO } from '@hms/shared';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Banknote, ShieldCheck, Smartphone, Tag, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate } from 'react-router';
import { toast } from 'sonner';
import { z } from 'zod';
import { HoldCountdown } from '@/components/booking/BookingBits';
import { PhoneVerify, phoneDigits } from '@/components/booking/PhoneVerify';
import { PriceBreakdown, quoteBreakdown } from '@/components/booking/PriceBreakdown';
import { StayflexiEnginePage } from '@/components/booking/StayflexiEngine';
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
import type { BookingWithToken, PhoneVerificationResult, PublicBookingSettings } from '@/lib/types';

/** Mirrors the server: max(percent of total, minimum) in whole rupees, capped at the total. */
function advanceFor(total: number, g: PublicBookingSettings['guarantee']): number {
  if (!g.advanceEnabled || total <= 0) return 0;
  const byPercent = Math.ceil(Math.round((total * g.advancePercent) / 100) / 100) * 100;
  return Math.min(total, Math.max(byPercent, g.minAdvance));
}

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

/** /book: this site's checkout, or the hotel's Stayflexi booking engine when the website is switched to it. */
export default function CheckoutPage() {
  const { data: site } = useSite();
  const engine = site?.booking.engine;
  if (engine?.mode === 'STAYFLEXI_EMBED') return <StayflexiEnginePage engine={engine} />;
  return <NativeCheckout />;
}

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
  const [phoneCheck, setPhoneCheck] = useState<(PhoneVerificationResult & { phone: string }) | null>(null);
  usePageMeta({ title: 'Complete your booking' });

  const g = booking.guarantee;
  const methods = booking.guestPaymentMethods.filter((m) => m !== 'UPI' || booking.upiEnabled);
  const nights = search ? diffDays(search.checkIn, search.checkOut) : 0;
  // Pay at hotel is limited by stay size; larger stays need the online advance.
  const cashBlocked =
    selection.length > g.payAtHotelMaxRooms
      ? `Pay at the hotel is available for up to ${plural(g.payAtHotelMaxRooms, 'room')}.`
      : nights > g.payAtHotelMaxNights
        ? `Pay at the hotel is available for stays of up to ${plural(g.payAtHotelMaxNights, 'night')}.`
        : null;
  // The UPI advance is the default whenever it is offered; pay at hotel is the opt-in.
  const defaultMethod = methods.includes('UPI') && (g.advanceEnabled || cashBlocked) ? 'UPI' : (methods[0] ?? 'CASH');
  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { name: '', email: '', phone: '', address: '', city: '', country: 'India', specialRequests: '', paymentMethod: defaultMethod, terms: false },
  });
  const { register, handleSubmit, formState, setValue, watch, getValues } = form;
  const paymentMethod = watch('paymentMethod');
  const phone = watch('phone');
  const email = watch('email');
  const phoneVerified = !!phoneCheck && phoneDigits(phoneCheck.phone) === phoneDigits(phone);
  const needsOtp = paymentMethod === 'CASH' && g.payAtHotelOtp;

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

  const applyCoupon = async (code: string | null) => {
    setCouponBusy(true);
    setCouponMessage(null);
    try {
      const q = await api<QuoteDTO>('/public/quote', {
        method: 'POST',
        auth: false,
        body: { checkIn: search.checkIn, checkOut: search.checkOut, rooms, couponCode: code, email: getValues('email') || undefined, phone: getValues('phone') || undefined },
      });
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

  const onSubmit = async (values: FormValues) => {
    setSubmitError(null);
    if (values.paymentMethod === 'CASH' && g.payAtHotelOtp && !phoneVerified) {
      setSubmitError('Verify your mobile number (in the payment section) to pay at the hotel.');
      return;
    }
    if (values.paymentMethod === 'CASH' && phoneVerified && phoneCheck && !phoneCheck.payAtHotel.allowed) {
      setSubmitError(phoneCheck.payAtHotel.message ?? 'Pay at the hotel is not available for this booking. Please choose UPI.');
      return;
    }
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
      phoneToken: values.paymentMethod === 'CASH' && phoneVerified ? phoneCheck?.phoneToken : undefined,
    };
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
          setSubmitError('We lost the connection while confirming. Please press “Confirm booking” again — you will not be booked twice.');
          return;
        }
        checkout.resetIdempotencyKey();
        if (isApiError(err, 'HOLD_EXPIRED') || isApiError(err, 'NOT_FOUND') || isApiError(err, 'HOLD_MISMATCH') || isApiError(err, 'ROOM_NOT_AVAILABLE')) {
          setExpired(true);
          return;
        }
        if (isApiError(err, 'PHONE_NOT_VERIFIED')) {
          // The verification expired (30 minutes) or the number changed: ask for a fresh code.
          setPhoneCheck(null);
          setSubmitError('Please verify your mobile number again, then confirm.');
          return;
        }
        if (isApiError(err, 'PAY_AT_HOTEL_NOT_ALLOWED')) {
          setSubmitError(err.message);
          return;
        }
        if (isApiError(err) && err.code.startsWith('COUPON_')) {
          setAppliedCoupon(null);
          setCouponMessage({ tone: 'danger', text: err.message });
          await applyCoupon(null);
          setSubmitError('The discount code could not be used, so it has been removed. Please review the total and confirm again.');
          return;
        }
        setSubmitError(isApiError(err) ? err.message : 'Something went wrong. Please try again.');
        toast.error('We could not complete your booking.');
        return;
      }
    }
  };

  const shown = quote ?? hold.quote;
  const advance = advanceFor(shown.grandTotal, g);
  const firstImage = selection[0]?.image;

  return (
    <div className="container-page py-10 md:py-14">
      <button type="button" onClick={changeSelection} className="eyebrow inline-flex items-center gap-2 text-ink-muted hover:text-ink">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Change selection
      </button>
      <h1 className="mt-5 text-5xl md:text-6xl">Complete your booking</h1>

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
          <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-12">
            <HoldCountdown expiresAt={hold.expiresAt} onExpire={() => setExpired(true)} />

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
              <p className="mt-2 text-sm text-ink-soft">No card details needed. Choose how you would like to secure your room.</p>
              <div className="mt-6 grid gap-4 sm:grid-cols-2" role="radiogroup" aria-labelledby="pay-title">
                {methods.map((m) => {
                  const active = paymentMethod === m;
                  const Icon = m === 'UPI' ? Smartphone : Banknote;
                  const disabled = m === 'CASH' && !!cashBlocked && methods.includes('UPI');
                  const description =
                    m === 'UPI'
                      ? advance > 0
                        ? `Pay ${formatMoney(advance)} now by UPI to confirm your room (within ${plural(g.advanceDueHours, 'hour')}); the rest at the hotel.`
                        : 'After booking, scan our UPI QR code and share the transaction reference.'
                      : (cashBlocked ?? `Nothing to pay now. ${g.payAtHotelOtp ? 'We verify your mobile number, and you' : 'You'} reconfirm shortly before arrival.`);
                  return (
                    <label
                      key={m}
                      className={cn(
                        'flex gap-4 border p-5 transition-colors',
                        disabled ? 'cursor-not-allowed border-sand bg-white/40 opacity-60' : 'cursor-pointer',
                        !disabled && (active ? 'border-forest bg-forest/5' : 'border-sand bg-white/60 hover:border-ink/40'),
                      )}
                    >
                      <input type="radio" value={m} disabled={disabled} {...register('paymentMethod')} className="mt-1 accent-[var(--color-forest)]" />
                      <span>
                        <span className="flex items-center gap-2 font-medium">
                          <Icon className="h-4 w-4 text-brass" aria-hidden="true" />
                          {m === 'UPI' ? 'Pay by UPI' : 'Pay at the hotel'}
                        </span>
                        <span className="mt-1 block text-sm text-ink-muted">{description}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
              {needsOtp && (
                <div className="mt-6">
                  <PhoneVerify phone={phone} email={email} verified={phoneVerified} onVerified={(res, p) => setPhoneCheck({ ...res, phone: p })} />
                </div>
              )}
              {paymentMethod === 'CASH' && phoneVerified && phoneCheck && !phoneCheck.payAtHotel.allowed && (
                <Notice tone="warning" className="mt-4">
                  <span role="alert">{phoneCheck.payAtHotel.message}</span>
                  {methods.includes('UPI') && (
                    <button type="button" className="ml-2 underline underline-offset-4" onClick={() => setValue('paymentMethod', 'UPI')}>
                      Pay by UPI instead
                    </button>
                  )}
                </Notice>
              )}
            </section>

            <section aria-labelledby="policy-title" className="border-t border-sand pt-8">
              <h2 id="policy-title" className="text-2xl">
                Cancellation policy
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-ink-soft">{booking.cancellationPolicy}</p>
              {booking.guaranteePolicy.length > 0 && (
                <>
                  <h3 className="mt-6 text-lg">How we hold your room</h3>
                  <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-ink-soft">
                    {booking.guaranteePolicy.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </>
              )}
              <label className="mt-6 flex cursor-pointer items-start gap-3 text-sm">
                <input type="checkbox" {...register('terms')} className="mt-0.5 h-4 w-4 accent-[var(--color-forest)]" aria-invalid={!!formState.errors.terms} />
                <span>I have read the cancellation policy and how rooms are held, and agree to the booking terms. Government photo ID is required for every adult at check-in.</span>
              </label>
              {formState.errors.terms && (
                <p role="alert" className="mt-2 text-sm text-danger">
                  {formState.errors.terms.message}
                </p>
              )}
            </section>

            {submitError && (
              <Notice tone="danger">
                <span role="alert">{submitError}</span>
              </Notice>
            )}
            <Button type="submit" size="lg" className="w-full sm:w-auto" loading={formState.isSubmitting}>
              Confirm booking
            </Button>
          </form>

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
