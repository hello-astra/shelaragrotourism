import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Copy, Lock, Network, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { CHANNEL_CODES, CHANNEL_LABELS, type ChannelAdapterInfoDTO, type ChannelCode, type ChannelConnectionDTO } from '@hms/shared';
import { Modal } from '@/components/overlay';
import { DataTable } from '@/components/table';
import { Badge, Button, Card, EmptyState, Field, Input, Notice, PageHeader, QueryState, Select } from '@/components/ui';
import { api } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtRelative, money } from '@/lib/format';
import { useAction } from '@/lib/query';

export function ConnectionStatusBadge({ status }: { status: ChannelConnectionDTO['status'] }) {
  const tone = { DRAFT: 'gray', ACTIVE: 'emerald', PAUSED: 'amber', ERROR: 'rose' } as const;
  return <Badge tone={tone[status]}>{status === 'DRAFT' ? 'Draft' : status === 'ACTIVE' ? 'Active' : status === 'PAUSED' ? 'Paused' : 'Error'}</Badge>;
}

export function AvailabilityBadge({ availability }: { availability: ChannelAdapterInfoDTO['availability'] }) {
  return availability === 'AVAILABLE' ? (
    <Badge tone="emerald">
      <CheckCircle2 className="h-3 w-3" /> Available
    </Badge>
  ) : (
    <Badge tone="amber">
      <Lock className="h-3 w-3" /> Requires partner access
    </Badge>
  );
}

export function copy(text: string, label = 'Copied') {
  void navigator.clipboard.writeText(text).then(
    () => toast.success(label),
    () => toast.error('Copy failed — select the text and copy it manually'),
  );
}

export function SecretReveal({ secret, webhookUrl, onClose }: { secret: string | null; webhookUrl?: string; onClose: () => void }) {
  return (
    <Modal open={!!secret} onClose={onClose} title="Webhook secret" description="Shown once. Store it in the sending system now — it cannot be displayed again (you can rotate it later)." size="md" footer={<Button variant="primary" onClick={onClose}>I have stored it</Button>}>
      <div className="space-y-3">
        <Field label="Secret">
          <div className="flex gap-2">
            <Input readOnly value={secret ?? ''} className="font-mono text-xs" />
            <Button icon={Copy} onClick={() => copy(secret ?? '', 'Secret copied')}>
              Copy
            </Button>
          </div>
        </Field>
        {webhookUrl ? (
          <Field label="Webhook URL">
            <div className="flex gap-2">
              <Input readOnly value={webhookUrl} className="font-mono text-xs" />
              <Button icon={Copy} onClick={() => copy(webhookUrl, 'URL copied')}>
                Copy
              </Button>
            </div>
          </Field>
        ) : null}
      </div>
    </Modal>
  );
}

function CreateDialog({ open, onClose, adapters, initialChannel }: { open: boolean; onClose: () => void; adapters: ChannelAdapterInfoDTO[]; initialChannel: ChannelCode | null }) {
  const navigate = useNavigate();
  const [channel, setChannel] = useState<ChannelCode>('GENERIC_API');
  const [name, setName] = useState('');
  const [propertyCode, setPropertyCode] = useState('');
  const [sourceChannel, setSourceChannel] = useState<ChannelCode | ''>('');
  const [markup, setMarkup] = useState('0');
  const [revealed, setRevealed] = useState<{ secret: string; webhookUrl?: string; id: string } | null>(null);
  useEffect(() => {
    if (open) {
      const ch = initialChannel ?? 'GENERIC_API';
      setChannel(ch);
      setName(ch === 'GENERIC_API' ? 'Channel manager relay' : CHANNEL_LABELS[ch]);
      setPropertyCode('');
      setSourceChannel('');
      setMarkup('0');
    }
  }, [open, initialChannel]);
  const adapter = adapters.find((a) => a.channel === channel);
  const create = useAction(
    () =>
      api<{ connection: ChannelConnectionDTO; generatedSecret?: string }>('/admin/channels', {
        method: 'POST',
        body: {
          channel,
          name: name.trim(),
          propertyCode: propertyCode.trim() || undefined,
          settings: { rateAdjustmentPercent: Number(markup) || 0, ...(channel === 'GENERIC_API' && sourceChannel ? { defaultSourceChannel: sourceChannel } : {}) },
        },
      }),
    {
      success: 'Connection created as a draft',
      invalidate: [['channels']],
      onSuccess: (res) => {
        onClose();
        if (res.generatedSecret) setRevealed({ secret: res.generatedSecret, webhookUrl: res.connection.webhookUrl, id: res.connection._id });
        else navigate(`/channels/${res.connection._id}`);
      },
    },
  );
  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title="Add a channel connection"
        footer={
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" disabled={name.trim().length < 2} loading={create.isPending} onClick={() => create.mutate()}>
              Create draft
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Channel">
            <Select value={channel} onChange={(e) => setChannel(e.target.value as ChannelCode)}>
              {adapters.map((a) => (
                <option key={a.channel} value={a.channel}>
                  {a.displayName}
                  {a.availability === 'AVAILABLE' ? '' : ' — requires partner access'}
                </option>
              ))}
            </Select>
          </Field>
          {adapter && adapter.availability !== 'AVAILABLE' ? (
            <Notice tone="amber">
              This adapter cannot sync yet: {adapter.accessNotes} You can still create a draft to record the property code and room mappings.
            </Notice>
          ) : null}
          <Field label="Name">
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
          </Field>
          <Field label="Property code at the channel" hint="Optional">
            <Input value={propertyCode} onChange={(e) => setPropertyCode(e.target.value)} />
          </Field>
          <Field label="Rate adjustment for this channel (%)" hint="Pushed rates = website rate ± this percentage (e.g. 15 to cover commission)">
            <Input type="number" min={-50} max={100} value={markup} onChange={(e) => setMarkup(e.target.value)} />
          </Field>
          {channel === 'GENERIC_API' ? (
            <Field label="Attribute bookings to" hint="When the sender relays several OTAs and does not say which one">
              <Select value={sourceChannel} onChange={(e) => setSourceChannel(e.target.value as ChannelCode | '')}>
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
      </Modal>
      <SecretReveal
        secret={revealed?.secret ?? null}
        webhookUrl={revealed?.webhookUrl}
        onClose={() => {
          const id = revealed?.id;
          setRevealed(null);
          if (id) navigate(`/channels/${id}`);
        }}
      />
    </>
  );
}

export default function Channels() {
  const can = useCan();
  const navigate = useNavigate();
  const [creating, setCreating] = useState<{ channel: ChannelCode | null } | null>(null);
  const adapters = useQuery({ queryKey: ['channels', 'adapters'], queryFn: () => api<ChannelAdapterInfoDTO[]>('/admin/channels/adapters'), staleTime: 10 * 60_000 });
  const connections = useQuery({ queryKey: ['channels', 'connections'], queryFn: () => api<ChannelConnectionDTO[]>('/admin/channels'), refetchInterval: 60_000 });
  const manage = can('channels:manage');

  return (
    <div>
      <PageHeader
        title="Channels"
        description="Distribution to OTAs and channel managers. Every channel books against the same central inventory as the website."
        actions={
          manage ? (
            <Button variant="primary" icon={Plus} onClick={() => setCreating({ channel: null })} disabled={!adapters.data}>
              Add connection
            </Button>
          ) : null
        }
      />
      <Card title="Connections" bodyClassName="p-0" className="mb-6">
        <DataTable
          rows={connections.data}
          loading={connections.isPending}
          error={connections.isError ? connections.error : undefined}
          onRetry={() => void connections.refetch()}
          rowKey={(c) => c._id}
          onRowClick={(c) => navigate(`/channels/${c._id}`)}
          empty={{
            title: 'No connections yet',
            description: 'Start with the Generic API connection to relay reservations from your current channel manager, or record OTA bookings manually from New booking.',
          }}
          columns={[
            {
              key: 'name',
              header: 'Connection',
              cell: (c) => (
                <div>
                  <p className="font-medium text-slate-900">{c.name}</p>
                  <p className="text-xs text-slate-500">
                    {CHANNEL_LABELS[c.channel]}
                    {c.propertyCode ? ` · ${c.propertyCode}` : ''}
                  </p>
                </div>
              ),
            },
            { key: 'status', header: 'Status', cell: (c) => <ConnectionStatusBadge status={c.status} /> },
            {
              key: 'health',
              header: 'Health',
              cell: (c) =>
                c.health.consecutiveFailures ? (
                  <span className="text-xs text-rose-600" title={c.health.lastError}>
                    {c.health.consecutiveFailures} failure{c.health.consecutiveFailures > 1 ? 's' : ''} in a row
                  </span>
                ) : (
                  <span className="text-xs text-emerald-700">OK</span>
                ),
            },
            {
              key: 'sync',
              header: 'Last sync',
              cell: (c) => (
                <div className="text-xs text-slate-600">
                  <span className="block">ARI: {c.lastSync.availabilityAt ? fmtRelative(c.lastSync.availabilityAt) : 'never'}</span>
                  <span className="block">Reservations: {c.lastSync.reservationsAt ? fmtRelative(c.lastSync.reservationsAt) : 'never'}</span>
                </div>
              ),
            },
            { key: 'maps', header: 'Mapped rooms', align: 'right', cell: (c) => <span className="tabular">{c.mappings.filter((m) => m.active).length}</span> },
            {
              key: 'stats',
              header: 'Last 30 days',
              align: 'right',
              cell: (c) =>
                c.stats ? (
                  <div className="text-xs">
                    <span className="block tabular">
                      {c.stats.bookings30d} bookings · {money(c.stats.revenue30d)}
                    </span>
                    {c.stats.failedEvents ? <span className="text-rose-600">{c.stats.failedEvents} failed events</span> : null}
                  </div>
                ) : null,
            },
          ]}
        />
      </Card>

      <h2 className="mb-3 text-sm font-semibold text-slate-700">Integration adapters</h2>
      <QueryState query={adapters}>
        {(list) =>
          !list.length ? (
            <EmptyState title="No adapters registered" icon={Network} />
          ) : (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {list.map((a) => (
                <div key={a.channel} className="flex flex-col rounded-lg border border-slate-200 bg-white p-4">
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-semibold text-slate-900">{a.displayName}</p>
                    <AvailabilityBadge availability={a.availability} />
                  </div>
                  <p className="mt-2 text-sm text-slate-600">{a.description}</p>
                  <div className="mt-3 flex flex-wrap gap-1">
                    {a.capabilities.pushAvailability ? <Badge>Availability</Badge> : null}
                    {a.capabilities.pushRates ? <Badge>Rates</Badge> : null}
                    {a.capabilities.pushRestrictions ? <Badge>Restrictions</Badge> : null}
                    {a.capabilities.receiveReservations !== 'NONE' ? <Badge tone="indigo">Reservations ({a.capabilities.receiveReservations.toLowerCase()})</Badge> : null}
                  </div>
                  <details className="mt-3 text-xs text-slate-600">
                    <summary className="cursor-pointer font-medium text-slate-700">Access requirements</summary>
                    <p className="mt-1 leading-relaxed">{a.accessNotes}</p>
                  </details>
                  {manage ? (
                    <div className="mt-auto pt-4">
                      <Button size="sm" variant={a.availability === 'AVAILABLE' ? 'primary' : 'secondary'} onClick={() => setCreating({ channel: a.channel })}>
                        {a.availability === 'AVAILABLE' ? 'Connect' : 'Create draft'}
                      </Button>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          )
        }
      </QueryState>
      <CreateDialog open={!!creating} onClose={() => setCreating(null)} adapters={adapters.data ?? []} initialChannel={creating?.channel ?? null} />
    </div>
  );
}
