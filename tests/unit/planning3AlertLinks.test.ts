import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { DEFAULT_RULES, evaluateAlerts } = createRequire(import.meta.url)('../../server/src/alertRules') as typeof import('../../server/src/alertRules');

test('P2-03 low-balance alerts read all payment links and count duplicates once', () => {
  const account = { id: 'check', name: 'Checking', type: 'Checking', balance: 95, currency: 'EUR' };
  const bill = { id: 'insurance', description: 'Insurance', status: 'paid', type: 'payment', accountId: account.id, currency: 'EUR', dueDate: '2026-12-11', amount: -100, linkedTransactionId: 'p40', linkedTransactionIds: ['p60', 'p40'] };
  const payment = (id: string, amount: number) => ({ id, amount, accountId: account.id, type: 'expense', description: 'Insurance', currency: 'EUR', date: '2026-12-10' });
  const alerts = (second: number) => evaluateAlerts(
    { accounts: [account], transactions: [payment('p40', -40), payment('p60', -second)], billsAndPayments: [bill] },
    { ...DEFAULT_RULES, lowBalanceFloor: 80, lowBalanceDays: 7 }, new Date(2026, 11, 10),
  ).filter(alert => alert.kind === 'lowBalance');
  assert.equal(alerts(60).length, 0);
  assert.equal(alerts(20).length, 1);
});
