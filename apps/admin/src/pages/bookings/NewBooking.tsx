import { useQuery } from '@tanstack/react-query';
import { Minus, Plus, Search, Trash2 } from 'lucide-react';
import { useMemo, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import {
  addDays,
  CHANNEL_CODES,
  CHANNEL_LABELS,
  diffDays,
  PAYMENT_METHODS,
  type AvailabilityResponseDTO,
  type BookingDTO,
  type ChannelCode,
  type PaymentMethod,
  type QuoteDTO,
  type RoomDTO,
} from '@hms/shared';
import { QuoteSummary } from '@/components/QuoteSummary';
import { Badge, Button, Card, Checkbox, cn, EmptyState, ErrorState, Field, Input, Loading, MoneyInput, Notice, PageHeader, Select, Textarea } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, humanize, methodLabel, money, toPaise, useToday } from '@/lib/format';
import { EMAIL_RE, idempotencyFor, PHONE_RE, useDebounced } from '@/lib/hooks';
import { errorMessage } from '@/lib/query';

interface Line {
  key: string;
  categoryId: string;
  categoryName: string;
  adults: number;
  children: number;
  nightlyRate: string;
  roomId: string;
}

const OTA_CHANNELS = CHANNEL_CODES.filter((c) => c !== 'DIRECT' && c !== 'GENERIC_API');

function Stepper({ value, onChange, min, max, label }: { value: number; onChange: (v: number) => void; min: number; max: number; label: string }) {
  return (
    <div className="inline-flex items-center rounded-md ring-1 ring-inset ring-slate-300" role="group" aria-label={label}>
      <button type="button" className="px-2 py-1.5 text-slate-500 hover:text-slate-900 disabled:opacity-30" onClick={() => onChange(value - 1)} disabled={value <= min} aria-label={`Fewer ${label}`}>
        <Minus className="h-3.5 w-3.5" />
      </button>
      <span className="w-6 text-center text-sm tabular">{value}</span>
      <button type="button" className="px-2 py-1.5 text-slate-500 hover:text-slate-900 disabled:opacity-30" onClick={() => onChange(value + 1)} disabled={value >= max} aria-label={`More ${label}`}>
        <Plus className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

function RoomPicker({ categoryId, value, onChange, taken }: { categoryId: string; value: string; onChange: (v: string) => void; taken: string[] }) {
  const rooms = useQuery({
    queryKey: ['rooms', categoryId, 'ACTIVE'],
    queryFn: () => api<RoomDTO[]>('/admin/rooms', { query: { categoryId, status: 'ACTIVE' } }),
    staleTime: 60_000,
  });
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Specific room" className="h-8 text-xs">
      <option value="">Auto-assign</option>
      {rooms.data?.map((r) => (
        <option key={r._id} value={r._id} disabled={taken.includes(r._id) && r._id !== value}>
          Room {r.number}
        </option>
      ))}
    </Select>
  );
}

export default function NewBooking() {
  const navigate = useNavigate();
  const can = useCan();
  const today = useToday();
  const [search, setSearch] = useState({ checkIn: today, checkOut: addDays(today, 1), adults: 2, children: 0, rooms: 1 });
  const [submittedSearch, setSubmittedSearch] = useState<typeof search | null>(null);
  const [source, setSource] = useState<'ADMIN' | 'OTA'>('ADMIN');
  const [lines, setLines] = useState<Line[]>([]);
  const [guest, setGuest] = useState({ name: '', phone: '', email: '', address: '', city: '', country: 'India' });
  const [details, setDetails] = useState({
    channel: 'MAKEMYTRIP' as ChannelCode,
    otaReservationId: '',
    commissionPercent: '',
    status: 'CONFIRMED' as 'CONFIRMED' | 'PENDING',
    preferredPaymentMethod: '' as PaymentMethod | '',
    couponCode: '',
    discountKind: 'AMOUNT' as 'AMOUNT' | 'PERCENT',
    discountValue: '',
    discountReason: '',
    specialRequests: '',
    remark: '',
  });
  const [payment, setPayment] = useState({ enabled: false, method: 'UPI' as PaymentMethod, amount: '', reference: '', paidAt: today, stage: '' as '' | 'ADVANCE' | 'FINAL', note: '' });
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const attempt = useRef<{ key: string; body: string } | null>(null);

  const nights = diffDays(search.checkIn, search.checkOut);
  const stay = submittedSearch ?? search;

  const availability = useQuery({
    queryKey: ['availability', submittedSearch, source],
    queryFn: () =>
      api<AvailabilityResponseDTO>('/admin/bookings/availability', {
        query: { ...submittedSearch!, channel: source === 'OTA' ? 'OTA' : 'ADMIN' },
      }),
    enabled: !!submittedSearch,
  });

  const manualDiscount = details.discountValue
    ? { kind: details.discountKind, value: details.discountKind === 'AMOUNT' ? toPaise(details.discountValue) : Number(details.discountValue), reason: details.discountReason || undefined }
    : null;

  const quoteBody = useMemo(
    () =>
      submittedSearch && lines.length
        ? {
            checkIn: submittedSearch.checkIn,
            checkOut: submittedSearch.checkOut,
            rooms: lines.map((l) => ({
              categoryId: l.categoryId,
              adults: l.adults,
              children: l.children,
              nightlyRate: l.nightlyRate ? toPaise(l.nightlyRate) : null,
              roomId: l.roomId || null,
            })),
            source,
            couponCode: details.couponCode.trim() || null,
            manualDiscount: manualDiscount && Number.isFinite(manualDiscount.value) && manualDiscount.value > 0 ? manualDiscount : null,
          }
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [submittedSearch, lines, source, details.couponCode, details.discountKind, details.discountValue, details.discountReason],
  );
  const debouncedQuote = useDebounced(quoteBody, 400);
  const quote = useQuery({
    queryKey: ['quote', debouncedQuote],
    queryFn: () => api<QuoteDTO>('/admin/bookings/quote', { method: 'POST', body: debouncedQuote }),
    enabled: !!debouncedQuote,
    retry: false,
  });

  const runSearch = (e: FormEvent) => {
    e.preventDefault();
    if (nights < 1) {
      toast.error('Check-out must be after check-in');
      return;
    }
    setSubmittedSearch({ ...search });
    setLines([]);
  };

  const addLine = (categoryId: string, categoryName: string) => {
    const s = submittedSearch!;
    setLines((ls) => [
      ...ls,
      {
        key: crypto.randomUUID(),
        categoryId,
        categoryName,
        adults: Math.max(1, Math.ceil(s.adults / s.rooms)),
        children: Math.ceil(s.children / s.rooms),
        nightlyRate: '',
        roomId: '',
      },
    ]);
  };
  const patchLine = (key: string, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const takenRooms = lines.map((l) => l.roomId).filter(Boolean);

  const submit = async () => {
    setFormError(null);
    if (!submittedSearch || !lines.length) return setFormError('Add at least one room.');
    if (guest.name.trim().length < 2) return setFormError('Enter the guest name.');
    if (!PHONE_RE.test(guest.phone.trim())) return setFormError('Enter a valid phone number.');
    if (guest.email && !EMAIL_RE.test(guest.email.trim())) return setFormError('Enter a valid email or leave it empty.');
    if (lines.some((l) => l.nightlyRate && !(toPaise(l.nightlyRate) >= 0))) return setFormError('Check the nightly rate overrides.');
    if (payment.enabled && !(toPaise(payment.amount) > 0)) return setFormError('Enter the payment amount.');
    const commission = details.commissionPercent ? Number(details.commissionPercent) : null;
    const body = {
      checkIn: submittedSearch.checkIn,
      checkOut: submittedSearch.checkOut,
      rooms: quoteBody!.rooms,
      guest: {
        name: guest.name.trim(),
        phone: guest.phone.trim(),
        email: guest.email.trim() || undefined,
        address: guest.address.trim() || undefined,
        city: guest.city.trim() || undefined,
        country: guest.country.trim() || undefined,
      },
      source,
      channel: source === 'OTA' ? details.channel : undefined,
      otaReservationId: source === 'OTA' && details.otaReservationId.trim() ? details.otaReservationId.trim() : undefined,
      otaCommission: source === 'OTA' && commission !== null && Number.isFinite(commission) ? { amount: 0, percent: commission } : null,
      status: details.status,
      couponCode: quoteBody!.couponCode,
      manualDiscount: quoteBody!.manualDiscount,
      specialRequests: details.specialRequests.trim() || null,
      remark: details.remark.trim() || null,
      preferredPaymentMethod: details.preferredPaymentMethod || null,
      initialPayment: payment.enabled
        ? {
            method: payment.method,
            amount: toPaise(payment.amount),
            reference: payment.reference.trim() || null,
            paidAt: payment.paidAt || null,
            stage: payment.stage || null,
            note: payment.note.trim() || null,
          }
        : null,
    };
    setSubmitting(true);
    try {
      const booking = await api<BookingDTO>('/admin/bookings', { method: 'POST', body, idempotencyKey: idempotencyFor(attempt, body) });
      attempt.current = null;
      toast.success(`Booking ${booking.ref} created`);
      navigate(`/bookings/${booking._id}`);
    } catch (err) {
      setFormError(errorMessage(err));
      if (err instanceof ApiError && err.code === 'ROOM_NOT_AVAILABLE') void availability.refetch();
    } finally {
      setSubmitting(false);
    }
  };

  if (!can('bookings:create')) return <EmptyState title="You cannot create bookings" description="Ask an administrator for the bookings:create permission." />;

  return (
    <div>
      <PageHeader title="New booking" description="Walk-ins, phone and email reservations, or an OTA booking received elsewhere" />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-6">
          <Card title="1. Stay & guests">
            <form onSubmit={runSearch} className="flex flex-wrap items-end gap-3">
              <Field label="Check-in">
                <Input type="date" value={search.checkIn} onChange={(e) => e.target.value && setSearch((s) => ({ ...s, checkIn: e.target.value, checkOut: s.checkOut <= e.target.value ? addDays(e.target.value, 1) : s.checkOut }))} />
              </Field>
              <Field label="Check-out">
                <Input type="date" value={search.checkOut} min={addDays(search.checkIn, 1)} onChange={(e) => e.target.value && setSearch((s) => ({ ...s, checkOut: e.target.value }))} />
              </Field>
              <Field label="Adults">
                <Stepper label="adults" value={search.adults} min={1} max={40} onChange={(v) => setSearch((s) => ({ ...s, adults: v, rooms: Math.min(s.rooms, v) }))} />
              </Field>
              <Field label="Children">
                <Stepper label="children" value={search.children} min={0} max={20} onChange={(v) => setSearch((s) => ({ ...s, children: v }))} />
              </Field>
              <Field label="Rooms">
                <Stepper label="rooms" value={search.rooms} min={1} max={Math.min(20, search.adults)} onChange={(v) => setSearch((s) => ({ ...s, rooms: v }))} />
              </Field>
              <Field label="Booking source">
                <Select value={source} onChange={(e) => setSource(e.target.value as 'ADMIN' | 'OTA')}>
                  <option value="ADMIN">Direct (front desk)</option>
                  <option value="OTA">OTA booking</option>
                </Select>
              </Field>
              <Button type="submit" variant="primary" icon={Search}>
                Check availability
              </Button>
              <p className="w-full text-xs text-slate-500">
                {nights > 0 ? `${nights} night${nights > 1 ? 's' : ''}` : 'Check-out must be after check-in'} · staff bookings ignore website-only restrictions (stop-sell, minimum stay) but never exceed capacity.
              </p>
            </form>
          </Card>

          {submittedSearch ? (
            <Card title="2. Rooms" description={`${fmtDate(submittedSearch.checkIn)} → ${fmtDate(submittedSearch.checkOut)}`}>
              {availability.isPending ? (
                <Loading />
              ) : availability.isError ? (
                <ErrorState error={availability.error} onRetry={() => void availability.refetch()} />
              ) : (
                <div className="space-y-4">
                  <div className="divide-y divide-slate-100 rounded-md border border-slate-200">
                    {availability.data.categories.map((c) => {
                      const chosen = lines.filter((l) => l.categoryId === c.category._id).length;
                      const left = c.available - chosen;
                      return (
                        <div key={c.category._id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5">
                          <div className="min-w-0">
                            <p className="font-medium text-slate-900">{c.category.name}</p>
                            <p className="text-xs text-slate-500">
                              Sleeps {c.category.maxOccupancy} · {money(c.averageNightly)} avg/night · {money(c.stayTotal)} stay
                            </p>
                            <div className="mt-1 flex flex-wrap gap-1">
                              <Badge tone={c.available ? 'emerald' : 'rose'}>{c.available} available</Badge>
                              {c.restrictions
                                .filter((r) => r !== 'SOLD_OUT' && !r.startsWith('ONLY_'))
                                .map((r) => (
                                  <Badge key={r} tone="amber">
                                    {humanize(r.replace(':', ' '))}
                                  </Badge>
                                ))}
                            </div>
                          </div>
                          <Button size="sm" icon={Plus} disabled={left <= 0} onClick={() => addLine(c.category._id, c.category.name)}>
                            Add room
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                  {lines.length ? (
                    <div className="space-y-2">
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Selected rooms</p>
                      {lines.map((l, i) => (
                        <div key={l.key} className="grid items-end gap-2 rounded-md bg-slate-50 p-3 sm:grid-cols-[auto_auto_minmax(0,1fr)_minmax(0,1fr)_auto]">
                          <div className="sm:col-span-full">
                            <p className="text-sm font-medium text-slate-900">
                              Room {i + 1}: {l.categoryName}
                            </p>
                          </div>
                          <Field label="Adults">
                            <Stepper label="adults" value={l.adults} min={1} max={10} onChange={(v) => patchLine(l.key, { adults: v })} />
                          </Field>
                          <Field label="Children">
                            <Stepper label="children" value={l.children} min={0} max={10} onChange={(v) => patchLine(l.key, { children: v })} />
                          </Field>
                          <Field label="Nightly rate (override)">
                            <MoneyInput placeholder="Use rate plan" value={l.nightlyRate} onChange={(e) => patchLine(l.key, { nightlyRate: e.target.value })} />
                          </Field>
                          <Field label="Room">
                            {can('rooms:read') ? (
                              <RoomPicker categoryId={l.categoryId} value={l.roomId} taken={takenRooms} onChange={(v) => patchLine(l.key, { roomId: v })} />
                            ) : (
                              <span className="text-xs text-slate-500">Auto-assign</span>
                            )}
                          </Field>
                          <Button size="icon" variant="ghost" aria-label="Remove room" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-sm text-slate-500">Add one or more rooms from the list above.</p>
                  )}
                </div>
              )}
            </Card>
          ) : null}

          {lines.length ? (
            <>
              <Card title="3. Guest & booking details">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Guest name" required>
                    <Input value={guest.name} onChange={(e) => setGuest((g) => ({ ...g, name: e.target.value }))} autoComplete="off" />
                  </Field>
                  <Field label="Phone" required>
                    <Input value={guest.phone} onChange={(e) => setGuest((g) => ({ ...g, phone: e.target.value }))} placeholder="+91 98xxx xxxxx" />
                  </Field>
                  <Field label="Email">
                    <Input type="email" value={guest.email} onChange={(e) => setGuest((g) => ({ ...g, email: e.target.value }))} />
                  </Field>
                  <Field label="City">
                    <Input value={guest.city} onChange={(e) => setGuest((g) => ({ ...g, city: e.target.value }))} />
                  </Field>
                  <Field label="Address" className="sm:col-span-2">
                    <Input value={guest.address} onChange={(e) => setGuest((g) => ({ ...g, address: e.target.value }))} />
                  </Field>
                  {source === 'OTA' ? (
                    <>
                      <Field label="OTA">
                        <Select value={details.channel} onChange={(e) => setDetails((d) => ({ ...d, channel: e.target.value as ChannelCode }))}>
                          {OTA_CHANNELS.map((c) => (
                            <option key={c} value={c}>
                              {CHANNEL_LABELS[c]}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <Field label="OTA reservation ID" hint="Prevents the same OTA booking being entered twice">
                        <Input value={details.otaReservationId} onChange={(e) => setDetails((d) => ({ ...d, otaReservationId: e.target.value }))} />
                      </Field>
                      <Field label="OTA commission %" hint="Kept separate from revenue">
                        <Input type="number" min={0} max={50} step="0.1" value={details.commissionPercent} onChange={(e) => setDetails((d) => ({ ...d, commissionPercent: e.target.value }))} />
                      </Field>
                    </>
                  ) : null}
                  <Field label="Status">
                    <Select value={details.status} onChange={(e) => setDetails((d) => ({ ...d, status: e.target.value as 'CONFIRMED' | 'PENDING' }))}>
                      <option value="CONFIRMED">Confirmed</option>
                      <option value="PENDING">Pending (needs confirmation)</option>
                    </Select>
                  </Field>
                  <Field label="Preferred payment method">
                    <Select value={details.preferredPaymentMethod} onChange={(e) => setDetails((d) => ({ ...d, preferredPaymentMethod: e.target.value as PaymentMethod | '' }))}>
                      <option value="">Not specified</option>
                      {PAYMENT_METHODS.map((m) => (
                        <option key={m} value={m}>
                          {methodLabel(m)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  {source === 'ADMIN' ? (
                    <Field label="Coupon code">
                      <Input value={details.couponCode} onChange={(e) => setDetails((d) => ({ ...d, couponCode: e.target.value.toUpperCase() }))} />
                    </Field>
                  ) : null}
                  <Field label="Manual discount" className="sm:col-span-2">
                    <div className="flex flex-wrap gap-2">
                      <Select className="w-32" value={details.discountKind} onChange={(e) => setDetails((d) => ({ ...d, discountKind: e.target.value as 'AMOUNT' | 'PERCENT' }))} aria-label="Discount type">
                        <option value="AMOUNT">Amount ₹</option>
                        <option value="PERCENT">Percent %</option>
                      </Select>
                      <Input className="w-32" type="number" min={0} step="0.01" value={details.discountValue} onChange={(e) => setDetails((d) => ({ ...d, discountValue: e.target.value }))} aria-label="Discount value" />
                      <Input className="flex-1" placeholder="Reason (shown on the invoice)" value={details.discountReason} onChange={(e) => setDetails((d) => ({ ...d, discountReason: e.target.value }))} />
                    </div>
                  </Field>
                  <Field label="Guest special requests" className="sm:col-span-2">
                    <Textarea rows={2} value={details.specialRequests} onChange={(e) => setDetails((d) => ({ ...d, specialRequests: e.target.value }))} />
                  </Field>
                  <Field label="Internal remark" hint="Visible to staff only" className="sm:col-span-2">
                    <Textarea rows={2} value={details.remark} onChange={(e) => setDetails((d) => ({ ...d, remark: e.target.value }))} />
                  </Field>
                </div>
              </Card>

              {can('payments:record') ? (
                <Card title="4. Payment received now (optional)">
                  <Checkbox label="Record a payment with this booking" checked={payment.enabled} onChange={(e) => setPayment((p) => ({ ...p, enabled: e.target.checked }))} />
                  {payment.enabled ? (
                    <div className="mt-3 grid gap-3 sm:grid-cols-3">
                      <Field label="Method">
                        <Select value={payment.method} onChange={(e) => setPayment((p) => ({ ...p, method: e.target.value as PaymentMethod }))}>
                          {PAYMENT_METHODS.map((m) => (
                            <option key={m} value={m}>
                              {methodLabel(m)}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <Field label="Amount" required>
                        <MoneyInput value={payment.amount} onChange={(e) => setPayment((p) => ({ ...p, amount: e.target.value }))} />
                      </Field>
                      <Field label="Reference / UTR">
                        <Input value={payment.reference} onChange={(e) => setPayment((p) => ({ ...p, reference: e.target.value }))} disabled={payment.method === 'CASH'} />
                      </Field>
                      <Field label="Received on">
                        <Input type="date" max={today} value={payment.paidAt} onChange={(e) => setPayment((p) => ({ ...p, paidAt: e.target.value }))} />
                      </Field>
                      <Field label="Stage" hint="Auto: advance if before check-in">
                        <Select value={payment.stage} onChange={(e) => setPayment((p) => ({ ...p, stage: e.target.value as '' | 'ADVANCE' | 'FINAL' }))}>
                          <option value="">Auto</option>
                          <option value="ADVANCE">Advance</option>
                          <option value="FINAL">Final / remaining</option>
                        </Select>
                      </Field>
                      <Field label="Note">
                        <Input value={payment.note} onChange={(e) => setPayment((p) => ({ ...p, note: e.target.value }))} />
                      </Field>
                    </div>
                  ) : null}
                </Card>
              ) : null}
            </>
          ) : null}
        </div>

        <div className="xl:sticky xl:top-20 xl:self-start">
          <Card title="Summary">
            {!lines.length ? (
              <p className="text-sm text-slate-500">
                {submittedSearch ? 'Add rooms to see the price.' : 'Search availability to start.'} Stay: {fmtDate(stay.checkIn)} → {fmtDate(stay.checkOut)}
              </p>
            ) : quote.isError ? (
              <Notice tone="rose">{errorMessage(quote.error)}</Notice>
            ) : !quote.data ? (
              <Loading label="Pricing…" />
            ) : (
              <div className={cn(quote.isFetching && 'opacity-60')}>
                <QuoteSummary quote={quote.data} />
                {quote.data.coupon && !quote.data.coupon.applied ? (
                  <Notice tone="amber" className="mt-3">
                    Coupon {quote.data.coupon.code}: {quote.data.coupon.message}
                  </Notice>
                ) : null}
              </div>
            )}
            {formError ? (
              <Notice tone="rose" className="mt-4">
                {formError}
              </Notice>
            ) : null}
            <Button variant="primary" className="mt-4 w-full justify-center" disabled={!lines.length || quote.isError} loading={submitting} onClick={submit}>
              Create booking
            </Button>
          </Card>
        </div>
      </div>
    </div>
  );
}
