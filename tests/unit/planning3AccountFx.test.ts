import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, BillPayment } from '../../types';
import { computeOperatingAccountMetrics } from '../../utils/accountDetailModel';

test('account liquidity reports an unavailable rate for its scheduled payment', () => {
  const account: Account = { id: 'cash', name: 'Cash', currency: 'EUR', type: 'Checking', balance: 100 };
  const outside: Account = { ...account, id: 'outside' };
  const bill: BillPayment = { id: 'payment', accountId: account.id, description: 'Payment', currency: 'XOF',
    type: 'payment', status: 'unpaid', amount: -80, dueDate: '2026-12-10' };
  const metrics = computeOperatingAccountMetrics(account, [account, outside], [], {
    referenceDate: new Date(2026, 11, 10), conversionRates: { EUR: 1 },
    billsAndPayments: [bill, { ...bill, id: 'other', accountId: outside.id, currency: 'XPF' }],
  });
  assert.deepEqual(metrics.missingForecastRates, ['XOF']);
  assert.equal(metrics.realTodayBalance, 100);
});
