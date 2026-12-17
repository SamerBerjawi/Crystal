import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, BillPayment, Transaction } from '../../types';
import { forecastFromData } from '../../utils/forecastModel';

test('pending ledger evidence stays separate from cash and a linked commitment', () => {
  const account: Account = { id: 'cash', name: 'Cash', currency: 'EUR', type: 'Checking', balance: 100 };
  const pending: Transaction = { id: 'auth', date: '2026-12-09', amount: -30, currency: 'EUR',
    accountId: 'cash', type: 'expense', description: 'Pending debit', category: 'Other', isPending: true };
  const bill: BillPayment = { id: 'bill', status: 'unpaid', dueDate: '2026-12-10', description: 'Open bill',
    currency: 'EUR', amount: -30, accountId: 'cash', type: 'payment', linkedTransactionId: pending.id };
  const today = new Date(2026, 11, 10);
  const transactions = [pending, { ...pending, id: 'other', accountId: 'outside' },
    { ...pending, id: 'later', date: '2026-12-11' }, { ...pending, id: 'void', isReversed: true }];
  const projection = forecastFromData({ accounts: [account], transactions, recurring: [], overrides: [], bills: [bill] },
    [account], [], [], today, today, amount => amount);
  assert.deepEqual(projection.pendingLedger?.map(row => row.id), ['auth']);
  assert.deepEqual(projection.events.map(event => [event.kind, event.amount]), [['bill', -30]]);
  assert.equal(projection.start, 100);
  assert.equal(projection.days[0].cash, 70);
});
