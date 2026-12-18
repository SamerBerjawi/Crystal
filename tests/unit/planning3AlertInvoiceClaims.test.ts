import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { DEFAULT_RULES, evaluateAlerts } = createRequire(import.meta.url)('../../server/src/alertRules') as typeof import('../../server/src/alertRules');

test('alerts do not reuse an invoice installment receipt to settle ordinary scheduled income', () => {
  const account = { id: 'cash', name: 'Cash', type: 'Checking', currency: 'EUR', balance: 0 };
  const date = '2026-12-10';
  const recurring = { id: 'income', type: 'income', accountId: account.id, frequency: 'monthly', amount: 50,
    currency: 'EUR', startDate: date, nextDueDate: date, description: 'Synthetic payer', weekendAdjustment: 'on' };
  const receipt = { id: 'receipt', accountId: account.id, date, currency: 'EUR', type: 'income',
    amount: 50, description: 'Synthetic payer' };
  const bill = { id: 'bill', status: 'unpaid', type: 'payment', accountId: account.id,
    amount: -40, currency: 'EUR', dueDate: '2026-12-11', description: 'Synthetic bill' };
  const linkedInvoice = { id: 'invoice', paymentTerms: [{ id: 'term', linkedTransactionIds: [receipt.id] }] };
  const alerts = (invoices: typeof linkedInvoice[]) => evaluateAlerts({ accounts: [account], recurringTransactions: [recurring],
    billsAndPayments: [bill], transactions: [receipt], invoices },
  { ...DEFAULT_RULES, lowBalanceFloor: 0, lowBalanceDays: 7 }, new Date(2026, 11, 10)).filter(alert => alert.kind === 'lowBalance');
  assert.equal(alerts([]).length, 1);
  assert.equal(alerts([linkedInvoice]).length, 0);
});
