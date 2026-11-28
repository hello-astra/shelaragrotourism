import { Minus, Plus, Star } from 'lucide-react';
import { useId, useState } from 'react';
import { cn } from '@/lib/format';

export function Stepper({
  label,
  description,
  value,
  min,
  max,
  onChange,
  compact = false,
}: {
  label: string;
  description?: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
  compact?: boolean;
}) {
  const id = useId();
  return (
    <div className={cn('flex items-center justify-between gap-6', compact ? 'py-1' : 'py-3')}>
      <div>
        <p id={id} className={cn('font-medium', compact ? 'text-sm' : '')}>
          {label}
        </p>
        {description && <p className="text-xs text-ink-muted">{description}</p>}
      </div>
      <div className="flex items-center gap-3" role="group" aria-labelledby={id}>
        <button
          type="button"
          onClick={() => onChange(Math.max(min, value - 1))}
          disabled={value <= min}
          className="grid h-9 w-9 place-items-center rounded-full border border-sand text-ink transition-colors hover:border-ink disabled:opacity-30"
          aria-label={`Decrease ${label.toLowerCase()}`}
        >
          <Minus className="h-4 w-4" />
        </button>
        <output aria-live="polite" className="w-6 text-center tabular font-semibold">
          {value}
        </output>
        <button
          type="button"
          onClick={() => onChange(Math.min(max, value + 1))}
          disabled={value >= max}
          className="grid h-9 w-9 place-items-center rounded-full border border-sand text-ink transition-colors hover:border-ink disabled:opacity-30"
          aria-label={`Increase ${label.toLowerCase()}`}
        >
          <Plus className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

export function Stars({ rating, className }: { rating: number; className?: string }) {
  return (
    <span className={cn('inline-flex gap-0.5 text-brass', className)} role="img" aria-label={`${rating} out of 5 stars`}>
      {Array.from({ length: 5 }, (_, i) => (
        <Star key={i} className="h-4 w-4" fill={i < Math.round(rating) ? 'currentColor' : 'none'} strokeWidth={1.4} aria-hidden="true" />
      ))}
    </span>
  );
}

/** Accessible 1–5 rating input (radio group). */
export function StarInput({ value, onChange, label = 'Rating' }: { value: number; onChange: (n: number) => void; label?: string }) {
  const [hover, setHover] = useState(0);
  const name = useId();
  return (
    <fieldset>
      <legend className="eyebrow mb-3 text-ink-soft">{label}</legend>
      <div className="flex gap-1" onMouseLeave={() => setHover(0)}>
        {[1, 2, 3, 4, 5].map((n) => (
          <label key={n} className="cursor-pointer p-1" onMouseEnter={() => setHover(n)}>
            <input type="radio" name={name} value={n} checked={value === n} onChange={() => onChange(n)} className="peer sr-only" />
            <Star
              className="h-8 w-8 text-brass transition-transform peer-focus-visible:scale-110 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-brass"
              fill={n <= (hover || value) ? 'currentColor' : 'none'}
              strokeWidth={1.3}
              aria-hidden="true"
            />
            <span className="sr-only">{n} star{n > 1 ? 's' : ''}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
