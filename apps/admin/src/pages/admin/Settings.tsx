import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { GUEST_PAYMENT_METHODS, PAYMENT_METHODS, type SettingsDTO } from '@hms/shared';
import { DaysOfWeekPicker, ToggleChips } from '@/components/pickers';
import { Button, Card, Checkbox, cn, Field, Input, Loading, ErrorState, MoneyInput, Notice, PageHeader, Select, Textarea } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { methodLabel, toPaise, toRupeesInput } from '@/lib/format';
import { errorMessage } from '@/lib/query';
import { TagInput } from '../content/shared';

type Section = keyof Omit<SettingsDTO, 'updatedAt'>;

const SECTIONS: { key: Section; label: string; description: string }[] = [
  { key: 'hotel', label: 'Hotel', description: 'Name, contact details shown on invoices, time zone and check-in/out times' },
  { key: 'booking', label: 'Booking', description: 'Holds, confirmation, booking window, room assignment and weekend nights' },
  { key: 'cancellation', label: 'Cancellation', description: 'Fees by days before arrival, guest self-service and no-show fee' },
  { key: 'payments', label: 'Payments', description: 'Payment methods and the hotel UPI ID shown to guests' },
  { key: 'guarantee', label: 'No-show protection', description: 'UPI advance, pay-at-hotel safeguards and automatic release of unconfirmed bookings' },
  { key: 'finance', label: 'Finance rules', description: 'How the register, monthly summary and reports count revenue and collections' },
  { key: 'tax', label: 'Tax', description: 'GST slabs added on top of room prices' },
  { key: 'notifications', label: 'Notifications', description: 'Staff recipients and check-in reminder timing' },
  { key: 'channels', label: 'Channels', description: 'Defaults for OTA / channel-manager connections' },
];

function useSave(section: Section) {
  const qc = useQueryClient();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (body: unknown) => {
    setSaving(true);
    setError(null);
    try {
      const next = await api<SettingsDTO>(`/admin/settings/${section}`, { method: 'PUT', body });
      qc.setQueryData(['settings'], next);
      void qc.invalidateQueries({ queryKey: ['summary'] });
      void qc.invalidateQueries({ queryKey: ['register'] });
      toast.success('Settings saved');
    } catch (err) {
      const details = err instanceof ApiError && Array.isArray(err.details) ? (err.details as { path: string; message: string }[]) : [];
      setError(details.length ? details.map((d) => `${d.path}: ${d.message}`).join(' · ') : errorMessage(err));
    } finally {
      setSaving(false);
    }
  };
  return { save, saving, error };
}

function SectionCard({ title, description, children, onSave, saving, error }: { title: string; description: string; children: ReactNode; onSave: () => void; saving: boolean; error: string | null }) {
  return (
    <Card
      title={title}
      description={description}
      actions={
        <Button variant="primary" loading={saving} onClick={onSave}>
          Save
        </Button>
      }
    >
      {error ? (
        <Notice tone="rose" className="mb-4">
          {error}
        </Notice>
      ) : null}
      {children}
    </Card>
  );
}

function HotelSection({ value }: { value: SettingsDTO['hotel'] }) {
  const [f, setF] = useState(value);
  useEffect(() => setF(value), [value]);
  const { save, saving, error } = useSave('hotel');
  return (
    <SectionCard title="Hotel" description="Used on invoices, emails and for “today” in reports" onSave={() => save({ ...f, currency: 'INR' })} saving={saving} error={error}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Hotel name">
          <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </Field>
        <Field label="Time zone" hint="IANA name, e.g. Asia/Kolkata">
          <Input value={f.timezone} onChange={(e) => setF({ ...f, timezone: e.target.value })} />
        </Field>
        <Field label="Check-in time">
          <Input type="time" value={f.checkInTime} onChange={(e) => setF({ ...f, checkInTime: e.target.value })} />
        </Field>
        <Field label="Check-out time">
          <Input type="time" value={f.checkOutTime} onChange={(e) => setF({ ...f, checkOutTime: e.target.value })} />
        </Field>
        <Field label="Address" className="sm:col-span-2">
          <Input value={f.address ?? ''} onChange={(e) => setF({ ...f, address: e.target.value })} />
        </Field>
        <Field label="Phone">
          <Input value={f.phone ?? ''} onChange={(e) => setF({ ...f, phone: e.target.value })} />
        </Field>
        <Field label="Email">
          <Input value={f.email ?? ''} onChange={(e) => setF({ ...f, email: e.target.value })} />
        </Field>
        <Field label="GSTIN" hint="Printed on invoices when set">
          <Input value={f.gstin ?? ''} onChange={(e) => setF({ ...f, gstin: e.target.value.toUpperCase() })} />
        </Field>
        <Field label="Currency">
          <Input value="INR (₹)" disabled />
        </Field>
      </div>
    </SectionCard>
  );
}

function BookingSection({ value }: { value: SettingsDTO['booking'] }) {
  const [f, setF] = useState(value);
  useEffect(() => setF(value), [value]);
  const { save, saving, error } = useSave('booking');
  const num = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: Number(e.target.value) });
  return (
    <SectionCard title="Booking" description="Website and staff booking behaviour" onSave={() => save(f)} saving={saving} error={error}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Room hold during checkout (minutes)" hint="Rooms are reserved while a guest completes the form">
          <Input type="number" min={5} max={60} value={f.holdMinutes} onChange={num('holdMinutes')} />
        </Field>
        <Field label="Website bookings start as">
          <Select value={f.directBookingInitialStatus} onChange={(e) => setF({ ...f, directBookingInitialStatus: e.target.value as 'PENDING' | 'CONFIRMED' })}>
            <option value="CONFIRMED">Confirmed immediately</option>
            <option value="PENDING">Pending staff confirmation</option>
          </Select>
        </Field>
        <Field label="Auto-cancel unconfirmed bookings after (hours)" hint="0 = never">
          <Input type="number" min={0} max={720} value={f.pendingExpiryHours} onChange={num('pendingExpiryHours')} />
        </Field>
        <Field label="Bookable up to (days ahead)">
          <Input type="number" min={1} max={730} value={f.maxAdvanceDays} onChange={num('maxAdvanceDays')} />
        </Field>
        <Field label="Max rooms per online booking">
          <Input type="number" min={1} max={20} value={f.maxRoomsPerBooking} onChange={num('maxRoomsPerBooking')} />
        </Field>
        <Field label="Max nights per stay">
          <Input type="number" min={1} max={90} value={f.maxNights} onChange={num('maxNights')} />
        </Field>
        <Field label="Booking reference prefix" hint="2–5 letters, e.g. ARN → ARN-261120-7KQ2Z">
          <Input value={f.refPrefix} maxLength={5} onChange={(e) => setF({ ...f, refPrefix: e.target.value.toUpperCase() })} />
        </Field>
        <Field label="Inventory horizon (days)" hint="How far ahead inventory is prepared">
          <Input type="number" min={90} max={730} value={f.inventoryHorizonDays} onChange={num('inventoryHorizonDays')} />
        </Field>
        <Field label="Weekend nights (weekend price applies)" hint="A night is named by the day it starts: Fri + Sat = Friday and Saturday nights" className="sm:col-span-2">
          <DaysOfWeekPicker value={f.weekendNights} onChange={(v) => setF({ ...f, weekendNights: v })} />
        </Field>
        <div className="space-y-2 sm:col-span-2">
          <Checkbox label="Assign physical rooms automatically when a booking is made" checked={f.autoAssignRooms} onChange={(e) => setF({ ...f, autoAssignRooms: e.target.checked })} />
          <Checkbox label="Allow a coupon on top of an automatic promotion" checked={f.allowCouponWithPromotion} onChange={(e) => setF({ ...f, allowCouponWithPromotion: e.target.checked })} />
        </div>
      </div>
    </SectionCard>
  );
}

function CancellationSection({ value }: { value: SettingsDTO['cancellation'] }) {
  const [f, setF] = useState(value);
  useEffect(() => setF(value), [value]);
  const { save, saving, error } = useSave('cancellation');
  const rules = [...f.rules];
  return (
    <SectionCard title="Cancellation policy" description="The fee is a percentage of the booking total, by days remaining before arrival" onSave={() => save({ ...f, rules: [...f.rules].sort((a, b) => b.daysBefore - a.daysBefore) })} saving={saving} error={error}>
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Guest cancellations">
            <Select value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value as 'AUTO' | 'REQUEST' })}>
              <option value="REQUEST">Guest requests, staff approve</option>
              <option value="AUTO">Cancelled immediately under the policy</option>
            </Select>
          </Field>
          <Field label="No-show fee (% of total)">
            <Input type="number" min={0} max={100} value={f.noShowFeePercent} onChange={(e) => setF({ ...f, noShowFeePercent: Number(e.target.value) })} />
          </Field>
        </div>
        <Checkbox label="Guests may cancel online (direct bookings only; OTA bookings are cancelled with the OTA)" checked={f.allowGuestCancellation} onChange={(e) => setF({ ...f, allowGuestCancellation: e.target.checked })} />
        <div>
          <p className="mb-2 text-xs font-medium text-slate-700">Fee rules</p>
          <div className="space-y-2">
            {rules.map((r, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-slate-600">At least</span>
                <Input type="number" min={0} max={365} className="w-20" value={r.daysBefore} onChange={(e) => setF({ ...f, rules: rules.map((x, n) => (n === i ? { ...x, daysBefore: Number(e.target.value) } : x)) })} aria-label="Days before arrival" />
                <span className="text-slate-600">days before arrival → fee</span>
                <Input type="number" min={0} max={100} className="w-20" value={r.feePercent} onChange={(e) => setF({ ...f, rules: rules.map((x, n) => (n === i ? { ...x, feePercent: Number(e.target.value) } : x)) })} aria-label="Fee percent" />
                <span className="text-slate-600">%</span>
                <Button size="icon" variant="ghost" className="text-rose-600" disabled={rules.length === 1} onClick={() => setF({ ...f, rules: rules.filter((_, n) => n !== i) })} aria-label="Remove rule">
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
          </div>
          <Button size="sm" className="mt-2" icon={Plus} disabled={rules.length >= 10} onClick={() => setF({ ...f, rules: [...rules, { daysBefore: 0, feePercent: 100 }] })}>
            Add rule
          </Button>
          <p className="mt-2 text-xs text-slate-500">The first rule whose day count is reached applies. Arrivals in the past use the last rule.</p>
        </div>
        <Field label="Policy text shown to guests">
          <Textarea rows={3} value={f.policyText} onChange={(e) => setF({ ...f, policyText: e.target.value })} />
        </Field>
      </div>
    </SectionCard>
  );
}

function PaymentsSection({ value }: { value: SettingsDTO['payments'] }) {
  const [f, setF] = useState(value);
  useEffect(() => setF(value), [value]);
  const { save, saving, error } = useSave('payments');
  return (
    <SectionCard title="Payments" description="No payment gateway: guests pay cash at the hotel or by UPI; staff verify UPI references" onSave={() => save(f)} saving={saving} error={error}>
      <div className="space-y-4">
        <Field label="Methods staff can record">
          <ToggleChips options={PAYMENT_METHODS.map((m) => ({ value: m, label: methodLabel(m) }))} value={f.enabledMethods} onChange={(v) => setF({ ...f, enabledMethods: v })} />
        </Field>
        <Field label="Methods guests can choose">
          <ToggleChips options={GUEST_PAYMENT_METHODS.map((m) => ({ value: m, label: m === 'CASH' ? 'Pay at hotel (cash)' : 'UPI' }))} value={f.guestMethods} onChange={(v) => setF({ ...f, guestMethods: v })} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Hotel UPI ID (VPA)" hint="Shown with a QR code after booking, e.g. hotelname@okaxis">
            <Input value={f.upiVpa} onChange={(e) => setF({ ...f, upiVpa: e.target.value.trim() })} />
          </Field>
          <Field label="UPI payee name">
            <Input value={f.upiPayeeName} onChange={(e) => setF({ ...f, upiPayeeName: e.target.value })} />
          </Field>
        </div>
        <Checkbox label="Guests may submit a UPI transaction reference for verification" checked={f.allowGuestUpiReference} onChange={(e) => setF({ ...f, allowGuestUpiReference: e.target.checked })} />
      </div>
    </SectionCard>
  );
}

function GuaranteeSection({ value }: { value: SettingsDTO['guarantee'] }) {
  const [f, setF] = useState(value);
  const [minAdvance, setMinAdvance] = useState(toRupeesInput(value.minAdvance));
  useEffect(() => {
    setF(value);
    setMinAdvance(toRupeesInput(value.minAdvance));
  }, [value]);
  const { save, saving, error } = useSave('guarantee');
  const num = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: Number(e.target.value) });
  const releaseOn = f.arrivalReleaseTime !== '';
  return (
    <SectionCard
      title="No-show protection"
      description="Website bookings only. The UPI advance needs the hotel UPI ID set under Payments; without it, UPI bookings are not held for an advance."
      onSave={() => save({ ...f, minAdvance: toPaise(minAdvance || '0') })}
      saving={saving}
      error={error}
    >
      <div className="space-y-6">
        <div>
          <p className="mb-2 text-sm font-medium text-slate-900">UPI advance</p>
          <p className="mb-3 text-xs text-slate-500">
            A UPI booking stays pending until the advance is verified, then it is confirmed automatically. Unpaid bookings are released when the time runs out. Set both amounts to 0 to turn the advance off.
          </p>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Advance (% of total)" hint="0 = use the minimum only">
              <Input type="number" min={0} max={100} value={f.advancePercent} onChange={num('advancePercent')} />
            </Field>
            <Field label="Minimum advance" hint="Never more than the booking total">
              <MoneyInput value={minAdvance} onChange={(e) => setMinAdvance(e.target.value)} />
            </Field>
            <Field label="Time to pay (hours)" hint="Then the booking is released">
              <Input type="number" min={1} max={72} value={f.advanceDueHours} onChange={num('advanceDueHours')} />
            </Field>
          </div>
        </div>

        <div className="border-t border-slate-100 pt-5">
          <p className="mb-2 text-sm font-medium text-slate-900">Pay at hotel</p>
          <div className="space-y-3">
            <Checkbox
              label="Verify the guest’s mobile number with a one-time WhatsApp code"
              checked={f.payAtHotelOtp}
              onChange={(e) => setF({ ...f, payAtHotelOtp: e.target.checked })}
            />
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Max rooms per booking">
                <Input type="number" min={1} max={20} value={f.payAtHotelMaxRooms} onChange={num('payAtHotelMaxRooms')} />
              </Field>
              <Field label="Max nights per booking">
                <Input type="number" min={1} max={90} value={f.payAtHotelMaxNights} onChange={num('payAtHotelMaxNights')} />
              </Field>
              <Field label="Unpaid bookings per mobile" hint="0 = no limit">
                <Input type="number" min={0} max={20} value={f.payAtHotelMaxActive} onChange={num('payAtHotelMaxActive')} />
              </Field>
            </div>
          </div>
        </div>

        <div className="border-t border-slate-100 pt-5">
          <p className="mb-2 text-sm font-medium text-slate-900">Reconfirmation</p>
          <p className="mb-3 text-xs text-slate-500">
            Pay-at-hotel bookings made earlier than this stay pending. The guest gets a WhatsApp/email link to confirm; unconfirmed bookings are released at the deadline. Bookings made inside the window are confirmed at once.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Ask to reconfirm (hours before check-in)" hint="0 = no reconfirmation">
              <Input type="number" min={0} max={336} value={f.reconfirmHours} onChange={num('reconfirmHours')} />
            </Field>
            <Field label="Release if not reconfirmed (hours before check-in)" hint="Must be fewer hours than the request">
              <Input type="number" min={0} max={336} value={f.reconfirmDeadlineHours} onChange={num('reconfirmDeadlineHours')} disabled={f.reconfirmHours === 0} />
            </Field>
          </div>
        </div>

        <div className="border-t border-slate-100 pt-5">
          <p className="mb-2 text-sm font-medium text-slate-900">Arrival day and repeat no-shows</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Checkbox
                label="Release unpaid pay-at-hotel bookings not checked in on arrival day"
                checked={releaseOn}
                onChange={(e) => setF({ ...f, arrivalReleaseTime: e.target.checked ? '18:00' : '' })}
              />
              {releaseOn ? (
                <Field label="Release at (hotel time)" hint="They become no-shows with no fee. Use “Hold for late arrival” on a booking to keep it.">
                  <Input type="time" value={f.arrivalReleaseTime} onChange={(e) => setF({ ...f, arrivalReleaseTime: e.target.value })} />
                </Field>
              ) : null}
            </div>
            <Field label="No-shows before the advance is required" hint="Counted by mobile number or email, including bookings released for not reconfirming. 0 = off">
              <Input type="number" min={0} max={10} value={f.noShowLimit} onChange={num('noShowLimit')} />
            </Field>
          </div>
        </div>
      </div>
    </SectionCard>
  );
}

function Choice<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { value: T; title: string; text: string }[] }) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {options.map((o) => (
        <label key={o.value} className={cn('flex cursor-pointer gap-3 rounded-md border p-3 text-sm', value === o.value ? 'border-indigo-400 bg-indigo-50/50 ring-1 ring-indigo-400' : 'border-slate-200 hover:bg-slate-50')}>
          <input type="radio" className="mt-0.5 text-indigo-600 focus:ring-indigo-500" checked={value === o.value} onChange={() => onChange(o.value)} />
          <span>
            <span className="block font-medium text-slate-900">{o.title}</span>
            <span className="mt-0.5 block text-xs text-slate-600">{o.text}</span>
          </span>
        </label>
      ))}
    </div>
  );
}

function FinanceSection({ value }: { value: SettingsDTO['finance'] }) {
  const [f, setF] = useState(value);
  useEffect(() => setF(value), [value]);
  const { save, saving, error } = useSave('finance');
  return (
    <SectionCard title="Finance rules" description="These change how reports count figures — never the stored bookings or payments" onSave={() => save(f)} saving={saving} error={error}>
      <div className="space-y-5">
        <Field label="Which month does a booking belong to?">
          <Choice
            value={f.periodBasis}
            onChange={(v) => setF({ ...f, periodBasis: v })}
            options={[
              { value: 'CHECK_IN', title: 'Arrival month (like the Excel sheet)', text: 'The whole booking — room nights and revenue — counts in the month the guest arrives.' },
              { value: 'STAY_NIGHT', title: 'Each night in its own month (accrual)', text: 'A stay from 30 Nov to 2 Dec puts one night in November and one in December.' },
            ]}
          />
        </Field>
        <Field label="When do collections count?">
          <Choice
            value={f.collectionsBasis}
            onChange={(v) => setF({ ...f, collectionsBasis: v })}
            options={[
              { value: 'BOOKING_PERIOD', title: 'With the booking (like the Excel sheet)', text: 'Bank and cash received for a booking appear in that booking’s month.' },
              { value: 'PAYMENT_DATE', title: 'When the money was received (cash flow)', text: 'An advance paid in October for a December stay counts in October.' },
            ]}
          />
        </Field>
        <Field label="Advance vs final payments">
          <Choice
            value={f.advanceRule}
            onChange={(v) => setF({ ...f, advanceRule: v })}
            options={[
              { value: 'BEFORE_CHECK_IN', title: 'Automatic', text: 'Payments dated before check-in are advances; the rest are final payments (staff can override).' },
              { value: 'MANUAL', title: 'Staff choose', text: 'The stage is whatever staff select when recording the payment.' },
            ]}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Extra-guest charges count as">
            <Select value={f.extraGuestRevenue} onChange={(e) => setF({ ...f, extraGuestRevenue: e.target.value as 'ROOM' | 'OTHER' })}>
              <option value="ROOM">Room revenue</option>
              <option value="OTHER">Other revenue (in total revenue only)</option>
            </Select>
          </Field>
          <Field label="OTA commission">
            <Select value={f.otaCommissionTreatment} onChange={(e) => setF({ ...f, otaCommissionTreatment: e.target.value as 'EXPENSE' | 'NET' })}>
              <option value="EXPENSE">Revenue stays gross; commission reported separately</option>
              <option value="NET">Report revenue net of commission</option>
            </Select>
          </Field>
          <Field label="Cash holder label" hint="The Excel column “Balance Amount with Kaka”">
            <Input value={f.cashHolderLabel} onChange={(e) => setF({ ...f, cashHolderLabel: e.target.value })} />
          </Field>
          <div className="flex items-end">
            <Checkbox label="Count PENDING (unconfirmed) bookings in revenue and room nights" checked={f.recognisePending} onChange={(e) => setF({ ...f, recognisePending: e.target.checked })} />
          </div>
        </div>
      </div>
    </SectionCard>
  );
}

function TaxSection({ value }: { value: SettingsDTO['tax'] }) {
  const [enabled, setEnabled] = useState(value.enabled);
  const [slabs, setSlabs] = useState(value.slabs.map((s) => ({ label: s.label, max: s.maxNightlyRate != null ? toRupeesInput(s.maxNightlyRate) : '', ratePercent: s.ratePercent })));
  useEffect(() => {
    setEnabled(value.enabled);
    setSlabs(value.slabs.map((s) => ({ label: s.label, max: s.maxNightlyRate != null ? toRupeesInput(s.maxNightlyRate) : '', ratePercent: s.ratePercent })));
  }, [value]);
  const { save, saving, error } = useSave('tax');
  return (
    <SectionCard
      title="Tax"
      description="Added on top of room prices. The slab is chosen by the nightly amount after discounts."
      onSave={() => save({ enabled, slabs: slabs.map((s) => ({ label: s.label.trim() || 'GST', maxNightlyRate: s.max ? toPaise(s.max) : null, ratePercent: Number(s.ratePercent) })) })}
      saving={saving}
      error={error}
    >
      <div className="space-y-4">
        <Checkbox label="Charge tax on bookings" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        <div className="space-y-2">
          {slabs.map((s, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2 text-sm">
              <Input className="w-24" value={s.label} onChange={(e) => setSlabs(slabs.map((x, n) => (n === i ? { ...x, label: e.target.value } : x)))} aria-label="Tax label" />
              <span className="text-slate-600">for nights up to</span>
              <MoneyInput className="w-36" value={s.max} placeholder="No limit" onChange={(e) => setSlabs(slabs.map((x, n) => (n === i ? { ...x, max: e.target.value } : x)))} aria-label="Maximum nightly amount" />
              <span className="text-slate-600">at</span>
              <Input type="number" min={0} max={50} step="0.5" className="w-20" value={s.ratePercent} onChange={(e) => setSlabs(slabs.map((x, n) => (n === i ? { ...x, ratePercent: Number(e.target.value) } : x)))} aria-label="Rate %" />
              <span className="text-slate-600">%</span>
              <Button size="icon" variant="ghost" className="text-rose-600" onClick={() => setSlabs(slabs.filter((_, n) => n !== i))} aria-label="Remove slab">
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          ))}
          <Button size="sm" icon={Plus} disabled={slabs.length >= 5} onClick={() => setSlabs([...slabs, { label: 'GST', max: '', ratePercent: 18 }])}>
            Add slab
          </Button>
        </div>
        <p className="text-xs text-slate-500">Check the current GST rates for accommodation with your accountant before enabling.</p>
      </div>
    </SectionCard>
  );
}

function NotificationsSection({ value }: { value: SettingsDTO['notifications'] }) {
  const [f, setF] = useState(value);
  useEffect(() => setF(value), [value]);
  const { save, saving, error } = useSave('notifications');
  return (
    <SectionCard title="Notifications" description="Staff alerts go to the in-app inbox and to these contacts" onSave={() => save(f)} saving={saving} error={error}>
      <div className="space-y-4">
        <Field label="Staff email recipients">
          <TagInput value={f.staffEmails} onChange={(v) => setF({ ...f, staffEmails: v })} placeholder="name@hotel.com and Enter" />
        </Field>
        <Field label="Staff WhatsApp numbers">
          <TagInput value={f.staffWhatsApp} onChange={(v) => setF({ ...f, staffWhatsApp: v })} placeholder="+91 98xxx xxxxx and Enter" />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Check-in reminder (days before arrival)">
            <Input type="number" min={0} max={14} value={f.reminderDaysBefore} onChange={(e) => setF({ ...f, reminderDaysBefore: Number(e.target.value) })} />
          </Field>
          <Field label="Send reminders at (hour, hotel time)">
            <Input type="number" min={0} max={23} value={f.reminderHour} onChange={(e) => setF({ ...f, reminderHour: Number(e.target.value) })} />
          </Field>
        </div>
      </div>
    </SectionCard>
  );
}

function ChannelsSection({ value }: { value: SettingsDTO['channels'] }) {
  const [f, setF] = useState(value);
  useEffect(() => setF(value), [value]);
  const { save, saving, error } = useSave('channels');
  return (
    <SectionCard title="Channels" description="Defaults for new connections and the automatic push" onSave={() => save(f)} saving={saving} error={error}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Default rate adjustment for new connections (%)">
          <Input type="number" min={-50} max={100} value={f.defaultRateAdjustmentPercent} onChange={(e) => setF({ ...f, defaultRateAdjustmentPercent: Number(e.target.value) })} />
        </Field>
        <Field label="Batch changes before pushing (seconds)" hint="Several quick changes are sent as one update">
          <Input type="number" min={1} max={300} value={f.ariPushDebounceSeconds} onChange={(e) => setF({ ...f, ariPushDebounceSeconds: Number(e.target.value) })} />
        </Field>
      </div>
    </SectionCard>
  );
}

export default function Settings() {
  const [params, setParams] = useSearchParams();
  const section = (params.get('section') as Section) ?? 'hotel';
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => api<SettingsDTO>('/admin/settings') });
  const current = SECTIONS.find((s) => s.key === section) ?? SECTIONS[0];
  return (
    <div>
      <PageHeader title="Settings" description="Hotel-wide rules. Every change is recorded in the audit log." />
      <div className="grid gap-6 lg:grid-cols-[14rem_minmax(0,1fr)]">
        <nav className="space-y-0.5" aria-label="Settings sections">
          {SECTIONS.map((s) => (
            <button
              key={s.key}
              type="button"
              onClick={() => setParams({ section: s.key }, { replace: true })}
              className={cn('block w-full rounded-md px-3 py-2 text-left text-sm', s.key === current.key ? 'bg-white font-medium text-indigo-700 shadow-sm ring-1 ring-slate-200' : 'text-slate-600 hover:bg-white/60')}
            >
              {s.label}
            </button>
          ))}
        </nav>
        <div>
          {settings.isPending ? (
            <Loading />
          ) : settings.isError ? (
            <ErrorState error={settings.error} onRetry={() => void settings.refetch()} />
          ) : (
            <>
              {current.key === 'hotel' ? <HotelSection value={settings.data.hotel} /> : null}
              {current.key === 'booking' ? <BookingSection value={settings.data.booking} /> : null}
              {current.key === 'cancellation' ? <CancellationSection value={settings.data.cancellation} /> : null}
              {current.key === 'payments' ? <PaymentsSection value={settings.data.payments} /> : null}
              {current.key === 'guarantee' ? <GuaranteeSection value={settings.data.guarantee} /> : null}
              {current.key === 'finance' ? <FinanceSection value={settings.data.finance} /> : null}
              {current.key === 'tax' ? <TaxSection value={settings.data.tax} /> : null}
              {current.key === 'notifications' ? <NotificationsSection value={settings.data.notifications} /> : null}
              {current.key === 'channels' ? <ChannelsSection value={settings.data.channels} /> : null}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
