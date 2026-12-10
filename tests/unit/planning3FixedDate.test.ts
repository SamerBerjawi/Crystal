import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, BillPayment, RecurringTransaction } from '../../types';
import { bufferSuggestions, forecastFromData, moveSuggestion } from '../../utils/forecastModel';
import { draftFromBill, makeConverter, planSeries } from '../../utils/scheduleModel';

test('P2-06 keeping a bill date fixed disables move suggestions and leaves its existing projection intact', () => {
  const account: Account = { id: 'check', name: 'Checking', type: 'Checking', currency: 'EUR', balance: 100 };
  const rent: BillPayment = { id: 'rent', accountId: account.id, description: 'Fixed rent', amount: -300, currency: 'EUR', dueDate: '2026-12-10', type: 'payment', status: 'unpaid' };
  const income: RecurringTransaction = {
    id: 'pay', accountId: account.id, description: 'Payday', amount: 500, type: 'income', currency: 'EUR', frequency: 'monthly',
    startDate: '2026-12-12', nextDueDate: '2026-12-12', weekendAdjustment: 'on',
  };
  const draft = planSeries({ ...draftFromBill(rent), fixedPaymentDate: true }, rent.id, rent);
  if (!draft.ok || draft.kind !== 'bill') throw new Error('Expected a bill draft');
  const fixed = draft.bill as BillPayment;
  assert.equal(draftFromBill(fixed).fixedPaymentDate, true);
  const project = (bill: BillPayment) => forecastFromData(
    { accounts: [account], recurring: [income], bills: [bill], transactions: [], overrides: [] }, [account], [], [],
    new Date(2026, 11, 9), new Date(2026, 11, 31), makeConverter('EUR', { EUR: 1 }),
  );
  assert.equal(moveSuggestion(project(rent), 0)?.event.occurrence?.sourceId, rent.id);
  const fixedProjection = project(fixed);
  assert.equal(moveSuggestion(fixedProjection, 0), null);
  assert.deepEqual(bufferSuggestions(fixedProjection, 0), []);
  assert.equal(fixedProjection.events[0].date, rent.dueDate);
  assert.equal(fixedProjection.events[0].amount, -300);
});
