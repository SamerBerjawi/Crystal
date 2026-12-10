/**
 * Accounts & Transactions 3.0 Phase 2 on a real backend with a stubbed bank provider (no live bank calls).
 * - AT-203 (A15): a booked row under a new bank id settles the pending row instead of adding a second one.
 * - AT-204 (A18): one account failing does not stop the other; the failed one keeps its cursor and offers Retry.
 * - AT-206/207 (A20): an MT940 statement imports through the wizard; reimporting it adds nothing.
 */
import { test, expect, goTo, serverData, waitForSave, watch } from '../fixtures/test';
import type { Page, Route } from '@playwright/test';

type User = Parameters<typeof serverData>[0];
const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const IMPORT = 'enable-banking-eb-qa-acc-checking';

async function seedConnection(user: User) {
  const data = await serverData(user);
  const connection = {
    id: 'eb-qa', applicationId: 'app_qa_test', countryCode: 'FI', status: 'ready', selectedBank: 'QA Test Bank', sessionId: 'sess-qa', sessionExpiresAt: '2027-06-01T00:00:00Z',
    accounts: [
      { id: 'qa-acc-1', name: 'QA Current', bankName: 'QA Test Bank', currency: 'EUR', balance: 0, linkedAccountId: 'acc-checking', accountNumber: 'QA00TEST0000000001' },
      { id: 'qa-acc-2', name: 'QA Savings', bankName: 'QA Test Bank', currency: 'EUR', balance: 0, linkedAccountId: 'acc-savings', accountNumber: 'QA00TEST0000000002' },
    ],
  };
  const pending = { id: 'eb-eb-qa-qa-acc-1-pend-1', sureId: 'pend-1', importId: IMPORT, accountId: 'acc-checking', date: '2026-12-01', description: 'QA CORNER SHOP', merchant: 'QA Corner Shop', amount: -42.5, category: 'Groceries', type: 'expense', currency: 'EUR', isPending: true };
  const res = await user.api.post('/api/data', { data: { partial: true, data: { enableBankingConnections: [connection], transactions: [...data.transactions, pending] }, previousUpdatedAt: data.lastUpdatedAt } });
  expect(res.status(), await res.text()).toBe(200);
}

async function stubProvider(page: Page, state: { savingsFails: boolean }) {
  await page.route('**/api/enable-banking/session/fetch', r => json(r, { accounts: [{ uid: 'qa-acc-1', currency: 'EUR', name: 'QA Current' }, { uid: 'qa-acc-2', currency: 'EUR', name: 'QA Savings' }] }));
  await page.route('**/api/enable-banking/accounts/*/details', r => json(r, { name: r.request().url().includes('qa-acc-2') ? 'QA Savings' : 'QA Current', currency: 'EUR' }));
  await page.route('**/api/enable-banking/accounts/*/balances', r => json(r, { balances: [{ balance_amount: { amount: '100.00', currency: 'EUR' }, balance_type: 'ITAV' }] }));
  await page.route('**/api/enable-banking/accounts/*/transactions', r => {
    if (r.request().url().includes('qa-acc-2')) {
      return state.savingsFails ? json(r, { message: 'Enable Banking request failed (502): upstream timeout' }, 502)
        : json(r, { transactions: [{ entry_reference: 'sav-1', booking_date: '2026-12-03', transaction_amount: { amount: '25.00', currency: 'EUR' }, credit_debit_indicator: 'CRDT', remittance_information: ['QA INTEREST'] }] });
    }
    return json(r, { transactions: [
      { entry_reference: 'book-1', booking_date: '2026-12-02', transaction_amount: { amount: '42.50', currency: 'EUR' }, credit_debit_indicator: 'DBIT', remittance_information: ['QA CORNER SHOP'], creditor: { name: 'QA Corner Shop' } },
      { entry_reference: 'coffee-1', booking_date: '2026-12-02', transaction_amount: { amount: '3.50', currency: 'EUR' }, credit_debit_indicator: 'DBIT', remittance_information: ['QA COFFEE'], creditor: { name: 'QA Coffee' } },
    ] });
  });
}

async function syncAll(page: Page) {
  await page.getByRole('button', { name: 'Sync all' }).first().click();
  await page.waitForTimeout(800);
  const confirm = page.getByRole('button', { name: /start sync|sync now|confirm|^sync$/i });
  if ((await confirm.count()) > 0) await confirm.last().click();
}

test('AT-203/204 pending settles under a new id; a failing account is isolated and retried', async ({ authedPage: page, user }) => {
  await seedConnection(user);
  const state = { savingsFails: true };
  await stubProvider(page, state);
  const errors = watch(page);
  await goTo(page, '/integrations');
  await syncAll(page);
  await expect.poll(async () => (await serverData(user)).transactions.find((t: { id: string }) => t.id === 'eb-eb-qa-qa-acc-1-pend-1')?.isPending, { timeout: 15_000 }).toBe(false);
  let data = await serverData(user);
  const settled = data.transactions.find((t: { id: string }) => t.id === 'eb-eb-qa-qa-acc-1-pend-1');
  expect(settled.sureId).toBe('book-1');
  expect(data.transactions.filter((t: { importId?: string; amount: number }) => t.importId === IMPORT && t.amount === -42.5).length).toBe(1);
  expect(data.transactions.some((t: { sureId?: string }) => t.sureId === 'coffee-1')).toBe(true);
  const savings = () => data.enableBankingConnections[0].accounts.find((a: { id: string }) => a.id === 'qa-acc-2');
  await expect.poll(async () => { data = await serverData(user); return savings().lastResult?.error ?? ''; }, { timeout: 10_000 }).toMatch(/502|timeout/i);
  expect(savings().lastSyncedAt).toBeUndefined();
  await expect(page.getByText(/Didn't sync/)).toBeVisible();

  state.savingsFails = false;
  await page.getByRole('button', { name: 'Retry' }).click();
  const confirm = page.getByRole('button', { name: /start sync|sync now|confirm|^sync$/i });
  await page.waitForTimeout(800);
  if ((await confirm.count()) > 0) await confirm.last().click();
  await expect.poll(async () => (await serverData(user)).transactions.some((t: { sureId?: string }) => t.sureId === 'sav-1'), { timeout: 15_000 }).toBe(true);
  await expect.poll(async () => { data = await serverData(user); return savings().lastResult?.error; }, { timeout: 10_000 }).toBeUndefined();
  expect(errors.apiFailures.filter((f: string) => !f.includes('enable-banking'))).toEqual([]);
});

async function runImport(page: Page, file: string) {
  await goTo(page, '/data-management');
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await page.getByRole('dialog', { name: /import from csv/i }).getByRole('button', { name: /transactions/i }).click();
  await page.locator('input[type=file]').first().setInputFiles(file);
  await page.waitForTimeout(1000);
  for (let i = 0; i < 6; i++) {
    const next = page.locator('.crystal-panel button:visible, [role="dialog"] button:visible').filter({ hasText: /^next$/i }).last();
    if (!(await next.count()) || !(await next.isEnabled())) break;
    await next.click();
    await page.waitForTimeout(700);
  }
}

test('AT-206/207 MT940 statement imports; the same file again adds nothing', async ({ authedPage: page, user }) => {
  const imported = async () => (await serverData(user)).transactions.filter((t: { importId?: string }) => String(t.importId || '').startsWith('imp-'));
  await runImport(page, 'fixtures/files/qa-statement.sta');
  await expect(page.getByText('Ready to import')).toBeVisible();
  await page.getByRole('button', { name: 'Import', exact: true }).last().click();
  await expect.poll(async () => (await imported()).length, { timeout: 12_000 }).toBe(2);
  const rows = await imported();
  expect(rows.map((t: { amount: number }) => t.amount).sort((a: number, b: number) => a - b)).toEqual([-42.5, 1500]);
  expect(rows.map((t: { date: string }) => t.date.slice(0, 10)).sort()).toEqual(['2026-12-01', '2026-12-02']);
  await page.waitForTimeout(2500);

  await runImport(page, 'fixtures/files/qa-statement.sta');
  await expect(page.getByText(/2 are already in Crystal/)).toBeVisible();
  await expect(page.getByText('Balance change')).toHaveCount(0);
  await page.getByRole('button', { name: 'Import', exact: true }).last().click();
  await page.waitForTimeout(3000);
  expect((await imported()).length).toBe(2);
});

test('AT-206/207 CSV column choices are remembered for the next file with the same columns', async ({ authedPage: page, user }) => {
  await runImport(page, 'fixtures/files/eu-transactions.csv');
  await expect(page.getByText('Ready to import')).toBeVisible();
  await page.getByRole('button', { name: 'Import', exact: true }).last().click();
  const key = 'transactions:account|amount|date|description';
  await expect.poll(async () => (await serverData(user)).preferences?.importMappings?.[key]?.columnMap?.name, { timeout: 12_000 }).toBe('Description');
  await page.waitForTimeout(2500);

  await goTo(page, '/data-management');
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await page.getByRole('dialog', { name: /import from csv/i }).getByRole('button', { name: /transactions/i }).click();
  await page.locator('input[type=file]').first().setInputFiles('fixtures/files/eu-transactions.csv');
  await page.waitForTimeout(1000);
  await page.locator('.crystal-panel button:visible, [role="dialog"] button:visible').filter({ hasText: /^next$/i }).last().click();
  await expect(page.getByText(/the last time you imported a file with these columns/)).toBeVisible();
});

// Opt-in visual evidence: AT3_SHOTS=<dir> on desktop-1440. Synthetic data and a stubbed provider only.
test('AT-2xx Phase 2 screenshots', async ({ authedPage: page, user }) => {
  const dir = process.env.AT3_SHOTS;
  test.skip(!dir || (page.viewportSize()?.width ?? 0) < 1024, 'set AT3_SHOTS to a folder to capture screenshots');
  test.setTimeout(900_000);
  await seedConnection(user);
  const data = await serverData(user);
  const bakery = { importId: IMPORT, accountId: 'acc-checking', description: 'QA BAKERY', merchant: 'QA Bakery', category: 'Groceries', type: 'expense', currency: 'EUR' };
  const pendingBakery = { ...bakery, id: 'qa-bakery-pending', sureId: 'pend-9', date: '2026-11-20', amount: -12.4, isPending: true };
  const twin = { ...bakery, id: 'qa-bakery-booked', sureId: 'book-9', date: '2026-11-22', amount: -12.9, needsReview: true, settlesPendingId: 'qa-bakery-pending' };
  await user.api.post('/api/data', { data: { partial: true, data: { transactions: [...data.transactions, pendingBakery, twin] }, previousUpdatedAt: data.lastUpdatedAt } });
  const state = { savingsFails: true };
  await stubProvider(page, state);
  await goTo(page, '/integrations');
  await syncAll(page);
  await expect(page.getByText(/Didn't sync/)).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(2000);
  const settle = () => page.waitForTimeout(700);
  const center = (loc: import('@playwright/test').Locator) => loc.first().evaluate(el => el.scrollIntoView({ block: 'center' }));
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const width of [375, 768, 1440]) {
      await page.setViewportSize({ width, height: width < 768 ? 812 : 900 });
      const shot = (name: string) => page.screenshot({ path: `${dir}/${name}-${width}-${scheme}.png` });
      await goTo(page, '/integrations');
      await center(page.getByText(/Didn't sync/)); await settle(); await shot('connection-results');
      await goTo(page, '/transactions');
      await page.getByRole('searchbox').or(page.getByPlaceholder('Search')).first().fill('QA Bakery');
      // Newest first: the booked Nov 22 row is above its pending Nov 20 row.
      await page.getByText('QA Bakery').first().click();
      await center(page.locator('section').filter({ has: page.getByRole('heading', { name: 'Pending payment' }) }).last()); await settle(); await shot('detail-pending-settle');
      await page.keyboard.press('Escape'); await settle();
      await runImport(page, 'fixtures/files/qa-statement.sta');
      await settle(); await shot('import-confirm');
      await page.keyboard.press('Escape'); await settle();
      const leave = page.getByRole('button', { name: /discard|leave|close without/i });
      if (await leave.count()) await leave.last().click();
    }
  }
});
