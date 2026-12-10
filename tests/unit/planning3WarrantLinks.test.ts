import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, Transaction, Warrant } from '../../types';
import { applyWarrantTaxBillUpdate, reconcileLinkedObligationsOnTxChange, warrantTaxBills } from '../../utils/forecastModel';
import { billLinkIds } from '../../utils/scheduleModel';

test('a warrant payment retains both receipts and reopens only the deleted payment amount', () => {
  const account = { id: 'bank', name: 'Synthetic Bank', type: 'Checking', currency: 'EUR', balance: 0 } as Account;
  const warrant = { id: 'grant', name: 'Synthetic grant', isin: 'SAMPLE', taxAccountId: 'bank', taxPayments: [
    { id: 'tax', label: 'Tax', percentage: 100, amount: 100, currency: 'EUR', dueDate: '2026-01-19',
      status: 'partial', paidAmount: 40, linkedTransactionId: 'first' },
  ] } as Warrant;
  const [bill] = warrantTaxBills([warrant], [], [account]);
  const settled = applyWarrantTaxBillUpdate([warrant], { ...bill, status: 'paid', linkedTransactionIds: ['second'] });
  assert.deepEqual(billLinkIds(warrantTaxBills(settled, [], [account])[0]), ['first', 'second']);
  const first = { id: 'first', date: '2026-01-18', type: 'expense', amount: -40, accountId: 'bank', currency: 'EUR' } as Transaction;
  const updated = reconcileLinkedObligationsOnTxChange([], settled, [first], ['second'], [account], new Date(2026, 0, 20));
  const [term] = updated.warrants[0].taxPayments!;
  assert.equal(term.status, 'partial');
  assert.equal(term.paidAmount, 40);
  assert.equal(term.reopeningReason, 'deleted');
  assert.deepEqual(billLinkIds(term), ['first']);
});
