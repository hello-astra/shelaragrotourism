import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft,
  BedDouble,
  CalendarRange,
  ChevronDown,
  ChevronRight,
  LogIn,
  LogOut,
  MoreHorizontal,
  Pencil,
  Plus,
  Printer,
  RotateCcw,
  UserX,
  XCircle,
} from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import {
  CHANNEL_LABELS,
  type AuditLogDTO,
  type BookingDTO,
  type BookingRoomDTO,
  type CancellationPreviewDTO,
  type GuaranteeStateDTO,
  type PaymentDTO,
  type SettingsDTO,
} from '@hms/shared';
import { BookingStatusBadge, PaymentStatusBadge, SourceBadge, TxnStatusBadge } from '@/components/domain';
import { confirmAction, confirmDialog, MoreMenu } from '@/components/overlay';
import { PriceBreakdown } from '@/components/QuoteSummary';
import { DataTable } from '@/components/table';
import { Badge, Button, Card, cn, EmptyState, KeyValue, Notice, PageHeader, QueryState, Textarea } from '@/components/ui';
import { BookingChannelSync } from '@/pages/channels/BookingSync';
import { api } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, fmtDateTime, fmtRelative, humanize, methodLabel, money, useToday } from '@/lib/format';
import { useAction } from '@/lib/query';
import {
  AddRoomDialog,
  AssignRoomDialog,
  CancelDialog,
  ChangeDatesDialog,
  DecisionDialog,
  GuestDialog,
  NoShowDialog,
  OccupancyDialog,
  PaymentDialog,
  PricingDialog,
  type ModResult,
} from './BookingDialogs';

interface Detail {
  booking: BookingDTO;
  payments: PaymentDTO[];
  audit: AuditLogDTO[];
  cancellationPreview: CancellationPreviewDTO;
  policyFee: { feePercent: number; fee: number; daysBefore: number };
  /** No-show protection of a website booking (null for staff / OTA bookings). */
  guaranteeState: GuaranteeStateDTO | null;
  /** No-shows on record for this guest's phone or email (this booking included). */
  guestHistory: { noShows: number };
}

const RELEASE_REASON: Record<NonNullable<NonNullable<BookingDTO['guarantee']>['released']>, string> = {
  ADVANCE_UNPAID: 'the UPI advance was not paid in time',
  NOT_RECONFIRMED: 'the guest did not reconfirm in time',
  NOT_ARRIVED: 'the guest had not checked in by the release time on arrival day',
};

const SECURED_BY: Record<NonNullable<NonNullable<BookingDTO['guarantee']>['securedBy']>, string> = {
  PAYMENT: 'Advance received',
  GUEST: 'Guest confirmed',
  STAFF: 'Staff confirmed',
};

/** Staff-facing summary of what keeps (or releases) a website booking. */
function GuaranteeNotice({ booking: b, state, canHold, holding, onHold }: { booking: BookingDTO; state: GuaranteeStateDTO | null; canHold: boolean; holding: boolean; onHold: (hold: boolean) => void }) {
  const g = b.guarantee;
  if (!g || !state || !['PENDING', 'CONFIRMED'].includes(b.status)) return null;
  const lines: string[] = [];
  if (state.action === 'PAY_ADVANCE') {
    lines.push(`Awaiting UPI advance of ${money(state.advanceOutstanding)}${state.deadline ? ` — released automatically at ${fmtDateTime(state.deadline)} if unpaid` : ''}.`);
  } else if (state.action === 'AWAIT_VERIFICATION') {
    lines.push('Advance reference submitted — verify the payment below to confirm the booking.');
  } else if (state.action === 'WAIT_TO_RECONFIRM' || state.action === 'RECONFIRM') {
    lines.push(
      `Pay at hotel: guest ${state.action === 'RECONFIRM' ? 'has been' : 'will be'} asked to reconfirm from ${fmtDateTime(state.reconfirmFrom)}${state.deadline ? `; released at ${fmtDateTime(state.deadline)} if not` : ''}.`,
    );
  }
  if (state.arrivalReleaseAt) lines.push(`Unpaid pay-at-hotel: becomes a no-show if not checked in by ${fmtDateTime(state.arrivalReleaseAt)} (arrival day).`);
  if (g.holdForArrival) lines.push(`Held for late arrival${g.holdForArrivalBy?.name ? ` by ${g.holdForArrivalBy.name}` : ''} — it will not be released automatically.`);
  // Holding matters only while an automatic release could still happen.
  const releasable = !!state.deadline || !!state.arrivalReleaseAt;
  if (!lines.length && !g.holdForArrival) return null;
  return (
    <Notice tone={g.holdForArrival ? 'sky' : 'amber'} className="flex flex-wrap items-center justify-between gap-3">
      <span className="space-y-0.5">
        {lines.map((l) => (
          <span key={l} className="block">
            {l}
          </span>
        ))}
      </span>
      {canHold && (g.holdForArrival || releasable) ? (
        <Button size="sm" loading={holding} onClick={() => onHold(!g.holdForArrival)}>
          {g.holdForArrival ? 'Stop holding' : 'Hold for late arrival'}
        </Button>
      ) : null}
    </Notice>
  );
}

function AuditEntry({ entry }: { entry: AuditLogDTO }) {
  const [open, setOpen] = useState(false);
  const changes = entry.changes ?? [];
  return (
    <li className="relative pl-6">
      <span className="absolute left-0 top-1.5 h-2.5 w-2.5 rounded-full border-2 border-indigo-400 bg-white" />
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm text-slate-800">{entry.summary}</p>
        <span className="text-xs text-slate-400" title={fmtDateTime(entry.at)}>
          {fmtRelative(entry.at)}
        </span>
      </div>
      <p className="text-xs text-slate-500">
        {entry.actor.name} · {humanize(entry.action.replace(/^\w+\./, ''))}
      </p>
      {changes.length ? (
        <>
          <button type="button" className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline" onClick={() => setOpen((o) => !o)}>
            {open ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
            {changes.length} field change{changes.length > 1 ? 's' : ''}
          </button>
          {open ? (
            <div className="mt-1 overflow-x-auto rounded-md bg-slate-50 p-2">
              <table className="text-xs">
                <tbody>
                  {changes.map((c, i) => (
                    <tr key={i} className="align-top">
                      <td className="pr-3 font-mono text-slate-500">{c.path}</td>
                      <td className="pr-3 text-rose-700 line-through">{formatValue(c.before)}</td>
                      <td className="text-emerald-700">{formatValue(c.after)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </>
      ) : null}
    </li>
  );
}

function formatValue(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'object') return JSON.stringify(v).slice(0, 160);
  return String(v);
}

export default function BookingDetail() {
  const { id = '' } = useParams();
  const can = useCan();
  const today = useToday();
  const detail = useQuery({ queryKey: ['booking', id], queryFn: () => api<Detail>(`/admin/bookings/${id}`) });
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => api<SettingsDTO>('/admin/settings'), staleTime: 5 * 60_000 });

  const [dialog, setDialog] = useState<'dates' | 'addRoom' | 'guest' | 'pricing' | 'cancel' | 'noShow' | null>(null);
  const [paymentMode, setPaymentMode] = useState<'PAYMENT' | 'REFUND' | null>(null);
  const [assignLine, setAssignLine] = useState<BookingRoomDTO | null>(null);
  const [occupancyLine, setOccupancyLine] = useState<BookingRoomDTO | null>(null);
  const [decision, setDecision] = useState<boolean | null>(null);
  const [remark, setRemark] = useState('');

  const invalidate = [['booking', id], ['bookings'], ['board'], ['dashboard'], ['register'], ['payments'], ['inventory']];
  const status = useAction(
    (action: 'confirm' | 'check-in' | 'check-out') => api<ModResult>(`/admin/bookings/${id}/status`, { method: 'POST', body: { action, expectedVersion: detail.data?.booking.version } }),
    { success: (_d, a) => ({ confirm: 'Booking confirmed', 'check-in': 'Guest checked in', 'check-out': 'Guest checked out' })[a], invalidate },
  );
  const removeRoom = useAction(
    (lineId: string) => api<ModResult>(`/admin/bookings/${id}/rooms/${lineId}`, { method: 'DELETE', query: { expectedVersion: detail.data?.booking.version } }),
    { success: 'Room removed', invalidate },
  );
  const paymentAction = useAction(
    (v: { paymentId: string; action: 'verify' | 'reject' | 'void'; reason?: string }) =>
      api(`/admin/payments/${v.paymentId}/${v.action}`, { method: 'POST', body: v.action === 'verify' ? undefined : { reason: v.reason } }),
    { success: (_d, v) => ({ verify: 'Payment verified', reject: 'Payment rejected', void: 'Payment voided' })[v.action], invalidate },
  );
  const holdForArrival = useAction(
    (hold: boolean) => api<ModResult>(`/admin/bookings/${id}/hold-for-arrival`, { method: 'POST', body: { hold, expectedVersion: detail.data?.booking.version } }),
    { success: (_d, hold) => (hold ? 'Room held for late arrival' : 'Automatic release re-enabled'), invalidate },
  );
  const addRemark = useAction(() => api(`/admin/bookings/${id}/remarks`, { method: 'POST', body: { text: remark.trim() } }), {
    success: 'Remark added',
    invalidate: [['booking', id]],
    onSuccess: () => setRemark(''),
  });

  return (
    <QueryState query={detail}>
      {(d) => {
        const b = d.booking;
        const active = ['PENDING', 'CONFIRMED', 'CHECKED_IN'].includes(b.status);
        const modifiable = active && can('bookings:update');
        const canStatus = can('bookings:status');
        const arrived = today >= b.checkIn;
        const pendingRequest = b.cancellation?.requestStatus === 'REQUESTED';
        const pendingUpi = d.payments.filter((p) => p.status === 'PENDING_VERIFICATION');

        const runStatus = async (action: 'confirm' | 'check-in' | 'check-out') => {
          const copy = {
            confirm: { title: 'Confirm this booking?', message: 'The guest will be notified that the booking is confirmed.' },
            'check-in': { title: `Check in ${b.guest.name}?`, message: `Rooms: ${b.rooms.map((r) => r.roomNumber).join(', ')}` },
            'check-out': {
              title: `Check out ${b.guest.name}?`,
              message:
                today < b.checkOut
                  ? `Early departure: the stay will be shortened to end today and unused nights released. Balance due: ${money(b.finance.balanceDue)}.`
                  : `Balance due: ${money(b.finance.balanceDue)}.`,
            },
          }[action];
          if (await confirmAction({ ...copy, confirmLabel: humanize(action.replace('-', ' ')) })) status.mutate(action);
        };

        return (
          <div>
            <Link to="/bookings" className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-slate-900">
              <ArrowLeft className="h-4 w-4" /> Bookings
            </Link>
            <PageHeader
              title={
                <span className="flex flex-wrap items-center gap-2">
                  {b.guest.name}
                  <span className="font-mono text-sm font-medium text-slate-500">{b.ref}</span>
                </span>
              }
              description={`${fmtDate(b.checkIn, true)} → ${fmtDate(b.checkOut, true)} · ${b.nights} night${b.nights > 1 ? 's' : ''} · ${b.rooms.length} room${b.rooms.length > 1 ? 's' : ''} · ${b.adults} adult${b.adults > 1 ? 's' : ''}${b.children ? `, ${b.children} child${b.children > 1 ? 'ren' : ''}` : ''}`}
              actions={
                <>
                  {canStatus && b.status === 'PENDING' ? (
                    <Button variant="subtle" loading={status.isPending && status.variables === 'confirm'} onClick={() => runStatus('confirm')}>
                      Confirm
                    </Button>
                  ) : null}
                  {canStatus && (b.status === 'PENDING' || b.status === 'CONFIRMED') && arrived && today < b.checkOut ? (
                    <Button variant="primary" icon={LogIn} loading={status.isPending && status.variables === 'check-in'} onClick={() => runStatus('check-in')} disabled={b.needsRoomAssignment}>
                      Check in
                    </Button>
                  ) : null}
                  {canStatus && b.status === 'CHECKED_IN' ? (
                    <Button variant="primary" icon={LogOut} loading={status.isPending && status.variables === 'check-out'} onClick={() => runStatus('check-out')}>
                      Check out
                    </Button>
                  ) : null}
                  {can('bookings:cancel') && (b.status === 'PENDING' || b.status === 'CONFIRMED') ? (
                    <Button icon={XCircle} className="text-rose-600 hover:text-rose-700" onClick={() => setDialog('cancel')}>
                      Cancel
                    </Button>
                  ) : null}
                  <MoreMenu
                    actions={[
                      { label: 'Print invoice', icon: Printer, onSelect: () => window.open(`/bookings/${b._id}/invoice`, '_blank', 'noopener') },
                      { label: 'Mark as no-show', icon: UserX, hidden: !(canStatus && (b.status === 'PENDING' || b.status === 'CONFIRMED') && arrived), onSelect: () => setDialog('noShow') },
                    ]}
                  />
                </>
              }
            >
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <BookingStatusBadge status={b.status} />
                <PaymentStatusBadge status={b.finance.paymentStatus} />
                <SourceBadge source={b.source} channel={b.channel} />
                {b.channelRef?.otaReservationId ? <Badge tone="violet">OTA ref {b.channelRef.otaReservationId}</Badge> : null}
                {d.guestHistory?.noShows ? (
                  <Badge tone="rose">
                    {d.guestHistory.noShows} no-show{d.guestHistory.noShows > 1 ? 's' : ''} on record
                  </Badge>
                ) : null}
                {b.source === 'LEGACY' ? <Badge>Imported{b.legacy?.sheet ? ` · ${b.legacy.sheet}` : ''}{b.legacy?.srNo ? ` · Sr. ${b.legacy.srNo}` : ''}</Badge> : null}
              </div>
            </PageHeader>

            <div className="mb-6 space-y-3">
              {pendingRequest ? (
                <Notice tone="rose" className="flex flex-wrap items-center justify-between gap-3">
                  <span>
                    <strong>Cancellation requested</strong> {b.cancellation?.requestedAt ? fmtRelative(b.cancellation.requestedAt) : ''}: “{b.cancellation?.requestReason}” — policy fee {b.cancellation?.feePercent ?? 0}% (
                    {money(b.cancellation?.fee ?? 0)})
                  </span>
                  {can('bookings:cancel') ? (
                    <span className="flex gap-2">
                      <Button size="sm" onClick={() => setDecision(false)}>
                        Reject
                      </Button>
                      <Button size="sm" variant="danger" onClick={() => setDecision(true)}>
                        Approve
                      </Button>
                    </span>
                  ) : null}
                </Notice>
              ) : null}
              <GuaranteeNotice booking={b} state={d.guaranteeState} canHold={canStatus} holding={holdForArrival.isPending} onHold={(hold) => holdForArrival.mutate(hold)} />
              {b.guarantee?.released && (b.status === 'CANCELLED' || b.status === 'NO_SHOW') ? (
                <Notice tone="gray">Released automatically because {RELEASE_REASON[b.guarantee.released]}. No fee was charged.</Notice>
              ) : null}
              {b.needsRoomAssignment && active ? <Notice tone="amber">Some rooms are not assigned yet. Assign them below before check-in.</Notice> : null}
              {pendingUpi.length ? (
                <Notice tone="amber">
                  {pendingUpi.length} guest UPI payment{pendingUpi.length > 1 ? 's' : ''} ({money(pendingUpi.reduce((s, p) => s + p.amount, 0))}) waiting for verification against the bank statement.
                </Notice>
              ) : null}
              {b.status === 'CANCELLED' && b.cancellation ? (
                <Notice tone="gray">
                  Cancelled {fmtDateTime(b.cancellation.cancelledAt ?? b.cancelledAt)} by {b.cancellation.cancelledBy?.name ?? '—'}: {b.cancellation.reason ?? '—'} · fee {money(b.cancellation.fee ?? 0)}
                </Notice>
              ) : null}
            </div>

            <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
              <div className="space-y-6">
                <Card
                  title="Rooms"
                  actions={
                    <>
                      {modifiable ? (
                        <Button size="sm" icon={CalendarRange} onClick={() => setDialog('dates')}>
                          Change dates
                        </Button>
                      ) : null}
                      {modifiable ? (
                        <Button size="sm" icon={Plus} onClick={() => setDialog('addRoom')}>
                          Add room
                        </Button>
                      ) : null}
                    </>
                  }
                  bodyClassName="p-0"
                >
                  <DataTable
                    rows={b.rooms}
                    rowKey={(l) => l._id}
                    columns={[
                      {
                        key: 'cat',
                        header: 'Category',
                        cell: (l) => (
                          <span className="inline-flex items-center gap-2 font-medium text-slate-900">
                            <BedDouble className="h-4 w-4 text-slate-400" />
                            {l.categoryName}
                          </span>
                        ),
                      },
                      {
                        key: 'room',
                        header: 'Room',
                        cell: (l) =>
                          l.roomNumber ? (
                            <span className="font-semibold tabular">{l.roomNumber}</span>
                          ) : (
                            <Badge tone="amber">Not assigned</Badge>
                          ),
                      },
                      { key: 'guests', header: 'Guests', cell: (l) => `${l.adults}A${l.children ? ` + ${l.children}C` : ''}` },
                      {
                        key: 'rate',
                        header: 'Nightly rate',
                        align: 'right',
                        cell: (l) => {
                          const rates = [...new Set(l.nightly.map((n) => n.rate))];
                          return <span className="tabular">{rates.length === 1 ? money(rates[0]) : `${money(Math.min(...rates))}–${money(Math.max(...rates))}`}</span>;
                        },
                      },
                      { key: 'extra', header: 'Extras/night', align: 'right', cell: (l) => <span className="tabular text-slate-500">{l.extraGuestPerNight ? money(l.extraGuestPerNight) : '—'}</span> },
                      { key: 'total', header: 'Line total', align: 'right', cell: (l) => <span className="tabular font-medium">{money(l.lineTotal)}</span> },
                      {
                        key: 'actions',
                        header: <span className="sr-only">Actions</span>,
                        align: 'right',
                        cell: (l) =>
                          modifiable ? (
                            <span className="inline-flex gap-1">
                              <Button size="sm" variant="ghost" onClick={() => setAssignLine(l)}>
                                {l.roomNumber ? 'Move' : 'Assign'}
                              </Button>
                              <Button size="sm" variant="ghost" onClick={() => setOccupancyLine(l)}>
                                Guests
                              </Button>
                              {b.rooms.length > 1 && b.status !== 'CHECKED_IN' ? (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="text-rose-600"
                                  onClick={async () => {
                                    if (await confirmAction({ title: `Remove ${l.categoryName}${l.roomNumber ? ` (room ${l.roomNumber})` : ''}?`, message: 'Its nights are released and the total is recalculated.', tone: 'danger', confirmLabel: 'Remove room' }))
                                      removeRoom.mutate(l._id);
                                  }}
                                >
                                  Remove
                                </Button>
                              ) : null}
                            </span>
                          ) : null,
                      },
                    ]}
                  />
                </Card>

                <Card
                  title="Price"
                  actions={
                    can('bookings:update') && b.status !== 'CANCELLED' && b.status !== 'NO_SHOW' ? (
                      <Button size="sm" icon={Pencil} onClick={() => setDialog('pricing')}>
                        Adjust
                      </Button>
                    ) : null
                  }
                >
                  <PriceBreakdown
                    lines={b.rooms}
                    roomCharges={b.pricing.roomCharges}
                    extraGuestCharges={b.pricing.extraGuestCharges}
                    discounts={b.pricing.discounts}
                    taxes={b.pricing.taxes}
                    grandTotal={b.pricing.grandTotal}
                  />
                  {b.pricing.rateOverridden ? <p className="mt-2 text-xs text-slate-500">Rates were set manually or supplied by the channel.</p> : null}
                  {b.otaCommission?.amount ? (
                    <p className="mt-2 text-sm text-violet-700">
                      OTA commission {b.otaCommission.percent != null ? `${b.otaCommission.percent}% ` : ''}= {money(b.otaCommission.amount)} (reported separately from revenue)
                    </p>
                  ) : null}
                  {b.status === 'NO_SHOW' ? <p className="mt-2 text-sm text-rose-700">No-show fee charged: {money(b.noShowFee ?? 0)}</p> : null}
                </Card>

                <Card
                  title="Payments"
                  description="Every amount received or refunded. Only verified entries count."
                  actions={
                    <>
                      {can('payments:record') ? (
                        <Button size="sm" variant="primary" icon={Plus} onClick={() => setPaymentMode('PAYMENT')}>
                          Record payment
                        </Button>
                      ) : null}
                      {can('payments:refund') && b.finance.netPaid > 0 ? (
                        <Button size="sm" icon={RotateCcw} onClick={() => setPaymentMode('REFUND')}>
                          Refund
                        </Button>
                      ) : null}
                    </>
                  }
                  bodyClassName="p-0"
                >
                  <DataTable
                    rows={d.payments}
                    rowKey={(p) => p._id}
                    empty={{ title: 'No payments yet' }}
                    rowClassName={(p) => (p.status === 'VOIDED' || p.status === 'REJECTED' ? 'opacity-60' : undefined)}
                    columns={[
                      { key: 'date', header: 'Date', cell: (p) => <span className="whitespace-nowrap">{fmtDate(p.paidOn)}</span> },
                      {
                        key: 'type',
                        header: 'Type',
                        cell: (p) => (
                          <span className="whitespace-nowrap">
                            {p.type === 'REFUND' ? <Badge tone="violet">Refund</Badge> : p.stage === 'ADVANCE' ? 'Advance' : 'Final'}
                            {p.submittedByGuest ? <span className="ml-1 text-xs text-slate-500">(guest)</span> : null}
                          </span>
                        ),
                      },
                      { key: 'method', header: 'Method', cell: (p) => `${methodLabel(p.method)} · ${p.collection === 'CASH' ? 'Cash' : 'Bank'}` },
                      { key: 'ref', header: 'Reference', cell: (p) => <span className="font-mono text-xs">{p.reference ?? '—'}</span> },
                      { key: 'amount', header: 'Amount', align: 'right', cell: (p) => <span className={cn('tabular font-medium', p.type === 'REFUND' && 'text-violet-700')}>{p.type === 'REFUND' ? '− ' : ''}{money(p.amount)}</span> },
                      {
                        key: 'status',
                        header: 'Status',
                        cell: (p) => (
                          <div>
                            <TxnStatusBadge status={p.status} />
                            {p.voidReason ? <span className="block max-w-[12rem] truncate text-xs text-slate-500" title={p.voidReason}>{p.voidReason}</span> : null}
                          </div>
                        ),
                      },
                      { key: 'by', header: 'Recorded by', cell: (p) => <span className="text-xs text-slate-500">{p.recordedBy?.name ?? (p.submittedByGuest ? 'Guest' : '—')}</span> },
                      {
                        key: 'act',
                        header: <span className="sr-only">Actions</span>,
                        align: 'right',
                        cell: (p) => (
                          <span className="inline-flex gap-1">
                            {p.status === 'PENDING_VERIFICATION' && can('payments:verify') ? (
                              <>
                                <Button
                                  size="sm"
                                  variant="subtle"
                                  onClick={async () => {
                                    if (await confirmAction({ title: `Verify ${money(p.amount)}?`, message: `Confirm that UTR ${p.reference ?? '—'} appears on the bank statement.`, confirmLabel: 'Verify' }))
                                      paymentAction.mutate({ paymentId: p._id, action: 'verify' });
                                  }}
                                >
                                  Verify
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={async () => {
                                    const r = await confirmDialog({ title: 'Reject this payment?', message: 'Use this when the money did not arrive.', reasonLabel: 'Reason', reasonRequired: true, tone: 'danger', confirmLabel: 'Reject' });
                                    if (r.ok) paymentAction.mutate({ paymentId: p._id, action: 'reject', reason: r.reason });
                                  }}
                                >
                                  Reject
                                </Button>
                              </>
                            ) : null}
                            {p.status === 'VERIFIED' && can('payments:refund') ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="text-rose-600"
                                onClick={async () => {
                                  const r = await confirmDialog({
                                    title: `Void this ${p.type === 'REFUND' ? 'refund' : 'payment'} of ${money(p.amount)}?`,
                                    message: 'Voided entries stay in the ledger for audit but no longer count. Record the correct entry afterwards.',
                                    reasonLabel: 'Reason',
                                    reasonRequired: true,
                                    tone: 'danger',
                                    confirmLabel: 'Void',
                                  });
                                  if (r.ok) paymentAction.mutate({ paymentId: p._id, action: 'void', reason: r.reason });
                                }}
                              >
                                <MoreHorizontal className="h-4 w-4" />
                                Void
                              </Button>
                            ) : null}
                          </span>
                        ),
                      },
                    ]}
                  />
                </Card>

                <Card title="History">
                  {d.audit.length ? (
                    <ol className="space-y-4 border-l border-slate-200 pl-0">
                      {d.audit.map((a) => (
                        <AuditEntry key={a._id} entry={a} />
                      ))}
                    </ol>
                  ) : (
                    <EmptyState title="No history yet" />
                  )}
                </Card>
              </div>

              <div className="space-y-6">
                <Card title="Money">
                  <KeyValue
                    items={[
                      [b.status === 'CANCELLED' ? 'Cancellation fee' : b.status === 'NO_SHOW' ? 'No-show fee' : 'Booking total', money(b.finance.chargeable)],
                      ['Received (verified)', money(b.finance.paid)],
                      ['Refunded', money(b.finance.refunded)],
                      ['Advance in bank', money(b.finance.bankAdvance)],
                      ['Final amount in bank', money(b.finance.bankFinal)],
                      [`Cash (with ${settings.data?.finance.cashHolderLabel ?? 'cash holder'})`, money(b.finance.cashTotal)],
                      ['Awaiting verification', money(b.finance.pendingVerification)],
                    ]}
                  />
                  <div className="mt-3 flex items-center justify-between rounded-md bg-slate-50 px-3 py-2">
                    <span className="text-sm font-medium text-slate-700">{b.finance.refundDue ? 'Refund due' : 'Balance due'}</span>
                    <span className={cn('text-lg font-semibold tabular', b.finance.refundDue ? 'text-violet-700' : b.finance.balanceDue ? 'text-rose-600' : 'text-emerald-600')}>
                      {money(b.finance.refundDue || b.finance.balanceDue)}
                    </span>
                  </div>
                </Card>

                <Card
                  title="Guest"
                  actions={
                    can('bookings:update') ? (
                      <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setDialog('guest')}>
                        Edit
                      </Button>
                    ) : null
                  }
                >
                  <KeyValue
                    items={[
                      ['Name', b.guest.name],
                      ['Phone', <a key="p" href={`tel:${b.guest.phone}`} className="text-indigo-600 hover:underline">{b.guest.phone}</a>],
                      ['Email', b.guest.email ? <a key="e" href={`mailto:${b.guest.email}`} className="text-indigo-600 hover:underline">{b.guest.email}</a> : '—'],
                      ['City', b.guest.city ?? '—'],
                      ['Preferred payment', b.preferredPaymentMethod ? methodLabel(b.preferredPaymentMethod) : '—'],
                    ]}
                  />
                  {b.guest.address ? <p className="mt-2 text-sm text-slate-600">{b.guest.address}</p> : null}
                  {b.specialRequests ? (
                    <div className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
                      <span className="font-medium">Special requests:</span> {b.specialRequests}
                    </div>
                  ) : null}
                </Card>

                <Card title="Booking">
                  <KeyValue
                    items={[
                      ['Reference', <span key="r" className="font-mono">{b.ref}</span>],
                      ['Source', `${b.source === 'OTA' ? CHANNEL_LABELS[b.channel] : humanize(b.source)} · ${humanize(b.createdVia)}`],
                      ...(b.channelRef?.otaConfirmationCode ? ([['OTA confirmation', b.channelRef.otaConfirmationCode]] as [string, string][]) : []),
                      ...(b.guarantee
                        ? ([['Protection', b.guarantee.kind === 'ADVANCE' ? `Advance by UPI (${money(b.guarantee.advanceAmount)})` : 'Pay at hotel']] as [string, string][])
                        : []),
                      ...(b.guarantee?.phoneVerifiedAt ? ([['Mobile verified', fmtDateTime(b.guarantee.phoneVerifiedAt)]] as [string, string][]) : []),
                      ...(b.guarantee?.securedAt
                        ? ([['Secured', `${b.guarantee.securedBy ? SECURED_BY[b.guarantee.securedBy] : 'Secured'} · ${fmtDateTime(b.guarantee.securedAt)}`]] as [string, string][])
                        : []),
                      ['Created', fmtDateTime(b.createdAt)],
                      ['Created by', b.createdBy?.name ?? '—'],
                      ...(b.confirmedAt ? ([['Confirmed', fmtDateTime(b.confirmedAt)]] as [string, string][]) : []),
                      ...(b.checkedInAt ? ([['Checked in', fmtDateTime(b.checkedInAt)]] as [string, string][]) : []),
                      ...(b.checkedOutAt ? ([['Checked out', fmtDateTime(b.checkedOutAt)]] as [string, string][]) : []),
                      ['Room nights', b.roomNights],
                    ]}
                  />
                  {b.legacy?.remarks ? <p className="mt-2 text-xs text-slate-500">Excel remark: {b.legacy.remarks}</p> : null}
                </Card>

                <BookingChannelSync booking={b} />

                <Card title="Internal remarks">
                  {b.remarks.length ? (
                    <ul className="mb-3 space-y-2">
                      {[...b.remarks].reverse().map((r) => (
                        <li key={r._id} className="rounded-md bg-slate-50 px-3 py-2">
                          <p className="whitespace-pre-wrap text-sm text-slate-800">{r.text}</p>
                          <p className="mt-0.5 text-xs text-slate-500">
                            {r.by?.name ?? '—'} · {fmtRelative(r.at)}
                          </p>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mb-3 text-sm text-slate-500">No remarks yet.</p>
                  )}
                  {can('bookings:update') ? (
                    <div className="space-y-2">
                      <Textarea rows={2} placeholder="Add a note for the team…" value={remark} onChange={(e) => setRemark(e.target.value)} aria-label="New remark" />
                      <Button size="sm" disabled={!remark.trim()} loading={addRemark.isPending} onClick={() => addRemark.mutate()}>
                        Add remark
                      </Button>
                    </div>
                  ) : null}
                </Card>
              </div>
            </div>

            <ChangeDatesDialog booking={b} open={dialog === 'dates'} onClose={() => setDialog(null)} />
            <AddRoomDialog booking={b} open={dialog === 'addRoom'} onClose={() => setDialog(null)} />
            <GuestDialog booking={b} open={dialog === 'guest'} onClose={() => setDialog(null)} />
            <PricingDialog booking={b} open={dialog === 'pricing'} onClose={() => setDialog(null)} />
            <CancelDialog booking={b} open={dialog === 'cancel'} onClose={() => setDialog(null)} policyFee={d.policyFee} />
            <NoShowDialog booking={b} open={dialog === 'noShow'} onClose={() => setDialog(null)} defaultPercent={settings.data?.cancellation.noShowFeePercent ?? 100} />
            <AssignRoomDialog booking={b} line={assignLine} onClose={() => setAssignLine(null)} />
            <OccupancyDialog booking={b} line={occupancyLine} onClose={() => setOccupancyLine(null)} />
            <PaymentDialog booking={b} mode={paymentMode} onClose={() => setPaymentMode(null)} />
            <DecisionDialog booking={b} approve={decision} onClose={() => setDecision(null)} />
          </div>
        );
      }}
    </QueryState>
  );
}
