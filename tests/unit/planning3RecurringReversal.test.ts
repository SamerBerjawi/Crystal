import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, RecurringTransaction, Transaction } from '../../types';
import { describeOccurrence } from '../../utils/eventDetail';
import { buildOccurrences } from '../../utils/scheduleModel';

test('a reversed explicit recurring payment explains the open occurrence without changing its remaining amount', () => {
  const account: Account = { id: 'cash', name: 'Cash', currency: 'EUR', type: 'Checking', balance: 100 };
  const recurring: RecurringTransaction = { id: 'rent', accountId: account.id, description: 'Rent', type: 'expense',
    amount: 40, currency: 'EUR', frequency: 'monthly', startDate: '2026-12-10', nextDueDate: '2026-12-10', weekendAdjustment: 'on' };
  const tx: Transaction = { id: 'reversed', accountId: account.id, description: 'Rent', type: 'expense', amount: -40,
    currency: 'EUR', category: 'Housing', date: '2026-12-10', isReversed: true,
    recurringSourceId: recurring.id, recurringOccurrenceDate: recurring.nextDueDate };
  const today = new Date(2026, 11, 10);
  const [occurrence] = buildOccurrences({ accounts: [account], recurring: [recurring], transactions: [tx],
    overrides: [], bills: [], from: today, to: today, today });
  assert.equal(occurrence.amount, 40);
  assert.equal(describeOccurrence(occurrence).reopeningReason, 'A linked payment was reversed.');
});
