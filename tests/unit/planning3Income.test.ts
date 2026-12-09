import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, BillPayment, RecurringTransaction, Transaction } from '../../types';
import { forecastFromData, NO_ASSUMPTIONS } from '../../utils/forecastModel';
import { emptySeriesDraft, planSeries, draftFromSeries, makeConverter } from '../../utils/scheduleModel';

test('P2-05 explicit income settings round-trip and only tagged income is excluded by a conservative comparison', () => {
  const account: Account = { id: 'check', name: 'Checking', type: 'Checking', balance: 1000, currency: 'EUR' };
  const today = new Date(2026, 11, 9);
  const end = new Date(2026, 11, 31);
  const incomeDetails = { kind: 'bonus' as const, conditional: true };
  const draft = { ...emptySeriesDraft(account.id, 'EUR', today), type: 'income' as const, amount: '150.25', description: 'Bonus', incomeDetails };
  const planned = planSeries(draft, 'series-bonus');
  assert.equal(planned.ok, true);
  if (!planned.ok || planned.kind !== 'recurring') throw new Error('Expected recurring income');
  const series = planned.series as RecurringTransaction;
  assert.deepEqual(draftFromSeries(series).incomeDetails, incomeDetails);
  const oneTime = planSeries({ ...draft, kind: 'bill', amount: '50', description: 'Bonus instalment' }, 'bill-bonus');
  if (!oneTime.ok || oneTime.kind !== 'bill') throw new Error('Expected one-time income');
  const booked: Transaction = {
    id: 'booked', accountId: account.id, amount: 25, currency: 'EUR', category: 'Refund',
    description: 'Booked Refund', date: '2026-12-10', type: 'income',
  };
  const data = { accounts: [account], recurring: [series], bills: [oneTime.bill as BillPayment], transactions: [booked], overrides: [] };
  const project = (conservative: boolean) => forecastFromData(
    data, [account], [], [], today, end, makeConverter('EUR', { EUR: 1 }),
    { ...NO_ASSUMPTIONS, excludeConditionalIncome: conservative },
  );
  assert.equal(project(false).events.filter(event => event.certainty === 'conditional').length, 2);
  assert.deepEqual(project(true).events.map(event => event.key), ['ledger|booked']);
  assert.equal(project(false).days.at(-1)!.total - project(true).days.at(-1)!.total, 200.25);
  const expense = planSeries({ ...draft, type: 'expense' }, 'series-bonus');
  if (!expense.ok || expense.kind !== 'recurring') throw new Error('Expected recurring expense');
  assert.equal(expense.series.incomeDetails, undefined);
});
