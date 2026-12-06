import { expect, test } from '@playwright/test';
import { day, tag } from '../helpers';

test.describe('website: booking journey', () => {
  test('searches, holds a room, books with a coupon and submits a UPI reference', async ({ page }) => {
    const email = `e2e.guest.${tag().toLowerCase()}@example.com`;
    await page.goto(`/rooms?checkIn=${day(80)}&checkOut=${day(82)}&adults=2&children=0&rooms=1`);
    await page.getByRole('button', { name: /select room/i }).first().click();
    await page.getByRole('button', { name: /continue|reserve/i }).first().click();
    await expect(page).toHaveURL(/\/book/);

    await page.getByLabel(/full name/i).fill('E2E Website Guest');
    await page.getByLabel(/email/i).first().fill(email);
    await page.getByLabel(/phone|mobile/i).first().fill('+91 98200 77777');

    // Coupon from the seed: 10% off the first direct booking.
    await page.getByPlaceholder(/discount code/i).fill('WELCOME10');
    await page.getByRole('button', { name: /apply/i }).click();
    await expect(page.getByText(/WELCOME10/i).first()).toBeVisible();

    // Pay by UPI: the full total is paid before the room is booked.
    await page.getByLabel(/pay by upi/i).check({ force: true });
    await page.getByRole('checkbox').last().check({ force: true });
    await page.getByRole('button', { name: /continue to payment/i }).click();

    await expect(page.getByRole('heading', { name: /pay the full amount by upi/i })).toBeVisible();
    await expect(page.locator('img[alt*="QR" i]').first()).toBeVisible();
    // No reference, no booking.
    await page.getByRole('button', { name: /confirm booking/i }).click();
    await expect(page.getByText(/enter the upi transaction reference/i)).toBeVisible();
    await expect(page).toHaveURL(/\/book$/);

    await page.getByLabel(/upi reference|utr/i).fill(`UTR${Date.now()}`.slice(0, 15));
    await page.getByRole('button', { name: /confirm booking/i }).click();

    await expect(page).toHaveURL(/\/booking\/[A-Z]{2,5}-\d{6}-[A-Z0-9]{5}/);
    const ref = page.url().split('/booking/')[1].split('?')[0];
    await expect(page.getByText(ref).first()).toBeVisible();
    await expect(page.getByText(/awaiting verification/i).first()).toBeVisible();
  });
});
