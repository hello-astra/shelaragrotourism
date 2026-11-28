import { MoreHorizontal, X, type LucideIcon } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import { Button, cn, Textarea, Field } from './ui';

/*
 * Open modals/drawers, innermost last. A dialog can open another one on top (e.g. a
 * confirm from inside a modal): Escape must close only the top layer, and the page
 * must stay scroll-locked until the last layer closes.
 */
const layers: { close: () => void }[] = [];

function onLayerKeyDown(e: KeyboardEvent) {
  if (e.key === 'Escape' && layers.length) layers[layers.length - 1].close();
}

function useLayer(open: boolean, onClose: () => void) {
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });
  useEffect(() => {
    if (!open) return;
    const layer = { close: () => onCloseRef.current() };
    if (!layers.length) {
      window.addEventListener('keydown', onLayerKeyDown);
      document.body.style.overflow = 'hidden';
    }
    layers.push(layer);
    return () => {
      layers.splice(layers.indexOf(layer), 1);
      if (!layers.length) {
        window.removeEventListener('keydown', onLayerKeyDown);
        document.body.style.overflow = '';
      }
    };
  }, [open]);
}

function useFocusFirst(open: boolean, ref: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const t = setTimeout(() => {
      // In priority order: querySelector with a selector list returns the first match in
      // document order, which is always the header's close button.
      const root = ref.current;
      const el =
        root?.querySelector<HTMLElement>('[data-autofocus]:not([disabled])') ??
        root?.querySelector<HTMLElement>('input:not([type=hidden]):not([disabled]), select:not([disabled]), textarea:not([disabled])') ??
        root?.querySelector<HTMLElement>('button:not([disabled])');
      el?.focus();
    }, 20);
    return () => {
      clearTimeout(t);
      previous?.focus?.();
    };
  }, [open, ref]);
}

/**
 * Dropdown panel anchored to its trigger (menus, notification lists). It stays next to
 * the trigger in the DOM so Tab moves into it, closes on outside click and on Escape
 * (focus returns to the trigger), and is shifted / height-limited to stay inside the
 * viewport, so a panel anchored near an edge on a phone is never cut off.
 */
export function Popover({
  open,
  onClose,
  trigger,
  children,
  align = 'end',
  className,
  role,
}: {
  open: boolean;
  onClose: () => void;
  trigger: ReactNode;
  children: ReactNode;
  align?: 'start' | 'end';
  className?: string;
  role?: string;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) onCloseRef.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation(); // a popover inside a modal closes alone
      onCloseRef.current();
      rootRef.current?.querySelector<HTMLElement>('button, [href]')?.focus();
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!open || !panel) return;
    const place = () => {
      const margin = 8;
      Object.assign(panel.style, { transform: '', maxHeight: '', overflowY: '' });
      const r = panel.getBoundingClientRect();
      const vw = document.documentElement.clientWidth;
      const dx = r.left < margin ? margin - r.left : r.right > vw - margin ? Math.max(margin - r.left, vw - margin - r.right) : 0;
      if (dx) panel.style.transform = `translateX(${dx}px)`;
      const room = Math.max(160, window.innerHeight - r.top - margin);
      if (r.height > room) Object.assign(panel.style, { maxHeight: `${room}px`, overflowY: 'auto' });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open]);
  return (
    <div className="relative" ref={rootRef}>
      {trigger}
      {open ? (
        <div
          ref={panelRef}
          role={role}
          className={cn('animate-in absolute z-40 mt-2 max-w-[calc(100vw-1rem)] rounded-xl border border-slate-200/80 bg-white shadow-pop', align === 'end' ? 'right-0' : 'left-0', className)}
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
}

const SIZES = { sm: 'max-w-md', md: 'max-w-lg', lg: 'max-w-2xl', xl: 'max-w-4xl' };

export function Modal({ open, onClose, title, description, children, footer, size = 'md' }: ModalProps) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  useLayer(open, onClose);
  useFocusFirst(open, ref);
  if (!open) return null;
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
    >
      <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-[2px]" onClick={onClose} />
      <div ref={ref} className={cn('animate-in relative flex max-h-[92dvh] w-full flex-col rounded-t-2xl bg-white shadow-pop sm:rounded-2xl', SIZES[size])}>
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 px-6 py-4">
          <div>
            <h2 id={titleId} className="text-base font-semibold text-slate-900">
              {title}
            </h2>
            {description ? (
              <p id={descriptionId} className="mt-0.5 text-sm text-slate-500">
                {description}
              </p>
            ) : null}
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close">
            <X className="h-4 w-4" />
          </Button>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer ? <div className="flex flex-wrap justify-end gap-2 rounded-b-2xl border-t border-slate-100 bg-slate-50/70 px-6 py-3.5">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}

export function Drawer({ open, onClose, title, children, footer, width = 'max-w-xl' }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; width?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useLayer(open, onClose);
  useFocusFirst(open, ref);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <div className="absolute inset-0 bg-slate-900/40" onClick={onClose} />
      <div ref={ref} className={cn('absolute inset-y-0 right-0 flex w-full flex-col bg-white shadow-xl', width)}>
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <h2 id={titleId} className="text-base font-semibold text-slate-900">
            {title}
          </h2>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close">
            <X className="h-4 w-4" />
          </Button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer ? <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}

/* ───────── Imperative confirm / prompt ───────── */

interface ConfirmRequest {
  title: string;
  message?: ReactNode;
  confirmLabel?: string;
  tone?: 'danger' | 'primary';
  /** When set, asks for a reason (required if `reasonRequired`). */
  reasonLabel?: string;
  reasonRequired?: boolean;
  resolve: (value: { ok: boolean; reason: string }) => void;
}

const useConfirmStore = create<{ request: ConfirmRequest | null; set: (r: ConfirmRequest | null) => void }>((set) => ({
  request: null,
  set: (request) => set({ request }),
}));

export function confirmDialog(opts: Omit<ConfirmRequest, 'resolve'>): Promise<{ ok: boolean; reason: string }> {
  return new Promise((resolve) => useConfirmStore.getState().set({ ...opts, resolve }));
}

export async function confirmAction(opts: Omit<ConfirmRequest, 'resolve' | 'reasonLabel' | 'reasonRequired'>): Promise<boolean> {
  return (await confirmDialog(opts)).ok;
}

export function ConfirmHost() {
  const { request, set } = useConfirmStore();
  const [reason, setReason] = useState('');
  useEffect(() => setReason(''), [request]);
  if (!request) return null;
  const close = (ok: boolean) => {
    request.resolve({ ok, reason: reason.trim() });
    set(null);
  };
  const blocked = request.reasonRequired && reason.trim().length < 3;
  return (
    <Modal
      open
      onClose={() => close(false)}
      title={request.title}
      size="sm"
      footer={
        <>
          <Button onClick={() => close(false)}>Cancel</Button>
          <Button variant={request.tone === 'danger' ? 'danger' : 'primary'} disabled={blocked} onClick={() => close(true)} data-autofocus>
            {request.confirmLabel ?? 'Confirm'}
          </Button>
        </>
      }
    >
      {request.message ? <div className="text-sm text-slate-600">{request.message}</div> : null}
      {request.reasonLabel ? (
        <Field label={request.reasonLabel} required={request.reasonRequired} className="mt-3">
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} />
        </Field>
      ) : null}
    </Modal>
  );
}

export interface MenuAction {
  label: ReactNode;
  icon?: LucideIcon;
  onSelect: () => void;
  tone?: 'default' | 'danger';
  disabled?: boolean;
  hidden?: boolean;
}

/** "More" button that tucks secondary actions into a menu, keeping page headers uncluttered. */
export function MoreMenu({ actions, label = 'More actions', className }: { actions: MenuAction[]; label?: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const visible = actions.filter((a) => !a.hidden);
  if (!visible.length) return null;
  return (
    <Popover
      open={open}
      onClose={() => setOpen(false)}
      role="menu"
      className={cn('w-56 py-1.5', className)}
      trigger={
        <Button size="icon" variant="secondary" className="h-9 w-9" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      }
    >
      {visible.map((a, i) => (
        <button
          key={i}
          type="button"
          role="menuitem"
          disabled={a.disabled}
          onClick={() => {
            setOpen(false);
            a.onSelect();
          }}
          className={cn(
            'flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50',
            a.tone === 'danger' ? 'text-rose-600 hover:bg-rose-50' : 'text-slate-700 hover:bg-slate-50',
          )}
        >
          {a.icon ? <a.icon className="h-4 w-4 shrink-0 opacity-80" aria-hidden /> : null}
          {a.label}
        </button>
      ))}
    </Popover>
  );
}
