import { expect, test } from '@playwright/test';
import { adminLogin, E2E, tag } from '../helpers';

test.describe('admin: live updates and photo uploads', () => {
  test('a website enquiry is announced without reloading', async ({ page, request }) => {
    const name = `Live Guest ${tag()}`;
    // The socket is ready once the server accepts its session ("40…"); with polling there is no socket.
    const socketReady = new Promise<void>((resolve) => {
      page.on('websocket', (ws) => ws.on('framereceived', (f) => String(f.payload).startsWith('40') && resolve()));
    });
    await adminLogin(page);
    await Promise.race([socketReady, page.waitForTimeout(8_000)]);
    const res = await request.post(`${E2E.api}/public/enquiries`, { data: { name, email: 'live@example.com', message: 'Is the lawn free for a family lunch?' } });
    expect(res.status()).toBe(201);
    // By websocket at once, or by polling (VITE_REALTIME=poll, used on Vercel) within 20 seconds.
    await expect(page.getByText(`New enquiry from ${name}`).first()).toBeVisible({ timeout: 40_000 });
  });

  test('a photo over the upload limit is scaled down before it is sent', async ({ page }) => {
    await adminLogin(page);
    await page.goto('/content?tab=media');
    const upload = page.waitForResponse((r) => r.url().endsWith('/admin/media') && r.request().method() === 'POST');
    const size = await page.locator('input[type=file]').first().evaluate(async (el) => {
      const canvas = new OffscreenCanvas(4000, 3000);
      const ctx = canvas.getContext('2d')!;
      const img = ctx.createImageData(4000, 3000);
      for (let i = 0; i < img.data.length; i += 4) {
        const v = 100 + Math.random() * 30;
        img.data.set([v, v + ((i / 16_000) % 100), v, 255], i);
      }
      ctx.putImageData(img, 0, 0);
      const blob = await canvas.convertToBlob({ type: 'image/png' });
      const files = new DataTransfer();
      files.items.add(new File([blob], 'large.png', { type: 'image/png' }));
      (el as HTMLInputElement).files = files.files;
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return blob.size;
    });
    expect(size).toBeGreaterThan(8 * 1024 * 1024); // the server's own limit
    const res = await upload;
    expect(res.ok(), await res.text()).toBeTruthy();
    expect((await res.json()).width).toBe(2200);
  });
});
