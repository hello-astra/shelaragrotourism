import { useQuery } from '@tanstack/react-query';
import { ArrowLeftRight } from 'lucide-react';
import { Link } from 'react-router';
import type { BookingDTO, ChannelConnectionDTO, ChannelReservationPushDTO } from '@hms/shared';
import { Badge, Button, Card, StatusDot } from '@/components/ui';
import { api, type Paged } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDateTime, fmtRelative } from '@/lib/format';
import { useAction } from '@/lib/query';

const TYPE_LABEL = { RESERVATION_NEW: 'booking', RESERVATION_MODIFIED: 'change', RESERVATION_CANCELLED: 'cancellation' } as const;

/** Whether this booking has reached the channel manager (website / front-desk bookings) or came from it (OTA bookings). */
export function BookingChannelSync({ booking }: { booking: Pick<BookingDTO, '_id' | 'source' | 'channelRef'> }) {
  const can = useCan();
  const allowed = can('channels:read');
  const pushable = booking.source === 'WEBSITE' || booking.source === 'ADMIN';
  const connections = useQuery({ queryKey: ['channels', 'connections'], queryFn: () => api<ChannelConnectionDTO[]>('/admin/channels'), enabled: allowed, staleTime: 60_000 });
  const pushes = useQuery({
    queryKey: ['channel-pushes', 'booking', booking._id],
    queryFn: () => api<Paged<ChannelReservationPushDTO>>('/admin/channels/pushes', { query: { bookingId: booking._id, page: 1, pageSize: 10 } }),
    enabled: allowed && pushable,
    refetchInterval: (q) => (q.state.data?.items.some((p) => p.status === 'PENDING') ? 5_000 : false),
  });
  const retry = useAction((id: string) => api<ChannelReservationPushDTO>(`/admin/channels/pushes/${id}/retry`, { method: 'POST' }), {
    success: (r) => (r.status === 'SENT' ? 'Sent to the channel manager' : `Still ${r.status.toLowerCase()}`),
    invalidate: [['channel-pushes']],
  });
  if (!allowed || booking.source === 'LEGACY') return null;
  const names = new Map((connections.data ?? []).map((c) => [c._id, c.name]));
  const active = (connections.data ?? []).filter((c) => c.supported && c.status === 'ACTIVE');

  let body: React.ReactNode;
  if (!pushable) {
    const from = booking.channelRef?.connectionId ? names.get(booking.channelRef.connectionId) : undefined;
    body = (
      <p className="text-[13px] leading-relaxed text-slate-600">
        {from ? `Received from ${from}.` : 'Recorded by staff.'} OTA bookings already live in the channel manager, so they are not sent back. Changes are made on the OTA or in Stayflexi.
      </p>
    );
  } else if (pushes.data?.items.length) {
    body = (
      <ul className="space-y-3">
        {pushes.data.items.map((p) => {
          const tone = p.status === 'SENT' ? 'emerald' : p.status === 'FAILED' ? 'rose' : p.status === 'PENDING' ? 'sky' : 'gray';
          return (
            <li key={p._id} className="rounded-lg bg-slate-50/80 px-3 py-2.5 ring-1 ring-inset ring-slate-100">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-[13px] font-medium text-slate-800">
                  <StatusDot tone={tone} pulse={p.status === 'PENDING'} />
                  {names.get(p.connectionId) ?? 'Channel manager'}
                </span>
                <Badge tone={tone}>{p.status === 'SENT' ? 'In sync' : p.status === 'PENDING' ? 'Sending…' : p.status === 'FAILED' ? 'Failed' : 'Not sent'}</Badge>
              </div>
              <p className="mt-1 text-xs text-slate-500" title={p.sentAt ? fmtDateTime(p.sentAt) : undefined}>
                {p.sentAt ? `Last ${TYPE_LABEL[p.type]} sent ${fmtRelative(p.sentAt)} (v${p.version})` : 'Not sent yet'}
              </p>
              {p.error && p.status !== 'SENT' ? <p className="mt-1 text-xs text-rose-600">{p.error}</p> : null}
              {can('channels:manage') && (p.status === 'FAILED' || p.status === 'SKIPPED') ? (
                <Button size="sm" variant="subtle" className="mt-2" loading={retry.isPending && retry.variables === p._id} onClick={() => retry.mutate(p._id)}>
                  Retry now
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
    );
  } else if (active.length) {
    body = <p className="text-[13px] text-slate-600">Being shared — the room closes on every OTA within seconds.</p>;
  } else {
    body = (
      <p className="text-[13px] leading-relaxed text-slate-600">
        No channel manager is active, so OTAs are not told about this booking.{' '}
        <Link to="/channels" className="font-medium text-indigo-600 hover:underline">
          Connect Stayflexi
        </Link>
      </p>
    );
  }

  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          <ArrowLeftRight className="h-4 w-4 text-slate-400" aria-hidden />
          Channel manager
        </span>
      }
    >
      {body}
    </Card>
  );
}
