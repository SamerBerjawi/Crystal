/**
 * Accounts & Transactions 3.0 Phase 4 on a real backend, synthetic data only.
 * - AT-406 (ACC-10): deleting an account says what goes, what stays and what is unlinked, then does exactly that.
 * - AT-401 (D-AT-08): a closed account with money left gets its own group and counts in the totals.
 * - AT-402/403/404/405: inclusion and share, pending apart, Transfer and Review on the account, dated interest rates.
 */
import { test, expect, goTo, serverData, waitForSave } from '../fixtures/test';
import type { Page } from '@playwright/test';

type User = Parameters<typeof serverData>[0];

const ACCOUNTS = [
  { id: 'qa-old', name: 'QA Old Savings', type: 'Savings', balance: 250, currency: 'EUR' },
  { id: 'qa-card', name: 'QA Card', type: 'Credit Card', balance: 0, currency: 'EUR', settlementAccountId: 'qa-old', creditLimit: 1000 },
  { id: 'qa-closed', name: 'QA Closed Savings', type: 'Savings', balance: 120, currency: 'EUR', status: 'closed' },
  { id: 'qa-gone', name: 'QA Gone Savings', type: 'Savings', balance: 0, currency: 'EUR', status: 'closed' },
  { id: 'qa-joint', name: 'QA Joint Savings', type: 'Savings', balance: 1000, currency: 'EUR', apy: 2 },
];
const TRANSACTIONS = [
  { id: 'qa-out', accountId: 'qa-old', date: '2026-11-02', description: 'QA move', amount: -50, currency: 'EUR', type: 'expense', category: 'Transfer', transferId: 'qa-t' },
  { id: 'qa-in', accountId: 'acc-checking', date: '2026-11-02', description: 'QA move', amount: 50, currency: 'EUR', type: 'income', category: 'Transfer', transferId: 'qa-t' },
  { id: 'qa-pending', accountId: 'acc-checking', date: '2026-12-08', description: 'QA pending coffee', amount: -4.2, currency: 'EUR', type: 'expense', category: 'Coffee', isPending: true },
  { id: 'qa-uncat', accountId: 'qa-joint', date: '2026-12-01', description: 'QA unsorted', amount: -12, currency: 'EUR', type: 'expense', category: '' },
  { id: 'qa-own', accountId: 'qa-old', date: '2026-11-03', description: 'QA interest', amount: 1.5, currency: 'EUR', type: 'income', category: 'Interest' },
];

const GOALS = [{ id: 'qa-goal', name: 'QA Holiday', type: 'one-time', transactionType: 'expense', amount: 2000, currentAmount: 200, currency: 'EUR', date: '2027-06-01', destinationAccountId: 'qa-joint' }];

async function seed(user: User) {
  const data = await serverData(user);
  const res = await user.api.post('/api/data', { data: { partial: true, data: { accounts: [...data.accounts, ...ACCOUNTS], transactions: [...data.transactions, ...TRANSACTIONS], financialGoals: [...(data.financialGoals ?? []), ...GOALS] }, previousUpdatedAt: data.lastUpdatedAt } });
  expect(res.status(), await res.text()).toBe(200);
}

async function accountAction(page: Page, name: RegExp) {
  // Wide screens show the action; narrower ones keep it under More actions.
  await page.getByRole('button', { name: /more actions/i }).or(page.getByRole('button', { name }).first()).first().waitFor();
  const direct = page.getByRole('button', { name }).first();
  if (await direct.isVisible()) return direct.click();
  await page.getByRole('button', { name: /more actions/i }).first().click();
  return page.getByRole('menuitem', { name }).click();
}

async function openDelete(page: Page) {
  await goTo(page, '/accounts/qa-old');
  await accountAction(page, /^edit$/i);
  await page.getByRole('button', { name: /^delete$/i }).click();
}

test('AT-406 delete preview lists what goes and stays; the other side of a transfer and links survive as described', async ({ authedPage: page, user }) => {
  await seed(user);
  await openDelete(page);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(/Removed with it:.*2 transactions/)).toBeVisible();
  await expect(dialog.getByText(/1 transfer stays on Everyday Checking as ordinary payments/)).toBeVisible();
  await expect(dialog.getByText(/QA Card will no longer be linked to it/)).toBeVisible();
  await page.locator('#confirm-input').fill('QA Old Savings');
  const saved = waitForSave(page);
  await dialog.getByRole('button', { name: 'Delete account' }).click();
  expect((await saved).status()).toBe(200);
  await expect.poll(async () => {
    const data = await serverData(user);
    const kept = data.transactions.find((t: { id: string }) => t.id === 'qa-in');
    return [
      data.accounts.some((a: { id: string }) => a.id === 'qa-old'),
      data.transactions.some((t: { accountId: string }) => t.accountId === 'qa-old'),
      kept?.amount, kept?.transferId ?? null,
      data.accounts.find((a: { id: string }) => a.id === 'qa-card')?.settlementAccountId ?? null,
    ];
  }).toEqual([false, false, 50, null, null]);

  // Recovery: Undo in the message puts the account, its rows and every link back.
  const restored = waitForSave(page);
  await page.getByRole('button', { name: 'Undo' }).click();
  expect((await restored).status()).toBe(200);
  await expect.poll(async () => {
    const data = await serverData(user);
    return [
      data.accounts.some((a: { id: string }) => a.id === 'qa-old'),
      data.transactions.filter((t: { accountId: string }) => t.accountId === 'qa-old').length,
      data.transactions.find((t: { id: string }) => t.id === 'qa-in')?.transferId ?? null,
      data.accounts.find((a: { id: string }) => a.id === 'qa-card')?.settlementAccountId ?? null,
    ];
  }).toEqual([true, 2, 'qa-t', 'qa-old']);
});

test('AT-401 a closed account with money left has its own group, apart from closed ones at zero', async ({ authedPage: page, user }) => {
  await seed(user);
  await goTo(page, '/accounts');
  const group = page.locator('main section').filter({ has: page.getByRole('heading', { name: 'Closed with a balance' }) });
  await expect(group.getByText('QA Closed Savings')).toBeVisible();
  // It also sits in the Cash split, so that bar adds up to the Cash total above it.
  await goTo(page, '/accounts?tab=accounts');
  // Phones list the groups instead of the split bar.
  if (await page.getByText('Where your money sits', { exact: true }).isVisible({ timeout: 3000 }).catch(() => false)) {
    const text = (await page.locator('main').innerText()).replace(/\s+/g, '');
    // The stat shows a counting-up figure, then the final one for screen readers; take the final one.
    const total = text.match(/Totalbalance€[\d,]+\.\d{2}(€[\d,]+\.\d{2})/)?.[1];
    expect(total, 'Cash total').toBeTruthy();
    expect(text.includes(`Whereyourmoneysits${total}`), 'split total equals the Cash total').toBe(true);
  }
});

test('AT-402/403 separate inclusion switches and a share change only net worth; Cash shows pending apart', async ({ authedPage: page, user }) => {
  await seed(user);
  await goTo(page, '/accounts/qa-joint');
  await accountAction(page, /^edit$/i);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('switch', { name: 'Net worth' })).toBeChecked();
  const forecast = dialog.getByRole('switch', { name: 'Safe to spend and forecasts' });
  await forecast.focus();
  await page.keyboard.press('Space');
  await expect(forecast).not.toBeChecked();
  await dialog.getByLabel('Your share (%)').fill('50');
  const saved = waitForSave(page);
  await dialog.getByRole('button', { name: /^save/i }).last().click();
  expect((await saved).status()).toBe(200);
  await expect.poll(async () => {
    const joint = (await serverData(user)).accounts.find((a: { id: string }) => a.id === 'qa-joint');
    return [joint?.inNetWorth, joint?.inReports, joint?.inForecast, joint?.ownershipShare, joint?.balance];
  }).toEqual([true, true, false, 50, 1000]);
  await goTo(page, '/accounts?tab=accounts');
  await expect(page.getByText('Pending, not booked')).toBeVisible();
  await expect(page.getByText('Set aside for goals')).toBeVisible();

  // AT-405: a notice period is saved from the form and the money shows as not available today.
  await goTo(page, '/accounts/qa-old');
  await accountAction(page, /^edit$/i);
  const form = page.getByRole('dialog').last();
  await form.getByLabel('Notice to withdraw (days)').fill('30');
  const savedNotice = waitForSave(page);
  await form.getByRole('button', { name: /^save/i }).last().click();
  expect((await savedNotice).status()).toBe(200);
  await expect.poll(async () => (await serverData(user)).accounts.find((a: { id: string }) => a.id === 'qa-old')?.noticeDays).toBe(30);
  await expect(page.getByText("30 days' notice to withdraw")).toBeVisible();
  await goTo(page, '/accounts?tab=accounts');
  await expect(page.getByText('Not available today')).toBeVisible();
});

// Opt-in visual evidence: AT3_SHOTS=<folder>
test('AT-404/405 interest paid apart from estimate; a rate change is dated; Transfer and Review from the account', async ({ authedPage: page, user }) => {
  await seed(user);
  await goTo(page, '/accounts/qa-old');
  await expect(page.getByText('Interest paid this year')).toBeVisible();
  await accountAction(page, /^edit$/i);
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Interest rate (APY %)').fill('3');
  const saved = waitForSave(page);
  await dialog.getByRole('button', { name: /^save/i }).last().click();
  expect((await saved).status()).toBe(200);
  await expect.poll(async () => {
    const old = (await serverData(user)).accounts.find((a: { id: string }) => a.id === 'qa-old');
    return [old?.apy, old?.rateHistory?.length, old?.rateHistory?.at(-1)?.apy];
  }).toEqual([3, 1, 3]);

  await goTo(page, '/accounts/qa-joint');
  await accountAction(page, /^transfer$/i);
  await expect(page.getByRole('dialog').last()).toBeVisible();
  await page.keyboard.press('Escape');
  await accountAction(page, /^review 1$/i);
  await expect(page).toHaveURL(/\/transactions.*review/);
  await expect(page.getByLabel('Search the queue')).toHaveValue('QA Joint Savings');
  await expect(page.getByText('QA unsorted').first()).toBeVisible();

  await goTo(page, '/accounts/qa-joint');
  await page.getByRole('tab', { name: 'Activity' }).click();
  await page.getByRole('button', { name: 'Open in Ledger' }).click();
  await expect(page).toHaveURL(/\/transactions/);
  await expect(page.getByText('QA unsorted').first()).toBeVisible();
  await expect(page.getByText('QA pending coffee')).toHaveCount(0);
});

test('AT-406 closing asks for the day it took effect; reopening clears it', async ({ authedPage: page, user }) => {
  await seed(user);
  await goTo(page, '/accounts/qa-old');
  await accountAction(page, /^edit$/i);
  await page.getByRole('button', { name: 'Close account' }).first().click();
  // Desktop shows day/month/year boxes (dd/mm/yyyy here); phones a native date field.
  const parts = page.getByRole('dialog').last().getByRole('spinbutton');
  if (await parts.count()) { await parts.first().click(); await page.keyboard.type('30112026'); }
  else await page.getByLabel('Closed on', { exact: true }).last().fill('2026-11-30');
  const saved = waitForSave(page);
  await page.getByRole('button', { name: 'Close account' }).last().click();
  expect((await saved).status()).toBe(200);
  await expect.poll(async () => {
    const old = (await serverData(user)).accounts.find((a: { id: string }) => a.id === 'qa-old');
    return [old?.status, old?.closedOn];
  }).toEqual(['closed', '2026-11-30']);
  await expect(page.getByText(/· Closed/).first()).toBeVisible();

  await accountAction(page, /^edit$/i);
  const reopened = waitForSave(page);
  await page.getByRole('button', { name: 'Reopen account' }).first().click();
  expect((await reopened).status()).toBe(200);
  await expect.poll(async () => {
    const old = (await serverData(user)).accounts.find((a: { id: string }) => a.id === 'qa-old');
    return [old?.status, old?.closedOn];
  }).toEqual(['open', undefined]);
});

test('AT-406 a closed account at zero can be archived and back; one with money cannot', async ({ authedPage: page, user }) => {
  await seed(user);
  const archivedOn = async () => (await serverData(user)).accounts.find((a: { id: string }) => a.id === 'qa-gone')?.archivedOn;
  await goTo(page, '/accounts/qa-gone');
  const archived = waitForSave(page);
  await accountAction(page, /^archive$/i);
  expect((await archived).status()).toBe(200);
  await expect.poll(archivedOn).toBeTruthy();

  await goTo(page, '/accounts');
  await expect(page.getByRole('button', { name: /^Archived\b/ })).toBeVisible();

  // Money left: it still counts, so there is nothing to archive.
  await goTo(page, '/accounts/qa-closed');
  await page.getByRole('button', { name: /more actions/i }).or(page.getByRole('button', { name: /^edit$/i })).first().waitFor();
  await expect(page.getByRole('button', { name: /^archive$/i })).toHaveCount(0);
  if (await page.getByRole('button', { name: /more actions/i }).first().isVisible()) {
    await page.getByRole('button', { name: /more actions/i }).first().click();
    await expect(page.getByRole('menuitem', { name: /^archive$/i })).toHaveCount(0);
    await page.keyboard.press('Escape');
  }

  await goTo(page, '/accounts/qa-gone');
  const back = waitForSave(page);
  await accountAction(page, /^unarchive$/i);
  expect((await back).status()).toBe(200);
  await expect.poll(archivedOn).toBeUndefined();
});

test('AT-405 plan interest adds a monthly interest income only when you save it, and only once', async ({ authedPage: page, user }) => {
  await seed(user);
  const planned = async () => (await serverData(user)).recurringTransactions.filter((r: { accountId: string; type: string }) => r.accountId === 'qa-joint' && r.type === 'income').length;
  expect(await planned()).toBe(0);
  await goTo(page, '/accounts/qa-joint');
  await accountAction(page, /^plan interest$/i);
  const form = page.getByRole('dialog').last();
  await expect(form.getByRole('textbox', { name: 'Description' })).toHaveValue('Interest');
  const saved = waitForSave(page);
  await form.getByRole('button', { name: /^save|^add/i }).last().click();
  expect((await saved).status()).toBe(200);
  await expect.poll(planned).toBe(1);
  await goTo(page, '/accounts/qa-joint');
  await page.getByRole('button', { name: /more actions/i }).or(page.getByRole('button', { name: /^edit$/i })).first().waitFor();
  await expect(page.getByRole('button', { name: /^plan interest$/i })).toHaveCount(0);
});

const LOW_POINT = { id: 'qa-big-bill', accountId: 'acc-checking', dueDate: '', description: 'QA big bill', amount: -14000, currency: 'EUR', type: 'payment', status: 'unpaid', category: 'Rent' };
const inDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/** A large bill in 10 days, so Checking's forecast low goes below zero. Retries if the app saved in between. */
async function seedLowPoint(user: User) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const data = await serverData(user);
    const res = await user.api.post('/api/data', { data: { partial: true, data: { billsAndPayments: [...(data.billsAndPayments ?? []), { ...LOW_POINT, dueDate: inDays(10) }] }, previousUpdatedAt: data.lastUpdatedAt } });
    if (res.status() === 200) return;
    expect(res.status(), await res.text()).toBe(409);
  }
  throw new Error('could not seed the low point');
}

test('AT-403 a coming low below zero suggests a transfer; nothing moves until you save it', async ({ authedPage: page, user }) => {
  await seed(user);
  await seedLowPoint(user);
  const before = (await serverData(user)).transactions.length;
  await page.reload();
  await goTo(page, '/accounts/acc-checking');
  const tip = page.getByText(/keeps this account above zero/);
  await expect(tip).toBeVisible();
  await page.getByRole('button', { name: 'Set up transfer' }).click();
  const dialog = page.getByRole('dialog').last();
  await expect(dialog.getByLabel(/amount/i).first()).toHaveValue(/[1-9]/);
  await page.keyboard.press('Escape');
  expect((await serverData(user)).transactions.length).toBe(before);
});

test('AT-4xx Phase 4 screenshots', async ({ authedPage: page, user }) => {
  const dir = process.env.AT3_SHOTS;
  test.skip(!dir || (page.viewportSize()?.width ?? 0) < 1024, 'set AT3_SHOTS to a folder to capture screenshots');
  test.setTimeout(Number(process.env.AT3_SHOTS_TIMEOUT ?? 600_000));
  await seed(user);
  await seedLowPoint(user);
  const settle = () => page.waitForTimeout(700);
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const width of [375, 768, 1440]) {
      await page.setViewportSize({ width, height: width < 768 ? 812 : 900 });
      const shot = (name: string) => page.screenshot({ path: `${dir}/${name}-${width}-${scheme}.png` });
      await openDelete(page); await settle(); await shot('account-delete-preview');
      await page.keyboard.press('Escape'); await settle();
      await goTo(page, '/accounts');
      await page.getByRole('heading', { name: 'Closed with a balance' }).evaluate(el => el.scrollIntoView({ block: 'center' }));
      await settle(); await shot('accounts-closed-with-balance');
      await goTo(page, '/accounts?tab=accounts'); await page.getByText('Pending, not booked').first().waitFor(); await settle(); await shot('accounts-cash-pending');
      await goTo(page, '/accounts/qa-joint');
      await accountAction(page, /^edit$/i);
      await page.getByRole('dialog').getByLabel('Your share (%)').evaluate(el => el.scrollIntoView({ block: 'center' }));
      await settle(); await shot('account-form-counts-in');
      await page.keyboard.press('Escape'); await settle();
      await goTo(page, '/accounts/qa-old'); await page.getByText('Interest paid this year').first().waitFor(); await settle(); await shot('account-savings-workspace');
      await goTo(page, '/accounts/qa-joint'); await page.getByRole('tab', { name: 'Activity' }).click(); await page.getByText('QA unsorted').first().waitFor(); await page.getByRole('button', { name: 'Open in Ledger' }).evaluate(el => el.scrollIntoView({ block: 'center' })); await settle(); await shot('account-activity-ledger-link');
      await goTo(page, '/accounts/qa-old'); await accountAction(page, /^edit$/i); await page.getByRole('button', { name: 'Close account' }).first().click(); await page.getByLabel('Closed on', { exact: true }).last().waitFor(); await settle(); await shot('account-close-date');
      await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await settle();
      await goTo(page, '/accounts?tab=accounts'); await page.getByText('Free to use').first().waitFor(); await settle(); await shot('accounts-cash-free');
      await goTo(page, '/accounts/acc-checking'); await page.getByText(/keeps this account above zero/).evaluate(el => el.scrollIntoView({ block: 'center' })); await settle(); await shot('account-transfer-suggestion');
      await goTo(page, '/accounts/qa-joint'); await accountAction(page, /^review 1$/i); await page.getByLabel('Search the queue').waitFor(); await settle(); await shot('queue-from-account');
    }
  }
});
