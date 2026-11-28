import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeftRight,
  ArrowRight,
  Check,
  ChevronRight,
  CircleSlash,
  Copy,
  ExternalLink,
  Globe,
  Info,
  LayoutTemplate,
  MonitorSmartphone,
  Plus,
  ShieldCheck,
  Store,
  Trash2,
} from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { toast } from 'sonner';
import {
  CHANNEL_LABELS,
  OTA_CHANNEL_CODES,
  type BookingEngineDisplay,
  type ChannelAdapterInfoDTO,
  type ChannelConnectionDTO,
  type ChannelManagerCode,
  type SettingsDTO,
  type WebsiteBookingMode,
} from '@hms/shared';
import { confirmAction, Modal } from '@/components/overlay';
import { Badge, Button, Card, cn, EmptyState, Field, Input, Loading, Notice, PageHeader, Segmented, Select, StatusDot } from '@/components/ui';
import { api } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtRelative } from '@/lib/format';
import { useAction } from '@/lib/query';

/* ───────── Shared bits (also used by the connection page) ───────── */

export function ConnectionStatusBadge({ status }: { status: ChannelConnectionDTO['status'] }) {
  const map = { DRAFT: ['gray', 'Setup'], ACTIVE: ['emerald', 'Active'], PAUSED: ['amber', 'Paused'], ERROR: ['rose', 'Error'] } as const;
  const [tone, label] = map[status];
  return (
    <Badge tone={tone}>
      <StatusDot tone={tone} />
      {label}
    </Badge>
  );
}

export function copy(text: string, label = 'Copied') {
  void navigator.clipboard.writeText(text).then(
    () => toast.success(label),
    () => toast.error('Copy failed — select the text and copy it manually'),
  );
}

export function CopyField({ label, value, mono = true }: { label: string; value: string; mono?: boolean }) {
  return (
    <Field label={label}>
      <div className="flex gap-2">
        <Input readOnly value={value} className={cn('flex-1', mono && 'font-mono text-xs')} onFocus={(e) => e.currentTarget.select()} />
        <Button icon={Copy} onClick={() => copy(value, `${label} copied`)}>
          Copy
        </Button>
      </div>
    </Field>
  );
}

export function SecretReveal({ secret, webhookUrl, onClose }: { secret: string | null; webhookUrl?: string; onClose: () => void }) {
  return (
    <Modal
      open={!!secret}
      onClose={onClose}
      title="Webhook secret"
      description="Shown once. Send it to Stayflexi together with the webhook URL so OTA bookings reach this system. You can rotate it later."
      size="md"
      footer={
        <Button variant="primary" onClick={onClose}>
          I have stored it
        </Button>
      }
    >
      <div className="space-y-4">
        <CopyField label="Secret" value={secret ?? ''} />
        {webhookUrl ? <CopyField label="Webhook URL" value={webhookUrl} /> : null}
      </div>
    </Modal>
  );
}

const OTAS_VIA_STAYFLEXI = ['MakeMyTrip', 'Goibibo', 'Booking.com', 'Agoda', 'Expedia', 'Airbnb', 'Cleartrip', 'EaseMyTrip', 'Yatra'];

/** "Stayflexi hotel ID 4821 · last activity 2 min ago" — the provider is named only when the connection is called something else. */
export function connectionSubtitle(c: ChannelConnectionDTO, adapter?: ChannelAdapterInfoDTO, last?: string): string {
  const provider = adapter?.displayName ?? CHANNEL_LABELS[c.channel];
  const parts = [
    provider.toLowerCase() !== c.name.toLowerCase() ? provider : null,
    c.propertyCode ? `${adapter?.propertyCodeLabel ?? 'Property code'} ${c.propertyCode}` : `${adapter?.propertyCodeLabel ?? 'Property code'} not added yet`,
    last ? `last activity ${fmtRelative(last)}` : null,
  ];
  return parts.filter(Boolean).join(' · ');
}

function lastActivity(c: ChannelConnectionDTO): string | undefined {
  return [c.lastSync.availabilityAt, c.lastSync.reservationsAt, c.lastSync.reservationPushedAt].filter((x): x is string => Boolean(x)).sort().at(-1);
}

/* ───────── How it works ───────── */

function FlowNode({ icon: Icon, title, children, accent }: { icon: typeof Globe; title: string; children: ReactNode; accent?: boolean }) {
  return (
    <div className={cn('flex min-w-0 flex-1 flex-col rounded-xl border p-4 lg:p-5', accent ? 'border-indigo-200 bg-gradient-to-b from-indigo-50 to-white' : 'border-slate-200 bg-white')}>
      <span className={cn('flex h-9 w-9 items-center justify-center rounded-lg', accent ? 'bg-indigo-600 text-white shadow-sm shadow-indigo-600/30' : 'bg-slate-100 text-slate-600')}>
        <Icon className="h-[18px] w-[18px]" aria-hidden />
      </span>
      <p className="mt-3 text-sm font-semibold text-slate-900">{title}</p>
      <div className="mt-1 text-[13px] leading-relaxed text-slate-500">{children}</div>
    </div>
  );
}

function FlowArrow({ forward, back }: { forward: string; back: string }) {
  return (
    <div className="flex shrink-0 flex-row items-center justify-center gap-3 self-center py-1 text-[11px] font-medium text-slate-500 lg:w-28 lg:flex-col lg:gap-1.5 lg:py-0">
      <span className="flex items-center gap-1 text-indigo-600">
        <span className="max-w-32 text-center leading-tight">{forward}</span>
        <ArrowRight className="h-3.5 w-3.5 shrink-0 rotate-90 lg:rotate-0" aria-hidden />
      </span>
      <span className="flex items-center gap-1 text-emerald-600">
        <ArrowRight className="h-3.5 w-3.5 shrink-0 -rotate-90 lg:rotate-180" aria-hidden />
        <span className="max-w-32 text-center leading-tight">{back}</span>
      </span>
    </div>
  );
}

function HowItWorks({ connectionName }: { connectionName: string }) {
  return (
    <Card title="How bookings stay in sync" description="One inventory. A room booked anywhere is closed everywhere — whether or not the guest has paid yet.">
      <div className="flex flex-col items-stretch gap-2 lg:flex-row">
        <FlowNode icon={Globe} title="Your website & front desk" accent>
          Guests book and pay here (UPI or at the hotel). Staff bookings too.
        </FlowNode>
        <FlowArrow forward="Bookings & free rooms" back="OTA bookings" />
        <FlowNode icon={ArrowLeftRight} title={connectionName}>
          Your channel manager. Holds the OTA connections and rates.
        </FlowNode>
        <FlowArrow forward="Availability" back="Reservations" />
        <FlowNode icon={Store} title="OTAs">
          <span className="flex flex-wrap gap-1 pt-0.5">
            {OTAS_VIA_STAYFLEXI.slice(0, 7).map((o) => (
              <span key={o} className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                {o}
              </span>
            ))}
            <span className="px-1 py-0.5 text-[11px] text-slate-400">+ more</span>
          </span>
        </FlowNode>
      </div>
    </Card>
  );
}

function WhatIsShared() {
  const shared = ['Room type and dates', 'Number of guests', 'Guest name and contact', 'Booking reference and status', 'Rooms still free each night'];
  const never = ['Payment method', 'Amounts paid or due', 'UPI / bank references'];
  return (
    <Card title="What Stayflexi receives" description="Booking details only. Payments stay on your website.">
      <ul className="space-y-2">
        {shared.map((s) => (
          <li key={s} className="flex items-center gap-2.5 text-sm text-slate-700">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-emerald-600 ring-1 ring-inset ring-emerald-200">
              <Check className="h-3 w-3" strokeWidth={3} aria-hidden />
            </span>
            {s}
          </li>
        ))}
      </ul>
      <div className="my-4 border-t border-dashed border-slate-200" />
      <ul className="space-y-2">
        {never.map((s) => (
          <li key={s} className="flex items-center gap-2.5 text-sm text-slate-500">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-50 text-slate-400 ring-1 ring-inset ring-slate-200">
              <CircleSlash className="h-3 w-3" aria-hidden />
            </span>
            {s} <span className="text-xs text-slate-400">— never shared</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/* ───────── Connection summary ───────── */

function Metric({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'rose' }) {
  return (
    <div className="min-w-0 rounded-lg bg-slate-50/80 px-3.5 py-3 ring-1 ring-inset ring-slate-100">
      <p className="text-xs font-medium leading-snug text-slate-500">{label}</p>
      <p className={cn('mt-1 truncate text-base font-semibold tabular', tone === 'rose' ? 'text-rose-600' : 'text-slate-900')}>{value}</p>
      {hint ? <p className="mt-0.5 truncate text-xs text-slate-500">{hint}</p> : null}
    </div>
  );
}

function ConnectionCard({ c, adapter }: { c: ChannelConnectionDTO; adapter?: ChannelAdapterInfoDTO }) {
  const navigate = useNavigate();
  const failing = c.status === 'ACTIVE' && c.health.consecutiveFailures > 0;
  const attention = (c.stats?.failedEvents ?? 0) + (c.stats?.failedPushes ?? 0);
  const last = lastActivity(c);
  return (
    <Card className="overflow-hidden" bodyClassName="p-0">
      <button type="button" onClick={() => navigate(`/channels/${c._id}`)} className="group flex w-full flex-wrap items-center gap-4 px-5 py-4 text-left transition-colors hover:bg-slate-50/60">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 text-base font-bold text-white shadow-sm shadow-indigo-600/30">
          {c.name.slice(0, 1).toUpperCase()}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-base font-semibold text-slate-900">{c.name}</span>
            <ConnectionStatusBadge status={c.status} />
            {failing ? <Badge tone="rose">Sync failing</Badge> : null}
          </span>
          <span className="mt-0.5 block text-[13px] text-slate-500">{connectionSubtitle(c, adapter, last)}</span>
        </span>
        <span className="inline-flex items-center gap-1 text-sm font-medium text-indigo-600">
          Manage <ChevronRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
        </span>
      </button>
      <div className="grid grid-cols-2 gap-3 border-t border-slate-100 px-5 py-4 lg:grid-cols-4">
        <Metric label="Availability sent" value={c.lastSync.availabilityAt ? fmtRelative(c.lastSync.availabilityAt) : 'Not yet'} hint={c.settings.pushAvailability ? 'Updates within seconds' : 'Switched off'} />
        <Metric
          label="Bookings shared (30 days)"
          value={c.stats?.pushed30d ?? 0}
          hint={c.stats?.failedPushes ? `${c.stats.failedPushes} need a retry` : c.settings.pushReservations ? 'Website & front desk' : 'Switched off'}
          tone={c.stats?.failedPushes ? 'rose' : undefined}
        />
        <Metric
          label="OTA bookings received (30 days)"
          value={c.stats?.bookings30d ?? 0}
          hint={c.stats?.failedEvents ? `${c.stats.failedEvents} need attention` : c.lastSync.reservationsAt ? `Last ${fmtRelative(c.lastSync.reservationsAt)}` : 'None yet'}
          tone={c.stats?.failedEvents ? 'rose' : undefined}
        />
        <Metric label="Room types mapped" value={c.mappings.filter((m) => m.active).length} hint={c.mappings.length ? 'Categories ↔ Stayflexi' : 'Map rooms to activate'} />
      </div>
      {failing || attention ? (
        <div className="border-t border-rose-100 bg-rose-50/60 px-5 py-2.5 text-[13px] text-rose-700">
          {failing ? `Last error: ${c.health.lastError ?? 'unknown'}. ` : ''}
          {attention ? `${attention} item${attention > 1 ? 's' : ''} need attention — open the connection to retry.` : ''}
        </div>
      ) : c.status !== 'ACTIVE' ? (
        <div className="border-t border-amber-100 bg-amber-50/60 px-5 py-2.5 text-[13px] text-amber-800">Setup isn’t finished — open the connection to complete the checklist and activate it.</div>
      ) : null}
    </Card>
  );
}

function UnsupportedConnection({ c, manage }: { c: ChannelConnectionDTO; manage: boolean }) {
  const remove = useAction(() => api(`/admin/channels/${c._id}`, { method: 'DELETE' }), { success: 'Connection removed', invalidate: [['channels']] });
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-slate-300 bg-white px-4 py-3">
      <div className="min-w-0">
        <p className="text-sm font-medium text-slate-700">{c.name}</p>
        <p className="text-xs text-slate-500">Direct {CHANNEL_LABELS[c.channel]} connections are no longer used — this OTA is managed through Stayflexi.</p>
      </div>
      {manage ? (
        <Button
          size="sm"
          variant="ghost"
          className="text-rose-600"
          icon={Trash2}
          loading={remove.isPending}
          onClick={async () => {
            if (await confirmAction({ title: `Remove “${c.name}”?`, message: 'Bookings already recorded are kept.', tone: 'danger', confirmLabel: 'Remove' })) remove.mutate();
          }}
        >
          Remove
        </Button>
      ) : null}
    </div>
  );
}

/* ───────── Website booking engine ───────── */

function ModeOption({ selected, onSelect, icon: Icon, title, badge, children, disabled }: { selected: boolean; onSelect: () => void; icon: typeof Globe; title: string; badge?: ReactNode; children: ReactNode; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={disabled}
      onClick={onSelect}
      className={cn(
        'relative flex flex-1 flex-col rounded-xl border p-4 text-left transition-all disabled:cursor-not-allowed',
        selected ? 'border-indigo-500 bg-indigo-50/40 ring-1 ring-indigo-500' : 'border-slate-200 bg-white hover:border-slate-300',
      )}
    >
      <span className="flex items-start justify-between gap-3">
        <span className={cn('flex h-9 w-9 items-center justify-center rounded-lg', selected ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600')}>
          <Icon className="h-[18px] w-[18px]" aria-hidden />
        </span>
        <span className={cn('flex h-5 w-5 items-center justify-center rounded-full border-2', selected ? 'border-indigo-600 bg-indigo-600' : 'border-slate-300')}>
          {selected ? <span className="h-1.5 w-1.5 rounded-full bg-white" /> : null}
        </span>
      </span>
      <span className="mt-3 flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900">
        {title}
        {badge}
      </span>
      <span className="mt-1.5 text-[13px] leading-relaxed text-slate-600">{children}</span>
    </button>
  );
}

function BookingEngineCard({ editable }: { editable: boolean }) {
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => api<SettingsDTO>('/admin/settings'), staleTime: 5 * 60_000 });
  const current = settings.data?.channels;
  const [mode, setMode] = useState<WebsiteBookingMode>('NATIVE');
  const [url, setUrl] = useState('');
  const [display, setDisplay] = useState<BookingEngineDisplay>('EMBED');
  useEffect(() => {
    if (!current) return;
    setMode(current.websiteBookingMode ?? 'NATIVE');
    setUrl(current.bookingEngineUrl ?? '');
    setDisplay(current.bookingEngineDisplay ?? 'EMBED');
  }, [current]);
  const save = useAction(
    () => api('/admin/channels/booking-engine', { method: 'PUT', body: { websiteBookingMode: mode, bookingEngineUrl: url.trim(), bookingEngineDisplay: display } }),
    { success: mode === 'NATIVE' ? 'The website uses its own checkout' : 'The website now opens the Stayflexi booking engine', invalidate: [['settings']] },
  );
  if (settings.isPending) return <Loading />;
  const urlInvalid = mode === 'STAYFLEXI_EMBED' && !/^https:\/\/\S+$/i.test(url.trim());
  const dirty = !!current && (mode !== current.websiteBookingMode || url.trim() !== (current.bookingEngineUrl ?? '') || display !== current.bookingEngineDisplay);
  return (
    <Card
      title="How guests book on your website"
      description="Choose where website guests complete their booking."
      actions={
        editable ? (
          <Button size="sm" variant="primary" disabled={!dirty || urlInvalid} loading={save.isPending} onClick={() => save.mutate()}>
            Save choice
          </Button>
        ) : null
      }
    >
      <div role="radiogroup" aria-label="Website booking mode" className="flex flex-col gap-3 md:flex-row">
        <ModeOption selected={mode === 'NATIVE'} onSelect={() => setMode('NATIVE')} disabled={!editable} icon={MonitorSmartphone} title="Your website’s checkout" badge={<Badge tone="emerald">Recommended</Badge>}>
          Guests book on your site and pay by UPI or at the hotel — payments stay with you. Each booking is shared with Stayflexi (without payment details) so the room closes on every OTA.
        </ModeOption>
        <ModeOption selected={mode === 'STAYFLEXI_EMBED'} onSelect={() => setMode('STAYFLEXI_EMBED')} disabled={!editable} icon={LayoutTemplate} title="Stayflexi booking engine">
          Your website shows Stayflexi’s own booking engine, so website and OTA bookings live in one Stayflexi inventory — fastest to set up, nothing to sync for website bookings.
        </ModeOption>
      </div>
      {mode === 'STAYFLEXI_EMBED' ? (
        <div className="animate-in mt-4 space-y-4 rounded-xl bg-slate-50/80 p-4 ring-1 ring-inset ring-slate-200/70">
          <Notice tone="amber" className="flex gap-2">
            <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span>
              In this mode guests book <strong>and pay</strong> inside Stayflexi’s engine, using the payment options configured in Stayflexi. Your website’s UPI and pay-at-hotel checkout is not used. Bookings reach this system when Stayflexi sends them (connection below), or staff record them.
            </span>
          </Notice>
          <div className="grid gap-4 md:grid-cols-[1fr_auto]">
            <Field label="Stayflexi booking-engine link" hint="Copy it from your Stayflexi dashboard (Booking engine → share link)." error={url && urlInvalid ? 'Use the full https:// link' : undefined}>
              <Input value={url} onChange={(e) => setUrl(e.target.value)} disabled={!editable} placeholder="https://…stayflexi.com/?hotel_id=…" />
            </Field>
            <Field label="Show it">
              <div>
                <Segmented<BookingEngineDisplay>
                  value={display}
                  onChange={(v) => editable && setDisplay(v)}
                  options={[
                    { value: 'EMBED', label: 'Inside your website' },
                    { value: 'NEW_TAB', label: 'In a new tab' },
                  ]}
                />
              </div>
            </Field>
          </div>
          {url && !urlInvalid ? (
            <a href={url.trim()} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm font-medium text-indigo-600 hover:underline">
              Preview the booking engine <ExternalLink className="h-3.5 w-3.5" aria-hidden />
            </a>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}

/* ───────── Connect dialog ───────── */

function ConnectDialog({ open, onClose, adapters }: { open: boolean; onClose: () => void; adapters: ChannelAdapterInfoDTO[] }) {
  const navigate = useNavigate();
  const [channel, setChannel] = useState<ChannelManagerCode>('STAYFLEXI');
  const [name, setName] = useState('Stayflexi');
  const [propertyCode, setPropertyCode] = useState('');
  const [sourceChannel, setSourceChannel] = useState('');
  const [revealed, setRevealed] = useState<{ secret: string; webhookUrl?: string; id: string } | null>(null);
  useEffect(() => {
    if (open) {
      setChannel('STAYFLEXI');
      setName('Stayflexi');
      setPropertyCode('');
      setSourceChannel('');
    }
  }, [open]);
  const adapter = adapters.find((a) => a.channel === channel);
  const create = useAction(
    () =>
      api<{ connection: ChannelConnectionDTO; generatedSecret?: string }>('/admin/channels', {
        method: 'POST',
        body: { channel, name: name.trim(), propertyCode: propertyCode.trim() || undefined, ...(sourceChannel ? { settings: { defaultSourceChannel: sourceChannel } } : {}) },
      }),
    {
      success: 'Connection created — finish the setup checklist to activate it',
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
        title="Connect your channel manager"
        description="OTAs are reached through the channel manager — you don’t connect them one by one."
        footer={
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" disabled={name.trim().length < 2} loading={create.isPending} onClick={() => create.mutate()}>
              Create connection
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div role="radiogroup" aria-label="Channel manager" className="grid gap-2 sm:grid-cols-2">
            {adapters.map((a) => (
              <button
                key={a.channel}
                type="button"
                role="radio"
                aria-checked={channel === a.channel}
                onClick={() => {
                  setChannel(a.channel);
                  setName(a.channel === 'STAYFLEXI' ? 'Stayflexi' : 'Channel manager');
                }}
                className={cn(
                  'rounded-xl border p-3 text-left transition-all',
                  channel === a.channel ? 'border-indigo-500 bg-indigo-50/40 ring-1 ring-indigo-500' : 'border-slate-200 hover:border-slate-300',
                )}
              >
                <span className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  {a.displayName}
                  {a.channel === 'STAYFLEXI' ? <Badge tone="indigo">Your channel manager</Badge> : null}
                </span>
                <span className="mt-1 block text-xs leading-relaxed text-slate-500">{a.channel === 'STAYFLEXI' ? 'Two-way sync of bookings and availability.' : 'Any channel manager that implements the open API.'}</span>
              </button>
            ))}
          </div>
          <Field label="Name">
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
          </Field>
          <Field label={adapter?.propertyCodeLabel ?? 'Property code'} hint="You can add it later.">
            <Input value={propertyCode} onChange={(e) => setPropertyCode(e.target.value)} placeholder={channel === 'STAYFLEXI' ? 'From your Stayflexi dashboard' : ''} />
          </Field>
          {channel === 'GENERIC_API' ? (
            <Field label="Attribute bookings to" hint="When the channel manager does not say which OTA a booking came from">
              <Select value={sourceChannel} onChange={(e) => setSourceChannel(e.target.value)}>
                <option value="">The channel manager itself</option>
                {OTA_CHANNEL_CODES.map((c) => (
                  <option key={c} value={c}>
                    {CHANNEL_LABELS[c]}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
          {adapter ? <p className="text-xs leading-relaxed text-slate-500">{adapter.accessNotes}</p> : null}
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

/* ───────── Page ───────── */

export default function Channels() {
  const can = useCan();
  const [connecting, setConnecting] = useState(false);
  const adapters = useQuery({ queryKey: ['channels', 'adapters'], queryFn: () => api<ChannelAdapterInfoDTO[]>('/admin/channels/adapters'), staleTime: 10 * 60_000 });
  const connections = useQuery({ queryKey: ['channels', 'connections'], queryFn: () => api<ChannelConnectionDTO[]>('/admin/channels'), refetchInterval: 60_000 });
  const manage = can('channels:manage');
  const supported = (connections.data ?? []).filter((c) => c.supported);
  const legacy = (connections.data ?? []).filter((c) => !c.supported);
  const primaryName = supported[0]?.name ?? 'Stayflexi';

  return (
    <div>
      <PageHeader
        title="Channel manager"
        description="Your website, front desk and Stayflexi share one room inventory. OTA bookings arrive here automatically, and your bookings close the room on every OTA."
        actions={
          manage && !supported.length && !connections.isPending ? (
            <Button variant="primary" icon={Plus} onClick={() => setConnecting(true)} disabled={!adapters.data}>
              Connect Stayflexi
            </Button>
          ) : null
        }
      />

      <div className="space-y-6">
        {connections.isPending ? (
          <Loading />
        ) : connections.isError ? (
          <Notice tone="rose">Could not load the connection. {(connections.error as Error).message}</Notice>
        ) : supported.length ? (
          <div className="space-y-4">
            {supported.map((c) => (
              <ConnectionCard key={c._id} c={c} adapter={adapters.data?.find((a) => a.channel === c.channel)} />
            ))}
            {manage ? (
              <button type="button" onClick={() => setConnecting(true)} className="text-[13px] font-medium text-slate-500 hover:text-indigo-600">
                + Add another channel manager
              </button>
            ) : null}
          </div>
        ) : (
          <Card>
            <EmptyState
              icon={ArrowLeftRight}
              title="Stayflexi isn’t connected yet"
              description="Connect it to receive OTA bookings automatically and to close rooms on every OTA when guests book on your website or at the front desk. Until then, record OTA bookings from New booking."
              action={
                manage ? (
                  <Button variant="primary" icon={Plus} onClick={() => setConnecting(true)} disabled={!adapters.data}>
                    Connect Stayflexi
                  </Button>
                ) : null
              }
            />
          </Card>
        )}

        {legacy.length ? (
          <div className="space-y-2">
            {legacy.map((c) => (
              <UnsupportedConnection key={c._id} c={c} manage={manage} />
            ))}
          </div>
        ) : null}

        <HowItWorks connectionName={primaryName} />

        <div className="grid gap-6 xl:grid-cols-3">
          <WhatIsShared />
          <div className="xl:col-span-2">
            <BookingEngineCard editable={manage} />
          </div>
        </div>

        <p className="text-xs leading-relaxed text-slate-500">
          <ShieldCheck className="mr-1.5 inline h-4 w-4 -translate-y-px text-slate-400" aria-hidden />
          Changes to OTA bookings (dates, cancellations) are made on the OTA or in Stayflexi and arrive here automatically.{' '}
          <Link to="/bookings?source=OTA" className="whitespace-nowrap font-medium text-indigo-600 hover:underline">
            View OTA bookings
          </Link>
        </p>
      </div>
      <ConnectDialog open={connecting} onClose={() => setConnecting(false)} adapters={adapters.data ?? []} />
    </div>
  );
}
