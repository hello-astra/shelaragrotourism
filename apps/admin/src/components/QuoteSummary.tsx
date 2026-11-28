import type { QuoteDTO } from '@hms/shared';
import { fmtDate, money } from '@/lib/format';
import { cn } from './ui';

/** Price breakdown for a quote or a booking's pricing. */
export function PriceBreakdown({
  lines,
  roomCharges,
  extraGuestCharges,
  discounts,
  taxes,
  grandTotal,
  showNightly = true,
}: {
  lines: { categoryName: string; nightly: { date: string; rate: number }[]; extraGuestPerNight: number; lineTotal: number; roomNumber?: string | null; adults: number; children: number }[];
  roomCharges: number;
  extraGuestCharges: number;
  discounts: { label: string; amount: number }[];
  taxes: { label: string; ratePercent: number; amount: number }[];
  grandTotal: number;
  showNightly?: boolean;
}) {
  return (
    <div className="space-y-3 text-sm">
      <ul className="space-y-2">
        {lines.map((l, i) => {
          const rates = [...new Set(l.nightly.map((n) => n.rate))];
          return (
            <li key={i} className="rounded-md bg-slate-50 px-3 py-2">
              <div className="flex items-start justify-between gap-2">
                <span className="font-medium text-slate-900">
                  {l.categoryName}
                  {l.roomNumber ? <span className="text-slate-500"> · Room {l.roomNumber}</span> : null}
                </span>
                <span className="tabular font-medium">{money(l.lineTotal)}</span>
              </div>
              <p className="text-xs text-slate-500">
                {l.adults} adult{l.adults > 1 ? 's' : ''}
                {l.children ? `, ${l.children} child${l.children > 1 ? 'ren' : ''}` : ''} · {l.nightly.length} night{l.nightly.length > 1 ? 's' : ''}
                {rates.length === 1 ? ` × ${money(rates[0])}` : ''}
                {l.extraGuestPerNight ? ` · extra guests ${money(l.extraGuestPerNight)}/night` : ''}
              </p>
              {showNightly && rates.length > 1 ? (
                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-500">
                  {l.nightly.map((n) => (
                    <span key={n.date} className="tabular">
                      {fmtDate(n.date).slice(0, 6)}: {money(n.rate)}
                    </span>
                  ))}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      <dl className="space-y-1">
        <Row label="Room charges" value={roomCharges} />
        {extraGuestCharges ? <Row label="Extra guests" value={extraGuestCharges} /> : null}
        {discounts.map((d, i) => (
          <Row key={i} label={d.label} value={-d.amount} className="text-emerald-700" />
        ))}
        {taxes.map((t, i) => (
          <Row key={i} label={`${t.label} ${t.ratePercent}%`} value={t.amount} />
        ))}
        <div className="flex items-center justify-between border-t border-slate-200 pt-2 text-base font-semibold text-slate-900">
          <dt>Total</dt>
          <dd className="tabular">{money(grandTotal)}</dd>
        </div>
      </dl>
    </div>
  );
}

function Row({ label, value, className }: { label: string; value: number; className?: string }) {
  return (
    <div className={cn('flex items-center justify-between text-slate-600', className)}>
      <dt>{label}</dt>
      <dd className="tabular">{value < 0 ? `− ${money(-value)}` : money(value)}</dd>
    </div>
  );
}

export function QuoteSummary({ quote }: { quote: QuoteDTO }) {
  return (
    <PriceBreakdown
      lines={quote.lines}
      roomCharges={quote.roomCharges}
      extraGuestCharges={quote.extraGuestCharges}
      discounts={quote.discounts}
      taxes={quote.taxes}
      grandTotal={quote.grandTotal}
    />
  );
}
