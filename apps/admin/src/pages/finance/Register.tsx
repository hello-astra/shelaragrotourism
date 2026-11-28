import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Download } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { addDays, BOOKING_SOURCES, monthLabel, startOfMonth, startOfNextMonth, type RegisterResponseDTO } from '@hms/shared';
import { BookingStatusBadge, PaymentStatusBadge } from '@/components/domain';
import { Button, Card, Checkbox, cn, EmptyState, Input, PageHeader, QueryState, Segmented, Select } from '@/components/ui';
import { download } from '@/lib/api';
import { api } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, money, SOURCE_LABEL, sourceLabel, useToday } from '@/lib/format';
import { useDebounced } from '@/lib/hooks';
import { toastError } from '@/lib/query';

const shiftMonth = (month: string, delta: number) => (delta > 0 ? startOfNextMonth(`${month}-01`) : startOfMonth(addDays(`${month}-01`, -1))).slice(0, 7);

export default function Register() {
  const can = useCan();
  const today = useToday();
  const navigate = useNavigate();
  const [mode, setMode] = useState<'month' | 'range'>('month');
  const [month, setMonth] = useState(today.slice(0, 7));
  const [from, setFrom] = useState(startOfMonth(today));
  const [to, setTo] = useState(today);
  const [includeCancelled, setIncludeCancelled] = useState(false);
  const [source, setSource] = useState('');
  const [search, setSearch] = useState('');
  const [exporting, setExporting] = useState<string | null>(null);
  const q = useDebounced(search.trim(), 350);

  const params = {
    ...(mode === 'month' ? { month } : { from, to }),
    includeCancelled: includeCancelled ? 'true' : undefined,
    source: source || undefined,
    q: q || undefined,
  };
  const register = useQuery({ queryKey: ['register', params], queryFn: () => api<RegisterResponseDTO>('/admin/finance/register', { query: params }), placeholderData: (p) => p });

  const doExport = async (format: 'xlsx' | 'csv') => {
    setExporting(format);
    try {
      await download('/admin/finance/register/export', { ...params, format });
    } catch (err) {
      toastError(err);
    } finally {
      setExporting(null);
    }
  };

  const cashLabel = register.data?.cashHolderLabel ?? 'Kaka';
  const num = 'px-2 py-2 text-right tabular whitespace-nowrap';
  const head = 'sticky top-0 z-10 border-b border-slate-300 bg-slate-100 px-2 py-2 text-[11px] font-semibold uppercase tracking-wide text-slate-600';

  return (
    <div>
      <PageHeader
        title="Booking register"
        description="The Excel register, rebuilt from live bookings and payment transactions (rows by check-in date)"
        actions={
          can('finance:export') ? (
            <>
              <Button icon={Download} loading={exporting === 'xlsx'} onClick={() => doExport('xlsx')}>
                Excel
              </Button>
              <Button icon={Download} loading={exporting === 'csv'} onClick={() => doExport('csv')}>
                CSV
              </Button>
            </>
          ) : null
        }
      />
      <Card bodyClassName="p-0">
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 p-3">
          <Segmented
            value={mode}
            onChange={setMode}
            options={[
              { value: 'month', label: 'Month' },
              { value: 'range', label: 'Date range' },
            ]}
          />
          {mode === 'month' ? (
            <div className="flex items-center gap-1">
              <Button size="icon" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month">
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <Input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className="w-40" aria-label="Month" />
              <Button size="icon" onClick={() => setMonth(shiftMonth(month, 1))} aria-label="Next month">
                <ChevronRight className="h-4 w-4" />
              </Button>
              <span className="ml-2 text-sm font-medium text-slate-700">{monthLabel(month)}</span>
            </div>
          ) : (
            <div className="flex items-center gap-1">
              <Input type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} aria-label="From" className="w-auto" />
              <span className="text-sm text-slate-400">to</span>
              <Input type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} aria-label="To" className="w-auto" />
            </div>
          )}
          <Select className="w-40" value={source} onChange={(e) => setSource(e.target.value)} aria-label="Source">
            <option value="">All sources</option>
            {BOOKING_SOURCES.map((s) => (
              <option key={s} value={s}>
                {SOURCE_LABEL[s]}
              </option>
            ))}
          </Select>
          <Input className="max-w-56" placeholder="Search guest or ref…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search register" />
          <Checkbox label="Include cancelled" checked={includeCancelled} onChange={(e) => setIncludeCancelled(e.target.checked)} />
        </div>
        <QueryState query={register}>
          {(r) =>
            !r.rows.length ? (
              <EmptyState title="No bookings for this period" description="Bookings appear here by their check-in date." />
            ) : (
              <div className={cn('max-h-[70vh] overflow-auto scrollbar-thin', register.isFetching && 'opacity-70')}>
                <table className="min-w-full border-separate border-spacing-0 text-xs">
                  <thead>
                    <tr>
                      {['Sr. No.', 'Guest Name', 'Rate', 'Check In', 'Check Out', 'No. of Rooms', 'Nights', 'Total RNS', 'Total Amount', 'Advance Amount in Bank', 'Final Amount in Bank', `Balance Amount with ${cashLabel}`, 'Remarks / Discount', 'Ref', 'Source', 'Status', 'Payment', 'Outstanding'].map((h, i) => (
                        <th key={h} className={cn(head, i >= 2 && i <= 11 && i !== 3 && i !== 4 ? 'text-right' : 'text-left', i === 12 && 'min-w-[14rem]')}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {r.rows.map((row) => (
                      <tr key={row.bookingId} className="cursor-pointer hover:bg-indigo-50/40" onClick={() => navigate(`/bookings/${row.bookingId}`)}>
                        <td className="border-b border-slate-100 px-2 py-2 tabular text-slate-500">{row.srNo}</td>
                        <td className="whitespace-nowrap border-b border-slate-100 px-2 py-2 font-medium text-slate-900">{row.guestName}</td>
                        <td className={cn(num, 'border-b border-slate-100')}>{money(row.rate)}</td>
                        <td className="border-b border-slate-100 px-2 py-2 whitespace-nowrap">{fmtDate(row.checkIn)}</td>
                        <td className="border-b border-slate-100 px-2 py-2 whitespace-nowrap">{fmtDate(row.checkOut)}</td>
                        <td className={cn(num, 'border-b border-slate-100')}>{row.rooms}</td>
                        <td className={cn(num, 'border-b border-slate-100')}>{row.nights}</td>
                        <td className={cn(num, 'border-b border-slate-100 font-medium')}>{row.roomNights}</td>
                        <td className={cn(num, 'border-b border-slate-100 font-medium text-slate-900')}>{money(row.totalAmount)}</td>
                        <td className={cn(num, 'border-b border-slate-100')}>{row.bankAdvance ? money(row.bankAdvance) : '—'}</td>
                        <td className={cn(num, 'border-b border-slate-100')}>{row.bankFinal ? money(row.bankFinal) : '—'}</td>
                        <td className={cn(num, 'border-b border-slate-100')}>{row.cash ? money(row.cash) : '—'}</td>
                        <td className="max-w-[18rem] truncate border-b border-slate-100 px-2 py-2 text-slate-600" title={row.remarks}>
                          {row.remarks || '—'}
                        </td>
                        <td className="border-b border-slate-100 px-2 py-2 font-mono text-slate-500">{row.ref}</td>
                        <td className="border-b border-slate-100 px-2 py-2 whitespace-nowrap">{sourceLabel(row.source, row.channel)}</td>
                        <td className="border-b border-slate-100 px-2 py-2">
                          <BookingStatusBadge status={row.status} />
                        </td>
                        <td className="border-b border-slate-100 px-2 py-2">
                          <PaymentStatusBadge status={row.paymentStatus} />
                        </td>
                        <td className={cn(num, 'border-b border-slate-100', row.balanceDue ? 'font-medium text-rose-600' : 'text-slate-400')}>{money(row.balanceDue)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="sticky bottom-0 bg-slate-100 font-semibold text-slate-900">
                      <td className="px-2 py-2" colSpan={2}>
                        Total ({r.totals.bookings})
                      </td>
                      <td />
                      <td />
                      <td />
                      <td className={num}>{r.totals.rooms}</td>
                      <td />
                      <td className={num}>{r.totals.roomNights}</td>
                      <td className={num}>{money(r.totals.totalAmount)}</td>
                      <td className={num}>{money(r.totals.bankAdvance)}</td>
                      <td className={num}>{money(r.totals.bankFinal)}</td>
                      <td className={num}>{money(r.totals.cash)}</td>
                      <td className="px-2 py-2 text-slate-600">Discounts {money(r.totals.discount)}</td>
                      <td colSpan={4} className="px-2 py-2 text-right text-slate-600">
                        OTA commission {money(r.totals.otaCommission)} · refunded {money(r.totals.refunded)}
                      </td>
                      <td className={cn(num, 'text-rose-600')}>{money(r.totals.balanceDue)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )
          }
        </QueryState>
      </Card>
      <p className="mt-3 text-xs text-slate-500">
        Rate = average nightly room rate per room. Total RNS = rooms × nights. Total Amount is the chargeable amount (cancellation or no-show fee for those rows). Bank columns are verified UPI/bank
        payments split into advance (before check-in) and final; cash is shown separately.
      </p>
    </div>
  );
}
