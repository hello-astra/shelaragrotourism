import { expect, test } from '@playwright/test';
import { day } from '../helpers';

test.describe('website: pay at hotel', () => {
  test('verifies the mobile number by one-time code and books a tentative stay', async ({ page }) => {
    await page.goto(`/rooms?checkIn=${day(86)}&checkOut=${day(87)}&adults=2&children=0&rooms=1`);
    await page.getByRole('button', { name: /select room/i }).first().click();
    await page.getByRole('button', { name: /continue|reserve/i }).first().click();
    await expect(page).toHaveURL(/\/book/);

    await page.getByLabel(/full name/i).fill('E2E Pay At Hotel');
    await page.getByRole('textbox', { name: /mobile number/i }).fill(`+91 9${Date.now().toString().slice(-9)}`);

    // The UPI advance is preselected; pay at hotel needs the number verified first.
    await page.getByLabel(/pay at the hotel/i).check({ force: true });
    await page.getByRole('checkbox').last().check({ force: true });
    await page.getByRole('button', { name: /confirm booking/i }).click();
    await expect(page.getByText(/verify your mobile number \(in the payment section\)/i)).toBeVisible();

    await page.getByRole('button', { name: /send code/i }).click();
    // WhatsApp is not connected in the e2e stack, so the page shows the code in test mode.
    const code = ((await page.getByText(/your code is/i).innerText()).match(/\d{6}/) ?? [''])[0];
    await page.getByLabel(/verification code/i).fill(code);
    await page.getByRole('button', { name: /^verify$/i }).click();
    await expect(page.getByText(/mobile number .* verified/i)).toBeVisible();

    await page.getByRole('button', { name: /confirm booking/i }).click();
    await expect(page).toHaveURL(/\/booking\/[A-Z]{2,5}-\d{6}-[A-Z0-9]{5}/);
    await expect(page.getByText(/reconfirm closer to your arrival/i)).toBeVisible();
    await expect(page.getByText(/we will ask you to confirm you are still coming/i)).toBeVisible();
  });
});
