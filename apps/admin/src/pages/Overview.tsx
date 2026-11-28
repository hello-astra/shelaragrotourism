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
  type LucideIcon,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { monthLabel, type DashboardOverviewDTO, type DashboardStayDTO } from '@hms/shared';
import { axisProps, CHART_COLORS, ChartFrame, gridProps, moneyTick, moneyTooltip, tooltipProps } from '@/components/charts';
import { BookingStatusBadge, DateRange, presetRange, type RangePreset } from '@/components/domain';
import { DataTable } from '@/components/table';
import { Button, Card, PageHeader, QueryState, Segmented, StatCard } from '@/components/ui';
import { api } from '@/lib/api';
import { useCan, useCanAny } from '@/lib/auth';
import { fmtDate, fmtRelative, money, useToday } from '@/lib/format';
import { ALL_NAV_ITEMS } from '@/layout/nav';
import { useAuth } from '@/lib/store';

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
      <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-slate-100">
        {parts.map((p) => (p.value ? <div key={p.label} className={p.className} style={{ width: `${(p.value / total) * 100}%` }} title={`${p.label}: ${p.value}`} /> : null))}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-500">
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

function TodayTile({ label, value, hint, icon: Icon, tone }: { label: string; value: ReactNode; hint?: ReactNode; icon: LucideIcon; tone: string }) {
  return (
    <div className="flex min-w-0 items-center gap-3.5 p-4 sm:p-5">
      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${tone}`}>
        <Icon className="h-5 w-5" aria-hidden />
      </span>
      <div className="min-w-0">
        <p className="truncate text-[13px] font-medium text-slate-500">{label}</p>
        <p className="mt-0.5 truncate text-2xl font-semibold tracking-tight text-slate-900 tabular">{value}</p>
        {hint ? <p className="truncate text-xs text-slate-500">{hint}</p> : null}
      </div>
    </div>
  );
}

function greeting(): string {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

export default function Overview() {
  const can = useCan();
  const canAny = useCanAny();
  const today = useToday();
  const firstName = useAuth((s) => s.user?.name.split(/\s+/)[0]);
  const [range, setRange] = useState<{ from: string; to: string; preset: RangePreset }>(() => ({ ...presetRange('month', today), preset: 'month' }));
  const [stays, setStays] = useState<'arrivals' | 'departures'>('arrivals');
  const [chart, setChart] = useState<'revenue' | 'collections'>('revenue');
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
        title={`${greeting()}${firstName ? `, ${firstName}` : ''}`}
        description={`Here’s how things look today, ${fmtDate(today, true)}.`}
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
          const collected = k.bankCollections + k.cashCollections;
          const monthly = d.monthlyRevenue.map((m) => ({ ...m, label: monthLabel(m.month).replace(/ \d{4}$/, '') }));
          const stayRows = stays === 'arrivals' ? d.arrivals : d.departures;
          return (
            <div className="space-y-6">
              {/* Today */}
              <Card bodyClassName="p-0">
                <div className="grid grid-cols-2 divide-slate-100 lg:grid-cols-4 lg:divide-x [&>*:nth-child(-n+2)]:border-b [&>*:nth-child(-n+2)]:border-slate-100 lg:[&>*:nth-child(-n+2)]:border-b-0">
                  <TodayTile label="Arrivals today" value={k.arrivalsToday} icon={ArrowDownRight} tone="bg-sky-50 text-sky-600" />
                  <TodayTile label="Departures today" value={k.departuresToday} icon={ArrowUpRight} tone="bg-amber-50 text-amber-600" />
                  <TodayTile label="In house tonight" value={`${k.occupiedRooms}/${k.totalRooms}`} hint={`${k.reservedRooms} more reserved`} icon={BedDouble} tone="bg-indigo-50 text-indigo-600" />
                  <TodayTile label="Free tonight" value={k.availableRooms} hint={k.blockedRooms ? `${k.blockedRooms} blocked` : 'None blocked'} icon={CalendarCheck} tone="bg-emerald-50 text-emerald-600" />
                </div>
                <div className="border-t border-slate-100 px-5 py-4">
                  <RoomStatusBar k={k} />
                </div>
              </Card>

              {k.pendingVerification ? (
                <Link to="/payments" className="flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-sm text-amber-900 transition-colors hover:bg-amber-50">
                  <span className="flex items-center gap-2.5">
                    <Clock className="h-4 w-4 text-amber-600" aria-hidden />
                    <span>
                      <strong className="font-semibold">{money(k.pendingVerification)}</strong> in UPI payments is waiting for verification.
                    </span>
                  </span>
                  <span className="font-medium text-amber-700">Review →</span>
                </Link>
              ) : null}

              {/* Period */}
              <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
                <StatCard label="Room revenue" value={money(k.roomRevenue)} hint={`Total revenue ${money(k.totalRevenue)}`} icon={ReceiptIndianRupee} tone="emerald" />
                <StatCard label="Collected" value={money(collected)} hint={`Bank/UPI ${money(k.bankCollections)} · Cash ${money(k.cashCollections)}`} icon={Landmark} tone="indigo" />
                <StatCard label="Outstanding balances" value={money(k.pendingPayments)} hint="Across active bookings" icon={CircleDollarSign} tone="rose" />
                <StatCard label="Bookings" value={k.totalBookings} hint={`${k.directBookings} direct · ${k.otaBookings} OTA (${otaShare}%)`} icon={Globe} tone="violet" />
              </div>

              <div className="grid gap-6 xl:grid-cols-3">
                <Card
                  className="xl:col-span-2"
                  bodyClassName="p-0"
                  title="Guests today"
                  actions={
                    <Segmented
                      value={stays}
                      onChange={setStays}
                      options={[
                        { value: 'arrivals', label: `Arrivals (${d.arrivals.length})` },
                        { value: 'departures', label: `Departures (${d.departures.length})` },
                      ]}
                    />
                  }
                >
                  <StayTable rows={stayRows} empty={stays === 'arrivals' ? 'No arrivals today' : 'No departures today'} />
                </Card>
                <Card title="Recent activity" bodyClassName="p-0">
                  {d.recentActivity.length ? (
                    <ul className="max-h-[22rem] divide-y divide-slate-100 overflow-y-auto scrollbar-thin">
                      {d.recentActivity.map((a) => (
                        <li key={a._id} className="flex items-start gap-3 px-5 py-3">
                          <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-400" aria-hidden />
                          <div className="min-w-0 flex-1">
                            <p className="line-clamp-2 text-[13px] leading-snug text-slate-700">
                              {a.entityType === 'Booking' ? (
                                <Link to={`/bookings/${a.entityId}`} className="font-medium text-indigo-600 hover:underline">
                                  {a.entityRef ?? 'Booking'}
                                </Link>
                              ) : (
                                <span className="font-medium text-slate-900">{a.entityRef ?? a.entityType}</span>
                              )}{' '}
                              {a.summary}
                            </p>
                            <p className="mt-0.5 text-xs text-slate-400">
                              {a.actor.name} · {fmtRelative(a.at)}
                            </p>
                          </div>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="px-5 py-10 text-center text-sm text-slate-500">No recent activity.</p>
                  )}
                </Card>
              </div>

              <div className="grid gap-6 xl:grid-cols-3">
                <Card
                  className="xl:col-span-2"
                  title={chart === 'revenue' ? 'Monthly revenue' : 'Collections by month'}
                  description={chart === 'revenue' ? 'Room revenue and total revenue, last 12 months' : `Bank / UPI and cash (with ${d.cashHolderLabel}), last 12 months`}
                  actions={
                    <Segmented
                      value={chart}
                      onChange={setChart}
                      options={[
                        { value: 'revenue', label: 'Revenue' },
                        { value: 'collections', label: 'Collections' },
                      ]}
                    />
                  }
                >
                  {chart === 'revenue' ? (
                    <ChartFrame empty={!d.monthlyRevenue.some((m) => m.totalRevenue)}>
                      <ResponsiveContainer>
                        <BarChart data={monthly} barGap={2}>
                          <CartesianGrid {...gridProps} />
                          <XAxis dataKey="label" {...axisProps} />
                          <YAxis tickFormatter={moneyTick} {...axisProps} width={56} />
                          <Tooltip formatter={moneyTooltip} {...tooltipProps} cursor={{ fill: '#f1f5f9' }} />
                          <Legend wrapperStyle={{ fontSize: 12 }} iconType="circle" iconSize={8} />
                          <Bar dataKey="roomRevenue" name="Room revenue" fill={CHART_COLORS.indigo} radius={[4, 4, 0, 0]} />
                          <Bar dataKey="totalRevenue" name="Total revenue" fill={CHART_COLORS.indigoLight} radius={[4, 4, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </ChartFrame>
                  ) : (
                    <ChartFrame empty={!d.monthlyRevenue.some((m) => m.bank || m.cash)}>
                      <ResponsiveContainer>
                        <BarChart data={monthly}>
                          <CartesianGrid {...gridProps} />
                          <XAxis dataKey="label" {...axisProps} />
                          <YAxis tickFormatter={moneyTick} {...axisProps} width={56} />
                          <Tooltip formatter={moneyTooltip} {...tooltipProps} cursor={{ fill: '#f1f5f9' }} />
                          <Legend wrapperStyle={{ fontSize: 12 }} iconType="circle" iconSize={8} />
                          <Bar dataKey="bank" name="Bank / UPI" stackId="c" fill={CHART_COLORS.indigo} />
                          <Bar dataKey="cash" name="Cash" stackId="c" fill={CHART_COLORS.amber} radius={[4, 4, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </ChartFrame>
                  )}
                </Card>
                <Card title="Revenue by year">
                  <ChartFrame empty={!d.yearlyRevenue.some((y) => y.totalRevenue)}>
                    <ResponsiveContainer>
                      <BarChart data={d.yearlyRevenue}>
                        <CartesianGrid {...gridProps} />
                        <XAxis dataKey="year" {...axisProps} />
                        <YAxis tickFormatter={moneyTick} {...axisProps} width={56} />
                        <Tooltip formatter={moneyTooltip} {...tooltipProps} cursor={{ fill: '#f1f5f9' }} />
                        <Bar dataKey="roomRevenue" name="Room revenue" fill={CHART_COLORS.indigo} radius={[4, 4, 0, 0]} />
                        <Bar dataKey="totalRevenue" name="Total revenue" fill={CHART_COLORS.emerald} radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </ChartFrame>
                </Card>
              </div>
            </div>
          );
        }}
      </QueryState>
    </div>
  );
}
