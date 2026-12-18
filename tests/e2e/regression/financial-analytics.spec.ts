import { readFile } from 'node:fs/promises';
import { test, expect, goTo, navigate, serverData, watch } from '../fixtures/test';

test('persisted mortgage split reaches the exported report after reload', async ({ authedPage: page, user }) => {
  await page.clock.setFixedTime(new Date('2026-03-04T12:00:00Z'));
  const base = { date: '2026-03-03', currency: 'EUR', accountId: 'acc-checking', description: 'QA analytics', category: 'Shopping' };
  const transactions = [
    { ...base, id: 'salary', type: 'income', amount: 5000, category: 'Salary' },
    { ...base, id: 'purchase', type: 'expense', amount: -2000 },
    { ...base, id: 'cashleg', type: 'expense', amount: -1200, transferId: 'mortgage-pair' },
    { ...base, id: 'loanleg', accountId: 'acc-mortgage', type: 'income', amount: 1200, transferId: 'mortgage-pair', principalAmount: 750, interestAmount: 450 },
  ];
  const response = await user.api.post('/api/data', { data: { partial: true, data: { transactions } } });
  expect(response.status(), await response.text()).toBe(200);
  await goTo(page, '/reports');
  await page.reload();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const csv = await readFile((await (await download).path())!, 'utf8');
  expect(csv).toContain(',2450.00,5000.00,51.0,2');
  expect(csv).toContain('Interest and fees,-450,EUR,450.00');
  const cashTile = page.getByRole('navigation', { name: 'Reports' }).getByRole('button', { name: /^Cash flow/ });
  await expect(cashTile).toContainText(/1[, .]?800/);
  const persisted = await serverData(user);
  expect(persisted.transactions.find((t: { id: string }) => t.id === 'loanleg')).toMatchObject({ principalAmount: 750, interestAmount: 450 });
  const currencyChange = await user.api.post('/api/data', { data: { partial: true, data: {
    preferences: { ...persisted.preferences, currency: 'USD', manualRates: { USD: 0.5 }, conversionRates: { EUR: 1, USD: 0.5 } },
  } } });
  expect(currencyChange.status(), await currencyChange.text()).toBe(200);
  await page.reload();
  const usdDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const usd = await readFile((await (await usdDownload).path())!, 'utf8');
  expect(usd).toContain('Total Spend (USD)');
  expect(usd).toContain(',4900.00,10000.00,51.0,2');
  expect(usd).toContain('Interest and fees,-450,EUR,900.00');
  await expect(cashTile).toContainText(/3[, .]?600/);

});

test('analytics tabs and seeded account details survive navigation', async ({ authedPage: page, user }) => {
  test.setTimeout(120000);
  const errors = watch(page);
  const paths = [
    ...['summary', 'upcoming', 'spending', 'wealth'].map(tab => '/?tab=' + tab),
    ...['all', 'cash', 'cards', 'loans', 'assets'].map(tab => '/accounts?tab=' + tab),
    ...['portfolio', 'holdings', 'performance', 'activity'].map(tab => '/investments?tab=' + tab),
    '/weekly', '/trips', '/wrapped', '/tax-pack', '/invoices',
  ];
  const data = await serverData(user);
  for (const path of paths) {
    await navigate(page, path);
    await expect(page.locator('main')).not.toContainText('Something went wrong');
    expect(new URL(page.url()).pathname).toBe(path.split('?')[0]);
  }
  for (const account of data.accounts) {
    await navigate(page, '/accounts/' + account.id);
    await expect(page.locator('main')).toContainText(account.name);
  }
  expect(errors.consoleErrors.filter(error => error.startsWith('pageerror:'))).toEqual([]);
});
