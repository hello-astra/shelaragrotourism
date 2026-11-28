import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Plus, Star } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import type { FaqDTO, TestimonialDTO } from '@hms/shared';
import { confirmAction, Modal } from '@/components/overlay';
import { Badge, Button, Card, Checkbox, EmptyState, Field, Input, QueryState, Select, Textarea } from '@/components/ui';
import { api } from '@/lib/api';
import { errorMessage, useAction } from '@/lib/query';

async function reorder(collection: 'testimonials' | 'faqs', ids: string[]) {
  await api('/admin/content/reorder', { method: 'POST', body: { collection, ids } });
}

function useReorder(collection: 'testimonials' | 'faqs', key: string) {
  const qc = useQueryClient();
  return async (ids: string[]) => {
    try {
      await reorder(collection, ids);
      void qc.invalidateQueries({ queryKey: [key] });
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };
}

function Stars({ value }: { value: number }) {
  return (
    <span className="inline-flex" aria-label={`${value} of 5`}>
      {Array.from({ length: 5 }, (_, i) => (
        <Star key={i} className={i < value ? 'h-3.5 w-3.5 fill-amber-400 text-amber-400' : 'h-3.5 w-3.5 text-slate-300'} />
      ))}
    </span>
  );
}

function TestimonialDialog({ item, open, onClose }: { item: TestimonialDTO | null; open: boolean; onClose: () => void }) {
  const [f, setF] = useState({ name: '', location: '', rating: 5, text: '', isPublished: true });
  useEffect(() => {
    if (open) setF({ name: item?.name ?? '', location: item?.location ?? '', rating: item?.rating ?? 5, text: item?.text ?? '', isPublished: item?.isPublished ?? true });
  }, [open, item]);
  const body = { name: f.name.trim(), ...(f.location.trim() ? { location: f.location.trim() } : {}), rating: f.rating, text: f.text.trim(), isPublished: f.isPublished };
  const save = useAction(() => (item ? api(`/admin/content/testimonials/${item._id}`, { method: 'PATCH', body }) : api('/admin/content/testimonials', { method: 'POST', body })), {
    success: 'Testimonial saved',
    invalidate: [['testimonials']],
    onSuccess: onClose,
  });
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={item ? 'Edit testimonial' : 'New testimonial'}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={f.name.trim().length < 2 || f.text.trim().length < 10} loading={save.isPending} onClick={() => save.mutate()}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Guest name" required className="sm:col-span-2">
            <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          </Field>
          <Field label="Rating">
            <Select value={f.rating} onChange={(e) => setF({ ...f, rating: Number(e.target.value) })}>
              {[5, 4, 3, 2, 1].map((r) => (
                <option key={r} value={r}>
                  {r} ★
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="Location">
          <Input value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} />
        </Field>
        <Field label="Text" required hint="At least 10 characters">
          <Textarea rows={4} value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} />
        </Field>
        <Checkbox label="Show on the website" checked={f.isPublished} onChange={(e) => setF({ ...f, isPublished: e.target.checked })} />
      </div>
    </Modal>
  );
}

export function Testimonials() {
  const list = useQuery({ queryKey: ['testimonials'], queryFn: () => api<TestimonialDTO[]>('/admin/content/testimonials') });
  const [editing, setEditing] = useState<{ item: TestimonialDTO | null } | null>(null);
  const saveOrder = useReorder('testimonials', 'testimonials');
  const remove = useAction((id: string) => api(`/admin/content/testimonials/${id}`, { method: 'DELETE' }), { success: 'Testimonial deleted', invalidate: [['testimonials']] });
  const toggle = useAction((t: TestimonialDTO) => api(`/admin/content/testimonials/${t._id}`, { method: 'PATCH', body: { isPublished: !t.isPublished } }), { invalidate: [['testimonials']] });
  return (
    <Card
      title="Testimonials"
      actions={
        <Button variant="primary" icon={Plus} onClick={() => setEditing({ item: null })}>
          Add testimonial
        </Button>
      }
    >
      <QueryState query={list}>
        {(items) =>
          !items.length ? (
            <EmptyState title="No testimonials yet" description="Add your own or publish guest feedback from the Feedback tab." />
          ) : (
            <ul className="divide-y divide-slate-100">
              {items.map((t, i) => (
                <li key={t._id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-medium text-slate-900">{t.name}</p>
                      {t.location ? <span className="text-xs text-slate-500">{t.location}</span> : null}
                      <Stars value={t.rating} />
                      {t.isPublished ? <Badge tone="emerald">Shown</Badge> : <Badge>Hidden</Badge>}
                    </div>
                    <p className="mt-1 text-sm text-slate-600">“{t.text}”</p>
                  </div>
                  <span className="flex gap-1">
                    <Button size="icon" variant="ghost" disabled={i === 0} aria-label="Move up" onClick={() => void saveOrder(swapIds(items, i, i - 1))}>
                      <ArrowUp className="h-4 w-4" />
                    </Button>
                    <Button size="icon" variant="ghost" disabled={i === items.length - 1} aria-label="Move down" onClick={() => void saveOrder(swapIds(items, i, i + 1))}>
                      <ArrowDown className="h-4 w-4" />
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => toggle.mutate(t)}>
                      {t.isPublished ? 'Hide' : 'Show'}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setEditing({ item: t })}>
                      Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-rose-600"
                      onClick={async () => {
                        if (await confirmAction({ title: `Delete ${t.name}'s testimonial?`, tone: 'danger', confirmLabel: 'Delete' })) remove.mutate(t._id);
                      }}
                    >
                      Delete
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
          )
        }
      </QueryState>
      <TestimonialDialog item={editing?.item ?? null} open={!!editing} onClose={() => setEditing(null)} />
    </Card>
  );
}

function FaqDialog({ item, open, onClose }: { item: FaqDTO | null; open: boolean; onClose: () => void }) {
  const [f, setF] = useState({ question: '', answer: '', category: '', isPublished: true });
  useEffect(() => {
    if (open) setF({ question: item?.question ?? '', answer: item?.answer ?? '', category: item?.category ?? '', isPublished: item?.isPublished ?? true });
  }, [open, item]);
  const body = { question: f.question.trim(), answer: f.answer.trim(), ...(f.category.trim() ? { category: f.category.trim() } : {}), isPublished: f.isPublished };
  const save = useAction(() => (item ? api(`/admin/content/faqs/${item._id}`, { method: 'PATCH', body }) : api('/admin/content/faqs', { method: 'POST', body })), {
    success: 'FAQ saved',
    invalidate: [['faqs']],
    onSuccess: onClose,
  });
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={item ? 'Edit FAQ' : 'New FAQ'}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={f.question.trim().length < 5 || f.answer.trim().length < 2} loading={save.isPending} onClick={() => save.mutate()}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Question" required>
          <Input value={f.question} onChange={(e) => setF({ ...f, question: e.target.value })} />
        </Field>
        <Field label="Answer" required>
          <Textarea rows={5} value={f.answer} onChange={(e) => setF({ ...f, answer: e.target.value })} />
        </Field>
        <Field label="Group" hint="e.g. Booking, Stay, Getting here">
          <Input value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} />
        </Field>
        <Checkbox label="Show on the website" checked={f.isPublished} onChange={(e) => setF({ ...f, isPublished: e.target.checked })} />
      </div>
    </Modal>
  );
}

export function Faqs() {
  const list = useQuery({ queryKey: ['faqs'], queryFn: () => api<FaqDTO[]>('/admin/content/faqs') });
  const [editing, setEditing] = useState<{ item: FaqDTO | null } | null>(null);
  const saveOrder = useReorder('faqs', 'faqs');
  const remove = useAction((id: string) => api(`/admin/content/faqs/${id}`, { method: 'DELETE' }), { success: 'FAQ deleted', invalidate: [['faqs']] });
  return (
    <Card
      title="Frequently asked questions"
      actions={
        <Button variant="primary" icon={Plus} onClick={() => setEditing({ item: null })}>
          Add FAQ
        </Button>
      }
    >
      <QueryState query={list}>
        {(items) =>
          !items.length ? (
            <EmptyState title="No FAQs yet" />
          ) : (
            <ul className="divide-y divide-slate-100">
              {items.map((f, i) => (
                <li key={f._id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-medium text-slate-900">{f.question}</p>
                      {f.category ? <Badge>{f.category}</Badge> : null}
                      {!f.isPublished ? <Badge tone="amber">Hidden</Badge> : null}
                    </div>
                    <p className="mt-1 line-clamp-2 text-sm text-slate-600">{f.answer}</p>
                  </div>
                  <span className="flex gap-1">
                    <Button size="icon" variant="ghost" disabled={i === 0} aria-label="Move up" onClick={() => void saveOrder(swapIds(items, i, i - 1))}>
                      <ArrowUp className="h-4 w-4" />
                    </Button>
                    <Button size="icon" variant="ghost" disabled={i === items.length - 1} aria-label="Move down" onClick={() => void saveOrder(swapIds(items, i, i + 1))}>
                      <ArrowDown className="h-4 w-4" />
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setEditing({ item: f })}>
                      Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-rose-600"
                      onClick={async () => {
                        if (await confirmAction({ title: 'Delete this FAQ?', tone: 'danger', confirmLabel: 'Delete' })) remove.mutate(f._id);
                      }}
                    >
                      Delete
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
          )
        }
      </QueryState>
      <FaqDialog item={editing?.item ?? null} open={!!editing} onClose={() => setEditing(null)} />
    </Card>
  );
}

function swapIds(items: { _id: string }[], a: number, b: number): string[] {
  const ids = items.map((x) => x._id);
  [ids[a], ids[b]] = [ids[b], ids[a]];
  return ids;
}
