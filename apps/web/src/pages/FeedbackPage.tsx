import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { Button, ButtonLink } from '@/components/ui/Button';
import { Field, Input, Textarea } from '@/components/ui/Field';
import { Notice } from '@/components/ui/States';
import { StarInput } from '@/components/ui/Stepper';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-store';
import { usePageMeta } from '@/lib/seo';

export default function FeedbackPage() {
  const [params] = useSearchParams();
  const user = useAuth((s) => s.user);
  const [name, setName] = useState(user?.name ?? '');
  const [email, setEmail] = useState(user?.email ?? '');
  const [bookingRef, setBookingRef] = useState(params.get('ref') ?? '');
  const [rating, setRating] = useState(0);
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  usePageMeta({ title: 'Share your feedback' });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (name.trim().length < 2) return setError('Please tell us your name.');
    if (!rating) return setError('Please choose a rating.');
    if (message.trim().length < 10) return setError('Please write at least a sentence about your stay.');
    setBusy(true);
    try {
      await api('/public/feedback', {
        method: 'POST',
        body: { name: name.trim(), email: email.trim() || undefined, bookingRef: bookingRef.trim() || undefined, rating, message: message.trim() },
      });
      setDone(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="container-page max-w-3xl py-12 md:py-16">
      <p className="eyebrow text-brass-dark">Feedback</p>
      <h1 className="mt-3 text-5xl md:text-6xl">How was your stay?</h1>
      <p className="mt-5 text-lg leading-relaxed text-ink-soft">Every note is read by our team — it is how we get better.</p>
      {done ? (
        <div className="mt-12 border border-sand bg-white/70 p-10 text-center" role="status">
          <h2 className="text-4xl">Thank you</h2>
          <p className="mt-4 text-ink-soft">We are grateful you took the time to tell us about your stay.</p>
          <ButtonLink to="/" variant="outline" className="mt-8">
            Back to home
          </ButtonLink>
        </div>
      ) : (
        <form onSubmit={submit} className="mt-12 space-y-6 border border-sand bg-white/70 p-6 sm:p-10" noValidate>
          <StarInput value={rating} onChange={setRating} label="Your rating" />
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label="Name" required>
              {(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />}
            </Field>
            <Field label="Email" hint="Optional — in case we want to follow up">
              {(p) => <Input {...p} type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />}
            </Field>
            <Field label="Booking reference" hint="Optional">
              {(p) => <Input {...p} value={bookingRef} onChange={(e) => setBookingRef(e.target.value.toUpperCase())} />}
            </Field>
          </div>
          <Field label="Your feedback" required>
            {(p) => <Textarea {...p} rows={6} value={message} onChange={(e) => setMessage(e.target.value)} maxLength={3000} />}
          </Field>
          {error && (
            <Notice tone="danger">
              <span role="alert">{error}</span>
            </Notice>
          )}
          <Button type="submit" size="lg" loading={busy}>
            Send feedback
          </Button>
        </form>
      )}
    </div>
  );
}
