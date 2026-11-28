import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Check, KeyRound, Pause, Play, Plus, RefreshCcw, Send, Share2, Trash2, Undo2 } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import {
  CHANNEL_EVENT_STATUSES,
  CHANNEL_LABELS,
  OTA_CHANNEL_CODES,
  RESERVATION_PUSH_STATUSES,
  SYNC_OPERATIONS,
  SYNC_STATUSES,
  type ChannelAdapterInfoDTO,
  type ChannelCode,
  type ChannelConnectionDTO,
  type ChannelEventDTO,
  type ChannelReservationPushDTO,
  type ChannelSyncLogDTO,
} from '@hms/shared';
import { confirmAction, Modal, MoreMenu } from '@/components/overlay';
import { DataTable, Pagination } from '@/components/table';
import { Badge, Button, Card, Checkbox, cn, ErrorState, Field, Input, KeyValue, Loading, Notice, PageHeader, QueryState, Select, Switch, Tabs } from '@/components/ui';
import { api, ApiError, type Paged } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, fmtDateTime, fmtRelative, humanize, useToday } from '@/lib/format';
import { errorMessage, useAction } from '@/lib/query';
import { connectionSubtitle, ConnectionStatusBadge, copy, CopyField, SecretReveal } from './Channels';

type Tab = 'overview' | 'mappings' | 'sent' | 'received' | 'logs';

const EXAMPLE_PAYLOAD = `{
  "events": [
    {
      "eventId": "evt_8f2c1",
      "type": "RESERVATION_NEW",
      "reservation": {
        "id": "MMT-2026-104233",
        "channel": "MAKEMYTRIP",
        "version": 1,
        "checkIn": "2026-12-24",
        "checkOut": "2026-12-26",
        "guest": { "name": "Karan Mehta", "phone": "+91 98111 11111" },
        "rooms": [
          { "roomTypeCode": "VVRM", "adults": 2, "children": 0,
            "nightly": [
              { "date": "2026-12-24", "amount": 520000 },
              { "date": "2026-12-25", "amount": 520000 }
            ] }
        ],
        "commission": { "percent": 18 },
        "paymentModel": "OTA_COLLECT"
      }
    }
  ]
}`;

const SIGNING = `X-HMS-Timestamp: <unix seconds>
X-HMS-Signature: sha256=<hex HMAC-SHA256(secret, timestamp + "." + rawBody)>
  — or —
Authorization: Bearer <webhook secret>

Types: RESERVATION_NEW | RESERVATION_MODIFIED | RESERVATION_CANCELLED
Amounts are integer paise. Repeated eventIds are processed once.`;

/* ───────── Setup checklist ───────── */

function SetupChecklist({ conn, adapter }: { conn: ChannelConnectionDTO; adapter?: ChannelAdapterInfoDTO }) {
  const isStayflexi = conn.channel === 'STAYFLEXI';
  const steps: { title: string; detail: string; done: boolean }[] = [
    { title: `Add your ${adapter?.propertyCodeLabel ?? 'property code'}`, detail: 'Overview → Connection', done: Boolean(conn.propertyCode) },
    {
      title: isStayflexi ? 'Add the API endpoint and key from Stayflexi' : 'Add the channel manager’s endpoint',
      detail: 'Lets this system close rooms in Stayflexi',
      done: Boolean(conn.settings.endpointUrl) && (!isStayflexi || conn.credentialKeys.includes('apiKey')),
    },
    { title: 'Map your room categories', detail: `To ${adapter?.roomTypeLabel ?? 'room types'}`, done: conn.mappings.some((m) => m.active) },
    { title: 'Give Stayflexi the webhook URL and secret', detail: 'So OTA bookings arrive here', done: Boolean(conn.lastSync.reservationsAt) },
    { title: 'Activate', detail: 'Starts the two-way sync', done: conn.status === 'ACTIVE' },
  ];
  const doneCount = steps.filter((s) => s.done).length;
  if (doneCount === steps.length) return null;
  return (
    <Card className="mb-6" title="Finish connecting" description={`${doneCount} of ${steps.length} done. The webhook step completes when the first booking arrives from ${conn.name}.`}>
      <div className="mb-4 h-1.5 overflow-hidden rounded-full bg-slate-100">
        <div className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-violet-500 transition-all" style={{ width: `${(doneCount / steps.length) * 100}%` }} />
      </div>
      <ol className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {steps.map((s, i) => (
          <li key={s.title} className={cn('flex gap-3 rounded-lg p-3 ring-1 ring-inset', s.done ? 'bg-emerald-50/50 ring-emerald-100' : 'bg-white ring-slate-200')}>
            <span
              className={cn(
                'flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
                s.done ? 'bg-emerald-500 text-white' : 'bg-slate-100 text-slate-500 ring-1 ring-inset ring-slate-200',
              )}
            >
              {s.done ? <Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden /> : i + 1}
            </span>
            <span className="min-w-0">
              <span className={cn('block text-[13px] font-medium leading-snug', s.done ? 'text-emerald-800' : 'text-slate-800')}>{s.title}</span>
              <span className="mt-0.5 block text-xs text-slate-500">{s.detail}</span>
            </span>
          </li>
        ))}
      </ol>
    </Card>
  );
}

/* ───────── Overview: settings & credentials ───────── */

type ConnectionSettingsForm = ChannelConnectionDTO['settings'] & { name: string; propertyCode: string };

function ToggleRow({ checked, onChange, title, children, disabled }: { checked: boolean; onChange: (v: boolean) => void; title: string; children: ReactNode; disabled?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4 py-3">
      <div className="min-w-0">
        <p className="text-sm font-medium text-slate-800">{title}</p>
        <p className="mt-0.5 text-[13px] leading-snug text-slate-500">{children}</p>
      </div>
      <Switch checked={checked} onChange={onChange} disabled={disabled} label={<span className="sr-only">{title}</span>} />
    </div>
  );
}

function SettingsForm({ conn, adapter, editable }: { conn: ChannelConnectionDTO; adapter?: ChannelAdapterInfoDTO; editable: boolean }) {
  const initial = (): ConnectionSettingsForm => ({ ...conn.settings, name: conn.name, propertyCode: conn.propertyCode ?? '' });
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
            pushReservations: f.pushReservations,
            pushRates: f.pushRates,
            pushRestrictions: f.pushRestrictions,
            rateAdjustmentPercent: Number(f.rateAdjustmentPercent) || 0,
            endpointUrl: f.endpointUrl?.trim() ?? '',
            ...(f.defaultSourceChannel ? { defaultSourceChannel: f.defaultSourceChannel } : {}),
          },
        },
      }),
    { success: 'Connection saved', invalidate: [['channels'], ['channel', conn._id]] },
  );
  const caps = adapter?.capabilities;
  const isStayflexi = conn.channel === 'STAYFLEXI';
  return (
    <Card
      title="Connection"
      description={isStayflexi ? 'Details from your Stayflexi account, and what this system sends to it.' : undefined}
      actions={
        editable ? (
          <Button size="sm" variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            Save
          </Button>
        ) : null
      }
    >
      <fieldset disabled={!editable} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name">
            <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          </Field>
          <Field label={adapter?.propertyCodeLabel ?? 'Property code'}>
            <Input value={f.propertyCode} onChange={(e) => setF({ ...f, propertyCode: e.target.value })} />
          </Field>
        </div>
        <Field label={isStayflexi ? 'Stayflexi API endpoint' : 'Endpoint URL'} hint={isStayflexi ? 'Provided by Stayflexi with API access. Leave empty to only receive OTA bookings for now.' : 'Where bookings and availability are POSTed (HTTPS in production). Leave empty for receive-only.'}>
          <Input value={f.endpointUrl ?? ''} onChange={(e) => setF({ ...f, endpointUrl: e.target.value })} placeholder="https://…" />
        </Field>
        {!isStayflexi ? (
          <Field label="Attribute bookings to" hint="When the channel manager does not say which OTA a booking came from">
            <Select value={f.defaultSourceChannel ?? ''} onChange={(e) => setF({ ...f, defaultSourceChannel: (e.target.value || undefined) as ChannelCode | undefined })}>
              <option value="">The channel manager itself</option>
              {OTA_CHANNEL_CODES.map((c) => (
                <option key={c} value={c}>
                  {CHANNEL_LABELS[c]}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        <div className="divide-y divide-slate-100 rounded-xl px-4 ring-1 ring-inset ring-slate-200/80">
          <ToggleRow title="Share website & front-desk bookings" checked={f.pushReservations} onChange={(v) => setF({ ...f, pushReservations: v })} disabled={!editable || !caps?.pushReservations}>
            Every new, changed or cancelled booking — paid or not — so the room closes on all OTAs. No payment details are sent.
          </ToggleRow>
          <ToggleRow title="Send free rooms per night" checked={f.pushAvailability} onChange={(v) => setF({ ...f, pushAvailability: v })} disabled={!editable || !caps?.pushAvailability}>
            Rooms still available for each type and night, sent seconds after any booking, hold or block.
          </ToggleRow>
          <ToggleRow title="Send rates" checked={f.pushRates} onChange={(v) => setF({ ...f, pushRates: v })} disabled={!editable || !caps?.pushRates}>
            Off by default — OTA rates are normally managed in {isStayflexi ? 'Stayflexi' : 'the channel manager'}.
          </ToggleRow>
          <ToggleRow title="Send restrictions" checked={f.pushRestrictions} onChange={(v) => setF({ ...f, pushRestrictions: v })} disabled={!editable || !caps?.pushRestrictions}>
            Stop-sell, minimum stay and closed-to-arrival / departure.
          </ToggleRow>
        </div>
        {f.pushRates ? (
          <Field label="Rate adjustment for OTAs (%)" hint="Sent rates = website rate ± this percentage (e.g. 15 to cover commission)">
            <Input type="number" min={-50} max={100} value={f.rateAdjustmentPercent} onChange={(e) => setF({ ...f, rateAdjustmentPercent: Number(e.target.value) })} className="w-40" />
          </Field>
        ) : null}
      </fieldset>
    </Card>
  );
}

function CredentialsForm({ conn, adapter, editable }: { conn: ChannelConnectionDTO; adapter?: ChannelAdapterInfoDTO; editable: boolean }) {
  const [values, setValues] = useState<Record<string, string>>({});
  useEffect(() => setValues({}), [conn]);
  const save = useAction((creds: Record<string, string | null>) => api(`/admin/channels/${conn._id}`, { method: 'PATCH', body: { credentials: creds } }), {
    success: 'Saved (encrypted at rest)',
    invalidate: [['channels'], ['channel', conn._id]],
    onSuccess: () => setValues({}),
  });
  // The webhook secret is generated and rotated from the actions menu, not typed.
  const fields = (adapter?.credentialFields ?? []).filter((f) => f.key !== 'webhookSecret');
  if (!fields.length) return null;
  const changed = Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim() !== ''));
  return (
    <Card
      title="Keys"
      description="Write-only: stored encrypted and never shown again."
      actions={
        editable ? (
          <Button size="sm" variant="primary" disabled={!Object.keys(changed).length} loading={save.isPending} onClick={() => save.mutate(changed)}>
            Save
          </Button>
        ) : null
      }
    >
      <div className="space-y-4">
        {fields.map((f) => {
          const isSet = conn.credentialKeys.includes(f.key);
          return (
            <Field key={f.key} label={f.label} required={f.required} hint={isSet ? 'Stored. Type a new value to replace it.' : (f.hint ?? 'Not set')}>
              <div className="flex gap-2">
                <Input
                  type={f.secret ? 'password' : 'text'}
                  autoComplete="new-password"
                  value={values[f.key] ?? ''}
                  disabled={!editable}
                  onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}
                  placeholder={isSet ? '••••••••••••' : ''}
                  className="flex-1"
                />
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

function SyncStatusCard({ conn }: { conn: ChannelConnectionDTO }) {
  const rel = (iso?: string) => (iso ? <span title={fmtDateTime(iso)}>{fmtRelative(iso)}</span> : <span className="text-slate-400">never</span>);
  return (
    <Card title="Sync status">
      <KeyValue
        items={[
          ['Free rooms sent', rel(conn.lastSync.availabilityAt)],
          ['Last booking shared', rel(conn.lastSync.reservationPushedAt)],
          ['Last OTA booking received', rel(conn.lastSync.reservationsAt)],
          ...(conn.settings.pushRates ? ([['Rates sent', rel(conn.lastSync.ratesAt)]] as [string, ReactNode][]) : []),
          ['Bookings shared (30 days)', conn.stats?.pushed30d ?? 0],
          ['OTA bookings received (30 days)', conn.stats?.bookings30d ?? 0],
          [
            'Needs attention',
            (conn.stats?.failedPushes ?? 0) + (conn.stats?.failedEvents ?? 0) ? (
              <span className="text-rose-600">{(conn.stats?.failedPushes ?? 0) + (conn.stats?.failedEvents ?? 0)}</span>
            ) : (
              <span className="text-emerald-700">Nothing</span>
            ),
          ],
        ]}
      />
    </Card>
  );
}

function WebhookCard({ conn }: { conn: ChannelConnectionDTO }) {
  if (!conn.webhookUrl) return null;
  return (
    <Card title={conn.channel === 'STAYFLEXI' ? 'Send this to Stayflexi' : 'Webhook'} description="OTA bookings, changes and cancellations are delivered here. Use the webhook secret (rotate it from ⋯ to get a new one).">
      <CopyField label="Webhook URL" value={conn.webhookUrl} />
      <details className="group mt-4">
        <summary className="cursor-pointer select-none text-[13px] font-medium text-slate-600 hover:text-slate-900">Message format for their developers</summary>
        <div className="mt-3 space-y-3">
          <pre className="overflow-x-auto rounded-lg bg-slate-900 p-3 text-xs leading-relaxed text-slate-100">{SIGNING}</pre>
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Example body</p>
            <Button size="sm" variant="ghost" onClick={() => copy(EXAMPLE_PAYLOAD, 'Example copied')}>
              Copy
            </Button>
          </div>
          <pre className="max-h-72 overflow-auto rounded-lg bg-slate-900 p-3 text-xs leading-relaxed text-slate-100">{EXAMPLE_PAYLOAD}</pre>
        </div>
      </details>
    </Card>
  );
}

/* ───────── Room mapping ───────── */

function MappingsEditor({ conn, adapter, editable }: { conn: ChannelConnectionDTO; adapter?: ChannelAdapterInfoDTO; editable: boolean }) {
  const categories = useQuery({ queryKey: ['categories-summary'], queryFn: () => api<{ _id: string; name: string }[]>('/admin/inventory/categories-summary') });
  const toRows = () => conn.mappings.map((m) => ({ ...m, otaRatePlanCode: m.otaRatePlanCode ?? '' }));
  const [rows, setRows] = useState(toRows);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setRows(toRows()), [conn]);
  const save = useAction(
    () =>
      api(`/admin/channels/${conn._id}/mappings`, {
        method: 'PUT',
        body: { mappings: rows.map((r) => ({ categoryId: r.categoryId, otaRoomTypeCode: r.otaRoomTypeCode.trim(), ...(r.otaRatePlanCode.trim() ? { otaRatePlanCode: r.otaRatePlanCode.trim() } : {}), active: r.active })) },
      }),
    { success: 'Room mapping saved', invalidate: [['channels'], ['channel', conn._id]] },
  );
  const invalid = rows.some((r) => !r.categoryId || !r.otaRoomTypeCode.trim());
  const unmapped = (categories.data ?? []).filter((c) => !rows.some((r) => r.categoryId === c._id));
  const roomTypeLabel = adapter?.roomTypeLabel ?? 'Room type code';
  return (
    <Card
      title="Room mapping"
      description={`Match each room category to its ${roomTypeLabel.toLowerCase()} (room types are created in ${conn.name}). Bookings for unmapped types are flagged instead of guessed.`}
      actions={
        editable ? (
          <>
            <Button size="sm" icon={Plus} onClick={() => setRows([...rows, { categoryId: unmapped[0]?._id ?? categories.data?.[0]?._id ?? '', otaRoomTypeCode: '', otaRatePlanCode: '', active: true }])}>
              Add
            </Button>
            <Button size="sm" variant="primary" disabled={invalid} loading={save.isPending} onClick={() => save.mutate()}>
              Save mapping
            </Button>
          </>
        ) : null
      }
    >
      {!rows.length ? (
        <p className="text-sm text-slate-500">No room categories mapped yet. Add one for each category you sell through {conn.name}.</p>
      ) : (
        <div className="space-y-2">
          <div className="hidden gap-3 px-3 text-xs font-medium text-slate-500 sm:grid sm:grid-cols-[1fr_1fr_0.8fr_auto_auto]">
            <span>Room category</span>
            <span>{roomTypeLabel}</span>
            <span>Rate plan (optional)</span>
            <span className="w-16">Active</span>
            <span className="w-8" />
          </div>
          {rows.map((r, i) => (
            <div key={i} className="grid items-center gap-3 rounded-lg bg-slate-50/80 p-3 ring-1 ring-inset ring-slate-100 sm:grid-cols-[1fr_1fr_0.8fr_auto_auto]">
              <Select aria-label="Room category" value={r.categoryId} disabled={!editable} onChange={(e) => setRows(rows.map((x, n) => (n === i ? { ...x, categoryId: e.target.value } : x)))}>
                <option value="">Choose…</option>
                {categories.data?.map((c) => (
                  <option key={c._id} value={c._id}>
                    {c.name}
                  </option>
                ))}
              </Select>
              <Input aria-label={roomTypeLabel} placeholder={roomTypeLabel} value={r.otaRoomTypeCode} disabled={!editable} onChange={(e) => setRows(rows.map((x, n) => (n === i ? { ...x, otaRoomTypeCode: e.target.value } : x)))} />
              <Input aria-label="Rate plan code" placeholder="e.g. EP" value={r.otaRatePlanCode} disabled={!editable} onChange={(e) => setRows(rows.map((x, n) => (n === i ? { ...x, otaRatePlanCode: e.target.value } : x)))} />
              <Checkbox label="Active" checked={r.active} disabled={!editable} onChange={(e) => setRows(rows.map((x, n) => (n === i ? { ...x, active: e.target.checked } : x)))} className="w-16" />
              {editable ? (
                <Button size="icon" variant="ghost" className="text-slate-400 hover:text-rose-600" aria-label="Remove mapping" onClick={() => setRows(rows.filter((_, n) => n !== i))}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              ) : (
                <span className="w-8" />
              )}
            </div>
          ))}
        </div>
      )}
      {unmapped.length && rows.length ? <p className="mt-3 text-xs text-slate-500">Not mapped: {unmapped.map((c) => c.name).join(', ')}. Their bookings are not shared and free rooms are not sent.</p> : null}
    </Card>
  );
}

/* ───────── Bookings sent (website / front desk → channel manager) ───────── */

const PUSH_TONE = { PENDING: 'sky', SENT: 'emerald', FAILED: 'rose', SKIPPED: 'gray' } as const;
const TYPE_LABEL = { RESERVATION_NEW: 'New', RESERVATION_MODIFIED: 'Changed', RESERVATION_CANCELLED: 'Cancelled' } as const;

function SentTab({ conn, editable }: { conn: ChannelConnectionDTO; editable: boolean }) {
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const pushes = useQuery({
    queryKey: ['channel-pushes', conn._id, status, page],
    queryFn: () => api<Paged<ChannelReservationPushDTO>>('/admin/channels/pushes', { query: { connectionId: conn._id, status: status || undefined, page, pageSize: 25 } }),
    placeholderData: (p) => p,
    refetchInterval: 30_000,
  });
  const retry = useAction((id: string) => api<ChannelReservationPushDTO>(`/admin/channels/pushes/${id}/retry`, { method: 'POST' }), {
    success: (r) => (r.status === 'SENT' ? `${r.bookingRef} sent to ${conn.name}` : `Still ${r.status.toLowerCase()}${r.error ? `: ${r.error}` : ''}`),
    invalidate: [['channel-pushes'], ['channels'], ['channel', conn._id]],
  });
  return (
    <Card
      title="Bookings sent"
      description={`Website and front-desk bookings shared with ${conn.name}. Changes and cancellations are sent automatically.`}
      bodyClassName="p-0"
      actions={
        <Select className="w-40" value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))} aria-label="Status">
          <option value="">All</option>
          {RESERVATION_PUSH_STATUSES.map((s) => (
            <option key={s} value={s}>
              {humanize(s)}
            </option>
          ))}
        </Select>
      }
    >
      <DataTable
        rows={pushes.data?.items}
        loading={pushes.isFetching}
        error={pushes.isError ? pushes.error : undefined}
        rowKey={(p) => p._id}
        empty={{ title: 'Nothing sent yet', description: 'Bookings appear here once the connection is active and a booking is made or changed on the website or at the front desk.' }}
        columns={[
          {
            key: 'ref',
            header: 'Booking',
            cell: (p) => (
              <div>
                <Link to={`/bookings/${p.bookingId}`} className="font-mono text-xs font-medium text-indigo-600 hover:underline">
                  {p.bookingRef}
                </Link>
                <p className="text-xs text-slate-500">{p.guestName}</p>
              </div>
            ),
          },
          { key: 'stay', header: 'Stay', cell: (p) => <span className="whitespace-nowrap text-[13px]">{fmtDate(p.checkIn)} → {fmtDate(p.checkOut)}</span> },
          {
            key: 'last',
            header: 'Last sent',
            cell: (p) =>
              p.version ? (
                <span className="text-[13px]">
                  {TYPE_LABEL[p.type]} <span className="text-slate-400">· v{p.version}</span>
                </span>
              ) : (
                <span className="text-[13px] text-slate-400">—</span>
              ),
          },
          { key: 'status', header: 'Status', cell: (p) => <Badge tone={PUSH_TONE[p.status]}>{humanize(p.status)}</Badge> },
          {
            key: 'when',
            header: 'Updated',
            cell: (p) =>
              p.error && p.status !== 'SENT' ? (
                <span className="block max-w-xs truncate text-xs text-rose-600" title={p.error}>
                  {p.error}
                </span>
              ) : (
                <span className="whitespace-nowrap text-xs text-slate-500">{fmtRelative(p.sentAt ?? p.updatedAt)}</span>
              ),
          },
          {
            key: 'act',
            header: <span className="sr-only">Actions</span>,
            align: 'right',
            cell: (p) =>
              editable && (p.status === 'FAILED' || p.status === 'SKIPPED') ? (
                <Button size="sm" variant="subtle" loading={retry.isPending && retry.variables === p._id} onClick={() => retry.mutate(p._id)}>
                  Retry
                </Button>
              ) : null,
          },
        ]}
      />
      {pushes.data ? <Pagination page={page} pageSize={25} total={pushes.data.total} onChange={setPage} /> : null}
    </Card>
  );
}

/* ───────── Bookings received (channel manager → us) ───────── */

function EventPayload({ id, onClose }: { id: string | null; onClose: () => void }) {
  const event = useQuery({ queryKey: ['channel-events', 'one', id], queryFn: () => api<ChannelEventDTO & { payload: unknown }>(`/admin/channels/events/${id}`), enabled: !!id });
  return (
    <Modal open={!!id} onClose={onClose} title="Received booking" size="xl">
      <QueryState query={event}>
        {(e) => (
          <div className="space-y-4">
            <KeyValue
              items={[
                ['Event ID', <span key="i" className="font-mono">{e.eventId}</span>],
                ['Type', humanize(e.type)],
                ['Reservation', e.otaReservationId],
                ['Status', humanize(e.status)],
                ['Attempts', e.attempts],
                ['Received', fmtDateTime(e.receivedAt)],
                ...(e.error ? ([['Problem', <span key="e" className="text-rose-600">{e.error}</span>]] as [string, ReactNode][]) : []),
              ]}
            />
            <pre className="max-h-[50vh] overflow-auto rounded-lg bg-slate-900 p-3 text-xs text-slate-100">{JSON.stringify(e.payload, null, 2)}</pre>
          </div>
        )}
      </QueryState>
    </Modal>
  );
}

function ReceivedTab({ conn, editable }: { conn: ChannelConnectionDTO; editable: boolean }) {
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [viewing, setViewing] = useState<string | null>(null);
  const events = useQuery({
    queryKey: ['channel-events', conn._id, status, page],
    queryFn: () => api<Paged<ChannelEventDTO>>('/admin/channels/events', { query: { connectionId: conn._id, status: status || undefined, page, pageSize: 25 } }),
    placeholderData: (p) => p,
  });
  const retry = useAction((id: string) => api<{ status: string; error?: string; bookingRef?: string }>(`/admin/channels/events/${id}/retry`, { method: 'POST' }), {
    success: (r) => (r.status === 'PROCESSED' ? `Booked${r.bookingRef ? ` → ${r.bookingRef}` : ''}` : `Still ${r.status.toLowerCase()}: ${r.error ?? ''}`),
    invalidate: [['channel-events'], ['channels'], ['bookings']],
  });
  const tone = { RECEIVED: 'sky', PROCESSED: 'emerald', FAILED: 'rose', IGNORED: 'gray' } as const;
  const label = { RECEIVED: 'Received', PROCESSED: 'Booked', FAILED: 'Needs attention', IGNORED: 'Ignored' } as const;
  return (
    <Card
      title="OTA bookings received"
      description="Each one is booked against the shared inventory. If no room is free it is flagged, never overbooked — free a room, then retry."
      bodyClassName="p-0"
      actions={
        <Select className="w-44" value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))} aria-label="Status">
          <option value="">All</option>
          {CHANNEL_EVENT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {label[s]}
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
        empty={{ title: 'No bookings received yet', description: `They appear here once ${conn.name} sends bookings to the webhook.` }}
        columns={[
          { key: 'at', header: 'Received', cell: (e) => <span className="whitespace-nowrap text-xs">{fmtDateTime(e.receivedAt)}</span> },
          { key: 'type', header: 'Change', cell: (e) => humanize(e.type.replace('RESERVATION_', '')) },
          { key: 'res', header: 'OTA reservation', cell: (e) => <span className="font-mono text-xs">{e.otaReservationId}</span> },
          { key: 'status', header: 'Status', cell: (e) => <Badge tone={tone[e.status]}>{label[e.status]}</Badge> },
          {
            key: 'result',
            header: 'Result',
            cell: (e) =>
              e.bookingId && e.status !== 'FAILED' ? (
                <Link to={`/bookings/${e.bookingId}`} className="font-mono text-xs font-medium text-indigo-600 hover:underline">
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
          {
            key: 'act',
            header: <span className="sr-only">Actions</span>,
            align: 'right',
            cell: (e) => (
              <span className="inline-flex gap-1">
                <Button size="sm" variant="ghost" onClick={() => setViewing(e._id)}>
                  Details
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

/* ───────── Activity log ───────── */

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
      title="Activity log"
      description="Every message sent and received, kept for 180 days."
      bodyClassName="p-0"
      actions={
        <>
          <Select className="w-48" value={operation} onChange={(e) => (setOperation(e.target.value), setPage(1))} aria-label="Operation">
            <option value="">All activity</option>
            {SYNC_OPERATIONS.map((o) => (
              <option key={o} value={o}>
                {humanize(o)}
              </option>
            ))}
          </Select>
          <Select className="w-36" value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))} aria-label="Result">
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
        empty={{ title: 'No activity yet' }}
        columns={[
          { key: 'at', header: 'When', cell: (l) => <span className="whitespace-nowrap text-xs">{fmtDateTime(l.startedAt)}</span> },
          { key: 'dir', header: 'Direction', cell: (l) => <Badge tone={l.direction === 'INBOUND' ? 'sky' : 'indigo'}>{l.direction === 'INBOUND' ? 'Received' : 'Sent'}</Badge> },
          { key: 'op', header: 'Activity', cell: (l) => humanize(l.operation) },
          { key: 'status', header: 'Result', cell: (l) => <Badge tone={tone[l.status]}>{humanize(l.status)}</Badge> },
          {
            key: 'sum',
            header: 'Detail',
            cell: (l) => (
              <span className="block max-w-md truncate text-xs text-slate-600" title={l.error ?? l.summary}>
                {l.error ? <span className="text-rose-600">{l.error}</span> : (l.summary ?? '—')}
              </span>
            ),
          },
          { key: 'ms', header: 'Time', align: 'right', cell: (l) => <span className="text-xs tabular text-slate-500">{l.durationMs != null ? `${l.durationMs} ms` : '—'}</span> },
        ]}
      />
      {logs.data ? <Pagination page={page} pageSize={25} total={logs.data.total} onChange={setPage} /> : null}
    </Card>
  );
}

/* ───────── Dialogs ───────── */

function SyncDialog({ conn, open, onClose }: { conn: ChannelConnectionDTO; open: boolean; onClose: () => void }) {
  const today = useToday();
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState('');
  const sync = useAction(() => api<{ days: number }>(`/admin/channels/${conn._id}/sync`, { method: 'POST', body: { from, ...(to ? { to } : {}) } }), {
    success: (r) => (r.days ? `Sent ${r.days} room-type nights to ${conn.name}` : 'Nothing to send (connection inactive, no mappings or sending switched off)'),
    invalidate: [['channels'], ['channel', conn._id], ['channel-logs']],
    onSuccess: onClose,
  });
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Send free rooms now"
      description="Normally sent automatically a few seconds after any booking, hold, block or price change."
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={Send} loading={sync.isPending} onClick={() => sync.mutate()}>
            Send now
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="From night">
          <Input type="date" value={from} min={today} onChange={(e) => e.target.value && setFrom(e.target.value)} />
        </Field>
        <Field label="To night" hint="Default: one year ahead">
          <Input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

/* ───────── Page ───────── */

export default function ChannelDetail() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const can = useCan();
  const [tab, setTab] = useState<Tab>('overview');
  const [syncOpen, setSyncOpen] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const conn = useQuery({ queryKey: ['channel', id], queryFn: () => api<ChannelConnectionDTO>(`/admin/channels/${id}`), refetchInterval: 60_000 });
  const adapters = useQuery({ queryKey: ['channels', 'adapters'], queryFn: () => api<ChannelAdapterInfoDTO[]>('/admin/channels/adapters'), staleTime: 10 * 60_000 });
  const manage = can('channels:manage');

  const setStatus = useAction((status: 'ACTIVE' | 'PAUSED' | 'DRAFT') => api<ChannelConnectionDTO>(`/admin/channels/${id}/status`, { method: 'POST', body: { status } }), {
    success: (_c, s) => ({ ACTIVE: 'Connection activated — a full availability sync was scheduled', PAUSED: 'Connection paused', DRAFT: 'Connection moved back to setup' })[s],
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
  const shareUpcoming = useAction(() => api<{ queued: number }>(`/admin/channels/${id}/share-upcoming`, { method: 'POST' }), {
    success: (r) => (r.queued ? `Sharing ${r.queued} upcoming booking${r.queued > 1 ? 's' : ''} — see Bookings sent` : 'Every upcoming booking has already been shared'),
    invalidate: [['channel-pushes'], ['channel', id]],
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
  const attention = (c.stats?.failedPushes ?? 0) + (c.stats?.failedEvents ?? 0);

  return (
    <div>
      <Link to="/channels" className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-slate-900">
        <ArrowLeft className="h-4 w-4" /> Channel manager
      </Link>
      <PageHeader
        title={c.name}
        description={connectionSubtitle(c, adapter)}
        actions={
          manage && c.supported ? (
            <>
              <Button icon={RefreshCcw} loading={test.isPending} onClick={() => test.mutate()}>
                Test
              </Button>
              <Button icon={Send} onClick={() => setSyncOpen(true)} disabled={c.status !== 'ACTIVE'}>
                Sync now
              </Button>
              {c.status !== 'ACTIVE' ? (
                <Button variant="primary" icon={Play} loading={setStatus.isPending && setStatus.variables === 'ACTIVE'} onClick={() => setStatus.mutate('ACTIVE')}>
                  Activate
                </Button>
              ) : (
                <Button icon={Pause} loading={setStatus.isPending && setStatus.variables === 'PAUSED'} onClick={() => setStatus.mutate('PAUSED')}>
                  Pause
                </Button>
              )}
              <MoreMenu
                actions={[
                  {
                    label: 'Share upcoming bookings',
                    icon: Share2,
                    disabled: c.status !== 'ACTIVE' || !c.settings.pushReservations,
                    onSelect: async () => {
                      if (
                        await confirmAction({
                          title: 'Share upcoming bookings?',
                          message: `Sends every current and future website / front-desk booking not yet shared to ${c.name}. Skip this if staff already entered those bookings in ${c.name} by hand — they would appear twice there.`,
                          confirmLabel: 'Share bookings',
                        })
                      )
                        shareUpcoming.mutate();
                    },
                  },
                  {
                    label: 'Rotate webhook secret',
                    icon: KeyRound,
                    hidden: !c.webhookUrl,
                    onSelect: async () => {
                      if (await confirmAction({ title: 'Rotate the webhook secret?', message: `The old secret stops working immediately; send the new one to ${c.name}.`, tone: 'danger', confirmLabel: 'Rotate' })) rotate.mutate();
                    },
                  },
                  { label: 'Back to setup', icon: Undo2, hidden: c.status !== 'PAUSED', onSelect: () => setStatus.mutate('DRAFT') },
                  {
                    label: 'Delete connection',
                    icon: Trash2,
                    tone: 'danger',
                    onSelect: async () => {
                      if (await confirmAction({ title: `Delete “${c.name}”?`, message: 'Only connections without bookings can be deleted; pause it otherwise.', tone: 'danger', confirmLabel: 'Delete' })) remove.mutate();
                    },
                  },
                ]}
              />
            </>
          ) : null
        }
      >
        <div className="mt-3 flex flex-wrap gap-1.5">
          <ConnectionStatusBadge status={c.status} />
          {c.health.consecutiveFailures ? <Badge tone="rose">{c.health.consecutiveFailures} failed in a row</Badge> : null}
          {attention ? <Badge tone="amber">{attention} need attention</Badge> : null}
        </div>
      </PageHeader>

      {!c.supported ? (
        <Notice tone="amber" className="mb-6">
          Direct {CHANNEL_LABELS[c.channel]} connections are no longer used: OTAs only connect through a channel manager. Manage this OTA in Stayflexi and delete this connection.
        </Notice>
      ) : null}
      {statusError ? (
        <Notice tone="rose" className="mb-4">
          {statusError}
        </Notice>
      ) : null}
      {c.health.lastError && c.health.consecutiveFailures ? (
        <Notice tone="rose" className="mb-6">
          Last error {c.health.lastErrorAt ? fmtRelative(c.health.lastErrorAt) : ''}: {c.health.lastError}
        </Notice>
      ) : null}

      {c.supported ? <SetupChecklist conn={c} adapter={adapter} /> : null}

      <Tabs
        className="mb-6"
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'overview', label: 'Overview' },
          { value: 'mappings', label: 'Room mapping', count: c.mappings.filter((m) => m.active).length },
          { value: 'sent', label: 'Bookings sent', ...(c.stats?.failedPushes ? { count: c.stats.failedPushes } : {}) },
          { value: 'received', label: 'OTA bookings received', ...(c.stats?.failedEvents ? { count: c.stats.failedEvents } : {}) },
          { value: 'logs', label: 'Activity log' },
        ]}
      />
      {tab === 'overview' ? (
        <div className="grid gap-6 xl:grid-cols-5">
          <div className="space-y-6 xl:col-span-3">
            <SettingsForm conn={c} adapter={adapter} editable={manage && c.supported} />
            <CredentialsForm conn={c} adapter={adapter} editable={manage && c.supported} />
          </div>
          <div className="space-y-6 xl:col-span-2">
            <SyncStatusCard conn={c} />
            <WebhookCard conn={c} />
            {adapter ? (
              <Card title="Getting API access">
                <p className="text-[13px] leading-relaxed text-slate-600">{adapter.accessNotes}</p>
              </Card>
            ) : null}
          </div>
        </div>
      ) : null}
      {tab === 'mappings' ? <MappingsEditor conn={c} adapter={adapter} editable={manage && c.supported} /> : null}
      {tab === 'sent' ? <SentTab conn={c} editable={manage} /> : null}
      {tab === 'received' ? <ReceivedTab conn={c} editable={manage} /> : null}
      {tab === 'logs' ? <LogsTab conn={c} /> : null}
      <SyncDialog conn={c} open={syncOpen} onClose={() => setSyncOpen(false)} />
      <SecretReveal secret={secret} webhookUrl={c.webhookUrl} onClose={() => setSecret(null)} />
    </div>
  );
}
