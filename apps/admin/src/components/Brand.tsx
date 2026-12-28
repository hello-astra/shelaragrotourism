import { useQuery } from '@tanstack/react-query';
import type { SiteContentDTO } from '@hms/shared';
import { cn } from '@/components/ui';
import { api } from '@/lib/api';

/**
 * The hotel's logo, name and subtitle as the website shows them (edited under Website content → Brand).
 * Read from the public endpoint, so it also works on the sign-in page and for staff without content access.
 */
export function Brand({ size = 'sm', stacked, className }: { size?: 'sm' | 'lg'; stacked?: boolean; className?: string }) {
  const brand = useQuery({ queryKey: ['brand'], queryFn: () => api<{ content: SiteContentDTO }>('/public/site'), staleTime: 5 * 60_000 }).data?.content.brand;
  const lg = size === 'lg';
  return (
    <div className={cn('flex min-w-0 items-center', lg ? 'gap-4' : 'gap-2.5', stacked && 'flex-col gap-2 text-center', className)}>
      <img src={brand?.logoUrl || '/logo.webp'} alt="" className={cn('w-auto shrink-0', lg ? 'h-16' : 'h-11')} />
      <div className="min-w-0">
        {/* The logo's lettering, for the name only. It uses a curly apostrophe. */}
        <p className={cn('truncate font-script leading-none text-slate-900', lg ? 'min-h-11 px-1 text-[2.75rem]' : 'min-h-7 text-[1.75rem]')}>{brand?.hotelName.replace(/'/g, '’')}</p>
        <p className={cn('text-balance text-slate-500', lg ? 'min-h-4 text-xs' : 'min-h-3 text-[10px] leading-3')}>{brand?.tagline}</p>
      </div>
    </div>
  );
}
