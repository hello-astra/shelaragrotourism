import { clsx } from 'clsx';
import { AlertTriangle, Inbox, Loader2, type LucideIcon } from 'lucide-react';
import { Children, cloneElement, isValidElement, useId, type ComponentProps, type ReactElement, type ReactNode } from 'react';
import type { Tone } from '@/lib/format';
import { errorMessage } from '@/lib/query';

export const cn = clsx;

/* ───────── Buttons ───────── */

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'subtle';
type Size = 'sm' | 'md' | 'icon';

const VARIANTS: Record<Variant, string> = {
  primary: 'bg-indigo-600 text-white shadow-sm shadow-indigo-600/20 hover:bg-indigo-700 active:bg-indigo-800 disabled:bg-indigo-300 disabled:shadow-none',
  secondary: 'bg-white text-slate-700 ring-1 ring-inset ring-slate-200 shadow-card hover:bg-slate-50 hover:text-slate-900 disabled:text-slate-400',
  ghost: 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:text-slate-300',
  danger: 'bg-rose-600 text-white shadow-sm hover:bg-rose-700 disabled:bg-rose-300',
  subtle: 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100 disabled:text-indigo-300',
};

const SIZES: Record<Size, string> = {
  sm: 'h-8 px-2.5 text-xs gap-1.5 rounded-md',
  md: 'h-9 px-3.5 text-sm gap-2 rounded-lg',
  icon: 'h-8 w-8 justify-center rounded-lg',
};

export interface ButtonProps extends ComponentProps<'button'> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  icon?: LucideIcon;
}

export function Button({ variant = 'secondary', size = 'md', loading, icon: Icon, className, children, disabled, type = 'button', ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={cn(
        'inline-flex shrink-0 select-none items-center whitespace-nowrap font-medium transition-[background-color,color,box-shadow] duration-150 disabled:cursor-not-allowed',
        VARIANTS[variant],
        SIZES[size],
        className,
      )}
      {...rest}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : Icon ? <Icon className="h-4 w-4" aria-hidden /> : null}
      {children}
    </button>
  );
}

/* ───────── Form controls ───────── */

const control =
  'block rounded-lg border-0 bg-white px-3 py-1.5 text-sm text-slate-900 shadow-card ring-1 ring-inset ring-slate-200 transition-shadow placeholder:text-slate-400 hover:ring-slate-300 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-indigo-500 disabled:bg-slate-50 disabled:text-slate-500 disabled:hover:ring-slate-200 aria-[invalid=true]:ring-rose-400';

/** Full width unless the caller sets a width (utility order cannot be relied on to override). */
const width = (className?: string) => (/(^|\s)(w-|max-w-|min-w-|flex-1)/.test(className ?? '') ? '' : 'w-full');

export function Input({ className, ...rest }: ComponentProps<'input'>) {
  return <input className={cn(control, width(className), 'h-9', className)} {...rest} />;
}

export function Textarea({ className, rows = 3, ...rest }: ComponentProps<'textarea'>) {
  return <textarea rows={rows} className={cn(control, width(className), className)} {...rest} />;
}

export function Select({ className, children, ...rest }: ComponentProps<'select'>) {
  return (
    <select className={cn(control, width(className), 'h-9 pr-8', className)} {...rest}>
      {children}
    </select>
  );
}

export function MoneyInput({ className, ...rest }: ComponentProps<'input'>) {
  return (
    <div className={cn('relative', className)}>
      <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-slate-400">₹</span>
      <input type="number" step="0.01" min="0" inputMode="decimal" className={cn(control, 'h-9 w-full pl-7 tabular')} {...rest} />
    </div>
  );
}

export function Checkbox({ label, className, ...rest }: ComponentProps<'input'> & { label?: ReactNode }) {
  const id = useId();
  return (
    <label htmlFor={rest.id ?? id} className={cn('inline-flex cursor-pointer items-center gap-2 text-sm text-slate-700', className)}>
      <input id={rest.id ?? id} type="checkbox" className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500" {...rest} />
      {label}
    </label>
  );
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; disabled?: boolean }) {
  return (
    <label className={cn('inline-flex items-center gap-2 text-sm text-slate-700', disabled ? 'opacity-60' : 'cursor-pointer')}>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn('relative inline-flex h-5 w-9 shrink-0 rounded-full transition-colors duration-200', checked ? 'bg-indigo-600' : 'bg-slate-200')}
      >
        <span className={cn('absolute top-0.5 h-4 w-4 rounded-full bg-white shadow-sm ring-1 ring-black/5 transition-transform duration-200', checked ? 'translate-x-4' : 'translate-x-0.5')} />
      </button>
      {label}
    </label>
  );
}

type LabelledProps = { id?: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean };

/**
 * Form field wrapper. A single child control gets an id, so the label is
 * programmatically associated with it (screen readers announce it; clicking the
 * label focuses it), and the hint/error is linked through aria-describedby.
 */
export function Field({ label, hint, error, children, className, required }: { label?: ReactNode; hint?: ReactNode; error?: ReactNode; children: ReactNode; className?: string; required?: boolean }) {
  const autoId = useId();
  const child = Children.count(children) === 1 && isValidElement(children) ? (children as ReactElement<LabelledProps>) : null;
  const controlId = child?.props.id ?? autoId;
  const noteId = `${controlId}-note`;
  const note = error ?? hint;
  const control = child
    ? cloneElement(child, {
        id: controlId,
        'aria-describedby': note ? noteId : child.props['aria-describedby'],
        ...(error ? { 'aria-invalid': true } : {}),
      })
    : children;
  return (
    <div className={cn('space-y-1.5', className)}>
      {label ? (
        <label htmlFor={child ? controlId : undefined} className="block text-[13px] font-medium text-slate-700">
          {label}
          {required ? <span className="text-rose-500"> *</span> : null}
        </label>
      ) : null}
      {control}
      {note ? (
        <p id={noteId} className={cn('text-xs', error ? 'text-rose-600' : 'text-slate-500')}>
          {note}
        </p>
      ) : null}
    </div>
  );
}

/* ───────── Display ───────── */

const TONES: Record<Tone, string> = {
  gray: 'bg-slate-100 text-slate-700 ring-slate-200/70',
  indigo: 'bg-indigo-50 text-indigo-700 ring-indigo-200/70',
  emerald: 'bg-emerald-50 text-emerald-700 ring-emerald-200/70',
  amber: 'bg-amber-50 text-amber-800 ring-amber-200/70',
  rose: 'bg-rose-50 text-rose-700 ring-rose-200/70',
  sky: 'bg-sky-50 text-sky-700 ring-sky-200/70',
  violet: 'bg-violet-50 text-violet-700 ring-violet-200/70',
};

const DOTS: Record<Tone, string> = {
  gray: 'bg-slate-400',
  indigo: 'bg-indigo-500',
  emerald: 'bg-emerald-500',
  amber: 'bg-amber-500',
  rose: 'bg-rose-500',
  sky: 'bg-sky-500',
  violet: 'bg-violet-500',
};

export function Badge({ tone = 'gray', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return <span className={cn('inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset', TONES[tone], className)}>{children}</span>;
}

/** Small coloured status dot; `pulse` for live / in-progress states. */
export function StatusDot({ tone = 'gray', pulse, className }: { tone?: Tone; pulse?: boolean; className?: string }) {
  return (
    <span className={cn('relative inline-flex h-2 w-2 shrink-0', className)} aria-hidden>
      {pulse ? <span className={cn('absolute inline-flex h-full w-full animate-ping rounded-full opacity-60', DOTS[tone])} /> : null}
      <span className={cn('relative inline-flex h-2 w-2 rounded-full', DOTS[tone])} />
    </span>
  );
}

/** Default body padding unless the caller sets one (`p-0` cannot override `p-4`: `.p-4` comes later in the CSS). */
const bodyPadding = (className?: string) => (/(^|\s)p-/.test(className ?? '') ? '' : 'p-5');

/**
 * `min-w-0`: as a grid/flex item a card must be allowed to shrink to its track, otherwise
 * a wide table or a truncated line inside it widens the column and the page scrolls sideways.
 */
export function Card({ title, actions, children, className, bodyClassName, description }: { title?: ReactNode; description?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClassName?: string }) {
  return (
    <section className={cn('min-w-0 rounded-xl border border-slate-200/80 bg-white shadow-card', className)}>
      {title || actions ? (
        <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-slate-100 px-5 py-3.5">
          <div className="min-w-0">
            {title ? <h2 className="text-[15px] font-semibold tracking-tight text-slate-900">{title}</h2> : null}
            {description ? <p className="mt-0.5 text-[13px] leading-snug text-slate-500">{description}</p> : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </header>
      ) : null}
      <div className={cn(bodyPadding(bodyClassName), bodyClassName)}>{children}</div>
    </section>
  );
}

export function StatCard({ label, value, hint, icon: Icon, tone = 'gray' }: { label: ReactNode; value: ReactNode; hint?: ReactNode; icon?: LucideIcon; tone?: Tone }) {
  const iconTone: Record<Tone, string> = {
    gray: 'bg-slate-100 text-slate-600',
    indigo: 'bg-indigo-50 text-indigo-600',
    emerald: 'bg-emerald-50 text-emerald-600',
    amber: 'bg-amber-50 text-amber-600',
    rose: 'bg-rose-50 text-rose-600',
    sky: 'bg-sky-50 text-sky-600',
    violet: 'bg-violet-50 text-violet-600',
  };
  return (
    <div className="min-w-0 rounded-xl border border-slate-200/80 bg-white p-4 shadow-card sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <p className="truncate text-[13px] font-medium text-slate-500">{label}</p>
        {Icon ? (
          <span className={cn('-mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg', iconTone[tone])}>
            <Icon className="h-4 w-4" aria-hidden />
          </span>
        ) : null}
      </div>
      <p className="mt-1 truncate text-2xl font-semibold tracking-tight text-slate-900 tabular">{value}</p>
      {hint ? <p className="mt-1 truncate text-xs text-slate-500">{hint}</p> : null}
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn('h-5 w-5 animate-spin text-slate-400', className)} aria-label="Loading" />;
}

export function Loading({ label = 'Loading…', className }: { label?: string; className?: string }) {
  return (
    <div className={cn('flex items-center justify-center gap-2 py-12 text-sm text-slate-500', className)}>
      <Spinner />
      {label}
    </div>
  );
}

export function EmptyState({ title, description, action, icon: Icon = Inbox }: { title: string; description?: ReactNode; action?: ReactNode; icon?: LucideIcon }) {
  return (
    <div className="flex flex-col items-center justify-center px-4 py-12 text-center">
      <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-slate-50 text-slate-400 ring-1 ring-inset ring-slate-200">
        <Icon className="h-5 w-5" aria-hidden />
      </span>
      <p className="mt-3 text-sm font-semibold text-slate-900">{title}</p>
      {description ? <p className="mt-1 max-w-md text-sm text-slate-500">{description}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function ErrorState({ error, onRetry, className }: { error: unknown; onRetry?: () => void; className?: string }) {
  return (
    <div className={cn('flex flex-col items-center justify-center px-4 py-10 text-center', className)}>
      <span className="flex h-10 w-10 items-center justify-center rounded-full bg-rose-50 text-rose-500">
        <AlertTriangle className="h-5 w-5" aria-hidden />
      </span>
      <p className="mt-3 text-sm font-medium text-slate-900">Could not load this data</p>
      <p className="mt-1 max-w-md text-sm text-slate-500">{errorMessage(error)}</p>
      {onRetry ? (
        <Button className="mt-4" size="sm" onClick={onRetry}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}

/** Renders loading / error / content for a TanStack query result. */
export function QueryState<T>({
  query,
  children,
  loading,
}: {
  query: { isPending: boolean; isError: boolean; error: unknown; data: T | undefined; refetch: () => unknown };
  children: (data: T) => ReactNode;
  loading?: ReactNode;
}) {
  if (query.isPending) return <>{loading ?? <Loading />}</>;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  return <>{children(query.data as T)}</>;
}

export function PageHeader({ title, description, actions, children }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{title}</h1>
        {description ? <p className="mt-1 max-w-3xl text-sm text-slate-500">{description}</p> : null}
        {children}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function KeyValue({ items, className }: { items: [ReactNode, ReactNode][]; className?: string }) {
  return (
    <dl className={cn('divide-y divide-slate-100 text-sm', className)}>
      {items.map(([k, v], i) => (
        <div key={i} className="flex items-start justify-between gap-4 py-2">
          <dt className="text-slate-500">{k}</dt>
          <dd className="text-right font-medium text-slate-900 tabular">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Notice({ tone = 'amber', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return <div className={cn('rounded-lg px-3.5 py-2.5 text-sm leading-relaxed ring-1 ring-inset', TONES[tone], className)}>{children}</div>;
}

export function Tabs<T extends string>({ tabs, value, onChange, className }: { tabs: { value: T; label: ReactNode; count?: number }[]; value: T; onChange: (v: T) => void; className?: string }) {
  return (
    <div className={cn('flex gap-5 overflow-x-auto overflow-y-hidden border-b border-slate-200 scrollbar-thin', className)} role="tablist">
      {tabs.map((t) => (
        <button
          key={t.value}
          role="tab"
          aria-selected={value === t.value}
          onClick={() => onChange(t.value)}
          className={cn(
            '-mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-0.5 pb-2.5 pt-1 text-sm font-medium transition-colors',
            value === t.value ? 'border-indigo-600 text-slate-900' : 'border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-800',
          )}
        >
          {t.label}
          {t.count !== undefined ? (
            <span className={cn('rounded-full px-1.5 text-[11px] font-semibold tabular', value === t.value ? 'bg-indigo-50 text-indigo-700' : 'bg-slate-100 text-slate-600')}>{t.count}</span>
          ) : null}
        </button>
      ))}
    </div>
  );
}

export function Segmented<T extends string>({ options, value, onChange }: { options: { value: T; label: ReactNode }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex rounded-lg bg-slate-100 p-0.5 ring-1 ring-inset ring-slate-200/60">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={cn('rounded-md px-2.5 py-1 text-xs font-medium transition-colors', value === o.value ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900')}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
