import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { CouponDTO, DiscountKind, PromotionDTO, SalesChannel } from '@hms/shared';
import { CategoryPicker, ChannelPicker, CHANNEL_NAMES } from '@/components/pickers';
import { confirmAction, Modal } from '@/components/overlay';
import { DataTable } from '@/components/table';
import { Badge, Button, Card, Checkbox, Field, Input, MoneyInput, PageHeader, Select, Tabs, Textarea } from '@/components/ui';
import { api } from '@/lib/api';
import { fmtDate, money, toPaise, toRupeesInput } from '@/lib/format';
import { useAction } from '@/lib/query';

const describe = (d: { kind: DiscountKind; value: number; maxAmount?: number | null }) =>
  d.kind === 'PERCENT' ? `${d.value}% off${d.maxAmount ? ` (max ${money(d.maxAmount)})` : ''}` : `${money(d.value)} off`;

const range = (a?: string | null, b?: string | null) => (a || b ? `${a ? fmtDate(a) : '…'} → ${b ? fmtDate(b) : '…'}` : 'Any time');

interface DiscountState {
  kind: DiscountKind;
  value: string;
  maxAmount: string;
}

function discountBody(d: DiscountState) {
  return { kind: d.kind, value: d.kind === 'PERCENT' ? Number(d.value) : toPaise(d.value), maxAmount: d.maxAmount ? toPaise(d.maxAmount) : null };
}

function discountState(d?: { kind: DiscountKind; value: number; maxAmount?: number | null }): DiscountState {
  if (!d) return { kind: 'PERCENT', value: '', maxAmount: '' };
  return { kind: d.kind, value: d.kind === 'PERCENT' ? String(d.value) : toRupeesInput(d.value), maxAmount: d.maxAmount ? toRupeesInput(d.maxAmount) : '' };
}

function DiscountFields({ value, onChange }: { value: DiscountState; onChange: (v: DiscountState) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      <Select className="w-40" value={value.kind} onChange={(e) => onChange({ ...value, kind: e.target.value as DiscountKind })} aria-label="Discount type">
        <option value="PERCENT">Percentage</option>
        <option value="AMOUNT">Fixed amount</option>
      </Select>
      {value.kind === 'PERCENT' ? (
        <Input className="w-28" type="number" min={0} max={100} value={value.value} onChange={(e) => onChange({ ...value, value: e.target.value })} placeholder="%" aria-label="Percent" />
      ) : (
        <MoneyInput className="w-36" value={value.value} onChange={(e) => onChange({ ...value, value: e.target.value })} aria-label="Amount" />
      )}
      {value.kind === 'PERCENT' ? <MoneyInput className="w-40" placeholder="Max discount (optional)" value={value.maxAmount} onChange={(e) => onChange({ ...value, maxAmount: e.target.value })} aria-label="Maximum discount" /> : null}
    </div>
  );
}

function PromotionDialog({ promo, open, onClose, categories }: { promo: PromotionDTO | null; open: boolean; onClose: () => void; categories: { _id: string; name: string }[] }) {
  const [f, setF] = useState({ name: '', slug: '', description: '', image: '', bookFrom: '', bookTo: '', stayFrom: '', stayTo: '', minNights: '', priority: 0, showOnWebsite: true, isActive: true });
  const [discount, setDiscount] = useState<DiscountState>(discountState());
  const [categoryIds, setCategoryIds] = useState<string[]>([]);
  const [channels, setChannels] = useState<SalesChannel[]>(['WEBSITE']);
  useEffect(() => {
    if (!open) return;
    setF({
      name: promo?.name ?? '',
      slug: promo?.slug ?? '',
      description: promo?.description ?? '',
      image: promo?.image ?? '',
      bookFrom: promo?.bookFrom ?? '',
      bookTo: promo?.bookTo ?? '',
      stayFrom: promo?.stayFrom ?? '',
      stayTo: promo?.stayTo ?? '',
      minNights: promo?.minNights ? String(promo.minNights) : '',
      priority: promo?.priority ?? 0,
      showOnWebsite: promo?.showOnWebsite ?? true,
      isActive: promo?.isActive ?? true,
    });
    setDiscount(discountState(promo?.discount));
    setCategoryIds(promo?.categoryIds ?? []);
    setChannels(promo?.channels ?? ['WEBSITE']);
  }, [open, promo]);
  const body = {
    name: f.name.trim(),
    ...(f.slug.trim() ? { slug: f.slug.trim() } : {}),
    description: f.description.trim() || undefined,
    image: f.image.trim() || undefined,
    discount: discountBody(discount),
    bookFrom: f.bookFrom || null,
    bookTo: f.bookTo || null,
    stayFrom: f.stayFrom || null,
    stayTo: f.stayTo || null,
    minNights: f.minNights ? Number(f.minNights) : null,
    categoryIds,
    channels,
    showOnWebsite: f.showOnWebsite,
    isActive: f.isActive,
    priority: f.priority,
  };
  const invalid = f.name.trim().length < 2 || !(Number(discount.value) > 0) || !channels.length;
  const save = useAction(() => (promo ? api(`/admin/pricing/promotions/${promo._id}`, { method: 'PATCH', body }) : api('/admin/pricing/promotions', { method: 'POST', body })), {
    success: promo ? 'Promotion updated' : 'Promotion created',
    invalidate: [['promotions']],
    onSuccess: onClose,
  });
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={promo ? 'Edit promotion' : 'New promotion'}
      description="Promotions apply automatically. The best one for a stay is used; a better coupon replaces it unless stacking is allowed in Settings."
      size="lg"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={invalid} loading={save.isPending} onClick={() => save.mutate()}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name" required>
            <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          </Field>
          <Field label="URL slug" hint="Generated from the name when empty">
            <Input value={f.slug} onChange={(e) => setF({ ...f, slug: e.target.value })} />
          </Field>
        </div>
        <Field label="Description (shown on the Offers page)">
          <Textarea rows={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
        </Field>
        <Field label="Image URL" hint="An uploaded image path (/uploads/…) or https URL">
          <Input value={f.image} onChange={(e) => setF({ ...f, image: e.target.value })} />
        </Field>
        <Field label="Discount" required>
          <DiscountFields value={discount} onChange={setDiscount} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Bookable from">
            <Input type="date" value={f.bookFrom} onChange={(e) => setF({ ...f, bookFrom: e.target.value })} />
          </Field>
          <Field label="Bookable until">
            <Input type="date" value={f.bookTo} onChange={(e) => setF({ ...f, bookTo: e.target.value })} />
          </Field>
          <Field label="Arrivals from">
            <Input type="date" value={f.stayFrom} onChange={(e) => setF({ ...f, stayFrom: e.target.value })} />
          </Field>
          <Field label="Arrivals until">
            <Input type="date" value={f.stayTo} onChange={(e) => setF({ ...f, stayTo: e.target.value })} />
          </Field>
          <Field label="Minimum nights">
            <Input type="number" min={1} value={f.minNights} onChange={(e) => setF({ ...f, minNights: e.target.value })} />
          </Field>
          <Field label="Priority" hint="Breaks ties between equal discounts">
            <Input type="number" value={f.priority} onChange={(e) => setF({ ...f, priority: Number(e.target.value) })} />
          </Field>
        </div>
        <Field label="Room categories">
          <CategoryPicker categories={categories} value={categoryIds} onChange={setCategoryIds} />
        </Field>
        <Field label="Channels" required>
          <ChannelPicker value={channels} onChange={setChannels} emptyLabel="Choose at least one" />
        </Field>
        <div className="flex flex-wrap gap-4">
          <Checkbox label="Show on the website Offers page" checked={f.showOnWebsite} onChange={(e) => setF({ ...f, showOnWebsite: e.target.checked })} />
          <Checkbox label="Active" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} />
        </div>
      </div>
    </Modal>
  );
}

function CouponDialog({ coupon, open, onClose, categories }: { coupon: CouponDTO | null; open: boolean; onClose: () => void; categories: { _id: string; name: string }[] }) {
  const [f, setF] = useState({ code: '', description: '', validFrom: '', validTo: '', stayFrom: '', stayTo: '', minNights: '', minAmount: '', usageLimit: '', perGuestLimit: '', isActive: true });
  const [discount, setDiscount] = useState<DiscountState>(discountState());
  const [categoryIds, setCategoryIds] = useState<string[]>([]);
  const [channels, setChannels] = useState<SalesChannel[]>(['WEBSITE']);
  useEffect(() => {
    if (!open) return;
    setF({
      code: coupon?.code ?? '',
      description: coupon?.description ?? '',
      validFrom: coupon?.validFrom ?? '',
      validTo: coupon?.validTo ?? '',
      stayFrom: coupon?.stayFrom ?? '',
      stayTo: coupon?.stayTo ?? '',
      minNights: coupon?.minNights ? String(coupon.minNights) : '',
      minAmount: coupon?.minAmount ? toRupeesInput(coupon.minAmount) : '',
      usageLimit: coupon?.usageLimit ? String(coupon.usageLimit) : '',
      perGuestLimit: coupon?.perGuestLimit ? String(coupon.perGuestLimit) : '',
      isActive: coupon?.isActive ?? true,
    });
    setDiscount(discountState(coupon?.discount));
    setCategoryIds(coupon?.categoryIds ?? []);
    setChannels(coupon?.channels ?? ['WEBSITE']);
  }, [open, coupon]);
  const body = {
    code: f.code.trim().toUpperCase(),
    description: f.description.trim() || undefined,
    discount: discountBody(discount),
    validFrom: f.validFrom || null,
    validTo: f.validTo || null,
    stayFrom: f.stayFrom || null,
    stayTo: f.stayTo || null,
    minNights: f.minNights ? Number(f.minNights) : null,
    minAmount: f.minAmount ? toPaise(f.minAmount) : null,
    categoryIds,
    channels,
    usageLimit: f.usageLimit ? Number(f.usageLimit) : null,
    perGuestLimit: f.perGuestLimit ? Number(f.perGuestLimit) : null,
    isActive: f.isActive,
  };
  const invalid = !/^[A-Z0-9_-]{3,30}$/.test(body.code) || !(Number(discount.value) > 0) || !channels.length;
  const save = useAction(() => (coupon ? api(`/admin/pricing/coupons/${coupon._id}`, { method: 'PATCH', body }) : api('/admin/pricing/coupons', { method: 'POST', body })), {
    success: coupon ? 'Coupon updated' : 'Coupon created',
    invalidate: [['coupons']],
    onSuccess: onClose,
  });
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={coupon ? `Edit ${coupon.code}` : 'New coupon'}
      size="lg"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={invalid} loading={save.isPending} onClick={() => save.mutate()}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Code" hint="3–30 letters, digits, - or _" required>
            <Input value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} className="font-mono uppercase" />
          </Field>
          <Field label="Description">
            <Input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
          </Field>
        </div>
        <Field label="Discount" required>
          <DiscountFields value={discount} onChange={setDiscount} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Valid from (booking date)">
            <Input type="date" value={f.validFrom} onChange={(e) => setF({ ...f, validFrom: e.target.value })} />
          </Field>
          <Field label="Valid until (booking date)">
            <Input type="date" value={f.validTo} onChange={(e) => setF({ ...f, validTo: e.target.value })} />
          </Field>
          <Field label="Arrivals from">
            <Input type="date" value={f.stayFrom} onChange={(e) => setF({ ...f, stayFrom: e.target.value })} />
          </Field>
          <Field label="Arrivals until">
            <Input type="date" value={f.stayTo} onChange={(e) => setF({ ...f, stayTo: e.target.value })} />
          </Field>
          <Field label="Minimum nights">
            <Input type="number" min={1} value={f.minNights} onChange={(e) => setF({ ...f, minNights: e.target.value })} />
          </Field>
          <Field label="Minimum booking amount">
            <MoneyInput value={f.minAmount} onChange={(e) => setF({ ...f, minAmount: e.target.value })} />
          </Field>
          <Field label="Total uses allowed" hint="Empty = unlimited">
            <Input type="number" min={1} value={f.usageLimit} onChange={(e) => setF({ ...f, usageLimit: e.target.value })} />
          </Field>
          <Field label="Uses per guest" hint="By email or phone; empty = unlimited">
            <Input type="number" min={1} value={f.perGuestLimit} onChange={(e) => setF({ ...f, perGuestLimit: e.target.value })} />
          </Field>
        </div>
        <Field label="Room categories">
          <CategoryPicker categories={categories} value={categoryIds} onChange={setCategoryIds} />
        </Field>
        <Field label="Channels" required>
          <ChannelPicker value={channels} onChange={setChannels} emptyLabel="Choose at least one" />
        </Field>
        <Checkbox label="Active" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} />
      </div>
    </Modal>
  );
}

export default function Promotions() {
  const [tab, setTab] = useState<'promotions' | 'coupons'>('promotions');
  const [promo, setPromo] = useState<{ item: PromotionDTO | null } | null>(null);
  const [coupon, setCoupon] = useState<{ item: CouponDTO | null } | null>(null);
  const categories = useQuery({ queryKey: ['categories-summary'], queryFn: () => api<{ _id: string; name: string }[]>('/admin/inventory/categories-summary') });
  const promotions = useQuery({ queryKey: ['promotions'], queryFn: () => api<PromotionDTO[]>('/admin/pricing/promotions') });
  const coupons = useQuery({ queryKey: ['coupons'], queryFn: () => api<CouponDTO[]>('/admin/pricing/coupons') });
  const deletePromo = useAction((id: string) => api(`/admin/pricing/promotions/${id}`, { method: 'DELETE' }), { success: 'Promotion deleted', invalidate: [['promotions']] });
  const deleteCoupon = useAction((id: string) => api(`/admin/pricing/coupons/${id}`, { method: 'DELETE' }), { success: 'Coupon deleted', invalidate: [['coupons']] });
  const toggleCoupon = useAction((c: CouponDTO) => api(`/admin/pricing/coupons/${c._id}`, { method: 'PATCH', body: { isActive: !c.isActive } }), { invalidate: [['coupons']] });
  const togglePromo = useAction((p: PromotionDTO) => api(`/admin/pricing/promotions/${p._id}`, { method: 'PATCH', body: { isActive: !p.isActive } }), { invalidate: [['promotions']] });
  const cats = categories.data ?? [];
  const catNames = (ids: string[]) => (ids.length ? ids.map((id) => cats.find((c) => c._id === id)?.name ?? '…').join(', ') : 'All rooms');

  return (
    <div>
      <PageHeader
        title="Promotions & coupons"
        description="Automatic offers and codes guests or staff can apply"
        actions={
          <Button variant="primary" icon={Plus} onClick={() => (tab === 'promotions' ? setPromo({ item: null }) : setCoupon({ item: null }))}>
            {tab === 'promotions' ? 'New promotion' : 'New coupon'}
          </Button>
        }
      />
      <Tabs
        className="mb-4"
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'promotions', label: 'Promotions', count: promotions.data?.length },
          { value: 'coupons', label: 'Coupons', count: coupons.data?.length },
        ]}
      />
      {tab === 'promotions' ? (
        <Card bodyClassName="p-0">
          <DataTable
            rows={promotions.data}
            loading={promotions.isPending}
            error={promotions.isError ? promotions.error : undefined}
            onRetry={() => void promotions.refetch()}
            rowKey={(p) => p._id}
            empty={{ title: 'No promotions yet' }}
            rowClassName={(p) => (p.isActive ? undefined : 'opacity-60')}
            columns={[
              {
                key: 'name',
                header: 'Promotion',
                cell: (p) => (
                  <div>
                    <p className="font-medium text-slate-900">{p.name}</p>
                    {p.description ? <p className="max-w-md truncate text-xs text-slate-500">{p.description}</p> : null}
                  </div>
                ),
              },
              { key: 'disc', header: 'Discount', cell: (p) => <Badge tone="emerald">{describe(p.discount)}</Badge> },
              { key: 'book', header: 'Booking window', cell: (p) => <span className="text-xs">{range(p.bookFrom, p.bookTo)}</span> },
              { key: 'stay', header: 'Arrivals', cell: (p) => <span className="text-xs">{range(p.stayFrom, p.stayTo)}{p.minNights ? ` · ≥${p.minNights} nights` : ''}</span> },
              { key: 'scope', header: 'Applies to', cell: (p) => <span className="text-xs">{catNames(p.categoryIds)} · {p.channels.map((c) => CHANNEL_NAMES[c]).join(', ')}</span> },
              { key: 'web', header: 'Website', cell: (p) => (p.showOnWebsite ? <Badge tone="indigo">Shown</Badge> : <Badge>Hidden</Badge>) },
              {
                key: 'act',
                header: <span className="sr-only">Actions</span>,
                align: 'right',
                cell: (p) => (
                  <span className="inline-flex gap-1">
                    <Button size="sm" variant="ghost" onClick={() => setPromo({ item: p })}>
                      Edit
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => togglePromo.mutate(p)}>
                      {p.isActive ? 'Pause' : 'Activate'}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-rose-600"
                      onClick={async () => {
                        if (await confirmAction({ title: `Delete “${p.name}”?`, tone: 'danger', confirmLabel: 'Delete' })) deletePromo.mutate(p._id);
                      }}
                    >
                      Delete
                    </Button>
                  </span>
                ),
              },
            ]}
          />
        </Card>
      ) : (
        <Card bodyClassName="p-0">
          <DataTable
            rows={coupons.data}
            loading={coupons.isPending}
            error={coupons.isError ? coupons.error : undefined}
            onRetry={() => void coupons.refetch()}
            rowKey={(c) => c._id}
            empty={{ title: 'No coupons yet' }}
            rowClassName={(c) => (c.isActive ? undefined : 'opacity-60')}
            columns={[
              {
                key: 'code',
                header: 'Code',
                cell: (c) => (
                  <div>
                    <p className="font-mono font-semibold text-slate-900">{c.code}</p>
                    {c.description ? <p className="max-w-xs truncate text-xs text-slate-500">{c.description}</p> : null}
                  </div>
                ),
              },
              { key: 'disc', header: 'Discount', cell: (c) => <Badge tone="emerald">{describe(c.discount)}</Badge> },
              { key: 'valid', header: 'Valid', cell: (c) => <span className="text-xs">{range(c.validFrom, c.validTo)}</span> },
              {
                key: 'rules',
                header: 'Conditions',
                cell: (c) => (
                  <span className="text-xs text-slate-600">
                    {[c.minNights ? `≥${c.minNights} nights` : null, c.minAmount ? `≥ ${money(c.minAmount)}` : null, c.stayFrom || c.stayTo ? `arrivals ${range(c.stayFrom, c.stayTo)}` : null, catNames(c.categoryIds)]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                ),
              },
              { key: 'ch', header: 'Channels', cell: (c) => <span className="text-xs">{c.channels.map((ch) => CHANNEL_NAMES[ch]).join(', ')}</span> },
              {
                key: 'usage',
                header: 'Used',
                align: 'right',
                cell: (c) => (
                  <span className="tabular">
                    {c.usedCount}
                    {c.usageLimit ? ` / ${c.usageLimit}` : ''}
                    {c.perGuestLimit ? <span className="block text-xs text-slate-500">{c.perGuestLimit}/guest</span> : null}
                  </span>
                ),
              },
              {
                key: 'act',
                header: <span className="sr-only">Actions</span>,
                align: 'right',
                cell: (c) => (
                  <span className="inline-flex gap-1">
                    <Button size="sm" variant="ghost" onClick={() => setCoupon({ item: c })}>
                      Edit
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => toggleCoupon.mutate(c)}>
                      {c.isActive ? 'Deactivate' : 'Activate'}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-rose-600"
                      onClick={async () => {
                        if (await confirmAction({ title: `Delete ${c.code}?`, message: c.usedCount ? 'Used coupons cannot be deleted — deactivate it instead.' : undefined, tone: 'danger', confirmLabel: 'Delete' }))
                          deleteCoupon.mutate(c._id);
                      }}
                    >
                      Delete
                    </Button>
                  </span>
                ),
              },
            ]}
          />
        </Card>
      )}
      <PromotionDialog promo={promo?.item ?? null} open={!!promo} onClose={() => setPromo(null)} categories={cats} />
      <CouponDialog coupon={coupon?.item ?? null} open={!!coupon} onClose={() => setCoupon(null)} categories={cats} />
    </div>
  );
}
