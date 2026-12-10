/**
 * Accounts & Transactions 3.0 Phase 3 on a real backend, synthetic data only.
 * - AT-305 (A49): a refund from a different merchant is a Queue suggestion; linking it is your choice.
 * - AT-306: a pending/booked pair is its own Queue item; replacing keeps one row.
 * - AT-303/304: deleting a transfer shows each balance change and removes both sides.
 * - AT-307: each day in an account's activity shows its closing balance.
 */
import { test, expect, goTo, serverData, waitForSave } from '../fixtures/test';
import type { Page } from '@playwright/test';

type User = Parameters<typeof serverData>[0];
type Tx = { id: string; settlesPendingId?: string; reversesTransactionId?: string; transferId?: string };

const base = { accountId: 'acc-checking', currency: 'EUR', type: 'expense' };
const SEED = [
  { ...base, id: 'qa-buy', date: '2026-11-01', description: 'QA Shop A', merchant: 'QA Shop A', amount: -42, category: 'Shopping' },
  { ...base, id: 'qa-ret', date: '2026-11-05', description: 'Return QA Shop B', merchant: 'QA Shop B', amount: 42, type: 'income', category: 'Shopping' },
  { ...base, id: 'qa-pend', date: '2026-11-20', description: 'QA BAKERY', merchant: 'QA Bakery', amount: -12.4, category: 'Groceries', isPending: true },
  { ...base, id: 'qa-book', date: '2026-11-22', description: 'QA BAKERY', merchant: 'QA Bakery', amount: -12.9, category: 'Groceries', settlesPendingId: 'qa-pend' },
];

async function seed(user: User, extra: object[] = [], preferences: object = {}, accounts: object[] = []) {
  const data = await serverData(user);
  const more = {
    ...(Object.keys(preferences).length ? { preferences: { ...data.preferences, ...preferences } } : {}),
    ...(accounts.length ? { accounts: [...data.accounts, ...accounts] } : {}),
  };
  const res = await user.api.post('/api/data', { data: { partial: true, data: { transactions: [...data.transactions, ...SEED, ...extra], ...more }, previousUpdatedAt: data.lastUpdatedAt } });
  expect(res.status(), await res.text()).toBe(200);
}

const txs = async (user: User): Promise<Tx[]> => (await serverData(user)).transactions;

async function queueTab(page: Page, label: string, item: string) {
  await goTo(page, '/transactions?tab=review');
  await page.locator('main').getByText(label, { exact: true }).first().click();
  // Phones show the list first; open the item.
  if ((page.viewportSize()?.width ?? 0) < 768) await page.locator('main li').getByText(item, { exact: true }).first().click();
}

test('AT-305/306 a refund from another merchant and a pending twin are Queue items you decide', async ({ authedPage: page, user }) => {
  await seed(user);
  await queueTab(page, 'Money back', 'QA Shop B');
  await expect(page.getByText('Is this money back for an earlier payment?')).toBeVisible();
  let saved = waitForSave(page);
  await page.getByRole('button', { name: 'Link as money back' }).click();
  expect((await saved).status()).toBe(200);
  await expect.poll(async () => (await txs(user)).find(t => t.id === 'qa-ret')?.reversesTransactionId).toBe('qa-buy');

  await queueTab(page, 'Pending', 'QA Bakery');
  await expect(page.getByText('Is this the booked version of a pending payment?')).toBeVisible();
  saved = waitForSave(page);
  await page.getByRole('button', { name: 'Replace the pending one' }).click();
  expect((await saved).status()).toBe(200);
  await expect.poll(async () => (await txs(user)).some(t => t.id === 'qa-pend')).toBe(false);
  expect((await txs(user)).find(t => t.id === 'qa-book')?.settlesPendingId).toBeUndefined();
});

test('AT-303/304 deleting a transfer previews both balances and removes both sides', async ({ authedPage: page, user }) => {
  test.skip((page.viewportSize()?.width ?? 0) < 768, 'desktop context menu');
  await goTo(page, '/transactions');
  await page.locator('main').getByRole('row').filter({ hasText: 'Monthly Savings Reserve' }).first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: /delete/i }).first().click();
  const dialog = page.getByRole('dialog', { name: /delete 1 transaction/i });
  await expect(dialog.getByText('Balance change')).toBeVisible();
  await expect(dialog.getByText('Everyday Checking')).toBeVisible();
  await expect(dialog.getByText('Rainy Day Savings')).toBeVisible();
  const hold = dialog.getByRole('button', { name: /hold to delete/i });
  const box = (await hold.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const saved = waitForSave(page);
  await page.mouse.down();
  await page.waitForTimeout(1500);
  await page.mouse.up();
  expect((await saved).status()).toBe(200);
  expect((await txs(user)).filter(t => t.transferId === 'tr-savings-06')).toHaveLength(0);
});

test('AT-307 each day in an account\'s activity shows its closing balance', async ({ authedPage: page }) => {
  await goTo(page, '/accounts/acc-checking');
  await page.getByRole('tab', { name: 'Activity' }).click();
  await page.getByText('90 days', { exact: true }).locator('xpath=../..').getByText('All', { exact: true }).click();
  await expect(page.getByText(/· balance/).first()).toBeVisible();
});

test('AT-308 a receipt attaches to a transaction, downloads and deletes; nothing else changes', async ({ authedPage: page, user }) => {
  const before = JSON.stringify((await serverData(user)).transactions);
  await goTo(page, '/transactions');
  await page.locator('main').getByText(/Spotify/).first().click();
  const section = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Receipts and documents' }) }).last();
  await expect(section.getByText(/None yet/)).toBeVisible();
  await section.getByLabel('Attach a receipt or document').setInputFiles({ name: 'qa-receipt.txt', mimeType: 'text/plain', buffer: Buffer.from('QA synthetic receipt') });
  await expect(section.getByText('qa-receipt.txt')).toBeVisible();
  const download = page.waitForEvent('download');
  await section.getByRole('button', { name: 'Download' }).click();
  expect((await download).suggestedFilename()).toBe('qa-receipt.txt');
  await section.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('alertdialog').or(page.getByRole('dialog', { name: /delete this document/i })).getByRole('button', { name: 'Delete' }).click();
  await expect(section.getByText(/None yet/)).toBeVisible();
  // Attaching never creates or changes a transaction.
  expect(JSON.stringify((await serverData(user)).transactions)).toBe(before);
});

test('AT-301/307 a saved view filters to one account; each day then shows the balance; J and X select a row', async ({ authedPage: page, user }) => {
  const data = await serverData(user);
  const filters = { search: '', type: 'all', startDate: '', endDate: '', minAmount: '', maxAmount: '', merchant: '', accountIds: ['acc-checking', 'acc-gone'], categoryNames: [], tagIds: [], locations: [] };
  const res = await user.api.post('/api/data', { data: { partial: true, data: { preferences: { ...data.preferences, ledgerViews: [{ id: 'qa-view', name: 'QA Checking', filters }] } }, previousUpdatedAt: data.lastUpdatedAt } });
  expect(res.status(), await res.text()).toBe(200);
  await goTo(page, '/transactions');
  await expect(page.getByText(/· balance/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Views' }).click();
  await page.getByRole('menuitem', { name: 'QA Checking' }).click();
  await expect(page.getByText(/· balance/).first()).toBeVisible();

  // Save the current filters as a second view.
  await page.getByRole('button', { name: 'Views' }).click();
  await page.getByRole('menuitem', { name: /save or remove views/i }).click();
  await page.getByLabel('Save the current filters as').fill('QA Second');
  const saved = waitForSave(page);
  await page.getByRole('button', { name: 'Save view' }).click();
  expect((await saved).status()).toBe(200);
  await expect.poll(async () => ((await serverData(user)).preferences.ledgerViews ?? []).map((v: { name: string }) => v.name)).toEqual(['QA Checking', 'QA Second']);
  await page.keyboard.press('Escape');

  if ((page.viewportSize()?.width ?? 0) >= 768) {
    await page.locator('main').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('j');
    await expect(page.locator('[data-ledger-row]:focus')).toHaveCount(1);
    await page.keyboard.press('x');
    await expect(page.getByText('1 selected')).toBeVisible();
    // Hide the Category column.
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /^Columns/ }).click();
    await page.getByRole('checkbox', { name: 'Category' }).click({ force: true });
    await page.keyboard.press('Escape');
    await expect(page.getByRole('columnheader', { name: /Category/ })).toBeHidden();
  }
});

test('AT-302/303 editing shows the balance change before saving and the edit appears in History', async ({ authedPage: page }) => {
  await goTo(page, '/transactions');
  await page.locator('main').getByText(/Spotify/).first().click();
  await page.getByRole('button', { name: 'Edit', exact: true }).last().click();
  await page.getByPlaceholder('0.00').fill('20.99');
  await expect(page.getByText('Balance change when you save')).toBeVisible();
  await expect(page.getByText(/6\.00/).last()).toBeVisible();
  const saved = waitForSave(page);
  await page.getByRole('button', { name: 'Save changes' }).click();
  expect((await saved).status()).toBe(200);
  await page.locator('main').getByText(/Spotify/).first().click();
  const history = page.locator('section').filter({ has: page.getByRole('heading', { name: 'History' }) }).last();
  await expect(history.getByText(/Amount:/)).toBeVisible();
});

// A manual entry the bank also sent, and a transfer from EUR to USD.
const USD = { id: 'qa-usd', name: 'QA Dollar Account', type: 'Checking', balance: 0, currency: 'USD' };
const MORE = [
  { ...base, id: 'qa-hand', date: '2026-11-14', description: 'QA Hardware', merchant: 'QA Hardware', amount: -33.3, category: 'Home' },
  { ...base, id: 'qa-bank', date: '2026-11-15', description: 'QA HARDWARE STORE', merchant: 'QA Hardware', amount: -33.3, category: 'Uncategorised', importId: 'enable-banking-qa', sureId: 'qa-bank-1' },
  { ...base, id: 'qa-fx-out', date: '2026-11-16', description: 'QA FX transfer', amount: -100, category: 'Transfer', transferId: 'qa-fx' },
  { ...base, accountId: 'qa-usd', currency: 'USD', id: 'qa-fx-in', date: '2026-11-16', description: 'QA FX transfer', amount: 107.5, type: 'income', category: 'Transfer', transferId: 'qa-fx' },
];

test('AT-304/306/307 duplicate kept from the bank; exchange rate on a currency transfer; export choices', async ({ authedPage: page, user }) => {
  await seed(user, MORE, {}, [USD]);
  await queueTab(page, 'Duplicates', 'QA Hardware');
  await expect(page.getByText('Did you already enter this payment by hand?')).toBeVisible();
  const saved = waitForSave(page);
  await page.getByRole('button', { name: "Keep the bank's copy" }).click();
  expect((await saved).status()).toBe(200);
  await expect.poll(async () => {
    const rows = (await txs(user)) as (Tx & { category?: string })[];
    return [rows.some(tx => tx.id === 'qa-hand'), rows.find(tx => tx.id === 'qa-bank')?.category];
  }).toEqual([false, 'Home']);

  await goTo(page, '/transactions');
  await page.locator('main').getByText('QA FX transfer').first().click();
  await expect(page.getByText('1 EUR = 1.0750 USD')).toBeVisible();
  await page.keyboard.press('Escape');

  if ((page.viewportSize()?.width ?? 0) >= 768) {
    await page.getByRole('button', { name: 'Export' }).click();
    await expect(page.getByRole('menuitem', { name: /^Rows shown \(\d+\)$/ })).toBeVisible();
    const download = page.waitForEvent('download');
    await page.getByRole('menuitem', { name: /^All transactions/ }).click();
    expect((await download).suggestedFilename()).toMatch(/^crystal-transactions-all-/);
  }
});

// Opt-in visual evidence: AT3_SHOTS=<dir> on desktop-1440. Synthetic data only.
test('AT-3xx Phase 3 screenshots', async ({ authedPage: page, user }) => {
  const dir = process.env.AT3_SHOTS;
  test.skip(!dir || (page.viewportSize()?.width ?? 0) < 1024, 'set AT3_SHOTS to a folder to capture screenshots');
  test.setTimeout(Number(process.env.AT3_SHOTS_TIMEOUT ?? 900_000));
  // One side of a transfer with nothing on the other side: a broken link the Queue reports.
  const viewFilters = { search: '', type: 'all', startDate: '', endDate: '', minAmount: '', maxAmount: '', merchant: '', accountIds: ['acc-checking'], categoryNames: [], tagIds: [], locations: [] };
  await seed(user, [
    { ...base, id: 'qa-lonely', date: '2026-11-10', description: 'QA half transfer', merchant: 'QA half transfer', amount: -75, category: 'Transfer', transferId: 'qa-lonely-t' },
    { ...base, id: 'qa-edited', date: '2026-11-12', description: 'QA Edited Cafe', merchant: 'QA Edited Cafe', amount: -8.5, category: 'Groceries', revisions: [
      { at: '2026-11-12T09:00:00Z', changes: [{ field: 'category', from: 'Restaurants', to: 'Groceries' }] },
      { at: '2026-11-13T18:30:00Z', changes: [{ field: 'amount', from: -6.5, to: -8.5 }, { field: 'notes', from: null, to: 'Two coffees' }] },
    ] },
    ...MORE,
  ], { ledgerViews: [{ id: 'qa-view', name: 'Main checking', filters: viewFilters }] }, [USD]);
  const settle = () => page.waitForTimeout(700);
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const width of [375, 768, 1440]) {
      await page.setViewportSize({ width, height: width < 768 ? 812 : 900 });
      const shot = (name: string) => page.screenshot({ path: `${dir}/${name}-${width}-${scheme}.png` });
      await queueTab(page, 'Money back', 'QA Shop B'); await settle(); await shot('queue-money-back');
      await queueTab(page, 'Pending', 'QA Bakery'); await settle(); await shot('queue-pending');
      await queueTab(page, 'Broken links', 'QA half transfer'); await settle(); await shot('queue-broken-link');
      await queueTab(page, 'Duplicates', 'QA Hardware'); await settle(); await shot('queue-duplicate');
      await goTo(page, '/transactions');
      await page.locator('main').getByText('QA FX transfer').first().click();
      await page.getByText('Rate you got').evaluate(el => el.scrollIntoView({ block: 'center' })); await settle(); await shot('detail-exchange');
      await page.keyboard.press('Escape'); await settle();
      if (width >= 768) {
        await page.getByRole('button', { name: 'Export' }).click(); await settle(); await shot('ledger-export-menu');
        await page.keyboard.press('Escape'); await settle();
      }
      await goTo(page, '/accounts/acc-checking');
      await page.getByRole('tab', { name: 'Activity' }).click();
      await page.getByText('90 days', { exact: true }).locator('xpath=../..').getByText('All', { exact: true }).click();
      await page.getByText(/· balance/).first().evaluate(el => el.scrollIntoView({ block: 'center' })); await settle(); await shot('activity-closing-balance');
      await goTo(page, '/transactions');
      await page.locator('main').getByText(/Spotify/).first().click();
      await page.locator('section').filter({ has: page.getByRole('heading', { name: 'Receipts and documents' }) }).last().evaluate(el => el.scrollIntoView({ block: 'center' }));
      await settle(); await shot('detail-documents');
      await page.keyboard.press('Escape'); await settle();
      // AT-302 history, AT-303 edit preview
      await page.locator('main').getByText('QA Edited Cafe').first().click();
      await page.locator('section').filter({ has: page.getByRole('heading', { name: 'History' }) }).last().evaluate(el => el.scrollIntoView({ block: 'center' }));
      await settle(); await shot('detail-history');
      await page.getByRole('button', { name: 'Edit', exact: true }).last().click();
      await page.getByPlaceholder('0.00').fill('12.00');
      await page.getByText('Balance change when you save').evaluate(el => el.scrollIntoView({ block: 'center' }));
      await settle(); await shot('edit-balance-preview');
      await page.getByRole('button', { name: 'Cancel' }).click();
      const discard = page.getByRole('button', { name: /discard/i });
      if (await discard.isVisible().catch(() => false)) await discard.click();
      await settle();
      // AT-301 views, AT-307 Ledger closing balance
      await goTo(page, '/transactions');
      await page.getByRole('button', { name: 'Views' }).click();
      await settle(); await shot('ledger-views-menu');
      await page.getByRole('menuitem', { name: 'Main checking' }).click();
      await page.getByText(/· balance/).first().waitFor(); await settle(); await shot('ledger-closing-balance');
      await page.getByRole('button', { name: 'Views' }).click();
      await page.getByRole('menuitem', { name: /save or remove views/i }).click();
      await settle(); await shot('ledger-views-dialog');
      await page.keyboard.press('Escape'); await settle();
      if (width >= 768) {
        await goTo(page, '/transactions');
        await page.locator('main').getByRole('row').filter({ hasText: 'Monthly Savings Reserve' }).first().click({ button: 'right' });
        await page.getByRole('menuitem', { name: /delete/i }).first().click();
        await page.getByRole('dialog').getByText('Balance change').waitFor(); await settle(); await shot('delete-impact');
        await page.keyboard.press('Escape'); await settle();
      }
    }
  }
});
