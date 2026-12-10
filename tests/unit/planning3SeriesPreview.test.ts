import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, RecurringTransaction } from '../../types';
import { forecastFromData } from '../../utils/forecastModel';
import { draftFromSeries, makeConverter, moveFuture, planSeries } from '../../utils/scheduleModel';

test('P2-02 future-series draft changes only affected future occurrences and leaves sources intact', async () => {
  const { previewSeriesEdit } = await import('../../utils/forecastModel');
  const account: Account = { id: 'check', name: 'Checking', type: 'Checking', currency: 'EUR', balance: 1000 };
  const rent: RecurringTransaction = {
    id: 'rent', accountId: account.id, description: 'Rent', type: 'expense', currency: 'EUR', amount: 100,
    startDate: '2026-12-15', nextDueDate: '2026-12-15', frequency: 'monthly', weekendAdjustment: 'on',
  };
  const project = (recurring: RecurringTransaction[]) => forecastFromData(
    { accounts: [account], recurring, transactions: [], bills: [], overrides: [] }, [account], [], [],
    new Date(2026, 11, 10), new Date(2027, 1, 28), makeConverter('EUR', { EUR: 1 }),
  );
  const { ended, started } = moveFuture(rent, '2027-01-15', '2027-01-15');
  const draft = planSeries({ ...draftFromSeries({ ...started, id: '' }), amount: '150.50' });
  if (!draft.ok || draft.kind !== 'recurring') throw new Error('Expected recurring draft');
  const impact = previewSeriesEdit([rent], draft.series, ended, project([rent]), project);
  assert.deepEqual([impact.endBefore, impact.endAfter, impact.lowestAfter?.value], [700, 599, 599]);
  assert.equal(rent.endDate, undefined);
  assert.equal(rent.amount, 100);
});
