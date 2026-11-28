import { useQuery } from '@tanstack/react-query';
import { Landmark, RotateCcw, Timer, Wallet } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { PAYMENT_METHODS, PAYMENT_STATUSES, type PaymentDTO, type SettingsDTO } from '@hms/shared';
import { DateRange, presetRange, TxnStatusBadge, type RangePreset } from '@/components/domain';
import { confirmAction, confirmDialog } from '@/components/overlay';
import { DataTable, Pagination } from '@/components/table';
import { Badge, Button, Card, cn, Input, PageHeader, Select, StatCard } from '@/components/ui';
import { api, type Paged } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, methodLabel, money, PAYMENT_STATUS, useToday } from '@/lib/format';
import { useDebounced } from '@/lib/hooks';
import { useAction } from '@/lib/query';

interface PaymentList extends Paged<PaymentDTO> {
  totals: { bank: number; cash: number; refunds: number; pendingVerification: number };
}

export default function Payments() {
  const can = useCan();
  const today = useToday();
  const [range, setRange] = useState<{ from: string; to: string; preset: RangePreset }>(() => ({ ...presetRange('month', today), preset: 'month' }));
  const [statuses, setStatuses] = useState<string[]>([]);
  const [method, setMethod] = useState('');
  const [type, setType] = useState('');
  const [collection, setCollection] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const q = useDebounced(search.trim(), 350);
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => api<SettingsDTO>('/admin/settings'), staleTime: 5 * 60_000 });

  const list = useQuery({
    queryKey: ['payments', range.from, range.to, statuses, method, type, collection, q, page, pageSize],
    queryFn: () =>
      api<PaymentList>('/admin/payments', {
        query: { from: range.from, to: range.to, status: statuses, method: method || undefined, type: type || undefined, collection: collection || undefined, q: q || undefined, page, pageSize },
      }),
    placeholderData: (prev) => prev,
  });

  const action = useAction(
    (v: { id: string; action: 'verify' | 'reject' | 'void'; reason?: string }) => api(`/admin/payments/${v.id}/${v.action}`, { method: 'POST', body: v.action === 'verify' ? undefined : { reason: v.reason } }),
    { success: (_d, v) => ({ verify: 'Payment verified', reject: 'Payment rejected', void: 'Entry voided' })[v.action], invalidate: [['payments'], ['booking'], ['bookings'], ['dashboard'], ['register']] },
  );

  const toggle = (s: string) => {
    setPage(1);
    setStatuses((list) => (list.includes(s) ? list.filter((x) => x !== s) : [...list, s]));
  };
  const cashLabel = settings.data?.finance.cashHolderLabel ?? 'cash holder';

  return (
    <div>
      <PageHeader
        title="Payments"
        description="All money received and refunded. Bank = UPI + bank transfers; cash is tracked separately."
        actions={<DateRange value={range} onChange={(v) => (setRange(v), setPage(1))} presets={['today', '7d', 'month', 'lastMonth', '30d', '90d', 'year']} />}
      />
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Bank / UPI (verified)" value={money(list.data?.totals.bank ?? 0)} icon={Landmark} tone="indigo" />
        <StatCard label={`Cash (with ${cashLabel})`} value={money(list.data?.totals.cash ?? 0)} icon={Wallet} tone="amber" />
        <StatCard label="Refunds" value={money(list.data?.totals.refunds ?? 0)} icon={RotateCcw} tone="violet" />
        <StatCard label="Awaiting verification" value={money(list.data?.totals.pendingVerification ?? 0)} icon={Timer} tone="rose" />
      </div>
      <Card bodyClassName="p-0">
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 p-3">
          <Input className="max-w-xs" placeholder="Booking ref, guest or UTR…" value={search} onChange={(e) => (setSearch(e.target.value), setPage(1))} aria-label="Search payments" />
          <div className="flex flex-wrap gap-1">
            {PAYMENT_STATUSES.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => toggle(s)}
                className={cn('rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset', statuses.includes(s) ? 'bg-indigo-600 text-white ring-indigo-600' : 'bg-white text-slate-600 ring-slate-300 hover:bg-slate-50')}
              >
                {PAYMENT_STATUS[s].label}
              </button>
            ))}
          </div>
          <Select className="w-36" value={method} onChange={(e) => (setMethod(e.target.value), setPage(1))} aria-label="Method">
            <option value="">All methods</option>
            {PAYMENT_METHODS.map((m) => (
              <option key={m} value={m}>
                {methodLabel(m)}
              </option>
            ))}
          </Select>
          <Select className="w-36" value={type} onChange={(e) => (setType(e.target.value), setPage(1))} aria-label="Type">
            <option value="">Payments & refunds</option>
            <option value="PAYMENT">Payments</option>
            <option value="REFUND">Refunds</option>
          </Select>
          <Select className="w-32" value={collection} onChange={(e) => (setCollection(e.target.value), setPage(1))} aria-label="Collection">
            <option value="">Bank & cash</option>
            <option value="BANK">Bank</option>
            <option value="CASH">Cash</option>
          </Select>
        </div>
        <DataTable
          rows={list.data?.items}
          loading={list.isFetching}
          error={list.isError ? list.error : undefined}
          onRetry={() => void list.refetch()}
          rowKey={(p) => p._id}
          empty={{ title: 'No payments in this period' }}
          rowClassName={(p) => (p.status === 'VOIDED' || p.status === 'REJECTED' ? 'opacity-60' : undefined)}
          columns={[
            { key: 'date', header: 'Date', cell: (p) => <span className="whitespace-nowrap">{fmtDate(p.paidOn)}</span> },
            {
              key: 'booking',
              header: 'Booking',
              cell: (p) => (
                <div>
                  <Link to={`/bookings/${p.bookingId}`} className="font-mono text-xs font-medium text-indigo-600 hover:underline">
                    {p.bookingRef}
                  </Link>
                  <span className="block text-xs text-slate-500">{p.guestName}</span>
                </div>
              ),
            },
            {
              key: 'type',
              header: 'Type',
              cell: (p) => (p.type === 'REFUND' ? <Badge tone="violet">Refund</Badge> : <span>{p.stage === 'ADVANCE' ? 'Advance' : 'Final'}{p.submittedByGuest ? ' (guest)' : ''}</span>),
            },
            { key: 'method', header: 'Method', cell: (p) => `${methodLabel(p.method)}` },
            { key: 'ref', header: 'Reference', cell: (p) => <span className="font-mono text-xs">{p.reference ?? '—'}</span> },
            { key: 'amount', header: 'Amount', align: 'right', cell: (p) => <span className={cn('tabular font-medium', p.type === 'REFUND' && 'text-violet-700')}>{p.type === 'REFUND' ? '− ' : ''}{money(p.amount)}</span> },
            { key: 'status', header: 'Status', cell: (p) => <TxnStatusBadge status={p.status} /> },
            { key: 'by', header: 'By', cell: (p) => <span className="text-xs text-slate-500">{p.recordedBy?.name ?? (p.submittedByGuest ? 'Guest' : '—')}</span> },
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
                          if (await confirmAction({ title: `Verify ${money(p.amount)}?`, message: `Confirm UTR ${p.reference ?? '—'} is on the bank statement.`, confirmLabel: 'Verify' }))
                            action.mutate({ id: p._id, action: 'verify' });
                        }}
                      >
                        Verify
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={async () => {
                          const r = await confirmDialog({ title: 'Reject this payment?', reasonLabel: 'Reason', reasonRequired: true, tone: 'danger', confirmLabel: 'Reject' });
                          if (r.ok) action.mutate({ id: p._id, action: 'reject', reason: r.reason });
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
                        const r = await confirmDialog({ title: `Void ${money(p.amount)}?`, message: 'The entry stays in the ledger as voided and stops counting.', reasonLabel: 'Reason', reasonRequired: true, tone: 'danger', confirmLabel: 'Void' });
                        if (r.ok) action.mutate({ id: p._id, action: 'void', reason: r.reason });
                      }}
                    >
                      Void
                    </Button>
                  ) : null}
                </span>
              ),
            },
          ]}
        />
        {list.data ? <Pagination page={page} pageSize={pageSize} total={list.data.total} onChange={setPage} onPageSizeChange={(s) => (setPageSize(s), setPage(1))} /> : null}
      </Card>
    </div>
  );
}
