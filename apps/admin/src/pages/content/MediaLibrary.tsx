import { useQuery } from '@tanstack/react-query';
import { Copy, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import type { MediaDTO } from '@hms/shared';
import { ImageUploadButton } from '@/components/ImageUpload';
import { confirmAction, Modal } from '@/components/overlay';
import { Pagination } from '@/components/table';
import { Button, Card, EmptyState, Input, QueryState } from '@/components/ui';
import { api, ApiError, type Paged } from '@/lib/api';
import { fmtDate } from '@/lib/format';
import { errorMessage } from '@/lib/query';
import { useQueryClient } from '@tanstack/react-query';

export default function MediaLibrary() {
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [inUse, setInUse] = useState<string[] | null>(null);
  const media = useQuery({ queryKey: ['media', page], queryFn: () => api<Paged<MediaDTO>>('/admin/media', { query: { page, pageSize: 24 } }), placeholderData: (p) => p });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['media'] });

  const saveAlt = async (m: MediaDTO, alt: string) => {
    if (alt === (m.alt ?? '')) return;
    try {
      await api(`/admin/media/${m._id}`, { method: 'PATCH', body: { alt } });
      toast.success('Alt text saved');
      refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const remove = async (m: MediaDTO) => {
    if (!(await confirmAction({ title: 'Delete this image?', message: 'Images still used on the website cannot be deleted.', tone: 'danger', confirmLabel: 'Delete' }))) return;
    try {
      await api(`/admin/media/${m._id}`, { method: 'DELETE' });
      toast.success('Image deleted');
      refresh();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'MEDIA_IN_USE') setInUse(((err.details as { usage?: string[] })?.usage ?? []) as string[]);
      else toast.error(errorMessage(err));
    }
  };

  return (
    <Card title="Media library" description="Uploads are validated, re-encoded to WebP and stripped of location metadata." actions={<ImageUploadButton onUploaded={refresh} />}>
      <QueryState query={media}>
        {(data) =>
          !data.items.length ? (
            <EmptyState title="No images uploaded yet" />
          ) : (
            <>
              <ul className="grid gap-4 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6">
                {data.items.map((m) => (
                  <li key={m._id} className="overflow-hidden rounded-md border border-slate-200">
                    <a href={m.url} target="_blank" rel="noreferrer">
                      <img src={m.thumbUrl} alt={m.alt ?? ''} className="aspect-[4/3] w-full bg-slate-100 object-cover" loading="lazy" />
                    </a>
                    <div className="space-y-2 p-2">
                      <p className="truncate text-xs text-slate-500" title={m.originalName}>
                        {m.width}×{m.height} · {Math.round(m.size / 1024)} KB · {fmtDate(m.createdAt)}
                      </p>
                      <Input defaultValue={m.alt ?? ''} placeholder="Alt text" onBlur={(e) => void saveAlt(m, e.target.value.trim())} aria-label="Alt text" className="h-8 text-xs" />
                      <div className="flex justify-between">
                        <Button
                          size="sm"
                          variant="ghost"
                          icon={Copy}
                          onClick={() =>
                            void navigator.clipboard.writeText(m.url).then(
                              () => toast.success('Image path copied'),
                              () => toast.error('Copy failed'),
                            )
                          }
                        >
                          Copy path
                        </Button>
                        <Button size="icon" variant="ghost" className="text-rose-600" aria-label="Delete image" onClick={() => void remove(m)}>
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="mt-4">
                <Pagination page={page} pageSize={24} total={data.total} onChange={setPage} />
              </div>
            </>
          )
        }
      </QueryState>
      <Modal open={!!inUse} onClose={() => setInUse(null)} title="Image is in use" size="sm" footer={<Button onClick={() => setInUse(null)}>OK</Button>}>
        <p className="text-sm text-slate-600">Remove it from these places first:</p>
        <ul className="mt-2 list-disc pl-5 text-sm text-slate-800">
          {inUse?.map((u) => (
            <li key={u}>{u}</li>
          ))}
        </ul>
      </Modal>
    </Card>
  );
}
