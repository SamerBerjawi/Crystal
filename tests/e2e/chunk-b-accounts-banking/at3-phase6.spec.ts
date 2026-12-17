/**
 * Accounts & Transactions 3.0 Phase 6 on a real backend, synthetic data only.
 * - D-AT-09 / A91: an older property's tax and rent become ordinary recurring items once; a newer property's details
 *   reach the forecast only when you add them from its page.
 * - AT-605 / A92: recording a sale books nothing unless you pick an account, leaves the mortgage open, shows the result,
 *   and Reopen brings back the value from before the sale.
 */
import { test, expect, goTo, serverData, waitForSave } from '../fixtures/test';
import type { Page } from '@playwright/test';

type User = Parameters<typeof serverData>[0];

const ACCOUNTS = [
  { id: 'qa-flat', name: 'QA Old Flat', type: 'Property', balance: 250000, currency: 'EUR', purchasePrice: 200000, propertyTaxAmount: 900, propertyTaxDate: '2027-04-01', isRental: true, rentalIncomeAmount: 1100, rentalIncomeFrequency: 'monthly', linkedAccountId: 'acc-checking' },
  { id: 'qa-house', name: 'QA New House', type: 'Property', balance: 400000, currency: 'EUR', purchasePrice: 380000, isRental: true, rentalIncomeAmount: 1600, rentalIncomeFrequency: 'monthly', linkedAccountId: 'acc-checking', propertySeriesConvertedOn: '2026-12-01' },
  { id: 'qa-mtg6', name: 'QA House Mortgage', type: 'Loan', balance: -150000, currency: 'EUR', linkedAssetId: 'qa-house' },
];

async function seed(user: User) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const data = await serverData(user);
    const res = await user.api.post('/api/data', { data: { partial: true, data: { accounts: [...data.accounts, ...ACCOUNTS] }, previousUpdatedAt: data.lastUpdatedAt } });
    if (res.status() === 200) return;
    expect(res.status(), await res.text()).toBe(409);
  }
  throw new Error('could not seed');
}

async function accountAction(page: Page, name: RegExp) {
  await page.getByRole('button', { name: /more actions/i }).or(page.getByRole('button', { name }).first()).first().waitFor();
  const direct = page.getByRole('button', { name }).first();
  if (await direct.isVisible()) return direct.click();
  await page.getByRole('button', { name: /more actions/i }).first().click();
  return page.getByRole('menuitem', { name }).click();
}

test('D-AT-09 an older property\'s details become recurring items once; a newer one\'s only when you add them', async ({ authedPage: page, user }) => {
  await seed(user);
  await goTo(page, '/accounts/qa-house');
  // The older property was converted on load and saved.
  await expect.poll(async () => {
    const data = await serverData(user);
    const flat = data.accounts.find((a: { id: string }) => a.id === 'qa-flat');
    const ids = (data.recurringTransactions ?? []).filter((r: { id: string; isSynthetic?: boolean }) => r.id.endsWith('-qa-flat') && !r.isSynthetic).map((r: { id: string }) => r.id).sort();
    return [!!flat?.propertySeriesConvertedOn, ids];
  }).toEqual([true, ['prop-rent-qa-flat', 'prop-tax-qa-flat']]);
  // The newer property's rent is offered, not planned.
  const houseIncome = async () => (await serverData(user)).recurringTransactions.filter((r: { description: string }) => r.description === 'Rental Income: QA New House').length;
  expect(await houseIncome()).toBe(0);
  await page.getByText('Not in your forecast').scrollIntoViewIfNeeded();
  await page.getByRole('button', { name: 'Add to forecast' }).click();
  const saved = waitForSave(page);
  await page.getByRole('dialog').last().getByRole('button', { name: /^save|^add/i }).last().click();
  expect((await saved).status()).toBe(200);
  await expect.poll(houseIncome).toBe(1);
  await expect(page.getByRole('button', { name: 'Add to forecast' })).toHaveCount(0);
});

test('AT-605 a sale books nothing by itself, leaves the mortgage open, and Reopen restores the value before it', async ({ authedPage: page, user }) => {
  await seed(user);
  const before = (await serverData(user)).transactions.length;
  await goTo(page, '/accounts/qa-house');
  await accountAction(page, /^record sale$/i);
  const dialog = page.getByRole('dialog').last();
  await expect(dialog.getByText(/QA House Mortgage stays open/)).toBeVisible();
  await dialog.getByLabel('Sold for').fill('420000');
  await dialog.getByLabel('Selling costs').fill('12000');
  let saved = waitForSave(page);
  await dialog.getByRole('button', { name: 'Close asset' }).click();
  expect((await saved).status()).toBe(200);
  await expect.poll(async () => {
    const data = await serverData(user);
    const house = data.accounts.find((a: { id: string }) => a.id === 'qa-house');
    const mortgage = data.accounts.find((a: { id: string }) => a.id === 'qa-mtg6');
    return [house?.status, house?.closureDetails?.valueBefore, house?.closureDetails?.fees, !!house?.closedOn, mortgage?.status ?? 'open', data.transactions.length];
  }).toEqual(['closed', 400000, 12000, true, 'open', before]);

  await goTo(page, '/accounts/qa-house');
  await expect(page.getByText(/Result/).first()).toContainText('28,000.00');
  saved = waitForSave(page);
  await accountAction(page, /^reopen$/i);
  expect((await saved).status()).toBe(200);
  await expect.poll(async () => {
    const house = (await serverData(user)).accounts.find((a: { id: string }) => a.id === 'qa-house');
    return [house?.status, house?.balance, house?.closedOn ?? null];
  }).toEqual(['open', 400000, null]);
});

test('AT-6xx Phase 6 screenshots', async ({ authedPage: page, user }) => {
  const dir = process.env.AT3_SHOTS;
  test.skip(!dir || (page.viewportSize()?.width ?? 0) < 1024, 'set AT3_SHOTS to a folder to capture screenshots');
  test.setTimeout(Number(process.env.AT3_SHOTS_TIMEOUT ?? 600_000));
  await seed(user);
  const settle = () => page.waitForTimeout(700);
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const width of [375, 768, 1440]) {
      await page.setViewportSize({ width, height: width < 768 ? 812 : 900 });
      const shot = (name: string) => page.screenshot({ path: `${dir}/${name}-${width}-${scheme}.png` });
      await goTo(page, '/accounts/qa-house'); await page.getByText('Not in your forecast').evaluate(el => el.scrollIntoView({ block: 'center' })); await settle(); await shot('property-not-in-forecast');
      await accountAction(page, /^record sale$/i); await page.getByRole('dialog').last().getByLabel('Selling costs').fill('12000'); await settle(); await shot('property-record-sale');
      await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await settle();
    }
  }
});
