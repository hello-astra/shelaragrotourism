import { ExternalLink, ShieldCheck } from 'lucide-react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { buttonClasses, ButtonLink } from '@/components/ui/Button';
import { usePageMeta } from '@/lib/seo';
import { useSite } from '@/lib/queries';
import type { PublicBookingSettings } from '@/lib/types';

type Engine = PublicBookingSettings['engine'];
type StayflexiEngine = Extract<Engine, { mode: 'STAYFLEXI_EMBED' }>;

/**
 * Where guests book. NATIVE: this site's own search and checkout. STAYFLEXI_EMBED: the hotel's
 * Stayflexi booking engine, embedded on /book or opened in a new tab — in that mode the site never
 * takes a room hold of its own (Stayflexi owns availability for website guests).
 */
export function useBookingEngine() {
  const { data } = useSite();
  const navigate = useNavigate();
  const engine: Engine = data?.booking.engine ?? { mode: 'NATIVE' };
  const external = engine.mode === 'STAYFLEXI_EMBED';
  /** Opens the Stayflexi engine; returns false in NATIVE mode so callers continue with their own flow. */
  const open = (): boolean => {
    if (engine.mode !== 'STAYFLEXI_EMBED') return false;
    if (engine.display === 'NEW_TAB') window.open(engine.url, '_blank', 'noopener,noreferrer');
    else navigate('/book');
    return true;
  };
  return { engine, external, open };
}

/** The "Book now" call to action, pointing at whichever booking engine the hotel uses. */
export function BookNowLink({ children, variant, size, className, onClick }: { children: ReactNode; variant?: 'primary' | 'light'; size?: 'sm' | 'md' | 'lg'; className?: string; onClick?: () => void }) {
  const { engine } = useBookingEngine();
  if (engine.mode === 'STAYFLEXI_EMBED' && engine.display === 'NEW_TAB') {
    return (
      <a href={engine.url} target="_blank" rel="noopener noreferrer" className={buttonClasses(variant, size, className)} onClick={onClick}>
        {children}
      </a>
    );
  }
  return (
    <ButtonLink to={engine.mode === 'STAYFLEXI_EMBED' ? '/book' : '/rooms'} variant={variant} size={size} className={className} onClick={onClick}>
      {children}
    </ButtonLink>
  );
}

/** /book in STAYFLEXI_EMBED mode: the Stayflexi booking engine inside the site. */
export function StayflexiEnginePage({ engine }: { engine: StayflexiEngine }) {
  usePageMeta({ title: 'Book your stay', description: 'Check availability and book directly with us.' });
  return (
    <section className="container-page py-10 md:py-14">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow text-brass-dark">Reservations</p>
          <h1 className="mt-2 font-display text-4xl text-ink md:text-5xl">Book your stay</h1>
        </div>
        <a href={engine.url} target="_blank" rel="noopener noreferrer" className={buttonClasses('outline', 'sm')}>
          Open in a new tab <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
        </a>
      </div>
      {engine.display === 'EMBED' ? (
        <div className="overflow-hidden border border-sand bg-white shadow-[var(--shadow-soft)]">
          <iframe
            src={engine.url}
            title="Booking engine"
            className="block h-[calc(100dvh-12rem)] min-h-[680px] w-full border-0"
            allow="payment *; clipboard-write"
            referrerPolicy="strict-origin-when-cross-origin"
            loading="eager"
          />
        </div>
      ) : (
        <div className="border border-sand bg-ivory p-10 text-center">
          <p className="mx-auto max-w-lg text-ink-soft">Our booking engine opens in a new tab, with live availability and our best direct rates.</p>
          <a href={engine.url} target="_blank" rel="noopener noreferrer" className={buttonClasses('primary', 'lg', 'mt-6')}>
            Check availability <ExternalLink className="h-4 w-4" aria-hidden="true" />
          </a>
        </div>
      )}
      <p className="mt-4 flex items-center gap-2 text-sm text-ink-soft">
        <ShieldCheck className="h-4 w-4 text-forest" aria-hidden="true" /> Secure booking with live availability across every channel.
      </p>
    </section>
  );
}
