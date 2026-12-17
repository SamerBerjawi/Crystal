import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, RecurringTransaction, Transaction } from '../../types';
import { forecastFromData, projectedDay } from '../../utils/forecastModel';
import { makeConverter } from '../../utils/scheduleModel';

test('P2-06 Calendar chart uses selected-account forecast movements, including booked future income', async () => {
  const { projectedCashDays } = await import('../../utils/forecastModel');
  const account: Account = { id: 'check', name: 'Checking', type: 'Checking', currency: 'EUR', balance: 1000 };
  const rent: RecurringTransaction = {
    id: 'rent', accountId: account.id, description: 'Rent', amount: 300, type: 'expense', currency: 'EUR',
    frequency: 'monthly', startDate: '2026-12-15', nextDueDate: '2026-12-15', weekendAdjustment: 'on',
  };
  const booked: Transaction = {
    id: 'refund', accountId: account.id, date: '2026-12-15', description: 'Booked refund',
    amount: 50, type: 'income', currency: 'EUR', category: 'Refund',
  };
  const projection = forecastFromData(
    { accounts: [account], recurring: [rent], transactions: [booked], bills: [], overrides: [] },
    [account], [], [], new Date(2026, 11, 9), new Date(2027, 0, 1), makeConverter('EUR', { EUR: 1 }),
  );
  const date = booked.date;
  const cash = projectedDay(projection, date)!;
  const row = projectedCashDays(projection, 30).find(day => day.date === date)!;
  assert.deepEqual([row.in, row.out, row.moves, row.net, row.cumulative], [50, 300, 0, -250, cash.closing - projection.start]);
  assert.equal(projectedCashDays(projection, 1).length, 1);
});
