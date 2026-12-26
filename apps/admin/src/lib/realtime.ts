import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { io } from 'socket.io-client';
import { toast } from 'sonner';
import { useAuth } from './store';

/**
 * Staff websocket: server events invalidate the affected query caches so every open
 * screen shows live data. Reconnects with the fresh token after each refresh.
 */
export function useRealtime(): void {
  const token = useAuth((s) => s.token);
  const qc = useQueryClient();

  useEffect(() => {
    if (!token) return;
    // Static hosts may not proxy websockets, so production can point straight at the API.
    const socket = io(import.meta.env.VITE_SOCKET_URL || '/', { path: '/socket.io', auth: { token }, transports: ['websocket'], reconnectionDelayMax: 10_000 });
    const invalidate = (...keys: string[]) => keys.forEach((k) => void qc.invalidateQueries({ queryKey: [k] }));

    socket.on('booking:changed', (event: { bookingId?: string; type?: string; ref?: string }) => {
      invalidate('bookings', 'dashboard', 'board', 'register', 'summary', 'analytics', 'inventory', 'audit');
      if (event.bookingId) void qc.invalidateQueries({ queryKey: ['booking', event.bookingId] });
    });
    socket.on('payment:changed', (event: { bookingId?: string }) => {
      invalidate('payments', 'bookings', 'dashboard', 'register', 'summary');
      if (event.bookingId) void qc.invalidateQueries({ queryKey: ['booking', event.bookingId] });
    });
    socket.on('notification:new', () => {
      invalidate('inbox', 'notifications');
      void qc.fetchQuery({ queryKey: ['inbox'] }).then(
        (data) => {
          const latest = (data as { items?: { subject?: string; body?: string }[] } | undefined)?.items?.[0];
          if (latest) toast.info(latest.subject ?? 'New notification', { description: latest.body?.slice(0, 140) });
        },
        () => undefined,
      );
    });
    socket.on('channel:synced', () => invalidate('channels', 'channel', 'channel-logs', 'channel-events'));

    return () => {
      socket.disconnect();
    };
  }, [token, qc]);
}
