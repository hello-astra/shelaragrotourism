import { Loader2 } from 'lucide-react';
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Link, type LinkProps } from 'react-router';
import { cn } from '@/lib/format';

type Variant = 'primary' | 'brass' | 'outline' | 'ghost' | 'light' | 'link';
type Size = 'sm' | 'md' | 'lg';

const base =
  'inline-flex items-center justify-center gap-2 whitespace-nowrap font-sans font-semibold tracking-[0.08em] uppercase transition-all duration-300 ease-[var(--ease-luxe)] disabled:pointer-events-none disabled:opacity-50 focus-visible:outline-offset-4';

const variants: Record<Variant, string> = {
  primary: 'bg-forest text-ivory hover:bg-forest-light shadow-[var(--shadow-soft)] hover:shadow-[var(--shadow-lift)]',
  brass: 'bg-brass text-white hover:bg-brass-dark shadow-[var(--shadow-soft)]',
  outline: 'border border-ink/80 text-ink hover:bg-ink hover:text-ivory',
  ghost: 'text-ink hover:bg-ink/5',
  light: 'border border-white/70 text-white hover:bg-white hover:text-ink backdrop-blur-[2px]',
  link: 'text-brass-dark underline-offset-[6px] hover:underline tracking-[0.12em] px-0',
};

const sizes: Record<Size, string> = {
  sm: 'h-9 px-4 text-[0.68rem]',
  md: 'h-11 px-6 text-[0.72rem]',
  lg: 'h-14 px-8 text-[0.76rem]',
};

export function buttonClasses(variant: Variant = 'primary', size: Size = 'md', className?: string) {
  return cn(base, variants[variant], variant === 'link' ? 'h-auto text-[0.72rem]' : sizes[size], className);
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  icon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', loading, icon, className, children, disabled, type = 'button', ...rest },
  ref,
) {
  return (
    <button ref={ref} type={type} className={buttonClasses(variant, size, className)} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : icon}
      {children}
    </button>
  );
});

interface ButtonLinkProps extends LinkProps {
  variant?: Variant;
  size?: Size;
  icon?: ReactNode;
}

export function ButtonLink({ variant = 'primary', size = 'md', icon, className, children, ...rest }: ButtonLinkProps) {
  return (
    <Link className={buttonClasses(variant, size, className)} {...rest}>
      {icon}
      {children}
    </Link>
  );
}
