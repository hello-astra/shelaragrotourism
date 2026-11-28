import { addDays, diffDays, type DateOnly } from '@hms/shared';
import { CalendarDays, Search, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { DayPicker, type DateRange } from 'react-day-picker';
import { useNavigate } from 'react-router';
import { cn, fromLocalDate, guestsLabel, searchToParams, toLocalDate } from '@/lib/format';
import { useSite } from '@/lib/queries';
import type { SearchParams } from '@/lib/types';
import { Button } from '../ui/Button';
import { Popover, useMediaQuery } from '../ui/Popover';
import { Stepper } from '../ui/Stepper';
import { useBookingEngine } from '@/components/booking/StayflexiEngine';

const fmt = (d: DateOnly) => toLocalDate(d).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });

export function DateRangeField({
  checkIn,
  checkOut,
  onChange,
  tone = 'light',
  className,
}: {
  checkIn: DateOnly | null;
  checkOut: DateOnly | null;
  onChange: (checkIn: DateOnly, checkOut: DateOnly) => void;
  tone?: 'light' | 'card';
  className?: string;
}) {
  const { data: site } = useSite();
  const wide = useMediaQuery('(min-width: 768px)');
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<DateRange | undefined>();
  const [message, setMessage] = useState<string | null>(null);
  const today = site?.booking.today ?? fromLocalDate(new Date());
  const maxNights = site?.booking.maxNights ?? 30;
  const lastDay = addDays(today, site?.booking.maxAdvanceDays ?? 365);

  useEffect(() => {
    if (open) {
      setDraft(checkIn && checkOut ? { from: toLocalDate(checkIn), to: toLocalDate(checkOut) } : undefined);
      setMessage(null);
    }
  }, [open, checkIn, checkOut]);

  const select = (selected: DateRange | undefined, clicked: Date) => {
    // With a stay already chosen, a click starts a new one rather than stretching the old range.
    const range = draft?.from && draft.to ? { from: clicked, to: undefined } : selected;
    if (!range?.from) {
      setDraft(undefined);
      return;
    }
    const from = fromLocalDate(range.from);
    const to = range.to ? fromLocalDate(range.to) : null;
    if (!to || to === from) {
      setDraft({ from: range.from, to: undefined });
      setMessage('Now choose your check-out date');
      return;
    }
    const nights = diffDays(from, to);
    if (nights > maxNights) {
      setDraft({ from: range.from, to: undefined });
      setMessage(`Stays are limited to ${maxNights} nights online — contact us for longer stays.`);
      return;
    }
    setDraft(range);
    setMessage(null);
    onChange(from, to);
    setOpen(false);
  };

  const nights = checkIn && checkOut ? diffDays(checkIn, checkOut) : 0;
  return (
    <Popover
      open={open}
      onClose={() => setOpen(false)}
      label="Choose your dates"
      className="w-max"
      sheet
      trigger={
        <button
          type="button"
          data-popover-trigger
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className={cn('flex w-full items-center gap-3 text-left', tone === 'card' ? 'border border-sand bg-white/70 px-4 py-3' : 'py-2', className)}
        >
          <CalendarDays className="h-5 w-5 shrink-0 text-brass" strokeWidth={1.5} aria-hidden="true" />
          <span className="min-w-0">
            <span className="eyebrow block text-ink-muted">Check-in — Check-out</span>
            <span className="block truncate text-[0.95rem] font-medium">
              {checkIn && checkOut ? `${fmt(checkIn)} — ${fmt(checkOut)}` : 'Select dates'}
              {nights > 0 && <span className="text-ink-muted"> · {nights} night{nights > 1 ? 's' : ''}</span>}
            </span>
          </span>
        </button>
      }
    >
      <DayPicker
        mode="range"
        selected={draft}
        onSelect={select}
        numberOfMonths={wide ? 2 : 1}
        // `draft` is only filled in after the picker mounts, so open on the chosen stay directly.
        defaultMonth={checkIn ? toLocalDate(checkIn) : toLocalDate(today)}
        startMonth={toLocalDate(today)}
        endMonth={toLocalDate(lastDay)}
        disabled={[{ before: toLocalDate(today) }, { after: toLocalDate(lastDay) }]}
        excludeDisabled
        weekStartsOn={1}
        className="mx-auto w-fit"
      />
      {/* w-0 + min-w-full: long messages wrap to the calendar's width instead of widening the panel. */}
      <div className="mt-3 flex w-0 min-w-full items-center justify-between gap-4 border-t border-sand pt-3 text-sm">
        <p className="text-ink-muted" aria-live="polite">
          {message ?? (draft?.from ? `Check-in ${fmt(fromLocalDate(draft.from))}` : 'Choose your check-in date')}
        </p>
        <button type="button" className="eyebrow text-brass-dark hover:underline" onClick={() => setOpen(false)}>
          Close
        </button>
      </div>
    </Popover>
  );
}

export function GuestsField({
  value,
  onChange,
  className,
  tone = 'light',
}: {
  value: Pick<SearchParams, 'adults' | 'children' | 'rooms'>;
  onChange: (v: Pick<SearchParams, 'adults' | 'children' | 'rooms'>) => void;
  className?: string;
  tone?: 'light' | 'card';
}) {
  const { data: site } = useSite();
  const [open, setOpen] = useState(false);
  const maxRooms = site?.booking.maxRoomsPerBooking ?? 6;
  return (
    <Popover
      open={open}
      onClose={() => setOpen(false)}
      label="Guests and rooms"
      align="right"
      className="w-[340px]"
      sheet
      trigger={
        <button
          type="button"
          data-popover-trigger
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className={cn('flex w-full items-center gap-3 text-left', tone === 'card' ? 'border border-sand bg-white/70 px-4 py-3' : 'py-2', className)}
        >
          <Users className="h-5 w-5 shrink-0 text-brass" strokeWidth={1.5} aria-hidden="true" />
          <span className="min-w-0">
            <span className="eyebrow block text-ink-muted">Guests</span>
            <span className="block truncate text-[0.95rem] font-medium">{guestsLabel(value.adults, value.children, value.rooms)}</span>
          </span>
        </button>
      }
    >
      <div className="divide-y divide-sand">
        <Stepper label="Adults" description="Ages 13+" value={value.adults} min={value.rooms} max={Math.max(value.rooms, maxRooms * 4)} onChange={(adults) => onChange({ ...value, adults })} />
        <Stepper label="Children" description="Ages 2–12" value={value.children} min={0} max={maxRooms * 2} onChange={(children) => onChange({ ...value, children })} />
        <Stepper
          label="Rooms"
          description={`Up to ${maxRooms} online`}
          value={value.rooms}
          min={1}
          max={maxRooms}
          onChange={(rooms) => onChange({ ...value, rooms, adults: Math.max(value.adults, rooms) })}
        />
      </div>
      <Button variant="primary" size="sm" className="mt-4 w-full" onClick={() => setOpen(false)}>
        Done
      </Button>
    </Popover>
  );
}

/** Dates + guests + search. Navigates to /rooms with the search in the URL (or calls onSearch). */
export function SearchBar({ initial, onSearch, variant = 'hero', className }: { initial?: SearchParams | null; onSearch?: (s: SearchParams) => void; variant?: 'hero' | 'bar'; className?: string }) {
  const navigate = useNavigate();
  const bookingEngine = useBookingEngine();
  const [dates, setDates] = useState<{ checkIn: DateOnly | null; checkOut: DateOnly | null }>({ checkIn: initial?.checkIn ?? null, checkOut: initial?.checkOut ?? null });
  const [guests, setGuests] = useState({ adults: initial?.adults ?? 2, children: initial?.children ?? 0, rooms: initial?.rooms ?? 1 });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!initial) return;
    setDates({ checkIn: initial.checkIn, checkOut: initial.checkOut });
    setGuests({ adults: initial.adults, children: initial.children, rooms: initial.rooms });
  }, [initial?.checkIn, initial?.checkOut, initial?.adults, initial?.children, initial?.rooms]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!dates.checkIn || !dates.checkOut) {
      setError('Choose your check-in and check-out dates.');
      return;
    }
    setError(null);
    // The hotel's Stayflexi booking engine (when the site is switched to it) handles the search itself.
    if (bookingEngine.open()) return;
    const search: SearchParams = { checkIn: dates.checkIn, checkOut: dates.checkOut, ...guests };
    if (onSearch) onSearch(search);
    else navigate(`/rooms?${new URLSearchParams(searchToParams(search))}`);
  };

  return (
    <form onSubmit={submit} className={className} aria-label="Check availability">
      <div className={cn('grid gap-px md:grid-cols-[1.4fr_1fr_auto] md:items-stretch', variant === 'hero' ? 'bg-sand shadow-[var(--shadow-lift)]' : 'border border-sand bg-sand')}>
        <div className="bg-ivory px-5 py-3">
          <DateRangeField checkIn={dates.checkIn} checkOut={dates.checkOut} onChange={(checkIn, checkOut) => setDates({ checkIn, checkOut })} />
        </div>
        <div className="bg-ivory px-5 py-3">
          <GuestsField value={guests} onChange={setGuests} />
        </div>
        <Button type="submit" variant="primary" size="lg" className="h-auto min-h-14 rounded-none" icon={<Search className="h-4 w-4" />}>
          {variant === 'hero' ? 'Check availability' : 'Update'}
        </Button>
      </div>
      {error && (
        <p role="alert" className={cn('mt-2 text-sm', variant === 'hero' ? 'text-white drop-shadow' : 'text-danger')}>
          {error}
        </p>
      )}
    </form>
  );
}
