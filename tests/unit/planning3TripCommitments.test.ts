import test from 'node:test';
import assert from 'node:assert/strict';
import { draftFromBill, planSeries } from '../../utils/scheduleModel';
import type { BillPayment } from '../../types';

test('a trip plan requires an explicit funding account and date before creating a bill', () => {
  const source: BillPayment = {
    id: 'trip-bill', tripId: 'trip:2026-01-15', type: 'payment', description: 'Hotel balance',
    currency: 'EUR', status: 'unpaid', dueDate: '', amount: 0,
  };
  const draft = { ...draftFromBill(source), amount: '20.50', startDate: '2026-02-01' };
  assert.deepEqual(planSeries(draft, undefined, source), { ok: false, error: 'Choose a funding account for this trip payment' });
  assert.deepEqual(planSeries({ ...draft, startDate: '', accountId: 'checking' }, undefined, source),
    { ok: false, error: 'Choose a date' });
  const result = planSeries({ ...draft, accountId: 'checking' }, undefined, source);
  assert.equal(result.ok && result.kind === 'bill' && result.bill.tripId, source.tripId);
  assert.equal(result.ok && result.kind === 'bill' && result.bill.amount, -20.50);
});
