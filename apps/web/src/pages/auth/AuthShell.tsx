import type { ReactNode } from 'react';
import { sized } from '@/lib/format';
import { useSite } from '@/lib/queries';

/** Split layout for account pages: photograph on the left, form on the right. */
export function AuthShell({ eyebrow, title, intro, children }: { eyebrow: string; title: string; intro?: ReactNode; children: ReactNode }) {
  const { data } = useSite();
  const image = data?.content.intro.imageUrl || data?.content.gallery[0]?.url || data?.content.hero.banners[0]?.imageUrl;
  return (
    <div className="grid min-h-[calc(100vh-5rem)] lg:grid-cols-2">
      <div className="relative hidden bg-forest lg:block">
        {image && <img src={sized(image, 1400)} alt="" className="absolute inset-0 h-full w-full object-cover opacity-80" />}
        <div className="absolute inset-0 bg-gradient-to-t from-forest-dark/80 to-transparent" aria-hidden="true" />
        <p className="absolute bottom-12 left-12 right-12 font-display text-4xl leading-tight text-ivory">{data?.content.brand.tagline}</p>
      </div>
      <div className="flex items-center justify-center px-5 py-16 sm:px-10">
        <div className="w-full max-w-md">
          <p className="eyebrow text-brass-dark">{eyebrow}</p>
          <h1 className="mt-3 text-5xl">{title}</h1>
          {intro && <div className="mt-4 text-ink-soft">{intro}</div>}
          <div className="mt-10">{children}</div>
        </div>
      </div>
    </div>
  );
}
