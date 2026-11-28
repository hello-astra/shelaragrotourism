import { useQuery } from '@tanstack/react-query';
import { ArrowLeftRight, Bell, ChevronDown, Hotel, KeyRound, LogOut, Menu, Search, X } from 'lucide-react';
import { Suspense, useEffect, useState, type FormEvent } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { toast } from 'sonner';
import type { AuthResponse, ChannelConnectionDTO, NotificationDTO, SettingsDTO } from '@hms/shared';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { Modal, Popover } from '@/components/overlay';
import { Button, cn, Field, Input, Loading, Spinner, StatusDot } from '@/components/ui';
import { api } from '@/lib/api';
import { logout, useCanAny } from '@/lib/auth';
import { fmtRelative } from '@/lib/format';
import { toastError, useAction } from '@/lib/query';
import { useRealtime } from '@/lib/realtime';
import { useAuth, useUi } from '@/lib/store';
import { NAV } from './nav';

/** Channel-manager health at a glance, in the sidebar footer. Shares its cache with the Channel manager page. */
function ChannelManagerStatus({ onNavigate }: { onNavigate?: () => void }) {
  const connections = useQuery({ queryKey: ['channels', 'connections'], queryFn: () => api<ChannelConnectionDTO[]>('/admin/channels'), refetchInterval: 60_000, staleTime: 30_000 });
  const list = (connections.data ?? []).filter((c) => c.supported);
  const conn = list.find((c) => c.status === 'ACTIVE') ?? list[0];
  let tone: 'emerald' | 'amber' | 'rose' | 'gray' = 'gray';
  let title = 'Channel manager';
  let detail = connections.isPending ? 'Checking…' : 'Not connected';
  if (conn) {
    title = conn.name;
    const last = [conn.lastSync.availabilityAt, conn.lastSync.reservationsAt, conn.lastSync.reservationPushedAt].filter(Boolean).sort().at(-1);
    if (conn.status === 'ACTIVE' && conn.health.consecutiveFailures) [tone, detail] = ['rose', 'Sync failing — check now'];
    else if (conn.status === 'ACTIVE') [tone, detail] = ['emerald', last ? `In sync · ${fmtRelative(last)}` : 'Connected · waiting for activity'];
    else [tone, detail] = ['amber', conn.status === 'PAUSED' ? 'Paused' : 'Setup not finished'];
  }
  return (
    <NavLink
      to="/channels"
      onClick={onNavigate}
      className="flex items-center gap-3 rounded-xl border border-slate-200/80 bg-slate-50/80 px-3 py-2.5 transition-colors hover:border-slate-300 hover:bg-white"
    >
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white text-slate-500 shadow-card ring-1 ring-slate-200/80">
        <ArrowLeftRight className="h-4 w-4" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-semibold text-slate-800">{title}</span>
        <span className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500">
          <StatusDot tone={tone} pulse={tone === 'emerald'} />
          <span className="truncate">{detail}</span>
        </span>
      </span>
    </NavLink>
  );
}

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const canAny = useCanAny();
  const hotelName = useQuery({ queryKey: ['settings'], queryFn: () => api<SettingsDTO>('/admin/settings'), staleTime: 5 * 60_000 }).data?.hotel.name;
  return (
    <nav className="flex h-full flex-col border-r border-slate-200/80 bg-white" aria-label="Main">
      <div className="flex h-16 shrink-0 items-center gap-3 px-5">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-sm shadow-indigo-600/30">
          <Hotel className="h-[18px] w-[18px]" />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold leading-5 text-slate-900">{hotelName ?? 'Hotel admin'}</span>
          <span className="block text-xs leading-4 text-slate-500">Management console</span>
        </span>
      </div>
      <div className="flex-1 space-y-6 overflow-y-auto px-3 pb-4 pt-2 scrollbar-thin">
        {NAV.map((group) => {
          const items = group.items.filter((i) => canAny(i.perms));
          if (!items.length) return null;
          return (
            <div key={group.group}>
              <p className="px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{group.group}</p>
              <ul className="mt-2 space-y-0.5">
                {items.map((item) => (
                  <li key={item.to}>
                    <NavLink
                      to={item.to}
                      end={item.to === '/'}
                      onClick={onNavigate}
                      className={({ isActive }) =>
                        cn(
                          'group flex h-9 items-center gap-3 rounded-lg px-3 text-[13.5px] font-medium transition-colors',
                          isActive ? 'bg-indigo-50 text-indigo-700' : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900',
                        )
                      }
                    >
                      {({ isActive }) => (
                        <>
                          <item.icon className={cn('h-[18px] w-[18px] shrink-0', isActive ? 'text-indigo-600' : 'text-slate-400 group-hover:text-slate-600')} aria-hidden />
                          {item.label}
                        </>
                      )}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
      {canAny(['channels:read']) ? (
        <div className="shrink-0 border-t border-slate-100 p-3">
          <ChannelManagerStatus onNavigate={onNavigate} />
        </div>
      ) : null}
    </nav>
  );
}

function NotificationsBell() {
  const [open, setOpen] = useState(false);
  const inbox = useQuery({
    queryKey: ['inbox'],
    queryFn: () => api<{ items: NotificationDTO[]; unread: number }>('/admin/notifications/inbox'),
    refetchInterval: 120_000,
  });
  const readAll = useAction(() => api('/admin/notifications/inbox/read-all', { method: 'POST' }), { invalidate: [['inbox']] });
  const unread = inbox.data?.unread ?? 0;
  return (
    <Popover
      open={open}
      onClose={() => setOpen(false)}
      className="w-[min(24rem,calc(100vw-2rem))]"
      trigger={
        <Button variant="ghost" size="icon" aria-label={`Notifications${unread ? ` (${unread} unread)` : ''}`} aria-expanded={open} onClick={() => setOpen((o) => !o)} className="relative">
          <Bell className="h-4 w-4" />
          {unread ? <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-semibold text-white">{unread > 99 ? '99+' : unread}</span> : null}
        </Button>
      }
    >
      <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
        <p className="text-sm font-semibold text-slate-900">Notifications</p>
        {unread ? (
          <Button size="sm" variant="ghost" loading={readAll.isPending} onClick={() => readAll.mutate()}>
            Mark all read
          </Button>
        ) : null}
      </div>
      <div className="max-h-96 overflow-y-auto">
        {inbox.isPending ? (
          <div className="flex justify-center py-6">
            <Spinner />
          </div>
        ) : inbox.isError ? (
          <p className="px-4 py-6 text-center text-sm text-slate-500">Could not load notifications.</p>
        ) : !inbox.data.items.length ? (
          <p className="px-4 py-6 text-center text-sm text-slate-500">You are all caught up.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {inbox.data.items.map((n) => (
              <li key={n._id} className={cn('px-4 py-3', !n.readAt && 'bg-indigo-50/50')}>
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm font-medium text-slate-900">{n.subject ?? n.event}</p>
                  <span className="shrink-0 text-xs text-slate-400">{fmtRelative(n.createdAt)}</span>
                </div>
                <p className="mt-0.5 line-clamp-3 text-xs text-slate-600">{n.body}</p>
                {n.bookingId ? (
                  <NavLink to={`/bookings/${n.bookingId}`} onClick={() => setOpen(false)} className="mt-1 inline-block text-xs font-medium text-indigo-600 hover:underline">
                    Open booking
                  </NavLink>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Popover>
  );
}

function ChangePasswordDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const mutation = useAction(
    () => api<AuthResponse>('/auth/change-password', { method: 'POST', body: { currentPassword: current, newPassword: next, audience: 'admin' } }),
    {
      success: 'Password changed. Other sessions were signed out.',
      onSuccess: (data) => {
        useAuth.getState().setSession(data.accessToken, data.user);
        onClose();
      },
    },
  );
  const mismatch = confirm.length > 0 && next !== confirm;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (next.length < 8 || mismatch) return;
    mutation.mutate();
  };
  return (
    <Modal open={open} onClose={onClose} title="Change password" size="sm">
      <form className="space-y-3" onSubmit={submit} id="change-password">
        <Field label="Current password" required>
          <Input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
        </Field>
        <Field label="New password" hint="At least 8 characters." required>
          <Input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} minLength={8} required />
        </Field>
        <Field label="Confirm new password" error={mismatch ? 'Passwords do not match' : undefined} required>
          <Input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" loading={mutation.isPending} disabled={next.length < 8 || mismatch || !current}>
            Change password
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function UserMenu() {
  const user = useAuth((s) => s.user);
  const [open, setOpen] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  const navigate = useNavigate();
  if (!user) return null;
  const initials = user.name
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
  return (
    <>
      <Popover
        open={open}
        onClose={() => setOpen(false)}
        role="menu"
        className="w-56 py-1"
        trigger={
          <button type="button" onClick={() => setOpen((o) => !o)} className="flex items-center gap-2.5 rounded-lg py-1 pl-1 pr-2 transition-colors hover:bg-slate-100" aria-haspopup="menu" aria-expanded={open}>
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-indigo-100 to-violet-100 text-xs font-semibold text-indigo-700 ring-1 ring-indigo-200/60">{initials}</span>
            <span className="hidden text-left sm:block">
              <span className="block text-sm font-medium leading-4 text-slate-900">{user.name}</span>
              <span className="block text-[11px] leading-4 text-slate-500">{user.roles.join(', ')}</span>
            </span>
            <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
          </button>
        }
      >
        <div className="border-b border-slate-100 px-3 py-2">
          <p className="truncate text-sm font-medium text-slate-900">{user.name}</p>
          <p className="truncate text-xs text-slate-500">{user.email}</p>
        </div>
        <button
          role="menuitem"
          className="flex w-full items-center gap-2 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
          onClick={() => {
            setOpen(false);
            setPwOpen(true);
          }}
        >
          <KeyRound className="h-4 w-4" /> Change password
        </button>
        <button
          role="menuitem"
          className="flex w-full items-center gap-2 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
          onClick={async () => {
            await logout();
            toast.success('Signed out');
            navigate('/login');
          }}
        >
          <LogOut className="h-4 w-4" /> Sign out
        </button>
      </Popover>
      <ChangePasswordDialog open={pwOpen} onClose={() => setPwOpen(false)} />
    </>
  );
}

function SearchBox() {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!q.trim()) return;
    navigate(`/bookings?q=${encodeURIComponent(q.trim())}`);
    setQ('');
  };
  return (
    <form onSubmit={submit} className="relative w-full max-w-md" role="search">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search bookings by ref, guest or phone…"
        aria-label="Search bookings"
        className="h-10 w-full rounded-xl border-0 bg-slate-100/80 pl-9 pr-3 text-sm ring-1 ring-inset ring-transparent transition placeholder:text-slate-400 hover:bg-slate-100 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
      />
    </form>
  );
}

export default function AppLayout() {
  useRealtime();
  const { sidebarOpen, setSidebarOpen, setTimeZone } = useUi();
  const location = useLocation();
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => api<SettingsDTO>('/admin/settings'), staleTime: 5 * 60_000 });
  useEffect(() => {
    if (settings.data?.hotel.timezone) setTimeZone(settings.data.hotel.timezone);
  }, [settings.data, setTimeZone]);
  useEffect(() => {
    if (settings.isError) toastError(settings.error);
  }, [settings.isError, settings.error]);
  useEffect(() => setSidebarOpen(false), [location.pathname, setSidebarOpen]);

  return (
    <div className="min-h-screen">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 lg:block">
        <Sidebar />
      </aside>
      {sidebarOpen ? (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true">
          <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-[2px]" onClick={() => setSidebarOpen(false)} />
          <div className="animate-in absolute inset-y-0 left-0 w-72 shadow-pop">
            <Sidebar onNavigate={() => setSidebarOpen(false)} />
            <button className="absolute right-3 top-4 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700" onClick={() => setSidebarOpen(false)} aria-label="Close menu">
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>
      ) : null}
      <div className="lg:pl-64">
        <header className="no-print sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-slate-200/70 bg-white/80 px-4 backdrop-blur-md sm:px-6 lg:px-8">
          <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setSidebarOpen(true)} aria-label="Open menu">
            <Menu className="h-5 w-5" />
          </Button>
          <SearchBox />
          <div className="ml-auto flex items-center gap-2">
            <NotificationsBell />
            <span className="mx-1 hidden h-6 w-px bg-slate-200 sm:block" aria-hidden />
            <UserMenu />
          </div>
        </header>
        <main className="animate-in mx-auto max-w-[1480px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <ErrorBoundary key={location.pathname}>
            <Suspense fallback={<Loading />}>
              <Outlet />
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>
    </div>
  );
}
