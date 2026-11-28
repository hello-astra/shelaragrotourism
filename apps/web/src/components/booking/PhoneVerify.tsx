import { CheckCircle2, MessageCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, errorMessage, isApiError } from '@/lib/api';
import type { PhoneVerificationResult, PhoneVerificationStart } from '@/lib/types';
import { Button } from '../ui/Button';
import { Field, Input } from '../ui/Field';

const PHONE_RE = /^[+\d][\d\s-]{6,18}$/;

/** Digits that identify a number regardless of spaces or a +91 prefix. */
export const phoneDigits = (phone: string) => phone.replace(/\D/g, '').slice(-10);

/**
 * Sends a one-time code on WhatsApp to the number in the guest form and checks it.
 * Required before a pay-at-hotel booking; the parent keeps the resulting token.
 */
export function PhoneVerify({
  phone,
  email,
  verified,
  onVerified,
}: {
  phone: string;
  email?: string;
  verified: boolean;
  onVerified: (result: PhoneVerificationResult, phone: string) => void;
}) {
  const [started, setStarted] = useState<PhoneVerificationStart | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<'send' | 'check' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [sentAt, setSentAt] = useState(0);

  // A different number needs a new code.
  useEffect(() => {
    setStarted(null);
    setCode('');
    setError(null);
  }, [phone]);

  useEffect(() => {
    if (!started) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [started]);

  const valid = PHONE_RE.test(phone.trim());
  const resendIn = started ? Math.max(0, Math.ceil((sentAt + started.resendAfterSeconds * 1000 - now) / 1000)) : 0;

  const send = async () => {
    setError(null);
    if (!valid) return setError('Enter your mobile number in the guest details first.');
    setBusy('send');
    try {
      const res = await api<PhoneVerificationStart>('/public/phone-verifications', { method: 'POST', body: { phone: phone.trim() }, auth: false });
      setStarted(res);
      setSentAt(Date.now());
      setNow(Date.now());
      setCode('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const check = async (e?: { preventDefault: () => void }) => {
    e?.preventDefault();
    if (!started) return;
    setError(null);
    if (!/^\d{6}$/.test(code)) return setError('Enter the 6-digit code.');
    setBusy('check');
    try {
      const res = await api<PhoneVerificationResult>(`/public/phone-verifications/${started.verificationId}/confirm`, {
        method: 'POST',
        body: { code, email: email || undefined },
        auth: false,
      });
      onVerified(res, phone.trim());
    } catch (err) {
      setError(errorMessage(err));
      if (isApiError(err, 'OTP_EXPIRED') || isApiError(err, 'OTP_ATTEMPTS') || isApiError(err, 'OTP_USED')) setStarted(null);
    } finally {
      setBusy(null);
    }
  };

  if (verified) {
    return (
      <p className="flex items-center gap-2 border border-success/30 bg-success/5 px-4 py-3 text-sm text-success" role="status">
        <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" /> Mobile number {phone.trim()} verified.
      </p>
    );
  }

  return (
    <div className="border border-sand bg-white/60 p-5">
      <p className="flex items-center gap-2 font-medium">
        <MessageCircle className="h-4 w-4 text-brass" aria-hidden="true" /> Verify your mobile number
      </p>
      <p className="mt-1 text-sm text-ink-soft">
        To hold a room without an online payment, we send a 6-digit code on WhatsApp to {valid ? <strong className="text-ink">{phone.trim()}</strong> : 'your mobile number'}.
      </p>
      {!started ? (
        <Button type="button" variant="outline" className="mt-4" loading={busy === 'send'} onClick={send}>
          Send code
        </Button>
      ) : (
        <div className="mt-4 space-y-3">
          {started.devCode && (
            <p className="text-xs text-ink-muted">
              Test mode (WhatsApp not connected): your code is <strong className="tabular">{started.devCode}</strong>.
            </p>
          )}
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Verification code" className="w-44">
              {(p) => (
                <Input
                  {...p}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void check(e);
                  }}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="123456"
                  className="tabular tracking-[0.3em]"
                />
              )}
            </Field>
            <Button type="button" loading={busy === 'check'} onClick={() => void check()}>
              Verify
            </Button>
            <button type="button" className="pb-3 text-sm text-brass-dark underline underline-offset-4 disabled:text-ink-muted disabled:no-underline" disabled={resendIn > 0 || busy !== null} onClick={send}>
              {resendIn > 0 ? `Resend in ${resendIn}s` : 'Resend code'}
            </button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
