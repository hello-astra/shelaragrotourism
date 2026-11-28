import type { ImageDTO } from '@hms/shared';
import { ChevronLeft, ChevronRight, Maximize2, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { cn, sized } from '@/lib/format';
import { useFocusTrap } from './Dialog';

/** Swipeable, keyboard-operable image carousel used on room cards and room pages. */
export function ImageCarousel({
  images,
  aspect = 'aspect-[3/2]',
  width = 900,
  onOpen,
  className,
  label,
}: {
  images: ImageDTO[];
  aspect?: string;
  width?: number;
  onOpen?: (index: number) => void;
  className?: string;
  label: string;
}) {
  const [index, setIndex] = useState(0);
  const touchX = useRef<number | null>(null);
  const count = images.length;
  const go = useCallback((delta: number) => setIndex((i) => (i + delta + count) % count), [count]);

  if (!count) return <div className={cn('bg-sand', aspect, className)} aria-hidden="true" />;

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      go(1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      go(-1);
    }
  };

  return (
    <div
      className={cn('group relative overflow-hidden bg-sand', aspect, className)}
      role="region"
      aria-roledescription="carousel"
      aria-label={label}
      tabIndex={0}
      onKeyDown={onKey}
      onTouchStart={(e) => (touchX.current = e.touches[0].clientX)}
      onTouchEnd={(e) => {
        if (touchX.current === null) return;
        const dx = e.changedTouches[0].clientX - touchX.current;
        if (Math.abs(dx) > 40) go(dx < 0 ? 1 : -1);
        touchX.current = null;
      }}
    >
      {images.map((img, i) => (
        <img
          key={img.url + i}
          src={sized(img.url, width)}
          alt={img.alt ?? ''}
          loading={i === 0 ? 'eager' : 'lazy'}
          decoding="async"
          className={cn(
            'absolute inset-0 h-full w-full object-cover transition-[opacity,transform] duration-700 ease-[var(--ease-luxe)] group-hover:scale-[1.03]',
            i === index ? 'opacity-100' : 'opacity-0',
          )}
          aria-hidden={i !== index}
        />
      ))}
      {count > 1 && (
        <>
          <button type="button" onClick={() => go(-1)} className="absolute left-3 top-1/2 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-full bg-ivory/85 text-ink opacity-0 shadow transition-opacity group-hover:opacity-100 focus-visible:opacity-100" aria-label="Previous photo">
            <ChevronLeft className="h-5 w-5" />
          </button>
          <button type="button" onClick={() => go(1)} className="absolute right-3 top-1/2 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-full bg-ivory/85 text-ink opacity-0 shadow transition-opacity group-hover:opacity-100 focus-visible:opacity-100" aria-label="Next photo">
            <ChevronRight className="h-5 w-5" />
          </button>
          <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 gap-1.5">
            {images.map((_, i) => (
              <button key={i} type="button" onClick={() => setIndex(i)} className={cn('h-1.5 rounded-full transition-all', i === index ? 'w-5 bg-white' : 'w-1.5 bg-white/60')} aria-label={`Show photo ${i + 1} of ${count}`} aria-current={i === index} />
            ))}
          </div>
        </>
      )}
      {onOpen && (
        <button type="button" onClick={() => onOpen(index)} className="absolute right-3 top-3 grid h-9 w-9 place-items-center rounded-full bg-ink/40 text-white opacity-0 backdrop-blur transition-opacity group-hover:opacity-100 focus-visible:opacity-100" aria-label="View photos full screen">
          <Maximize2 className="h-4 w-4" />
        </button>
      )}
      <p className="sr-only" aria-live="polite">
        Photo {index + 1} of {count}
      </p>
    </div>
  );
}

/** Full-screen gallery: arrow keys to navigate, Escape to close, focus trapped while open. */
export function Lightbox({ images, index, onClose, onIndex }: { images: ImageDTO[]; index: number | null; onClose: () => void; onIndex: (i: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const open = index !== null;
  useFocusTrap(open, ref, onClose);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'ArrowRight') onIndex(((index ?? 0) + 1) % images.length);
      if (e.key === 'ArrowLeft') onIndex(((index ?? 0) - 1 + images.length) % images.length);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, index, images.length, onIndex]);

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div ref={ref} role="dialog" aria-modal="true" aria-label="Photo gallery" tabIndex={-1} className="fixed inset-0 z-[80] flex flex-col bg-forest-dark/95 text-ivory" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <div className="flex items-center justify-between px-5 py-4">
            <p className="eyebrow text-ivory/70">
              {(index ?? 0) + 1} / {images.length}
            </p>
            <button type="button" onClick={onClose} className="p-2 text-ivory/80 hover:text-ivory" aria-label="Close gallery" data-autofocus>
              <X className="h-6 w-6" />
            </button>
          </div>
          <div className="relative flex flex-1 items-center justify-center px-4 pb-6 sm:px-16">
            <AnimatePresence mode="wait">
              <motion.img
                key={index}
                src={sized(images[index ?? 0]?.url, 2000)}
                alt={images[index ?? 0]?.alt ?? ''}
                className="max-h-[78vh] max-w-full object-contain shadow-2xl"
                initial={{ opacity: 0, scale: 0.98 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.35 }}
              />
            </AnimatePresence>
            {images.length > 1 && (
              <>
                <button type="button" onClick={() => onIndex(((index ?? 0) - 1 + images.length) % images.length)} className="absolute left-2 grid h-12 w-12 place-items-center rounded-full border border-ivory/30 hover:bg-ivory/10 sm:left-6" aria-label="Previous photo">
                  <ChevronLeft className="h-6 w-6" />
                </button>
                <button type="button" onClick={() => onIndex(((index ?? 0) + 1) % images.length)} className="absolute right-2 grid h-12 w-12 place-items-center rounded-full border border-ivory/30 hover:bg-ivory/10 sm:right-6" aria-label="Next photo">
                  <ChevronRight className="h-6 w-6" />
                </button>
              </>
            )}
          </div>
          {images[index ?? 0]?.alt && <p className="pb-6 text-center font-display text-lg italic text-ivory/80">{images[index ?? 0]?.alt}</p>}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
