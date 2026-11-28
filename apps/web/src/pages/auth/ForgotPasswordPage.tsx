import { useState } from 'react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Field';
import { Notice } from '@/components/ui/States';
import { errorMessage } from '@/lib/api';
import { requestPasswordReset } from '@/lib/auth';
import { usePageMeta } from '@/lib/seo';
import { AuthShell } from './AuthShell';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  usePageMeta({ title: 'Reset your password' });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await requestPasswordReset(email.trim());
      setSent(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell eyebrow="Account" title="Forgot your password?" intro="Enter your email and we will send you a link to choose a new password.">
      {sent ? (
        <Notice tone="success">
          If an account exists for <strong>{email}</strong>, a reset link is on its way. The link is valid for 30 minutes.{' '}
          <Link to="/login" className="underline">
            Back to sign in
          </Link>
        </Notice>
      ) : (
        <form onSubmit={submit} className="space-y-6">
          <Field label="Email" required>
            {(p) => <Input {...p} type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />}
          </Field>
          {error && (
            <Notice tone="danger">
              <span role="alert">{error}</span>
            </Notice>
          )}
          <Button type="submit" size="lg" className="w-full" loading={busy}>
            Send reset link
          </Button>
          <p className="text-center text-sm">
            <Link to="/login" className="text-brass-dark underline underline-offset-4">
              Back to sign in
            </Link>
          </p>
        </form>
      )}
    </AuthShell>
  );
}
