import { Plus } from 'lucide-react';
import { Link } from 'react-router';
import { Reveal } from '@/components/ui/Reveal';
import { EmptyState, ErrorState, PageLoader } from '@/components/ui/States';
import { useFaqs } from '@/lib/queries';
import { usePageMeta } from '@/lib/seo';

export default function FaqPage() {
  const faqs = useFaqs();
  usePageMeta({ title: 'Frequently asked questions' });

  const groups = new Map<string, NonNullable<typeof faqs.data>>();
  for (const f of faqs.data ?? []) {
    const key = f.category || 'General';
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }

  return (
    <div className="container-page grid gap-14 py-12 md:py-16 lg:grid-cols-[1fr_2fr]">
      <header>
        <p className="eyebrow text-brass-dark">Help</p>
        <h1 className="mt-3 text-5xl md:text-6xl">Questions, answered</h1>
        <p className="mt-5 leading-relaxed text-ink-soft">
          Can’t find what you’re looking for?{' '}
          <Link to="/contact" className="text-brass-dark underline underline-offset-4">
            Write to us
          </Link>{' '}
          and we will reply within a day.
        </p>
      </header>
      <div>
        {faqs.isPending ? (
          <PageLoader />
        ) : faqs.isError ? (
          <ErrorState error={faqs.error} onRetry={() => void faqs.refetch()} />
        ) : !faqs.data.length ? (
          <EmptyState title="No questions yet" />
        ) : (
          [...groups.entries()].map(([group, items]) => (
            <Reveal key={group} as="section" className="mb-12">
              <h2 className="eyebrow mb-2 text-brass-dark">{group}</h2>
              <div className="divide-y divide-sand border-y border-sand">
                {items.map((f) => (
                  <details key={f._id} className="group py-1">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-6 py-5 font-display text-2xl leading-snug [&::-webkit-details-marker]:hidden">
                      {f.question}
                      <Plus className="h-5 w-5 shrink-0 text-brass transition-transform duration-300 group-open:rotate-45" aria-hidden="true" />
                    </summary>
                    <p className="pb-6 pr-10 leading-relaxed text-ink-soft">{f.answer}</p>
                  </details>
                ))}
              </div>
            </Reveal>
          ))
        )}
      </div>
    </div>
  );
}
