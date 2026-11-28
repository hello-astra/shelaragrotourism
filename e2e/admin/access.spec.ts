import { expect, test } from '@playwright/test';
import { adminLogin, tag } from '../helpers';

test.describe('admin: roles and permissions', () => {
  test('a new staff role only sees and reaches what it is granted', async ({ page, browser }) => {
    const suffix = tag();
    const roleName = `Night auditor ${suffix}`;
    const email = `night.${suffix.toLowerCase()}@hotel.local`;
    const password = 'NightShift!2026';

    await adminLogin(page);
    await page.goto('/roles');
    await page.getByRole('button', { name: 'New role' }).click();
    const role = page.getByRole('dialog');
    await role.getByLabel('Key').fill(`NIGHT_${suffix}`);
    await role.getByLabel('Name').fill(roleName);
    await role.getByLabel('View overview dashboard').check();
    await role.getByLabel('View bookings').check();
    await role.getByRole('button', { name: 'Save' }).click();
    await expect(role).toBeHidden();
    await expect(page.getByRole('heading', { name: roleName })).toBeVisible();

    await page.goto('/users');
    await page.getByRole('button', { name: 'New user' }).click();
    const user = page.getByRole('dialog');
    await user.getByLabel('Name').fill('Night Auditor');
    await user.getByLabel('Email').fill(email);
    await user.getByLabel('Temporary password').fill(password);
    await user.getByRole('button', { name: roleName }).click();
    await user.getByRole('button', { name: 'Save' }).click();
    await expect(user).toBeHidden();
    await expect(page.getByText(email)).toBeVisible();

    // Sign in as the new user in a fresh browser context.
    const ctx = await browser.newContext({ baseURL: page.url().split('/users')[0] });
    const night = await ctx.newPage();
    await adminLogin(night, { email, password });
    const nav = night.getByRole('navigation').first();
    await expect(nav.getByRole('link', { name: 'Bookings' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Settings' })).toHaveCount(0);
    await expect(nav.getByRole('link', { name: 'Register' })).toHaveCount(0);
    // Going there directly is refused too (the API enforces the same rule).
    await night.goto('/settings');
    await expect(night.getByText(/permission|not allowed|access/i).first()).toBeVisible();
    await ctx.close();
  });
});
