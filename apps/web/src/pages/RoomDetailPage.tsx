import { addDays, diffDays, eachNight, formatMoney, type HoldDTO } from '@hms/shared';
import { ArrowLeft, Check, Clock } from 'lucide-react';
import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { DayButton, DayPicker, type DateRange, type DayButtonProps } from 'react-day-picker';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { RoomSpecs } from '@/components/rooms/RoomCard';
import { DateRangeField, GuestsField } from '@/components/search/SearchBar';
import { Button, ButtonLink } from '@/components/ui/Button';
import { Lightbox } from '@/components/ui/Media';
import { Reveal } from '@/components/ui/Reveal';
import { EmptyState, ErrorState, Notice, PageLoader } from '@/components/ui/States';
import { api, isApiError } from '@/lib/api';
import { useCheckout } from '@/lib/checkout-store';
import { cn, fromLocalDate, plural, restrictionMessage, roundRupee, searchFromParams, searchToParams, sized, stayRestrictionMessages, to12h, toLocalDate } from '@/lib/format';
import { useAvailability, useCategory, useCategoryCalendar, useSite, type CalendarDay } from '@/lib/queries';
import { usePageMeta } from '@/lib/seo';
import type { SearchParams } from '@/lib/types';
import { useBookingEngine } from '@/components/booking/StayflexiEngine';

const RatesContext = createContext<Map<string, CalendarDay>>(new Map());

const compact = (paise: number) => {
  const r = paise / 100;
  return r >= 1000 ? `₹${(r / 1000).toFixed(r >= 10000 ? 0 : 1).replace(/\.0$/, '')}k` : `₹${r}`;
};

function PriceDayButton(props: DayButtonProps) {
  const rates = useContext(RatesContext);
  const { day, modifiers, children, ...rest } = props;
  const info = rates.get(fromLocalDate(day.date));
  const soldOut = !!info && (info.available === 0 || info.stopSell);
  return (
    <DayButton day={day} modifiers={modifiers} {...rest}>
      <span className="flex flex-col items-center leading-none">
        <span>{children}</span>
        {!modifiers.disabled && !modifiers.outside && info && (
          <span className={cn('mt-1 text-[0.6rem] font-medium', soldOut ? 'text-danger' : modifiers.selected ? '' : 'text-ink-muted')}>{info.onSale === false ? 'Not open' : soldOut ? 'Full' : compact(info.rate)}</span>
        )}
      </span>
    </DayButton>
  );
}

export default function RoomDetailPage() {
  const { slug } = useParams();
  const { data: site } = useSite();
  const booking = site!.booking;
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const checkout = useCheckout();
  const bookingEngine = useBookingEngine();
  const category = useCategory(slug);
  const search = useMemo(() => searchFromParams(params, booking.today), [params, booking.today]);
  const [guests, setGuests] = useState({ adults: search?.adults ?? 2, children: search?.children ?? 0, rooms: search?.rooms ?? 1 });
  const [month, setMonth] = useState(() => toLocalDate(search?.checkIn ?? booking.today));
  const [calendarMessage, setCalendarMessage] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const monthStart = fromLocalDate(new Date(month.getFullYear(), month.getMonth(), 1));
  const calendarFrom = monthStart < booking.today ? booking.today : monthStart;
  const calendarTo = fromLocalDate(new Date(month.getFullYear(), month.getMonth() + 2, 0));
  const calendar = useCategoryCalendar(slug, calendarFrom, calendarTo);
  const rates = useMemo(() => new Map((calendar.data ?? []).map((d) => [d.date, d])), [calendar.data]);
  // Two months only when the calendar's own box can hold them (the column is narrower than the
  // window suggests once the booking sidebar sits beside it), and re-evaluated on resize.
  const [calendarWidth, setCalendarWidth] = useState(0);
  const measureCalendar = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => setCalendarWidth(entry.contentRect.width));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const effectiveSearch: SearchParams | null = search ? { ...search, ...guests, adults: Math.max(guests.adults, guests.rooms) } : null;
  const availability = useAvailability(effectiveSearch, { categoryId: category.data?._id });
  const option = availability.data?.categories[0];

  usePageMeta({ title: category.data?.name, description: category.data?.shortDescription, image: category.data?.images[0]?.url });

  if (category.isPending) return <PageLoader />;
  if (category.isError) {
    return isApiError(category.error, 'NOT_FOUND') || (category.error as { status?: number }).status === 404 ? (
      <EmptyState title="This room is not available" action={<ButtonLink to="/rooms">See all rooms</ButtonLink>} className="py-32" />
    ) : (
      <ErrorState error={category.error} onRetry={() => void category.refetch()} />
    );
  }
  const room = category.data;
  const images = room.images;

  const setDates = (checkIn: string, checkOut: string) => {
    setParams(new URLSearchParams(searchToParams({ checkIn, checkOut, ...guests })), { replace: true });
  };

  const onCalendarSelect = (selected: DateRange | undefined, clicked: Date) => {
    // With a stay already chosen, a click starts a new one rather than stretching the old range.
    const range = search ? { from: clicked, to: undefined } : selected;
    if (!range?.from) return;
    const from = fromLocalDate(range.from);
    const to = range.to ? fromLocalDate(range.to) : null;
    if (!to || to === from) {
      setCalendarMessage('Now choose your check-out date');
      setParams(new URLSearchParams({ checkIn: from }), { replace: true });
      return;
    }
    const nights = diffDays(from, to);
    if (nights > booking.maxNights) {
      setCalendarMessage(`Stays are limited to ${booking.maxNights} nights online.`);
      return;
    }
    const full = eachNight(from, to).find((d) => {
      const info = rates.get(d);
      return info && (info.available === 0 || info.stopSell);
    });
    if (full) {
      setCalendarMessage(`Fully booked on ${toLocalDate(full).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} — please choose other dates.`);
      return;
    }
    setCalendarMessage(null);
    setDates(from, to);
  };

  const reserve = async () => {
    if (bookingEngine.open()) return; // Stayflexi booking engine: no hold of our own
    if (!effectiveSearch || !option) return;
    setBusy(true);
    setError(null);
    try {
      const previous = checkout.hold;
      if (previous && new Date(previous.expiresAt) > new Date()) {
        await api(`/public/holds/${previous.id}`, { method: 'DELETE', headers: { 'X-Hold-Token': previous.token }, auth: false }).catch(() => undefined);
      }
      const per = (total: number, i: number) => Math.floor(total / effectiveSearch.rooms) + (i < total % effectiveSearch.rooms ? 1 : 0);
      const selection = Array.from({ length: effectiveSearch.rooms }, (_, i) => ({
        key: `${room._id}-${i}`,
        categoryId: room._id,
        categoryName: room.name,
        slug: room.slug,
        image: images[0]?.url,
        adults: Math.max(1, Math.min(room.maxAdults, per(effectiveSearch.adults, i))),
        children: Math.min(room.maxChildren, per(effectiveSearch.children, i)),
      }));
      const hold = await api<HoldDTO>('/public/holds', {
        method: 'POST',
        body: { checkIn: effectiveSearch.checkIn, checkOut: effectiveSearch.checkOut, rooms: selection.map((r) => ({ categoryId: r.categoryId, adults: r.adults, children: r.children })) },
      });
      checkout.startCheckout({ id: hold._id, token: hold.holdToken!, expiresAt: hold.expiresAt, quote: hold.quote! }, effectiveSearch, selection);
      navigate('/book');
    } catch (err) {
      if (isApiError(err, 'STAY_RESTRICTED')) setError(stayRestrictionMessages((err.details as { reasons?: string[] } | undefined)?.reasons).join('. '));
      else if (isApiError(err, 'ROOM_NOT_AVAILABLE')) {
        setError('Those rooms were just booked by another guest. Availability has been refreshed.');
        void availability.refetch();
        void calendar.refetch();
      } else setError(isApiError(err) ? err.message : 'We could not hold the room. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const restrictions = option?.restrictions.filter((r) => !r.startsWith('ONLY_') && !(r === 'SOLD_OUT' && option.restrictions.includes('NO_ROOMS'))) ?? [];
  const enough = option ? option.available >= (effectiveSearch?.rooms ?? 1) : false;
  const nights = search ? diffDays(search.checkIn, search.checkOut) : 0;
  const notOnSale = !!calendar.data?.length && calendar.data.every((d) => d.onSale === false);
  const soldOutDates = (calendar.data ?? []).filter((d) => d.available === 0 || d.stopSell).map((d) => toLocalDate(d.date));
  const paragraphs = room.description.split(/\n{2,}/).filter(Boolean);

  return (
    <article>
      <div className="container-page pt-8">
        <Link to={`/rooms${search ? `?${new URLSearchParams(searchToParams(search))}` : ''}`} className="eyebrow inline-flex items-center gap-2 text-ink-muted hover:text-ink">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> All rooms
        </Link>
        <header className="mt-6 flex flex-col justify-between gap-4 md:flex-row md:items-end">
          <div>
            <p className="eyebrow text-brass-dark">{room.view ? `${room.view} view` : 'Room'}</p>
            <h1 className="mt-3 text-5xl md:text-6xl">{room.name}</h1>
          </div>
          <p className="text-ink-soft">
            From <span className="font-display text-3xl text-ink">{formatMoney(room.basePrice)}</span> / night
          </p>
        </header>
      </div>

      {images.length > 0 && (
        <div className="container-page mt-10">
          {/* Layout adapts to the number of photos: hero + up to four tiles, always filling the frame. */}
          <div
            className={cn(
              'grid gap-3 md:h-[540px]',
              images.length === 2 && 'md:grid-cols-[2fr_1fr]',
              images.length === 3 && 'md:grid-cols-[2fr_1fr] md:grid-rows-2',
              images.length >= 4 && 'md:grid-cols-4 md:grid-rows-2',
            )}
          >
            {images.slice(0, 5).map((img, i) => {
              const shown = Math.min(images.length, 5);
              const hero = i === 0;
              const span = hero
                ? images.length === 3
                  ? 'md:row-span-2'
                  : images.length >= 4
                    ? 'md:col-span-2 md:row-span-2'
                    : ''
                : images.length === 4 && i === 3
                  ? 'md:col-span-2'
                  : '';
              return (
                <button
                  key={img.url + i}
                  type="button"
                  onClick={() => setLightbox(i)}
                  className={cn('group relative overflow-hidden bg-sand md:aspect-auto', hero ? 'aspect-[3/2] md:h-full' : 'hidden md:block', span)}
                  aria-label={`Open photo ${i + 1} of ${images.length}`}
                >
                  <img src={sized(img.url, hero ? 1600 : 800)} alt={img.alt ?? ''} className="h-full w-full object-cover transition-transform duration-[1.2s] group-hover:scale-105" loading={hero ? 'eager' : 'lazy'} />
                  {i === shown - 1 && images.length > 5 && <span className="absolute inset-0 grid place-items-center bg-ink/45 font-display text-2xl text-white">+{images.length - 5} photos</span>}
                </button>
              );
            })}
          </div>
          {images.length > 1 && (
            <button type="button" onClick={() => setLightbox(0)} className="eyebrow mt-3 text-brass-dark hover:underline md:hidden">
              View all {images.length} photos
            </button>
          )}
          <Lightbox images={images} index={lightbox} onClose={() => setLightbox(null)} onIndex={setLightbox} />
        </div>
      )}

      <div className="container-page grid gap-14 py-14 lg:grid-cols-[1fr_400px] lg:gap-20">
        <div>
          <Reveal>
            <p className="font-display text-2xl leading-snug text-ink">{room.shortDescription}</p>
            {paragraphs.map((p, i) => (
              <p key={i} className="mt-5 leading-[1.9] text-ink-soft">
                {p}
              </p>
            ))}
            <RoomSpecs category={room} className="mt-8 border-y border-sand py-5" />
          </Reveal>

          {room.amenities.length > 0 && (
            <Reveal className="mt-12">
              <h2 className="text-3xl">In the room</h2>
              <ul className="mt-6 grid gap-x-8 gap-y-3 sm:grid-cols-2">
                {room.amenities.map((a) => (
                  <li key={a} className="flex items-center gap-3 text-[0.97rem]">
                    <Check className="h-4 w-4 text-brass" aria-hidden="true" /> {a}
                  </li>
                ))}
              </ul>
            </Reveal>
          )}

          <Reveal className="mt-12">
            <h2 className="text-3xl">Occupancy</h2>
            <p className="mt-4 leading-relaxed text-ink-soft">
              Sleeps up to {plural(room.maxOccupancy, 'guest')} ({plural(room.maxAdults, 'adult')}
              {room.maxChildren ? ` and ${plural(room.maxChildren, 'child', 'children')}` : ''}). The rate includes {plural(room.baseOccupancy, 'guest')}
              {room.extraAdultPrice || room.extraChildPrice
                ? `; additional guests are ${[room.extraAdultPrice ? `${formatMoney(room.extraAdultPrice)} per adult` : '', room.extraChildPrice ? `${formatMoney(room.extraChildPrice)} per child` : ''].filter(Boolean).join(' and ')} per night.`
                : '.'}
            </p>
          </Reveal>

          <Reveal className="mt-12">
            <h2 className="text-3xl">Availability &amp; prices</h2>
            <p className="mt-2 text-sm text-ink-muted">Nightly prices for one room. Select your check-in and check-out dates.</p>
            <div ref={measureCalendar} className="mt-6 overflow-x-auto border border-sand bg-white/60 p-4">
              <RatesContext.Provider value={rates}>
                <DayPicker
                  mode="range"
                  month={month}
                  onMonthChange={setMonth}
                  numberOfMonths={calendarWidth >= 616 ? 2 : 1}
                  startMonth={toLocalDate(booking.today)}
                  endMonth={toLocalDate(addDays(booking.today, booking.maxAdvanceDays))}
                  disabled={[{ before: toLocalDate(booking.today) }, { after: toLocalDate(addDays(booking.today, booking.maxAdvanceDays)) }]}
                  selected={search ? { from: toLocalDate(search.checkIn), to: toLocalDate(search.checkOut) } : params.get('checkIn') ? { from: toLocalDate(params.get('checkIn')!), to: undefined } : undefined}
                  onSelect={onCalendarSelect}
                  modifiers={{ soldOut: soldOutDates }}
                  modifiersClassNames={{ soldOut: 'line-through decoration-danger/60' }}
                  components={{ DayButton: PriceDayButton }}
                  weekStartsOn={1}
                  style={{ ['--rdp-day-height' as string]: '3.4rem', ['--rdp-day_button-height' as string]: '3.2rem', ['--rdp-day_button-border-radius' as string]: '6px' }}
                />
              </RatesContext.Provider>
              <p className="mt-2 min-h-5 text-sm text-ink-muted" aria-live="polite">
                {calendarMessage ?? (calendar.isFetching ? 'Updating prices…' : notOnSale ? 'This room is not open for online booking yet. Please contact us to check your dates.' : '')}
              </p>
            </div>
          </Reveal>

          <Reveal className="mt-12">
            <h2 className="text-3xl">Good to know</h2>
            <ul className="mt-5 space-y-3 text-ink-soft">
              <li className="flex gap-3">
                <Clock className="mt-1 h-4 w-4 shrink-0 text-brass" aria-hidden="true" />
                Check-in from {site!.content.policies.checkInTime || to12h(booking.checkInTime)}, check-out until {site!.content.policies.checkOutTime || to12h(booking.checkOutTime)}.
              </li>
              {booking.cancellationPolicy && (
                <li className="flex gap-3">
                  <Check className="mt-1 h-4 w-4 shrink-0 text-brass" aria-hidden="true" />
                  {booking.cancellationPolicy}
                </li>
              )}
            </ul>
          </Reveal>
        </div>

        <aside aria-label="Book this room">
          <div className="sticky top-28 border border-sand bg-white/75 p-6 shadow-[var(--shadow-soft)]">
            <p className="eyebrow text-brass-dark">Reserve</p>
            <div className="mt-4 space-y-3">
              <DateRangeField tone="card" checkIn={search?.checkIn ?? null} checkOut={search?.checkOut ?? null} onChange={setDates} />
              <GuestsField
                tone="card"
                value={guests}
                onChange={(g) => {
                  setGuests(g);
                  if (search) setParams(new URLSearchParams(searchToParams({ ...search, ...g })), { replace: true });
                }}
              />
            </div>
            {!search ? (
              <p className="mt-5 text-sm text-ink-muted">Choose dates to see the price for your stay.</p>
            ) : availability.isPending ? (
              <p className="mt-5 text-sm text-ink-muted">Checking availability…</p>
            ) : availability.isError ? (
              <Notice tone="danger" className="mt-5">
                {isApiError(availability.error) ? availability.error.message : 'We could not check availability.'}
              </Notice>
            ) : option ? (
              <div className="mt-6">
                <div className="flex items-baseline justify-between">
                  <span className="text-sm text-ink-soft">
                    {plural(nights, 'night')} · {plural(effectiveSearch!.rooms, 'room')}
                  </span>
                  <span className="font-display text-3xl tabular">{formatMoney(option.stayTotal * effectiveSearch!.rooms)}</span>
                </div>
                <p className="text-right text-xs text-ink-muted">{formatMoney(roundRupee(option.averageNightly))} avg per room per night</p>
                {restrictions.length > 0 && (
                  <ul className="mt-4 space-y-1 text-sm text-danger">
                    {restrictions.map((r) => (
                      <li key={r}>{restrictionMessage(r)}</li>
                    ))}
                  </ul>
                )}
                {!restrictions.length && !enough && option.available > 0 && <p className="mt-4 text-sm text-danger">Only {plural(option.available, 'room')} left for these dates.</p>}
                {!restrictions.length && enough && option.available <= 3 && <p className="mt-4 text-sm text-brass-dark">Only {plural(option.available, 'room')} left</p>}
                {error && (
                  <p role="alert" className="mt-4 text-sm text-danger">
                    {error}
                  </p>
                )}
                <Button className="mt-6 w-full" size="lg" disabled={!enough || restrictions.length > 0} loading={busy} onClick={reserve}>
                  Reserve
                </Button>
                <p className="mt-3 text-center text-xs text-ink-muted">You won’t be charged yet. Offers apply at checkout.</p>
              </div>
            ) : (
              <p className="mt-5 text-sm text-ink-muted">This room is not available for the selected dates.</p>
            )}
          </div>
        </aside>
      </div>
    </article>
  );
}
