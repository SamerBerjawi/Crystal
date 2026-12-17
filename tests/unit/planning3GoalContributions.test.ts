import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, FinancialGoal, Transaction } from '../../types';
import { forecastFromData } from '../../utils/forecastModel';
import { goalContributionLedger, reconcileGoalProgress } from '../../utils/goalContributions';

const accounts: Account[] = [
  { id: 'cash', name: 'Cash', currency: 'EUR', type: 'Checking', balance: 500 },
  { id: 'reserve', name: 'Reserve', currency: 'EUR', type: 'Savings', balance: 0 },
];
const goal: FinancialGoal = {
  id: 'goal', name: 'Reserve', type: 'one-time', goalCategory: 'savings', transactionType: 'expense',
  currency: 'EUR', amount: 300, currentAmount: 100, paymentAccountId: 'cash', destinationAccountId: 'reserve', date: '2026-12-20',
  bookedContributions: [{ transactionId: 'in', manualOverlap: 40 }],
};
const incoming: Transaction = { id: 'in', accountId: 'reserve', date: '2026-12-10', description: 'Contribution',
  currency: 'EUR', type: 'income', amount: 60, category: 'Transfer', transferId: 'pair' };
const outgoing: Transaction = { ...incoming, id: 'out', accountId: 'cash', type: 'expense', amount: -60 };
const today = '2026-12-11';

test('a linked receipt contributes once and a reversal reopens its attributed manual progress', () => {
  const snapshot = goalContributionLedger(accounts, [incoming, outgoing], [], []);
  const result = reconcileGoalProgress([goal], snapshot, today).get(goal.id)!;
  assert.equal(result.manual, 60);
  assert.equal(result.linked, 60);
  assert.equal(result.total, 120);
  const reopened = reconcileGoalProgress([goal], goalContributionLedger(accounts, [{ ...incoming, isReversed: true }, outgoing], [], []), today).get(goal.id)!;
  assert.equal(reopened.total, 60);
  assert.equal(reopened.links[0].status, 'unavailable');
  assert.equal(goal.currentAmount, 100);
  assert.equal(incoming.amount, 60);
});

test('one transfer pair cannot credit multiple goals or a goal and an explicitly linked obligation', () => {
  const snapshot = goalContributionLedger(accounts, [incoming, outgoing], [], []);
  const duplicate = { ...goal, id: 'another', currentAmount: 0, bookedContributions: [{ transactionId: 'out', manualOverlap: 0 }] };
  const results = reconcileGoalProgress([goal, duplicate], snapshot, today);
  assert.equal(results.get(goal.id)?.linked, 0);
  assert.equal(results.get(duplicate.id)?.linked, 0);
  const claimed = goalContributionLedger(accounts, [incoming, outgoing], [{ linkedTransactionId: 'out' }], []);
  assert.equal(reconcileGoalProgress([goal], claimed, today).get(goal.id)?.linked, 0);
});

test('forecast projects only uncovered goal funding and preserves the booked transfer and manual baseline', () => {
  const projection = forecastFromData({
    accounts, transactions: [incoming, outgoing], recurring: [], overrides: [], bills: [],
  }, accounts, [goal], [goal.id], new Date(2026, 11, 11), new Date(2026, 11, 22), amount => amount);
  assert.equal(projection.events.length, 1);
  assert.equal(Math.abs(projection.events[0].native.amount), 180);
  assert.deepEqual(projection.events[0].legs, [{ accountId: 'cash', amount: -180 }, { accountId: 'reserve', amount: 180 }]);
  assert.equal(projection.days[0].total, projection.days.at(-1)?.total);
  assert.equal(goal.currentAmount, 100);
  assert.equal(incoming.amount, 60);
  assert.equal(outgoing.amount, -60);
});

test('automatic settlement ownership takes precedence over a goal link without changing the existing settlement', () => {
  const receipt: Transaction = { ...outgoing, transferId: undefined, description: 'Contribution' };
  const tracked: FinancialGoal = { ...goal, goalCategory: 'expense', destinationAccountId: undefined,
    bookedContributions: [{ transactionId: receipt.id, manualOverlap: 0 }] };
  const projection = forecastFromData({
    accounts, transactions: [receipt], recurring: [], overrides: [],
    bills: [{ id: 'bill', type: 'payment', description: 'Contribution', amount: -60, currency: 'EUR',
      dueDate: receipt.date, status: 'unpaid', accountId: 'cash' }],
  }, accounts, [tracked], [tracked.id], new Date(2026, 11, 11), new Date(2026, 11, 22), amount => amount);
  assert.ok(projection.goalReceiptClaims?.has(receipt.id));
  assert.deepEqual(projection.events.map(event => [event.kind, event.native.amount]), [['goal', -200]]);
});
