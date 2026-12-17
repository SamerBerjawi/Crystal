/**
 * Accounts & Transactions 3.0 Phase 1 on a real backend.
 * - AT-101 (A23, A38, A09): the Ledger summary counts a split purchase once and lists pending and correction amounts apart.
 * - AT-103 (A01, A02, A07, D-AT-10): "Keep my balance" persists, the bank's report is neutral information, and handing
 *   the balance back to the bank asks first. No transaction is created and no difference is shown.
 */
import { test, expect, goTo, serverData, waitForSave, watch } from '../fixtures/test';

type User = Parameters<typeof serverData>[0];
const isDesktop = (page: { viewportSize(): { width: number } | null }) => (page.viewportSize()?.width ?? 0) >= 1024;

async function patch(user: User, build: (data: Record<string, any>) => Record<string, unknown>) {
  const data = await serverData(user);
  const res = await user.api.post('/api/data', { data: { partial: true, data: build(data), previousUpdatedAt: data.lastUpdatedAt } });
  expect(res.status(), await res.text()).toBe(200);
}

/** Desktop shows Edit in the header; phones keep it under More actions. */
async function openEdit(page: import('@playwright/test').Page) {
  if (isDesktop(page)) return page.getByRole('button', { name: 'Edit', exact: true }).first().click();
  await page.getByRole('button', { name: 'More actions' }).first().click();
  await page.getByRole('menuitem', { name: 'Edit' }).click();
}

const row = (over: Record<string, unknown>) => ({ accountId: 'acc-checking', date: '2026-12-01', currency: 'EUR', type: 'expense', category: 'Groceries', ...over });

test('AT-101 Ledger summary: split counted once, pending and corrections apart', async ({ authedPage: page, user }) => {
  test.skip(!isDesktop(page), 'the summary panel is part of the desktop layout; phones show the same totals in the header');
  await patch(user, data => ({ transactions: [...data.transactions,
    row({ id: 'qa-split', description: 'QA Split Shop', merchant: 'QA Split Shop', amount: -100, isSplitParent: true }),
    row({ id: 'qa-split-1', description: 'QA Split Shop', merchant: 'QA Split Shop', amount: -80, parentTransactionId: 'qa-split' }),
    row({ id: 'qa-split-2', description: 'QA Split Shop', merchant: 'QA Split Shop', amount: -20, parentTransactionId: 'qa-split', category: 'Household' }),
    row({ id: 'qa-pending', description: 'QA Pending', merchant: 'QA Pending', amount: -30, isPending: true }),
    row({ id: 'qa-fix', description: 'Cash Reconciliation', merchant: 'Manual count adjustment', amount: -7, isBalanceAdjustment: true }),
  ] }));
  const errors = watch(page);
  await goTo(page, '/transactions');
  await page.getByRole('searchbox').or(page.getByPlaceholder('Search')).first().fill('QA ');
  await expect(page.getByText('Pending, not booked yet')).toBeVisible();
  const summary = page.locator('dl').filter({ hasText: 'Pending, not booked yet' });
  await expect(summary).toContainText('100.00');
  await expect(summary).toContainText('30.00');
  await expect(summary).not.toContainText('200.00');
  expect(errors.consoleErrors).toEqual([]);
});

test('AT-103 Keep my balance: persists, bank report neutral, switching back asks first', async ({ authedPage: page, user }) => {
  await patch(user, data => ({ accounts: data.accounts.map((a: { id: string }) => a.id === 'acc-checking'
    ? { ...a, balanceSource: 'enable_banking', bankObservation: { amount: 3440.75, currency: 'EUR', type: 'CLBD', observedAt: '2026-12-08T09:00:00' } }
    : a) }));
  const before = await serverData(user);
  const errors = watch(page);
  await goTo(page, '/accounts/acc-checking');
  await page.getByRole('tab', { name: 'Details' }).click();
  await expect(page.getByText('Bank reported')).toBeVisible();
  await expect(page.getByText('Bank sync', { exact: true })).toBeVisible();
  await expect(page.getByText(/differ|discrepan|mismatch|reconcil/i)).toHaveCount(0);

  await openEdit(page);
  await page.locator('label').filter({ hasText: 'Keep my balance when the bank syncs' }).click();
  let saved = waitForSave(page);
  await page.getByRole('button', { name: 'Save changes' }).click();
  expect((await saved).status()).toBe(200);
  const kept = (await serverData(user)).accounts.find((a: { id: string }) => a.id === 'acc-checking');
  expect(kept.balancePolicy).toBe('manual');
  expect(kept.balance).toBe(before.accounts.find((a: { id: string }) => a.id === 'acc-checking').balance);

  await goTo(page, '/accounts/acc-checking');
  await page.getByRole('tab', { name: 'Details' }).click();
  await expect(page.getByText('You', { exact: true })).toBeVisible();

  await openEdit(page);
  await page.locator('label').filter({ hasText: 'Keep my balance when the bank syncs' }).click();
  await page.getByRole('button', { name: 'Save changes' }).click();
  const confirm = page.getByRole('dialog').filter({ hasText: 'Let the bank set this balance?' });
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText('3,440.75');
  saved = waitForSave(page);
  await confirm.getByRole('button', { name: 'Let the bank set it' }).click();
  expect((await saved).status()).toBe(200);
  const after = await serverData(user);
  expect(after.accounts.find((a: { id: string }) => a.id === 'acc-checking').balancePolicy).toBe('bank');
  expect(after.transactions.length).toBe(before.transactions.length);
  expect(errors.apiFailures).toEqual([]);
  expect(errors.consoleErrors).toEqual([]);
});

test('AT-105 a locked synced amount shows the bank value and resets on request', async ({ authedPage: page, user }) => {
  await patch(user, data => ({ transactions: [...data.transactions,
    row({ id: 'qa-synced', description: 'QA Synced Shop', merchant: 'QA Synced Shop', amount: -80.1, importId: 'enable-banking-qa-1', sureId: 'qa-bank-1',
      lockedFields: ['amount'], bankSource: { merchant: 'QA Synced Shop', description: 'QA Synced Shop', amount: -85.45, date: '2026-12-01' } }),
  ] }));
  const before = await serverData(user);
  const errors = watch(page);
  await goTo(page, '/transactions');
  await page.getByRole('searchbox').or(page.getByPlaceholder('Search')).first().fill('QA Synced');
  await page.getByText('QA Synced Shop').first().click();
  const changes = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Your changes' }) }).last();
  await expect(changes).toContainText('Bank sync and rules leave these alone.');
  await expect(changes).toContainText('85.45');
  const saved = waitForSave(page);
  await changes.getByRole('button', { name: 'Use bank value' }).click();
  expect((await saved).status()).toBe(200);
  const after = await serverData(user);
  const tx = after.transactions.find((t: { id: string }) => t.id === 'qa-synced');
  expect(tx.amount).toBe(-85.45);
  expect(tx.lockedFields ?? []).toEqual([]);
  const balanceOf = (d: typeof after) => d.accounts.find((a: { id: string }) => a.id === 'acc-checking').balance;
  expect(Math.round((balanceOf(after) - balanceOf(before)) * 100) / 100).toBe(-5.35);
  expect(errors.apiFailures).toEqual([]);
  expect(errors.consoleErrors).toEqual([]);
});

// Opt-in visual evidence: AT3_SHOTS=<dir> on desktop-1440. Synthetic seed data only.
test('AT-1xx Phase 1 screenshots', async ({ authedPage: page, user }) => {
  const dir = process.env.AT3_SHOTS;
  test.skip(!dir || !isDesktop(page), 'set AT3_SHOTS to a folder to capture screenshots');
  test.setTimeout(300_000);
  await patch(user, data => ({
    accounts: data.accounts.map((a: { id: string }) => a.id === 'acc-checking'
      ? { ...a, balanceSource: 'enable_banking', bankObservation: { amount: 3440.75, currency: 'EUR', type: 'CLBD', observedAt: '2026-12-08T09:00:00' } } : a),
    transactions: [...data.transactions,
      row({ id: 'qa-pending', description: 'QA Pending', merchant: 'QA Pending', amount: -30, isPending: true }),
      row({ id: 'qa-fix', description: 'Cash Reconciliation', merchant: 'Manual count adjustment', amount: -7, isBalanceAdjustment: true }),
      row({ id: 'qa-usd', description: 'QA US store', merchant: 'QA US store', amount: -20, currency: 'USD' }),
      row({ id: 'qa-synced', description: 'QA Synced Shop', merchant: 'QA Synced Shop', amount: -80.1, importId: 'enable-banking-qa-1', sureId: 'qa-bank-1',
        lockedFields: ['amount'], bankSource: { merchant: 'QA Synced Shop', description: 'QA Synced Shop', amount: -85.45, date: '2026-12-01' } }),
    ],
  }));
  const settle = () => page.waitForTimeout(700);
  const center = (loc: import('@playwright/test').Locator) => loc.first().evaluate(el => el.scrollIntoView({ block: 'center' }));
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const width of [375, 768, 1440]) {
      await page.setViewportSize({ width, height: width < 768 ? 812 : 900 });
      const shot = (name: string) => page.screenshot({ path: `${dir}/${name}-${width}-${scheme}.png` });
      await goTo(page, '/transactions');
      await settle(); await shot('ledger-summary');
      await goTo(page, '/accounts/acc-checking');
      await page.getByRole('tab', { name: 'Details' }).click(); await center(page.getByText('Bank reported')); await settle(); await shot('details-bank-reported');
      await page.getByRole('tab', { name: 'Activity' }).click(); await center(page.getByText(/^Recorded from/)); await settle(); await shot('activity-coverage');
      if (width >= 1024) await page.getByRole('button', { name: 'Edit', exact: true }).first().click();
      else { await page.getByRole('button', { name: 'More actions' }).first().click(); await page.getByRole('menuitem', { name: 'Edit' }).click(); }
      const toggle = page.locator('label').filter({ hasText: 'Keep my balance when the bank syncs' });
      await center(toggle); await settle(); await shot('form-keep-my-balance');
      await page.keyboard.press('Escape'); await settle();
      await goTo(page, '/transactions');
      await page.getByRole('searchbox').or(page.getByPlaceholder('Search')).first().fill('QA Synced');
      await page.getByText('QA Synced Shop').first().click();
      const changes = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Your changes' }) }).last();
      await center(changes); await settle(); await shot('detail-your-changes');
      await page.keyboard.press('Escape'); await settle();
    }
  }
});
