import { formatDisplayDate, formatMoney, type PromotionDTO } from '@hms/shared';
import { ButtonLink } from '@/components/ui/Button';
import { Reveal } from '@/components/ui/Reveal';
import { EmptyState, ErrorState, PageLoader } from '@/components/ui/States';
import { sized } from '@/lib/format';
import { useCategories, usePromotions } from '@/lib/queries';
import { usePageMeta } from '@/lib/seo';

function discountLabel(p: PromotionDTO): string {
  const value = p.discount.kind === 'PERCENT' ? `${p.discount.value}% off` : `${formatMoney(p.discount.value)} off`;
  return p.discount.maxAmount ? `${value} (up to ${formatMoney(p.discount.maxAmount)})` : value;
}

export default function OffersPage() {
  const promotions = usePromotions();
  const categories = useCategories();
  usePageMeta({ title: 'Offers', description: 'Special offers when you book directly with us.' });
  const names = new Map((categories.data ?? []).map((c) => [c._id, c.name]));

  return (
    <div className="container-page py-12 md:py-16">
      <header className="max-w-2xl">
        <p className="eyebrow text-brass-dark">Book direct</p>
        <h1 className="mt-3 text-5xl md:text-6xl">Offers</h1>
        <p className="mt-5 text-lg leading-relaxed text-ink-soft">Our best rates are always here. Offers apply automatically at checkout when your stay qualifies.</p>
      </header>
      {promotions.isPending ? (
        <PageLoader />
      ) : promotions.isError ? (
        <ErrorState error={promotions.error} onRetry={() => void promotions.refetch()} />
      ) : !promotions.data.length ? (
        <EmptyState title="No offers right now" action={<ButtonLink to="/rooms">See rooms &amp; rates</ButtonLink>}>
          Check back soon — or book now at our best available rate.
        </EmptyState>
      ) : (
        <div className="mt-14 space-y-16">
          {promotions.data.map((p, i) => {
            const conditions = [
              p.minNights ? `Minimum stay ${p.minNights} nights` : null,
              p.stayFrom || p.stayTo ? `For arrivals ${p.stayFrom ? `from ${formatDisplayDate(p.stayFrom)}` : ''}${p.stayTo ? ` until ${formatDisplayDate(p.stayTo)}` : ''}` : null,
              p.bookTo ? `Book by ${formatDisplayDate(p.bookTo)}` : null,
              p.categoryIds.length ? `Valid for ${p.categoryIds.map((id) => names.get(id)).filter(Boolean).join(', ')}` : 'Valid for all rooms',
            ].filter(Boolean) as string[];
            return (
              <Reveal key={p._id} as="article" className={`grid items-center gap-10 md:grid-cols-2 ${i % 2 ? 'md:[&>*:first-child]:order-2' : ''}`}>
                {p.image ? <img src={sized(p.image, 1200)} alt="" loading="lazy" className="aspect-[3/2] w-full object-cover" /> : <div className="aspect-[3/2] bg-forest" aria-hidden="true" />}
                <div>
                  <p className="eyebrow text-brass-dark">{discountLabel(p)}</p>
                  <h2 className="mt-3 text-4xl">{p.name}</h2>
                  {p.description && <p className="mt-4 leading-relaxed text-ink-soft">{p.description}</p>}
                  <ul className="mt-6 space-y-2 border-t border-sand pt-5 text-sm text-ink-soft">
                    {conditions.map((c) => (
                      <li key={c}>· {c}</li>
                    ))}
                  </ul>
                  <ButtonLink to="/rooms" className="mt-8">
                    Check availability
                  </ButtonLink>
                </div>
              </Reveal>
            );
          })}
        </div>
      )}
    </div>
  );
}
