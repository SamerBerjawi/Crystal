import test from 'node:test';
import assert from 'node:assert/strict';
import type { ForecastEvent } from '../../utils/forecastModel';

test('P2-02 Goals links to the first in-scope event belonging to the requested goal', async () => {
  const { nextGoalEvent } = await import('../../utils/forecastModel');
  const event: ForecastEvent = {
    key: 'goal-2-feb', date: '2027-02-01', dueDate: '2027-02-01', kind: 'goal',
    seriesKey: 'goal:2', description: 'Contribution', goalId: 'goal-2', amount: -50,
    legs: [{ accountId: 'check', amount: -50 }], native: { amount: -50, currency: 'EUR' }, balanceAfter: 500, overdue: false,
  };
  const earlier = { ...event, key: 'goal-2-jan', date: '2027-01-01' };
  const unrelated = { ...earlier, goalId: 'goal-1' };
  assert.equal(nextGoalEvent([unrelated, event, earlier], 'goal-2'), earlier);
  assert.equal(nextGoalEvent([unrelated, event, earlier], 'missing'), undefined);
});
