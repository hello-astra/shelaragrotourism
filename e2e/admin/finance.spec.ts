import { expect, test, type Page } from '@playwright/test';
import { adminLogin, confirmDialog } from '../helpers';

async function setCashHolderLabel(page: Page, label: string) {
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Finance rules' }).click();
  await page.getByLabel('Cash holder label').fill(label);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText(/saved/i).first()).toBeVisible();
}

test.describe('admin: finance', () => {
  test('the cash-holder setting relabels the register, which exports to Excel and CSV', async ({ page }) => {
    await adminLogin(page);
    await setCashHolderLabel(page, 'Cashier');
    try {
      await page.goto('/register');
      await expect(page.getByRole('columnheader', { name: /balance amount with cashier/i })).toBeVisible();
      await expect(page.getByRole('columnheader', { name: /total rns/i })).toBeVisible();
      await expect(page.getByText(/^Total \(\d+\)/).first()).toBeVisible();

      const xlsx = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Excel' }).click();
      expect((await xlsx).suggestedFilename()).toMatch(/^register-.*\.xlsx$/);
      const csv = page.waitForEvent('download');
      await page.getByRole('button', { name: 'CSV' }).click();
      expect((await csv).suggestedFilename()).toMatch(/^register-.*\.csv$/);
    } finally {
      await setCashHolderLabel(page, 'Kaka');
    }
  });

  test('verifies a guest-submitted UPI payment', async ({ page }) => {
    await adminLogin(page);
    await page.goto('/payments');
    await page.getByRole('button', { name: 'To verify', exact: true }).click();
    const verifyButtons = page.getByRole('button', { name: 'Verify', exact: true });
    await expect(verifyButtons.first()).toBeVisible();
    const before = await verifyButtons.count();
    await verifyButtons.first().click();
    await confirmDialog(page, 'Verify');
    await expect(page.getByText('Payment verified')).toBeVisible();
    await expect(verifyButtons).toHaveCount(before - 1);
  });

  test('monthly summary and analytics render for the period', async ({ page }) => {
    await adminLogin(page);
    await page.goto('/reports');
    await expect(page.getByText(/total no\. of rns/i).first()).toBeVisible();
    await expect(page.getByText(/balance with kaka/i).first()).toBeVisible();
    await page.goto('/analytics');
    await expect(page.getByText(/occupancy/i).first()).toBeVisible();
    await expect(page.getByText(/RevPAR/i).first()).toBeVisible();
  });
});
