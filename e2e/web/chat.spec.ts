import { expect, test } from '@playwright/test';

test.describe('website: FAQ assistant', () => {
  test('answers from the FAQs: quick replies, rephrased questions, typos and a logged fallback', async ({ page }) => {
    await page.goto('/');
    const launcher = page.getByRole('button', { name: /chat with us/i });
    await launcher.click();
    const chat = page.getByRole('dialog', { name: 'Shelar Agro Tourism' });
    const log = chat.getByRole('log');

    // Greeting with the quick replies; tapping one asks it.
    await expect(log.getByText(/common questions about staying at shelar agro tourism/i)).toBeVisible();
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

    // Something the FAQs don't cover: an apology, quick replies and a way to reach the hotel.
    await input.fill('Do you have a helicopter pad?');
    await input.press('Enter');
    await expect(log.getByText(/don't have an answer to that yet/i)).toBeVisible();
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
});
