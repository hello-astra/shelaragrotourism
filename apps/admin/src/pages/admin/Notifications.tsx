import { useQuery } from '@tanstack/react-query';
import { RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { NOTIFICATION_CHANNELS, NOTIFICATION_EVENTS, NOTIFICATION_STATUSES, type NotificationDTO } from '@hms/shared';
import { DataTable, Pagination } from '@/components/table';
import { Badge, Button, Card, Notice, PageHeader, Select } from '@/components/ui';
import { api, type Paged } from '@/lib/api';
import { fmtDateTime, humanize } from '@/lib/format';
import { useAction } from '@/lib/query';

interface NotificationList extends Paged<NotificationDTO> {
  providers: { EMAIL: boolean; WHATSAPP: boolean };
}

const TONE = { PENDING: 'amber', SENT: 'emerald', FAILED: 'rose', SKIPPED: 'gray' } as const;

export default function Notifications() {
  const [status, setStatus] = useState('');
  const [channel, setChannel] = useState('');
  const [event, setEvent] = useState('');
  const [audience, setAudience] = useState('');
  const [page, setPage] = useState(1);
  const list = useQuery({
    queryKey: ['notifications', status, channel, event, audience, page],
    queryFn: () =>
      api<NotificationList>('/admin/notifications', { query: { status: status || undefined, channel: channel || undefined, event: event || undefined, audience: audience || undefined, page, pageSize: 25 } }),
    placeholderData: (p) => p,
  });
  const retry = useAction((id: string) => api(`/admin/notifications/${id}/retry`, { method: 'POST' }), { success: 'Queued for another attempt', invalidate: [['notifications']] });
  const providers = list.data?.providers;
  return (
    <div>
      <PageHeader title="Notifications" description="Every guest and staff message: booking confirmations, changes, cancellations, payments, reminders and sync alerts" />
      {providers && (!providers.EMAIL || !providers.WHATSAPP) ? (
        <Notice tone="amber" className="mb-4">
          {!providers.EMAIL ? 'Email (SMTP) is not configured. ' : ''}
          {!providers.WHATSAPP ? 'WhatsApp Cloud API is not configured. ' : ''}
          Messages for unconfigured channels are recorded as “Skipped” and can be retried once the server environment is configured. In-app staff notifications always work.
        </Notice>
      ) : null}
      <Card bodyClassName="p-0">
        <div className="flex flex-wrap gap-2 border-b border-slate-200 p-3">
          <Select className="w-36" value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))} aria-label="Status">
            <option value="">All statuses</option>
            {NOTIFICATION_STATUSES.map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </Select>
          <Select className="w-36" value={channel} onChange={(e) => (setChannel(e.target.value), setPage(1))} aria-label="Channel">
            <option value="">All channels</option>
            {NOTIFICATION_CHANNELS.map((c) => (
              <option key={c} value={c}>
                {humanize(c)}
              </option>
            ))}
          </Select>
          <Select className="w-52" value={event} onChange={(e) => (setEvent(e.target.value), setPage(1))} aria-label="Event">
            <option value="">All events</option>
            {NOTIFICATION_EVENTS.map((ev) => (
              <option key={ev} value={ev}>
                {humanize(ev)}
              </option>
            ))}
          </Select>
          <Select className="w-32" value={audience} onChange={(e) => (setAudience(e.target.value), setPage(1))} aria-label="Audience">
            <option value="">Guests & staff</option>
            <option value="GUEST">Guests</option>
            <option value="STAFF">Staff</option>
          </Select>
        </div>
        <DataTable
          rows={list.data?.items}
          loading={list.isFetching}
          error={list.isError ? list.error : undefined}
          rowKey={(n) => n._id}
          empty={{ title: 'No notifications match' }}
          columns={[
            { key: 'at', header: 'Created', cell: (n) => <span className="whitespace-nowrap text-xs text-slate-500">{fmtDateTime(n.createdAt)}</span> },
            { key: 'event', header: 'Event', cell: (n) => humanize(n.event) },
            { key: 'ch', header: 'Channel', cell: (n) => <Badge tone={n.channel === 'IN_APP' ? 'indigo' : n.channel === 'WHATSAPP' ? 'emerald' : 'sky'}>{humanize(n.channel)}</Badge> },
            { key: 'to', header: 'To', cell: (n) => <span className="text-xs">{n.audience === 'STAFF' && n.channel === 'IN_APP' ? 'Staff inbox' : n.to ?? '—'}</span> },
            {
              key: 'subject',
              header: 'Message',
              cell: (n) => (
                <div className="max-w-md">
                  <p className="truncate text-sm text-slate-800">{n.subject ?? '—'}</p>
                  {n.bookingId ? (
                    <Link to={`/bookings/${n.bookingId}`} className="text-xs text-indigo-600 hover:underline">
                      Booking
                    </Link>
                  ) : null}
                </div>
              ),
            },
            {
              key: 'status',
              header: 'Status',
              cell: (n) => (
                <div>
                  <Badge tone={TONE[n.status]}>{humanize(n.status)}</Badge>
                  {n.lastError ? <span className="mt-0.5 block max-w-xs truncate text-xs text-slate-500" title={n.lastError}>{n.lastError}</span> : null}
                </div>
              ),
            },
            { key: 'att', header: 'Attempts', align: 'right', cell: (n) => n.attempts },
            {
              key: 'act',
              header: <span className="sr-only">Actions</span>,
              align: 'right',
              cell: (n) =>
                n.status === 'FAILED' || n.status === 'SKIPPED' ? (
                  <Button size="sm" variant="ghost" icon={RotateCcw} loading={retry.isPending && retry.variables === n._id} onClick={() => retry.mutate(n._id)}>
                    Retry
                  </Button>
                ) : null,
            },
          ]}
        />
        {list.data ? <Pagination page={page} pageSize={25} total={list.data.total} onChange={setPage} /> : null}
      </Card>
    </div>
  );
}
