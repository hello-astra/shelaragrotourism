import { useQuery } from '@tanstack/react-query';
import {
  ArrowDownRight,
  ArrowUpRight,
  BedDouble,
  CalendarCheck,
  CircleDollarSign,
  Clock,
  Globe,
  Landmark,
  Plus,
  ReceiptIndianRupee,
  Wallet,
  Wrench,
} from 'lucide-react';
import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { monthLabel, type DashboardOverviewDTO, type DashboardStayDTO } from '@hms/shared';
import { axisProps, CHART_COLORS, ChartFrame, gridProps, moneyTick, moneyTooltip, tooltipProps } from '@/components/charts';
import { BookingStatusBadge, DateRange, presetRange, type RangePreset } from '@/components/domain';
import { DataTable } from '@/components/table';
import { Button, Card, PageHeader, QueryState, StatCard } from '@/components/ui';
import { api } from '@/lib/api';
import { useCan, useCanAny } from '@/lib/auth';
import { fmtDate, fmtRelative, money, useToday } from '@/lib/format';
import { ALL_NAV_ITEMS } from '@/layout/nav';

function StayTable({ rows, empty }: { rows: DashboardStayDTO[]; empty: string }) {
  const navigate = useNavigate();
  return (
    <DataTable
      dense
      rows={rows}
      rowKey={(r) => r._id}
      onRowClick={(r) => navigate(`/bookings/${r._id}`)}
      empty={{ title: empty }}
      columns={[
        { key: 'guest', header: 'Guest', cell: (r) => <span className="font-medium text-slate-900">{r.guestName}</span> },
        { key: 'rooms', header: 'Rooms', cell: (r) => r.rooms },
        { key: 'status', header: 'Status', cell: (r) => <BookingStatusBadge status={r.status} /> },
        { key: 'due', header: 'Balance', align: 'right', cell: (r) => <span className={r.balanceDue ? 'font-medium text-rose-600' : 'text-slate-500'}>{money(r.balanceDue)}</span> },
      ]}
    />
  );
}

function RoomStatusBar({ k }: { k: DashboardOverviewDTO['kpis'] }) {
  const total = Math.max(1, k.totalRooms);
  const parts = [
    { label: 'Occupied', value: k.occupiedRooms, className: 'bg-sky-500' },
    { label: 'Reserved', value: k.reservedRooms, className: 'bg-indigo-400' },
    { label: 'Blocked', value: k.blockedRooms, className: 'bg-slate-400' },
    { label: 'Available', value: k.availableRooms, className: 'bg-emerald-400' },
  ];
  return (
    <div>
      <div className="flex h-3 overflow-hidden rounded-full bg-slate-100">
        {parts.map((p) => (p.value ? <div key={p.label} className={p.className} style={{ width: `${(p.value / total) * 100}%` }} title={`${p.label}: ${p.value}`} /> : null))}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-600">
        {parts.map((p) => (
          <span key={p.label} className="inline-flex items-center gap-1.5">
            <span className={`h-2 w-2 rounded-full ${p.className}`} />
            {p.label} <span className="font-semibold text-slate-900 tabular">{p.value}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

export default function Overview() {
  const can = useCan();
  const canAny = useCanAny();
  const today = useToday();
  const [range, setRange] = useState<{ from: string; to: string; preset: RangePreset }>(() => ({ ...presetRange('month', today), preset: 'month' }));
  const query = useQuery({
    queryKey: ['dashboard', range.from, range.to],
    queryFn: () => api<DashboardOverviewDTO>('/admin/dashboard', { query: { from: range.from, to: range.to } }),
    enabled: can('dashboard:view'),
    refetchInterval: 120_000,
  });

  if (!can('dashboard:view')) {
    const first = ALL_NAV_ITEMS.find((i) => i.to !== '/' && canAny(i.perms));
    return first ? <Navigate to={first.to} replace /> : <p className="py-20 text-center text-sm text-slate-500">Your role has no dashboard modules yet. Ask an administrator for access.</p>;
  }

  return (
    <div>
      <PageHeader
        title="Overview"
        description={`Today is ${fmtDate(today, true)}`}
        actions={
          <>
            <DateRange value={range} onChange={setRange} presets={['month', 'lastMonth', '30d', '90d', 'year']} />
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
      <QueryState query={query}>
        {(d) => {
          const k = d.kpis;
          const otaShare = k.otaBookings + k.directBookings ? Math.round((k.otaBookings / (k.otaBookings + k.directBookings)) * 100) : 0;
          return (
            <div className="space-y-6">
              <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
                <StatCard label="Arrivals today" value={k.arrivalsToday} icon={ArrowDownRight} tone="sky" />
                <StatCard label="Departures today" value={k.departuresToday} icon={ArrowUpRight} tone="amber" />
                <StatCard label="Occupied rooms" value={`${k.occupiedRooms} / ${k.totalRooms}`} icon={BedDouble} tone="sky" />
                <StatCard label="Reserved tonight" value={k.reservedRooms} icon={CalendarCheck} tone="indigo" />
                <StatCard label="Available tonight" value={k.availableRooms} icon={BedDouble} tone="emerald" />
                <StatCard label="Blocked" value={k.blockedRooms} icon={Wrench} tone="gray" hint="Maintenance / owner use" />
              </div>

              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                <StatCard label="Bookings (by arrival)" value={k.totalBookings} hint={`${k.directBookings} direct · ${k.otaBookings} OTA (${otaShare}%)`} icon={Globe} tone="indigo" />
                <StatCard label="Room revenue" value={money(k.roomRevenue)} hint={`Total revenue ${money(k.totalRevenue)}`} icon={ReceiptIndianRupee} tone="emerald" />
                <StatCard label="Bank / UPI collected" value={money(k.bankCollections)} hint="Received in this period" icon={Landmark} tone="indigo" />
                <StatCard label={`Cash (with ${d.cashHolderLabel})`} value={money(k.cashCollections)} hint="Received in this period" icon={Wallet} tone="amber" />
                <StatCard label="Outstanding balances" value={money(k.pendingPayments)} hint="All active bookings" icon={CircleDollarSign} tone="rose" />
                <StatCard label="UPI awaiting verification" value={money(k.pendingVerification)} icon={Clock} tone="amber" />
                <StatCard label="Total revenue" value={money(k.totalRevenue)} hint="Room revenue + retained fees" icon={ReceiptIndianRupee} tone="emerald" />
                <StatCard label="Rooms in service" value={k.totalRooms} icon={BedDouble} />
              </div>

              <Card title="Room status tonight">
                <RoomStatusBar k={k} />
              </Card>

              <div className="grid gap-6 xl:grid-cols-2">
                <Card title={`Arrivals today (${d.arrivals.length})`} bodyClassName="p-0">
                  <StayTable rows={d.arrivals} empty="No arrivals today" />
                </Card>
                <Card title={`Departures today (${d.departures.length})`} bodyClassName="p-0">
                  <StayTable rows={d.departures} empty="No departures today" />
                </Card>
              </div>

              <div className="grid gap-6 xl:grid-cols-2">
                <Card title="Monthly revenue" description="Room revenue vs total revenue, last 12 months">
                  <ChartFrame empty={!d.monthlyRevenue.some((m) => m.totalRevenue)}>
                    <ResponsiveContainer>
                      <BarChart data={d.monthlyRevenue.map((m) => ({ ...m, label: monthLabel(m.month).replace(/ \d{4}$/, '') }))}>
                        <CartesianGrid {...gridProps} />
                        <XAxis dataKey="label" {...axisProps} />
                        <YAxis tickFormatter={moneyTick} {...axisProps} width={56} />
                        <Tooltip formatter={moneyTooltip} {...tooltipProps} />
                        <Legend wrapperStyle={{ fontSize: 12 }} />
                        <Bar dataKey="roomRevenue" name="Room revenue" fill={CHART_COLORS.indigo} radius={[3, 3, 0, 0]} />
                        <Bar dataKey="totalRevenue" name="Total revenue" fill={CHART_COLORS.indigoLight} radius={[3, 3, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </ChartFrame>
                </Card>
                <Card title="Collections by month" description={`Bank / UPI vs cash (with ${d.cashHolderLabel})`}>
                  <ChartFrame empty={!d.monthlyRevenue.some((m) => m.bank || m.cash)}>
                    <ResponsiveContainer>
                      <BarChart data={d.monthlyRevenue.map((m) => ({ ...m, label: monthLabel(m.month).replace(/ \d{4}$/, '') }))}>
                        <CartesianGrid {...gridProps} />
                        <XAxis dataKey="label" {...axisProps} />
                        <YAxis tickFormatter={moneyTick} {...axisProps} width={56} />
                        <Tooltip formatter={moneyTooltip} {...tooltipProps} />
                        <Legend wrapperStyle={{ fontSize: 12 }} />
                        <Bar dataKey="bank" name="Bank / UPI" stackId="c" fill={CHART_COLORS.indigo} />
                        <Bar dataKey="cash" name="Cash" stackId="c" fill={CHART_COLORS.amber} radius={[3, 3, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </ChartFrame>
                </Card>
              </div>

              <div className="grid gap-6 xl:grid-cols-3">
                <Card title="Revenue by year" className="xl:col-span-1">
                  <ChartFrame height={220} empty={!d.yearlyRevenue.some((y) => y.totalRevenue)}>
                    <ResponsiveContainer>
                      <BarChart data={d.yearlyRevenue}>
                        <CartesianGrid {...gridProps} />
                        <XAxis dataKey="year" {...axisProps} />
                        <YAxis tickFormatter={moneyTick} {...axisProps} width={56} />
                        <Tooltip formatter={moneyTooltip} {...tooltipProps} />
                        <Bar dataKey="roomRevenue" name="Room revenue" fill={CHART_COLORS.indigo} radius={[3, 3, 0, 0]} />
                        <Bar dataKey="totalRevenue" name="Total revenue" fill={CHART_COLORS.emerald} radius={[3, 3, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </ChartFrame>
                </Card>
                <Card title="Recent activity" className="xl:col-span-2" bodyClassName="p-0">
                  {d.recentActivity.length ? (
                    <ul className="divide-y divide-slate-100">
                      {d.recentActivity.map((a) => (
                        <li key={a._id} className="flex items-start justify-between gap-3 px-4 py-2.5">
                          <div className="min-w-0">
                            <p className="truncate text-sm text-slate-800">
                              {a.entityType === 'Booking' ? (
                                <Link to={`/bookings/${a.entityId}`} className="font-medium text-indigo-600 hover:underline">
                                  {a.entityRef ?? 'Booking'}
                                </Link>
                              ) : (
                                <span className="font-medium">{a.entityRef ?? a.entityType}</span>
                              )}{' '}
                              — {a.summary}
                            </p>
                            <p className="text-xs text-slate-500">{a.actor.name}</p>
                          </div>
                          <span className="shrink-0 text-xs text-slate-400">{fmtRelative(a.at)}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="px-4 py-8 text-center text-sm text-slate-500">No recent activity.</p>
                  )}
                </Card>
              </div>
            </div>
          );
        }}
      </QueryState>
    </div>
  );
}
