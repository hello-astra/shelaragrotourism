import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Copy, KeyRound, Pause, Play, Plus, RefreshCcw, Send, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import {
  CHANNEL_CODES,
  CHANNEL_EVENT_STATUSES,
  CHANNEL_LABELS,
  SYNC_OPERATIONS,
  SYNC_STATUSES,
  type ChannelAdapterInfoDTO,
  type ChannelCode,
  type ChannelConnectionDTO,
  type ChannelEventDTO,
  type ChannelSyncLogDTO,
} from '@hms/shared';
import { confirmAction, Modal } from '@/components/overlay';
import { DataTable, Pagination } from '@/components/table';
import { Badge, Button, Card, Checkbox, ErrorState, Field, Input, KeyValue, Loading, Notice, PageHeader, QueryState, Select, Switch, Tabs } from '@/components/ui';
import { api, ApiError, type Paged } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, fmtDateTime, fmtRelative, humanize, money, useToday } from '@/lib/format';
import { errorMessage, useAction } from '@/lib/query';
import { AvailabilityBadge, ConnectionStatusBadge, copy, SecretReveal } from './Channels';

type Tab = 'overview' | 'mappings' | 'events' | 'logs' | 'reconcile';

const EXAMPLE_PAYLOAD = `{
  "events": [
    {
      "eventId": "evt_8f2c1",
      "type": "RESERVATION_NEW",
      "reservation": {
        "id": "MMT-2026-104233",
        "confirmationCode": "NH7Q2",
        "version": 1,
        "channel": "MAKEMYTRIP",
        "checkIn": "2026-12-24",
        "checkOut": "2026-12-26",
        "guest": { "name": "Karan Mehta", "email": "guest@example.com", "phone": "+91 98111 11111" },
        "rooms": [
          {
            "roomTypeCode": "GDLX",
            "ratePlanCode": "EP",
            "adults": 2,
            "children": 0,
            "nightly": [
              { "date": "2026-12-24", "amount": 520000 },
              { "date": "2026-12-25", "amount": 520000 }
            ]
          }
        ],
        "total": 1040000,
        "commission": { "percent": 18 },
        "paymentModel": "OTA_COLLECT"
      }
    }
  ]
}`;

const SIGNING = `X-HMS-Timestamp: <unix seconds>
X-HMS-Signature: sha256=<hex HMAC-SHA256(secret, timestamp + "." + rawBody)>
Content-Type: application/json

Event types: RESERVATION_NEW | RESERVATION_MODIFIED | RESERVATION_CANCELLED
Amounts are integer paise. Repeated eventIds return DUPLICATE (processed once).`;

interface ReconcileReport {
  connection: ChannelConnectionDTO;
  pullReconciliationSupported: boolean;
  failedEvents: ChannelEventDTO[];
  pendingAri: { from: string; to: string; categoryIds: string[] } | null;
  recentBookings: { _id: string; ref: string; guest: { name: string }; checkIn: string; checkOut: string; status: string; channelRef?: { otaReservationId?: string }; pricing: { grandTotal: number } }[];
  lastLogs: ChannelSyncLogDTO[];
}

type ConnectionSettingsForm = ChannelConnectionDTO['settings'] & { name: string; propertyCode: string };

function SettingsForm({ conn, adapter, editable }: { conn: ChannelConnectionDTO; adapter?: ChannelAdapterInfoDTO; editable: boolean }) {
  const initial = (): ConnectionSettingsForm => ({ ...(conn.settings as ConnectionSettingsForm), name: conn.name, propertyCode: conn.propertyCode ?? '' });
  const [f, setF] = useState<ConnectionSettingsForm>(initial);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setF(initial()), [conn]);
  const save = useAction(
    () =>
      api(`/admin/channels/${conn._id}`, {
        method: 'PATCH',
        body: {
          name: f.name.trim(),
          propertyCode: f.propertyCode.trim(),
          settings: {
            pushAvailability: f.pushAvailability,
            pushRates: f.pushRates,
            pushRestrictions: f.pushRestrictions,
            rateAdjustmentPercent: Number(f.rateAdjustmentPercent) || 0,
            ...(conn.channel === 'GENERIC_API' ? { endpointUrl: f.endpointUrl?.trim() ?? '' } : {}),
            ...(conn.channel === 'GENERIC_API' && f.defaultSourceChannel ? { defaultSourceChannel: f.defaultSourceChannel } : {}),
          },
        },
      }),
    { success: 'Connection settings saved', invalidate: [['channels'], ['channel', conn._id]] },
  );
  return (
    <Card title="Settings" actions={editable ? <Button size="sm" variant="primary" loading={save.isPending} onClick={() => save.mutate()}>Save</Button> : null}>
      <fieldset disabled={!editable} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name">
            <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          </Field>
          <Field label="Property code at the channel">
            <Input value={f.propertyCode} onChange={(e) => setF({ ...f, propertyCode: e.target.value })} />
          </Field>
          <Field label="Rate adjustment (%)" hint="Applied to pushed rates">
            <Input type="number" min={-50} max={100} value={f.rateAdjustmentPercent} onChange={(e) => setF({ ...f, rateAdjustmentPercent: Number(e.target.value) })} />
          </Field>
          {conn.channel === 'GENERIC_API' ? (
            <Field label="Attribute bookings to">
              <Select value={f.defaultSourceChannel ?? ''} onChange={(e) => setF({ ...f, defaultSourceChannel: (e.target.value || undefined) as ChannelCode | undefined })}>
                <option value="">Generic API</option>
                {CHANNEL_CODES.filter((c) => c !== 'DIRECT' && c !== 'GENERIC_API').map((c) => (
                  <option key={c} value={c}>
                    {CHANNEL_LABELS[c]}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
        </div>
        {conn.channel === 'GENERIC_API' ? (
          <Field label="ARI endpoint URL" hint="Where availability, rates and restrictions are POSTed (HTTPS in production). Leave empty for inbound-only.">
            <Input value={f.endpointUrl ?? ''} onChange={(e) => setF({ ...f, endpointUrl: e.target.value })} placeholder="https://…" />
          </Field>
        ) : null}
        <div className="flex flex-wrap gap-5 pt-1">
          <Switch checked={f.pushAvailability} onChange={(v) => setF({ ...f, pushAvailability: v })} label="Push availability" disabled={!editable || !adapter?.capabilities.pushAvailability} />
          <Switch checked={f.pushRates} onChange={(v) => setF({ ...f, pushRates: v })} label="Push rates" disabled={!editable || !adapter?.capabilities.pushRates} />
          <Switch checked={f.pushRestrictions} onChange={(v) => setF({ ...f, pushRestrictions: v })} label="Push restrictions" disabled={!editable || !adapter?.capabilities.pushRestrictions} />
        </div>
      </fieldset>
    </Card>
  );
}

function CredentialsForm({ conn, adapter, editable }: { conn: ChannelConnectionDTO; adapter?: ChannelAdapterInfoDTO; editable: boolean }) {
  const [values, setValues] = useState<Record<string, string>>({});
  useEffect(() => setValues({}), [conn]);
  const save = useAction(
    (creds: Record<string, string | null>) => api(`/admin/channels/${conn._id}`, { method: 'PATCH', body: { credentials: creds } }),
    { success: 'Credentials saved (encrypted at rest)', invalidate: [['channels'], ['channel', conn._id]], onSuccess: () => setValues({}) },
  );
  if (!adapter?.credentialFields.length) return null;
  const changed = Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim() !== ''));
  return (
    <Card title="Credentials" description="Write-only: stored encrypted and never shown again." actions={editable ? <Button size="sm" variant="primary" disabled={!Object.keys(changed).length} loading={save.isPending} onClick={() => save.mutate(changed)}>Save</Button> : null}>
      <div className="space-y-3">
        {adapter.credentialFields.map((f) => {
          const isSet = conn.credentialKeys.includes(f.key);
          return (
            <Field key={f.key} label={f.label} required={f.required} hint={isSet ? 'A value is stored. Type a new one to replace it.' : 'Not set'}>
              <div className="flex gap-2">
                <Input type={f.secret ? 'password' : 'text'} autoComplete="new-password" value={values[f.key] ?? ''} disabled={!editable} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} placeholder={isSet ? '••••••••' : ''} />
                {isSet && editable && !f.required ? (
                  <Button
                    variant="ghost"
                    onClick={async () => {
                      if (await confirmAction({ title: `Clear ${f.label}?`, tone: 'danger', confirmLabel: 'Clear' })) save.mutate({ [f.key]: null });
                    }}
                  >
                    Clear
                  </Button>
                ) : null}
              </div>
            </Field>
          );
        })}
      </div>
    </Card>
  );
}

function MappingsEditor({ conn, editable }: { conn: ChannelConnectionDTO; editable: boolean }) {
  const categories = useQuery({ queryKey: ['categories-summary'], queryFn: () => api<{ _id: string; name: string }[]>('/admin/inventory/categories-summary') });
  const [rows, setRows] = useState(conn.mappings.map((m) => ({ ...m, otaRatePlanCode: m.otaRatePlanCode ?? '' })));
  useEffect(() => setRows(conn.mappings.map((m) => ({ ...m, otaRatePlanCode: m.otaRatePlanCode ?? '' }))), [conn]);
  const save = useAction(
    () =>
      api(`/admin/channels/${conn._id}/mappings`, {
        method: 'PUT',
        body: { mappings: rows.map((r) => ({ categoryId: r.categoryId, otaRoomTypeCode: r.otaRoomTypeCode.trim(), ...(r.otaRatePlanCode.trim() ? { otaRatePlanCode: r.otaRatePlanCode.trim() } : {}), active: r.active })) },
      }),
    { success: 'Mappings saved', invalidate: [['channels'], ['channel', conn._id]] },
  );
  const invalid = rows.some((r) => !r.categoryId || !r.otaRoomTypeCode.trim());
  return (
    <Card
      title="Room mappings"
      description="Map each room category to the room type (and rate plan) created in the OTA or channel-manager extranet. Unmapped room types in incoming reservations are rejected and flagged."
      actions={
        editable ? (
          <>
            <Button size="sm" icon={Plus} onClick={() => setRows([...rows, { categoryId: categories.data?.[0]?._id ?? '', otaRoomTypeCode: '', otaRatePlanCode: '', active: true }])}>
              Add mapping
            </Button>
            <Button size="sm" variant="primary" disabled={invalid} loading={save.isPending} onClick={() => save.mutate()}>
              Save mappings
            </Button>
          </>
        ) : null
      }
    >
      {!rows.length ? (
        <p className="text-sm text-slate-500">No mappings yet. Add one per room category you distribute on this channel.</p>
      ) : (
        <div className="space-y-2">
          {rows.map((r, i) => (
            <div key={i} className="grid items-end gap-2 rounded-md bg-slate-50 p-2 sm:grid-cols-[1fr_1fr_1fr_auto_auto]">
              <Field label="Room category">
                <Select value={r.categoryId} disabled={!editable} onChange={(e) => setRows(rows.map((x, n) => (n === i ? { ...x, categoryId: e.target.value } : x)))}>
                  <option value="">Choose…</option>
                  {categories.data?.map((c) => (
                    <option key={c._id} value={c._id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="OTA room type code">
                <Input value={r.otaRoomTypeCode} disabled={!editable} onChange={(e) => setRows(rows.map((x, n) => (n === i ? { ...x, otaRoomTypeCode: e.target.value } : x)))} />
              </Field>
              <Field label="Rate plan code (optional)">
                <Input value={r.otaRatePlanCode} disabled={!editable} onChange={(e) => setRows(rows.map((x, n) => (n === i ? { ...x, otaRatePlanCode: e.target.value } : x)))} />
              </Field>
              <Checkbox label="Active" checked={r.active} disabled={!editable} onChange={(e) => setRows(rows.map((x, n) => (n === i ? { ...x, active: e.target.checked } : x)))} className="pb-2" />
              {editable ? (
                <Button size="icon" variant="ghost" className="mb-0.5 text-rose-600" aria-label="Remove mapping" onClick={() => setRows(rows.filter((_, n) => n !== i))}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              ) : null}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

function EventPayload({ id, onClose }: { id: string | null; onClose: () => void }) {
  const event = useQuery({ queryKey: ['channel-events', 'one', id], queryFn: () => api<ChannelEventDTO & { payload: unknown }>(`/admin/channels/events/${id}`), enabled: !!id });
  return (
    <Modal open={!!id} onClose={onClose} title="Inbound event" size="xl">
      <QueryState query={event}>
        {(e) => (
          <div className="space-y-3">
            <KeyValue
              items={[
                ['Event ID', <span key="i" className="font-mono">{e.eventId}</span>],
                ['Type', humanize(e.type)],
                ['Reservation', e.otaReservationId],
                ['Status', e.status],
                ['Attempts', e.attempts],
                ['Received', fmtDateTime(e.receivedAt)],
                ...(e.error ? ([['Error', <span key="e" className="text-rose-600">{e.error}</span>]] as [string, React.ReactNode][]) : []),
              ]}
            />
            <pre className="max-h-[50vh] overflow-auto rounded-md bg-slate-900 p-3 text-xs text-slate-100">{JSON.stringify(e.payload, null, 2)}</pre>
          </div>
        )}
      </QueryState>
    </Modal>
  );
}

function EventsTab({ conn, editable }: { conn: ChannelConnectionDTO; editable: boolean }) {
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [viewing, setViewing] = useState<string | null>(null);
  const events = useQuery({
    queryKey: ['channel-events', conn._id, status, page],
    queryFn: () => api<Paged<ChannelEventDTO>>('/admin/channels/events', { query: { connectionId: conn._id, status: status || undefined, page, pageSize: 25 } }),
    placeholderData: (p) => p,
  });
  const retry = useAction((id: string) => api<{ status: string; error?: string; bookingRef?: string }>(`/admin/channels/events/${id}/retry`, { method: 'POST' }), {
    success: (r) => (r.status === 'PROCESSED' ? `Processed${r.bookingRef ? ` → ${r.bookingRef}` : ''}` : `Still ${r.status.toLowerCase()}: ${r.error ?? ''}`),
    invalidate: [['channel-events'], ['channels'], ['bookings']],
  });
  const tone = { RECEIVED: 'sky', PROCESSED: 'emerald', FAILED: 'rose', IGNORED: 'gray' } as const;
  return (
    <Card
      title="Inbound reservation events"
      bodyClassName="p-0"
      actions={
        <Select className="w-40" value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))} aria-label="Status">
          <option value="">All statuses</option>
          {CHANNEL_EVENT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {humanize(s)}
            </option>
          ))}
        </Select>
      }
    >
      <DataTable
        rows={events.data?.items}
        loading={events.isFetching}
        error={events.isError ? events.error : undefined}
        rowKey={(e) => e._id}
        empty={{ title: 'No events received yet' }}
        columns={[
          { key: 'at', header: 'Received', cell: (e) => <span className="whitespace-nowrap text-xs">{fmtDateTime(e.receivedAt)}</span> },
          { key: 'type', header: 'Type', cell: (e) => humanize(e.type.replace('RESERVATION_', '')) },
          { key: 'res', header: 'Reservation', cell: (e) => <span className="font-mono text-xs">{e.otaReservationId}</span> },
          { key: 'status', header: 'Status', cell: (e) => <Badge tone={tone[e.status]}>{humanize(e.status)}</Badge> },
          {
            key: 'result',
            header: 'Result',
            cell: (e) =>
              e.bookingId ? (
                <Link to={`/bookings/${e.bookingId}`} className="font-mono text-xs text-indigo-600 hover:underline">
                  {e.bookingRef}
                </Link>
              ) : e.error ? (
                <span className="block max-w-xs truncate text-xs text-rose-600" title={e.error}>
                  {e.error}
                </span>
              ) : (
                '—'
              ),
          },
          { key: 'att', header: 'Attempts', align: 'right', cell: (e) => e.attempts },
          {
            key: 'act',
            header: <span className="sr-only">Actions</span>,
            align: 'right',
            cell: (e) => (
              <span className="inline-flex gap-1">
                <Button size="sm" variant="ghost" onClick={() => setViewing(e._id)}>
                  Payload
                </Button>
                {editable && e.status === 'FAILED' ? (
                  <Button size="sm" variant="subtle" loading={retry.isPending && retry.variables === e._id} onClick={() => retry.mutate(e._id)}>
                    Retry
                  </Button>
                ) : null}
              </span>
            ),
          },
        ]}
      />
      {events.data ? <Pagination page={page} pageSize={25} total={events.data.total} onChange={setPage} /> : null}
      <EventPayload id={viewing} onClose={() => setViewing(null)} />
    </Card>
  );
}

function LogsTab({ conn }: { conn: ChannelConnectionDTO }) {
  const [operation, setOperation] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const logs = useQuery({
    queryKey: ['channel-logs', conn._id, operation, status, page],
    queryFn: () => api<Paged<ChannelSyncLogDTO>>('/admin/channels/logs', { query: { connectionId: conn._id, operation: operation || undefined, status: status || undefined, page, pageSize: 25 } }),
    placeholderData: (p) => p,
  });
  const tone = { SUCCESS: 'emerald', FAILED: 'rose', PARTIAL: 'amber', SKIPPED: 'gray' } as const;
  return (
    <Card
      title="Synchronisation log"
      bodyClassName="p-0"
      actions={
        <>
          <Select className="w-48" value={operation} onChange={(e) => (setOperation(e.target.value), setPage(1))} aria-label="Operation">
            <option value="">All operations</option>
            {SYNC_OPERATIONS.map((o) => (
              <option key={o} value={o}>
                {humanize(o)}
              </option>
            ))}
          </Select>
          <Select className="w-36" value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))} aria-label="Status">
            <option value="">All results</option>
            {SYNC_STATUSES.map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </Select>
        </>
      }
    >
      <DataTable
        dense
        rows={logs.data?.items}
        loading={logs.isFetching}
        error={logs.isError ? logs.error : undefined}
        rowKey={(l) => l._id}
        empty={{ title: 'No synchronisation activity yet' }}
        columns={[
          { key: 'at', header: 'When', cell: (l) => <span className="whitespace-nowrap text-xs">{fmtDateTime(l.startedAt)}</span> },
          { key: 'dir', header: 'Direction', cell: (l) => <Badge tone={l.direction === 'INBOUND' ? 'sky' : 'indigo'}>{humanize(l.direction)}</Badge> },
          { key: 'op', header: 'Operation', cell: (l) => humanize(l.operation) },
          { key: 'status', header: 'Result', cell: (l) => <Badge tone={tone[l.status]}>{humanize(l.status)}</Badge> },
          { key: 'items', header: 'Items', align: 'right', cell: (l) => l.items },
          { key: 'sum', header: 'Detail', cell: (l) => <span className="block max-w-md truncate text-xs text-slate-600" title={l.error ?? l.summary}>{l.error ? <span className="text-rose-600">{l.error}</span> : l.summary ?? '—'}</span> },
          { key: 'ms', header: 'Duration', align: 'right', cell: (l) => <span className="text-xs tabular">{l.durationMs != null ? `${l.durationMs} ms` : '—'}</span> },
        ]}
      />
      {logs.data ? <Pagination page={page} pageSize={25} total={logs.data.total} onChange={setPage} /> : null}
    </Card>
  );
}

function ReconcileTab({ conn }: { conn: ChannelConnectionDTO }) {
  const report = useQuery({ queryKey: ['channel', conn._id, 'reconcile'], queryFn: () => api<ReconcileReport>(`/admin/channels/${conn._id}/reconcile`) });
  return (
    <QueryState query={report}>
      {(r) => (
        <div className="space-y-6">
          <Notice tone="gray">
            {r.pullReconciliationSupported
              ? 'This channel supports pulling its reservation list for comparison.'
              : 'This connection delivers reservations by webhook only, so reconciliation shows what needs attention on our side: failed inbound events, pending availability/rate pushes and the latest bookings from this channel.'}
          </Notice>
          <div className="grid gap-4 md:grid-cols-3">
            <Card title="Failed events">
              <p className="text-2xl font-semibold text-slate-900 tabular">{r.failedEvents.length}</p>
              <p className="text-xs text-slate-500">Retry them from the Events tab once the cause is fixed.</p>
            </Card>
            <Card title="Pending ARI push">
              {r.pendingAri ? (
                <p className="text-sm text-slate-700">
                  {fmtDate(r.pendingAri.from)} → {fmtDate(r.pendingAri.to)} · {r.pendingAri.categoryIds.length} categor{r.pendingAri.categoryIds.length === 1 ? 'y' : 'ies'}
                </p>
              ) : (
                <p className="text-sm text-emerald-700">Nothing pending</p>
              )}
            </Card>
            <Card title="Last sync attempt">
              {r.lastLogs[0] ? (
                <p className="text-sm text-slate-700">
                  {humanize(r.lastLogs[0].operation)} — {humanize(r.lastLogs[0].status)} {fmtRelative(r.lastLogs[0].startedAt)}
                </p>
              ) : (
                <p className="text-sm text-slate-500">Never</p>
              )}
            </Card>
          </div>
          <Card title="Recent bookings from this connection" bodyClassName="p-0">
            <DataTable
              dense
              rows={r.recentBookings}
              rowKey={(b) => b._id}
              empty={{ title: 'No bookings from this connection yet' }}
              columns={[
                { key: 'ref', header: 'Booking', cell: (b) => <Link to={`/bookings/${b._id}`} className="font-mono text-xs text-indigo-600 hover:underline">{b.ref}</Link> },
                { key: 'ota', header: 'OTA reservation', cell: (b) => <span className="font-mono text-xs">{b.channelRef?.otaReservationId ?? '—'}</span> },
                { key: 'guest', header: 'Guest', cell: (b) => b.guest.name },
                { key: 'stay', header: 'Stay', cell: (b) => `${fmtDate(b.checkIn)} → ${fmtDate(b.checkOut)}` },
                { key: 'status', header: 'Status', cell: (b) => humanize(b.status) },
                { key: 'total', header: 'Total', align: 'right', cell: (b) => <span className="tabular">{money(b.pricing.grandTotal)}</span> },
              ]}
            />
          </Card>
        </div>
      )}
    </QueryState>
  );
}

function SyncDialog({ conn, open, onClose }: { conn: ChannelConnectionDTO; open: boolean; onClose: () => void }) {
  const today = useToday();
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState('');
  const sync = useAction(() => api<{ days: number }>(`/admin/channels/${conn._id}/sync`, { method: 'POST', body: { from, ...(to ? { to } : {}) } }), {
    success: (r) => (r.days ? `Pushed ${r.days} room-type nights` : 'Nothing to push (connection inactive, no mappings or push disabled)'),
    invalidate: [['channels'], ['channel', conn._id], ['channel-logs']],
    onSuccess: onClose,
  });
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Push availability, rates and restrictions now"
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={Send} loading={sync.isPending} onClick={() => sync.mutate()}>
            Push now
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="From night">
          <Input type="date" value={from} min={today} onChange={(e) => e.target.value && setFrom(e.target.value)} />
        </Field>
        <Field label="To night" hint="Default: one year ahead">
          <Input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
        </Field>
      </div>
      <p className="mt-3 text-xs text-slate-500">Changes are also pushed automatically a few seconds after any booking, block, restriction or price change.</p>
    </Modal>
  );
}

export default function ChannelDetail() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const can = useCan();
  const [tab, setTab] = useState<Tab>('overview');
  const [syncOpen, setSyncOpen] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const conn = useQuery({ queryKey: ['channel', id], queryFn: () => api<ChannelConnectionDTO>(`/admin/channels/${id}`) });
  const adapters = useQuery({ queryKey: ['channels', 'adapters'], queryFn: () => api<ChannelAdapterInfoDTO[]>('/admin/channels/adapters'), staleTime: 10 * 60_000 });
  const manage = can('channels:manage');

  const setStatus = useAction((status: 'ACTIVE' | 'PAUSED' | 'DRAFT') => api<ChannelConnectionDTO>(`/admin/channels/${id}/status`, { method: 'POST', body: { status } }), {
    success: (_c, s) => ({ ACTIVE: 'Connection activated — a full sync was scheduled', PAUSED: 'Connection paused', DRAFT: 'Connection moved to draft' })[s],
    invalidate: [['channels'], ['channel', id]],
    onSuccess: () => setStatusError(null),
    onError: (err) => setStatusError(err instanceof ApiError ? err.message : errorMessage(err)),
  });
  const test = useAction(() => api<{ ok: boolean; message: string }>(`/admin/channels/${id}/test`, { method: 'POST' }), {
    invalidate: [['channel-logs']],
    onSuccess: (r) => (r.ok ? toast.success(r.message) : toast.error(r.message)),
  });
  const rotate = useAction(() => api<{ secret: string }>(`/admin/channels/${id}/rotate-secret`, { method: 'POST' }), {
    invalidate: [['channel', id]],
    onSuccess: (r) => setSecret(r.secret),
  });
  const remove = useAction(() => api(`/admin/channels/${id}`, { method: 'DELETE' }), {
    success: 'Connection deleted',
    invalidate: [['channels']],
    onSuccess: () => navigate('/channels'),
  });

  if (conn.isPending) return <Loading />;
  if (conn.isError) return <ErrorState error={conn.error} onRetry={() => void conn.refetch()} />;
  const c = conn.data;
  const adapter = adapters.data?.find((a) => a.channel === c.channel);
  const isGeneric = c.channel === 'GENERIC_API';

  return (
    <div>
      <Link to="/channels" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="h-4 w-4" /> Channels
      </Link>
      <PageHeader
        title={c.name}
        description={`${adapter?.displayName ?? CHANNEL_LABELS[c.channel]}${c.propertyCode ? ` · property ${c.propertyCode}` : ''}`}
        actions={
          manage ? (
            <>
              {c.status !== 'ACTIVE' ? (
                <Button variant="primary" icon={Play} loading={setStatus.isPending && setStatus.variables === 'ACTIVE'} onClick={() => setStatus.mutate('ACTIVE')}>
                  Activate
                </Button>
              ) : (
                <Button icon={Pause} loading={setStatus.isPending && setStatus.variables === 'PAUSED'} onClick={() => setStatus.mutate('PAUSED')}>
                  Pause
                </Button>
              )}
              {c.status === 'PAUSED' ? (
                <Button variant="ghost" onClick={() => setStatus.mutate('DRAFT')}>
                  Back to draft
                </Button>
              ) : null}
              <Button icon={RefreshCcw} loading={test.isPending} onClick={() => test.mutate()} disabled={adapter?.availability !== 'AVAILABLE'}>
                Test
              </Button>
              <Button icon={Send} onClick={() => setSyncOpen(true)} disabled={c.status !== 'ACTIVE'}>
                Sync now
              </Button>
              {isGeneric ? (
                <Button
                  icon={KeyRound}
                  onClick={async () => {
                    if (await confirmAction({ title: 'Rotate the webhook secret?', message: 'The old secret stops working immediately; update the sending system with the new one.', tone: 'danger', confirmLabel: 'Rotate' }))
                      rotate.mutate();
                  }}
                >
                  Rotate secret
                </Button>
              ) : null}
              <Button
                variant="ghost"
                className="text-rose-600"
                icon={Trash2}
                onClick={async () => {
                  if (await confirmAction({ title: `Delete “${c.name}”?`, message: 'Only connections without bookings can be deleted; pause it otherwise.', tone: 'danger', confirmLabel: 'Delete' }))
                    remove.mutate();
                }}
              >
                Delete
              </Button>
            </>
          ) : null
        }
      >
        <div className="mt-2 flex flex-wrap gap-1.5">
          <ConnectionStatusBadge status={c.status} />
          {adapter ? <AvailabilityBadge availability={adapter.availability} /> : null}
          {c.health.consecutiveFailures ? <Badge tone="rose">{c.health.consecutiveFailures} consecutive failures</Badge> : null}
        </div>
      </PageHeader>
      {statusError ? (
        <Notice tone="rose" className="mb-4">
          {statusError}
        </Notice>
      ) : null}
      {c.health.lastError ? (
        <Notice tone="amber" className="mb-4">
          Last error {c.health.lastErrorAt ? fmtRelative(c.health.lastErrorAt) : ''}: {c.health.lastError}
        </Notice>
      ) : null}
      <Tabs
        className="mb-4"
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'overview', label: 'Overview' },
          { value: 'mappings', label: 'Mappings', count: c.mappings.length },
          { value: 'events', label: 'Inbound events' },
          { value: 'logs', label: 'Sync log' },
          { value: 'reconcile', label: 'Reconciliation' },
        ]}
      />
      {tab === 'overview' ? (
        <div className="grid gap-6 xl:grid-cols-2">
          <div className="space-y-6">
            <SettingsForm conn={c} adapter={adapter} editable={manage} />
            <CredentialsForm conn={c} adapter={adapter} editable={manage} />
          </div>
          <div className="space-y-6">
            <Card title="Status">
              <KeyValue
                items={[
                  ['Availability pushed', c.lastSync.availabilityAt ? fmtDateTime(c.lastSync.availabilityAt) : 'never'],
                  ['Rates pushed', c.lastSync.ratesAt ? fmtDateTime(c.lastSync.ratesAt) : 'never'],
                  ['Last reservation received', c.lastSync.reservationsAt ? fmtDateTime(c.lastSync.reservationsAt) : 'never'],
                  ['Last result', c.lastSync.lastStatus ? humanize(c.lastSync.lastStatus) : '—'],
                  ['Bookings (30 days)', c.stats?.bookings30d ?? 0],
                  ['Revenue (30 days)', money(c.stats?.revenue30d ?? 0)],
                  ['Failed events', c.stats?.failedEvents ?? 0],
                ]}
              />
            </Card>
            {adapter && adapter.availability !== 'AVAILABLE' ? (
              <Card title="Partner access required">
                <p className="text-sm leading-relaxed text-slate-600">{adapter.accessNotes}</p>
                <p className="mt-2 text-sm text-slate-600">Until access is granted, record these bookings from New booking (source OTA) or relay them through a Generic API connection.</p>
              </Card>
            ) : null}
            {c.webhookUrl ? (
              <Card title="Webhook contract" description="Give the sending system this URL, the secret and the format below.">
                <Field label="Webhook URL">
                  <div className="flex gap-2">
                    <Input readOnly value={c.webhookUrl} className="font-mono text-xs" />
                    <Button icon={Copy} onClick={() => copy(c.webhookUrl!, 'URL copied')}>
                      Copy
                    </Button>
                  </div>
                </Field>
                <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-slate-500">Headers</p>
                <pre className="mt-1 overflow-x-auto rounded-md bg-slate-900 p-3 text-xs text-slate-100">{SIGNING}</pre>
                <div className="mt-3 flex items-center justify-between">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Example body</p>
                  <Button size="sm" variant="ghost" icon={Copy} onClick={() => copy(EXAMPLE_PAYLOAD, 'Example copied')}>
                    Copy
                  </Button>
                </div>
                <pre className="mt-1 max-h-80 overflow-auto rounded-md bg-slate-900 p-3 text-xs text-slate-100">{EXAMPLE_PAYLOAD}</pre>
              </Card>
            ) : null}
          </div>
        </div>
      ) : null}
      {tab === 'mappings' ? <MappingsEditor conn={c} editable={manage} /> : null}
      {tab === 'events' ? <EventsTab conn={c} editable={manage} /> : null}
      {tab === 'logs' ? <LogsTab conn={c} /> : null}
      {tab === 'reconcile' ? <ReconcileTab conn={c} /> : null}
      <SyncDialog conn={c} open={syncOpen} onClose={() => setSyncOpen(false)} />
      <SecretReveal secret={secret} webhookUrl={c.webhookUrl} onClose={() => setSecret(null)} />
    </div>
  );
}
