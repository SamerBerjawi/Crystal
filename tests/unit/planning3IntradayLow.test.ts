import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, BillPayment } from '../../types';
import { forecastFromData, horizonSummary } from '../../utils/forecastModel';

test('same-day income cannot hide a potential outflows-first shortfall', () => {
  const account: Account = { id: 'cash', name: 'Synthetic cash', type: 'Checking', currency: 'EUR', balance: 50 };
  const transaction = { id: 'payment', description: 'Payment', type: 'payment', amount: -80,
    status: 'unpaid', dueDate: '2026-12-10', currency: 'EUR', accountId: account.id } satisfies BillPayment;
  const income: BillPayment = { ...transaction, id: 'income', description: 'Income', type: 'deposit', amount: 100 };
  const today = new Date(2026, 11, 10);
  const projection = forecastFromData({
    accounts: [account], bills: [income, transaction], transactions: [], recurring: [], overrides: [],
  }, [account], [], [], today, today, amount => amount);
  const summary = horizonSummary(projection, 0);
  assert.equal(summary.end, 70);
  assert.deepEqual(summary.possibleIntradayLow, { date: '2026-12-10', value: -30 });
});
