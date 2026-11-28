import { zodResolver } from '@hookform/resolvers/zod';
import { Mail, MapPin, MessageCircle, Phone } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Button } from '@/components/ui/Button';
import { Field, Input, Textarea } from '@/components/ui/Field';
import { Notice } from '@/components/ui/States';
import { api, errorMessage } from '@/lib/api';
import { useSite } from '@/lib/queries';
import { usePageMeta } from '@/lib/seo';

const schema = z.object({
  name: z.string().trim().min(2, 'Enter your name').max(100),
  email: z.string().trim().email('Enter a valid email address'),
  phone: z.string().trim().max(20),
  subject: z.string().trim().max(200),
  message: z.string().trim().min(10, 'Tell us a little more (at least 10 characters)').max(5000),
});
type Values = z.infer<typeof schema>;

export default function ContactPage() {
  const { data } = useSite();
  const contact = data!.content.contact;
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState, reset } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { name: '', email: '', phone: '', subject: '', message: '' } });
  usePageMeta({ title: 'Contact us' });

  const mapUrl = contact.mapEmbedUrl || (contact.latitude != null && contact.longitude != null ? `https://maps.google.com/maps?q=${contact.latitude},${contact.longitude}&z=14&output=embed` : '');
  const address = [contact.addressLine, contact.city, contact.state, contact.postalCode, contact.country].filter(Boolean).join(', ');
  const whatsapp = contact.whatsapp?.replace(/\D/g, '');

  const onSubmit = async (v: Values) => {
    setError(null);
    try {
      await api('/public/enquiries', { method: 'POST', auth: false, body: { ...v, phone: v.phone || undefined, subject: v.subject || undefined } });
      setSent(true);
      reset();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <div className="container-page py-12 md:py-16">
      <header className="max-w-2xl">
        <p className="eyebrow text-brass-dark">Contact</p>
        <h1 className="mt-3 text-5xl md:text-6xl">We’d love to hear from you</h1>
        <p className="mt-5 text-lg leading-relaxed text-ink-soft">Questions about a stay, a celebration or a group booking — write to us and we will reply within a day.</p>
      </header>
      <div className="mt-14 grid gap-14 lg:grid-cols-[1fr_1.2fr]">
        <div className="space-y-8">
          <ul className="space-y-5 text-[1.02rem]">
            {address && (
              <li className="flex gap-4">
                <MapPin className="mt-1 h-5 w-5 shrink-0 text-brass" aria-hidden="true" />
                {address}
              </li>
            )}
            {contact.phone && (
              <li className="flex gap-4">
                <Phone className="mt-1 h-5 w-5 shrink-0 text-brass" aria-hidden="true" />
                <a href={`tel:${contact.phone.replace(/\s/g, '')}`} className="hover:underline">
                  {contact.phone}
                </a>
              </li>
            )}
            {contact.email && (
              <li className="flex gap-4">
                <Mail className="mt-1 h-5 w-5 shrink-0 text-brass" aria-hidden="true" />
                <a href={`mailto:${contact.email}`} className="hover:underline">
                  {contact.email}
                </a>
              </li>
            )}
            {whatsapp && (
              <li className="flex gap-4">
                <MessageCircle className="mt-1 h-5 w-5 shrink-0 text-brass" aria-hidden="true" />
                <a href={`https://wa.me/${whatsapp}`} target="_blank" rel="noopener noreferrer" className="hover:underline">
                  WhatsApp {contact.whatsapp}
                </a>
              </li>
            )}
          </ul>
          {mapUrl && <iframe title={`Map showing ${data!.content.brand.hotelName}`} src={mapUrl} className="h-80 w-full border-0" loading="lazy" referrerPolicy="no-referrer-when-downgrade" />}
        </div>
        <div className="border border-sand bg-white/70 p-6 sm:p-10">
          {sent ? (
            <div className="py-10 text-center" role="status">
              <h2 className="text-4xl">Thank you</h2>
              <p className="mt-4 text-ink-soft">Your message has reached us. We will reply as soon as we can.</p>
              <Button variant="outline" className="mt-8" onClick={() => setSent(false)}>
                Send another message
              </Button>
            </div>
          ) : (
            <form onSubmit={handleSubmit(onSubmit)} className="grid gap-5 sm:grid-cols-2" noValidate>
              <Field label="Name" required error={formState.errors.name?.message}>
                {(p) => <Input {...p} {...register('name')} autoComplete="name" />}
              </Field>
              <Field label="Email" required error={formState.errors.email?.message}>
                {(p) => <Input {...p} {...register('email')} type="email" autoComplete="email" />}
              </Field>
              <Field label="Phone" error={formState.errors.phone?.message}>
                {(p) => <Input {...p} {...register('phone')} type="tel" autoComplete="tel" />}
              </Field>
              <Field label="Subject" error={formState.errors.subject?.message}>
                {(p) => <Input {...p} {...register('subject')} />}
              </Field>
              <Field label="Message" required error={formState.errors.message?.message} className="sm:col-span-2">
                {(p) => <Textarea {...p} {...register('message')} rows={6} />}
              </Field>
              {error && (
                <Notice tone="danger" className="sm:col-span-2">
                  <span role="alert">{error}</span>
                </Notice>
              )}
              <Button type="submit" size="lg" loading={formState.isSubmitting} className="sm:col-span-2 sm:justify-self-start">
                Send message
              </Button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
