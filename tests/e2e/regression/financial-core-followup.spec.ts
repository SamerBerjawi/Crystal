import { test, expect, goTo, serverData } from '../fixtures/test';
test('saved loan split, FX transfer, future bill link and unmatched warrant survive Calendar reload', async ({ emptyUser, browser }) => {
  const cash = { id: 'cash', name: 'Cash', currency: 'EUR', type: 'Checking', balance: 4100, isPrimary: true };
  const usd = { ...cash, id: 'usd', name: 'Dollars', currency: 'USD', balance: 110, isPrimary: false };
  const loan = { ...cash, id: 'loan', name: 'Mortgage', type: 'Loan', balance: -100000, linkedAccountId: 'cash',
    principalAmount: 100000, duration: 120, interestRate: 5.4, monthlyPayment: 1200, loanStartDate: '2026-11-04' };
  const tx = { id: 'pay', description: 'Payment', category: 'Transfer', type: 'expense', currency: 'EUR', amount: -500, accountId: 'cash', date: '2026-12-03' };
  const bill = { id: 'bill', type: 'payment', description: 'Linked invoice', currency: 'EUR', amount: -500,
    accountId: 'cash', dueDate: '2026-12-02', status: 'unpaid', linkedTransactionId: 'pay' };
  const snapshot = {
    accounts: [cash, usd, loan],
    transactions: [tx, { ...tx, id: 'out', amount: -400, transferId: 'mort' },
      { ...tx, id: 'in', type: 'income', amount: 400, accountId: 'loan', transferId: 'mort', principalAmount: 0, interestAmount: 400, loanInstallmentNumber: 1 },
      { ...tx, id: 'fx-out', date: '2026-12-01', amount: -100, transferId: 'fx' },
      { ...tx, id: 'fx-in', date: '2026-12-02', amount: 110, type: 'income', accountId: 'usd', currency: 'USD', transferId: 'fx' }],
    billsAndPayments: [bill,
      { ...bill, id: 'fx-bill', type: 'transfer', currency: 'USD', amount: -110, toAccountId: 'usd', linkedTransactionId: 'fx-out' },
      { ...bill, id: 'bill-tax-w-legacy', description: 'Legacy tax installment', amount: -1500, dueDate: '2026-12-07', linkedTransactionId: undefined, warrantId: 'w' }],
    warrants: [{ id: 'w', name: 'Grant', isin: 'TEST', quantity: 1, grantPrice: 1, grantDate: '2026-01-01', taxPayments: [] }],
    preferences: { currency: 'EUR', onboardingCompleted: true }, lastUpdatedAt: '2026-12-01 09:00:00',
  };
  const save = await emptyUser.api.post('/api/data', { data: snapshot });
  expect(save.status(), await save.text()).toBe(200);
  const context = await browser.newContext({ storageState: await emptyUser.api.storageState() });
  try {
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date(2026, 11, 2, 12));
    await goTo(page, '/schedule');
    await page.reload();
    await page.getByRole('button', { name: /^upcoming$/i }).click();
    await expect(page.locator('main')).toContainText('Legacy tax installment');
    await expect(page.locator('main')).toContainText('Linked invoice');
    const saved = await serverData(emptyUser);
    expect(saved.transactions).toMatchObject(snapshot.transactions);
    expect(saved.billsAndPayments).toMatchObject(snapshot.billsAndPayments.map(b => JSON.parse(JSON.stringify(b))));
    expect(saved.warrants).toEqual(snapshot.warrants);
  } finally {
    await context.close();
  }
});
