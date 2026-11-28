import { addDays, startOfMonth, startOfNextMonth, type BookingPaymentStatus, type BookingSource, type BookingStatus, type ChannelCode, type PaymentStatus } from '@hms/shared';
import { BOOKING_PAYMENT_STATUS, BOOKING_STATUS, PAYMENT_STATUS, sourceLabel, useToday } from '@/lib/format';
import { Badge, Input } from './ui';

export function BookingStatusBadge({ status }: { status: BookingStatus }) {
  const s = BOOKING_STATUS[status];
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

export function PaymentStatusBadge({ status }: { status: BookingPaymentStatus }) {
  const s = BOOKING_PAYMENT_STATUS[status];
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

export function TxnStatusBadge({ status }: { status: PaymentStatus }) {
  const s = PAYMENT_STATUS[status];
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

export function SourceBadge({ source, channel }: { source: BookingSource; channel: ChannelCode }) {
  return <Badge tone={source === 'OTA' ? 'violet' : source === 'LEGACY' ? 'gray' : 'indigo'}>{sourceLabel(source, channel)}</Badge>;
}

export type RangePreset = 'today' | '7d' | 'month' | 'lastMonth' | '30d' | '90d' | 'year' | 'custom';

export function presetRange(preset: RangePreset, today: string): { from: string; to: string } {
  switch (preset) {
    case 'today':
      return { from: today, to: today };
    case '7d':
      return { from: addDays(today, -6), to: today };
    case '30d':
      return { from: addDays(today, -29), to: today };
    case '90d':
      return { from: addDays(today, -89), to: today };
    case 'lastMonth': {
      const start = startOfMonth(addDays(startOfMonth(today), -1));
      return { from: start, to: addDays(startOfMonth(today), -1) };
    }
    case 'year':
      return { from: `${today.slice(0, 4)}-01-01`, to: `${today.slice(0, 4)}-12-31` };
    case 'month':
    default:
      return { from: startOfMonth(today), to: addDays(startOfNextMonth(today), -1) };
  }
}

const PRESET_LABELS: Record<Exclude<RangePreset, 'custom'>, string> = {
  today: 'Today',
  '7d': 'Last 7 days',
  month: 'This month',
  lastMonth: 'Last month',
  '30d': 'Last 30 days',
  '90d': 'Last 90 days',
  year: 'This year',
};

/** Preset + custom date range picker (dates are YYYY-MM-DD). */
export function DateRange({
  value,
  onChange,
  presets = ['month', 'lastMonth', '30d', '90d', 'year'],
}: {
  value: { from: string; to: string; preset: RangePreset };
  onChange: (v: { from: string; to: string; preset: RangePreset }) => void;
  presets?: Exclude<RangePreset, 'custom'>[];
}) {
  const today = useToday();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select
        aria-label="Period"
        value={value.preset}
        onChange={(e) => {
          const preset = e.target.value as RangePreset;
          if (preset === 'custom') onChange({ ...value, preset });
          else onChange({ ...presetRange(preset, today), preset });
        }}
        className="h-9 rounded-md border-0 bg-white px-2.5 text-sm shadow-sm ring-1 ring-inset ring-slate-300 focus:ring-2 focus:ring-indigo-500"
      >
        {presets.map((p) => (
          <option key={p} value={p}>
            {PRESET_LABELS[p]}
          </option>
        ))}
        <option value="custom">Custom…</option>
      </select>
      {value.preset === 'custom' ? (
        <>
          <Input type="date" aria-label="From" value={value.from} max={value.to} onChange={(e) => e.target.value && onChange({ ...value, from: e.target.value })} className="w-auto" />
          <span className="text-sm text-slate-400">to</span>
          <Input type="date" aria-label="To" value={value.to} min={value.from} onChange={(e) => e.target.value && onChange({ ...value, to: e.target.value })} className="w-auto" />
        </>
      ) : null}
    </div>
  );
}
