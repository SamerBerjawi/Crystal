import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, BillPayment } from '../../types';
import { forecastFromData } from '../../utils/forecastModel';
import { makeConverter } from '../../utils/scheduleModel';

test('forecast events explain the FX basis, including an omitted movement', () => {
  const account: Account = { id: 'cash', name: 'Cash', currency: 'EUR', type: 'Checking', balance: 100 };
  const bill: BillPayment = { id: 'usd', status: 'unpaid', dueDate: '2026-12-10', description: 'Payment',
    currency: 'USD', amount: -80, accountId: 'cash', type: 'payment' };
  const today = new Date(2026, 11, 10);
  const projection = forecastFromData({ accounts: [account], transactions: [], recurring: [], overrides: [],
    bills: [bill, { ...bill, id: 'xof', currency: 'XOF' }] },
  [account], [], [], today, today, makeConverter('EUR', { EUR: 1, USD: 0.75 }));
  const usd = projection.events.find(event => event.native.currency === 'USD');
  const missing = projection.events.find(event => event.native.currency === 'XOF');
  assert.equal(usd?.amount, -60);
  assert.deepEqual(usd?.fx, [{ from: 'USD', to: 'EUR', rate: 0.75 }]);
  assert.equal(missing?.amount, 0);
  assert.deepEqual(missing?.fx, [{ from: 'XOF', to: 'EUR', rate: null }]);
});
