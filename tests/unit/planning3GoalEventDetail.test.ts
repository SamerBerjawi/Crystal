import test from 'node:test';
import assert from 'node:assert/strict';
import type { ForecastEvent } from '../../utils/forecastModel';

test('P2-02 goal details distinguish the native amount, account legs and cash effect', async () => {
  const { describeGoalEvent } = await import('../../utils/eventDetail');
  const goal: ForecastEvent = {
    key: 'goal|goal1|2026-12-11|contribution', date: '2026-12-11', dueDate: '2026-12-11', kind: 'goal',
    seriesKey: 'goal:goal1', description: 'Rainy day (contribution)', goalId: 'goal1', amount: 0,
    accountId: 'checking', toAccountId: 'saving', legs: [{ accountId: 'checking', amount: -50 }, { accountId: 'saving', amount: 50 }],
    native: { amount: -50, currency: 'EUR' }, balanceAfter: 500, overdue: false,
  };
  const detail = describeGoalEvent(goal);
  assert.deepEqual(detail, { date: goal.date, native: goal.native, effect: 0, legs: goal.legs, internalTransfer: true });
  assert.equal(describeGoalEvent({ ...goal, amount: -50, legs: goal.legs.slice(0, 1) }).internalTransfer, false);
});
