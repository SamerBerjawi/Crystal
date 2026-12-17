import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, Transaction } from '../../types';
import { parseLocalDate, setMainCurrency } from '../../utils';
import { forecastFromData } from '../../utils/forecastModel';
import { makeConverter } from '../../utils/scheduleModel';
import { dataQualityIssues } from '../../utils/dataQuality';

/* A&T 3.0 Phase 8: AT-801 (budgets stay out of the forecast) and AT-802 (Data checks). */

const today = parseLocalDate('2026-12-10');
const cash: Account = { id: 'cash', name: 'Cash', currency: 'EUR', type: 'Checking', balance: 3000 };
const tx = (over: Partial<Transaction>): Transaction => ({ id: 't', accountId: 'cash', date: '2026-12-01', description: 'x', amount: -10, category: 'Groceries', type: 'expense', currency: 'EUR', ...over });

test('AT-801 a budget never creates a forecast movement', () => {
  const convert = makeConverter('EUR', { EUR: 1 });
  const base = { recurring: [], overrides: [], bills: [], accounts: [cash], transactions: [] };
  const withBudget = { ...base, budgets: [{ id: 'b', categoryName: 'Groceries', amount: 600, period: 'monthly', currency: 'EUR' }] } as never;
  const end = parseLocalDate('2027-03-10');
  const plain = forecastFromData(base, [cash], [], [], today, end, convert);
  const budgeted = forecastFromData(withBudget, [cash], [], [], today, end, convert);
  assert.deepEqual(budgeted.events, plain.events);
  assert.deepEqual(budgeted.days.at(-1), plain.days.at(-1));
  assert.equal(plain.events.length, 0);
});

test('AT-802 structural problems are listed; a bank-versus-Crystal balance difference is not', () => {
  setMainCurrency('EUR');
  const loan: Account = { id: 'loan', name: 'Car loan', type: 'Loan', balance: -9000, currency: 'EUR', principalAmount: 12000 };
  const house: Account = { id: 'house', name: 'Flat', type: 'Property', balance: 200000, currency: 'EUR', purchaseDate: '2020-05-01' };
  const fresh: Account = { id: 'fresh', name: 'Van', type: 'Vehicle', balance: 9000, currency: 'EUR', priceHistory: [{ date: '2026-10-01', price: 9000 }] } as Account;
  const companyCar: Account = { id: 'cc', name: 'Company car', type: 'Vehicle', balance: 30000, currency: 'EUR', ownership: 'Company' };
  const data = {
    accounts: [cash, loan, house, fresh, companyCar, { ...cash, id: 'jpy', name: 'Yen', currency: 'XTS' } as Account],
    transactions: [
      tx({ id: 'ok' }),
      tx({ id: 'nocat', category: '' }),
      tx({ id: 'pendingnocat', category: '', isPending: true }),
      tx({ id: 'ghost', accountId: 'gone' }),
      tx({ id: 'half', transferId: 'tr1', category: 'Transfer' }),
    ],
    enableBankingConnections: [
      { id: 'c1', applicationId: 'a', countryCode: 'BE', status: 'ready', selectedBank: 'QA Bank', accounts: [], lastSyncedAt: '2026-11-20T08:00:00Z' },
      { id: 'c2', applicationId: 'a', countryCode: 'BE', status: 'requires_update', selectedBank: 'QA Other', accounts: [] },
      { id: 'c3', applicationId: 'a', countryCode: 'BE', status: 'ready', selectedBank: 'QA Fresh', accounts: [{ balance: 1, bankName: 'x', currency: 'EUR', id: 'e', name: 'e' }], lastSyncedAt: '2026-12-09T08:00:00Z' },
    ],
  } as never;
  const issues = dataQualityIssues(data, today, { EUR: 1 });
  const kinds = issues.map(issue => `${issue.kind}:${issue.accountId ?? issue.title}`).sort();
  assert.deepEqual(kinds, [
    'broken_link:Transaction on an account that no longer exists',
    'broken_link:Transfer with a missing or extra side',
    'incomplete_loan:loan',
    'missing_rate:No exchange rate for XTS',
    'old_valuation:house',
    'stale_connection:QA Bank has not synced since 2026-11-20',
    'stale_connection:QA Other needs to be renewed',
    'uncategorized:1 transaction has no category',
  ]);
  assert.match(issues.find(issue => issue.kind === 'incomplete_loan')!.detail, /interest rate, term, start date/);
  assert.ok(issues.every(issue => !/reconcil|discrepanc|bank balance/i.test(`${issue.title} ${issue.detail}`)));
  // Same evidence, same ids, so a dismissal holds across reloads.
  assert.deepEqual(dataQualityIssues(data, today, { EUR: 1 }).map(issue => issue.id), issues.map(issue => issue.id));
});
