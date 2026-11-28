import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  addDays,
  diffDays,
  PAYMENT_METHODS,
  type BookingDTO,
  type BookingRoomDTO,
  type PaymentMethod,
  type RoomDTO,
} from '@hms/shared';
import { Modal } from '@/components/overlay';
import { Button, Checkbox, Field, Input, MoneyInput, Notice, Select, Textarea } from '@/components/ui';
import { api } from '@/lib/api';
import { fmtDate, methodLabel, money, toPaise, toRupeesInput, useToday } from '@/lib/format';
import { EMAIL_RE, idempotencyFor, PHONE_RE } from '@/lib/hooks';
import { useAction } from '@/lib/query';

export interface ModResult {
  booking: BookingDTO;
  warnings: string[];
}

const invalidateFor = (id: string) => [['booking', id], ['bookings'], ['board'], ['dashboard'], ['register'], ['payments'], ['inventory']];

interface DialogProps {
  booking: BookingDTO;
  open: boolean;
  onClose: () => void;
}

/* ───────── Dates ───────── */

export function ChangeDatesDialog({ booking, open, onClose }: DialogProps) {
  const [checkIn, setCheckIn] = useState(booking.checkIn);
  const [checkOut, setCheckOut] = useState(booking.checkOut);
  useEffect(() => {
    if (open) {
      setCheckIn(booking.checkIn);
      setCheckOut(booking.checkOut);
    }
  }, [open, booking.checkIn, booking.checkOut]);
  const nights = diffDays(checkIn, checkOut);
  const mutation = useAction(
    () => api<ModResult>(`/admin/bookings/${booking._id}/dates`, { method: 'POST', body: { checkIn, checkOut, expectedVersion: booking.version } }),
    { success: 'Dates updated', invalidate: invalidateFor(booking._id), onSuccess: onClose },
  );
  const checkedIn = booking.status === 'CHECKED_IN';
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Change dates"
      description="Only the nights that change are released or consumed. Kept nights keep their rate; new nights use current rates."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={mutation.isPending} disabled={nights < 1 || (checkIn === booking.checkIn && checkOut === booking.checkOut)} onClick={() => mutation.mutate()}>
            Update dates
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Check-in" hint={checkedIn ? 'Guest has checked in — arrival date is fixed' : undefined}>
          <Input type="date" value={checkIn} disabled={checkedIn} onChange={(e) => e.target.value && setCheckIn(e.target.value)} />
        </Field>
        <Field label="Check-out">
          <Input type="date" value={checkOut} min={addDays(checkIn, 1)} onChange={(e) => e.target.value && setCheckOut(e.target.value)} />
        </Field>
      </div>
      <p className="mt-3 text-sm text-slate-600">{nights >= 1 ? `${nights} night${nights > 1 ? 's' : ''} (was ${booking.nights})` : 'Check-out must be after check-in'}</p>
    </Modal>
  );
}

/* ───────── Rooms ───────── */

export function AddRoomDialog({ booking, open, onClose }: DialogProps) {
  const [categoryId, setCategoryId] = useState('');
  const [adults, setAdults] = useState(2);
  const [children, setChildren] = useState(0);
  const [rate, setRate] = useState('');
  const categories = useQuery({ queryKey: ['categories-summary'], queryFn: () => api<{ _id: string; name: string }[]>('/admin/inventory/categories-summary'), enabled: open });
  const mutation = useAction(
    () =>
      api<ModResult>(`/admin/bookings/${booking._id}/rooms`, {
        method: 'POST',
        body: { categoryId, adults, children, nightlyRate: rate ? toPaise(rate) : null, expectedVersion: booking.version },
      }),
    { success: 'Room added', invalidate: invalidateFor(booking._id), onSuccess: onClose },
  );
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add a room"
      description={`${fmtDate(booking.checkIn)} → ${fmtDate(booking.checkOut)} · availability is checked for every night`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!categoryId} loading={mutation.isPending} onClick={() => mutation.mutate()}>
            Add room
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Room category" className="sm:col-span-2">
          <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">Choose…</option>
            {categories.data?.map((c) => (
              <option key={c._id} value={c._id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Adults">
          <Input type="number" min={1} max={10} value={adults} onChange={(e) => setAdults(Math.max(1, Number(e.target.value)))} />
        </Field>
        <Field label="Children">
          <Input type="number" min={0} max={10} value={children} onChange={(e) => setChildren(Math.max(0, Number(e.target.value)))} />
        </Field>
        <Field label="Nightly rate override" hint="Leave empty to use the rate plan" className="sm:col-span-2">
          <MoneyInput value={rate} onChange={(e) => setRate(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

export function AssignRoomDialog({ booking, line, onClose }: { booking: BookingDTO; line: BookingRoomDTO | null; onClose: () => void }) {
  const [roomId, setRoomId] = useState('');
  const [keepRate, setKeepRate] = useState(true);
  useEffect(() => {
    setRoomId(line?.roomId ?? '');
    setKeepRate(true);
  }, [line]);
  const rooms = useQuery({ queryKey: ['rooms', 'all-active'], queryFn: () => api<RoomDTO[]>('/admin/rooms', { query: { status: 'ACTIVE' } }), enabled: !!line });
  const grouped = useMemo(() => {
    const map = new Map<string, RoomDTO[]>();
    for (const r of rooms.data ?? []) map.set(r.categoryName ?? 'Other', [...(map.get(r.categoryName ?? 'Other') ?? []), r]);
    return [...map.entries()];
  }, [rooms.data]);
  const target = rooms.data?.find((r) => r._id === roomId);
  const categoryChange = !!target && !!line && target.categoryId !== line.categoryId;
  const mutation = useAction(
    (rid: string | null) =>
      api<ModResult>(`/admin/bookings/${booking._id}/rooms/${line!._id}/assign`, { method: 'POST', body: { roomId: rid, keepRate, expectedVersion: booking.version } }),
    { success: (_d, rid) => (rid ? 'Room assigned' : 'Room unassigned'), invalidate: invalidateFor(booking._id), onSuccess: onClose },
  );
  return (
    <Modal
      open={!!line}
      onClose={onClose}
      title={line?.roomNumber ? `Move from room ${line.roomNumber}` : 'Assign a room'}
      description={booking.status === 'CHECKED_IN' ? 'The guest is in house: the move applies from tonight; past nights stay on the old room.' : 'The room must be free on every night of the stay.'}
      footer={
        <>
          {line?.roomId && booking.status !== 'CHECKED_IN' ? (
            <Button variant="ghost" className="mr-auto" loading={mutation.isPending && mutation.variables === null} onClick={() => mutation.mutate(null)}>
              Unassign
            </Button>
          ) : null}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!roomId || roomId === line?.roomId} loading={mutation.isPending && mutation.variables !== null} onClick={() => mutation.mutate(roomId)}>
            Assign
          </Button>
        </>
      }
    >
      <Field label="Room">
        <Select value={roomId} onChange={(e) => setRoomId(e.target.value)}>
          <option value="">Choose a room…</option>
          {grouped.map(([cat, list]) => (
            <optgroup key={cat} label={cat}>
              {list.map((r) => (
                <option key={r._id} value={r._id}>
                  Room {r.number}
                  {r._id === line?.roomId ? ' (current)' : ''}
                </option>
              ))}
            </optgroup>
          ))}
        </Select>
      </Field>
      {categoryChange ? (
        <div className="mt-3 space-y-2">
          <Notice tone="amber">
            This moves the line from {line?.categoryName} to {target?.categoryName}; inventory moves with it.
          </Notice>
          <Checkbox label="Keep the current rate (complimentary upgrade)" checked={keepRate} onChange={(e) => setKeepRate(e.target.checked)} />
        </div>
      ) : null}
    </Modal>
  );
}

export function OccupancyDialog({ booking, line, onClose }: { booking: BookingDTO; line: BookingRoomDTO | null; onClose: () => void }) {
  const [adults, setAdults] = useState(2);
  const [children, setChildren] = useState(0);
  useEffect(() => {
    if (line) {
      setAdults(line.adults);
      setChildren(line.children);
    }
  }, [line]);
  const mutation = useAction(
    () => api<ModResult>(`/admin/bookings/${booking._id}/rooms/${line!._id}/occupancy`, { method: 'PATCH', body: { adults, children, expectedVersion: booking.version } }),
    { success: 'Occupancy updated', invalidate: invalidateFor(booking._id), onSuccess: onClose },
  );
  return (
    <Modal
      open={!!line}
      onClose={onClose}
      title={`Guests in ${line?.categoryName ?? 'room'}`}
      description="Extra-guest charges are recalculated."
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={mutation.isPending} onClick={() => mutation.mutate()}>
            Save
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Adults">
          <Input type="number" min={1} max={10} value={adults} onChange={(e) => setAdults(Math.max(1, Number(e.target.value)))} />
        </Field>
        <Field label="Children">
          <Input type="number" min={0} max={10} value={children} onChange={(e) => setChildren(Math.max(0, Number(e.target.value)))} />
        </Field>
      </div>
    </Modal>
  );
}

/* ───────── Guest ───────── */

export function GuestDialog({ booking, open, onClose }: DialogProps) {
  const [g, setG] = useState({ ...booking.guest });
  const [specialRequests, setSpecialRequests] = useState(booking.specialRequests ?? '');
  const [preferred, setPreferred] = useState<PaymentMethod | ''>(booking.preferredPaymentMethod ?? '');
  useEffect(() => {
    if (open) {
      setG({ ...booking.guest });
      setSpecialRequests(booking.specialRequests ?? '');
      setPreferred(booking.preferredPaymentMethod ?? '');
    }
  }, [open, booking]);
  const invalid = g.name.trim().length < 2 ? 'Enter the guest name' : !PHONE_RE.test(g.phone.trim()) ? 'Enter a valid phone number' : g.email && !EMAIL_RE.test(g.email) ? 'Enter a valid email' : null;
  const mutation = useAction(
    () =>
      api<ModResult>(`/admin/bookings/${booking._id}/guest`, {
        method: 'PATCH',
        body: {
          guest: { name: g.name.trim(), phone: g.phone.trim(), email: g.email?.trim() || '', address: g.address || undefined, city: g.city || undefined, country: g.country || undefined },
          specialRequests: specialRequests.trim() || null,
          preferredPaymentMethod: preferred || null,
          expectedVersion: booking.version,
        },
      }),
    { success: 'Guest details saved', invalidate: invalidateFor(booking._id), onSuccess: onClose },
  );
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Guest details"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!!invalid} loading={mutation.isPending} onClick={() => mutation.mutate()}>
            Save
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name" required>
          <Input value={g.name} onChange={(e) => setG({ ...g, name: e.target.value })} />
        </Field>
        <Field label="Phone" required>
          <Input value={g.phone} onChange={(e) => setG({ ...g, phone: e.target.value })} />
        </Field>
        <Field label="Email">
          <Input type="email" value={g.email ?? ''} onChange={(e) => setG({ ...g, email: e.target.value })} />
        </Field>
        <Field label="City">
          <Input value={g.city ?? ''} onChange={(e) => setG({ ...g, city: e.target.value })} />
        </Field>
        <Field label="Address" className="sm:col-span-2">
          <Input value={g.address ?? ''} onChange={(e) => setG({ ...g, address: e.target.value })} />
        </Field>
        <Field label="Country">
          <Input value={g.country ?? ''} onChange={(e) => setG({ ...g, country: e.target.value })} />
        </Field>
        <Field label="Preferred payment method">
          <Select value={preferred} onChange={(e) => setPreferred(e.target.value as PaymentMethod | '')}>
            <option value="">Not specified</option>
            {PAYMENT_METHODS.map((m) => (
              <option key={m} value={m}>
                {methodLabel(m)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Special requests" className="sm:col-span-2">
          <Textarea rows={3} value={specialRequests} onChange={(e) => setSpecialRequests(e.target.value)} />
        </Field>
      </div>
      {invalid ? <p className="mt-2 text-xs text-rose-600">{invalid}</p> : null}
    </Modal>
  );
}

/* ───────── Pricing ───────── */

export function PricingDialog({ booking, open, onClose }: DialogProps) {
  const current = booking.pricing.discounts.find((d) => d.type === 'MANUAL');
  const [rates, setRates] = useState<Record<string, string>>({});
  const [discountMode, setDiscountMode] = useState<'keep' | 'set' | 'remove'>('keep');
  const [kind, setKind] = useState<'AMOUNT' | 'PERCENT'>('AMOUNT');
  const [value, setValue] = useState('');
  const [reason, setReason] = useState('');
  const [commissionPct, setCommissionPct] = useState(booking.otaCommission?.percent != null ? String(booking.otaCommission.percent) : '');
  const [commissionAmt, setCommissionAmt] = useState(toRupeesInput(booking.otaCommission?.amount ?? 0));
  useEffect(() => {
    if (open) {
      setRates({});
      setDiscountMode('keep');
      setValue('');
      setReason(current?.label ?? '');
      setCommissionPct(booking.otaCommission?.percent != null ? String(booking.otaCommission.percent) : '');
      setCommissionAmt(toRupeesInput(booking.otaCommission?.amount ?? 0));
    }
  }, [open, booking, current?.label]);

  const body = () => {
    const out: Record<string, unknown> = { expectedVersion: booking.version };
    const lineRates = Object.entries(rates)
      .filter(([, v]) => v !== '')
      .map(([lineId, v]) => ({ lineId, nightlyRate: toPaise(v) }));
    if (lineRates.length) out.lineRates = lineRates;
    if (discountMode === 'remove') out.manualDiscount = null;
    if (discountMode === 'set') out.manualDiscount = { kind, value: kind === 'AMOUNT' ? toPaise(value) : Number(value), reason: reason.trim() || undefined };
    if (booking.source === 'OTA') {
      out.otaCommission = commissionPct !== '' ? { amount: 0, percent: Number(commissionPct) } : { amount: toPaise(commissionAmt || '0'), percent: null };
    }
    return out;
  };
  const invalid =
    Object.values(rates).some((v) => v !== '' && !(toPaise(v) >= 0)) || (discountMode === 'set' && !(Number(value) > 0)) || (commissionPct !== '' && !(Number(commissionPct) >= 0 && Number(commissionPct) <= 50));
  const mutation = useAction(() => api<ModResult>(`/admin/bookings/${booking._id}/pricing`, { method: 'PATCH', body: body() }), {
    success: 'Pricing updated',
    invalidate: invalidateFor(booking._id),
    onSuccess: onClose,
  });
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Adjust pricing"
      size="lg"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={invalid} loading={mutation.isPending} onClick={() => mutation.mutate()}>
            Apply
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <section>
          <h3 className="text-sm font-semibold text-slate-900">Nightly room rate</h3>
          <p className="text-xs text-slate-500">Sets the same rate for every night of a room. Leave empty to keep the current rates.</p>
          <div className="mt-2 space-y-2">
            {booking.rooms.map((l) => (
              <div key={l._id} className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-slate-50 px-3 py-2 text-sm">
                <span>
                  {l.categoryName}
                  {l.roomNumber ? ` · Room ${l.roomNumber}` : ''}{' '}
                  <span className="text-slate-500">(now {[...new Set(l.nightly.map((n) => money(n.rate)))].join(' / ')})</span>
                </span>
                <MoneyInput className="w-36" placeholder="New rate" value={rates[l._id] ?? ''} onChange={(e) => setRates((r) => ({ ...r, [l._id]: e.target.value }))} aria-label={`New nightly rate for ${l.categoryName}`} />
              </div>
            ))}
          </div>
        </section>
        <section>
          <h3 className="text-sm font-semibold text-slate-900">Manual discount</h3>
          <p className="text-xs text-slate-500">Current: {current ? `${current.label} — ${money(current.amount)}` : 'none'}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Select className="w-44" value={discountMode} onChange={(e) => setDiscountMode(e.target.value as 'keep' | 'set' | 'remove')} aria-label="Discount action">
              <option value="keep">Keep as is</option>
              <option value="set">Set a discount</option>
              {current ? <option value="remove">Remove discount</option> : null}
            </Select>
            {discountMode === 'set' ? (
              <>
                <Select className="w-32" value={kind} onChange={(e) => setKind(e.target.value as 'AMOUNT' | 'PERCENT')} aria-label="Discount type">
                  <option value="AMOUNT">Amount ₹</option>
                  <option value="PERCENT">Percent %</option>
                </Select>
                <Input className="w-28" type="number" min={0} step="0.01" value={value} onChange={(e) => setValue(e.target.value)} aria-label="Discount value" />
                <Input className="min-w-40 flex-1" placeholder="Reason" value={reason} onChange={(e) => setReason(e.target.value)} />
              </>
            ) : null}
          </div>
        </section>
        {booking.source === 'OTA' ? (
          <section>
            <h3 className="text-sm font-semibold text-slate-900">OTA commission</h3>
            <p className="text-xs text-slate-500">Kept separate from revenue. Enter a percentage, or clear it and enter a fixed amount.</p>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              <Field label="Commission %">
                <Input type="number" min={0} max={50} step="0.1" value={commissionPct} onChange={(e) => setCommissionPct(e.target.value)} />
              </Field>
              <Field label="Fixed amount (used when % is empty)">
                <MoneyInput value={commissionAmt} disabled={commissionPct !== ''} onChange={(e) => setCommissionAmt(e.target.value)} />
              </Field>
            </div>
          </section>
        ) : null}
      </div>
    </Modal>
  );
}

/* ───────── Payments ───────── */

export function PaymentDialog({ booking, mode, onClose }: { booking: BookingDTO; mode: 'PAYMENT' | 'REFUND' | null; onClose: () => void }) {
  const today = useToday();
  const [method, setMethod] = useState<PaymentMethod>('UPI');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [paidAt, setPaidAt] = useState(today);
  const [stage, setStage] = useState<'' | 'ADVANCE' | 'FINAL'>('');
  const [note, setNote] = useState('');
  const attempt = useRef<{ key: string; body: string } | null>(null);
  useEffect(() => {
    if (mode) {
      const suggested = mode === 'REFUND' ? booking.finance.refundDue : booking.finance.balanceDue;
      setAmount(suggested ? toRupeesInput(suggested) : '');
      setMethod(mode === 'REFUND' ? 'UPI' : booking.preferredPaymentMethod ?? 'UPI');
      setReference('');
      setPaidAt(today);
      setStage('');
      setNote('');
      attempt.current = null;
    }
  }, [mode, booking, today]);
  const paise = toPaise(amount);
  const max = mode === 'REFUND' ? booking.finance.netPaid : undefined;
  const invalid = !(paise > 0) || (max !== undefined && paise > max);
  const mutation = useAction(
    () => {
      const body = {
        method,
        amount: paise,
        reference: method === 'CASH' ? null : reference.trim() || null,
        paidAt: paidAt || null,
        note: note.trim() || null,
        ...(mode === 'PAYMENT' ? { stage: stage || null } : {}),
      };
      return api(`/admin/bookings/${booking._id}/${mode === 'REFUND' ? 'refunds' : 'payments'}`, { method: 'POST', body, idempotencyKey: idempotencyFor(attempt, body) });
    },
    {
      success: mode === 'REFUND' ? 'Refund recorded' : 'Payment recorded',
      invalidate: invalidateFor(booking._id),
      onSuccess: () => {
        attempt.current = null;
        onClose();
      },
    },
  );
  return (
    <Modal
      open={!!mode}
      onClose={onClose}
      title={mode === 'REFUND' ? 'Record a refund' : 'Record a payment'}
      description={
        mode === 'REFUND'
          ? `Net amount received so far: ${money(booking.finance.netPaid)}. Refund due: ${money(booking.finance.refundDue)}.`
          : `Balance due: ${money(booking.finance.balanceDue)}. Cash goes to the cash collection; UPI and bank transfers to bank.`
      }
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={invalid} loading={mutation.isPending} onClick={() => mutation.mutate()}>
            {mode === 'REFUND' ? 'Record refund' : 'Record payment'}
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Method">
          <Select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
            {PAYMENT_METHODS.map((m) => (
              <option key={m} value={m}>
                {methodLabel(m)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Amount" required error={max !== undefined && paise > max ? `Cannot exceed ${money(max)}` : undefined}>
          <MoneyInput value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label={method === 'UPI' ? 'UPI transaction ref (UTR)' : 'Reference'} hint={method === 'CASH' ? 'Not needed for cash' : 'A reference can be recorded only once'}>
          <Input value={reference} disabled={method === 'CASH'} onChange={(e) => setReference(e.target.value)} />
        </Field>
        <Field label={mode === 'REFUND' ? 'Refunded on' : 'Received on'}>
          <Input type="date" max={today} value={paidAt} onChange={(e) => setPaidAt(e.target.value)} />
        </Field>
        {mode === 'PAYMENT' ? (
          <Field label="Stage" hint={`Auto: advance if received before ${fmtDate(booking.checkIn)}`}>
            <Select value={stage} onChange={(e) => setStage(e.target.value as '' | 'ADVANCE' | 'FINAL')}>
              <option value="">Auto</option>
              <option value="ADVANCE">Advance</option>
              <option value="FINAL">Final / remaining</option>
            </Select>
          </Field>
        ) : null}
        <Field label="Note" className={mode === 'PAYMENT' ? '' : 'sm:col-span-2'}>
          <Input value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

/* ───────── Cancellation & no-show ───────── */

export function CancelDialog({ booking, open, onClose, policyFee }: DialogProps & { policyFee: { feePercent: number; fee: number; daysBefore: number } }) {
  const [reason, setReason] = useState('');
  const [mode, setMode] = useState<'policy' | 'percent' | 'amount'>('policy');
  const [percent, setPercent] = useState('');
  const [amount, setAmount] = useState('');
  useEffect(() => {
    if (open) {
      setReason('');
      setMode('policy');
      setPercent(String(policyFee.feePercent));
      setAmount(toRupeesInput(policyFee.fee));
    }
  }, [open, policyFee]);
  const fee = mode === 'policy' ? policyFee.fee : mode === 'percent' ? Math.round((booking.pricing.grandTotal * Number(percent || 0)) / 100) : toPaise(amount || '0');
  const refund = Math.max(0, booking.finance.netPaid - fee);
  const invalid = reason.trim().length < 3 || !(fee >= 0) || fee > booking.pricing.grandTotal;
  const mutation = useAction(
    () =>
      api<ModResult>(`/admin/bookings/${booking._id}/cancel`, {
        method: 'POST',
        body: {
          reason: reason.trim(),
          ...(mode === 'percent' ? { feePercent: Number(percent) } : mode === 'amount' ? { fee: toPaise(amount || '0') } : {}),
          expectedVersion: booking.version,
        },
      }),
    { success: 'Booking cancelled — inventory released', invalidate: invalidateFor(booking._id), onSuccess: onClose },
  );
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Cancel ${booking.ref}`}
      description={`Policy for ${policyFee.daysBefore >= 0 ? `${policyFee.daysBefore} day(s) before arrival` : 'after the arrival date'}: ${policyFee.feePercent}% (${money(policyFee.fee)})`}
      footer={
        <>
          <Button onClick={onClose}>Keep booking</Button>
          <Button variant="danger" disabled={invalid} loading={mutation.isPending} onClick={() => mutation.mutate()}>
            Cancel booking
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Reason" required>
          <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <Field label="Cancellation fee">
          <div className="flex flex-wrap gap-2">
            <Select className="w-52" value={mode} onChange={(e) => setMode(e.target.value as 'policy' | 'percent' | 'amount')} aria-label="Fee mode">
              <option value="policy">Policy fee ({policyFee.feePercent}%)</option>
              <option value="percent">Custom percentage</option>
              <option value="amount">Custom amount</option>
            </Select>
            {mode === 'percent' ? <Input className="w-28" type="number" min={0} max={100} value={percent} onChange={(e) => setPercent(e.target.value)} aria-label="Fee %" /> : null}
            {mode === 'amount' ? <MoneyInput className="w-36" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="Fee amount" /> : null}
          </div>
        </Field>
        <Notice tone="gray">
          Fee {money(fee)} · received so far {money(booking.finance.netPaid)} · {refund ? `refund due ${money(refund)}` : `balance due ${money(Math.max(0, fee - booking.finance.netPaid))}`}
        </Notice>
      </div>
    </Modal>
  );
}

export function NoShowDialog({ booking, open, onClose, defaultPercent }: DialogProps & { defaultPercent: number }) {
  const [amount, setAmount] = useState('');
  useEffect(() => {
    if (open) setAmount(toRupeesInput(Math.round((booking.pricing.grandTotal * defaultPercent) / 100)));
  }, [open, booking.pricing.grandTotal, defaultPercent]);
  const mutation = useAction(
    () => api<ModResult>(`/admin/bookings/${booking._id}/status`, { method: 'POST', body: { action: 'no-show', noShowFee: toPaise(amount || '0'), expectedVersion: booking.version } }),
    { success: 'Marked as no-show — inventory released', invalidate: invalidateFor(booking._id), onSuccess: onClose },
  );
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Mark as no-show"
      description="Releases every night of the stay and charges the no-show fee."
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="danger" disabled={!(toPaise(amount || '0') >= 0)} loading={mutation.isPending} onClick={() => mutation.mutate()}>
            Mark no-show
          </Button>
        </>
      }
    >
      <Field label="No-show fee" hint={`Policy: ${defaultPercent}% of ${money(booking.pricing.grandTotal)}`}>
        <MoneyInput value={amount} onChange={(e) => setAmount(e.target.value)} />
      </Field>
    </Modal>
  );
}

export function DecisionDialog({ booking, approve, onClose }: { booking: BookingDTO; approve: boolean | null; onClose: () => void }) {
  const [note, setNote] = useState('');
  const [fee, setFee] = useState('');
  useEffect(() => {
    if (approve !== null) {
      setNote('');
      setFee(toRupeesInput(booking.cancellation?.fee ?? 0));
    }
  }, [approve, booking.cancellation?.fee]);
  const mutation = useAction(
    () =>
      api<ModResult>(`/admin/bookings/${booking._id}/cancellation-request/decision`, {
        method: 'POST',
        body: { approve, note: note.trim() || null, ...(approve ? { fee: toPaise(fee || '0') } : {}), expectedVersion: booking.version },
      }),
    { success: approve ? 'Cancellation approved' : 'Cancellation request rejected', invalidate: invalidateFor(booking._id), onSuccess: onClose },
  );
  return (
    <Modal
      open={approve !== null}
      onClose={onClose}
      title={approve ? 'Approve cancellation' : 'Reject cancellation request'}
      description={booking.cancellation?.requestReason ? `Guest's reason: “${booking.cancellation.requestReason}”` : undefined}
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>Back</Button>
          <Button variant={approve ? 'danger' : 'primary'} loading={mutation.isPending} onClick={() => mutation.mutate()}>
            {approve ? 'Approve & cancel' : 'Reject request'}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {approve ? (
          <Field label="Cancellation fee" hint={`Policy fee at request time: ${booking.cancellation?.feePercent ?? 0}%`}>
            <MoneyInput value={fee} onChange={(e) => setFee(e.target.value)} />
          </Field>
        ) : null}
        <Field label="Note to the guest (optional)">
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}
