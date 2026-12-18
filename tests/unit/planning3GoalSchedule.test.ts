import test from 'node:test';
import assert from 'node:assert/strict';
import type { FinancialGoal } from '../../types';
import { goalMovements, projectBalances } from '../../utils/forecastModel';

const goal: FinancialGoal = {
  id: 'goal / a', name: 'Reserve', type: 'one-time', transactionType: 'expense',
  currency: 'EUR', amount: 150, currentAmount: 0, date: '2026-12-10',
};

test('a remaining overdue target keeps its source date and identity after a target-date edit', () => {
  const today = new Date(2026, 11, 11);
  const end = new Date(2027, 0, 1);
  const [overdue] = goalMovements(goal, today, end);
  const [rescheduled] = goalMovements({ ...goal, date: '2026-12-20' }, today, end);
  assert.equal(overdue.date, '2026-12-10');
  assert.equal(overdue.amount, 150);
  assert.equal(overdue.id, rescheduled.id);
});

test('a goal date and decimal amount override keep the original ID and leave the source intact', () => {
  const today = new Date(2026, 11, 11);
  const end = new Date(2027, 0, 1);
  const source = { ...goal, date: '2026-12-20' };
  const [original] = goalMovements(source, today, end);
  const overrides = [{ recurringTransactionId: 'goal:goal%20%2F%20a:target', originalDate: '1970-01-01',
    date: '2026-12-23', amount: 125.55 }];
  const [edited] = goalMovements({ ...source, date: '2026-12-21' }, today, end, overrides);
  assert.equal(edited.id, original.id);
  assert.equal(edited.date, '2026-12-23');
  assert.equal(edited.amount, 125.55);
  assert.equal(edited.sourceDate, '2026-12-21');
  assert.equal(edited.sourceAmount, 150);
  const [excluded] = goalMovements(source, today, end, [{ ...overrides[0], suppressed: true }]);
  assert.equal(excluded.excluded, true);
  assert.equal(goalMovements(source, today, end)[0].amount, 150);
});

test('a previously deferred contribution survives a day change and preserves transfer neutrality', () => {
  const savings: FinancialGoal = { ...goal, type: 'recurring', date: undefined, amount: 50, goalCategory: 'savings',
    startDate: '2026-12-10', frequency: 'weekly', monthlyContribution: 50,
    paymentAccountId: 'cash', destinationAccountId: 'save' };
  const day = new Date(2026, 11, 12);
  const end = new Date(2026, 11, 28);
  const first = goalMovements(savings, new Date(2026, 11, 10), end)[0];
  const projection = projectBalances({
    accounts: [{ id: 'cash', name: 'Cash', currency: 'EUR', type: 'Checking', balance: 100 },
      { id: 'save', name: 'Savings', currency: 'EUR', type: 'Savings', balance: 0 }],
    startBalances: { cash: 100, save: 0 }, today: day, end, occurrences: [], goals: [savings], activeGoalIds: [savings.id],
    goalOverrides: [{ recurringTransactionId: first.sourceId, originalDate: first.originalDate, date: '2026-12-14' }],
    convert: value => value,
  });
  assert.equal(projection.events.length, 1);
  assert.equal(projection.events[0].key, first.id);
  assert.equal(projection.events[0].dueDate, '2026-12-10');
  assert.equal(projection.events[0].date, '2026-12-14');
  assert.equal(projection.days.at(-1)?.total, 100);
  assert.deepEqual(projection.days.at(-1)?.byAccount, { cash: 50, save: 50 });
});
