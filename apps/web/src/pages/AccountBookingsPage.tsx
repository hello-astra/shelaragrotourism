import { formatMoney, type GuestBookingDTO } from '@hms/shared';
import { ArrowRight } from 'lucide-react';
import { Link, Navigate } from 'react-router';
import { PaymentBadge, StatusBadge } from '@/components/booking/BookingBits';
import { ButtonLink } from '@/components/ui/Button';
import { EmptyState, ErrorState, PageLoader } from '@/components/ui/States';
import { useAuth } from '@/lib/auth-store';
import { plural, stayLabel } from '@/lib/format';
import { useMyBookings, useSite } from '@/lib/queries';
import { usePageMeta } from '@/lib/seo';

function BookingRow({ b }: { b: GuestBookingDTO }) {
  return (
    <li>
      <Link to={`/booking/${b.ref}`} className="group grid gap-4 border border-sand bg-white/70 p-6 transition-shadow hover:shadow-[var(--shadow-soft)] md:grid-cols-[1fr_auto] md:items-center">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <p className="font-sans text-lg font-semibold tracking-wider">{b.ref}</p>
            <StatusBadge status={b.status} />
            {b.status !== 'CANCELLED' && <PaymentBadge status={b.finance.paymentStatus} />}
          </div>
          <p className="mt-3 font-display text-2xl">{stayLabel(b.checkIn, b.checkOut)}</p>
          <p className="mt-1 text-sm text-ink-soft">
            {plural(b.rooms.length, 'room')}: {[...new Set(b.rooms.map((r) => r.categoryName))].join(', ')}
          </p>
        </div>
        <div className="flex items-center justify-between gap-6 md:justify-end">
          <div className="text-right">
            <p className="font-display text-2xl tabular">{formatMoney(b.pricing.grandTotal)}</p>
            {b.finance.balanceDue > 0 && b.status !== 'CANCELLED' && <p className="text-xs text-brass-dark">{formatMoney(b.finance.balanceDue)} due</p>}
          </div>
          <ArrowRight className="h-5 w-5 text-ink-muted transition-transform group-hover:translate-x-1" aria-hidden="true" />
        </div>
      </Link>
    </li>
  );
}

export default function AccountBookingsPage() {
  const { status, user } = useAuth();
  const { data: site } = useSite();
  const bookings = useMyBookings(!!user);
  usePageMeta({ title: 'My bookings' });

  if (status !== 'ready') return <PageLoader />;
  if (!user) return <Navigate to="/login?next=/account/bookings" replace />;
  if (bookings.isPending) return <PageLoader label="Loading your bookings" />;
  if (bookings.isError) return <ErrorState error={bookings.error} onRetry={() => void bookings.refetch()} />;

  const today = site!.booking.today;
  const upcoming = bookings.data.filter((b) => b.checkOut >= today && ['PENDING', 'CONFIRMED', 'CHECKED_IN'].includes(b.status)).sort((a, b) => a.checkIn.localeCompare(b.checkIn));
  const past = bookings.data.filter((b) => !upcoming.includes(b));

  return (
    <div className="container-page py-12 md:py-16">
      <p className="eyebrow text-brass-dark">Hello, {user.name.split(' ')[0]}</p>
      <h1 className="mt-3 text-5xl md:text-6xl">My bookings</h1>
      {!bookings.data.length ? (
        <EmptyState title="No bookings yet" action={<ButtonLink to="/rooms">Plan a stay</ButtonLink>}>
          Bookings you make while signed in appear here. Booked as a guest?{' '}
          <Link to="/find-booking" className="text-brass-dark underline underline-offset-4">
            Find it with your reference
          </Link>
          .
        </EmptyState>
      ) : (
        <div className="mt-10 space-y-14">
          <section aria-labelledby="upcoming">
            <h2 id="upcoming" className="text-3xl">
              Upcoming
            </h2>
            {upcoming.length ? (
              <ul className="mt-6 space-y-4">
                {upcoming.map((b) => (
                  <BookingRow key={b._id} b={b} />
                ))}
              </ul>
            ) : (
              <p className="mt-4 text-ink-soft">
                No upcoming stays.{' '}
                <Link to="/rooms" className="text-brass-dark underline underline-offset-4">
                  Plan your next visit
                </Link>
                .
              </p>
            )}
          </section>
          {past.length > 0 && (
            <section aria-labelledby="past">
              <h2 id="past" className="text-3xl">
                Past &amp; cancelled
              </h2>
              <ul className="mt-6 space-y-4">
                {past.map((b) => (
                  <BookingRow key={b._id} b={b} />
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
