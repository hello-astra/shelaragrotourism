import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { z } from 'zod';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Field';
import { Notice } from '@/components/ui/States';
import { errorMessage } from '@/lib/api';
import { register as registerAccount } from '@/lib/auth';
import { usePageMeta } from '@/lib/seo';
import { AuthShell } from './AuthShell';
import { safeNext } from './LoginPage';

const schema = z
  .object({
    name: z.string().trim().min(2, 'Enter your full name').max(120),
    email: z.string().trim().email('Enter a valid email address'),
    phone: z.union([z.string().trim().regex(/^[+\d][\d\s-]{6,18}$/, 'Enter a valid phone number'), z.literal('')]),
    password: z.string().min(8, 'Use at least 8 characters').max(128),
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, { path: ['confirm'], message: 'Passwords do not match' });
type Values = z.infer<typeof schema>;

export default function RegisterPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { name: '', email: '', phone: '', password: '', confirm: '' } });
  usePageMeta({ title: 'Create an account' });

  const onSubmit = async (v: Values) => {
    setError(null);
    try {
      const user = await registerAccount({ name: v.name, email: v.email, phone: v.phone || undefined, password: v.password });
      toast.success(`Welcome, ${user.name.split(' ')[0]}! Your account is ready.`);
      navigate(safeNext(params.get('next')), { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <AuthShell eyebrow="Join us" title="Create an account" intro="Keep all your bookings together and check in faster on your next visit.">
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-5" noValidate>
        <Field label="Full name" required error={formState.errors.name?.message}>
          {(p) => <Input {...p} {...register('name')} autoComplete="name" />}
        </Field>
        <Field label="Email" required error={formState.errors.email?.message}>
          {(p) => <Input {...p} {...register('email')} type="email" autoComplete="email" />}
        </Field>
        <Field label="Mobile number" error={formState.errors.phone?.message}>
          {(p) => <Input {...p} {...register('phone')} type="tel" autoComplete="tel" />}
        </Field>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="Password" required error={formState.errors.password?.message}>
            {(p) => <Input {...p} {...register('password')} type="password" autoComplete="new-password" />}
          </Field>
          <Field label="Confirm password" required error={formState.errors.confirm?.message}>
            {(p) => <Input {...p} {...register('confirm')} type="password" autoComplete="new-password" />}
          </Field>
        </div>
        {error && (
          <Notice tone="danger">
            <span role="alert">{error}</span>
          </Notice>
        )}
        <Button type="submit" size="lg" className="w-full" loading={formState.isSubmitting}>
          Create account
        </Button>
        <p className="text-center text-sm text-ink-soft">
          Already have an account?{' '}
          <Link to="/login" className="text-brass-dark underline underline-offset-4">
            Sign in
          </Link>
        </p>
      </form>
    </AuthShell>
  );
}
