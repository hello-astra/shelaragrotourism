import { useQuery } from '@tanstack/react-query';
import { Download, FileUp, Info } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { monthLabel, type FinancialSummaryDTO, type FinancialSummaryResponseDTO } from '@hms/shared';
import { axisProps, CHART_COLORS, ChartFrame, gridProps, moneyTick, moneyTooltip, tooltipProps } from '@/components/charts';
import { Button, Card, cn, Input, Notice, PageHeader, QueryState, Segmented, Tabs } from '@/components/ui';
import { api, download } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { money, useToday } from '@/lib/format';
import { toastError } from '@/lib/query';
import LegacyImport from './LegacyImport';

const BASIS_TEXT = {
  CHECK_IN: 'Each booking’s room nights and revenue count in the month the guest arrives — the same as the Excel sheet.',
  STAY_NIGHT: 'Each night counts in the month it is stayed (accrual), so a stay across a month-end is split between months.',
  BOOKING_PERIOD: 'Bank and cash collections are attributed to the booking’s arrival month (Excel behaviour).',
  PAYMENT_DATE: 'Bank and cash collections count in the month the money was received (cash-flow view).',
} as const;

function SummaryTable({ data }: { data: FinancialSummaryResponseDTO }) {
  const cash = data.cashHolderLabel;
  const cols: { key: keyof FinancialSummaryDTO; label: string; money?: boolean; strong?: boolean }[] = [
    { key: 'roomNights', label: 'Total No. of RNS', strong: true },
    { key: 'bankTotal', label: 'Amount in Bank (Advance + Remaining)', money: true, strong: true },
    { key: 'roomRevenue', label: 'Room Revenue', money: true, strong: true },
    { key: 'totalRevenue', label: 'Total Revenue', money: true, strong: true },
    { key: 'cash', label: `Balance with ${cash} (Cash)`, money: true, strong: true },
    { key: 'bankAdvance', label: 'Advance in bank', money: true },
    { key: 'bankFinal', label: 'Remaining in bank', money: true },
    { key: 'feeRevenue', label: 'Cancellation / no-show fees', money: true },
    { key: 'discounts', label: 'Discounts', money: true },
    { key: 'taxes', label: 'Taxes', money: true },
    { key: 'otaCommission', label: 'OTA commission', money: true },
    { key: 'netRevenue', label: 'Net revenue', money: true },
    { key: 'refunds', label: 'Refunds', money: true },
    { key: 'outstanding', label: 'Outstanding', money: true },
    { key: 'bookings', label: 'Bookings' },
    { key: 'directBookings', label: 'Direct' },
    { key: 'otaBookings', label: 'OTA' },
    { key: 'cancelledBookings', label: 'Cancelled' },
  ];
  const fmt = (m: FinancialSummaryDTO, c: (typeof cols)[number]) => (c.money ? money(m[c.key] as number) : String(m[c.key]));
  return (
    <div className="overflow-x-auto scrollbar-thin">
      <table className="min-w-full border-separate border-spacing-0 text-xs">
        <thead>
          <tr>
            <th className="sticky left-0 z-10 border-b border-slate-300 bg-slate-100 px-3 py-2 text-left font-semibold uppercase tracking-wide text-slate-600">Month</th>
            {cols.map((c) => (
              <th key={c.key} className={cn('border-b border-slate-300 bg-slate-100 px-3 py-2 text-right font-semibold uppercase tracking-wide', c.strong ? 'text-slate-800' : 'text-slate-500')}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.months.map((m) => (
            <tr key={m.period} className="hover:bg-slate-50">
              <td className="sticky left-0 border-b border-slate-100 bg-white px-3 py-2 font-medium text-slate-900 whitespace-nowrap">{monthLabel(m.period)}</td>
              {cols.map((c) => (
                <td key={c.key} className={cn('border-b border-slate-100 px-3 py-2 text-right tabular whitespace-nowrap', c.strong ? 'font-medium text-slate-900' : 'text-slate-600')}>
                  {fmt(m, c)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="bg-slate-100 font-semibold text-slate-900">
            <td className="sticky left-0 bg-slate-100 px-3 py-2">Total</td>
            {cols.map((c) => (
              <td key={c.key} className="px-3 py-2 text-right tabular whitespace-nowrap">
                {fmt(data.totals, c)}
              </td>
            ))}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function MonthlySummary() {
  const can = useCan();
  const today = useToday();
  const [mode, setMode] = useState<'year' | 'range'>('year');
  const [year, setYear] = useState(Number(today.slice(0, 4)));
  const [fromMonth, setFromMonth] = useState(`${today.slice(0, 4)}-01`);
  const [toMonth, setToMonth] = useState(today.slice(0, 7));
  const [exporting, setExporting] = useState(false);
  const params = mode === 'year' ? { year } : { fromMonth, toMonth };
  const summary = useQuery({ queryKey: ['summary', params], queryFn: () => api<FinancialSummaryResponseDTO>('/admin/finance/summary', { query: params }), placeholderData: (p) => p });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            value={mode}
            onChange={setMode}
            options={[
              { value: 'year', label: 'Year' },
              { value: 'range', label: 'Month range' },
            ]}
          />
          {mode === 'year' ? (
            <Input type="number" className="w-28" value={year} min={2000} max={2100} onChange={(e) => setYear(Number(e.target.value))} aria-label="Year" />
          ) : (
            <>
              <Input type="month" className="w-40" value={fromMonth} onChange={(e) => e.target.value && setFromMonth(e.target.value)} aria-label="From month" />
              <span className="text-sm text-slate-400">to</span>
              <Input type="month" className="w-40" value={toMonth} min={fromMonth} onChange={(e) => e.target.value && setToMonth(e.target.value)} aria-label="To month" />
            </>
          )}
        </div>
        {can('finance:export') ? (
          <Button
            icon={Download}
            loading={exporting}
            onClick={async () => {
              setExporting(true);
              try {
                await download('/admin/finance/summary/export', params);
              } catch (err) {
                toastError(err);
              } finally {
                setExporting(false);
              }
            }}
          >
            Export Excel
          </Button>
        ) : null}
      </div>
      <QueryState query={summary}>
        {(data) => (
          <>
            <Notice tone="indigo" className="flex gap-2">
              <Info className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                <strong>How these figures are calculated.</strong> {BASIS_TEXT[data.basis.period]} {BASIS_TEXT[data.basis.collections]} Revenue comes from bookings and collections from
                payments, so they are never added together.{' '}
                {can('settings:manage') ? (
                  <Link to="/settings?section=finance" className="font-medium underline">
                    Change the rules
                  </Link>
                ) : null}
              </span>
            </Notice>
            <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
              {[
                ['Total No. of RNS', String(data.totals.roomNights)],
                ['Amount in Bank', money(data.totals.bankTotal)],
                ['Room Revenue', money(data.totals.roomRevenue)],
                ['Total Revenue', money(data.totals.totalRevenue)],
                [`Balance with ${data.cashHolderLabel}`, money(data.totals.cash)],
              ].map(([label, value]) => (
                <div key={label} className="rounded-lg border border-slate-200 bg-white p-4">
                  <p className="text-xs font-medium text-slate-500">{label}</p>
                  <p className="mt-1 text-lg font-semibold text-slate-900 tabular">{value}</p>
                </div>
              ))}
            </div>
            <Card title="Revenue and collections by month">
              <ChartFrame empty={!data.months.some((m) => m.totalRevenue || m.bankTotal || m.cash)}>
                <ResponsiveContainer>
                  <BarChart data={data.months.map((m) => ({ ...m, label: monthLabel(m.period).replace(/ \d{4}$/, '') }))}>
                    <CartesianGrid {...gridProps} />
                    <XAxis dataKey="label" {...axisProps} />
                    <YAxis tickFormatter={moneyTick} {...axisProps} width={56} />
                    <Tooltip formatter={moneyTooltip} {...tooltipProps} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="roomRevenue" name="Room revenue" fill={CHART_COLORS.indigo} radius={[3, 3, 0, 0]} />
                    <Bar dataKey="bankTotal" name="Bank" fill={CHART_COLORS.sky} radius={[3, 3, 0, 0]} />
                    <Bar dataKey="cash" name={`Cash (${data.cashHolderLabel})`} fill={CHART_COLORS.amber} radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </ChartFrame>
            </Card>
            <Card title="Monthly financial summary" bodyClassName="p-0">
              <SummaryTable data={data} />
            </Card>
          </>
        )}
      </QueryState>
    </div>
  );
}

export default function Reports() {
  const can = useCan();
  const [tab, setTab] = useState<'summary' | 'import'>('summary');
  return (
    <div>
      <PageHeader title="Financial reports" description="Monthly summary of room nights, revenue and collections, plus the Excel register import" />
      <Tabs
        className="mb-6"
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'summary', label: 'Monthly summary' },
          ...(can('finance:import') ? [{ value: 'import' as const, label: <span className="inline-flex items-center gap-1.5"><FileUp className="h-4 w-4" />Import Excel register</span> }] : []),
        ]}
      />
      {tab === 'summary' ? <MonthlySummary /> : <LegacyImport />}
    </div>
  );
}
