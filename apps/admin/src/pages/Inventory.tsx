import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import { useEffect, useState } from 'react';
import { addDays, dayOfWeek, type SalesChannel, type SettingsDTO } from '@hms/shared';
import { CategoryPicker, CHANNEL_NAMES, DaysOfWeekPicker } from '@/components/pickers';
import { confirmAction, Modal } from '@/components/overlay';
import { DataTable } from '@/components/table';
import { Badge, Button, Card, cn, Field, Input, Notice, PageHeader, QueryState, Segmented, Select } from '@/components/ui';
import { api } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, money, useToday } from '@/lib/format';
import { useAction } from '@/lib/query';

export interface GridDay {
  date: string;
  totalRooms: number;
  booked: number;
  held: number;
  blocked: number;
  available: number;
  stopSell: boolean;
  closedToArrival: boolean;
  closedToDeparture: boolean;
  minStay: number | null;
  maxStay: number | null;
  rate: number;
  ruleIds: string[];
}

export interface Grid {
  from: string;
  to: string;
  channel: SalesChannel;
  dates: string[];
  categories: { _id: string; name: string; isActive: boolean; days: GridDay[] }[];
}

interface Discrepancy {
  categoryId: string;
  date: string;
  field: string;
  stored: number;
  expected: number;
}

type TriState = 'keep' | 'on' | 'off';

function RestrictionsDialog({ open, onClose, categories, initial }: { open: boolean; onClose: () => void; categories: { _id: string; name: string }[]; initial: { categoryIds: string[]; from: string; to: string } }) {
  const [categoryIds, setCategoryIds] = useState<string[]>([]);
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [days, setDays] = useState<number[]>([]);
  const [stopSell, setStopSell] = useState<TriState>('keep');
  const [cta, setCta] = useState<TriState>('keep');
  const [ctd, setCtd] = useState<TriState>('keep');
  const [minStayMode, setMinStayMode] = useState<'keep' | 'set' | 'clear'>('keep');
  const [minStay, setMinStay] = useState('2');
  const [maxStayMode, setMaxStayMode] = useState<'keep' | 'set' | 'clear'>('keep');
  const [maxStay, setMaxStay] = useState('14');
  useEffect(() => {
    if (open) {
      setCategoryIds(initial.categoryIds);
      setFrom(initial.from);
      setTo(initial.to);
      setDays([]);
      setStopSell('keep');
      setCta('keep');
      setCtd('keep');
      setMinStayMode('keep');
      setMaxStayMode('keep');
    }
  }, [open, initial]);
  const patch: Record<string, unknown> = {};
  if (stopSell !== 'keep') patch.stopSell = stopSell === 'on';
  if (cta !== 'keep') patch.closedToArrival = cta === 'on';
  if (ctd !== 'keep') patch.closedToDeparture = ctd === 'on';
  if (minStayMode !== 'keep') patch.minStay = minStayMode === 'set' ? Number(minStay) : null;
  if (maxStayMode !== 'keep') patch.maxStay = maxStayMode === 'set' ? Number(maxStay) : null;
  const save = useAction(
    () => api<{ updated: number }>('/admin/inventory/restrictions', { method: 'PUT', body: { categoryIds, from, to, ...(days.length ? { daysOfWeek: days } : {}), ...patch } }),
    { success: (d) => `Restrictions updated on ${d.updated} category-night${d.updated === 1 ? '' : 's'}`, invalidate: [['inventory']], onSuccess: onClose },
  );
  const tri = (value: TriState, set: (v: TriState) => void, label: string) => (
    <Field label={label}>
      <Select value={value} onChange={(e) => set(e.target.value as TriState)}>
        <option value="keep">No change</option>
        <option value="on">On</option>
        <option value="off">Off</option>
      </Select>
    </Field>
  );
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Restrictions"
      description="Website (and channel) sales respect these; staff bookings may override them. Capacity is never exceeded."
      size="lg"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!categoryIds.length || !Object.keys(patch).length || from > to} loading={save.isPending} onClick={() => save.mutate()}>
            Apply
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Categories" required>
          <CategoryPicker categories={categories} value={categoryIds} onChange={setCategoryIds} emptyLabel="Choose at least one" />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="From night">
            <Input type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} />
          </Field>
          <Field label="To night (inclusive)">
            <Input type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} />
          </Field>
        </div>
        <Field label="Only on these days">
          <DaysOfWeekPicker value={days} onChange={setDays} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-3">
          {tri(stopSell, setStopSell, 'Stop sell')}
          {tri(cta, setCta, 'Closed to arrival')}
          {tri(ctd, setCtd, 'Closed to departure')}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Minimum stay (applies to arrivals on these nights)">
            <div className="flex gap-2">
              <Select value={minStayMode} onChange={(e) => setMinStayMode(e.target.value as 'keep' | 'set' | 'clear')}>
                <option value="keep">No change</option>
                <option value="set">Set</option>
                <option value="clear">Remove</option>
              </Select>
              {minStayMode === 'set' ? <Input type="number" min={1} max={30} value={minStay} onChange={(e) => setMinStay(e.target.value)} className="w-24" aria-label="Minimum nights" /> : null}
            </div>
          </Field>
          <Field label="Maximum stay">
            <div className="flex gap-2">
              <Select value={maxStayMode} onChange={(e) => setMaxStayMode(e.target.value as 'keep' | 'set' | 'clear')}>
                <option value="keep">No change</option>
                <option value="set">Set</option>
                <option value="clear">Remove</option>
              </Select>
              {maxStayMode === 'set' ? <Input type="number" min={1} max={90} value={maxStay} onChange={(e) => setMaxStay(e.target.value)} className="w-24" aria-label="Maximum nights" /> : null}
            </div>
          </Field>
        </div>
      </div>
    </Modal>
  );
}

function ReconcileDialog({ open, onClose, categories }: { open: boolean; onClose: () => void; categories: { _id: string; name: string }[] }) {
  const check = useQuery({
    queryKey: ['inventory', 'reconcile'],
    queryFn: () => api<{ from: string; to: string; issues: Discrepancy[]; count: number }>('/admin/inventory/reconcile'),
    enabled: open,
    staleTime: 0,
  });
  const repair = useAction(() => api<{ count: number }>('/admin/inventory/reconcile/repair', { method: 'POST', body: {} }), {
    success: (d) => `Repaired ${d.count} counter${d.count === 1 ? '' : 's'}`,
    invalidate: [['inventory']],
    onSuccess: () => void check.refetch(),
  });
  const name = (id: string) => categories.find((c) => c._id === id)?.name ?? id;
  return (
    <Modal open={open} onClose={onClose} title="Inventory reconciliation" description="Recomputes every counter from bookings, holds, blocks and rooms for the next year." size="lg">
      <QueryState query={check}>
        {(r) =>
          !r.count ? (
            <Notice tone="emerald">All counters match their sources ({fmtDate(r.from)} → {fmtDate(r.to)}). Nothing to repair.</Notice>
          ) : (
            <div className="space-y-3">
              <Notice tone="amber">{r.count} counter{r.count === 1 ? '' : 's'} differ from bookings/holds/blocks. Review them, then repair to reset the counters to the computed values.</Notice>
              <DataTable
                dense
                rows={r.issues}
                rowKey={(i) => `${i.categoryId}-${i.date}-${i.field}`}
                columns={[
                  { key: 'cat', header: 'Category', cell: (i) => name(i.categoryId) },
                  { key: 'date', header: 'Night', cell: (i) => fmtDate(i.date) },
                  { key: 'field', header: 'Counter', cell: (i) => i.field },
                  { key: 'stored', header: 'Stored', align: 'right', cell: (i) => i.stored },
                  { key: 'expected', header: 'Expected', align: 'right', cell: (i) => i.expected },
                ]}
              />
              <Button
                variant="danger"
                loading={repair.isPending}
                onClick={async () => {
                  if (await confirmAction({ title: 'Repair inventory counters?', message: 'Stored counters are overwritten with the values computed from bookings, holds, blocks and rooms.', tone: 'danger', confirmLabel: 'Repair' }))
                    repair.mutate();
                }}
              >
                Repair counters
              </Button>
            </div>
          )
        }
      </QueryState>
    </Modal>
  );
}

export default function Inventory() {
  const can = useCan();
  const today = useToday();
  const [from, setFrom] = useState(today);
  const [span, setSpan] = useState<'14' | '28'>('14');
  const [channel, setChannel] = useState<SalesChannel>('WEBSITE');
  const [restrictions, setRestrictions] = useState<{ categoryIds: string[]; from: string; to: string } | null>(null);
  const [reconcileOpen, setReconcileOpen] = useState(false);
  const to = addDays(from, Number(span) - 1);
  const grid = useQuery({ queryKey: ['inventory', 'grid', from, to, channel], queryFn: () => api<Grid>('/admin/inventory/grid', { query: { from, to, channel } }), placeholderData: (p) => p });
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => api<SettingsDTO>('/admin/settings'), staleTime: 5 * 60_000 });
  const weekendNights = settings.data?.booking.weekendNights ?? [5, 6];
  const manage = can('inventory:manage');
  const categories = grid.data?.categories.map((c) => ({ _id: c._id, name: c.name })) ?? [];

  return (
    <div>
      <PageHeader
        title="Inventory"
        description="Rooms left to sell per category and night, with restrictions and the resolved nightly rate"
        actions={
          manage ? (
            <>
              <Button icon={ShieldCheck} onClick={() => setReconcileOpen(true)}>
                Reconcile
              </Button>
              <Button variant="primary" icon={SlidersHorizontal} onClick={() => setRestrictions({ categoryIds: [], from, to })}>
                Set restrictions
              </Button>
            </>
          ) : null
        }
      />
      <Card bodyClassName="p-0">
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 p-3">
          <Button size="icon" onClick={() => setFrom(addDays(from, -Number(span)))} aria-label="Earlier">
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Input type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} className="w-auto" aria-label="Start date" />
          <Button size="icon" onClick={() => setFrom(addDays(from, Number(span)))} aria-label="Later">
            <ChevronRight className="h-4 w-4" />
          </Button>
          {from !== today ? (
            <Button size="sm" variant="ghost" onClick={() => setFrom(today)}>
              Today
            </Button>
          ) : null}
          <Segmented
            value={span}
            onChange={setSpan}
            options={[
              { value: '14', label: '2 weeks' },
              { value: '28', label: '4 weeks' },
            ]}
          />
          <span className="ml-auto flex items-center gap-2 text-xs text-slate-500">
            Rates for
            <Select value={channel} onChange={(e) => setChannel(e.target.value as SalesChannel)} className="h-8 w-36 text-xs" aria-label="Rate channel">
              {(['WEBSITE', 'ADMIN', 'OTA'] as SalesChannel[]).map((c) => (
                <option key={c} value={c}>
                  {CHANNEL_NAMES[c]}
                </option>
              ))}
            </Select>
          </span>
        </div>
        <QueryState query={grid}>
          {(g) => (
            <div className={cn('overflow-x-auto scrollbar-thin', grid.isFetching && 'opacity-70')}>
              <table className="min-w-full border-separate border-spacing-0 text-xs">
                <thead>
                  <tr>
                    <th className="sticky left-0 z-20 min-w-[11rem] border-b border-r border-slate-200 bg-slate-50 px-3 py-2 text-left font-semibold text-slate-600">Category</th>
                    {g.dates.map((d) => {
                      const dow = dayOfWeek(d);
                      return (
                        <th
                          key={d}
                          title={weekendNights.includes(dow) ? 'Weekend night (weekend price)' : undefined}
                          className={cn('min-w-[5.5rem] border-b border-slate-200 px-2 py-2 text-center font-medium', weekendNights.includes(dow) ? 'bg-amber-50 text-amber-800' : 'bg-slate-50 text-slate-600', d === today && 'ring-2 ring-inset ring-indigo-400')}
                        >
                          <span className="block">{['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][dow]}</span>
                          <span className="block text-sm font-semibold text-slate-900">{d.slice(8)}</span>
                          <span className="block text-[10px] text-slate-500">{fmtDate(d).slice(3, 6)}</span>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {g.categories.map((c) => (
                    <tr key={c._id}>
                      <th className="sticky left-0 z-10 border-b border-r border-slate-200 bg-white px-3 py-2 text-left align-top">
                        <span className="text-sm font-medium text-slate-900">{c.name}</span>
                        {!c.isActive ? <Badge className="ml-1">Hidden</Badge> : null}
                      </th>
                      {c.days.map((d) => {
                        const soldOut = d.available === 0;
                        return (
                          <td key={d.date} className="border-b border-slate-100 p-1 align-top">
                            <button
                              type="button"
                              disabled={!manage}
                              onClick={() => setRestrictions({ categoryIds: [c._id], from: d.date, to: d.date })}
                              className={cn(
                                'w-full rounded-md px-1.5 py-1.5 text-center ring-1 ring-inset transition-colors',
                                d.stopSell ? 'bg-rose-50 ring-rose-200' : soldOut ? 'bg-slate-100 ring-slate-200' : d.available <= 1 ? 'bg-amber-50 ring-amber-200' : 'bg-emerald-50 ring-emerald-200',
                                manage && 'hover:ring-indigo-400',
                              )}
                              title={`Booked ${d.booked}, held ${d.held}, blocked ${d.blocked} of ${d.totalRooms}`}
                            >
                              <span className={cn('block text-sm font-semibold tabular', soldOut ? 'text-slate-400' : 'text-slate-900')}>
                                {d.available}
                                <span className="text-[10px] font-normal text-slate-500">/{d.totalRooms}</span>
                              </span>
                              <span className={cn('block tabular', d.ruleIds.length ? 'font-medium text-indigo-700' : 'text-slate-600')}>{money(d.rate)}</span>
                              <span className="mt-0.5 flex flex-wrap justify-center gap-0.5">
                                {d.stopSell ? <span className="rounded bg-rose-600 px-1 text-[9px] font-semibold text-white">STOP</span> : null}
                                {d.closedToArrival ? <span className="rounded bg-slate-700 px-1 text-[9px] font-semibold text-white">CTA</span> : null}
                                {d.closedToDeparture ? <span className="rounded bg-slate-500 px-1 text-[9px] font-semibold text-white">CTD</span> : null}
                                {d.minStay ? <span className="rounded bg-violet-600 px-1 text-[9px] font-semibold text-white">MIN {d.minStay}</span> : null}
                                {d.maxStay ? <span className="rounded bg-violet-400 px-1 text-[9px] font-semibold text-white">MAX {d.maxStay}</span> : null}
                                {d.held ? <span className="rounded bg-sky-500 px-1 text-[9px] font-semibold text-white">HOLD {d.held}</span> : null}
                                {d.blocked ? <span className="rounded bg-slate-400 px-1 text-[9px] font-semibold text-white">BLK {d.blocked}</span> : null}
                              </span>
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </QueryState>
      </Card>
      <p className="mt-3 text-xs text-slate-500">
        Cells show rooms available / rooms in the category. Amber columns are weekend nights; indigo rates are adjusted by a rate rule. Click a cell to change its restrictions.
      </p>
      {restrictions ? <RestrictionsDialog open onClose={() => setRestrictions(null)} categories={categories} initial={restrictions} /> : null}
      <ReconcileDialog open={reconcileOpen} onClose={() => setReconcileOpen(false)} categories={categories} />
    </div>
  );
}
