import { expect, test } from '@playwright/test';
import { adminLogin, day, E2E, tag } from '../helpers';

test.describe('admin: hotel set-up', () => {
  test('creates a coupon that the website then accepts', async ({ page, request }) => {
    const code = `E2E${tag()}`;
    await adminLogin(page);
    await page.goto('/promotions');
    await page.getByRole('tab', { name: /coupons/i }).click();
    await page.getByRole('button', { name: 'New coupon' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Code').fill(code);
    await dialog.getByLabel('Description').fill('E2E coupon');
    await dialog.getByLabel('Percent').fill('15');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText(code)).toBeVisible();

    // The website quote applies it.
    const categories = await (await request.get(`${E2E.api}/public/categories`)).json();
    const quote = await request.post(`${E2E.api}/public/quote`, {
      data: { checkIn: day(90), checkOut: day(91), rooms: [{ categoryId: categories[0]._id, adults: 2, children: 0 }], couponCode: code },
    });
    expect((await quote.json()).coupon).toMatchObject({ applied: true });
  });

  test('blocks a room for maintenance and releases it', async ({ page }) => {
    const note = `E2E repaint ${tag()}`;
    await adminLogin(page);
    await page.goto('/rooms');
    await page.getByRole('tab', { name: 'Blocks' }).click();
    await page.getByRole('button', { name: 'Block a room' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Room').selectOption({ index: 1 });
    await dialog.getByLabel('First night blocked').fill(day(150));
    await dialog.getByLabel('Available again from').fill(day(152));
    await dialog.getByLabel('Note').fill(note);
    await dialog.getByRole('button', { name: 'Block room' }).click();
    await expect(dialog).toBeHidden();
    const row = page.getByRole('row').filter({ hasText: note });
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: 'Release' }).click();
    const confirm = page.getByRole('dialog');
    if (await confirm.isVisible().catch(() => false)) await confirm.getByRole('button', { name: /release|confirm/i }).last().click();
    await expect(page.getByRole('row').filter({ hasText: note })).toHaveCount(0);
  });

  test('publishes a website change that the guest site shows', async ({ page }) => {
    const tagline = `Quiet hills, warm hosts ${tag()}`;
    await adminLogin(page);
    await page.goto('/content');
    const field = page.getByLabel('Tagline');
    const original = await field.inputValue();
    await field.fill(tagline);
    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByRole('button', { name: 'Publish' })).toBeEnabled();
    await page.getByRole('button', { name: 'Publish' }).click();
    const confirm = page.getByRole('dialog');
    if (await confirm.isVisible().catch(() => false)) await confirm.getByRole('button', { name: /publish/i }).last().click();
    await expect(page.getByRole('button', { name: 'Publish' })).toBeDisabled();

    const site = await page.context().newPage();
    await site.goto(E2E.web);
    await expect(site.getByText(tagline, { exact: false }).first()).toBeVisible();
    await site.close();

    // Restore the original tagline.
    await field.fill(original);
    await page.getByRole('button', { name: 'Save draft' }).click();
    await page.getByRole('button', { name: 'Publish' }).click();
    if (await confirm.isVisible().catch(() => false)) await confirm.getByRole('button', { name: /publish/i }).last().click();
    await expect(page.getByRole('button', { name: 'Publish' })).toBeDisabled();
  });

  test('activates and tests the Stayflexi channel-manager connection, and connects another one', async ({ page }) => {
    await adminLogin(page);
    await page.goto('/channels');
    await expect(page.getByRole('heading', { name: 'Channel manager', exact: true })).toBeVisible();
    await expect(page.getByText('What Stayflexi receives')).toBeVisible();
    await page.getByText('Manage', { exact: true }).first().click();
    await expect(page.getByRole('heading', { name: 'Stayflexi', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Activate' }).click();
    await expect(page.getByText('Active', { exact: true }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Test' }).click();
    await expect(page.getByText(/ready to receive|accepted/i).first()).toBeVisible();
    await page.getByRole('tab', { name: /bookings sent/i }).click();
    await expect(page.getByText('Bookings sent', { exact: true }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Pause' }).click();
    await expect(page.getByText('Paused', { exact: true }).first()).toBeVisible();

    await page.goto('/channels');
    await page.getByRole('button', { name: /add another channel manager/i }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('radio', { name: /other channel manager/i }).click();
    await dialog.getByLabel('Name').fill(`E2E relay ${tag()}`);
    await dialog.getByRole('button', { name: 'Create connection' }).click();
    const secret = page.getByRole('dialog', { name: /webhook secret/i });
    await expect(secret).toBeVisible();
    await secret.getByRole('button', { name: 'I have stored it' }).click();
    await expect(secret).toBeHidden();
  });
});
