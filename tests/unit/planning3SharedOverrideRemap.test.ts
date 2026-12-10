import test from 'node:test';
import assert from 'node:assert/strict';
import { moveSeries, proposeInPlaceOverrideRemaps } from '../../utils/scheduleModel';
import type { RecurringTransaction } from '../../types';

test('in-place edits offer changed future targets without overwriting an occupied occurrence key', () => {
  const prior: RecurringTransaction = { id: 'rent', accountId: 'cash', description: 'Rent', type: 'expense',
    amount: 40, currency: 'EUR', frequency: 'weekly', startDate: '2026-12-01', nextDueDate: '2026-12-01', weekendAdjustment: 'on' };
  const overrides = [{ recurringTransactionId: 'rent', originalDate: '2026-12-01', isSkipped: true },
    { recurringTransactionId: 'rent', originalDate: '2026-12-08', suppressed: true },
    { recurringTransactionId: 'rent', originalDate: '2026-12-15', amount: 15 }];
  assert.deepEqual(proposeInPlaceOverrideRemaps(prior, { ...prior, amount: 50 }, '2026-12-08', overrides), []);
  const moved = { ...prior, nextDueDate: '2026-12-09' };
  assert.deepEqual(proposeInPlaceOverrideRemaps(prior, moved, '2026-12-08', overrides)
    .map(row => [row.override.originalDate, row.target?.originalDate]), [
    ['2026-12-08', '2026-12-09'], ['2026-12-15', '2026-12-16'],
  ]);
  assert.equal(proposeInPlaceOverrideRemaps(prior, { ...prior, nextDueDate: '2026-12-15' }, '2026-12-08', overrides)[0].target, undefined);
});

test('moving an implicit monthly anchor moves the subsequent dates as well', () => {
  const prior = { id: 'rent', accountId: 'cash', description: 'Rent', type: 'expense' as const,
    amount: 40, currency: 'EUR', frequency: 'monthly' as const, startDate: '2026-12-10', nextDueDate: '2026-12-10', weekendAdjustment: 'on' as const };
  assert.equal(moveSeries(prior, '2026-12-10', '2026-12-17').dueDateOfMonth, 17);
});
