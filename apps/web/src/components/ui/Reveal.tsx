import { motion, useReducedMotion } from 'motion/react';
import type { ReactNode } from 'react';

/** Fades and rises content into view once (disabled for prefers-reduced-motion). */
export function Reveal({ children, delay = 0, className, as = 'div' }: { children: ReactNode; delay?: number; className?: string; as?: 'div' | 'section' | 'li' | 'article' }) {
  const reduce = useReducedMotion();
  const Component = motion[as];
  if (reduce) return <Component className={className}>{children}</Component>;
  return (
    <Component
      className={className}
      initial={{ opacity: 0, y: 28 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '0px 0px -10% 0px' }}
      transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1], delay }}
    >
      {children}
    </Component>
  );
}

export function SectionHeading({ eyebrow, title, intro, align = 'left', light = false }: { eyebrow?: string; title: string; intro?: ReactNode; align?: 'left' | 'center'; light?: boolean }) {
  return (
    <Reveal className={align === 'center' ? 'mx-auto max-w-2xl text-center' : 'max-w-2xl'}>
      {eyebrow && <p className={`eyebrow mb-4 ${light ? 'text-brass-light' : 'text-brass-dark'}`}>{eyebrow}</p>}
      <h2 className={`text-4xl leading-[1.05] md:text-5xl ${light ? 'text-ivory' : ''}`}>{title}</h2>
      {intro && <div className={`mt-5 text-[1.02rem] leading-relaxed ${light ? 'text-ivory/75' : 'text-ink-soft'}`}>{intro}</div>}
    </Reveal>
  );
}
