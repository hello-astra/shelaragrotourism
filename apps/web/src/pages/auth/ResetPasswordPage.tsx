import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Button, ButtonLink } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Field';
import { Notice } from '@/components/ui/States';
import { errorMessage } from '@/lib/api';
import { resetPassword } from '@/lib/auth';
import { usePageMeta } from '@/lib/seo';
import { AuthShell } from './AuthShell';

export default function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  usePageMeta({ title: 'Choose a new password' });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.length < 8) return setError('Use at least 8 characters.');
    if (password !== confirm) return setError('Passwords do not match.');
    setBusy(true);
    try {
      await resetPassword(token, password);
      setDone(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell eyebrow="Account" title="Choose a new password">
      {!token ? (
        <Notice tone="danger">
          This link is incomplete. Request a new one from the{' '}
          <Link to="/forgot-password" className="underline">
            forgot password
          </Link>{' '}
          page.
        </Notice>
      ) : done ? (
        <div className="space-y-6">
          <Notice tone="success">Your password has been changed. You can now sign in with your new password.</Notice>
          <ButtonLink to="/login" size="lg" className="w-full">
            Sign in
          </ButtonLink>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-6">
          <Field label="New password" required hint="At least 8 characters">
            {(p) => <Input {...p} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />}
          </Field>
          <Field label="Confirm new password" required>
            {(p) => <Input {...p} type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" />}
          </Field>
          {error && (
            <Notice tone="danger">
              <span role="alert">{error}</span>
            </Notice>
          )}
          <Button type="submit" size="lg" className="w-full" loading={busy}>
            Update password
          </Button>
        </form>
      )}
    </AuthShell>
  );
}
