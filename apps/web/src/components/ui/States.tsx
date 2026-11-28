import { AlertTriangle, Loader2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/format';
import { Button } from './Button';

export function Spinner({ className, label = 'Loading' }: { className?: string; label?: string }) {
  return (
    <span role="status" className={cn('inline-flex items-center gap-2 text-ink-muted', className)}>
      <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </span>
  );
}

export function PageLoader({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center gap-4 text-ink-muted">
      <span className="h-px w-16 animate-pulse bg-brass" aria-hidden="true" />
      <Spinner label={label} />
    </div>
  );
}

export function ErrorState({ error, onRetry, title = 'Something went wrong', className }: { error?: unknown; onRetry?: () => void; title?: string; className?: string }) {
  return (
    <div role="alert" className={cn('mx-auto flex max-w-md flex-col items-center gap-4 py-16 text-center', className)}>
      <AlertTriangle className="h-8 w-8 text-brass" strokeWidth={1.4} aria-hidden="true" />
      <h2 className="text-3xl">{title}</h2>
      {error !== undefined && <p className="text-ink-soft">{errorMessage(error)}</p>}
      {onRetry && (
        <Button variant="outline" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

export function EmptyState({ title, children, action, className }: { title: string; children?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn('mx-auto flex max-w-lg flex-col items-center gap-4 py-16 text-center', className)}>
      <span className="h-px w-12 bg-brass" aria-hidden="true" />
      <h2 className="text-3xl">{title}</h2>
      {children && <div className="text-ink-soft">{children}</div>}
      {action}
    </div>
  );
}

export function Notice({ tone = 'info', children, className }: { tone?: 'info' | 'warning' | 'success' | 'danger'; children: ReactNode; className?: string }) {
  const tones = {
    info: 'border-sand bg-white/60 text-ink-soft',
    warning: 'border-brass/40 bg-brass/10 text-brass-dark',
    success: 'border-success/30 bg-success/10 text-success',
    danger: 'border-danger/30 bg-danger/5 text-danger',
  };
  return <div className={cn('border px-4 py-3 text-sm leading-relaxed', tones[tone], className)}>{children}</div>;
}
