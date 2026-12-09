/**
 * Planning 3.0 Phase 1 — forecast-only occurrence overrides on a real backend (A17, A19, A20, A25, A27, A83).
 * A derived mortgage installment is adjusted, left out, restored from the archive and reset; every step is
 * checked in the saved server document and after a full reload. The Ledger and the loan schedule never change.
 */
import { test, expect, goTo, serverData, waitForSave, watch } from '../fixtures/test';
import type { Page } from '@playwright/test';

type Override = { recurringTransactionId: string; originalDate: string; amount?: number; suppressed?: boolean; revision?: number; source?: { amount: number } };
const loanOverrides = async (user: Parameters<typeof serverData>[0]) =>
  ((await serverData(user)).recurringTransactionOverrides ?? []).filter((o: Override) => o.recurringTransactionId.startsWith('loan-pmt-')) as Override[];

async function openUpcoming(page: Page) {
  await goTo(page, '/schedule');
  await page.getByText('Upcoming', { exact: true }).first().click();
}

/** The first loan installment row in Upcoming, and its action menu. */
const loanRow = (page: Page) => page.locator('section[aria-label="Upcoming"] li').filter({ hasText: 'Loan' }).first();
async function adjustLoan(page: Page) {
  await loanRow(page).getByRole('button', { name: /^Actions for / }).click();
  await page.getByRole('menuitem', { name: /Adjust in forecast/ }).click();
  // On phones the action menu is itself a sheet; the editor is the dialog with the source values.
  return page.getByRole('dialog').filter({ hasText: 'From the source' });
}

/** Gives the seeded mortgage a synthetic contract so the schedule engine derives monthly installments. */
async function withMortgageSchedule(user: Parameters<typeof serverData>[0]) {
  const data = await serverData(user);
  const accounts = data.accounts.map((a: { id: string }) => a.id === 'acc-mortgage'
    ? { ...a, principalAmount: 200000, interestRate: 3.2, duration: 300, loanStartDate: '2021-09-01', monthlyPayment: 970, paymentDayOfMonth: 1, linkedAccountId: 'acc-checking' }
    : a);
  const res = await user.api.post('/api/data', { data: { partial: true, data: { accounts }, previousUpdatedAt: data.lastUpdatedAt } });
  expect(res.status(), await res.text()).toBe(200);
}

test('phase1 derived mortgage installment: adjust, leave out, restore, reset — persisted, ledger untouched', async ({ authedPage: page, user }) => {
  await withMortgageSchedule(user);
  const before = await serverData(user);
  await openUpcoming(page);
  // Watch only after the reload: the tab opened before the setup write holds a stale copy (an expected 409).
  const errors = watch(page);
  await expect(loanRow(page)).toBeVisible();

  // A25/A83: decimal entry, keystroke by keystroke, then save.
  let dialog = await adjustLoan(page);
  await expect(dialog.getByLabel('Source values')).toContainText('From the source');
  const amount = dialog.getByRole('textbox', { name: /Expected amount/ });
  await amount.fill('');
  const seen: string[] = [];
  for (const ch of '123.45') { await amount.pressSequentially(ch); seen.push(await amount.inputValue()); }
  expect(seen).toEqual(['1', '12', '123', '123.', '123.4', '123.45']);
  let saved = waitForSave(page);
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  expect((await saved).status()).toBe(200);
  let stored = await loanOverrides(user);
  expect(stored).toHaveLength(1);
  expect(stored[0]).toMatchObject({ amount: 123.45, revision: 1 });
  expect(stored[0].source!.amount).toBeGreaterThan(0);

  // A17: survives a full reload.
  await openUpcoming(page);
  await expect(loanRow(page)).toContainText('Changed');
  await expect(loanRow(page)).toContainText('123.45');

  // A19: leave it out of the forecast.
  dialog = await adjustLoan(page);
  saved = waitForSave(page);
  await dialog.getByRole('button', { name: 'Leave out of forecast' }).click();
  expect((await saved).status()).toBe(200);
  stored = await loanOverrides(user);
  expect(stored[0]).toMatchObject({ suppressed: true, amount: 123.45, revision: 2 });

  // Archive lists it after a reload; Restore brings it back (A20).
  await goTo(page, '/schedule');
  await page.getByText('Archive', { exact: true }).first().click();
  const changes = page.getByRole('region', { name: 'Changed in the forecast' });
  await expect(changes).toContainText('Left out');
  saved = waitForSave(page);
  await changes.getByRole('button', { name: 'Restore' }).first().click();
  expect((await saved).status()).toBe(200);
  stored = await loanOverrides(user);
  expect(stored[0].suppressed).toBeFalsy();
  expect(stored[0].amount).toBe(123.45);

  // Reset to source removes the override entirely.
  await openUpcoming(page);
  dialog = await adjustLoan(page);
  saved = waitForSave(page);
  await dialog.getByRole('button', { name: 'Reset to source' }).click();
  expect((await saved).status()).toBe(200);
  expect(await loanOverrides(user)).toHaveLength(0);

  // D-03/D-05: forecast-only — no ledger row, no contractual schedule change.
  const after = await serverData(user);
  expect(after.transactions.length).toBe(before.transactions.length);
  expect(after.loanPaymentOverrides ?? {}).toEqual(before.loanPaymentOverrides ?? {});
  expect(errors.consoleErrors).toEqual([]);
  expect(errors.apiFailures).toEqual([]);
});

/** Desktop has a Chart/List switch; the phone layout lists the rows under the chart. */
async function openForecastRows(page: Page) {
  const list = page.getByRole('button', { name: 'List', exact: true });
  if (await list.count()) await list.first().click();
}

test('phase1 forecast page: a derived mortgage installment can be left out from the day panel', async ({ authedPage: page, user }) => {
  await withMortgageSchedule(user);
  const before = await serverData(user);
  await goTo(page, '/forecasting');
  const errors = watch(page);
  await openForecastRows(page);
  const loanRows = page.locator('main').getByRole('button', { name: /Canal View/ });
  await expect(loanRows.first()).toBeVisible();
  const countBefore = await loanRows.count();
  await loanRows.first().click();
  await page.getByRole('button', { name: 'Adjust in forecast' }).click();
  const dialog = page.getByRole('dialog').filter({ hasText: 'From the source' });
  await expect(dialog).toBeVisible();
  const saved = waitForSave(page);
  await dialog.getByRole('button', { name: 'Leave out of forecast' }).click();
  expect((await saved).status()).toBe(200);
  expect((await loanOverrides(user))[0]).toMatchObject({ suppressed: true, revision: 1 });
  await goTo(page, '/forecasting');
  await openForecastRows(page);
  await expect(loanRows.first()).toBeVisible();
  expect(await loanRows.count()).toBe(countBefore - 1);
  const after = await serverData(user);
  expect(after.transactions.length).toBe(before.transactions.length);
  expect(errors.apiFailures).toEqual([]);
});

/** Opt-in: PLANNING3_SHOTS=<dir> captures the Phase 1 screens in both themes at 375/768/1440 (synthetic data). */
test('phase1 screenshots', async ({ browser, user }) => {
  const dir = process.env.PLANNING3_SHOTS;
  test.skip(!dir, 'set PLANNING3_SHOTS to capture');
  test.setTimeout(240_000);
  await withMortgageSchedule(user);
  const state = await user.api.storageState();
  for (const scheme of ['light', 'dark'] as const) {
    for (const width of [375, 768, 1440]) {
      const ctx = await browser.newContext({ storageState: state, colorScheme: scheme, viewport: { width, height: width < 768 ? 812 : 900 }, hasTouch: width < 768, isMobile: width < 768 });
      const page = await ctx.newPage();
      await openUpcoming(page);
      const dialog = await adjustLoan(page);
      await expect(dialog).toContainText('From the source');
      await page.waitForTimeout(700); // let the menu sheet and tab indicator finish animating
      await page.screenshot({ path: `${dir}/p1-editor-${width}-${scheme}.png` });
      const saved = waitForSave(page);
      await dialog.getByRole('button', { name: 'Leave out of forecast' }).click();
      await saved;
      await page.getByText('Archive', { exact: true }).first().click();
      await expect(page.getByRole('region', { name: 'Changed in the forecast' })).toBeVisible();
      await page.waitForTimeout(700);
      await page.screenshot({ path: `${dir}/p1-archive-${width}-${scheme}.png` });
      const restored = waitForSave(page);
      await page.getByRole('region', { name: 'Changed in the forecast' }).getByRole('button', { name: 'Restore' }).first().click();
      await restored;
      await goTo(page, '/forecasting');
      await openForecastRows(page);
      await page.locator('main').getByRole('button', { name: /Canal View/ }).first().click();
      await expect(page.getByRole('button', { name: 'Adjust in forecast' })).toBeVisible();
      await page.waitForTimeout(700);
      await page.screenshot({ path: `${dir}/p1-forecast-panel-${width}-${scheme}.png` });
      await ctx.close();
    }
  }
});
