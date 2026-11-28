import { formatMoney, type GuestBookingDTO, type QuoteDTO } from '@hms/shared';
import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import { cn, guestsLabel, plural, toLocalDate } from '@/lib/format';

export interface BreakdownLine {
  key: string;
  categoryName: string;
  roomNumber?: string | null;
  adults: number;
  children: number;
  nightly: { date: string; rate: number }[];
  roomCharge: number;
  extraGuestCharge: number;
  extraGuestPerNight: number;
}

export interface BreakdownData {
  nights: number;
  lines: BreakdownLine[];
  extraGuestCharges: number;
  discounts: { label: string; amount: number }[];
  taxes: { label: string; ratePercent: number; amount: number }[];
  grandTotal: number;
}

export function quoteBreakdown(q: QuoteDTO): BreakdownData {
  return {
    nights: q.nights,
    lines: q.lines.map((l, i) => ({ key: `${l.categoryId}-${i}`, ...l })),
    extraGuestCharges: q.extraGuestCharges,
    discounts: q.discounts,
    taxes: q.taxes,
    grandTotal: q.grandTotal,
  };
}

export function bookingBreakdown(b: Pick<GuestBookingDTO, 'nights' | 'rooms' | 'pricing'>): BreakdownData {
  return {
    nights: b.nights,
    lines: b.rooms.map((r) => ({ key: r._id, ...r })),
    extraGuestCharges: b.pricing.extraGuestCharges,
    discounts: b.pricing.discounts,
    taxes: b.pricing.taxes,
    grandTotal: b.pricing.grandTotal,
  };
}

const night = (date: string) => toLocalDate(date).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });

export function PriceBreakdown({ data, className, totalLabel = 'Total' }: { data: BreakdownData; className?: string; totalLabel?: string }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className={cn('text-sm', className)}>
      <ul className="space-y-4">
        {data.lines.map((line) => {
          const avg = line.nightly.length ? Math.round(line.roomCharge / line.nightly.length / 100) * 100 : 0;
          const expanded = open === line.key;
          return (
            <li key={line.key}>
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="font-medium text-ink">
                    {line.categoryName}
                    {line.roomNumber ? <span className="text-ink-muted"> · Room {line.roomNumber}</span> : null}
                  </p>
                  <p className="text-ink-muted">
                    {guestsLabel(line.adults, line.children)} · {plural(line.nightly.length, 'night')} × {formatMoney(avg)} avg
                  </p>
                </div>
                <p className="tabular font-medium">{formatMoney(line.roomCharge)}</p>
              </div>
              {line.nightly.length > 1 && (
                <button type="button" onClick={() => setOpen(expanded ? null : line.key)} className="mt-1 inline-flex items-center gap-1 text-xs text-brass-dark hover:underline" aria-expanded={expanded}>
                  Nightly rates <ChevronDown className={cn('h-3 w-3 transition-transform', expanded && 'rotate-180')} />
                </button>
              )}
              {expanded && (
                <ul className="mt-2 space-y-1 border-l border-sand pl-3 text-xs text-ink-muted">
                  {line.nightly.map((n) => (
                    <li key={n.date} className="flex justify-between gap-4">
                      <span>{night(n.date)}</span>
                      <span className="tabular">{formatMoney(n.rate)}</span>
                    </li>
                  ))}
                </ul>
              )}
              {line.extraGuestCharge > 0 && (
                <div className="mt-1 flex justify-between gap-4 text-ink-muted">
                  <span>Extra guests ({formatMoney(line.extraGuestPerNight)} × {plural(line.nightly.length, 'night')})</span>
                  <span className="tabular">{formatMoney(line.extraGuestCharge)}</span>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {(data.discounts.length > 0 || data.taxes.length > 0) && (
        <ul className="mt-4 space-y-2 border-t border-sand pt-4">
          {data.discounts.map((d, i) => (
            <li key={`d${i}`} className="flex justify-between gap-4 text-success">
              <span>{d.label}</span>
              <span className="tabular">−{formatMoney(d.amount)}</span>
            </li>
          ))}
          {data.taxes.map((t, i) => (
            <li key={`t${i}`} className="flex justify-between gap-4 text-ink-muted">
              <span>
                {t.label} ({t.ratePercent}%)
              </span>
              <span className="tabular">{formatMoney(t.amount)}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4 flex items-baseline justify-between gap-4 border-t border-ink/15 pt-4">
        <span className="eyebrow text-ink">{totalLabel}</span>
        <span className="tabular font-display text-3xl">{formatMoney(data.grandTotal)}</span>
      </div>
      {data.taxes.length === 0 && <p className="mt-1 text-right text-xs text-ink-muted">Inclusive of all charges</p>}
    </div>
  );
}
