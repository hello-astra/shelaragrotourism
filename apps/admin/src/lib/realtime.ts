import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { io } from 'socket.io-client';
import { toast } from 'sonner';
import { useAuth } from './store';

const BOOKING_KEYS = ['bookings', 'booking', 'dashboard', 'board', 'register', 'summary', 'analytics', 'inventory', 'audit'];
const PAYMENT_KEYS = ['payments', 'bookings', 'dashboard', 'register', 'summary'];
const CHANNEL_KEYS = ['channels', 'channel', 'channel-logs', 'channel-events'];
const POLL_MS = 20_000;

interface InboxItem {
  _id?: string;
  subject?: string;
  body?: string;
}

const invalidate = (qc: QueryClient, keys: string[]) => keys.forEach((k) => void qc.invalidateQueries({ queryKey: [k] }));
const latestInboxItem = (data: unknown) => (data as { items?: InboxItem[] } | undefined)?.items?.[0];

/** Reloads the notification bell and announces the latest item if it is new. */
async function refreshInbox(qc: QueryClient): Promise<void> {
  const before = qc.getQueryData(['inbox']);
  await qc.refetchQueries({ queryKey: ['inbox'] });
  const latest = latestInboxItem(qc.getQueryData(['inbox']));
  if (before !== undefined && latest && latest._id !== latestInboxItem(before)?._id) {
    toast.info(latest.subject ?? 'New notification', { id: latest._id, description: latest.body?.slice(0, 140) });
  }
}

/** Server events invalidate the affected query caches. Reconnects with the fresh token after each refresh. */
function connectSocket(qc: QueryClient, token: string): () => void {
  const socket = io('/', { path: '/socket.io', auth: { token }, transports: ['websocket'], reconnectionDelayMax: 10_000 });
  socket.on('booking:changed', (event: { bookingId?: string }) => {
    invalidate(qc, BOOKING_KEYS.filter((k) => k !== 'booking'));
    if (event.bookingId) void qc.invalidateQueries({ queryKey: ['booking', event.bookingId] });
  });
  socket.on('payment:changed', (event: { bookingId?: string }) => {
    invalidate(qc, PAYMENT_KEYS);
    if (event.bookingId) void qc.invalidateQueries({ queryKey: ['booking', event.bookingId] });
  });
  socket.on('notification:new', () => {
    invalidate(qc, ['notifications']);
    void refreshInbox(qc);
  });
  socket.on('channel:synced', () => invalidate(qc, CHANNEL_KEYS));
  return () => {
    socket.disconnect();
  };
}

/** Same result without a websocket: refetches what is on screen while the tab is visible. */
function startPolling(qc: QueryClient): () => void {
  const keys = [...new Set([...BOOKING_KEYS, ...PAYMENT_KEYS, ...CHANNEL_KEYS, 'notifications'])];
  const tick = () => {
    if (document.hidden) return;
    invalidate(qc, keys);
    void refreshInbox(qc);
  };
  const timer = setInterval(tick, POLL_MS);
  return () => clearInterval(timer);
}

/** Keeps every open staff screen showing live data. */
export function useRealtime(): void {
  const token = useAuth((s) => s.token);
  const qc = useQueryClient();

  useEffect(() => {
    if (!token) return;
    return import.meta.env.VITE_REALTIME === 'poll' ? startPolling(qc) : connectSocket(qc, token);
  }, [token, qc]);
}
