import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { addDays, RATE_RULE_TYPES, type AdjustmentKind, type RateRuleDTO, type RateRuleType, type RoomCategoryDTO, type SalesChannel } from '@hms/shared';
import { CategoryPicker, ChannelPicker, CHANNEL_NAMES, DaysOfWeekPicker, dayNames } from '@/components/pickers';
import { confirmAction, Modal } from '@/components/overlay';
import { DataTable } from '@/components/table';
import { Badge, Button, Card, Checkbox, cn, Field, Input, MoneyInput, Notice, PageHeader, QueryState, Select, Tabs } from '@/components/ui';
import { api } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, money, toPaise, toRupeesInput, useToday } from '@/lib/format';
import { errorMessage, useAction } from '@/lib/query';
import type { Grid } from './Inventory';
import { toast } from 'sonner';

const TYPE_LABEL: Record<RateRuleType, string> = {
  SEASONAL: 'Seasonal',
  DATE_OVERRIDE: 'Date override',
  OCCUPANCY: 'Occupancy-based',
  LEAD_TIME: 'Lead time',
  LENGTH_OF_STAY: 'Length of stay',
};

const TYPE_HELP: Record<RateRuleType, string> = {
  SEASONAL: 'Adjusts the base price for a date range (e.g. +25% over Christmas).',
  DATE_OVERRIDE: 'Applied after seasons — typically a fixed price for specific nights.',
  OCCUPANCY: 'Applies when the category’s occupancy on a night is within the range.',
  LEAD_TIME: 'Applies by days between booking and arrival (early-bird or last-minute).',
  LENGTH_OF_STAY: 'Applies to stays of at least N nights.',
};

function describeAdjustment(a: { kind: AdjustmentKind; value: number }) {
  if (a.kind === 'SET') return `Set to ${money(a.value)}`;
  if (a.kind === 'PERCENT') return `${a.value > 0 ? '+' : ''}${a.value}%`;
  return `${a.value >= 0 ? '+' : '−'}${money(Math.abs(a.value))}`;
}

/* ───────── Rule editor ───────── */

function RuleDialog({ rule, open, onClose, categories }: { rule: RateRuleDTO | null; open: boolean; onClose: () => void; categories: { _id: string; name: string }[] }) {
  const [name, setName] = useState('');
  const [type, setType] = useState<RateRuleType>('SEASONAL');
  const [categoryIds, setCategoryIds] = useState<string[]>([]);
  const [channels, setChannels] = useState<SalesChannel[]>([]);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [days, setDays] = useState<number[]>([]);
  const [kind, setKind] = useState<AdjustmentKind>('PERCENT');
  const [value, setValue] = useState('');
  const [cond, setCond] = useState({ minOccupancyPct: '', maxOccupancyPct: '', minLeadDays: '', maxLeadDays: '', minNights: '' });
  const [priority, setPriority] = useState(0);
  const [isActive, setIsActive] = useState(true);
  useEffect(() => {
    if (!open) return;
    setName(rule?.name ?? '');
    setType(rule?.type ?? 'SEASONAL');
    setCategoryIds(rule?.categoryIds ?? []);
    setChannels(rule?.channels ?? []);
    setStartDate(rule?.startDate ?? '');
    setEndDate(rule?.endDate ?? '');
    setDays(rule?.daysOfWeek ?? []);
    setKind(rule?.adjustment.kind ?? 'PERCENT');
    setValue(rule ? (rule.adjustment.kind === 'PERCENT' ? String(rule.adjustment.value) : toRupeesInput(rule.adjustment.value)) : '');
    const c = rule?.conditions ?? {};
    setCond({
      minOccupancyPct: c.minOccupancyPct != null ? String(c.minOccupancyPct) : '',
      maxOccupancyPct: c.maxOccupancyPct != null ? String(c.maxOccupancyPct) : '',
      minLeadDays: c.minLeadDays != null ? String(c.minLeadDays) : '',
      maxLeadDays: c.maxLeadDays != null ? String(c.maxLeadDays) : '',
      minNights: c.minNights != null ? String(c.minNights) : '',
    });
    setPriority(rule?.priority ?? 0);
    setIsActive(rule?.isActive ?? true);
  }, [open, rule]);

  const num = (v: string) => (v === '' ? null : Number(v));
  const adjustmentValue = kind === 'PERCENT' ? Number(value) : kind === 'SET' ? toPaise(value) : Math.round(Number(value) * 100);
  const body = {
    name: name.trim(),
    type,
    categoryIds,
    channels,
    startDate: startDate || null,
    endDate: endDate || null,
    daysOfWeek: days,
    adjustment: { kind, value: adjustmentValue },
    conditions: {
      minOccupancyPct: type === 'OCCUPANCY' ? num(cond.minOccupancyPct) : null,
      maxOccupancyPct: type === 'OCCUPANCY' ? num(cond.maxOccupancyPct) : null,
      minLeadDays: type === 'LEAD_TIME' ? num(cond.minLeadDays) : null,
      maxLeadDays: type === 'LEAD_TIME' ? num(cond.maxLeadDays) : null,
      minNights: type === 'LENGTH_OF_STAY' ? num(cond.minNights) : null,
    },
    priority,
    isActive,
  };
  const invalid =
    name.trim().length < 2
      ? 'Enter a name'
      : value === '' || !Number.isFinite(adjustmentValue)
        ? 'Enter the adjustment'
        : type === 'DATE_OVERRIDE' && (!startDate || !endDate)
          ? 'Date overrides need a start and end date'
          : type === 'LENGTH_OF_STAY' && !cond.minNights
            ? 'Set the minimum nights'
            : startDate && endDate && startDate > endDate
              ? 'Start date must not be after end date'
              : null;
  const save = useAction(() => (rule ? api(`/admin/pricing/rules/${rule._id}`, { method: 'PUT', body }) : api('/admin/pricing/rules', { method: 'POST', body })), {
    success: rule ? 'Rule updated' : 'Rule created',
    invalidate: [['rate-rules'], ['inventory']],
    onSuccess: onClose,
  });
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={rule ? 'Edit rate rule' : 'New rate rule'}
      description="Order of application: base (weekday/weekend) → seasonal → date override → occupancy → lead time → length of stay → channel markup. For each type the highest-priority matching rule applies."
      size="lg"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!!invalid} loading={save.isPending} onClick={() => save.mutate()}>
            Save rule
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name" required>
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
          </Field>
          <Field label="Type" hint={TYPE_HELP[type]}>
            <Select value={type} onChange={(e) => setType(e.target.value as RateRuleType)}>
              {RATE_RULE_TYPES.map((t) => (
                <option key={t} value={t}>
                  {TYPE_LABEL[t]}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="Adjustment" required>
          <div className="flex flex-wrap gap-2">
            <Select className="w-56" value={kind} onChange={(e) => setKind(e.target.value as AdjustmentKind)}>
              <option value="PERCENT">Percentage (±%)</option>
              <option value="AMOUNT">Amount (±₹ per night)</option>
              <option value="SET">Fixed nightly rate (₹)</option>
            </Select>
            {kind === 'SET' ? (
              <MoneyInput className="w-40" value={value} onChange={(e) => setValue(e.target.value)} aria-label="Fixed rate" />
            ) : (
              <Input className="w-40" type="number" step={kind === 'PERCENT' ? '1' : '0.01'} value={value} onChange={(e) => setValue(e.target.value)} placeholder={kind === 'PERCENT' ? 'e.g. 20 or -10' : 'e.g. 500 or -300'} aria-label="Adjustment value" />
            )}
          </div>
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="First night" hint={type === 'DATE_OVERRIDE' ? 'Required' : 'Optional'}>
            <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </Field>
          <Field label="Last night (inclusive)" hint={type === 'DATE_OVERRIDE' ? 'Required' : 'Optional'}>
            <Input type="date" value={endDate} min={startDate || undefined} onChange={(e) => setEndDate(e.target.value)} />
          </Field>
        </div>
        {type === 'OCCUPANCY' ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Occupancy at least %">
              <Input type="number" min={0} max={100} value={cond.minOccupancyPct} onChange={(e) => setCond({ ...cond, minOccupancyPct: e.target.value })} />
            </Field>
            <Field label="Occupancy at most %">
              <Input type="number" min={0} max={100} value={cond.maxOccupancyPct} onChange={(e) => setCond({ ...cond, maxOccupancyPct: e.target.value })} />
            </Field>
          </div>
        ) : null}
        {type === 'LEAD_TIME' ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Booked at least N days before arrival">
              <Input type="number" min={0} value={cond.minLeadDays} onChange={(e) => setCond({ ...cond, minLeadDays: e.target.value })} />
            </Field>
            <Field label="Booked at most N days before arrival">
              <Input type="number" min={0} value={cond.maxLeadDays} onChange={(e) => setCond({ ...cond, maxLeadDays: e.target.value })} />
            </Field>
          </div>
        ) : null}
        {type === 'LENGTH_OF_STAY' ? (
          <Field label="Minimum nights" required>
            <Input type="number" min={1} max={90} value={cond.minNights} onChange={(e) => setCond({ ...cond, minNights: e.target.value })} className="w-32" />
          </Field>
        ) : null}
        <Field label="Days of week">
          <DaysOfWeekPicker value={days} onChange={setDays} />
        </Field>
        <Field label="Room categories">
          <CategoryPicker categories={categories} value={categoryIds} onChange={setCategoryIds} />
        </Field>
        <Field label="Sales channels">
          <ChannelPicker value={channels} onChange={setChannels} />
        </Field>
        <div className="flex flex-wrap items-end gap-4">
          <Field label="Priority" hint="Higher wins within the same type">
            <Input type="number" min={-100} max={100} value={priority} onChange={(e) => setPriority(Number(e.target.value))} className="w-28" />
          </Field>
          <Checkbox label="Active" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
        </div>
        {invalid ? <p className="text-xs text-rose-600">{invalid}</p> : null}
      </div>
    </Modal>
  );
}

/* ───────── Base prices ───────── */

function BasePrices({ categories, editable }: { categories: RoomCategoryDTO[]; editable: boolean }) {
  const qc = useQueryClient();
  const [rows, setRows] = useState<Record<string, { basePrice: string; weekendPrice: string; extraAdultPrice: string; extraChildPrice: string }>>({});
  const [saving, setSaving] = useState<string | null>(null);
  useEffect(() => {
    setRows(
      Object.fromEntries(
        categories.map((c) => [
          c._id,
          { basePrice: toRupeesInput(c.basePrice), weekendPrice: c.weekendPrice != null ? toRupeesInput(c.weekendPrice) : '', extraAdultPrice: toRupeesInput(c.extraAdultPrice), extraChildPrice: toRupeesInput(c.extraChildPrice) },
        ]),
      ),
    );
  }, [categories]);
  const dirty = (c: RoomCategoryDTO) => {
    const r = rows[c._id];
    if (!r) return false;
    return (
      toPaise(r.basePrice) !== c.basePrice ||
      (r.weekendPrice ? toPaise(r.weekendPrice) : null) !== (c.weekendPrice ?? null) ||
      toPaise(r.extraAdultPrice || '0') !== c.extraAdultPrice ||
      toPaise(r.extraChildPrice || '0') !== c.extraChildPrice
    );
  };
  const save = async (c: RoomCategoryDTO) => {
    const r = rows[c._id];
    if (!(toPaise(r.basePrice) >= 0)) return toast.error('Enter a valid weekday price');
    setSaving(c._id);
    try {
      await api(`/admin/pricing/categories/${c._id}/prices`, {
        method: 'PUT',
        body: { basePrice: toPaise(r.basePrice), weekendPrice: r.weekendPrice ? toPaise(r.weekendPrice) : null, extraAdultPrice: toPaise(r.extraAdultPrice || '0'), extraChildPrice: toPaise(r.extraChildPrice || '0') },
      });
      toast.success(`${c.name} prices saved`);
      void qc.invalidateQueries({ queryKey: ['categories'] });
      void qc.invalidateQueries({ queryKey: ['inventory'] });
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(null);
    }
  };
  const set = (id: string, key: string, v: string) => setRows((rs) => ({ ...rs, [id]: { ...rs[id], [key]: v } }));
  return (
    <>
      {!editable ? <Notice tone="gray" className="mb-3">Changing base prices needs the pricing:manage permission.</Notice> : null}
      <DataTable
        rows={categories}
        rowKey={(c) => c._id}
        empty={{ title: 'No room categories' }}
        columns={[
          { key: 'name', header: 'Category', cell: (c) => <span className="font-medium text-slate-900">{c.name}</span> },
          ...(['basePrice', 'weekendPrice', 'extraAdultPrice', 'extraChildPrice'] as const).map((key) => ({
            key,
            header: { basePrice: 'Weekday', weekendPrice: 'Weekend (empty = weekday)', extraAdultPrice: 'Extra adult', extraChildPrice: 'Extra child' }[key],
            cell: (c: RoomCategoryDTO) => <MoneyInput className="w-32" disabled={!editable} value={rows[c._id]?.[key] ?? ''} onChange={(e) => set(c._id, key, e.target.value)} aria-label={`${c.name} ${key}`} />,
          })),
          {
            key: 'save',
            header: <span className="sr-only">Save</span>,
            align: 'right' as const,
            cell: (c: RoomCategoryDTO) =>
              editable ? (
                <Button size="sm" variant={dirty(c) ? 'primary' : 'secondary'} disabled={!dirty(c)} loading={saving === c._id} onClick={() => save(c)}>
                  Save
                </Button>
              ) : null,
          },
        ]}
      />
      <p className="mt-2 text-xs text-slate-500">Weekend prices apply to the nights configured in Settings → Booking (default Friday and Saturday nights).</p>
    </>
  );
}

/* ───────── Rate calendar ───────── */

function RateCalendar() {
  const today = useToday();
  const [from, setFrom] = useState(today);
  const [channel, setChannel] = useState<SalesChannel>('WEBSITE');
  const to = addDays(from, 13);
  const grid = useQuery({ queryKey: ['inventory', 'grid', from, to, channel], queryFn: () => api<Grid>('/admin/inventory/grid', { query: { from, to, channel } }), placeholderData: (p) => p });
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Button size="icon" onClick={() => setFrom(addDays(from, -14))} aria-label="Earlier">
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <Input type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} className="w-auto" aria-label="Start" />
        <Button size="icon" onClick={() => setFrom(addDays(from, 14))} aria-label="Later">
          <ChevronRight className="h-4 w-4" />
        </Button>
        <Select value={channel} onChange={(e) => setChannel(e.target.value as SalesChannel)} className="w-40" aria-label="Channel">
          {(['WEBSITE', 'ADMIN', 'OTA'] as SalesChannel[]).map((c) => (
            <option key={c} value={c}>
              {CHANNEL_NAMES[c]} rates
            </option>
          ))}
        </Select>
        <span className="text-xs text-slate-500">Base occupancy, before promotions, coupons and taxes. OTA rates exclude per-connection markups.</span>
      </div>
      <QueryState query={grid}>
        {(g) => (
          <div className={cn('overflow-x-auto scrollbar-thin', grid.isFetching && 'opacity-70')}>
            <table className="min-w-full border-separate border-spacing-0 text-xs">
              <thead>
                <tr>
                  <th className="sticky left-0 z-10 border-b border-r border-slate-200 bg-slate-50 px-3 py-2 text-left font-semibold text-slate-600">Category</th>
                  {g.dates.map((d) => (
                    <th key={d} className="min-w-[5rem] border-b border-slate-200 bg-slate-50 px-2 py-2 text-center font-medium text-slate-600">
                      {fmtDate(d).slice(0, 6)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {g.categories.map((c) => (
                  <tr key={c._id}>
                    <th className="sticky left-0 border-b border-r border-slate-200 bg-white px-3 py-2 text-left font-medium text-slate-900">{c.name}</th>
                    {c.days.map((d) => (
                      <td key={d.date} className={cn('border-b border-slate-100 px-2 py-2 text-center tabular', d.ruleIds.length ? 'bg-indigo-50 font-semibold text-indigo-800' : 'text-slate-700')}>
                        {money(d.rate)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </QueryState>
    </div>
  );
}

export default function Pricing() {
  const can = useCan();
  const [tab, setTab] = useState<'base' | 'rules' | 'calendar'>('rules');
  const [editing, setEditing] = useState<{ rule: RateRuleDTO | null } | null>(null);
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => api<RoomCategoryDTO[]>('/admin/rooms/categories'), enabled: can('rooms:read') });
  const summary = useQuery({ queryKey: ['categories-summary'], queryFn: () => api<{ _id: string; name: string }[]>('/admin/inventory/categories-summary') });
  const rules = useQuery({ queryKey: ['rate-rules'], queryFn: () => api<RateRuleDTO[]>('/admin/pricing/rules') });
  const remove = useAction((id: string) => api(`/admin/pricing/rules/${id}`, { method: 'DELETE' }), { success: 'Rule deleted', invalidate: [['rate-rules'], ['inventory']] });
  const toggle = useAction((r: RateRuleDTO) => api(`/admin/pricing/rules/${r._id}`, { method: 'PUT', body: { ...stripRule(r), isActive: !r.isActive } }), {
    success: (_d, r) => (r.isActive ? 'Rule paused' : 'Rule activated'),
    invalidate: [['rate-rules'], ['inventory']],
  });
  const manage = can('pricing:manage');
  const catName = (id: string) => summary.data?.find((c) => c._id === id)?.name ?? '…';

  return (
    <div>
      <PageHeader
        title="Pricing"
        description="Base prices per room category, rate rules and the resulting nightly rates"
        actions={
          manage && tab === 'rules' ? (
            <Button variant="primary" icon={Plus} onClick={() => setEditing({ rule: null })}>
              New rule
            </Button>
          ) : null
        }
      />
      <Tabs
        className="mb-4"
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'rules', label: 'Rate rules', count: rules.data?.length },
          ...(can('rooms:read') ? [{ value: 'base' as const, label: 'Base prices' }] : []),
          { value: 'calendar', label: 'Rate calendar' },
        ]}
      />
      {tab === 'base' ? (
        <Card bodyClassName="p-0">
          <QueryState query={categories}>{(cats) => <div className="p-3"><BasePrices categories={cats} editable={can('pricing:manage')} /></div>}</QueryState>
        </Card>
      ) : null}
      {tab === 'rules' ? (
        <Card bodyClassName="p-0">
          <DataTable
            rows={rules.data}
            loading={rules.isPending}
            error={rules.isError ? rules.error : undefined}
            onRetry={() => void rules.refetch()}
            rowKey={(r) => r._id}
            empty={{ title: 'No rate rules', description: 'Base and weekend prices apply until you add seasonal, date, occupancy, lead-time or length-of-stay rules.' }}
            rowClassName={(r) => (r.isActive ? undefined : 'opacity-60')}
            columns={[
              {
                key: 'name',
                header: 'Rule',
                cell: (r) => (
                  <div>
                    <p className="font-medium text-slate-900">{r.name}</p>
                    <p className="text-xs text-slate-500">{TYPE_LABEL[r.type]}</p>
                  </div>
                ),
              },
              { key: 'adj', header: 'Adjustment', cell: (r) => <Badge tone={r.adjustment.kind === 'SET' ? 'indigo' : r.adjustment.value >= 0 ? 'amber' : 'emerald'}>{describeAdjustment(r.adjustment)}</Badge> },
              {
                key: 'when',
                header: 'When',
                cell: (r) => (
                  <div className="text-xs">
                    {r.startDate || r.endDate ? `${r.startDate ? fmtDate(r.startDate) : '…'} → ${r.endDate ? fmtDate(r.endDate) : '…'}` : 'Any date'}
                    <span className="block text-slate-500">{dayNames(r.daysOfWeek)}</span>
                  </div>
                ),
              },
              {
                key: 'cond',
                header: 'Condition',
                cell: (r) => (
                  <span className="text-xs text-slate-600">
                    {r.type === 'OCCUPANCY'
                      ? `Occupancy ${r.conditions.minOccupancyPct ?? 0}–${r.conditions.maxOccupancyPct ?? 100}%`
                      : r.type === 'LEAD_TIME'
                        ? `Lead ${r.conditions.minLeadDays ?? 0}–${r.conditions.maxLeadDays ?? '∞'} days`
                        : r.type === 'LENGTH_OF_STAY'
                          ? `≥ ${r.conditions.minNights} nights`
                          : '—'}
                  </span>
                ),
              },
              { key: 'cats', header: 'Categories', cell: (r) => <span className="text-xs">{r.categoryIds.length ? r.categoryIds.map(catName).join(', ') : 'All'}</span> },
              { key: 'ch', header: 'Channels', cell: (r) => <span className="text-xs">{r.channels.length ? r.channels.map((c) => CHANNEL_NAMES[c]).join(', ') : 'All'}</span> },
              { key: 'prio', header: 'Priority', align: 'right', cell: (r) => r.priority },
              {
                key: 'act',
                header: <span className="sr-only">Actions</span>,
                align: 'right',
                cell: (r) =>
                  manage ? (
                    <span className="inline-flex gap-1">
                      <Button size="sm" variant="ghost" onClick={() => setEditing({ rule: r })}>
                        Edit
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => toggle.mutate(r)}>
                        {r.isActive ? 'Pause' : 'Activate'}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-rose-600"
                        onClick={async () => {
                          if (await confirmAction({ title: `Delete “${r.name}”?`, tone: 'danger', confirmLabel: 'Delete' })) remove.mutate(r._id);
                        }}
                      >
                        Delete
                      </Button>
                    </span>
                  ) : null,
              },
            ]}
          />
        </Card>
      ) : null}
      {tab === 'calendar' ? (
        <Card>
          <RateCalendar />
        </Card>
      ) : null}
      <RuleDialog rule={editing?.rule ?? null} open={!!editing} onClose={() => setEditing(null)} categories={summary.data ?? []} />
    </div>
  );
}

function stripRule(r: RateRuleDTO) {
  return {
    name: r.name,
    type: r.type,
    categoryIds: r.categoryIds,
    channels: r.channels,
    startDate: r.startDate ?? null,
    endDate: r.endDate ?? null,
    daysOfWeek: r.daysOfWeek,
    adjustment: r.adjustment,
    conditions: {
      minOccupancyPct: r.conditions.minOccupancyPct ?? null,
      maxOccupancyPct: r.conditions.maxOccupancyPct ?? null,
      minLeadDays: r.conditions.minLeadDays ?? null,
      maxLeadDays: r.conditions.maxLeadDays ?? null,
      minNights: r.conditions.minNights ?? null,
    },
    priority: r.priority,
  };
}
