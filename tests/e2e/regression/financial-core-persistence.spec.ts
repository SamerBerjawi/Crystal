/**
 * Production-equivalent PostgreSQL persistence & UI verification for PR #362 Financial Core hardening.
 *
 * Covers:
 * - Saving mortgage payments with decimal principal and interest and surviving page reload.
 * - Editing and deleting reconciled transactions (bill partial downgrade + reopen) persisting to PostgreSQL.
 * - Persisting warrant tax expiration and withholding without reverting to pending across reload.
 * - Partial credit card settlements continuing to project the remaining obligation across reload.
 * - Failed financial mutations (400 malformed payload, 409 stale concurrency) leaving stored Postgres data intact.
 */
import { test, expect, registerUser, serverData, watch, waitForSave, goTo } from '../fixtures/test';

const todayIso = () => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const addDaysIso = (offsetDays: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

test('mortgage payment with decimal principal & interest persists to PostgreSQL and survives reload', async ({ browser, baseURL }, testInfo) => {
  const user = await registerUser(baseURL!, { seed: false, tag: 'fc-mort' });
  const initialData = {
    accounts: [
      { id: 'acc-chk', name: 'Main Checking', type: 'Checking', balance: 5000, currency: 'EUR', isPrimary: true, includeInAnalytics: true },
      {
        id: 'acc-mort', name: 'Home Mortgage', type: 'Loan', balance: -100000, currency: 'EUR',
        principalAmount: 100000, interestRate: 3.6, duration: 120, loanStartDate: '2026-01-01', monthlyPayment: 1200, linkedAccountId: 'acc-chk', includeInAnalytics: true,
      },
    ],
    transactions: [],
    recurringTransactions: [],
    recurringTransactionOverrides: [],
    billsAndPayments: [],
    warrants: [],
    preferences: { currency: 'EUR', onboardingCompleted: true },
    lastUpdatedAt: '2026-12-01 09:00:00',
  };
  const seedRes = await user.api.post('/api/data', { data: initialData });
  expect(seedRes.status()).toBe(200);

  const state = await user.api.storageState();
  const ctx = await browser.newContext({ ...testInfo.project.use, storageState: state });
  const page = await ctx.newPage();
  const { consoleErrors } = watch(page);

  await goTo(page, '/transactions');
  await page.getByRole('button', { name: /add transaction/i }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();

  await dialog.getByRole('tab', { name: /^transfer$/i }).click();
  await dialog.getByRole('textbox', { name: /^amount$/i }).fill('1200.00');

  // Ensure destination account is Home Mortgage
  const principalInput = dialog.getByRole('textbox', { name: /principal/i });
  if (!(await principalInput.isVisible().catch(() => false))) {
    const toBtn = dialog.getByRole('button', { name: /show options to/i });
    await toBtn.click();
    await page.getByRole('option', { name: /home mortgage/i }).click();
  }

  // Fill required description and enter decimal principal (650.42), verifying complementary interest (549.58)
  await dialog.getByRole('textbox', { name: /description/i }).fill('Mortgage payment');
  await expect(principalInput).toBeVisible({ timeout: 5000 });
  await principalInput.fill('650.42');
  const interestInput = dialog.getByRole('textbox', { name: /interest/i });
  await expect(interestInput).toHaveValue('549.58');

  const savePromise = waitForSave(page);
  await dialog.getByRole('button', { name: /save transaction/i }).click();
  const saveResp = await savePromise;
  expect(saveResp.status()).toBe(200);

  // Verify PostgreSQL persisted exact decimal breakdown and principal-only loan balance (-100000 + 650.42 = -99349.58)
  const persisted = await serverData(user);
  const loanLeg = persisted.transactions.find((t: any) => t.accountId === 'acc-mort');
  expect(loanLeg).toBeTruthy();
  expect(loanLeg.principalAmount).toBe(650.42);
  expect(loanLeg.interestAmount).toBe(549.58);
  const mortAcc = persisted.accounts.find((a: any) => a.id === 'acc-mort');
  expect(mortAcc.balance).toBe(-99349.58);
  const chkAcc = persisted.accounts.find((a: any) => a.id === 'acc-chk');
  expect(chkAcc.balance).toBe(3800);

  // Full page reload must preserve exact values
  await page.reload();
  await expect(page.locator('main')).toBeVisible({ timeout: 15_000 });
  const afterReload = await serverData(user);
  expect(afterReload.transactions.find((t: any) => t.accountId === 'acc-mort').principalAmount).toBe(650.42);
  expect(consoleErrors).toEqual([]);

  await ctx.close();
  await user.api.dispose();
});

test('editing and deleting a reconciled transaction updates and reopens the linked bill in PostgreSQL', async ({ browser, baseURL }, testInfo) => {
  const user = await registerUser(baseURL!, { seed: false, tag: 'fc-reconcile' });
  const dueDate = addDaysIso(3);
  const txDate = todayIso();
  const seedRes = await user.api.post('/api/data', {
    data: {
      accounts: [{ id: 'acc-chk', name: 'Main Checking', type: 'Checking', balance: 4500, currency: 'EUR', isPrimary: true, includeInAnalytics: true }],
      transactions: [
        { id: 'tx-ins-500', accountId: 'acc-chk', date: txDate, description: 'Car Insurance', merchant: 'Axa', amount: -500, category: 'Insurance', type: 'expense', currency: 'EUR' },
      ],
      recurringTransactions: [],
      recurringTransactionOverrides: [],
      billsAndPayments: [
        { id: 'bill-ins-500', description: 'Car Insurance', merchant: 'Axa', amount: -500, type: 'payment', currency: 'EUR', dueDate, status: 'paid', resolvedDate: txDate, accountId: 'acc-chk', linkedTransactionId: 'tx-ins-500' },
      ],
      warrants: [],
      preferences: { currency: 'EUR', onboardingCompleted: true },
      lastUpdatedAt: '2026-12-01 09:00:00',
    },
  });
  expect(seedRes.status()).toBe(200);

  const state = await user.api.storageState();
  const ctx = await browser.newContext({ ...testInfo.project.use, storageState: state });
  const page = await ctx.newPage();
  const { consoleErrors } = watch(page);

  // 1. Edit the €500 reconciled transaction down to €100 in Ledger UI
  await goTo(page, '/transactions');
  await expect(page.locator('main')).toContainText('Car Insurance');
  await page.getByRole('button', { name: /actions for car insurance/i }).click();
  await page.getByRole('menuitem', { name: /edit transaction/i }).click();
  const dialog = page.getByRole('dialog', { name: /edit transaction/i });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('textbox', { name: /^amount$/i }).fill('100.00');
  const saveEdit = waitForSave(page);
  await dialog.getByRole('button', { name: /save changes|save transaction/i }).click();
  expect((await saveEdit).status()).toBe(200);

  // Verify PostgreSQL downgraded the bill to `partial` (paidAmount: 100, remaining 400)
  const afterEdit = await serverData(user);
  const editedBill = afterEdit.billsAndPayments.find((b: any) => b.id === 'bill-ins-500');
  expect(editedBill.status).toBe('partial');
  expect(editedBill.paidAmount).toBe(100);

  // 2. Delete the reconciled transaction in Ledger UI -> bill must reopen to `unpaid`
  await page.getByRole('button', { name: /actions for car insurance/i }).click();
  await page.getByRole('menuitem', { name: /^delete$/i }).click();
  const confirmDialog = page.getByRole('dialog', { name: /delete/i });
  await expect(confirmDialog).toBeVisible();
  const holdBtn = confirmDialog.getByRole('button', { name: /hold to delete/i });
  await expect(holdBtn).toBeVisible();
  const box = (await holdBtn.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const saveDel = waitForSave(page);
  await page.mouse.down();
  await page.waitForTimeout(1600);
  await page.mouse.up();
  expect((await saveDel).status()).toBe(200);

  // Reload and verify bill reopened cleanly in PostgreSQL
  await page.reload();
  await expect(page.locator('main')).toBeVisible({ timeout: 15_000 });
  const afterDel = await serverData(user);
  const reopenedBill = afterDel.billsAndPayments.find((b: any) => b.id === 'bill-ins-500');
  expect(reopenedBill.status).toBe('unpaid');
  expect(reopenedBill.linkedTransactionId).toBeUndefined();
  expect(consoleErrors).toEqual([]);

  await ctx.close();
  await user.api.dispose();
});

test('warrant tax expiration & withholding persist across reload and never revert to pending', async ({ browser, baseURL }, testInfo) => {
  const user = await registerUser(baseURL!, { seed: false, tag: 'fc-warrant' });
  const dueSoon = addDaysIso(2);
  const seedRes = await user.api.post('/api/data', {
    data: {
      accounts: [{ id: 'acc-chk', name: 'Main Checking', type: 'Checking', balance: 10000, currency: 'EUR', isPrimary: true, includeInAnalytics: true }],
      transactions: [],
      recurringTransactions: [],
      recurringTransactionOverrides: [],
      billsAndPayments: [],
      warrants: [
        {
          id: 'w-e2e', isin: 'BE0001', name: 'Grant 2026', quantity: 100, grantDate: '2026-01-01', grantPrice: 50, taxAccountId: 'acc-chk',
          taxPayments: [
            { id: 'tp-exp', label: 'Tax Expire', percentage: 50, amount: 1500, dueDate: dueSoon, status: 'pending', accountId: 'acc-chk' },
            { id: 'tp-wh', label: 'Tax Withhold', percentage: 50, amount: 1583.14, dueDate: addDaysIso(4), status: 'pending', accountId: 'acc-chk' },
          ],
        },
      ],
      preferences: { currency: 'EUR', onboardingCompleted: true },
      lastUpdatedAt: '2026-12-01 09:00:00',
    },
  });
  expect(seedRes.status()).toBe(200);

  const state = await user.api.storageState();
  const ctx = await browser.newContext({ ...testInfo.project.use, storageState: state });
  const page = await ctx.newPage();
  const { consoleErrors } = watch(page);

  await goTo(page, '/schedule');
  await page.getByRole('button', { name: /^upcoming$/i }).click();
  await expect(page.locator('main')).toContainText('Grant 2026');

  // Open actions menu on first warrant tax item and click Mark as expired
  const actionButtons = page.getByRole('button', { name: /actions for grant 2026/i });
  await expect(actionButtons).toHaveCount(2);
  await actionButtons.first().click();
  const saveExp = waitForSave(page);
  await page.getByRole('menuitem', { name: /mark as expired/i }).click();
  expect((await saveExp).status()).toBe(200);
  await expect(actionButtons).toHaveCount(1);

  // Open actions menu on remaining warrant tax item and click Withheld from income
  await actionButtons.first().click();
  const saveWh = waitForSave(page);
  await page.getByRole('menuitem', { name: /withheld from income/i }).click();
  expect((await saveWh).status()).toBe(200);
  await expect(actionButtons).toHaveCount(0);

  // Reload and assert PostgreSQL persisted both terminal statuses (never reverted to pending)
  await page.reload();
  await expect(page.locator('main')).toBeVisible({ timeout: 15_000 });
  const persisted = await serverData(user);
  const terms = persisted.warrants[0].taxPayments;
  expect(terms.find((t: any) => t.id === 'tp-exp').status).toBe('expired');
  expect(terms.find((t: any) => t.id === 'tp-wh').status).toBe('withheld');
  expect(consoleErrors).toEqual([]);

  await ctx.close();
  await user.api.dispose();
});

test('partial credit card settlement continues projecting remaining €50 in Calendar across reload', async ({ browser, baseURL }, testInfo) => {
  const user = await registerUser(baseURL!, { seed: false, tag: 'fc-cc' });
  const now = new Date();
  const closeDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 2);
  const startDay = new Date(closeDay.getFullYear(), closeDay.getMonth(), closeDay.getDate() + 1).getDate();
  const payDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getDate();
  const spendDate = addDaysIso(-10);
  const payDate = todayIso();

  const seedRes = await user.api.post('/api/data', {
    data: {
      accounts: [
        { id: 'acc-chk', name: 'Main Checking', type: 'Checking', balance: 4950, currency: 'EUR', isPrimary: true, includeInAnalytics: true },
        { id: 'acc-cc', name: 'Gold Card', type: 'Credit Card', balance: -50, currency: 'EUR', statementStartDate: startDay, paymentDate: payDay, settlementAccountId: 'acc-chk', includeInAnalytics: true },
      ],
      transactions: [
        { id: 'cc-spend', accountId: 'acc-cc', date: spendDate, description: 'Card Purchase', amount: -100, category: 'Shopping', type: 'expense', currency: 'EUR' },
        { id: 'cc-p-o', accountId: 'acc-chk', date: payDate, description: 'Partial Card Settlement', amount: -50, category: 'Transfer', type: 'expense', currency: 'EUR', transferId: 'x-cc-50' },
        { id: 'cc-p-i', accountId: 'acc-cc', date: payDate, description: 'Partial Card Settlement', amount: 50, category: 'Transfer', type: 'income', currency: 'EUR', transferId: 'x-cc-50' },
      ],
      recurringTransactions: [],
      recurringTransactionOverrides: [],
      billsAndPayments: [],
      warrants: [],
      preferences: { currency: 'EUR', onboardingCompleted: true },
      lastUpdatedAt: '2026-12-01 09:00:00',
    },
  });
  expect(seedRes.status()).toBe(200);

  const state = await user.api.storageState();
  const ctx = await browser.newContext({ ...testInfo.project.use, storageState: state });
  const page = await ctx.newPage();
  const { consoleErrors } = watch(page);

  await goTo(page, '/schedule');
  await page.getByRole('button', { name: /^upcoming$/i }).click();
  await expect(page.locator('main')).toContainText('Gold Card');
  await expect(page.locator('main')).toContainText('50.00');

  await page.reload();
  await expect(page.locator('main')).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: /^upcoming$/i }).click();
  await expect(page.locator('main')).toContainText('Gold Card');
  await expect(page.locator('main')).toContainText('50.00');
  expect(consoleErrors).toEqual([]);

  await ctx.close();
  await user.api.dispose();
});

test('failed financial mutations (400 malformed payload & 409 stale write) do not corrupt PostgreSQL state', async ({ baseURL }) => {
  const user = await registerUser(baseURL!, { seed: false, tag: 'fc-fail' });
  const baseline = {
    accounts: [{ id: 'acc-chk', name: 'Checking', type: 'Checking', balance: 2500, currency: 'EUR' }],
    transactions: [{ id: 'tx-1', accountId: 'acc-chk', date: '2026-12-01', description: 'Baseline', amount: -50, category: 'Food', type: 'expense', currency: 'EUR' }],
    lastUpdatedAt: '2026-12-01 10:00:00',
  };
  expect((await user.api.post('/api/data', { data: baseline })).status()).toBe(200);

  // 1. Malformed transaction date -> 400 rejected, stored data intact.
  const badRes = await user.api.post('/api/data', {
    data: {
      partial: true,
      data: {
        transactions: [{ id: 'tx-bad', accountId: 'acc-chk', date: '2026-99-99', description: 'Corrupt', amount: -9999 }],
      },
      lastUpdatedAt: '2026-12-01 10:05:00',
      previousUpdatedAt: '2026-12-01 10:00:00',
    },
  });
  expect(badRes.status()).toBe(400);

  // 2. Stale optimistic concurrency `previousUpdatedAt` -> 409 rejected, stored data intact.
  const staleRes = await user.api.post('/api/data', {
    data: {
      partial: true,
      data: { accounts: [{ id: 'acc-chk', name: 'Checking', type: 'Checking', balance: 1, currency: 'EUR' }] },
      lastUpdatedAt: '2026-12-01 10:06:00',
      previousUpdatedAt: '2026-01-01 00:00:00',
    },
  });
  expect(staleRes.status()).toBe(409);

  const after = await serverData(user);
  expect(after.accounts[0].balance).toBe(2500);
  expect(after.transactions).toHaveLength(1);
  expect(after.transactions[0].id).toBe('tx-1');
  expect(after.lastUpdatedAt).toBe('2026-12-01 10:00:00');
  await user.api.dispose();
});
