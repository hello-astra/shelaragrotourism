import { useQuery } from '@tanstack/react-query';
import { Star } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ENQUIRY_STATUSES, FEEDBACK_STATUSES, type EnquiryDTO, type EnquiryStatus, type FeedbackDTO, type FeedbackStatus } from '@hms/shared';
import { Modal } from '@/components/overlay';
import { DataTable, Pagination } from '@/components/table';
import { Badge, Button, Card, Field, Input, Select, Textarea } from '@/components/ui';
import { api, type Paged } from '@/lib/api';
import { fmtDateTime, humanize } from '@/lib/format';
import { useAction } from '@/lib/query';

const FEEDBACK_TONE = { NEW: 'sky', REVIEWED: 'gray', PUBLISHED: 'emerald', ARCHIVED: 'gray' } as const;
const ENQUIRY_TONE = { NEW: 'sky', RESPONDED: 'emerald', CLOSED: 'gray' } as const;

function PublishDialog({ item, onClose }: { item: FeedbackDTO | null; onClose: () => void }) {
  const [text, setText] = useState('');
  const [location, setLocation] = useState('');
  useEffect(() => {
    if (item) {
      setText(item.message);
      setLocation('');
    }
  }, [item]);
  const publish = useAction(() => api(`/admin/content/feedback/${item!._id}/publish`, { method: 'POST', body: { text: text.trim(), ...(location.trim() ? { location: location.trim() } : {}) } }), {
    success: 'Published as a testimonial',
    invalidate: [['feedback'], ['testimonials']],
    onSuccess: onClose,
  });
  return (
    <Modal
      open={!!item}
      onClose={onClose}
      title={`Publish ${item?.name ?? ''}'s feedback`}
      description="You can lightly edit the text (e.g. typos) before it appears on the website."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={text.trim().length < 10} loading={publish.isPending} onClick={() => publish.mutate()}>
            Publish
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Text">
          <Textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
        <Field label="Location (optional)">
          <Input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="e.g. Pune" />
        </Field>
      </div>
    </Modal>
  );
}

export function FeedbackInbox() {
  const [status, setStatus] = useState<FeedbackStatus | ''>('NEW');
  const [page, setPage] = useState(1);
  const [publishing, setPublishing] = useState<FeedbackDTO | null>(null);
  const list = useQuery({
    queryKey: ['feedback', status, page],
    queryFn: () => api<Paged<FeedbackDTO>>('/admin/content/feedback', { query: { status: status || undefined, page, pageSize: 20 } }),
    placeholderData: (p) => p,
  });
  const update = useAction((v: { id: string; status: FeedbackStatus }) => api(`/admin/content/feedback/${v.id}`, { method: 'PATCH', body: { status: v.status } }), { invalidate: [['feedback']] });
  return (
    <Card
      title="Guest feedback"
      bodyClassName="p-0"
      actions={
        <Select className="w-40" value={status} onChange={(e) => (setStatus(e.target.value as FeedbackStatus | ''), setPage(1))} aria-label="Status">
          <option value="">All</option>
          {FEEDBACK_STATUSES.map((s) => (
            <option key={s} value={s}>
              {humanize(s)}
            </option>
          ))}
        </Select>
      }
    >
      <DataTable
        rows={list.data?.items}
        loading={list.isFetching}
        error={list.isError ? list.error : undefined}
        rowKey={(f) => f._id}
        empty={{ title: 'No feedback in this view' }}
        columns={[
          {
            key: 'who',
            header: 'Guest',
            cell: (f) => (
              <div>
                <p className="font-medium text-slate-900">{f.name}</p>
                <p className="text-xs text-slate-500">{[f.email, f.bookingRef].filter(Boolean).join(' · ')}</p>
              </div>
            ),
          },
          {
            key: 'rating',
            header: 'Rating',
            cell: (f) => (
              <span className="inline-flex items-center gap-1 tabular">
                {f.rating} <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
              </span>
            ),
          },
          { key: 'msg', header: 'Message', cell: (f) => <p className="max-w-xl whitespace-pre-wrap text-sm text-slate-700">{f.message}</p> },
          { key: 'at', header: 'Received', cell: (f) => <span className="whitespace-nowrap text-xs text-slate-500">{fmtDateTime(f.createdAt)}</span> },
          { key: 'status', header: 'Status', cell: (f) => <Badge tone={FEEDBACK_TONE[f.status]}>{humanize(f.status)}</Badge> },
          {
            key: 'act',
            header: <span className="sr-only">Actions</span>,
            align: 'right',
            cell: (f) => (
              <span className="inline-flex flex-wrap justify-end gap-1">
                {f.status !== 'PUBLISHED' ? (
                  <Button size="sm" variant="subtle" onClick={() => setPublishing(f)}>
                    Publish
                  </Button>
                ) : null}
                {f.status === 'NEW' ? (
                  <Button size="sm" variant="ghost" onClick={() => update.mutate({ id: f._id, status: 'REVIEWED' })}>
                    Mark reviewed
                  </Button>
                ) : null}
                {f.status !== 'ARCHIVED' ? (
                  <Button size="sm" variant="ghost" onClick={() => update.mutate({ id: f._id, status: 'ARCHIVED' })}>
                    Archive
                  </Button>
                ) : null}
              </span>
            ),
          },
        ]}
      />
      {list.data ? <Pagination page={page} pageSize={20} total={list.data.total} onChange={setPage} /> : null}
      <PublishDialog item={publishing} onClose={() => setPublishing(null)} />
    </Card>
  );
}

function EnquiryDialog({ item, onClose }: { item: (EnquiryDTO & { notes?: string }) | null; onClose: () => void }) {
  const [status, setStatus] = useState<EnquiryStatus>('NEW');
  const [notes, setNotes] = useState('');
  useEffect(() => {
    if (item) {
      setStatus(item.status);
      setNotes(item.notes ?? '');
    }
  }, [item]);
  const save = useAction(() => api(`/admin/content/enquiries/${item!._id}`, { method: 'PATCH', body: { status, notes: notes.trim() } }), {
    success: 'Enquiry updated',
    invalidate: [['enquiries']],
    onSuccess: onClose,
  });
  return (
    <Modal
      open={!!item}
      onClose={onClose}
      title={item?.subject || `Enquiry from ${item?.name ?? ''}`}
      size="lg"
      footer={
        <>
          <Button onClick={onClose}>Close</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            Save
          </Button>
        </>
      }
    >
      {item ? (
        <div className="space-y-4">
          <div className="text-sm text-slate-600">
            <p>
              <span className="font-medium text-slate-900">{item.name}</span> ·{' '}
              <a className="text-indigo-600 hover:underline" href={`mailto:${item.email}?subject=${encodeURIComponent(`Re: ${item.subject ?? 'Your enquiry'}`)}`}>
                {item.email}
              </a>
              {item.phone ? (
                <>
                  {' '}
                  ·{' '}
                  <a className="text-indigo-600 hover:underline" href={`tel:${item.phone}`}>
                    {item.phone}
                  </a>
                </>
              ) : null}
            </p>
            <p className="text-xs text-slate-500">{fmtDateTime(item.createdAt)}</p>
          </div>
          <p className="whitespace-pre-wrap rounded-md bg-slate-50 p-3 text-sm text-slate-800">{item.message}</p>
          <div className="grid gap-3 sm:grid-cols-[12rem_1fr]">
            <Field label="Status">
              <Select value={status} onChange={(e) => setStatus(e.target.value as EnquiryStatus)}>
                {ENQUIRY_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {humanize(s)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Internal notes">
              <Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </Field>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}

export function EnquiriesInbox() {
  const [status, setStatus] = useState<EnquiryStatus | ''>('NEW');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<(EnquiryDTO & { notes?: string }) | null>(null);
  const list = useQuery({
    queryKey: ['enquiries', status, page],
    queryFn: () => api<Paged<EnquiryDTO & { notes?: string }>>('/admin/content/enquiries', { query: { status: status || undefined, page, pageSize: 20 } }),
    placeholderData: (p) => p,
  });
  return (
    <Card
      title="Enquiries (contact form)"
      bodyClassName="p-0"
      actions={
        <Select className="w-40" value={status} onChange={(e) => (setStatus(e.target.value as EnquiryStatus | ''), setPage(1))} aria-label="Status">
          <option value="">All</option>
          {ENQUIRY_STATUSES.map((s) => (
            <option key={s} value={s}>
              {humanize(s)}
            </option>
          ))}
        </Select>
      }
    >
      <DataTable
        rows={list.data?.items}
        loading={list.isFetching}
        error={list.isError ? list.error : undefined}
        rowKey={(e) => e._id}
        onRowClick={setOpen}
        empty={{ title: 'No enquiries in this view' }}
        columns={[
          {
            key: 'who',
            header: 'From',
            cell: (e) => (
              <div>
                <p className="font-medium text-slate-900">{e.name}</p>
                <p className="text-xs text-slate-500">{e.email}</p>
              </div>
            ),
          },
          { key: 'subject', header: 'Subject', cell: (e) => e.subject || <span className="text-slate-400">—</span> },
          { key: 'msg', header: 'Message', cell: (e) => <p className="line-clamp-2 max-w-md text-sm text-slate-600">{e.message}</p> },
          { key: 'at', header: 'Received', cell: (e) => <span className="whitespace-nowrap text-xs text-slate-500">{fmtDateTime(e.createdAt)}</span> },
          { key: 'status', header: 'Status', cell: (e) => <Badge tone={ENQUIRY_TONE[e.status]}>{humanize(e.status)}</Badge> },
        ]}
      />
      {list.data ? <Pagination page={page} pageSize={20} total={list.data.total} onChange={setPage} /> : null}
      <EnquiryDialog item={open} onClose={() => setOpen(null)} />
    </Card>
  );
}
