import type { BookingPaymentStatus, BookingStatus } from '@hms/shared';
import { Clock } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { cn, STATUS_LABEL } from '@/lib/format';

export function StatusBadge({ status, className }: { status: BookingStatus; className?: string }) {
  const tones: Record<BookingStatus, string> = {
    PENDING: 'border-brass/40 bg-brass/10 text-brass-dark',
    CONFIRMED: 'border-success/30 bg-success/10 text-success',
    CHECKED_IN: 'border-forest/30 bg-forest/10 text-forest',
    CHECKED_OUT: 'border-sand bg-ivory-deep text-ink-soft',
    CANCELLED: 'border-danger/30 bg-danger/5 text-danger',
    NO_SHOW: 'border-danger/30 bg-danger/5 text-danger',
  };
  return <span className={cn('eyebrow inline-flex items-center border px-3 py-1', tones[status], className)}>{STATUS_LABEL[status]}</span>;
}

const PAYMENT_LABEL: Record<BookingPaymentStatus, string> = {
  UNPAID: 'Payment due',
  PARTIALLY_PAID: 'Partly paid',
  PAID: 'Paid in full',
  REFUND_DUE: 'Refund due',
};

export function PaymentBadge({ status, className }: { status: BookingPaymentStatus; className?: string }) {
  return (
    <span className={cn('eyebrow inline-flex items-center border px-3 py-1', status === 'PAID' ? 'border-success/30 text-success' : status === 'REFUND_DUE' ? 'border-brass/40 text-brass-dark' : 'border-sand text-ink-soft', className)}>
      {PAYMENT_LABEL[status]}
    </span>
  );
}

/** Live mm:ss countdown to `expiresAt`; calls onExpire once when it reaches zero. */
export function HoldCountdown({ expiresAt, onExpire, className }: { expiresAt: string; onExpire: () => void; className?: string }) {
  const [now, setNow] = useState(() => Date.now());
  const fired = useRef(false);
  const remaining = Math.max(0, new Date(expiresAt).getTime() - now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    fired.current = false;
  }, [expiresAt]);
  useEffect(() => {
    if (remaining === 0 && !fired.current) {
      fired.current = true;
      onExpire();
    }
  }, [remaining, onExpire]);
  const minutes = Math.floor(remaining / 60_000);
  const seconds = Math.floor((remaining % 60_000) / 1000);
  const urgent = remaining < 3 * 60_000;
  return (
    <div className={cn('flex items-center gap-3 border px-4 py-3 text-sm', urgent ? 'border-brass/50 bg-brass/10 text-brass-dark' : 'border-sand bg-white/60 text-ink-soft', className)} role="timer" aria-live="off">
      <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>
        We are holding your rooms for{' '}
        <strong className="tabular text-ink">
          {minutes}:{String(seconds).padStart(2, '0')}
        </strong>
      </span>
    </div>
  );
}
