import ExcelJS from 'exceljs';
import {
  CHANNEL_LABELS,
  formatDisplayDate,
  monthLabel,
  toMajor,
  type FinancialSummaryResponseDTO,
  type RegisterResponseDTO,
} from '@hms/shared';

/** Neutralises spreadsheet formula injection in user-supplied text (OWASP CSV injection). */
export function safeText(value: unknown): string {
  const s = value == null ? '' : String(value);
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

const MONEY_FMT = '#,##0.00';

interface Column {
  header: string;
  key: string;
  width: number;
  money?: boolean;
}

function registerColumns(cashLabel: string): Column[] {
  return [
    // Same order as the hotel's original Excel register.
    { header: 'Sr. No.', key: 'srNo', width: 8 },
    { header: 'Guest Name', key: 'guestName', width: 26 },
    { header: 'Rate', key: 'rate', width: 12, money: true },
    { header: 'Check In', key: 'checkIn', width: 13 },
    { header: 'Check Out', key: 'checkOut', width: 13 },
    { header: 'No. of Rooms', key: 'rooms', width: 9 },
    { header: 'Nights', key: 'nights', width: 8 },
    { header: 'Total RNS', key: 'roomNights', width: 10 },
    { header: 'Total Amount', key: 'totalAmount', width: 14, money: true },
    { header: 'Advance Amount in Bank', key: 'bankAdvance', width: 14, money: true },
    { header: 'Final Amount in Bank', key: 'bankFinal', width: 14, money: true },
    { header: `Balance Amount with ${cashLabel}`, key: 'cash', width: 14, money: true },
    { header: 'Remarks / Discount', key: 'remarks', width: 40 },
    // Additional columns.
    { header: 'Booking Ref', key: 'ref', width: 18 },
    { header: 'Source', key: 'source', width: 12 },
    { header: 'Room Category', key: 'categories', width: 20 },
    { header: 'Discount', key: 'discount', width: 12, money: true },
    { header: 'OTA Commission', key: 'otaCommission', width: 12, money: true },
    { header: 'Refunded', key: 'refunded', width: 12, money: true },
    { header: 'Outstanding', key: 'balanceDue', width: 12, money: true },
    { header: 'Status', key: 'status', width: 12 },
    { header: 'Payment Status', key: 'paymentStatus', width: 14 },
  ];
}

function registerRowValues(r: RegisterResponseDTO['rows'][number]): Record<string, string | number> {
  return {
    srNo: r.srNo,
    guestName: safeText(r.guestName),
    rate: toMajor(r.rate),
    checkIn: formatDisplayDate(r.checkIn),
    checkOut: formatDisplayDate(r.checkOut),
    rooms: r.rooms,
    nights: r.nights,
    roomNights: r.roomNights,
    totalAmount: toMajor(r.totalAmount),
    bankAdvance: toMajor(r.bankAdvance),
    bankFinal: toMajor(r.bankFinal),
    cash: toMajor(r.cash),
    remarks: safeText(r.remarks),
    ref: r.ref,
    source: r.channel === 'DIRECT' ? r.source : CHANNEL_LABELS[r.channel],
    categories: safeText(r.categories),
    discount: toMajor(r.discount),
    otaCommission: toMajor(r.otaCommission),
    refunded: toMajor(r.refunded),
    balanceDue: toMajor(r.balanceDue),
    status: r.status,
    paymentStatus: r.paymentStatus,
  };
}

function styleHeader(row: ExcelJS.Row) {
  row.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F2937' } };
  row.alignment = { vertical: 'middle', wrapText: true };
  row.height = 32;
}

function addSheet(wb: ExcelJS.Workbook, name: string, title: string, columns: Column[], rows: Record<string, string | number>[], totals?: Record<string, string | number>) {
  const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 3 }] });
  ws.columns = columns.map((c) => ({ key: c.key, width: c.width }));
  ws.mergeCells(1, 1, 1, Math.min(columns.length, 8));
  ws.getCell(1, 1).value = title;
  ws.getCell(1, 1).font = { bold: true, size: 13 };
  ws.addRow([]);
  styleHeader(ws.addRow(columns.map((c) => c.header)));
  for (const r of rows) ws.addRow(r);
  if (totals) {
    const t = ws.addRow(totals);
    t.font = { bold: true };
    t.border = { top: { style: 'thin' } };
  }
  columns.forEach((c, i) => {
    if (c.money) ws.getColumn(i + 1).numFmt = MONEY_FMT;
  });
  return ws;
}

export async function registerWorkbook(register: RegisterResponseDTO, hotelName: string, summary?: FinancialSummaryResponseDTO): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = hotelName;
  wb.created = new Date();
  const columns = registerColumns(register.cashHolderLabel);
  const t = register.totals;
  addSheet(
    wb,
    'Register',
    `${hotelName} — Booking register ${formatDisplayDate(register.from)} to ${formatDisplayDate(register.to)}`,
    columns,
    register.rows.map(registerRowValues),
    {
      guestName: `TOTAL (${t.bookings} bookings)`,
      rooms: t.rooms,
      roomNights: t.roomNights,
      totalAmount: toMajor(t.totalAmount),
      bankAdvance: toMajor(t.bankAdvance),
      bankFinal: toMajor(t.bankFinal),
      cash: toMajor(t.cash),
      discount: toMajor(t.discount),
      otaCommission: toMajor(t.otaCommission),
      refunded: toMajor(t.refunded),
      balanceDue: toMajor(t.balanceDue),
    },
  );
  if (summary) addSummarySheet(wb, summary, hotelName);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function summaryColumns(cashLabel: string): Column[] {
  return [
    { header: 'Month', key: 'month', width: 18 },
    { header: 'Total No. of RNS', key: 'roomNights', width: 12 },
    { header: 'Amount in Bank (Advance + Remaining)', key: 'bankTotal', width: 18, money: true },
    { header: 'Advance in Bank', key: 'bankAdvance', width: 14, money: true },
    { header: 'Remaining in Bank', key: 'bankFinal', width: 14, money: true },
    { header: 'Room Revenue', key: 'roomRevenue', width: 14, money: true },
    { header: 'Total Revenue', key: 'totalRevenue', width: 14, money: true },
    { header: `Balance with ${cashLabel} (Cash)`, key: 'cash', width: 16, money: true },
    { header: 'Cancellation / No-show Fees', key: 'feeRevenue', width: 14, money: true },
    { header: 'Discounts', key: 'discounts', width: 12, money: true },
    { header: 'Taxes', key: 'taxes', width: 12, money: true },
    { header: 'OTA Commission', key: 'otaCommission', width: 14, money: true },
    { header: 'Net Revenue', key: 'netRevenue', width: 14, money: true },
    { header: 'Refunds', key: 'refunds', width: 12, money: true },
    { header: 'Outstanding', key: 'outstanding', width: 14, money: true },
    { header: 'Bookings', key: 'bookings', width: 10 },
    { header: 'Direct', key: 'directBookings', width: 9 },
    { header: 'OTA', key: 'otaBookings', width: 9 },
    { header: 'Cancelled', key: 'cancelledBookings', width: 10 },
  ];
}

function summaryValues(m: FinancialSummaryResponseDTO['months'][number], label: string): Record<string, string | number> {
  return {
    month: label,
    roomNights: m.roomNights,
    bankTotal: toMajor(m.bankTotal),
    bankAdvance: toMajor(m.bankAdvance),
    bankFinal: toMajor(m.bankFinal),
    roomRevenue: toMajor(m.roomRevenue),
    totalRevenue: toMajor(m.totalRevenue),
    cash: toMajor(m.cash),
    feeRevenue: toMajor(m.feeRevenue),
    discounts: toMajor(m.discounts),
    taxes: toMajor(m.taxes),
    otaCommission: toMajor(m.otaCommission),
    netRevenue: toMajor(m.netRevenue),
    refunds: toMajor(m.refunds),
    outstanding: toMajor(m.outstanding),
    bookings: m.bookings,
    directBookings: m.directBookings,
    otaBookings: m.otaBookings,
    cancelledBookings: m.cancelledBookings,
  };
}

function addSummarySheet(wb: ExcelJS.Workbook, summary: FinancialSummaryResponseDTO, hotelName: string) {
  const ws = addSheet(
    wb,
    'Monthly Summary',
    `${hotelName} — Monthly financial summary (period basis: ${summary.basis.period}, collections: ${summary.basis.collections})`,
    summaryColumns(summary.cashHolderLabel),
    summary.months.map((m) => summaryValues(m, monthLabel(m.period))),
    summaryValues(summary.totals, 'TOTAL'),
  );
  ws.addRow([]);
  ws.addRow(['Room revenue = room charges − discounts (extra-guest charges included when configured). Total revenue adds retained fees. Taxes are excluded.']);
  ws.addRow(['Bank = UPI + bank transfers; cash is reported separately. Collections and revenue are separate measures and are never added together.']);
}

export async function summaryWorkbook(summary: FinancialSummaryResponseDTO, hotelName: string): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = hotelName;
  addSummarySheet(wb, summary, hotelName);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/* ───────── CSV ───────── */

function csvCell(value: unknown): string {
  const s = safeText(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(headers: string[], rows: (string | number)[][]): string {
  return `﻿${[headers, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

export function registerCsv(register: RegisterResponseDTO): string {
  const columns = registerColumns(register.cashHolderLabel);
  return toCsv(
    columns.map((c) => c.header),
    register.rows.map((r) => {
      const values = registerRowValues(r);
      return columns.map((c) => values[c.key]);
    }),
  );
}

export async function genericWorkbook(sheetName: string, title: string, columns: Column[], rows: Record<string, string | number>[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  addSheet(wb, sheetName, title, columns, rows);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export type { Column as ExportColumn };
