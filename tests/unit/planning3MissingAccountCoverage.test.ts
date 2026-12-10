import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, BillPayment } from '../../types';
import { forecastFromData } from '../../utils/forecastModel';

test('a missing scheduled payment account is reported apart from a known excluded account', () => {
  const account: Account = { id: 'cash', name: 'Cash', currency: 'EUR', type: 'Checking', balance: 100 };
  const outside: Account = { ...account, id: 'outside' };
  const payment: BillPayment = { id: 'payment', accountId: 'missing', description: 'Payment', currency: 'EUR',
    type: 'payment', status: 'unpaid', amount: -80, dueDate: '2026-12-10' };
  const today = new Date(2026, 11, 10);
  const projection = forecastFromData({ accounts: [account, outside], transactions: [], recurring: [], overrides: [],
    bills: [payment, { ...payment, id: 'other', accountId: 'outside' }] }, [account], [], [],
  today, today, amount => amount);
  assert.deepEqual(projection.missingCommitmentAccountIds, ['missing']);
  assert.equal(projection.days[0].cash, 100);
});
