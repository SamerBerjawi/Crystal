import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, RecurringTransaction, Transaction } from '../../types';
import { rememberDeletedRecurringReceipts } from '../../utils/recurringEvidence';
import { buildOccurrences, moveFuture } from '../../utils/scheduleModel';

test('a deleted booked receipt explains its occurrence and Undo clears the explanation', () => {
  const account: Account = { id: 'cash', name: 'Cash', currency: 'EUR', type: 'Checking', balance: 100 };
  const rent: RecurringTransaction = { id:'rent', type:'expense', description:'Rent', amount:40, accountId:'cash',
    currency:'EUR', frequency:'monthly', startDate:'2026-12-11', nextDueDate:'2026-12-11', weekendAdjustment:'on' };
  const tx: Transaction = { id:'paid', type:'expense', description:'Rent', accountId:'cash', amount:-20,
    currency:'EUR', date:'2026-12-11', category:'Housing', recurringSourceId:'rent', recurringOccurrenceDate:'2026-12-11' };
  const today = new Date(2026, 11, 11);
  const input = { recurring:[rent], accounts:[account], overrides:[], bills:[], transactions:[], from:today, to:today, today };
  const recurring = rememberDeletedRecurringReceipts([rent], [tx], '2026-12-11');
  assert.equal(buildOccurrences({...input, recurring})[0].reopeningReason, 'deleted');
  const [restored] = buildOccurrences({...input, recurring, transactions:[tx]});
  assert.equal(restored.reopeningReason, undefined);
  assert.equal(restored.amount,20);
  assert.equal(moveFuture(recurring[0], '2026-12-11', '2026-12-12').started.deletedReceiptIds, undefined);
});
