import { formatMoney } from '@hms/shared';
import { Check, Copy } from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';

/** UPI deep link for an exact amount: apps open it with the amount filled in and not editable. */
export function upiUri(upi: { vpa: string; payeeName: string }, amount: number, note: string): string {
  const params = new URLSearchParams({ pa: upi.vpa, pn: upi.payeeName, am: (amount / 100).toFixed(2), cu: 'INR', tn: note.slice(0, 50) });
  return `upi://pay?${params.toString().replace(/\+/g, '%20')}`;
}

/** QR code and UPI ID for paying an exact amount to the hotel. */
export function UpiQr({ upi, amount, note }: { upi: { vpa: string; payeeName: string }; amount: number; note: string }) {
  const uri = useMemo(() => upiUri(upi, amount, note), [upi, amount, note]);
  const [qr, setQr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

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

  return (
    <div className="grid gap-8 md:grid-cols-[auto_1fr]">
      <div className="flex flex-col items-center gap-3">
        <div className="grid h-[240px] w-[240px] place-items-center border border-sand bg-white">
          {qr ? <img src={qr} alt={`UPI QR code to pay ${formatMoney(amount)} to ${upi.payeeName}`} width={240} height={240} /> : <span className="text-sm text-ink-muted">Generating…</span>}
        </div>
        <a href={uri} className="text-sm text-brass-dark underline underline-offset-4 md:hidden">
          Open in a UPI app
        </a>
      </div>
      <div className="space-y-4">
        <div>
          <p className="eyebrow text-ink-muted">Amount to pay</p>
          <p className="mt-1 font-sans text-3xl font-semibold tabular">{formatMoney(amount)}</p>
          <p className="text-sm text-ink-muted">Pay exactly this amount — it is already filled in when you scan the code.</p>
        </div>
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
      </div>
    </div>
  );
}

/** Normalises a typed UPI transaction reference; null when it does not look like one. */
export function parseUtr(value: string): string | null {
  const reference = value.replace(/\s+/g, '').toUpperCase();
  return /^[A-Z0-9]{6,40}$/.test(reference) ? reference : null;
}
