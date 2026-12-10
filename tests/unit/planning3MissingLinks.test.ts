import test from 'node:test';
import assert from 'node:assert/strict';
import type { BillPayment, Transaction } from '../../types';
import { emptyFinancialData } from '../../demoData';
import { applySafeRemediations, diagnoseFinancialData } from '../../utils/dataRemediation';
import { describeOccurrence } from '../../utils/eventDetail';
import { buildOccurrences } from '../../utils/scheduleModel';

test('P2-03 a missing secondary payment is visible for review and the valid link is preserved', () => {
  const valid: Transaction = {
    id: 'valid', accountId: 'checking', description: 'Sample payment', date: '2026-12-10', type: 'expense',
    amount: -40, currency: 'EUR', category: 'Bills',
  };
  const bill: BillPayment = {
    id: 'bill', description: 'Sample bill', dueDate: '2026-12-11', type: 'payment', accountId: 'checking', amount: -100,
    currency: 'EUR', status: 'partial', paidAmount: 40, linkedTransactionId: valid.id, linkedTransactionIds: ['missing'],
  };
  const data = {
    ...emptyFinancialData,
    accounts: [{ id: 'checking', name: 'Checking', type: 'Checking' as const, balance: 0, currency: 'EUR' }],
    transactions: [valid], billsAndPayments: [bill],
  };
  const today = new Date(2026, 11, 10);
  const finding = diagnoseFinancialData(data, today).findings.find(item => item.kind === 'orphaned_bill_transaction_link');
  assert.equal(finding?.classification, 'manual_review');
  assert.deepEqual(finding?.entityIds, [bill.id, 'missing']);
  assert.deepEqual(applySafeRemediations(data, { referenceDate: today }).data.billsAndPayments, [bill]);
  const occurrence = buildOccurrences({
    recurring: [], overrides: [], accounts: data.accounts, transactions: [valid], bills: [bill], today, from: today, to: new Date(2026, 11, 30),
  })[0];
  const detail = describeOccurrence(occurrence, id => id === valid.id ? valid.date : undefined);
  assert.equal(detail.missingPaymentCount, 1);
  assert.equal(detail.paidAmount, 40);
});
