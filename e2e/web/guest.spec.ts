import { expect, test, type APIRequestContext } from '@playwright/test';
import { day, E2E, GUEST_USER, tag } from '../helpers';

/** Books a room through the public API (hold → booking), as the website itself does. */
async function bookViaApi(request: APIRequestContext, offset: number) {
  const categories = await (await request.get(`${E2E.api}/public/categories`)).json();
  const stay = { checkIn: day(offset), checkOut: day(offset + 1), rooms: [{ categoryId: categories[0]._id, adults: 2, children: 0 }] };
  const hold = await (await request.post(`${E2E.api}/public/holds`, { data: stay })).json();
  const phone = `+91 9${Date.now().toString().slice(-9)}`;
  const res = await request.post(`${E2E.api}/public/bookings`, {
    headers: { 'Idempotency-Key': `e2e-guest-${Date.now()}` },
    // Website bookings are paid by UPI first: here the full total.
    data: {
      ...stay,
      holdId: hold._id,
      holdToken: hold.holdToken,
      guest: { name: `E2E Lookup ${tag()}`, phone },
      paymentMethod: 'UPI',
      payment: { amount: hold.quote.grandTotal, reference: `UTR${Date.now()}` },
    },
  });
  expect(res.ok(), await res.text()).toBeTruthy();
  return { ref: (await res.json()).booking.ref as string, phone };
}

test.describe('website: guest self-service', () => {
  test('a signed-in guest sees their booking history and opens a booking', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Email').fill(GUEST_USER.email);
    await page.getByLabel('Password').fill(GUEST_USER.password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).not.toHaveURL(/\/login/);

    await page.goto('/account/bookings');
    const first = page.getByRole('link', { name: /[A-Z]{2,5}-\d{6}-[A-Z0-9]{5}/ }).first();
    await expect(first).toBeVisible();
    const ref = (await first.innerText()).match(/[A-Z]{2,5}-\d{6}-[A-Z0-9]{5}/)![0];
    await first.click();
    await expect(page).toHaveURL(new RegExp(`/booking/${ref}`));
    await expect(page.getByText(ref).first()).toBeVisible();

    // The session survives a reload (refresh-token cookie).
    await page.reload();
    await expect(page.getByText(ref).first()).toBeVisible();
  });

  test('finds a booking by reference and phone, then requests cancellation', async ({ page, request }) => {
    const { ref, phone } = await bookViaApi(request, 120);
    await page.goto('/find-booking');
    await page.getByLabel('Booking reference').fill(ref);
    await page.getByLabel('Email or mobile number').fill(phone);
    await page.getByRole('button', { name: 'Find booking' }).click();
    await expect(page).toHaveURL(new RegExp(`/booking/${ref}`));

    await page.getByRole('button', { name: /request cancellation|cancel booking/i }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('textbox').first().fill('E2E: plans changed');
    await dialog.getByRole('button', { name: 'Send request' }).click();
    await expect(page.getByText(/cancellation (request|requested)|request received|being reviewed|cancelled/i).first()).toBeVisible();
  });

  test('rejects a lookup with the wrong contact details', async ({ page, request }) => {
    const { ref } = await bookViaApi(request, 122);
    await page.goto('/find-booking');
    await page.getByLabel('Booking reference').fill(ref);
    await page.getByLabel('Email or mobile number').fill('+91 9000000000');
    await page.getByRole('button', { name: 'Find booking' }).click();
    await expect(page).toHaveURL(/\/find-booking/);
    await expect(page.getByText(/couldn.t find|could not find|no booking|not found/i).first()).toBeVisible();
  });

  test('sends an enquiry and feedback', async ({ page }) => {
    await page.goto('/contact');
    await page.getByLabel('Name').fill('E2E Enquirer');
    await page.getByLabel('Email').fill('enquiry@example.com');
    await page.getByLabel('Subject').fill('Group booking');
    await page.getByLabel('Message').fill('Do you have rooms for twelve people on the second weekend of March?');
    await page.getByRole('button', { name: 'Send message' }).click();
    await expect(page.getByText(/thank|received|we.ll be in touch|sent/i).first()).toBeVisible();

    await page.goto('/feedback');
    await page.getByRole('radio', { name: '5 stars' }).check({ force: true });
    await page.getByLabel('Name').fill('E2E Reviewer');
    await page.getByLabel('Your feedback').fill('Lovely stay, the valley view room was spotless and the staff were warm.');
    await page.getByRole('button', { name: 'Send feedback' }).click();
    await expect(page.getByText(/thank/i).first()).toBeVisible();
  });

  test('content pages show the hotel’s published content', async ({ page }) => {
    await page.goto('/blog');
    await page.getByRole('link', { name: /slow weekend/i }).first().click();
    await expect(page.getByRole('heading', { name: 'Day one' })).toBeVisible();
    await expect(page.getByRole('img', { name: /morning mist rolling over the valley/i })).toBeVisible();
    await expect(page.getByText('Mist over the valley')).toBeVisible();
    await page.goto('/faq');
    await page.getByText('What are the check-in and check-out times?').click(); // native <details> disclosure
    await expect(page.getByText(/check-in is from 1:00 pm/i)).toBeVisible();
    await page.goto('/offers');
    await expect(page.getByRole('heading', { name: /book direct/i }).first()).toBeVisible();
  });
});
