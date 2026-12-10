import test from 'node:test';
import assert from 'node:assert/strict';
import type { RecurringTransaction, RecurringTransactionOverride } from '../../types';
import { proposeSeriesOverrideRemaps } from '../../utils/scheduleModel';

test('proposes successor dates without moving historical or incompatible financial overrides', () => {
  const prior: RecurringTransaction = { id: 'old', accountId: 'cash', description: 'Plan', type: 'expense',
    amount: 40, currency: 'EUR', frequency: 'monthly', startDate: '2026-11-10', nextDueDate: '2026-11-10', weekendAdjustment: 'on' };
  const draft = { ...prior, id: 'new', frequency: 'weekly' as const, startDate: '2026-12-11', nextDueDate: '2026-12-11' };
  const overrides: RecurringTransactionOverride[] = [
    { recurringTransactionId: 'old', originalDate: '2026-11-10', amount: 25 },
    { recurringTransactionId: 'old', originalDate: '2026-12-10', suppressed: true },
    { recurringTransactionId: 'old', originalDate: '2027-01-10', amount: 15 },
    { recurringTransactionId: 'old', originalDate: '2027-02-10', manualResolution: true },
  ];
  const rows = proposeSeriesOverrideRemaps(prior, '2026-12-10', draft, overrides);
  assert.deepEqual(rows.map(row => [row.override.originalDate, row.target?.originalDate]), [
    ['2026-12-10', '2026-12-11'], ['2027-01-10', '2026-12-18'], ['2027-02-10', undefined],
  ]);
  assert.equal(proposeSeriesOverrideRemaps(prior, '2026-12-10', { ...draft, currency: 'GBP' }, overrides)[1].target, undefined);
  assert.equal(overrides[1].recurringTransactionId, 'old');
});
