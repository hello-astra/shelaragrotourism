import { useQuery } from '@tanstack/react-query';
import { BedDouble, CalendarX, Gauge, IndianRupee, Landmark, TrendingUp, Wallet } from 'lucide-react';
import { useState } from 'react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  CHANNEL_LABELS,
  type AnalyticsKpisDTO,
  type CategoryPerformanceDTO,
  type OccupancyPointDTO,
  type SourceBreakdownDTO,
  type TimeSeriesPointDTO,
} from '@hms/shared';
import { axisProps, CHART_COLORS, ChartFrame, gridProps, moneyTick, moneyTooltip, SERIES, tooltipProps } from '@/components/charts';
import { DateRange, presetRange, type RangePreset } from '@/components/domain';
import { DataTable } from '@/components/table';
import { Card, ErrorState, Loading, PageHeader, Segmented, StatCard } from '@/components/ui';
import { api } from '@/lib/api';
import { fmtDate, money, pct, SOURCE_LABEL, useToday } from '@/lib/format';

type Granularity = 'day' | 'week' | 'month' | 'year';

interface CollectionPoint {
  bucket: string;
  bank: number;
  cash: number;
  advance: number;
  final: number;
  refunds: number;
}

const bucketLabel = (b: string, g: Granularity) => (g === 'month' ? b : g === 'year' ? b : fmtDate(b).slice(0, 6));

export default function Analytics() {
  const today = useToday();
  const [range, setRange] = useState<{ from: string; to: string; preset: RangePreset }>(() => ({ ...presetRange('30d', today), preset: '30d' }));
  const [granularity, setGranularity] = useState<Granularity>('day');
  const q = { from: range.from, to: range.to };
  const key = ['analytics', range.from, range.to];

  const kpis = useQuery({ queryKey: [...key, 'kpis'], queryFn: () => api<AnalyticsKpisDTO>('/admin/analytics/kpis', { query: q }) });
  const revenue = useQuery({ queryKey: [...key, 'revenue', granularity], queryFn: () => api<TimeSeriesPointDTO[]>('/admin/analytics/revenue', { query: { ...q, granularity } }) });
  const occupancy = useQuery({ queryKey: [...key, 'occupancy'], queryFn: () => api<OccupancyPointDTO[]>('/admin/analytics/occupancy', { query: q }) });
  const sources = useQuery({ queryKey: [...key, 'sources'], queryFn: () => api<SourceBreakdownDTO[]>('/admin/analytics/sources', { query: q }) });
  const categories = useQuery({ queryKey: [...key, 'categories'], queryFn: () => api<CategoryPerformanceDTO[]>('/admin/analytics/categories', { query: q }) });
  const collections = useQuery({
    queryKey: [...key, 'collections', granularity === 'year' ? 'month' : granularity],
    queryFn: () => api<CollectionPoint[]>('/admin/analytics/collections', { query: { ...q, granularity: granularity === 'year' ? 'month' : granularity } }),
  });

  const directVsOta = (sources.data ?? []).reduce(
    (acc, s) => {
      const k = s.source === 'OTA' ? 'OTA' : s.source === 'LEGACY' ? 'Excel import' : 'Direct';
      acc[k] = (acc[k] ?? 0) + s.bookings;
      return acc;
    },
    {} as Record<string, number>,
  );

  return (
    <div>
      <PageHeader
        title="Analytics"
        description="Stay-night basis: every night counts in the period it is slept (industry convention for occupancy, ADR and RevPAR)"
        actions={<DateRange value={range} onChange={setRange} presets={['7d', 'month', 'lastMonth', '30d', '90d', 'year']} />}
      />

      {kpis.isPending ? (
        <Loading />
      ) : kpis.isError ? (
        <ErrorState error={kpis.error} onRetry={() => void kpis.refetch()} />
      ) : (
        <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
          <StatCard label="Occupancy" value={pct(kpis.data.occupancyPct)} hint={`${kpis.data.roomNightsSold} / ${kpis.data.roomNightsAvailable} room nights`} icon={Gauge} tone="sky" />
          <StatCard label="ADR" value={money(kpis.data.adr)} hint="Room revenue ÷ nights sold" icon={IndianRupee} tone="indigo" />
          <StatCard label="RevPAR" value={money(kpis.data.revpar)} hint="Room revenue ÷ nights available" icon={TrendingUp} tone="emerald" />
          <StatCard label="Room revenue" value={money(kpis.data.roomRevenue)} hint={`Total ${money(kpis.data.totalRevenue)}`} icon={IndianRupee} tone="emerald" />
          <StatCard label="Total RNS" value={kpis.data.roomNightsSold} icon={BedDouble} />
          <StatCard label="Cancellation rate" value={pct(kpis.data.cancellationRatePct)} hint={`${kpis.data.cancellations} of ${kpis.data.bookings} booked`} icon={CalendarX} tone="rose" />
          <StatCard label="Bank vs cash" value={money(kpis.data.bankCollections)} hint={`Cash ${money(kpis.data.cashCollections)}`} icon={Landmark} tone="indigo" />
          <StatCard label="Advance vs remaining" value={money(kpis.data.advanceCollections)} hint={`Remaining ${money(kpis.data.finalCollections)}`} icon={Wallet} tone="amber" />
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-2">
        <Card
          title="Revenue"
          actions={
            <Segmented
              value={granularity}
              onChange={setGranularity}
              options={[
                { value: 'day', label: 'Daily' },
                { value: 'week', label: 'Weekly' },
                { value: 'month', label: 'Monthly' },
                { value: 'year', label: 'Yearly' },
              ]}
            />
          }
        >
          {revenue.isPending ? (
            <Loading />
          ) : revenue.isError ? (
            <ErrorState error={revenue.error} onRetry={() => void revenue.refetch()} />
          ) : (
            <ChartFrame empty={!revenue.data.some((p) => p.totalRevenue)}>
              <ResponsiveContainer>
                <AreaChart data={revenue.data.map((p) => ({ ...p, label: bucketLabel(p.bucket, granularity) }))}>
                  <CartesianGrid {...gridProps} />
                  <XAxis dataKey="label" {...axisProps} minTickGap={16} />
                  <YAxis tickFormatter={moneyTick} {...axisProps} width={56} />
                  <Tooltip formatter={moneyTooltip} {...tooltipProps} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Area type="monotone" dataKey="totalRevenue" name="Total revenue" stroke={CHART_COLORS.indigoLight} fill={CHART_COLORS.indigoLight} fillOpacity={0.25} />
                  <Area type="monotone" dataKey="roomRevenue" name="Room revenue" stroke={CHART_COLORS.indigo} fill={CHART_COLORS.indigo} fillOpacity={0.15} />
                </AreaChart>
              </ResponsiveContainer>
            </ChartFrame>
          )}
        </Card>

        <Card title="Occupancy">
          {occupancy.isPending ? (
            <Loading />
          ) : occupancy.isError ? (
            <ErrorState error={occupancy.error} onRetry={() => void occupancy.refetch()} />
          ) : (
            <ChartFrame empty={!occupancy.data.length}>
              <ResponsiveContainer>
                <LineChart data={occupancy.data.map((p) => ({ ...p, label: fmtDate(p.date).slice(0, 6) }))}>
                  <CartesianGrid {...gridProps} />
                  <XAxis dataKey="label" {...axisProps} minTickGap={16} />
                  <YAxis domain={[0, 100]} tickFormatter={(v) => `${v}%`} {...axisProps} width={40} />
                  <Tooltip formatter={(v, name) => (name === 'Occupancy' ? `${v}%` : v)} {...tooltipProps} />
                  <Line type="monotone" dataKey="occupancyPct" name="Occupancy" stroke={CHART_COLORS.sky} strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </ChartFrame>
          )}
        </Card>

        <Card title="Booking sources" description="Bookings by arrival date in the period">
          {sources.isPending ? (
            <Loading />
          ) : sources.isError ? (
            <ErrorState error={sources.error} onRetry={() => void sources.refetch()} />
          ) : !sources.data.length ? (
            <p className="py-10 text-center text-sm text-slate-500">No bookings in this period.</p>
          ) : (
            <div className="grid gap-4 md:grid-cols-[200px_minmax(0,1fr)] xl:grid-cols-1 2xl:grid-cols-[200px_minmax(0,1fr)]">
              <div style={{ height: 200 }}>
                <ResponsiveContainer>
                  <PieChart>
                    <Pie data={Object.entries(directVsOta).map(([name, value]) => ({ name, value }))} dataKey="value" nameKey="name" innerRadius={50} outerRadius={78} paddingAngle={2}>
                      {Object.keys(directVsOta).map((k) => (
                        <Cell key={k} fill={k === 'OTA' ? CHART_COLORS.violet : k === 'Direct' ? CHART_COLORS.indigo : CHART_COLORS.slate} />
                      ))}
                    </Pie>
                    <Tooltip {...tooltipProps} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <DataTable
                dense
                rows={sources.data}
                rowKey={(s) => `${s.source}-${s.channel}`}
                columns={[
                  { key: 'src', header: 'Source', cell: (s) => (s.source === 'OTA' ? CHANNEL_LABELS[s.channel] : SOURCE_LABEL[s.source]) },
                  { key: 'b', header: 'Bookings', align: 'right', cell: (s) => <span className="tabular">{s.bookings}</span> },
                  { key: 'rn', header: 'Room nights', align: 'right', cell: (s) => <span className="tabular">{s.roomNights}</span> },
                  { key: 'rev', header: 'Revenue', align: 'right', cell: (s) => <span className="tabular">{money(s.revenue)}</span> },
                ]}
              />
            </div>
          )}
        </Card>

        <Card title="Collections" description="Bank vs cash, advance vs remaining (verified payments by date received)">
          {collections.isPending ? (
            <Loading />
          ) : collections.isError ? (
            <ErrorState error={collections.error} onRetry={() => void collections.refetch()} />
          ) : (
            <ChartFrame empty={!collections.data.some((c) => c.bank || c.cash)}>
              <ResponsiveContainer>
                <BarChart data={collections.data.map((c) => ({ ...c, label: bucketLabel(c.bucket, granularity === 'year' ? 'month' : granularity) }))}>
                  <CartesianGrid {...gridProps} />
                  <XAxis dataKey="label" {...axisProps} minTickGap={16} />
                  <YAxis tickFormatter={moneyTick} {...axisProps} width={56} />
                  <Tooltip formatter={moneyTooltip} {...tooltipProps} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="bank" name="Bank / UPI" stackId="m" fill={CHART_COLORS.indigo} />
                  <Bar dataKey="cash" name="Cash" stackId="m" fill={CHART_COLORS.amber} />
                  <Bar dataKey="refunds" name="Refunds" fill={CHART_COLORS.rose} />
                </BarChart>
              </ResponsiveContainer>
            </ChartFrame>
          )}
        </Card>
      </div>

      <Card title="Room category performance" className="mt-6" bodyClassName="p-0">
        {categories.isError ? (
          <ErrorState error={categories.error} onRetry={() => void categories.refetch()} />
        ) : (
          <DataTable
            rows={categories.data}
            loading={categories.isPending}
            rowKey={(c) => c.categoryId}
            empty={{ title: 'No categories' }}
            columns={[
              {
                key: 'name',
                header: 'Category',
                cell: (c, i) => (
                  <span className="inline-flex items-center gap-2 font-medium text-slate-900">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: SERIES[i % SERIES.length] }} />
                    {c.categoryName}
                  </span>
                ),
              },
              { key: 'rn', header: 'Room nights', align: 'right', cell: (c) => <span className="tabular">{c.roomNights}</span> },
              { key: 'occ', header: 'Occupancy', align: 'right', cell: (c) => <span className="tabular">{pct(c.occupancyPct)}</span> },
              { key: 'adr', header: 'ADR', align: 'right', cell: (c) => <span className="tabular">{money(c.adr)}</span> },
              { key: 'rev', header: 'Revenue', align: 'right', cell: (c) => <span className="tabular font-medium">{money(c.revenue)}</span> },
              { key: 'b', header: 'Bookings', align: 'right', cell: (c) => <span className="tabular">{c.bookings}</span> },
            ]}
          />
        )}
      </Card>
    </div>
  );
}
