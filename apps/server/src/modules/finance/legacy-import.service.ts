import ExcelJS from 'exceljs';
import { Types } from 'mongoose';
import { addDays, allocateProportionally, diffDays, eachNight, formatDateOnly, toMinor, type DateOnly, type PaymentMethod } from '@hms/shared';
import type { Actor } from '@/core/context';
import { sha256 } from '@/core/crypto';
import { badRequest, isAppError, notFound } from '@/core/errors';
import { runInTransaction } from '@/db/mongo';
import { writeAudit } from '@/modules/audit/audit.service';
import { computeFinance, financeFromLedger } from '@/modules/bookings/booking-finance';
import { generateBookingRef, snapshot } from '@/modules/bookings/booking-utils';
import { Booking, type BookingDoc } from '@/modules/bookings/booking.model';
import { createBooking } from '@/modules/bookings/booking.service';
import { availableOf, readInventory } from '@/modules/inventory/inventory.service';
import { insertPayment, recordPayment, type RecordPaymentInput } from '@/modules/payments/payments.service';
import { RoomCategory } from '@/modules/rooms/rooms.models';
import { getSettings, hotelToday } from '@/modules/settings/settings.service';

/* ───────── Column detection ───────── */

const COLUMN_ALIASES: Record<string, string[]> = {
  srNo: ['srno', 'srnumber', 'serialno', 'sno', 'sr'],
  guestName: ['guestname', 'nameofguest', 'guest', 'name'],
  rate: ['rate', 'roomrate', 'tariff'],
  checkIn: ['checkin', 'checkindate', 'arrival', 'arrivaldate'],
  checkOut: ['checkout', 'checkoutdate', 'departure', 'departuredate'],
  rooms: ['noofrooms', 'numberofrooms', 'rooms', 'room'],
  nights: ['nights', 'noofnights', 'night'],
  roomNights: ['totalrns', 'rns', 'roomnights', 'totalroomnights'],
  total: ['totalamount', 'total', 'amount'],
  advanceBank: ['advanceamountinbank', 'advanceinbank', 'advanceamount', 'advance'],
  finalBank: ['finalamountinbank', 'finalinbank', 'finalamount', 'final'],
  cash: ['balanceamountwithkaka', 'balancewithkaka', 'amountwithkaka', 'cashwithkaka', 'kaka', 'cash'],
  remarks: ['remarksdiscount', 'remarksanddiscount', 'remarks', 'remark', 'discount'],
};

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

function cellValue(cell: ExcelJS.Cell): unknown {
  const v = cell.value as unknown;
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    if ('result' in (v as object)) return (v as { result: unknown }).result;
    if ('richText' in (v as object)) return (v as { richText: { text: string }[] }).richText.map((t) => t.text).join('');
    if ('text' in (v as object)) return (v as { text: string }).text;
  }
  return v;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** Excel dates arrive as Date objects, serial numbers or day-first strings (Indian convention). */
export function parseDate(value: unknown): DateOnly | null {
  if (value == null || value === '') return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) return formatDateOnly(new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate())));
  if (typeof value === 'number' && value > 20000 && value < 80000) return addDays('1899-12-30', Math.floor(value));
  const s = String(value).trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) return valid(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})$/.exec(s);
  if (m) return valid(year(+m[3]), +m[2], +m[1]);
  m = /^(\d{1,2})[\s\-/]([A-Za-z]{3,9})[\s\-/,]*(\d{2,4})$/.exec(s);
  if (m) {
    const month = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1;
    if (month > 0) return valid(year(+m[3]), month, +m[1]);
  }
  return null;
}

function year(y: number) {
  return y < 100 ? 2000 + y : y;
}

function valid(y: number, mo: number, d: number): DateOnly | null {
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d ? formatDateOnly(date) : null;
}

export function parseAmount(value: unknown): number | null {
  if (value == null || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? toMinor(value) : null;
  const cleaned = String(value).replace(/[₹,\s]|rs\.?|inr/gi, '');
  if (!cleaned || cleaned === '-') return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? toMinor(n) : null;
}

function parseInt0(value: unknown): number | null {
  if (value == null || value === '') return null;
  const n = Number(String(value).replace(/[^\d.]/g, ''));
  return Number.isFinite(n) ? Math.round(n) : null;
}

/* ───────── Parsing ───────── */

export interface LegacyRow {
  rowNumber: number;
  srNo?: number;
  guestName: string;
  rate: number;
  checkIn: DateOnly;
  checkOut: DateOnly;
  rooms: number;
  nights: number;
  roomNights: number;
  totalAmount: number;
  advanceBank: number;
  finalBank: number;
  cash: number;
  remarks?: string;
  rowHash: string;
  historical: boolean;
  duplicate: boolean;
  issues: { level: 'error' | 'warning'; message: string }[];
}

export interface ParsedSheet {
  sheet: string;
  headerRow: number;
  columns: Record<string, string>;
  rows: LegacyRow[];
}

function detectHeader(ws: ExcelJS.Worksheet): { row: number; map: Map<string, number>; labels: Record<string, string> } | null {
  for (let r = 1; r <= Math.min(20, ws.rowCount); r++) {
    const map = new Map<string, number>();
    const labels: Record<string, string> = {};
    ws.getRow(r).eachCell((cell, col) => {
      const text = norm(String(cellValue(cell) ?? ''));
      if (!text) return;
      for (const [key, aliases] of Object.entries(COLUMN_ALIASES)) {
        if (map.has(key)) continue;
        if (aliases.some((a) => text === a || (a.length > 4 && text.startsWith(a)))) {
          map.set(key, col);
          labels[key] = String(cellValue(cell));
          break;
        }
      }
    });
    if (map.has('guestName') && map.has('checkIn') && map.has('checkOut') && map.size >= 5) return { row: r, map, labels };
  }
  return null;
}

export async function parseLegacyWorkbook(buffer: Buffer, sheetName?: string): Promise<ParsedSheet> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    throw badRequest('INVALID_WORKBOOK', 'The file is not a readable .xlsx workbook');
  }
  const sheets = sheetName ? [wb.getWorksheet(sheetName)].filter(Boolean) : wb.worksheets;
  for (const ws of sheets as ExcelJS.Worksheet[]) {
    const header = detectHeader(ws);
    if (!header) continue;
    const today = await hotelToday();
    const rows: LegacyRow[] = [];
    for (let r = header.row + 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const get = (key: string) => (header.map.has(key) ? cellValue(row.getCell(header.map.get(key)!)) : undefined);
      const guestName = String(get('guestName') ?? '').trim();
      if (!guestName || /^(total|grand total|sub ?total)$/i.test(guestName)) continue;
      const issues: LegacyRow['issues'] = [];
      const checkIn = parseDate(get('checkIn'));
      const checkOut = parseDate(get('checkOut'));
      if (!checkIn) issues.push({ level: 'error', message: `Unreadable check-in date "${String(get('checkIn') ?? '')}"` });
      if (!checkOut) issues.push({ level: 'error', message: `Unreadable check-out date "${String(get('checkOut') ?? '')}"` });
      const nights = checkIn && checkOut ? diffDays(checkIn, checkOut) : 0;
      if (checkIn && checkOut && nights < 1) issues.push({ level: 'error', message: 'Check-out is not after check-in' });
      const sheetNights = parseInt0(get('nights'));
      if (sheetNights != null && nights > 0 && sheetNights !== nights) issues.push({ level: 'warning', message: `Nights column says ${sheetNights}; dates give ${nights}` });
      let rooms = parseInt0(get('rooms')) ?? 0;
      if (rooms < 1) {
        rooms = 1;
        issues.push({ level: 'warning', message: 'No. of rooms missing; assuming 1' });
      }
      if (rooms > 20) issues.push({ level: 'error', message: 'More than 20 rooms in one row' });
      const roomNights = rooms * Math.max(nights, 0);
      const sheetRns = parseInt0(get('roomNights'));
      if (sheetRns != null && sheetRns !== roomNights && nights > 0) issues.push({ level: 'warning', message: `Total RNS says ${sheetRns}; rooms × nights = ${roomNights}` });
      let rate = parseAmount(get('rate'));
      let total = parseAmount(get('total'));
      if (total == null && rate != null) {
        total = rate * roomNights;
        issues.push({ level: 'warning', message: 'Total amount missing; computed as rate × rooms × nights' });
      }
      if (rate == null && total != null && roomNights > 0) rate = Math.round(total / roomNights);
      if (total == null || rate == null) issues.push({ level: 'error', message: 'Rate and total amount are both missing' });
      const advanceBank = parseAmount(get('advanceBank')) ?? 0;
      const finalBank = parseAmount(get('finalBank')) ?? 0;
      const cash = parseAmount(get('cash')) ?? 0;
      if (total != null && advanceBank + finalBank + cash > total) issues.push({ level: 'warning', message: 'Collections exceed the total amount' });
      const remarks = String(get('remarks') ?? '').trim() || undefined;
      const srNo = parseInt0(get('srNo')) ?? undefined;
      const rowHash = sha256([ws.name, guestName.toLowerCase(), checkIn, checkOut, rooms, total, advanceBank, finalBank, cash].join('|'));
      rows.push({
        rowNumber: r,
        srNo,
        guestName,
        rate: rate ?? 0,
        checkIn: checkIn ?? '',
        checkOut: checkOut ?? '',
        rooms,
        nights: Math.max(nights, 0),
        roomNights,
        totalAmount: total ?? 0,
        advanceBank,
        finalBank,
        cash,
        remarks,
        rowHash,
        historical: !!checkOut && checkOut <= today,
        duplicate: false,
        issues,
      });
    }
    const existing = new Set(
      (await Booking.find({ 'legacy.rowHash': { $in: rows.map((r) => r.rowHash) } }, { 'legacy.rowHash': 1 }).lean()).map((b) => b.legacy?.rowHash),
    );
    rows.forEach((r) => (r.duplicate = existing.has(r.rowHash)));
    return { sheet: ws.name, headerRow: header.row, columns: header.labels, rows };
  }
  throw badRequest('HEADER_NOT_FOUND', 'Could not find a header row with Guest Name, Check In and Check Out columns');
}

/* ───────── Preview & commit ───────── */

export async function previewImport(buffer: Buffer, opts: { sheet?: string; categoryId?: string }) {
  const parsed = await parseLegacyWorkbook(buffer, opts.sheet);
  if (opts.categoryId) {
    // Capacity check for stays that are still running or in the future.
    const upcoming = parsed.rows.filter((r) => !r.historical && !r.duplicate && !r.issues.some((i) => i.level === 'error'));
    if (upcoming.length) {
      const from = upcoming.reduce((m, r) => (r.checkIn < m ? r.checkIn : m), upcoming[0].checkIn);
      const to = upcoming.reduce((m, r) => (r.checkOut > m ? r.checkOut : m), upcoming[0].checkOut);
      const inventory = (await readInventory([opts.categoryId], from, to)).get(opts.categoryId)!;
      const demand = new Map<DateOnly, number>();
      for (const r of upcoming) {
        for (const night of eachNight(r.checkIn, r.checkOut)) {
          demand.set(night, (demand.get(night) ?? 0) + r.rooms);
          if (demand.get(night)! > availableOf(inventory.get(night)!)) {
            r.issues.push({ level: 'error', message: `Not enough rooms in the selected category on ${night}` });
            break;
          }
        }
      }
    }
  }
  const summary = {
    rows: parsed.rows.length,
    valid: parsed.rows.filter((r) => !r.duplicate && !r.issues.some((i) => i.level === 'error')).length,
    errors: parsed.rows.filter((r) => r.issues.some((i) => i.level === 'error')).length,
    warnings: parsed.rows.filter((r) => r.issues.some((i) => i.level === 'warning')).length,
    duplicates: parsed.rows.filter((r) => r.duplicate).length,
    historical: parsed.rows.filter((r) => r.historical).length,
    upcoming: parsed.rows.filter((r) => !r.historical).length,
    totalAmount: parsed.rows.reduce((s, r) => s + r.totalAmount, 0),
    bank: parsed.rows.reduce((s, r) => s + r.advanceBank + r.finalBank, 0),
    cash: parsed.rows.reduce((s, r) => s + r.cash, 0),
  };
  return { ...parsed, summary };
}

/**
 * Per-room nightly amounts reproducing the sheet exactly: Rate per room-night, with the
 * shortfall to Total Amount recorded as a discount; if the total is higher than
 * rate × rooms × nights, the total is spread across the room-nights instead.
 */
function nightlyFor(row: LegacyRow, nights: DateOnly[]): { lines: { date: DateOnly; rate: number }[][]; discount: number } {
  const expected = row.rate * row.roomNights;
  if (row.totalAmount <= expected) {
    const line = nights.map((date) => ({ date, rate: row.rate }));
    return { lines: Array.from({ length: row.rooms }, () => line), discount: expected - row.totalAmount };
  }
  const parts = allocateProportionally(row.totalAmount, Array(row.roomNights).fill(1));
  return {
    lines: Array.from({ length: row.rooms }, (_, r) => nights.map((date, n) => ({ date, rate: parts[r * nights.length + n] }))),
    discount: 0,
  };
}

function paymentsFor(row: LegacyRow, bankMethod: PaymentMethod, today: DateOnly): RecordPaymentInput[] {
  const clampPast = (d: DateOnly) => (d > today ? today : d);
  const out: RecordPaymentInput[] = [];
  if (row.advanceBank > 0) out.push({ method: bankMethod, amount: row.advanceBank, stage: 'ADVANCE', paidAt: clampPast(addDays(row.checkIn, -1)), note: 'Imported: Advance Amount in Bank' });
  if (row.finalBank > 0) out.push({ method: bankMethod, amount: row.finalBank, stage: 'FINAL', paidAt: clampPast(row.checkOut), note: 'Imported: Final Amount in Bank' });
  if (row.cash > 0) out.push({ method: 'CASH', amount: row.cash, stage: 'FINAL', paidAt: clampPast(row.checkOut), note: 'Imported: Balance Amount with cash holder' });
  return out;
}

/** Historical stays: recorded as completed bookings with their payments, without touching inventory. */
async function importHistorical(row: LegacyRow, categoryId: string, sheet: string, actor: Actor, bankMethod: PaymentMethod) {
  const settings = await getSettings();
  const today = await hotelToday();
  const category = await RoomCategory.findById(categoryId).lean();
  if (!category) throw notFound('Room category');
  const nights = eachNight(row.checkIn, row.checkOut);
  const { lines, discount } = nightlyFor(row, nights);
  const roomCharges = lines.reduce((s, l) => s + l.reduce((t, n) => t + n.rate, 0), 0);
  return runInTransaction(async (session) => {
    const bookingId = new Types.ObjectId();
    const doc: Partial<BookingDoc> = {
      _id: bookingId,
      ref: generateBookingRef(settings.booking.refPrefix, today),
      source: 'LEGACY',
      channel: 'DIRECT',
      createdVia: 'IMPORT',
      guest: { name: row.guestName, phone: 'Not recorded' },
      checkIn: row.checkIn,
      checkOut: row.checkOut,
      nights: nights.length,
      adults: row.rooms * category.baseOccupancy,
      children: 0,
      rooms: lines.map((nightly) => {
        const roomCharge = nightly.reduce((s, n) => s + n.rate, 0);
        return {
          _id: new Types.ObjectId(),
          categoryId: category._id,
          categoryName: category.name,
          roomId: null,
          roomNumber: null,
          adults: category.baseOccupancy,
          children: 0,
          nightly,
          extraGuestPerNight: 0,
          roomCharge,
          extraGuestCharge: 0,
          lineTotal: roomCharge,
        };
      }),
      roomNights: row.roomNights,
      pricing: {
        roomCharges,
        extraGuestCharges: 0,
        discounts: discount > 0 ? [{ type: 'MANUAL', label: row.remarks || 'Discount (imported)', amount: discount }] : [],
        discountTotal: discount,
        taxes: [],
        taxTotal: 0,
        grandTotal: roomCharges - discount,
        rateOverridden: true,
      },
      status: 'CHECKED_OUT',
      remarks: [],
      needsRoomAssignment: false,
      legacy: { srNo: row.srNo, sheet, remarks: row.remarks, rowHash: row.rowHash, historical: true },
      idempotencyKey: `legacy:${row.rowHash}`,
      createdBy: snapshot(actor),
    };
    doc.finance = computeFinance(doc as BookingDoc, []);
    const [booking] = await Booking.create([doc], { session });
    for (const p of paymentsFor(row, bankMethod, today)) await insertPayment(session, booking, p, actor, { status: 'VERIFIED', settings });
    booking.finance = await financeFromLedger(session, booking);
    await Booking.updateOne({ _id: booking._id }, { $set: { finance: booking.finance } }, { session });
    await writeAudit({ actor, action: 'booking.imported', entityType: 'Booking', entityId: String(booking._id), entityRef: booking.ref, summary: `Imported from Excel (${sheet}, row ${row.rowNumber})`, session });
    return booking.ref;
  });
}

export async function commitImport(buffer: Buffer, opts: { sheet?: string; categoryId: string }, actor: Actor) {
  const category = await RoomCategory.findById(opts.categoryId).lean();
  if (!category) throw notFound('Room category');
  const preview = await previewImport(buffer, opts);
  const settings = await getSettings();
  const today = await hotelToday();
  const bankMethod: PaymentMethod = settings.payments.enabledMethods.includes('BANK_TRANSFER') ? 'BANK_TRANSFER' : 'UPI';
  const result = { created: 0, skipped: 0, failed: [] as { rowNumber: number; guestName: string; error: string }[], refs: [] as string[] };

  for (const row of preview.rows) {
    if (row.duplicate || row.issues.some((i) => i.level === 'error')) {
      result.skipped++;
      continue;
    }
    try {
      if (row.historical) {
        result.refs.push(await importHistorical(row, opts.categoryId, preview.sheet, actor, bankMethod));
      } else {
        const nights = eachNight(row.checkIn, row.checkOut);
        const { lines, discount } = nightlyFor(row, nights);
        const payments = paymentsFor(row, bankMethod, today);
        const booking = await createBooking(
          {
            source: 'LEGACY',
            channel: 'DIRECT',
            createdVia: 'IMPORT',
            checkIn: row.checkIn,
            checkOut: row.checkOut,
            lines: lines.map((nightly) => ({ categoryId: opts.categoryId, adults: category.baseOccupancy, children: 0, explicitNightly: nightly })),
            guest: { name: row.guestName, phone: 'Not recorded' },
            manualDiscount: discount > 0 ? { kind: 'AMOUNT', value: discount, reason: row.remarks || 'Discount (imported)' } : null,
            status: 'CONFIRMED',
            legacy: { srNo: row.srNo, sheet: preview.sheet, remarks: row.remarks, rowHash: row.rowHash },
            idempotencyKey: `legacy:${row.rowHash}`,
            initialPayment: payments[0] ?? null,
            silent: true,
          },
          actor,
        );
        for (const p of payments.slice(1)) await recordPayment(String(booking._id), p, actor);
        result.refs.push(booking.ref);
      }
      result.created++;
    } catch (err) {
      result.failed.push({ rowNumber: row.rowNumber, guestName: row.guestName, error: isAppError(err) ? err.message : (err as Error).message });
    }
  }
  await writeAudit({
    actor,
    action: 'finance.legacy_import',
    entityType: 'Import',
    entityId: preview.sheet,
    summary: `Excel register import: ${result.created} created, ${result.skipped} skipped, ${result.failed.length} failed`,
    meta: { sheet: preview.sheet, category: category.name },
  });
  return result;
}
