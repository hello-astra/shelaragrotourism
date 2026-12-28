import { Link } from 'react-router';
import { cn } from '@/lib/format';
import { useSite } from '@/lib/queries';

/** The hotel's name in the logo's lettering. Only the name is set in it; everything else keeps the site's own fonts. */
export function BrandName({ name, className }: { name: string; className?: string }) {
  // The logo uses a curly apostrophe; a typed straight one has a different shape in this font.
  return <span className={cn('font-script', className)}>{name.replace(/'/g, '’')}</span>;
}

/** Logo, name and subtitle, linking home. A logo uploaded in Admin → Website replaces the built-in one. */
export function Brand({ light, className }: { light?: boolean; className?: string }) {
  const { data } = useSite();
  const brand = data?.content.brand;
  return (
    <Link to="/" className={cn('flex min-w-0 items-center gap-3', className)} aria-label={`${brand?.hotelName ?? 'Home'} — home`}>
      <img src={brand?.logoUrl || '/logo.webp'} alt="" width={56} height={56} className="h-12 w-auto shrink-0 sm:h-14" />
      <span className="min-w-0">
        {brand?.hotelName && <BrandName name={brand.hotelName} className={cn('block text-[2.1rem] leading-[0.95] sm:text-[2.5rem]', light ? 'text-white' : 'text-ink')} />}
        {brand?.tagline && (
          <span className={cn('eyebrow mt-0.5 block text-balance text-[0.5rem] leading-[1.35] tracking-[0.12em] sm:text-[0.6rem] sm:tracking-[0.2em]', light ? 'text-white/80' : 'text-ink-muted')}>{brand.tagline}</span>
        )}
      </span>
    </Link>
  );
}
