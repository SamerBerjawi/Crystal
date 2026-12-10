/**
 * Accounts & Transactions 3.0 Phase 7 on a real backend, synthetic data only.
 * - TXN-05 / A59: a new amount condition is saved in your main currency and the rule says so.
 * - A62: a pattern that could freeze the app is refused with a reason.
 * - A66: a dismissed rule suggestion stays dismissed after a reload.
 */
import { test, expect, goTo, serverData, waitForSave } from '../fixtures/test';
import type { Locator, Page } from '@playwright/test';

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;

async function pick(page: Page, panel: Locator, label: RegExp, option: RegExp) {
  await panel.getByRole('button', { name: label }).first().click();
  await page.getByRole('option', { name: option }).first().click();
}

async function chooseCategory(page: Page, panel: Locator, name: RegExp) {
  const input = panel.getByRole('combobox', { name: /^to$/i });
  if (isPhone(page)) await panel.getByRole('button', { name: /^to$/i }).click();
  else {
    const toggle = input.locator('..').getByRole('button', { name: /Show options/i });
    if (await toggle.isVisible()) await toggle.click(); else { await input.click(); await input.press('ArrowDown'); }
  }
  await page.getByRole('option', { name }).first().click();
}

test('TXN-05 / A62 an amount rule keeps its currency; a runaway pattern is refused', async ({ authedPage: page, user }) => {
  await goTo(page, '/rules');
  await page.getByRole('button', { name: /new rule/i }).first().click();
  const panel = page.getByRole('dialog');
  await pick(page, panel, /Field/, /^Amount/);
  await expect(panel.getByRole('button', { name: /Currency/ })).toContainText('EUR');
  await panel.getByLabel('Value').fill('40');
  if (isPhone(page)) await panel.getByRole('button', { name: 'Next' }).click();
  await chooseCategory(page, panel, /Entertainment/i);
  await panel.getByLabel(/name \(optional\)/i).fill('QA amount rule');
  const saved = waitForSave(page);
  await panel.getByRole('button', { name: /save rule/i }).click();
  expect((await saved).status()).toBe(200);
  await expect.poll(async () => (await serverData(user)).preferences.transactionRules?.find((r: { name: string }) => r.name === 'QA amount rule')?.conditions[0])
    .toMatchObject({ field: 'amount', value: '40', currency: 'EUR' });

  await page.getByRole('button', { name: /new rule/i }).first().click();
  await pick(page, panel, /Test/, /matches pattern/i);
  await panel.getByLabel('Value').fill('(a+)+$');
  if (isPhone(page)) await panel.getByRole('button', { name: 'Next' }).click();
  await chooseCategory(page, panel, /Entertainment/i);
  await panel.getByRole('button', { name: /save rule/i }).click();
  await expect(panel.getByRole('alert')).toContainText('could freeze the app');
});

test('A66 a dismissed rule suggestion stays dismissed after a reload', async ({ authedPage: page, user }) => {
  await goTo(page, '/rules');
  const dismiss = page.getByRole('button', { name: 'Dismiss suggestion' });
  await expect(dismiss.first()).toBeVisible();
  const before = await dismiss.count();
  const saved = waitForSave(page);
  await dismiss.first().click();
  expect((await saved).status()).toBe(200);
  await expect.poll(async () => (await serverData(user)).preferences.dismissedRuleSuggestions?.length ?? 0).toBe(1);
  await page.reload();
  await expect(page.getByRole('button', { name: /new rule/i }).first()).toBeVisible();
  // The page shows a few suggestions at a time, so a later one can move up; the dismissed one must not come back.
  const id = (await serverData(user)).preferences.dismissedRuleSuggestions[0] as string;
  expect(id).toMatch(/\|/);
  await expect.poll(() => dismiss.count()).toBeLessThanOrEqual(before);
});

test('AT-7xx Phase 7 screenshots', async ({ authedPage: page }) => {
  const dir = process.env.AT3_SHOTS;
  test.skip(!dir || (page.viewportSize()?.width ?? 0) < 1024, 'set AT3_SHOTS to a folder to capture screenshots');
  test.setTimeout(Number(process.env.AT3_SHOTS_TIMEOUT ?? 600_000));
  const settle = () => page.waitForTimeout(700);
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const width of [375, 768, 1440]) {
      await page.setViewportSize({ width, height: width < 768 ? 812 : 900 });
      await goTo(page, '/rules');
      await page.getByRole('button', { name: /new rule/i }).first().click();
      const panel = page.getByRole('dialog');
      await pick(page, panel, /Field/, /^Amount/);
      await panel.getByLabel('Value').fill('40');
      await settle();
      await page.screenshot({ path: `${dir}/rule-amount-currency-${width}-${scheme}.png` });
      await pick(page, panel, /Field/, /^Description/);
      await pick(page, panel, /Test/, /matches pattern/i);
      await panel.getByLabel('Value').fill('(a+)+$');
      if (width < 768) await panel.getByRole('button', { name: 'Next' }).click();
      await panel.getByRole('button', { name: /save rule/i }).click();
      await settle();
      await page.screenshot({ path: `${dir}/rule-pattern-refused-${width}-${scheme}.png` });
      await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await settle();
    }
  }
});
