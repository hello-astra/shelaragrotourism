import { AlertTriangle, Eye } from 'lucide-react';
import { lazy, Suspense, useEffect, useState } from 'react';
import { isRouteErrorResponse, Link, Outlet, ScrollRestoration, useLocation, useRouteError } from 'react-router';
import { cn } from '@/lib/format';
import { useSite } from '@/lib/queries';
import { clearPreviewToken } from '@/lib/session-storage';
import { ButtonLink } from '../ui/Button';
import { ErrorState, PageLoader } from '../ui/States';
import { Footer } from './Footer';
import { Header } from './Header';

// Own chunk, loaded after the page: it isn't needed for first paint.
const FaqChatbot = lazy(() => import('../chat/FaqChatbot'));

function PreviewBanner() {
  const { data } = useSite();
  const preview = !!data?.preview;
  useEffect(() => {
    document.documentElement.style.setProperty('--preview-offset', preview ? '36px' : '0px');
  }, [preview]);
  if (!preview) return null;
  return (
    <div className="fixed inset-x-0 top-0 z-[55] flex h-9 items-center justify-center gap-3 bg-brass text-xs font-semibold tracking-wide text-white no-print">
      <Eye className="h-4 w-4" aria-hidden="true" />
      Preview — unpublished changes are shown
      <button
        type="button"
        className="underline underline-offset-2"
        onClick={() => {
          clearPreviewToken();
          window.location.reload();
        }}
      >
        Exit preview
      </button>
    </div>
  );
}

/**
 * Sticky "Book now" bar on small screens (hidden during checkout and on booking pages).
 * On the home page it appears only once the hero's own search card has scrolled away.
 */
function MobileBookBar() {
  const { pathname } = useLocation();
  const onHome = pathname === '/';
  const [pastHero, setPastHero] = useState(false);
  useEffect(() => {
    if (!onHome) return;
    const update = () => setPastHero(window.scrollY > window.innerHeight * 0.85);
    update();
    window.addEventListener('scroll', update, { passive: true });
    return () => window.removeEventListener('scroll', update);
  }, [onHome]);
  if (pathname.startsWith('/book') || pathname.startsWith('/rooms') || pathname.startsWith('/login') || pathname.startsWith('/register')) return null;
  if (onHome && !pastHero) return null;
  return (
    <div className="fixed inset-x-0 bottom-0 z-40 border-t border-sand bg-ivory/95 p-3 backdrop-blur sm:hidden no-print">
      <ButtonLink to="/rooms" className="w-full" size="md">
        Check availability
      </ButtonLink>
    </div>
  );
}

export function Layout() {
  const site = useSite();
  const { pathname } = useLocation();
  const overHero = pathname === '/';
  if (site.isPending) return <PageLoader label="Loading the hotel" />;
  if (site.isError) return <ErrorState error={site.error} onRetry={() => void site.refetch()} title="We could not load the website" className="min-h-screen" />;
  return (
    <>
      <a href="#main" className="sr-only z-[90] bg-ink px-4 py-2 text-ivory focus:not-sr-only focus:fixed focus:left-4 focus:top-4">
        Skip to content
      </a>
      <PreviewBanner />
      <Header />
      <main id="main" className={cn('min-h-[70vh] pb-20 sm:pb-0', !overHero && 'pt-[calc(5rem+var(--preview-offset,0px))]')}>
        <Outlet />
      </main>
      <Footer />
      <MobileBookBar />
      <Suspense fallback={null}>
        <FaqChatbot />
      </Suspense>
      <ScrollRestoration getKey={(location) => location.pathname} />
    </>
  );
}

export function RouteError() {
  const error = useRouteError();
  const notFound = isRouteErrorResponse(error) && error.status === 404;
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-ivory px-6 text-center">
      <AlertTriangle className="h-8 w-8 text-brass" strokeWidth={1.4} aria-hidden="true" />
      <h1 className="text-5xl">{notFound ? 'Page not found' : 'Something went wrong'}</h1>
      <p className="max-w-md text-ink-soft">{notFound ? 'The page you were looking for has moved or no longer exists.' : 'An unexpected error occurred. Please reload the page.'}</p>
      <div className="flex gap-3">
        <Link to="/" className="eyebrow border border-ink px-5 py-3 hover:bg-ink hover:text-ivory">
          Back to home
        </Link>
        {!notFound && (
          <button type="button" className="eyebrow px-5 py-3 text-brass-dark hover:underline" onClick={() => window.location.reload()}>
            Reload
          </button>
        )}
      </div>
    </div>
  );
}
