import { formatMoney, toMajor, toMinor } from '@hms/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Copy, QrCode } from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { api, errorMessage } from '@/lib/api';
import { getBookingToken } from '@/lib/session-storage';
import type { GuestBookingView } from '@/lib/types';
import { Button } from '../ui/Button';
import { Field, Input } from '../ui/Field';

/** UPI payment instructions: QR code + VPA, and a form to submit the UTR for staff verification. */
export function UpiPanel({ booking, advance }: { booking: GuestBookingView; /** Advance still to pay, when one is required to confirm the booking. */ advance?: number }) {
  const qc = useQueryClient();
  const upi = booking.upi!;
  const outstanding = Math.max(0, booking.finance.balanceDue - booking.finance.pendingVerification);
  const prefill = advance && advance > 0 ? Math.min(advance, outstanding) : outstanding;
  const [rupees, setRupees] = useState(prefill ? String(toMajor(prefill)) : '');
  const [utr, setUtr] = useState('');
  const [qr, setQr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const amount = useMemo(() => {
    try {
      const n = toMinor(rupees || '0');
      return n > 0 ? n : 0;
    } catch {
      return 0;
    }
  }, [rupees]);

  const uri = useMemo(() => {
    const params = new URLSearchParams({ pa: upi.vpa, pn: upi.payeeName, cu: 'INR', tn: `Booking ${booking.ref}` });
    if (amount > 0) params.set('am', (amount / 100).toFixed(2));
    return `upi://pay?${params.toString().replace(/\+/g, '%20')}`;
  }, [upi.vpa, upi.payeeName, booking.ref, amount]);

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(uri, { margin: 1, width: 240, color: { dark: '#1C1A17', light: '#FFFFFF' }, errorCorrectionLevel: 'M' })
      .then((url) => !cancelled && setQr(url))
      .catch(() => !cancelled && setQr(null));
    return () => {
      cancelled = true;
    };
  }, [uri]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(upi.vpa);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('Copy failed — please select the UPI ID manually.');
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const reference = utr.replace(/\s+/g, '').toUpperCase();
    if (amount <= 0) return setError('Enter the amount you paid.');
    if (amount > outstanding) return setError(`The amount is more than the balance due (${formatMoney(outstanding)}).`);
    if (!/^[A-Z0-9]{6,40}$/.test(reference)) return setError('Enter the UPI transaction reference (UTR) — usually 12 digits.');
    setBusy(true);
    try {
      await api(`/public/bookings/${encodeURIComponent(booking.ref)}/upi-payment`, {
        method: 'POST',
        body: { amount, reference },
        headers: { 'X-Booking-Token': getBookingToken(booking.ref) },
      });
      toast.success('Thank you! We will confirm your payment shortly.');
      setUtr('');
      await qc.invalidateQueries({ queryKey: ['booking'] });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="upi-title" className="border border-sand bg-white/70 p-6 sm:p-8 print-plain">
      <div className="flex items-center gap-3">
        <QrCode className="h-5 w-5 text-brass" strokeWidth={1.5} aria-hidden="true" />
        <h2 id="upi-title" className="text-2xl">
          {advance ? 'Pay the advance by UPI' : 'Pay by UPI'}
        </h2>
      </div>
      <p className="mt-2 text-sm text-ink-soft">
        Scan the code with any UPI app (Google Pay, PhonePe, Paytm, BHIM…) or pay to our UPI ID, then send us the transaction reference so we can match your payment.
      </p>
      <div className="mt-6 grid gap-8 md:grid-cols-[auto_1fr]">
        <div className="flex flex-col items-center gap-3">
          <div className="grid h-[240px] w-[240px] place-items-center border border-sand bg-white">
            {qr ? <img src={qr} alt={`UPI QR code to pay ${amount ? formatMoney(amount) : ''} to ${upi.payeeName}`} width={240} height={240} /> : <span className="text-sm text-ink-muted">Generating…</span>}
          </div>
          <a href={uri} className="text-xs text-brass-dark underline underline-offset-4 md:hidden">
            Open in a UPI app
          </a>
        </div>
        <div className="space-y-5">
          <div>
            <p className="eyebrow text-ink-muted">UPI ID</p>
            <div className="mt-1 flex items-center gap-3">
              <code className="font-sans text-lg font-semibold">{upi.vpa}</code>
              <button type="button" onClick={copy} className="inline-flex items-center gap-1 text-xs text-brass-dark hover:underline" aria-label="Copy UPI ID">
                {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
            <p className="text-sm text-ink-muted">Payee: {upi.payeeName}</p>
          </div>
          <form onSubmit={submit} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Amount paid (₹)" required hint={advance ? `Advance ${formatMoney(prefill)} · balance due ${formatMoney(outstanding)}` : `Balance due ${formatMoney(outstanding)}`}>
                {(p) => <Input {...p} inputMode="decimal" value={rupees} onChange={(e) => setRupees(e.target.value.replace(/[^\d.]/g, ''))} placeholder="0" />}
              </Field>
              <Field label="UPI reference (UTR)" required hint="12-digit number in your UPI app">
                {(p) => <Input {...p} value={utr} onChange={(e) => setUtr(e.target.value)} placeholder="e.g. 412345678901" autoComplete="off" />}
              </Field>
            </div>
            {error && (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
            <Button type="submit" variant="primary" loading={busy}>
              Submit payment reference
            </Button>
          </form>
        </div>
      </div>
    </section>
  );
}
