import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { formatDisplayDate } from '@hms/shared';
import { Booking } from '@/modules/bookings/booking.model';
import { bookingRegister } from '@/modules/finance/finance.service';
import { parseAmount, parseDate } from '@/modules/finance/legacy-import.service';
import { reconcileInventory } from '@/modules/inventory/inventory.service';
import { api, day, seedCategory, staffToken } from './helpers';

/** A workbook shaped like the hotel's existing register. */
async function registerWorkbook(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Nov 2026');
  ws.addRow(['Booking register']);
  ws.addRow([
    'Sr. No.',
    'Guest Name',
    'Rate',
    'Check In',
    'Check Out',
    'No. of Rooms',
    'Nights',
    'Total RNS',
    'Total Amount',
    'Advance Amount in Bank',
    'Final Amount in Bank',
    'Balance Amount with Kaka',
    'Remarks / Discount',
  ]);
  const past = (n: number) => new Date(`${day(n)}T00:00:00Z`);
  ws.addRow([1, 'Sunil Patil', 3500, past(-20), past(-18), 2, 2, 4, 13000, 5000, 0, 8000, 'Disc 1000 regular']);
  ws.addRow([2, 'Priya Nair', '4,000', formatDisplayDate(day(25)), formatDisplayDate(day(27)), 1, 2, 2, '₹8,000', 2000, '', '', '']);
  ws.addRow([3, 'Broken Row', 3000, 'someday', past(-5), 1, 1, 1, 3000, 0, 0, 0, '']);
  ws.addRow(['', 'Total', '', '', '', 3, 5, 7, 24000, 7000, 0, 8000, '']);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe('legacy Excel register import', () => {
  it('parses Indian date and amount formats', () => {
    expect(parseDate('05/11/2026')).toBe('2026-11-05');
    expect(parseDate('5-Nov-26')).toBe('2026-11-05');
    expect(parseDate(46331)).toBe('2026-11-05');
    expect(parseDate('31/02/2026')).toBeNull();
    expect(parseAmount('₹ 12,500.50')).toBe(1250050);
    expect(parseAmount('-')).toBeNull();
  });

  it('previews, imports and refuses to import the same rows twice', async () => {
    const { token } = await staffToken();
    const { categoryId } = await seedCategory({ rooms: 3 });
    const file = await registerWorkbook();

    const preview = await api()
      .post('/api/v1/admin/imports/legacy-register/preview')
      .set('Authorization', `Bearer ${token}`)
      .field('categoryId', categoryId)
      .attach('file', file, 'register.xlsx')
      .expect(200);
    expect(preview.body.columns.cash).toBe('Balance Amount with Kaka');
    expect(preview.body.summary).toMatchObject({ rows: 3, valid: 2, errors: 1, historical: 2, upcoming: 1 });

    const commit = await api()
      .post('/api/v1/admin/imports/legacy-register/commit')
      .set('Authorization', `Bearer ${token}`)
      .field('categoryId', categoryId)
      .attach('file', file, 'register.xlsx')
      .expect(200);
    expect(commit.body).toMatchObject({ created: 2, skipped: 1, failed: [] });

    const sunil = (await Booking.findOne({ 'guest.name': 'Sunil Patil' }).lean())!;
    expect(sunil).toMatchObject({ source: 'LEGACY', status: 'CHECKED_OUT', roomNights: 4, legacy: { historical: true, srNo: 1 } });
    expect(sunil.pricing).toMatchObject({ roomCharges: 1400000, discountTotal: 100000, grandTotal: 1300000 });
    expect(sunil.finance).toMatchObject({ bankAdvance: 500000, cashTotal: 800000, balanceDue: 0 });

    const priya = (await Booking.findOne({ 'guest.name': 'Priya Nair' }).lean())!;
    expect(priya).toMatchObject({ status: 'CONFIRMED', checkIn: day(25), nights: 2 });
    expect(priya.finance).toMatchObject({ bankAdvance: 200000, balanceDue: 600000 });
    expect(priya.rooms[0].roomId).toBeTruthy(); // future stays go through the booking engine
    expect(await reconcileInventory(day(0), day(60))).toEqual([]);

    const register = await bookingRegister({ from: day(-25), to: day(-15) });
    expect(register.rows.find((r) => r.guestName === 'Sunil Patil')).toMatchObject({ rate: 350000, rooms: 2, roomNights: 4, cash: 800000 });

    const again = await api()
      .post('/api/v1/admin/imports/legacy-register/commit')
      .set('Authorization', `Bearer ${token}`)
      .field('categoryId', categoryId)
      .attach('file', file, 'register.xlsx')
      .expect(200);
    expect(again.body).toMatchObject({ created: 0, skipped: 3 });
  });
});
