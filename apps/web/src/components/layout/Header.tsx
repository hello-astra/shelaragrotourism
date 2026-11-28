import { CalendarCheck, LogOut, Menu, User, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, NavLink, useLocation, useNavigate } from 'react-router';
import { toast } from 'sonner';
import { logout } from '@/lib/auth';
import { useAuth } from '@/lib/auth-store';
import { cn } from '@/lib/format';
import { useSite } from '@/lib/queries';
import { useFocusTrap } from '../ui/Dialog';
import { Popover } from '../ui/Popover';
import { BookNowLink } from '@/components/booking/StayflexiEngine';

const NAV = [
  { to: '/rooms', label: 'Rooms' },
  { to: '/offers', label: 'Offers' },
  { to: '/#gallery', label: 'Gallery' },
  { to: '/blog', label: 'Journal' },
  { to: '/contact', label: 'Contact' },
];

export function Brand({ light, className }: { light?: boolean; className?: string }) {
  const { data } = useSite();
  const brand = data?.content.brand;
  return (
    <Link to="/" className={cn('flex items-center gap-3', className)} aria-label={`${brand?.hotelName ?? 'Home'} — home`}>
      {brand?.logoUrl ? (
        <img src={brand.logoUrl} alt="" className="h-10 w-auto" />
      ) : (
        <span className={cn('grid h-10 w-10 place-items-center border font-display text-xl', light ? 'border-white/60 text-white' : 'border-forest text-forest')} aria-hidden="true">
          {brand?.hotelName?.charAt(0) ?? 'H'}
        </span>
      )}
      <span className="leading-tight">
        <span className={cn('block font-display text-2xl tracking-wide', light ? 'text-white' : 'text-ink')}>{brand?.hotelName}</span>
        {brand?.tagline && <span className={cn('eyebrow hidden text-[0.6rem] sm:block', light ? 'text-white/75' : 'text-ink-muted')}>{brand.tagline}</span>}
      </span>
    </Link>
  );
}

function AccountMenu({ light }: { light: boolean }) {
  const user = useAuth((s) => s.user);
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  if (!user) {
    return (
      <Link to="/login" className={cn('eyebrow hidden items-center gap-2 hover:underline lg:inline-flex', light ? 'text-white' : 'text-ink')}>
        <User className="h-4 w-4" aria-hidden="true" /> Sign in
      </Link>
    );
  }
  return (
    <div className="hidden lg:block">
      <Popover
        open={open}
        onClose={() => setOpen(false)}
        align="right"
        label="Account"
        className="w-60 p-2"
        trigger={
          <button type="button" data-popover-trigger onClick={() => setOpen((o) => !o)} aria-expanded={open} className={cn('eyebrow inline-flex items-center gap-2', light ? 'text-white' : 'text-ink')}>
            <User className="h-4 w-4" aria-hidden="true" /> {user.name.split(' ')[0]}
          </button>
        }
      >
        <p className="px-3 pb-2 pt-1 text-xs text-ink-muted">{user.email}</p>
        <Link to="/account/bookings" onClick={() => setOpen(false)} className="flex items-center gap-2 px-3 py-2 text-sm hover:bg-ivory-deep">
          <CalendarCheck className="h-4 w-4" aria-hidden="true" /> My bookings
        </Link>
        <button
          type="button"
          className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-ivory-deep"
          onClick={async () => {
            setOpen(false);
            await logout();
            toast.success('You are signed out.');
            navigate('/');
          }}
        >
          <LogOut className="h-4 w-4" aria-hidden="true" /> Sign out
        </button>
      </Popover>
    </div>
  );
}

export function Header() {
  const location = useLocation();
  const user = useAuth((s) => s.user);
  const [scrolled, setScrolled] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const overHero = location.pathname === '/';
  useFocusTrap(menuOpen, panel, () => setMenuOpen(false));

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 40);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  useEffect(() => setMenuOpen(false), [location.pathname, location.hash]);

  const light = overHero && !scrolled && !menuOpen;
  return (
    <header data-site-header className={cn('fixed inset-x-0 top-[var(--preview-offset,0px)] z-50 transition-[background-color,box-shadow,color] duration-500 no-print', light ? 'bg-transparent' : 'bg-ivory/95 shadow-[0_1px_0_rgb(28_26_23/0.08)] backdrop-blur-md')}>
      <div className="container-page flex h-20 items-center justify-between gap-6">
        <Brand light={light} />
        <nav aria-label="Main" className="hidden items-center gap-8 lg:flex">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                cn('eyebrow relative py-2 transition-colors after:absolute after:inset-x-0 after:-bottom-0.5 after:h-px after:origin-left after:scale-x-0 after:bg-current after:transition-transform after:duration-300 hover:after:scale-x-100', light ? 'text-white' : 'text-ink', isActive && !item.to.includes('#') && 'after:scale-x-100')
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="flex items-center gap-5">
          <Link to="/find-booking" className={cn('eyebrow hidden hover:underline xl:inline', light ? 'text-white' : 'text-ink')}>
            Find booking
          </Link>
          <AccountMenu light={light} />
          {/* Wrapper carries the responsive display rule (the button's own display class would win). */}
          <div className="hidden sm:block">
            <BookNowLink variant={light ? 'light' : 'primary'} size="sm">
              Book now
            </BookNowLink>
          </div>
          <button type="button" onClick={() => setMenuOpen(true)} className={cn('p-2 lg:hidden', light ? 'text-white' : 'text-ink')} aria-label="Open menu" aria-expanded={menuOpen}>
            <Menu className="h-6 w-6" />
          </button>
        </div>
      </div>

      {/* Portalled: the header's backdrop-filter would otherwise become the containing block of this
          `fixed` drawer and squeeze it into the 80px header bar. */}
      {createPortal(
        <AnimatePresence>
          {menuOpen && (
            <motion.div className="fixed inset-0 z-[60] bg-ink/40 lg:hidden no-print" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setMenuOpen(false)}>
              <motion.div
                ref={panel}
                role="dialog"
                aria-modal="true"
                aria-label="Menu"
                className="ml-auto flex h-full w-[min(88vw,380px)] flex-col overflow-y-auto overscroll-contain bg-ivory px-6 py-5"
                initial={{ x: '100%' }}
                animate={{ x: 0 }}
                exit={{ x: '100%' }}
                transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between">
                  <span className="eyebrow text-ink-muted">Menu</span>
                  <button type="button" onClick={() => setMenuOpen(false)} className="p-2" aria-label="Close menu">
                    <X className="h-6 w-6" />
                  </button>
                </div>
                <nav aria-label="Mobile" className="mt-8 flex flex-col">
                  {[...NAV, { to: '/faq', label: 'FAQ' }, { to: '/find-booking', label: 'Find my booking' }].map((item) => (
                    <Link key={item.to} to={item.to} className="border-b border-sand py-4 font-display text-3xl">
                      {item.label}
                    </Link>
                  ))}
                  {user ? (
                    <>
                      <Link to="/account/bookings" className="border-b border-sand py-4 font-display text-3xl">
                        My bookings
                      </Link>
                      <button type="button" className="py-4 text-left font-display text-3xl text-ink-muted" onClick={() => void logout()}>
                        Sign out
                      </button>
                    </>
                  ) : (
                    <Link to="/login" className="border-b border-sand py-4 font-display text-3xl">
                      Sign in
                    </Link>
                  )}
                </nav>
                <BookNowLink className="mt-auto w-full" size="lg" onClick={() => setMenuOpen(false)}>
                  Book your stay
                </BookNowLink>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </header>
  );
}
