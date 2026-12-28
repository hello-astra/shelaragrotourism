import { useQuery } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import { useEffect } from 'react';
import { Link, useParams } from 'react-router';
import type { BookingDTO, PaymentDTO, SettingsDTO } from '@hms/shared';
import { Brand } from '@/components/Brand';
import { Button, QueryState } from '@/components/ui';
import { api } from '@/lib/api';
import { fmtDate, fmtDateTime, methodLabel, money } from '@/lib/format';

interface InvoiceData {
  booking: BookingDTO;
  payments: PaymentDTO[];
  hotel: SettingsDTO['hotel'];
  tax: SettingsDTO['tax'];
  cashHolderLabel: string;
  issuedAt: string;
}

export default function Invoice() {
  const { id = '' } = useParams();
  const query = useQuery({ queryKey: ['invoice', id], queryFn: () => api<InvoiceData>(`/admin/bookings/${id}/invoice`) });
  useEffect(() => {
    if (query.data) document.title = `Invoice ${query.data.booking.ref}`;
  }, [query.data]);

  return (
    <div className="min-h-screen bg-slate-100 py-8 print:bg-white print:py-0">
      <QueryState query={query}>
        {({ booking: b, payments, hotel, issuedAt }) => {
          const received = payments.filter((p) => p.type === 'PAYMENT').reduce((s, p) => s + p.amount, 0);
          const refunded = payments.filter((p) => p.type === 'REFUND').reduce((s, p) => s + p.amount, 0);
          const chargeable = b.finance.chargeable;
          return (
            <>
              <div className="no-print mx-auto mb-4 flex max-w-3xl items-center justify-between px-4">
                <Link to={`/bookings/${b._id}`} className="text-sm text-slate-600 hover:underline">
                  ← Back to booking
                </Link>
                <Button variant="primary" icon={Printer} onClick={() => window.print()}>
                  Print / save as PDF
                </Button>
              </div>
              <article className="mx-auto max-w-3xl bg-white p-10 shadow-sm print:max-w-none print:p-0 print:shadow-none">
                <header className="flex flex-wrap items-start justify-between gap-6 border-b border-slate-200 pb-6">
                  <div>
                    <Brand size="lg" />
                    <h1 className="mt-4 font-semibold text-slate-900">{hotel.name}</h1>
                    {hotel.address ? <p className="mt-1 max-w-xs text-sm text-slate-600">{hotel.address}</p> : null}
                    <p className="text-sm text-slate-600">
                      {[hotel.phone, hotel.email].filter(Boolean).join(' · ')}
                    </p>
                    {hotel.gstin ? <p className="mt-1 text-sm font-medium text-slate-700">GSTIN: {hotel.gstin}</p> : null}
                  </div>
                  <div className="text-right">
                    <p className="text-lg font-semibold uppercase tracking-wide text-slate-900">{b.status === 'CANCELLED' ? 'Cancellation invoice' : 'Invoice'}</p>
                    <p className="mt-1 text-sm text-slate-600">
                      No. <span className="font-mono">{b.ref}</span>
                    </p>
                    <p className="text-sm text-slate-600">Date: {fmtDateTime(issuedAt)}</p>
                  </div>
                </header>

                <section className="grid gap-6 py-6 sm:grid-cols-2">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Billed to</p>
                    <p className="mt-1 font-medium text-slate-900">{b.guest.name}</p>
                    <p className="text-sm text-slate-600">{b.guest.phone}</p>
                    {b.guest.email ? <p className="text-sm text-slate-600">{b.guest.email}</p> : null}
                    {b.guest.address ? <p className="text-sm text-slate-600">{b.guest.address}</p> : null}
                    {b.guest.city ? <p className="text-sm text-slate-600">{[b.guest.city, b.guest.country].filter(Boolean).join(', ')}</p> : null}
                  </div>
                  <div className="sm:text-right">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Stay</p>
                    <p className="mt-1 text-sm text-slate-700">
                      {fmtDate(b.checkIn, true)} → {fmtDate(b.checkOut, true)}
                    </p>
                    <p className="text-sm text-slate-600">
                      {b.nights} night{b.nights > 1 ? 's' : ''} · {b.rooms.length} room{b.rooms.length > 1 ? 's' : ''} · {b.adults} adult{b.adults > 1 ? 's' : ''}
                      {b.children ? `, ${b.children} child${b.children > 1 ? 'ren' : ''}` : ''}
                    </p>
                    {b.channelRef?.otaReservationId ? <p className="text-sm text-slate-600">OTA reference: {b.channelRef.otaReservationId}</p> : null}
                  </div>
                </section>

                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-y border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
                      <th className="py-2 font-semibold">Description</th>
                      <th className="py-2 text-right font-semibold">Qty</th>
                      <th className="py-2 text-right font-semibold">Rate</th>
                      <th className="py-2 text-right font-semibold">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {b.rooms.map((l) => {
                      const rates = [...new Set(l.nightly.map((n) => n.rate))];
                      return (
                        <tr key={l._id}>
                          <td className="py-2">
                            {l.categoryName}
                            {l.roomNumber ? ` — Room ${l.roomNumber}` : ''}
                            <span className="block text-xs text-slate-500">
                              {l.adults} adult{l.adults > 1 ? 's' : ''}
                              {l.children ? `, ${l.children} child${l.children > 1 ? 'ren' : ''}` : ''}
                            </span>
                          </td>
                          <td className="py-2 text-right tabular">{l.nightly.length} night{l.nightly.length > 1 ? 's' : ''}</td>
                          <td className="py-2 text-right tabular">{rates.length === 1 ? money(rates[0]) : 'Varies'}</td>
                          <td className="py-2 text-right tabular">{money(l.roomCharge)}</td>
                        </tr>
                      );
                    })}
                    {b.rooms
                      .filter((l) => l.extraGuestCharge)
                      .map((l) => (
                        <tr key={`${l._id}-x`}>
                          <td className="py-2">Extra guests — {l.categoryName}</td>
                          <td className="py-2 text-right tabular">{l.nightly.length}</td>
                          <td className="py-2 text-right tabular">{money(l.extraGuestPerNight)}</td>
                          <td className="py-2 text-right tabular">{money(l.extraGuestCharge)}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>

                <div className="mt-4 ml-auto w-full max-w-xs space-y-1 text-sm">
                  <Line label="Room charges" value={money(b.pricing.roomCharges + b.pricing.extraGuestCharges)} />
                  {b.pricing.discounts.map((d, i) => (
                    <Line key={i} label={d.label} value={`− ${money(d.amount)}`} />
                  ))}
                  {b.pricing.taxes.map((t, i) => (
                    <Line key={i} label={`${t.label} @ ${t.ratePercent}%`} value={money(t.amount)} />
                  ))}
                  <Line label="Booking total" value={money(b.pricing.grandTotal)} strong />
                  {b.status === 'CANCELLED' ? <Line label="Cancellation fee payable" value={money(chargeable)} strong /> : null}
                  {b.status === 'NO_SHOW' ? <Line label="No-show fee payable" value={money(chargeable)} strong /> : null}
                  <Line label="Received" value={`− ${money(received)}`} />
                  {refunded ? <Line label="Refunded" value={money(refunded)} /> : null}
                  <Line label={b.finance.refundDue ? 'Refund due to guest' : 'Balance due'} value={money(b.finance.refundDue || b.finance.balanceDue)} strong />
                </div>

                {payments.length ? (
                  <section className="mt-8">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Payments</p>
                    <table className="mt-2 w-full text-sm">
                      <tbody className="divide-y divide-slate-100">
                        {payments.map((p) => (
                          <tr key={p._id}>
                            <td className="py-1.5">{fmtDate(p.paidOn)}</td>
                            <td className="py-1.5">
                              {p.type === 'REFUND' ? 'Refund' : p.stage === 'ADVANCE' ? 'Advance' : 'Payment'} · {methodLabel(p.method)}
                              {p.reference ? ` · ${p.reference}` : ''}
                            </td>
                            <td className="py-1.5 text-right tabular">
                              {p.type === 'REFUND' ? '− ' : ''}
                              {money(p.amount)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </section>
                ) : null}

                <footer className="mt-10 border-t border-slate-200 pt-4 text-xs text-slate-500">
                  Check-in from {hotel.checkInTime} · check-out by {hotel.checkOutTime}. Thank you for staying with {hotel.name}.
                </footer>
              </article>
            </>
          );
        }}
      </QueryState>
    </div>
  );
}

function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex items-center justify-between ${strong ? 'border-t border-slate-200 pt-1.5 font-semibold text-slate-900' : 'text-slate-600'}`}>
      <span>{label}</span>
      <span className="tabular">{value}</span>
    </div>
  );
}
