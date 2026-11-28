import { ArrowDown, ArrowUp, ImageOff, Trash2, X } from 'lucide-react';
import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { toast } from 'sonner';
import { ImageUploadButton } from '@/components/ImageUpload';
import { Button, Input } from '@/components/ui';
import { api } from '@/lib/api';
import { errorMessage } from '@/lib/query';

/** Opens a website path with a short-lived preview token (drafts become visible). */
export async function openOnWebsite(path: string): Promise<void> {
  const win = window.open('about:blank', '_blank');
  try {
    const { token, webUrl } = await api<{ token: string; webUrl: string }>('/admin/content/preview-token', { method: 'POST' });
    const url = `${webUrl.replace(/\/$/, '')}${path}${path.includes('?') ? '&' : '?'}previewToken=${encodeURIComponent(token)}`;
    if (win) win.location.href = url;
    else window.location.assign(url);
  } catch (err) {
    win?.close();
    toast.error(errorMessage(err));
  }
}

export function ImageField({ value, onChange, label = 'Image' }: { value: string | undefined; onChange: (url: string) => void; label?: string }) {
  return (
    <div className="flex items-start gap-3">
      <div className="flex h-20 w-28 shrink-0 items-center justify-center overflow-hidden rounded-md bg-slate-100 ring-1 ring-inset ring-slate-200">
        {value ? <img src={value} alt="" className="h-full w-full object-cover" /> : <ImageOff className="h-5 w-5 text-slate-400" aria-hidden />}
      </div>
      <div className="min-w-0 flex-1 space-y-2">
        <Input value={value ?? ''} onChange={(e) => onChange(e.target.value)} placeholder="/uploads/… or https://…" aria-label={label} />
        <div className="flex gap-2">
          <ImageUploadButton size="sm" multiple={false} label="Upload" onUploaded={(m) => onChange(m[0].url)} />
          {value ? (
            <Button size="sm" variant="ghost" onClick={() => onChange('')}>
              Remove
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function TagInput({ value, onChange, placeholder = 'Type and press Enter' }: { value: string[]; onChange: (v: string[]) => void; placeholder?: string }) {
  const [text, setText] = useState('');
  const add = (e?: KeyboardEvent) => {
    if (e && e.key !== 'Enter' && e.key !== ',') return;
    e?.preventDefault();
    const t = text.trim();
    if (t && !value.includes(t)) onChange([...value, t]);
    setText('');
  };
  return (
    <div>
      <div className="flex flex-wrap gap-1.5">
        {value.map((v) => (
          <span key={v} className="inline-flex items-center gap-1 rounded-full bg-slate-100 py-1 pl-2.5 pr-1 text-xs text-slate-700">
            {v}
            <button type="button" className="rounded-full p-0.5 hover:bg-slate-200" onClick={() => onChange(value.filter((x) => x !== v))} aria-label={`Remove ${v}`}>
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
      </div>
      <div className="mt-2 flex gap-2">
        <Input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={add} placeholder={placeholder} />
        <Button onClick={() => add()} disabled={!text.trim()}>
          Add
        </Button>
      </div>
    </div>
  );
}

/** Generic list editor with reorder / remove controls around each item. */
export function ListEditor<T>({ items, onChange, render, empty, max, addLabel, onAdd }: { items: T[]; onChange: (items: T[]) => void; render: (item: T, update: (patch: Partial<T>) => void, index: number) => ReactNode; empty: string; max?: number; addLabel?: string; onAdd?: () => T }) {
  const move = (i: number, d: number) => {
    const next = [...items];
    const [x] = next.splice(i, 1);
    next.splice(i + d, 0, x);
    onChange(next);
  };
  return (
    <div className="space-y-3">
      {!items.length ? <p className="text-sm text-slate-500">{empty}</p> : null}
      {items.map((item, i) => (
        <div key={i} className="rounded-md border border-slate-200 p-3">
          <div className="mb-2 flex justify-end gap-1">
            <Button size="icon" variant="ghost" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up">
              <ArrowUp className="h-4 w-4" />
            </Button>
            <Button size="icon" variant="ghost" disabled={i === items.length - 1} onClick={() => move(i, 1)} aria-label="Move down">
              <ArrowDown className="h-4 w-4" />
            </Button>
            <Button size="icon" variant="ghost" className="text-rose-600" onClick={() => onChange(items.filter((_, n) => n !== i))} aria-label="Remove">
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
          {render(item, (patch) => onChange(items.map((x, n) => (n === i ? { ...x, ...patch } : x))), i)}
        </div>
      ))}
      {onAdd && (!max || items.length < max) ? (
        <Button size="sm" onClick={() => onChange([...items, onAdd()])}>
          {addLabel ?? 'Add'}
        </Button>
      ) : null}
    </div>
  );
}
