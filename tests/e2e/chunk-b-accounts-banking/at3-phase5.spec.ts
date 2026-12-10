/**
 * Accounts & Transactions 3.0 Phase 5 on a real backend, synthetic data only.
 * - AT-501/503: the card page shows holds apart, explains spending versus paying the card, and changes the expected
 *   payment through Planning's forecast-only override (never the statement or the Ledger).
 * - AT-505/506: a lender schedule pasted with decimal commas becomes exact per-installment edits; paid ones are kept.
 */
import { test, expect, goTo, serverData, waitForSave } from '../fixtures/test';

type User = Parameters<typeof serverData>[0];

const inDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

const ACCOUNTS = () => [
  { id: 'qa-cc5', name: 'QA Travel Card', type: 'Credit Card', balance: -300, currency: 'EUR', statementStartDate: 1, paymentDate: 25, settlementAccountId: 'acc-checking', creditLimit: 2000 },
  { id: 'qa-loan5', name: 'QA Mortgage', type: 'Loan', balance: -120000, currency: 'EUR', principalAmount: 120000, interestRate: 3.6, duration: 120, loanStartDate: inDays(-1), monthlyPayment: 1192.34, linkedAccountId: 'acc-checking' },
];
const TRANSACTIONS = () => [
  { id: 'qa-cc5-buy', accountId: 'qa-cc5', date: inDays(-3), description: 'QA flights', amount: -300, currency: 'EUR', type: 'expense', category: 'Travel' },
  { id: 'qa-cc5-hold', accountId: 'qa-cc5', date: inDays(-1), description: 'QA hotel hold', amount: -80, currency: 'EUR', type: 'expense', category: 'Travel', isPending: true },
];

async function seed(user: User) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const data = await serverData(user);
    const res = await user.api.post('/api/data', { data: { partial: true, data: { accounts: [...data.accounts, ...ACCOUNTS()], transactions: [...data.transactions, ...TRANSACTIONS()] }, previousUpdatedAt: data.lastUpdatedAt } });
    if (res.status() === 200) return;
    expect(res.status(), await res.text()).toBe(409);
  }
  throw new Error('could not seed');
}

const cardOverrides = async (user: User) =>
  ((await serverData(user)).recurringTransactionOverrides ?? []).filter((o: { recurringTransactionId: string }) => o.recurringTransactionId.startsWith('cc-pmt-qa-cc5-'));

test('AT-501/503 card: holds apart, spending vs paying explained, expected payment left out and restored via Planning overrides', async ({ authedPage: page, user }) => {
  await seed(user);
  await goTo(page, '/accounts/qa-cc5');
  await expect(page.getByText(/€80\.00\s*pending, not booked/).first()).toBeVisible();
  await expect(page.getByText(/never counted as spending again/)).toBeVisible();
  const transactionsBefore = (await serverData(user)).transactions.length;

  await page.getByRole('button', { name: 'Change expected payment' }).click();
  const dialog = page.getByRole('dialog').last();
  let saved = waitForSave(page);
  await dialog.getByRole('button', { name: /leave out of/i }).click();
  expect((await saved).status()).toBe(200);
  await expect.poll(async () => (await cardOverrides(user)).map((o: { suppressed?: boolean }) => !!o.suppressed)).toEqual([true]);
  await expect(page.getByText('Left out of your forecast')).toBeVisible();

  await page.getByRole('button', { name: 'Change expected payment' }).click();
  saved = waitForSave(page);
  await page.getByRole('dialog').last().getByRole('button', { name: 'Restore to forecast' }).click();
  expect((await saved).status()).toBe(200);
  await expect.poll(async () => (await cardOverrides(user)).length).toBe(0);
  expect((await serverData(user)).transactions.length, 'the Ledger is never touched').toBe(transactionsBefore);
});

test('AT-506 a lender schedule with decimal commas becomes exact edits of those payments only', async ({ authedPage: page, user }) => {
  await seed(user);
  await goTo(page, '/accounts/qa-loan5');
  await page.getByRole('tab', { name: 'Payment plan' }).click();
  await page.getByRole('button', { name: 'Import or paste' }).click();
  const dialog = page.getByRole('dialog').last();
  await dialog.getByLabel('Payments').fill('No;Total;Principal\n2;1 650,00;1 151,35\n3;1 650,00;1 152,10;oops\n999;10,00;5,00');
  await expect(dialog.getByText(/interest not in the file/).first()).toBeVisible();
  await expect(dialog.getByText(/payment 999 is not in this loan's schedule/)).toBeVisible();
  const saved = waitForSave(page);
  await dialog.getByRole('button', { name: /^Apply 2, skip 1$/ }).click();
  expect((await saved).status()).toBe(200);
  await expect.poll(async () => (await serverData(user)).loanPaymentOverrides?.['qa-loan5']).toEqual({
    2: { totalPayment: 1650, principal: 1151.35 },
    3: { totalPayment: 1650, principal: 1152.1 },
  });
});

test('AT-5xx Phase 5 screenshots', async ({ authedPage: page, user }) => {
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
      await goTo(page, '/accounts/qa-cc5'); await page.getByRole('button', { name: 'Change expected payment' }).evaluate(el => el.scrollIntoView({ block: 'center' })); await settle(); await shot('card-expected-payment');
      await page.getByRole('button', { name: 'Change expected payment' }).click(); await settle(); await shot('card-change-payment');
      await page.keyboard.press('Escape'); await settle();
      await goTo(page, '/accounts/qa-loan5'); await page.getByRole('tab', { name: 'Payment plan' }).click(); await page.getByRole('button', { name: 'Import or paste' }).click();
      await page.getByRole('dialog').last().getByLabel('Payments').fill('No;Total;Principal;Interest;Fees\n1;1 660,00;1 151,35;498,65;10,00\n2;1 650,00;1 152,10\n99;1;1;1;');
      await settle(); await shot('loan-import-preview');
      await page.keyboard.press('Escape'); await settle();
    }
  }
});
