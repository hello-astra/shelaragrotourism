import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/format';
import { FOCUSABLE, useFocusTrap } from './Dialog';

/** Space between trigger and panel, and the minimum distance the panel keeps from the viewport edges. */
const GAP = 10;
const GUTTER = 12;
const MIN_HEIGHT = 160;

type Placement = { side: 'bottom' | 'top'; left: number; top?: number; bottom?: number; maxHeight: number; maxWidth: number };

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const mql = window.matchMedia(query);
    const onChange = () => setMatches(mql.matches);
    onChange();
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [query]);
  return matches;
}

/** Bottom edge of the fixed site header, so a panel flipped upwards never slides underneath it. */
function topInset(anchor: HTMLElement): number {
  const header = document.querySelector<HTMLElement>('[data-site-header]');
  if (!header || header.contains(anchor)) return 0;
  return Math.max(0, header.getBoundingClientRect().bottom);
}

const samePlacement = (a: Placement | null, b: Placement) =>
  !!a && a.side === b.side && a.left === b.left && a.top === b.top && a.bottom === b.bottom && a.maxHeight === b.maxHeight && a.maxWidth === b.maxWidth;

/**
 * Panel anchored to a trigger. It is portalled to <body> and positioned against the viewport, so
 * `overflow: hidden` / sticky / transformed ancestors can't clip it: it opens below the trigger,
 * flips above when there isn't room, stays inside the viewport horizontally, and scrolls
 * internally only as a last resort. With `sheet`, small screens get a bottom sheet instead.
 * Closes on outside click and Escape (focus returns to the trigger); Tab moves through the panel
 * and continues to the control after the trigger.
 */
export function Popover({
  open,
  onClose,
  trigger,
  children,
  align = 'left',
  className,
  label,
  sheet = false,
}: {
  open: boolean;
  onClose: () => void;
  trigger: ReactNode;
  children: ReactNode;
  align?: 'left' | 'right';
  className?: string;
  label: string;
  /** Render as a bottom sheet below the `sm` breakpoint. */
  sheet?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const small = useMediaQuery('(max-width: 639px)');
  const asSheet = sheet && small;
  const [placement, setPlacement] = useState<Placement | null>(null);
  const side = useRef<Placement['side'] | null>(null);
  const scrollLock = useRef(0);

  const triggerEl = () => root.current?.querySelector<HTMLElement>('[data-popover-trigger]') ?? null;

  const place = useCallback(() => {
    const anchor = root.current;
    const el = panel.current;
    if (!anchor || !el) return;
    const a = anchor.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    // The trigger has scrolled out of view: close rather than leave the panel floating detached.
    if (a.bottom < 0 || a.top > vh) {
      close.current();
      return;
    }
    const maxWidth = vw - GUTTER * 2;
    // Measure at the left edge so the previous position can't squeeze the shrink-to-fit width.
    const prevLeft = el.style.left;
    el.style.left = '0px';
    const width = Math.min(el.offsetWidth, maxWidth);
    // Natural height (scrollHeight ignores any max-height applied last time) plus borders.
    const height = el.scrollHeight + (el.offsetHeight - el.clientHeight);
    el.style.left = prevLeft;
    const inset = Math.max(GUTTER, topInset(anchor));
    const below = vh - a.bottom - GAP - GUTTER;
    const above = a.top - GAP - inset;
    const initial = side.current === null;
    // Keep the current side while the panel still fits there (or while we scroll it into view), so
    // it doesn't jump around as the content changes height (e.g. a month with an extra week row).
    let next = side.current;
    if (!next || (performance.now() > scrollLock.current && height > (next === 'bottom' ? below : above))) {
      next = height <= below ? 'bottom' : height <= above ? 'top' : below >= above ? 'bottom' : 'top';
    }
    // Fits on neither side (short viewport): scroll the page just enough to show it below the trigger,
    // as long as the trigger stays visible under the header.
    if (initial && height > below && height > above) {
      const deficit = Math.ceil(height - below);
      const scrollable = document.documentElement.scrollHeight - vh - window.scrollY;
      if (deficit <= scrollable && a.top - deficit >= inset) {
        next = 'bottom';
        scrollLock.current = performance.now() + 800;
        window.scrollBy({ top: deficit, behavior: 'smooth' });
      }
    }
    side.current = next;
    const preferred = align === 'right' ? a.right - width : a.left;
    const left = Math.round(Math.max(GUTTER, Math.min(preferred, vw - GUTTER - width)));
    const result: Placement =
      next === 'bottom'
        ? { side: next, left, top: Math.round(a.bottom + GAP), maxHeight: Math.round(Math.max(MIN_HEIGHT, below)), maxWidth }
        : { side: next, left, bottom: Math.round(vh - a.top + GAP), maxHeight: Math.round(Math.max(MIN_HEIGHT, above)), maxWidth };
    setPlacement((prev) => (samePlacement(prev, result) ? prev : result));
  }, [align]);

  // Position before the first paint, then follow scrolling (of any ancestor), resizes and content changes.
  // The last placement is kept after closing so the exit animation plays where the panel was.
  useLayoutEffect(() => {
    if (!open || asSheet) return;
    side.current = null;
    place();
    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    };
    window.addEventListener('scroll', schedule, { capture: true, passive: true });
    window.addEventListener('resize', schedule);
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null;
    if (panel.current) observer?.observe(panel.current);
    if (root.current) observer?.observe(root.current);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', schedule, { capture: true });
      window.removeEventListener('resize', schedule);
      observer?.disconnect();
    };
  }, [open, asSheet, place]);

  // Outside click + Escape. The panel lives in a portal, so "inside" means the trigger or the panel.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (root.current?.contains(target) || panel.current?.contains(target)) return;
      close.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close.current();
        triggerEl()?.focus();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // Anchored panel: move focus into it on open, so keyboard users land in the portalled content.
  useEffect(() => {
    if (open && !asSheet) panel.current?.focus({ preventScroll: true });
  }, [open, asSheet]);
  // Sheet: modal on small screens — trap focus, lock page scroll, restore focus on close.
  useFocusTrap(open && asSheet, panel, () => close.current());

  // Tabbing off either end of the anchored panel closes it and continues from the trigger.
  const onPanelKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (asSheet || e.key !== 'Tab' || !panel.current) return;
    const items = Array.from(panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null);
    const atStart = document.activeElement === panel.current || document.activeElement === items[0];
    const atEnd = !items.length || document.activeElement === items[items.length - 1];
    const trig = triggerEl();
    if (e.shiftKey && atStart) {
      e.preventDefault();
      close.current();
      trig?.focus();
    } else if (!e.shiftKey && atEnd) {
      e.preventDefault();
      close.current();
      const all = Array.from(document.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null && !panel.current?.contains(el));
      const next = trig ? all[all.indexOf(trig) + 1] : undefined;
      (next ?? trig)?.focus();
    }
  };

  const content = asSheet ? (
    <motion.div key="sheet" className="fixed inset-0 z-[70] flex items-end bg-ink/40 backdrop-blur-[2px]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <motion.div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        className="max-h-[88svh] w-full overflow-y-auto border-t border-sand bg-ivory px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-3 text-ink shadow-[var(--shadow-lift)] outline-none"
        initial={{ y: '100%' }}
        animate={{ y: 0 }}
        exit={{ y: '100%' }}
        transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-sand" aria-hidden="true" />
        <p className="eyebrow mb-3 text-ink-muted">{label}</p>
        {children}
      </motion.div>
    </motion.div>
  ) : (
    <motion.div
      key="panel"
      ref={panel}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      onKeyDown={onPanelKeyDown}
      initial={{ opacity: 0, y: placement?.side === 'top' ? -8 : 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: placement?.side === 'top' ? -6 : 6 }}
      transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
      style={{
        top: placement ? placement.top : 0,
        bottom: placement?.bottom,
        left: placement ? placement.left : 0,
        maxHeight: placement?.maxHeight,
        maxWidth: placement?.maxWidth ?? `calc(100vw - ${GUTTER * 2}px)`,
        // Measured but not yet positioned: keep it invisible for that first layout pass.
        visibility: placement ? 'visible' : 'hidden',
      }}
      className={cn('fixed z-[60] overflow-y-auto overscroll-contain border border-sand bg-ivory p-5 text-ink shadow-[var(--shadow-lift)] outline-none', className)}
    >
      {children}
    </motion.div>
  );

  return (
    <div ref={root} className="relative">
      {trigger}
      {typeof document !== 'undefined' && createPortal(<AnimatePresence>{open && content}</AnimatePresence>, document.body)}
    </div>
  );
}
