import { expect, test } from '@playwright/test';
import { day } from '../helpers';

test.describe('website: pay at hotel', () => {
  test('pays the fixed advance by UPI before the room is booked', async ({ page }) => {
    await page.goto(`/rooms?checkIn=${day(86)}&checkOut=${day(87)}&adults=2&children=0&rooms=1`);
    await page.getByRole('button', { name: /select room/i }).first().click();
    await page.getByRole('button', { name: /continue|reserve/i }).first().click();
    await expect(page).toHaveURL(/\/book/);

    await page.getByLabel(/full name/i).fill('E2E Pay At Hotel');
    await page.getByRole('textbox', { name: /mobile number/i }).fill(`+91 9${Date.now().toString().slice(-9)}`);
    await page.getByRole('radio', { name: /^pay at the hotel/i }).check({ force: true });
    await page.getByRole('checkbox').last().check({ force: true });
    await page.getByRole('button', { name: /continue to payment/i }).click();

    // The advance is fixed (₹1,500 up to a ₹4,000 total, ₹2,000 above) and cannot be edited.
    await expect(page.getByRole('heading', { name: /pay the advance by upi/i })).toBeVisible();
    await expect(page.getByText(/^₹(1,500|2,000)(\.00)?$/).first()).toBeVisible();
    await expect(page.getByLabel(/amount/i)).toHaveCount(0);

    await page.getByLabel(/upi reference|utr/i).fill(`UTR${Date.now()}`.slice(0, 15));
    await page.getByRole('button', { name: /confirm booking/i }).click();

    await expect(page).toHaveURL(/\/booking\/[A-Z]{2,5}-\d{6}-[A-Z0-9]{5}/);
    await expect(page.getByText(/we have your upi payment of ₹(1,500|2,000)/i)).toBeVisible();
  });
});
