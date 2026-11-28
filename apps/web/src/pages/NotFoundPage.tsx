import { ButtonLink } from '@/components/ui/Button';
import { usePageMeta } from '@/lib/seo';

export default function NotFoundPage() {
  usePageMeta({ title: 'Page not found' });
  return (
    <div className="container-page flex min-h-[60vh] flex-col items-center justify-center py-24 text-center">
      <p className="eyebrow text-brass-dark">404</p>
      <h1 className="mt-4 text-5xl md:text-6xl">This path leads nowhere</h1>
      <p className="mt-5 max-w-md text-ink-soft">The page you were looking for has moved or no longer exists.</p>
      <div className="mt-10 flex flex-wrap justify-center gap-4">
        <ButtonLink to="/">Back to home</ButtonLink>
        <ButtonLink to="/rooms" variant="outline">
          See rooms
        </ButtonLink>
      </div>
    </div>
  );
}
