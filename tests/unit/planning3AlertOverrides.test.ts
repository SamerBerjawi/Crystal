import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { forecastFromData } from '../../utils/forecastModel';
import type { Account, BillPayment, RecurringTransaction } from '../../types';
const { DEFAULT_RULES, evaluateAlerts } = createRequire(import.meta.url)('../../server/src/alertRules') as typeof import('../../server/src/alertRules');

test('alerts omit a suppressed bill and a skipped recurring payment just as the cash projection does', () => {
  const account: Account = { id: 'cash', name: 'Cash', type: 'Checking', currency: 'EUR', balance: 50 };
  const date = '2026-12-10';
  const today = new Date(2026, 11, 10);
  const bill: BillPayment = { id: 'bill', status: 'unpaid', type: 'payment', accountId: account.id,
    amount: -80, currency: 'EUR', dueDate: date, description: 'One-time' };
  const recurring: RecurringTransaction = { id: 'recurring', type: 'expense', accountId: account.id, frequency: 'monthly',
    amount: 80, currency: 'EUR', startDate: date, nextDueDate: date, description: 'Recurring', weekendAdjustment: 'on' };
  const overrides = [{ recurringTransactionId: bill.id, originalDate: date, suppressed: true },
    { recurringTransactionId: recurring.id, originalDate: date, isSkipped: true }];
  const current = forecastFromData({ accounts: [account], recurring: [recurring], bills: [bill], overrides, transactions: [] },
    [account], [], [], today, today, amount => amount);
  assert.equal(current.days[0].cash, 50);
  const alertCount = (recurringTransactionOverrides: typeof overrides) => evaluateAlerts({ accounts: [account],
    recurringTransactions: [recurring], billsAndPayments: [bill], recurringTransactionOverrides },
  { ...DEFAULT_RULES, lowBalanceFloor: 0, lowBalanceDays: 7 }, today).filter(alert => alert.kind === 'lowBalance').length;
  assert.equal(alertCount([]), 1);
  assert.equal(alertCount(overrides), 0);
});
