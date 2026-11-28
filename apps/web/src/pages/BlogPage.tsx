import { ArrowRight } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { Button } from '@/components/ui/Button';
import { Reveal } from '@/components/ui/Reveal';
import { EmptyState, ErrorState, PageLoader } from '@/components/ui/States';
import { cn, sized } from '@/lib/format';
import { usePosts } from '@/lib/queries';
import { usePageMeta } from '@/lib/seo';

export const postDate = (iso?: string) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }) : '');

export default function BlogPage() {
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get('page')) || 1);
  const tag = params.get('tag') ?? undefined;
  const posts = usePosts(page, tag);
  usePageMeta({ title: 'Journal', description: 'Stories, guides and news from the hotel.' });

  const tags = [...new Set((posts.data?.items ?? []).flatMap((p) => p.tags))];
  const pages = posts.data ? Math.ceil(posts.data.total / posts.data.pageSize) : 1;
  const go = (next: Record<string, string | undefined>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) {
      if (v) p.set(k, v);
      else p.delete(k);
    }
    setParams(p);
  };

  return (
    <div className="container-page py-12 md:py-16">
      <header className="max-w-2xl">
        <p className="eyebrow text-brass-dark">Journal</p>
        <h1 className="mt-3 text-5xl md:text-6xl">Notes from the hills</h1>
      </header>
      {(tags.length > 0 || tag) && (
        <div className="mt-8 flex flex-wrap gap-2" role="group" aria-label="Filter by topic">
          <button type="button" onClick={() => go({ tag: undefined, page: undefined })} className={cn('eyebrow border px-3 py-1.5', !tag ? 'border-ink bg-ink text-ivory' : 'border-sand hover:border-ink')} aria-pressed={!tag}>
            All
          </button>
          {[...new Set([...(tag ? [tag] : []), ...tags])].map((t) => (
            <button key={t} type="button" onClick={() => go({ tag: t, page: undefined })} className={cn('eyebrow border px-3 py-1.5', tag === t ? 'border-ink bg-ink text-ivory' : 'border-sand hover:border-ink')} aria-pressed={tag === t}>
              {t}
            </button>
          ))}
        </div>
      )}
      {posts.isPending ? (
        <PageLoader />
      ) : posts.isError ? (
        <ErrorState error={posts.error} onRetry={() => void posts.refetch()} />
      ) : !posts.data.items.length ? (
        <EmptyState title="No stories yet">New stories are on their way.</EmptyState>
      ) : (
        <>
          <div className="mt-12 grid gap-12 md:grid-cols-2 lg:grid-cols-3">
            {posts.data.items.map((post, i) => (
              <Reveal key={post._id} as="article" delay={(i % 3) * 0.06} className="group">
                <Link to={`/blog/${post.slug}`} className="block overflow-hidden bg-sand">
                  {post.coverImage ? (
                    <img src={sized(post.coverImage, 900)} alt="" loading="lazy" className="aspect-[3/2] w-full object-cover transition-transform duration-[1.2s] group-hover:scale-105" />
                  ) : (
                    <div className="aspect-[3/2] bg-forest" aria-hidden="true" />
                  )}
                </Link>
                <p className="eyebrow mt-5 text-ink-muted">
                  {postDate(post.publishedAt)}
                  {post.tags[0] ? ` · ${post.tags[0]}` : ''}
                </p>
                <h2 className="mt-2 text-3xl">
                  <Link to={`/blog/${post.slug}`} className="hover:text-brass-dark">
                    {post.title}
                  </Link>
                </h2>
                {post.excerpt && <p className="mt-3 leading-relaxed text-ink-soft">{post.excerpt}</p>}
                <Link to={`/blog/${post.slug}`} className="eyebrow mt-4 inline-flex items-center gap-2 text-brass-dark" aria-label={`Read ${post.title}`}>
                  Read <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" aria-hidden="true" />
                </Link>
              </Reveal>
            ))}
          </div>
          {pages > 1 && (
            <nav className="mt-16 flex items-center justify-center gap-4" aria-label="Pagination">
              <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => go({ page: String(page - 1) })}>
                Newer
              </Button>
              <span className="text-sm text-ink-muted">
                Page {page} of {pages}
              </span>
              <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => go({ page: String(page + 1) })}>
                Older
              </Button>
            </nav>
          )}
        </>
      )}
    </div>
  );
}
