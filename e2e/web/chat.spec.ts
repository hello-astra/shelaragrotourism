import { expect, test, type Locator, type Page } from '@playwright/test';

/** Opens the chat and returns its conversation, a way to ask, and the parts of the last exchange. */
async function openChat(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: /chat with us/i }).click();
  const chat = page.getByRole('dialog', { name: 'Shelar’s' });
  const log = chat.getByRole('log');
  await expect(log.getByRole('list', { name: 'Suggested questions' })).toBeVisible();
  return { chat, log };
}

/** The question and the first line of its answer are both on screen, the question near the top or everything after it visible. */
async function expectReadFromStart(log: Locator, question: string) {
  await expect
    .poll(async () =>
      log.evaluate((el, text) => {
        const box = el.getBoundingClientRect();
        const bubbles = Array.from(el.querySelectorAll<HTMLElement>('div.whitespace-pre-line'));
        const i = bubbles.findLastIndex((b) => b.textContent === text);
        const answer = bubbles[i + 1];
        if (i < 0 || !answer) return 'no answer yet';
        const top = bubbles[i].getBoundingClientRect().top - box.top;
        if (top < 0) return `question cut off by ${Math.round(-top)}px`;
        if (answer.getBoundingClientRect().top + 40 > box.bottom) return 'answer starts below the fold';
        const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 2;
        return top < 40 || atEnd ? 'ok' : `question ${Math.round(top)}px down`;
      }, question),
    )
    .toBe('ok');
}

test.describe('website: FAQ assistant', () => {
  test('answers from the FAQs: quick replies, rephrased questions, typos and a logged fallback', async ({ page }) => {
    await page.goto('/');
    const launcher = page.getByRole('button', { name: /chat with us/i });
    await launcher.click();
    const chat = page.getByRole('dialog', { name: 'Shelar’s' });
    const log = chat.getByRole('log');

    // Greeting with the quick replies; tapping one asks it.
    await expect(log.getByText(/common questions about staying at shelar’s/i)).toBeVisible();
    await log.getByRole('button', { name: 'What is your cancellation policy?' }).click();
    await expect(log.getByText(/free cancellation up to 7 days before arrival/i)).toBeVisible();
    await expect(log.getByRole('list', { name: 'Suggested questions' }).getByRole('button')).toHaveCount(2);

    // A rephrased question (NLP) and a misspelt one (fuzzy).
    const input = chat.getByLabel('Your question');
    await input.fill('can I bring my dog along?');
    await input.press('Enter');
    await expect(log.getByText(/well-behaved pets are welcome/i)).toBeVisible();
    await input.fill('parkng');
    await chat.getByRole('button', { name: 'Send' }).click();
    await expect(log.getByText(/free parking on the property/i)).toBeVisible();

    // Nothing in the FAQs, but on the website: the answer comes with a link to the page.
    await input.fill('what types of rooms do you have');
    await input.press('Enter');
    await expect(log.getByText(/we have \d types? of room/i)).toBeVisible();
    await expect(log.getByRole('link', { name: 'See rooms and prices' })).toHaveAttribute('href', '/rooms');

    // Something neither covers: an apology with the phone number, quick replies and a way to reach the hotel.
    await input.fill('Do you have a helicopter pad?');
    await input.press('Enter');
    await expect(log.getByText(/don't have an answer to that yet.*call or whatsapp \+91/i)).toBeVisible();
    await expect(log.getByRole('list', { name: 'Suggested questions' }).getByRole('button')).toHaveCount(4);
    await expect(log.getByRole('link', { name: 'Contact the hotel' })).toBeVisible();

    // The conversation survives navigation; Escape closes the panel and returns focus to the launcher.
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link').first().click();
    await expect(log.getByText(/free parking on the property/i)).toBeVisible();
    await input.focus();
    await page.keyboard.press('Escape');
    await expect(chat).toBeHidden();
    await expect(launcher).toBeFocused();
  });

  for (const [device, viewport] of [
    ['desktop', { width: 1440, height: 900 }],
    ['phone', { width: 390, height: 700 }],
  ] as const) {
    test(`shows every answer from its beginning, typed or tapped (${device})`, async ({ page }) => {
      await page.setViewportSize(viewport);
      const { chat, log } = await openChat(page);
      // The greeting is read from the top too.
      expect(await log.evaluate((el) => el.scrollTop)).toBe(0);

      const input = chat.getByLabel('Your question');
      for (const question of ['what is the location', 'what rooms do you have and what facilities do you have', 'phone number']) {
        await input.fill(question);
        await input.press('Enter');
        await expectReadFromStart(log, question);
      }
      for (let i = 0; i < 2; i++) {
        const suggestion = log.getByRole('list', { name: 'Suggested questions' }).getByRole('button').first();
        const question = (await suggestion.textContent())!;
        await suggestion.click();
        await expectReadFromStart(log, question);
      }

      // An answer longer than the panel says there is more, and the hint goes once it has been read.
      const long = 'what rooms do you have, what facilities do you have, and what can we do there';
      await input.fill(long);
      await input.press('Enter');
      await expectReadFromStart(log, long);
      const more = chat.getByRole('button', { name: 'More below' });
      await expect(more).toBeVisible();
      await expect(async () => {
        if (await more.isVisible()) await more.click();
        await expect(more).toBeHidden({ timeout: 1000 });
      }).toPass();
    });
  }
});
