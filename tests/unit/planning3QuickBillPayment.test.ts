import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, BillPayment, Transaction } from '../../types';
import { planQuickBillPayment } from '../../utils/manualMatch';

test('paying a partial bill books only uncovered cash and preserves the earlier ledger link and due date', () => {
  const account = { id: 'bank', name: 'Synthetic Bank', type: 'Checking', currency: 'EUR', balance: 0 } as Account;
  const bill: BillPayment = { id: 'bill', status: 'partial', paidAmount: 40, linkedTransactionId: 'earlier',
    dueDate: '2026-01-19', accountId: account.id, description: 'Synthetic bill', type: 'payment', amount: -100, currency: 'EUR' };
  const earlier = { id: 'earlier', date: '2026-01-19', type: 'expense', amount: -40, accountId: account.id, currency: 'EUR' } as Transaction;
  const date = '2026-01-20';
  const plan = planQuickBillPayment(bill, account, [earlier], [account], 'final', date);
  assert.equal(plan.ok, true);
  if (!plan.ok) return;
  assert.equal(plan.transaction.amount, -60);
  assert.equal(plan.bill.dueDate, bill.dueDate);
  assert.equal(plan.bill.linkedTransactionId, 'earlier');
  assert.deepEqual(plan.bill.linkedTransactionIds, ['final']);
  assert.equal(plan.bill.status, 'paid');
  assert.equal(planQuickBillPayment(plan.bill, account, [earlier, plan.transaction], [account], 'duplicate', date).ok, false);
});
