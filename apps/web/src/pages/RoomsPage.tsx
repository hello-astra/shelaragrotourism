import { diffDays, formatMoney, type AvailabilityCategoryDTO, type HoldDTO } from '@hms/shared';
import { Check, Info, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { RoomCard, RoomSpecs } from '@/components/rooms/RoomCard';
import { SearchBar } from '@/components/search/SearchBar';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Select } from '@/components/ui/Field';
import { ImageCarousel, Lightbox } from '@/components/ui/Media';
import { Reveal } from '@/components/ui/Reveal';
import { EmptyState, ErrorState, Notice } from '@/components/ui/States';
import { Stepper } from '@/components/ui/Stepper';
import { api, isApiError } from '@/lib/api';
import { useCheckout } from '@/lib/checkout-store';
import { cn, extraGuestPerNight, guestsLabel, plural, restrictionMessage, roundRupee, searchFromParams, searchToParams, stayLabel, stayRestrictionMessages } from '@/lib/format';
import { useAvailability, useCategories, useSite } from '@/lib/queries';
import { usePageMeta } from '@/lib/seo';
import type { PublicCategory, SearchParams, SelectedRoom } from '@/lib/types';
import { useBookingEngine } from '@/components/booking/StayflexiEngine';

const BUDGETS = [
  { value: '', label: 'Any budget' },
  { value: '0-500000', label: 'Under ₹5,000 / night' },
  { value: '500000-800000', label: '₹5,000 – ₹8,000 / night' },
  { value: '800000-1200000', label: '₹8,000 – ₹12,000 / night' },
  { value: '1200000-', label: 'Over ₹12,000 / night' },
];

function parseBudget(value: string): { minPrice?: number; maxPrice?: number } {
  const [min, max] = value.split('-');
  return { minPrice: min ? Number(min) : undefined, maxPrice: max ? Number(max) : undefined };
}

/** Codes that block online booking for a category (occupancy and partial availability are handled per room). */
const blocking = (r: string) => !r.startsWith('ONLY_') && r !== 'OCCUPANCY' && r !== 'SOLD_OUT';

let keySeq = 0;
const nextKey = () => `r${Date.now()}${keySeq++}`;

function defaultOccupancy(category: Pick<PublicCategory, 'maxAdults' | 'maxChildren' | 'maxOccupancy'>, search: SearchParams) {
  const adults = Math.min(category.maxAdults, Math.max(1, Math.ceil(search.adults / search.rooms)));
  const children = Math.min(category.maxChildren, category.maxOccupancy - adults, Math.ceil(search.children / search.rooms));
  return { adults, children: Math.max(0, children) };
}

function estimate(room: SelectedRoom, option: AvailabilityCategoryDTO | undefined, category: PublicCategory | undefined, nights: number): number {
  if (!option) return 0;
  const roomCharge = option.nightly.reduce((s, n) => s + n.rate, 0);
  return roomCharge + (category ? extraGuestPerNight(category, room.adults, room.children) * nights : 0);
}

function SelectionList({
  selection,
  categories,
  onChange,
  onRemove,
}: {
  selection: SelectedRoom[];
  categories: Map<string, PublicCategory>;
  onChange: (key: string, patch: Partial<SelectedRoom>) => void;
  onRemove: (key: string) => void;
}) {
  return (
    <ol className="divide-y divide-sand">
      {selection.map((room, i) => {
        const cat = categories.get(room.categoryId);
        return (
          <li key={room.key} className="py-4">
            <div className="flex items-start justify-between gap-3">
              <p className="font-medium">
                Room {i + 1} <span className="text-ink-muted">· {room.categoryName}</span>
              </p>
              <button type="button" onClick={() => onRemove(room.key)} className="p-1 text-ink-muted hover:text-danger" aria-label={`Remove room ${i + 1}`}>
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
            {cat && (
              <div className="mt-1">
                <Stepper compact label="Adults" value={room.adults} min={1} max={Math.min(cat.maxAdults, cat.maxOccupancy - room.children)} onChange={(adults) => onChange(room.key, { adults })} />
                <Stepper compact label="Children" value={room.children} min={0} max={Math.max(0, Math.min(cat.maxChildren, cat.maxOccupancy - room.adults))} onChange={(children) => onChange(room.key, { children })} />
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

export default function RoomsPage() {
  const { data: site } = useSite();
  const booking = site!.booking;
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const search = useMemo(() => searchFromParams(params, booking.today), [params, booking.today]);
  const categoryFilter = params.get('category') ?? '';
  const budget = params.get('budget') ?? '';
  const filters = useMemo(() => ({ categoryId: categoryFilter || undefined, ...parseBudget(budget) }), [categoryFilter, budget]);
  const availability = useAvailability(search, filters);
  const categories = useCategories();
  const categoryMap = useMemo(() => new Map((categories.data ?? []).map((c) => [c._id, c])), [categories.data]);
  const checkout = useCheckout();
  const bookingEngine = useBookingEngine();
  const [selection, setSelection] = useState<SelectedRoom[]>([]);
  const [busy, setBusy] = useState(false);
  const [holdError, setHoldError] = useState<string | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [lightbox, setLightbox] = useState<{ images: AvailabilityCategoryDTO['category']['images']; index: number } | null>(null);
  usePageMeta({ title: 'Our rooms', description: 'Live availability and our best direct rates.' });

  const searchKey = search ? `${search.checkIn}|${search.checkOut}` : '';
  useEffect(() => {
    // Keep a previous selection only when returning with the same dates.
    if (search && checkout.search && checkout.search.checkIn === search.checkIn && checkout.search.checkOut === search.checkOut && checkout.selection.length) {
      setSelection(checkout.selection);
    } else setSelection([]);
    setHoldError(null);
  }, [searchKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const nights = search ? diffDays(search.checkIn, search.checkOut) : 0;
  const options = availability.data?.categories ?? [];
  const optionMap = new Map(options.map((o) => [o.category._id, o]));
  const total = selection.reduce((s, r) => s + estimate(r, optionMap.get(r.categoryId), categoryMap.get(r.categoryId), nights), 0);
  const selectedAdults = selection.reduce((s, r) => s + r.adults, 0);
  const selectedChildren = selection.reduce((s, r) => s + r.children, 0);

  const updateParams = (next: Record<string, string>) => {
    const merged = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) {
      if (v) merged.set(k, v);
      else merged.delete(k);
    }
    setParams(merged, { replace: false });
  };

  const add = (option: AvailabilityCategoryDTO) => {
    if (!search) return;
    if (selection.length >= booking.maxRoomsPerBooking) {
      toast.info(`You can book up to ${booking.maxRoomsPerBooking} rooms online. For more, please contact us.`);
      return;
    }
    const cat = categoryMap.get(option.category._id) ?? (option.category as unknown as PublicCategory);
    setSelection((s) => [
      ...s,
      { key: nextKey(), categoryId: option.category._id, categoryName: option.category.name, slug: option.category.slug, image: option.category.images[0]?.url, ...defaultOccupancy(cat, search) },
    ]);
  };
  const removeOne = (categoryId: string) =>
    setSelection((s) => {
      const idx = s.map((r) => r.categoryId).lastIndexOf(categoryId);
      return idx < 0 ? s : s.filter((_, i) => i !== idx);
    });
  const change = (key: string, patch: Partial<SelectedRoom>) => setSelection((s) => s.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const remove = (key: string) => setSelection((s) => s.filter((r) => r.key !== key));

  const continueToBook = async () => {
    if (bookingEngine.open()) return; // Stayflexi booking engine: no hold of our own
    if (!search || !selection.length) return;
    setBusy(true);
    setHoldError(null);
    try {
      // Free any earlier hold from this browser before taking a new one.
      const previous = checkout.hold;
      if (previous && new Date(previous.expiresAt) > new Date()) {
        await api(`/public/holds/${previous.id}`, { method: 'DELETE', headers: { 'X-Hold-Token': previous.token }, auth: false }).catch(() => undefined);
      }
      const hold = await api<HoldDTO>('/public/holds', {
        method: 'POST',
        body: { checkIn: search.checkIn, checkOut: search.checkOut, rooms: selection.map((r) => ({ categoryId: r.categoryId, adults: r.adults, children: r.children })) },
      });
      checkout.startCheckout({ id: hold._id, token: hold.holdToken!, expiresAt: hold.expiresAt, quote: hold.quote! }, search, selection);
      navigate('/book');
    } catch (err) {
      if (isApiError(err, 'ROOM_NOT_AVAILABLE')) {
        setHoldError('Sorry — some of those rooms were just booked by another guest. We have refreshed availability; please review your selection.');
        void availability.refetch();
      } else if (isApiError(err, 'STAY_RESTRICTED')) {
        setHoldError(`${err.message}: ${stayRestrictionMessages((err.details as { reasons?: string[] } | undefined)?.reasons).join(', ')}.`);
      } else setHoldError(isApiError(err) ? err.message : 'We could not hold these rooms. Please try again.');
      setReviewOpen(false);
    } finally {
      setBusy(false);
    }
  };

  const filtered = (categories.data ?? []).filter((c) => {
    if (categoryFilter && c._id !== categoryFilter) return false;
    const { minPrice, maxPrice } = parseBudget(budget);
    if (minPrice != null && c.basePrice < minPrice) return false;
    if (maxPrice != null && c.basePrice > maxPrice) return false;
    return true;
  });

  const summary = selection.length > 0 && search && (
    <>
      <p className="eyebrow text-brass-dark">Your selection</p>
      <p className="mt-2 text-sm text-ink-soft">{stayLabel(search.checkIn, search.checkOut)}</p>
      <SelectionList selection={selection} categories={categoryMap} onChange={change} onRemove={remove} />
      <div className="border-t border-ink/15 pt-4">
        <div className="flex items-baseline justify-between">
          <span className="text-sm text-ink-soft">Estimated total</span>
          <span className="font-display text-3xl tabular">{formatMoney(total)}</span>
        </div>
        <p className="mt-1 text-xs text-ink-muted">
          {plural(selection.length, 'room')} · {guestsLabel(selectedAdults, selectedChildren)}. Offers and the final price are confirmed on the next step.
        </p>
        {(selectedAdults < search.adults || selectedChildren < search.children) && (
          <p className="mt-2 flex gap-2 text-xs text-brass-dark">
            <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> Your search was for {guestsLabel(search.adults, search.children)} — add rooms or guests if needed.
          </p>
        )}
      </div>
    </>
  );

  return (
    <div className="container-page py-12 md:py-16">
      <header className="max-w-3xl">
        <p className="eyebrow text-brass-dark">Stay with us</p>
        <h1 className="mt-3 text-5xl md:text-6xl">Our rooms</h1>
      </header>

      <SearchBar variant="bar" className="mt-10" initial={search} onSearch={(s) => updateParams(searchToParams(s))} />

      <div className="mt-6 flex flex-wrap items-center gap-4">
        <div className="w-full sm:w-56">
          <label className="sr-only" htmlFor="filter-category">
            Room type
          </label>
          <Select id="filter-category" value={categoryFilter} onChange={(e) => updateParams({ category: e.target.value })} className="py-2.5 text-sm">
            <option value="">All room types</option>
            {(categories.data ?? []).map((c) => (
              <option key={c._id} value={c._id}>
                {c.name}
              </option>
            ))}
          </Select>
        </div>
        <div className="w-full sm:w-64">
          <label className="sr-only" htmlFor="filter-budget">
            Budget per night
          </label>
          <Select id="filter-budget" value={budget} onChange={(e) => updateParams({ budget: e.target.value })} className="py-2.5 text-sm">
            {BUDGETS.map((b) => (
              <option key={b.value} value={b.value}>
                {b.label}
              </option>
            ))}
          </Select>
        </div>
        {(categoryFilter || budget) && (
          <button type="button" className="eyebrow text-brass-dark hover:underline" onClick={() => updateParams({ category: '', budget: '' })}>
            Clear filters
          </button>
        )}
        {search && availability.isFetching && <span className="text-xs text-ink-muted">Checking live availability…</span>}
      </div>

      {!search ? (
        <>
          <Notice className="mt-10">Choose your dates above to see live availability and the exact price for your stay. Prices below are starting rates per night.</Notice>
          {categories.isError ? (
            <ErrorState error={categories.error} onRetry={() => void categories.refetch()} />
          ) : (
            <div className="mt-12 grid gap-14 md:grid-cols-2 lg:grid-cols-3 lg:gap-10">
              {filtered.map((c, i) => (
                <Reveal key={c._id} delay={(i % 3) * 0.06}>
                  <RoomCard category={c} />
                </Reveal>
              ))}
              {categories.isSuccess && !filtered.length && <EmptyState title="No rooms match these filters" className="col-span-full" />}
            </div>
          )}
        </>
      ) : (
        <div className="mt-10 grid gap-10 lg:grid-cols-[1fr_340px]">
          <div>
            {holdError && (
              <Notice tone="danger" className="mb-6">
                <span role="alert">{holdError}</span>
              </Notice>
            )}
            {availability.isError ? (
              <ErrorState error={availability.error} onRetry={() => void availability.refetch()} title="We could not check availability" />
            ) : availability.isPending ? (
              <div className="space-y-8" aria-busy="true">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="grid animate-pulse gap-6 md:grid-cols-[44%_1fr]">
                    <div className="aspect-[3/2] bg-sand" />
                    <div className="space-y-4 py-2">
                      <div className="h-8 w-2/3 bg-sand" />
                      <div className="h-4 w-full bg-sand/70" />
                      <div className="h-4 w-4/5 bg-sand/70" />
                    </div>
                  </div>
                ))}
              </div>
            ) : options.length === 0 ? (
              <EmptyState title="No rooms match these filters">Try another budget or room type, or different dates.</EmptyState>
            ) : (
              <ul className="space-y-10" aria-label="Available rooms">
                {options.map((option) => {
                  const cat = categoryMap.get(option.category._id);
                  const selectedCount = selection.filter((r) => r.categoryId === option.category._id).length;
                  const blockers = option.restrictions.filter(blocking);
                  const soldOut = option.available === 0;
                  const canAdd = !soldOut && !blockers.length && selectedCount < option.available && selection.length < booking.maxRoomsPerBooking;
                  const detailHref = `/rooms/${option.category.slug}?${new URLSearchParams(searchToParams(search))}`;
                  return (
                    <li key={option.category._id}>
                      <Reveal as="article" className={cn('grid gap-6 border-b border-sand pb-10 md:grid-cols-[44%_1fr] md:gap-8', (soldOut || blockers.length > 0) && 'opacity-70')}>
                        <ImageCarousel images={option.category.images} label={`${option.category.name} photos`} onOpen={(index) => setLightbox({ images: option.category.images, index })} />
                        <div className="flex flex-col">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <h2 className="text-3xl">
                              <Link to={detailHref} className="hover:text-brass-dark">
                                {option.category.name}
                              </Link>
                            </h2>
                            {selectedCount > 0 && (
                              <span className="eyebrow inline-flex items-center gap-1 bg-forest px-2.5 py-1 text-ivory">
                                <Check className="h-3.5 w-3.5" aria-hidden="true" /> {selectedCount} selected
                              </span>
                            )}
                          </div>
                          <p className="mt-2 text-[0.95rem] leading-relaxed text-ink-soft">{option.category.shortDescription}</p>
                          <RoomSpecs category={option.category} className="mt-4" />
                          {option.category.amenities.length > 0 && (
                            <p className="mt-3 text-sm text-ink-muted">{option.category.amenities.slice(0, 4).join(' · ')}</p>
                          )}
                          <div className="mt-4 space-y-1 text-sm">
                            {soldOut ? (
                              <p className="font-medium text-danger">{restrictionMessage(option.restrictions.includes('NO_ROOMS') ? 'NO_ROOMS' : 'SOLD_OUT')}</p>
                            ) : blockers.length ? (
                              blockers.map((r) => (
                                <p key={r} className="font-medium text-danger">
                                  {restrictionMessage(r)}
                                </p>
                              ))
                            ) : option.available <= 3 ? (
                              <p className="font-medium text-brass-dark">Only {plural(option.available, 'room')} left</p>
                            ) : null}
                            {option.restrictions.includes('OCCUPANCY') && !soldOut && <p className="text-brass-dark">{restrictionMessage('OCCUPANCY')}</p>}
                          </div>
                          <div className="mt-auto flex flex-wrap items-end justify-between gap-5 pt-6">
                            <div>
                              <p className="font-display text-3xl tabular">{formatMoney(option.stayTotal)}</p>
                              <p className="text-xs text-ink-muted">
                                {plural(nights, 'night')}, 1 room · {formatMoney(roundRupee(option.averageNightly))} avg / night
                              </p>
                            </div>
                            {selectedCount === 0 ? (
                              <Button onClick={() => add(option)} disabled={!canAdd}>
                                {option.restrictions.includes('NO_ROOMS') ? 'Not open yet' : soldOut ? 'Sold out' : 'Select room'}
                              </Button>
                            ) : (
                              <div className="w-48">
                                <Stepper
                                  label="Rooms"
                                  value={selectedCount}
                                  min={0}
                                  max={selectedCount + (canAdd ? 1 : 0)}
                                  onChange={(v) => (v > selectedCount ? add(option) : removeOne(option.category._id))}
                                />
                              </div>
                            )}
                          </div>
                          {cat && cat.baseOccupancy < cat.maxOccupancy && (
                            <p className="mt-3 text-xs text-ink-muted">
                              Rate includes {plural(cat.baseOccupancy, 'guest')}; extra adult {formatMoney(cat.extraAdultPrice)}
                              {cat.extraChildPrice ? `, extra child ${formatMoney(cat.extraChildPrice)}` : ''} per night.
                            </p>
                          )}
                        </div>
                      </Reveal>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <aside className="hidden lg:block" aria-label="Your selection">
            <div className="sticky top-28 border border-sand bg-white/70 p-6">
              {summary || (
                <>
                  <p className="eyebrow text-brass-dark">Your stay</p>
                  <p className="mt-2 font-display text-2xl">{stayLabel(search.checkIn, search.checkOut)}</p>
                  <p className="mt-1 text-sm text-ink-soft">{guestsLabel(search.adults, search.children, search.rooms)}</p>
                  <p className="mt-5 text-sm text-ink-muted">Select one or more rooms to continue. You can mix room types.</p>
                </>
              )}
              {selection.length > 0 && (
                <Button className="mt-6 w-full" size="lg" onClick={continueToBook} loading={busy}>
                  Continue to book
                </Button>
              )}
              <p className="mt-4 text-xs text-ink-muted">Rooms are held for {booking.holdMinutes} minutes while you complete your booking.</p>
            </div>
          </aside>
        </div>
      )}

      {search && selection.length > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-sand bg-ivory/95 p-3 backdrop-blur lg:hidden">
          <div className="flex items-center justify-between gap-3">
            <button type="button" onClick={() => setReviewOpen(true)} className="text-left">
              <span className="block text-xs text-ink-muted">{plural(selection.length, 'room')} · review</span>
              <span className="font-display text-2xl tabular">{formatMoney(total)}</span>
            </button>
            <Button onClick={continueToBook} loading={busy}>
              Continue
            </Button>
          </div>
        </div>
      )}
      <Dialog open={reviewOpen} onClose={() => setReviewOpen(false)} title="Your selection" footer={<Button onClick={continueToBook} loading={busy}>Continue to book</Button>}>
        {summary}
      </Dialog>
      <Lightbox images={lightbox?.images ?? []} index={lightbox?.index ?? null} onClose={() => setLightbox(null)} onIndex={(index) => setLightbox((l) => (l ? { ...l, index } : l))} />
    </div>
  );
}
