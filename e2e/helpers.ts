import { expect, type APIRequestContext, type Page } from '@playwright/test';

export const E2E = {
  apiPort: 4100,
  adminPort: 5273,
  webPort: 5274,
  apiOrigin: 'http://localhost:4100',
  api: 'http://localhost:4100/api/v1',
  admin: 'http://localhost:5273',
  web: 'http://localhost:5274',
};

/** Accounts created by the seed. */
export const ADMIN_USER = { email: 'admin@hotel.local', password: 'ChangeMe!2026' };
export const GUEST_USER = { email: 'guest@example.com', password: 'Guest!2026' };

/** Hotel calendar date `offset` days from today (Asia/Kolkata), as YYYY-MM-DD. */
export function day(offset: number): string {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

export async function adminLogin(page: Page, user = ADMIN_USER): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Email').fill(user.email);
  await page.getByLabel('Password').fill(user.password);
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

export async function apiToken(request: APIRequestContext, user = ADMIN_USER, audience: 'admin' | 'web' = 'admin'): Promise<string> {
  const res = await request.post(`${E2E.api}/auth/login`, { data: { ...user, audience } });
  expect(res.ok(), await res.text()).toBeTruthy();
  return (await res.json()).accessToken as string;
}

export async function apiGet<T = any>(request: APIRequestContext, path: string, token: string): Promise<T> {
  const res = await request.get(`${E2E.api}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  expect(res.ok(), await res.text()).toBeTruthy();
  return res.json() as Promise<T>;
}

/** Waits for the confirmation dialog an action opens and confirms it with `button`. */
export async function confirmDialog(page: Page, button: string): Promise<void> {
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: button, exact: true }).click();
  await expect(dialog).toBeHidden();
}

/** A unique, readable suffix for names created by a test run. */
export const tag = () => Date.now().toString(36).slice(-5).toUpperCase();
