import { zodResolver } from '@hookform/resolvers/zod';
import { Hotel } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { z } from 'zod';
import { Button, Field, Input, Notice } from '@/components/ui';
import { api } from '@/lib/api';
import { login } from '@/lib/auth';
import { errorMessage } from '@/lib/query';
import { useAuth } from '@/lib/store';

function AuthShell({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center text-center">
          <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-indigo-600 text-white">
            <Hotel className="h-5 w-5" />
          </span>
          <h1 className="mt-4 text-lg font-semibold text-slate-900">{title}</h1>
          {subtitle ? <p className="mt-1 text-sm text-slate-500">{subtitle}</p> : null}
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">{children}</div>
      </div>
    </div>
  );
}

const loginSchema = z.object({ email: z.string().trim().email('Enter a valid email'), password: z.string().min(1, 'Enter your password') });

export function LoginPage() {
  const status = useAuth((s) => s.status);
  const navigate = useNavigate();
  const location = useLocation();
  const [error, setError] = useState<string | null>(null);
  const form = useForm<z.infer<typeof loginSchema>>({ resolver: zodResolver(loginSchema), defaultValues: { email: '', password: '' } });
  const from = (location.state as { from?: string } | null)?.from ?? '/';
  if (status === 'authenticated') return <Navigate to={from} replace />;

  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    try {
      await login(values.email, values.password);
      navigate(from, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    }
  });

  return (
    <AuthShell title="Sign in to the admin dashboard" subtitle="Staff access only">
      <form className="space-y-4" onSubmit={onSubmit} noValidate>
        {error ? <Notice tone="rose">{error}</Notice> : null}
        <Field label="Email" error={form.formState.errors.email?.message}>
          <Input type="email" autoComplete="username" autoFocus {...form.register('email')} />
        </Field>
        <Field label="Password" error={form.formState.errors.password?.message}>
          <Input type="password" autoComplete="current-password" {...form.register('password')} />
        </Field>
        <Button type="submit" variant="primary" className="w-full justify-center" loading={form.formState.isSubmitting}>
          Sign in
        </Button>
        <p className="text-center text-sm">
          <Link to="/forgot-password" className="font-medium text-indigo-600 hover:underline">
            Forgot your password?
          </Link>
        </p>
      </form>
    </AuthShell>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <AuthShell title="Reset your password" subtitle="We will email you a link to choose a new password.">
      {sent ? (
        <div className="space-y-4">
          <Notice tone="emerald">If an account exists for {email}, a reset link is on its way. The link is valid for 30 minutes.</Notice>
          <Link to="/login" className="block text-center text-sm font-medium text-indigo-600 hover:underline">
            Back to sign in
          </Link>
        </div>
      ) : (
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              await api('/auth/forgot-password', { method: 'POST', body: { email, audience: 'admin' } });
              setSent(true);
            } catch (err) {
              toast.error(errorMessage(err));
            } finally {
              setBusy(false);
            }
          }}
        >
          <Field label="Email">
            <Input type="email" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Button type="submit" variant="primary" className="w-full justify-center" loading={busy}>
            Send reset link
          </Button>
          <Link to="/login" className="block text-center text-sm font-medium text-indigo-600 hover:underline">
            Back to sign in
          </Link>
        </form>
      )}
    </AuthShell>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!token) {
    return (
      <AuthShell title="Reset link missing">
        <Notice tone="rose">This page needs the link from your reset email.</Notice>
        <Link to="/forgot-password" className="mt-4 block text-center text-sm font-medium text-indigo-600 hover:underline">
          Request a new link
        </Link>
      </AuthShell>
    );
  }
  const mismatch = confirm.length > 0 && confirm !== password;
  return (
    <AuthShell title="Choose a new password">
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          if (password.length < 8 || mismatch) return;
          setBusy(true);
          setError(null);
          try {
            await api('/auth/reset-password', { method: 'POST', body: { token, password } });
            toast.success('Password updated. Please sign in.');
            navigate('/login');
          } catch (err) {
            setError(errorMessage(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        {error ? <Notice tone="rose">{error}</Notice> : null}
        <Field label="New password" hint="At least 8 characters.">
          <Input type="password" autoComplete="new-password" minLength={8} required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Field label="Confirm password" error={mismatch ? 'Passwords do not match' : undefined}>
          <Input type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </Field>
        <Button type="submit" variant="primary" className="w-full justify-center" loading={busy} disabled={password.length < 8 || mismatch}>
          Update password
        </Button>
      </form>
    </AuthShell>
  );
}
