import { expect, test } from '@playwright/test';
import { adminLogin, apiGet, apiToken, day, tag } from '../helpers';

test.describe('admin: booking lifecycle', () => {
  test('creates a booking with the wizard, records payments, changes dates and cancels it', async ({ page }) => {
    const guest = `E2E Walk-in ${tag()}`;
    await adminLogin(page);
    await page.goto('/bookings/new');

    await page.getByLabel('Check-in').fill(day(70));
    await page.getByLabel('Check-out').fill(day(72));
    await page.getByRole('button', { name: 'Check availability' }).click();
    await page.getByRole('button', { name: 'Add room' }).first().click();

    await page.getByLabel('Guest name').fill(guest);
    await page.getByLabel('Phone').fill('+91 98000 12345');
    await page.getByLabel('Email', { exact: true }).fill('e2e.walkin@example.com');
    await page.getByLabel('Record a payment with this booking').check();
    await page.getByLabel('Amount').fill('2000');
    await page.getByRole('button', { name: 'Create booking' }).click();

    await expect(page).toHaveURL(/\/bookings\/[0-9a-f]{24}$/);
    await expect(page.getByRole('heading', { name: guest })).toBeVisible();
    await expect(page.getByText('Partially paid').first()).toBeVisible();

    // A second, cash payment.
    await page.getByRole('button', { name: 'Record payment' }).click();
    const pay = page.getByRole('dialog');
    await pay.getByLabel('Method').selectOption('CASH');
    await pay.getByLabel('Amount').fill('1000');
    await pay.getByRole('button', { name: /record/i }).click();
    await expect(pay).toBeHidden();
    await expect(page.getByRole('cell', { name: 'Cash' }).first()).toBeVisible();

    // Extend by one night.
    await page.getByRole('button', { name: 'Change dates' }).click();
    const dates = page.getByRole('dialog');
    await dates.getByLabel('Check-out').fill(day(73));
    await dates.getByRole('button', { name: /save|change|update/i }).click();
    await expect(dates).toBeHidden();
    await expect(page.getByText(/3 nights/).first()).toBeVisible();

    // Internal remark.
    const remark = `Prefers a quiet room ${tag()}`;
    await page.getByPlaceholder(/remark|note/i).fill(remark);
    await page.getByRole('button', { name: /add remark|add note/i }).click();
    await expect(page.getByText(remark, { exact: true })).toBeVisible();
    await expect(page.getByText(`Remark: ${remark}`)).toBeVisible(); // also recorded in the audit timeline

    // Cancel with the policy fee (far enough out to be free).
    await page.getByRole('button', { name: /^cancel$|cancel booking/i }).first().click();
    const cancel = page.getByRole('dialog');
    await cancel.getByLabel('Reason').fill('E2E: guest changed plans');
    await cancel.getByRole('button', { name: /cancel booking/i }).click();
    await expect(cancel).toBeHidden();
    await expect(page.getByText('Cancelled').first()).toBeVisible();
    await expect(page.getByText(/refund due/i).first()).toBeVisible();
  });

  test('checks a guest in and out from the booking page', async ({ page, request }) => {
    // A same-day staff booking created through the API, then handled in the UI.
    const token = await apiToken(request);
    const avail = await apiGet(request, `/admin/bookings/availability?checkIn=${day(0)}&checkOut=${day(2)}&adults=2`, token);
    const category = avail.categories.find((c: { bookable: boolean }) => c.bookable);
    test.skip(!category, 'no room free tonight in the seeded data');
    const guest = `E2E In-house ${tag()}`;
    const created = await request.post('http://localhost:4100/api/v1/admin/bookings', {
      headers: { Authorization: `Bearer ${token}`, 'Idempotency-Key': `e2e-${Date.now()}-checkin` },
      data: { checkIn: day(0), checkOut: day(2), rooms: [{ categoryId: category.category._id, adults: 2, children: 0 }], guest: { name: guest, phone: '+91 98000 54321' } },
    });
    expect(created.ok(), await created.text()).toBeTruthy();
    const booking = await created.json();

    await adminLogin(page);
    await page.goto(`/bookings/${booking._id}`);
    await page.getByRole('button', { name: 'Check in' }).click();
    await page.getByRole('dialog').getByRole('button', { name: /check in|confirm/i }).click().catch(() => undefined);
    await expect(page.getByText('Checked in').first()).toBeVisible();
    await page.getByRole('button', { name: 'Check out' }).click();
    await page.getByRole('dialog').getByRole('button', { name: /check out|confirm/i }).click().catch(() => undefined);
    await expect(page.getByText('Checked out').first()).toBeVisible();
  });
});
