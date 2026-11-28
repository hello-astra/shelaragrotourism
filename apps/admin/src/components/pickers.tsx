import { SALES_CHANNELS, type SalesChannel } from '@hms/shared';
import { cn } from './ui';

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function ToggleChips<T extends string | number>({ options, value, onChange, emptyLabel }: { options: { value: T; label: string }[]; value: T[]; onChange: (v: T[]) => void; emptyLabel?: string }) {
  return (
    <div className="flex flex-wrap gap-1">
      {options.map((o) => {
        const on = value.includes(o.value);
        return (
          <button
            key={String(o.value)}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? value.filter((v) => v !== o.value) : [...value, o.value])}
            className={cn('rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset', on ? 'bg-indigo-600 text-white ring-indigo-600' : 'bg-white text-slate-600 ring-slate-300 hover:bg-slate-50')}
          >
            {o.label}
          </button>
        );
      })}
      {emptyLabel && !value.length ? <span className="self-center text-xs text-slate-500">{emptyLabel}</span> : null}
    </div>
  );
}

export function DaysOfWeekPicker({ value, onChange }: { value: number[]; onChange: (v: number[]) => void }) {
  return <ToggleChips options={DAY_NAMES.map((label, i) => ({ value: i, label }))} value={value} onChange={(v) => onChange([...v].sort())} emptyLabel="All days" />;
}

export const CHANNEL_NAMES: Record<SalesChannel, string> = { WEBSITE: 'Website', ADMIN: 'Front desk', OTA: 'OTA' };

export function ChannelPicker({ value, onChange, emptyLabel = 'All channels' }: { value: SalesChannel[]; onChange: (v: SalesChannel[]) => void; emptyLabel?: string }) {
  return <ToggleChips options={SALES_CHANNELS.map((c) => ({ value: c, label: CHANNEL_NAMES[c] }))} value={value} onChange={onChange} emptyLabel={emptyLabel} />;
}

export function CategoryPicker({ categories, value, onChange, emptyLabel = 'All categories' }: { categories: { _id: string; name: string }[]; value: string[]; onChange: (v: string[]) => void; emptyLabel?: string }) {
  return <ToggleChips options={categories.map((c) => ({ value: c._id, label: c.name }))} value={value} onChange={onChange} emptyLabel={emptyLabel} />;
}

export const dayNames = (days: number[]) => (days.length ? days.map((d) => DAY_NAMES[d]).join(', ') : 'All days');
