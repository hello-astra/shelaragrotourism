import { useQuery } from '@tanstack/react-query';
import { ExternalLink, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ContentStatus, PostDTO } from '@hms/shared';
import { confirmAction, Drawer } from '@/components/overlay';
import { DataTable, Pagination } from '@/components/table';
import { Badge, Button, Card, Field, Input, Select, Textarea } from '@/components/ui';
import { api, type Paged } from '@/lib/api';
import { fmtDate } from '@/lib/format';
import { useDebounced } from '@/lib/hooks';
import { useAction } from '@/lib/query';
import { ImageField, openOnWebsite, TagInput } from './shared';

function PostEditor({ post, open, onClose }: { post: PostDTO | null; open: boolean; onClose: () => void }) {
  const [f, setF] = useState({ title: '', slug: '', excerpt: '', body: '', coverImage: '', tags: [] as string[], status: 'DRAFT' as ContentStatus, author: '' });
  useEffect(() => {
    if (open)
      setF({
        title: post?.title ?? '',
        slug: post?.slug ?? '',
        excerpt: post?.excerpt ?? '',
        body: post?.body ?? '',
        coverImage: post?.coverImage ?? '',
        tags: post?.tags ?? [],
        status: post?.status ?? 'DRAFT',
        author: post?.author ?? '',
      });
  }, [open, post]);
  const body = {
    title: f.title.trim(),
    ...(f.slug.trim() ? { slug: f.slug.trim() } : {}),
    excerpt: f.excerpt.trim(),
    body: f.body,
    ...(f.coverImage ? { coverImage: f.coverImage } : {}),
    tags: f.tags,
    status: f.status,
    ...(f.author.trim() ? { author: f.author.trim() } : {}),
  };
  const save = useAction(() => (post ? api<PostDTO>(`/admin/content/posts/${post._id}`, { method: 'PATCH', body }) : api<PostDTO>('/admin/content/posts', { method: 'POST', body })), {
    success: post ? 'Post saved' : 'Post created',
    invalidate: [['posts']],
    onSuccess: onClose,
  });
  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={post ? 'Edit post' : 'New post'}
      width="max-w-3xl"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={f.title.trim().length < 3} loading={save.isPending} onClick={() => save.mutate()}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Title" required>
          <Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} maxLength={200} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="URL slug" hint="Generated from the title when empty">
            <Input value={f.slug} onChange={(e) => setF({ ...f, slug: e.target.value })} />
          </Field>
          <Field label="Author">
            <Input value={f.author} onChange={(e) => setF({ ...f, author: e.target.value })} />
          </Field>
          <Field label="Status">
            <Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as ContentStatus })}>
              <option value="DRAFT">Draft (hidden)</option>
              <option value="PUBLISHED">Published</option>
            </Select>
          </Field>
        </div>
        <Field label="Cover image">
          <ImageField value={f.coverImage} onChange={(v) => setF({ ...f, coverImage: v })} />
        </Field>
        <Field label="Excerpt" hint={`${f.excerpt.length}/500 — shown on the blog list`}>
          <Textarea rows={2} maxLength={500} value={f.excerpt} onChange={(e) => setF({ ...f, excerpt: e.target.value })} />
        </Field>
        <Field label="Body" hint='Markdown: ## headings, **bold**, - lists, > quotes, [links](https://…), and images on their own line: ![alt text](image URL "caption") — upload in the Media tab and paste its URL.'>
          <Textarea rows={16} className="font-mono text-xs" value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} />
        </Field>
        <Field label="Tags">
          <TagInput value={f.tags} onChange={(tags) => setF({ ...f, tags })} />
        </Field>
      </div>
    </Drawer>
  );
}

export default function Posts() {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<{ post: PostDTO | null } | null>(null);
  const q = useDebounced(search.trim(), 300);
  const posts = useQuery({
    queryKey: ['posts', q, status, page],
    queryFn: () => api<Paged<PostDTO>>('/admin/content/posts', { query: { q: q || undefined, status: status || undefined, page, pageSize: 20 } }),
    placeholderData: (p) => p,
  });
  const remove = useAction((id: string) => api(`/admin/content/posts/${id}`, { method: 'DELETE' }), { success: 'Post deleted', invalidate: [['posts']] });
  const open = async (id: string) => {
    const full = await api<PostDTO>(`/admin/content/posts/${id}`);
    setEditing({ post: full });
  };
  return (
    <Card
      bodyClassName="p-0"
      title="Blog posts"
      actions={
        <>
          <Input className="w-56" placeholder="Search titles…" value={search} onChange={(e) => (setSearch(e.target.value), setPage(1))} aria-label="Search posts" />
          <Select className="w-36" value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))} aria-label="Status">
            <option value="">All</option>
            <option value="PUBLISHED">Published</option>
            <option value="DRAFT">Drafts</option>
          </Select>
          <Button variant="primary" icon={Plus} onClick={() => setEditing({ post: null })}>
            New post
          </Button>
        </>
      }
    >
      <DataTable
        rows={posts.data?.items}
        loading={posts.isFetching}
        error={posts.isError ? posts.error : undefined}
        rowKey={(p) => p._id}
        onRowClick={(p) => void open(p._id)}
        empty={{ title: 'No posts yet' }}
        columns={[
          {
            key: 'title',
            header: 'Post',
            cell: (p) => (
              <div className="flex items-center gap-3">
                {p.coverImage ? <img src={p.coverImage} alt="" className="h-10 w-14 rounded object-cover" loading="lazy" /> : <div className="h-10 w-14 rounded bg-slate-100" />}
                <div>
                  <p className="font-medium text-slate-900">{p.title}</p>
                  <p className="text-xs text-slate-500">/blog/{p.slug}</p>
                </div>
              </div>
            ),
          },
          { key: 'status', header: 'Status', cell: (p) => (p.status === 'PUBLISHED' ? <Badge tone="emerald">Published</Badge> : <Badge>Draft</Badge>) },
          { key: 'date', header: 'Published', cell: (p) => (p.publishedAt ? fmtDate(p.publishedAt) : '—') },
          { key: 'tags', header: 'Tags', cell: (p) => <span className="text-xs text-slate-500">{p.tags.join(', ')}</span> },
          {
            key: 'act',
            header: <span className="sr-only">Actions</span>,
            align: 'right',
            cell: (p) => (
              <span className="inline-flex gap-1" onClick={(e) => e.stopPropagation()}>
                <Button size="sm" variant="ghost" icon={ExternalLink} onClick={() => void openOnWebsite(`/blog/${p.slug}`)}>
                  {p.status === 'PUBLISHED' ? 'View' : 'Preview'}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-rose-600"
                  onClick={async () => {
                    if (await confirmAction({ title: `Delete “${p.title}”?`, tone: 'danger', confirmLabel: 'Delete' })) remove.mutate(p._id);
                  }}
                >
                  Delete
                </Button>
              </span>
            ),
          },
        ]}
      />
      {posts.data ? <Pagination page={page} pageSize={20} total={posts.data.total} onChange={setPage} /> : null}
      <PostEditor post={editing?.post ?? null} open={!!editing} onClose={() => setEditing(null)} />
    </Card>
  );
}
