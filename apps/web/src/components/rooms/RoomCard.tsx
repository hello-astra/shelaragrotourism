import { formatMoney } from '@hms/shared';
import { ArrowRight, BedDouble, Maximize, Mountain, Users } from 'lucide-react';
import { Link } from 'react-router';
import type { PublicCategory } from '@/lib/types';
import { sized } from '@/lib/format';

export function RoomSpecs({ category, className = '' }: { category: Pick<PublicCategory, 'sizeSqft' | 'bedType' | 'view' | 'maxOccupancy'>; className?: string }) {
  const specs = [
    category.sizeSqft ? { Icon: Maximize, label: `${category.sizeSqft} sq ft` } : null,
    category.bedType ? { Icon: BedDouble, label: category.bedType } : null,
    category.view ? { Icon: Mountain, label: `${category.view} view` } : null,
    { Icon: Users, label: `Up to ${category.maxOccupancy} guests` },
  ].filter(Boolean) as { Icon: typeof Users; label: string }[];
  return (
    <ul className={`flex flex-wrap gap-x-5 gap-y-2 text-sm text-ink-soft ${className}`}>
      {specs.map(({ Icon, label }) => (
        <li key={label} className="inline-flex items-center gap-2">
          <Icon className="h-4 w-4 text-brass" strokeWidth={1.5} aria-hidden="true" />
          {label}
        </li>
      ))}
    </ul>
  );
}

/** Editorial room card for browsing (no dates selected). */
export function RoomCard({ category, search }: { category: PublicCategory; search?: string }) {
  const image = category.images[0];
  const href = `/rooms/${category.slug}${search ? `?${search}` : ''}`;
  return (
    <article className="group flex flex-col">
      <Link to={href} className="relative block aspect-[4/5] overflow-hidden bg-sand" aria-label={`${category.name} — view room`}>
        {image && (
          <img src={sized(image.url, 900)} alt={image.alt ?? category.name} loading="lazy" decoding="async" className="h-full w-full object-cover transition-transform duration-[1.2s] ease-[var(--ease-luxe)] group-hover:scale-[1.05]" />
        )}
        <span className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-ink/40 to-transparent" aria-hidden="true" />
      </Link>
      <div className="flex flex-1 flex-col pt-6">
        <h3 className="text-3xl">
          <Link to={href} className="hover:text-brass-dark">
            {category.name}
          </Link>
        </h3>
        <p className="mt-3 text-[0.95rem] leading-relaxed text-ink-soft">{category.shortDescription}</p>
        <RoomSpecs category={category} className="mt-4" />
        <div className="mt-auto flex items-end justify-between gap-4 pt-6">
          <p className="text-sm text-ink-muted">
            From <span className="font-display text-2xl text-ink">{formatMoney(category.basePrice)}</span> / night
          </p>
          <Link to={href} className="eyebrow inline-flex items-center gap-2 text-brass-dark">
            View room <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" aria-hidden="true" />
          </Link>
        </div>
      </div>
    </article>
  );
}
