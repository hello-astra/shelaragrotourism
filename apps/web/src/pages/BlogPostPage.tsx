import { ArrowLeft } from 'lucide-react';
import { Link, useParams } from 'react-router';
import { ButtonLink } from '@/components/ui/Button';
import { EmptyState, ErrorState, PageLoader } from '@/components/ui/States';
import { sized } from '@/lib/format';
import { Markdown, plainExcerpt } from '@/lib/markdown';
import { usePost } from '@/lib/queries';
import { usePageMeta } from '@/lib/seo';
import { postDate } from './BlogPage';

export default function BlogPostPage() {
  const { slug } = useParams();
  const post = usePost(slug);
  usePageMeta({ title: post.data?.title, description: post.data ? post.data.excerpt || plainExcerpt(post.data.body) : undefined, image: post.data?.coverImage });

  if (post.isPending) return <PageLoader />;
  if (post.isError) {
    return (post.error as { status?: number }).status === 404 ? (
      <EmptyState title="Story not found" className="py-32" action={<ButtonLink to="/blog">Back to the journal</ButtonLink>} />
    ) : (
      <ErrorState error={post.error} onRetry={() => void post.refetch()} />
    );
  }
  const p = post.data;
  return (
    <article className="pb-20">
      <header className="container-page max-w-3xl pt-10 text-center">
        <Link to="/blog" className="eyebrow inline-flex items-center gap-2 text-ink-muted hover:text-ink">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Journal
        </Link>
        <p className="eyebrow mt-8 text-brass-dark">
          {postDate(p.publishedAt ?? p.updatedAt)}
          {p.author ? ` · ${p.author}` : ''}
          {p.status === 'DRAFT' ? ' · Draft preview' : ''}
        </p>
        <h1 className="mt-4 text-5xl leading-[1.05] md:text-6xl">{p.title}</h1>
        {p.excerpt && <p className="mx-auto mt-6 max-w-2xl font-display text-2xl leading-snug text-ink-soft">{p.excerpt}</p>}
      </header>
      {p.coverImage && (
        <div className="container-page mt-12 max-w-5xl">
          <img src={sized(p.coverImage, 1800)} alt="" className="aspect-[16/9] w-full object-cover" />
        </div>
      )}
      <Markdown source={p.body} className="container-page mt-12 max-w-2xl text-[1.08rem]" />
      {p.tags.length > 0 && (
        <div className="container-page mt-12 flex max-w-2xl flex-wrap gap-2">
          {p.tags.map((t) => (
            <Link key={t} to={`/blog?tag=${encodeURIComponent(t)}`} className="eyebrow border border-sand px-3 py-1.5 hover:border-ink">
              {t}
            </Link>
          ))}
        </div>
      )}
      <div className="container-page mt-16 max-w-2xl border-t border-sand pt-10 text-center">
        <p className="font-display text-3xl">Come and see for yourself</p>
        <ButtonLink to="/rooms" className="mt-6">
          Check availability
        </ButtonLink>
      </div>
    </article>
  );
}
