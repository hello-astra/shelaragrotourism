import { useQuery } from '@tanstack/react-query';
import { Download, Filter, Plus, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import {
  BOOKING_PAYMENT_STATUSES,
  BOOKING_SOURCES,
  BOOKING_STATUSES,
  CHANNEL_CODES,
  CHANNEL_LABELS,
  type BookingDTO,
} from '@hms/shared';
import { BookingStatusBadge, PaymentStatusBadge, SourceBadge } from '@/components/domain';
import { DataTable, Pagination } from '@/components/table';
import { Badge, Button, Card, Checkbox, cn, Input, PageHeader, Select } from '@/components/ui';
import { api, download, type Paged } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { BOOKING_PAYMENT_STATUS, BOOKING_STATUS, fmtDate, money, SOURCE_LABEL } from '@/lib/format';
import { toastError } from '@/lib/query';

type ListBooking = Pick<
  BookingDTO,
  '_id' | 'ref' | 'source' | 'channel' | 'channelRef' | 'guest' | 'checkIn' | 'checkOut' | 'nights' | 'adults' | 'children' | 'roomNights' | 'finance' | 'status' | 'needsRoomAssignment' | 'cancellation' | 'createdAt'
> & { rooms: { _id: string; categoryName: string; roomNumber?: string | null }[]; pricing: { grandTotal: number; discountTotal: number } };

interface ListResponse extends Paged<ListBooking> {
  totals: { chargeable: number; balanceDue: number; paid: number; roomNights: number };
}

const FILTER_KEYS = ['q', 'status', 'source', 'channel', 'paymentStatus', 'categoryId', 'dateField', 'from', 'to', 'needsAssignment', 'cancellationRequested', 'sort'] as const;

export default function BookingsList() {
  const can = useCan();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [showFilters, setShowFilters] = useState(() => FILTER_KEYS.some((k) => k !== 'q' && k !== 'sort' && params.get(k)));
  const [search, setSearch] = useState(params.get('q') ?? '');
  const [exporting, setExporting] = useState<string | null>(null);

  const page = Number(params.get('page') ?? 1);
  const pageSize = Number(params.get('pageSize') ?? 25);
  const sort = params.get('sort') ?? '-createdAt';
  const statuses = (params.get('status') ?? '').split(',').filter(Boolean);

  const query = useMemo(() => {
    const q: Record<string, string> = {};
    for (const key of FILTER_KEYS) {
      const v = params.get(key);
      if (v) q[key] = v;
    }
    return q;
  }, [params]);

  const update = (patch: Record<string, string | null>, resetPage = true) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === '') next.delete(k);
      else next.set(k, v);
    }
    if (resetPage) next.delete('page');
    setParams(next, { replace: true });
  };

  useEffect(() => setSearch(params.get('q') ?? ''), [params]);
  useEffect(() => {
    const t = setTimeout(() => {
      if ((params.get('q') ?? '') !== search.trim()) update({ q: search.trim() || null });
    }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const list = useQuery({
    queryKey: ['bookings', query, page, pageSize],
    queryFn: () => api<ListResponse>('/admin/bookings', { query: { ...query, page, pageSize } }),
    placeholderData: (prev) => prev,
  });
  const categories = useQuery({
    queryKey: ['categories-summary'],
    queryFn: () => api<{ _id: string; name: string }[]>('/admin/inventory/categories-summary'),
    staleTime: 5 * 60_000,
  });

  const toggleStatus = (s: string) => {
    const set = new Set(statuses);
    if (set.has(s)) set.delete(s);
    else set.add(s);
    update({ status: [...set].join(',') || null });
  };

  const activeFilters = FILTER_KEYS.filter((k) => k !== 'sort' && k !== 'q' && params.get(k)).length;

  const doExport = async (format: 'csv' | 'xlsx') => {
    setExporting(format);
    try {
      await download('/admin/bookings/export', { ...query, format });
    } catch (err) {
      toastError(err);
    } finally {
      setExporting(null);
    }
  };

  return (
    <div>
      <PageHeader
        title="Bookings"
        description="Every reservation from the website, the front desk, OTAs and the Excel import"
        actions={
          <>
            {can('bookings:export') ? (
              <>
                <Button icon={Download} loading={exporting === 'xlsx'} onClick={() => doExport('xlsx')}>
                  Excel
                </Button>
                <Button icon={Download} loading={exporting === 'csv'} onClick={() => doExport('csv')}>
                  CSV
                </Button>
              </>
            ) : null}
            {can('bookings:create') ? (
              <Link to="/bookings/new">
                <Button variant="primary" icon={Plus}>
                  New booking
                </Button>
              </Link>
            ) : null}
          </>
        }
      />

      <Card bodyClassName="p-0">
        <div className="space-y-3 border-b border-slate-200 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search ref, guest, phone, email, OTA id…" className="max-w-xs" aria-label="Search bookings" />
            <div className="flex flex-wrap gap-1">
              {BOOKING_STATUSES.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => toggleStatus(s)}
                  className={cn(
                    'rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset transition-colors',
                    statuses.includes(s) ? 'bg-indigo-600 text-white ring-indigo-600' : 'bg-white text-slate-600 ring-slate-300 hover:bg-slate-50',
                  )}
                >
                  {BOOKING_STATUS[s].label}
                </button>
              ))}
            </div>
            <Button size="sm" variant={showFilters ? 'subtle' : 'ghost'} icon={Filter} onClick={() => setShowFilters((s) => !s)}>
              Filters{activeFilters ? ` (${activeFilters})` : ''}
            </Button>
            {activeFilters || params.get('q') ? (
              <Button size="sm" variant="ghost" icon={X} onClick={() => setParams(new URLSearchParams(), { replace: true })}>
                Clear
              </Button>
            ) : null}
          </div>
          {showFilters ? (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
              <Select aria-label="Source" value={params.get('source') ?? ''} onChange={(e) => update({ source: e.target.value || null })}>
                <option value="">All sources</option>
                {BOOKING_SOURCES.map((s) => (
                  <option key={s} value={s}>
                    {SOURCE_LABEL[s]}
                  </option>
                ))}
              </Select>
              <Select aria-label="Channel" value={params.get('channel') ?? ''} onChange={(e) => update({ channel: e.target.value || null })}>
                <option value="">All channels</option>
                {CHANNEL_CODES.map((c) => (
                  <option key={c} value={c}>
                    {CHANNEL_LABELS[c]}
                  </option>
                ))}
              </Select>
              <Select aria-label="Payment status" value={params.get('paymentStatus') ?? ''} onChange={(e) => update({ paymentStatus: e.target.value || null })}>
                <option value="">Any payment status</option>
                {BOOKING_PAYMENT_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {BOOKING_PAYMENT_STATUS[s].label}
                  </option>
                ))}
              </Select>
              <Select aria-label="Room category" value={params.get('categoryId') ?? ''} onChange={(e) => update({ categoryId: e.target.value || null })}>
                <option value="">All categories</option>
                {categories.data?.map((c) => (
                  <option key={c._id} value={c._id}>
                    {c.name}
                  </option>
                ))}
              </Select>
              <Select aria-label="Date field" value={params.get('dateField') ?? 'checkIn'} onChange={(e) => update({ dateField: e.target.value })}>
                <option value="checkIn">Check-in date</option>
                <option value="checkOut">Check-out date</option>
                <option value="stay">In house during</option>
                <option value="createdAt">Booked on</option>
              </Select>
              <div className="flex items-center gap-1">
                <Input type="date" aria-label="From" value={params.get('from') ?? ''} onChange={(e) => update({ from: e.target.value || null })} />
                <Input type="date" aria-label="To" value={params.get('to') ?? ''} onChange={(e) => update({ to: e.target.value || null })} />
              </div>
              <Checkbox label="Needs room assignment" checked={params.get('needsAssignment') === 'true'} onChange={(e) => update({ needsAssignment: e.target.checked ? 'true' : null })} />
              <Checkbox
                label="Cancellation requested"
                checked={params.get('cancellationRequested') === 'true'}
                onChange={(e) => update({ cancellationRequested: e.target.checked ? 'true' : null })}
              />
            </div>
          ) : null}
        </div>

        <DataTable
          rows={list.data?.items}
          loading={list.isFetching}
          error={list.isError ? list.error : undefined}
          onRetry={() => void list.refetch()}
          rowKey={(r) => r._id}
          onRowClick={(r) => navigate(`/bookings/${r._id}`)}
          sort={sort}
          onSortChange={(s) => update({ sort: s }, false)}
          empty={{ title: 'No bookings match these filters', description: 'Try clearing a filter or widening the dates.' }}
          columns={[
            {
              key: 'ref',
              header: 'Booking',
              cell: (b) => (
                <div className="whitespace-nowrap">
                  <span className="font-mono text-xs font-medium text-slate-900">{b.ref}</span>
                  {b.channelRef?.otaReservationId ? <span className="block text-xs text-slate-500">{b.channelRef.otaReservationId}</span> : null}
                </div>
              ),
            },
            {
              key: 'guest',
              header: 'Guest',
              sortKey: 'guest',
              cell: (b) => (
                <div className="min-w-[10rem]">
                  <span className="font-medium text-slate-900">{b.guest.name}</span>
                  <span className="block text-xs text-slate-500">{b.guest.phone}</span>
                </div>
              ),
            },
            {
              key: 'stay',
              header: 'Stay',
              sortKey: 'checkIn',
              cell: (b) => (
                <div className="whitespace-nowrap">
                  {fmtDate(b.checkIn)} → {fmtDate(b.checkOut)}
                  <span className="block text-xs text-slate-500">
                    {b.nights} night{b.nights > 1 ? 's' : ''} · {b.adults + b.children} guest{b.adults + b.children > 1 ? 's' : ''}
                  </span>
                </div>
              ),
            },
            {
              key: 'rooms',
              header: 'Rooms',
              cell: (b) => (
                <div className="min-w-[8rem]">
                  {[...new Set(b.rooms.map((r) => r.categoryName))].join(', ')}
                  <span className="block text-xs text-slate-500">
                    {b.rooms.map((r) => r.roomNumber ?? '—').join(', ')}
                    {b.needsRoomAssignment ? (
                      <Badge tone="amber" className="ml-1">
                        Assign
                      </Badge>
                    ) : null}
                  </span>
                </div>
              ),
            },
            { key: 'source', header: 'Source', cell: (b) => <SourceBadge source={b.source} channel={b.channel} /> },
            {
              key: 'status',
              header: 'Status',
              cell: (b) => (
                <div className="flex flex-col items-start gap-1">
                  <BookingStatusBadge status={b.status} />
                  {b.cancellation?.requestStatus === 'REQUESTED' ? <Badge tone="rose">Cancel request</Badge> : null}
                </div>
              ),
            },
            { key: 'total', header: 'Total', align: 'right', cell: (b) => <span className="tabular">{money(b.finance.chargeable)}</span> },
            { key: 'paid', header: 'Paid', align: 'right', cell: (b) => <span className="tabular text-slate-600">{money(b.finance.netPaid)}</span> },
            {
              key: 'balance',
              header: 'Balance',
              align: 'right',
              sortKey: 'balance',
              cell: (b) => <span className={cn('tabular font-medium', b.finance.balanceDue ? 'text-rose-600' : 'text-slate-400')}>{money(b.finance.balanceDue)}</span>,
            },
            { key: 'pay', header: 'Payment', cell: (b) => <PaymentStatusBadge status={b.finance.paymentStatus} /> },
          ]}
          footer={
            list.data ? (
              <tr className="bg-slate-50 text-sm font-semibold text-slate-900">
                <td className="px-3 py-2" colSpan={6}>
                  Totals for all {list.data.total} matching bookings · {list.data.totals.roomNights} room nights
                </td>
                <td className="px-3 py-2 text-right tabular">{money(list.data.totals.chargeable)}</td>
                <td className="px-3 py-2 text-right tabular">{money(list.data.totals.paid)}</td>
                <td className="px-3 py-2 text-right tabular text-rose-600">{money(list.data.totals.balanceDue)}</td>
                <td />
              </tr>
            ) : null
          }
        />
        {list.data ? (
          <Pagination
            page={page}
            pageSize={pageSize}
            total={list.data.total}
            onChange={(p) => update({ page: String(p) }, false)}
            onPageSizeChange={(s) => update({ pageSize: String(s) })}
          />
        ) : null}
      </Card>
    </div>
  );
}
