import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Field';
import { Notice } from '@/components/ui/States';
import { api, isApiError } from '@/lib/api';
import { usePageMeta } from '@/lib/seo';
import { saveBookingToken } from '@/lib/session-storage';
import type { BookingWithToken } from '@/lib/types';

export default function FindBookingPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [ref, setRef] = useState(params.get('ref') ?? '');
  const [contact, setContact] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  usePageMeta({ title: 'Find your booking' });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const reference = ref.trim().toUpperCase();
    if (reference.length < 6) return setError('Enter your booking reference, e.g. ARN-261120-7KQ2D.');
    if (contact.trim().length < 5) return setError('Enter the email address or mobile number used for the booking.');
    setBusy(true);
    try {
      const res = await api<BookingWithToken>('/public/bookings/lookup', { method: 'POST', body: { ref: reference, contact: contact.trim() }, auth: false });
      saveBookingToken(res.booking.ref, res.bookingToken);
      navigate(`/booking/${res.booking.ref}`);
    } catch (err) {
      setError(isApiError(err, 'NOT_FOUND') ? 'We could not find a booking with those details. Check the reference and the email or phone number used when booking.' : isApiError(err) ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="container-page grid gap-14 py-16 md:py-24 lg:grid-cols-2">
      <div>
        <p className="eyebrow text-brass-dark">Manage your stay</p>
        <h1 className="mt-3 text-5xl md:text-6xl">Find your booking</h1>
        <p className="mt-6 max-w-md leading-relaxed text-ink-soft">
          View your reservation, pay by UPI, or request a cancellation using your booking reference and the email address or mobile number you booked with.
        </p>
        <p className="mt-6 text-sm text-ink-muted">
          Have an account?{' '}
          <Link to="/login?next=/account/bookings" className="text-brass-dark underline underline-offset-4">
            Sign in to see all your bookings
          </Link>
          .
        </p>
      </div>
      <form onSubmit={submit} className="space-y-6 border border-sand bg-white/70 p-6 sm:p-10" noValidate>
        <Field label="Booking reference" required>
          {(p) => <Input {...p} value={ref} onChange={(e) => setRef(e.target.value.toUpperCase())} autoComplete="off" placeholder="ARN-261120-XXXXX" />}
        </Field>
        <Field label="Email or mobile number" required>
          {(p) => <Input {...p} value={contact} onChange={(e) => setContact(e.target.value)} autoComplete="email" />}
        </Field>
        {error && (
          <Notice tone="danger">
            <span role="alert">{error}</span>
          </Notice>
        )}
        <Button type="submit" size="lg" className="w-full" loading={busy}>
          Find booking
        </Button>
      </form>
    </div>
  );
}
