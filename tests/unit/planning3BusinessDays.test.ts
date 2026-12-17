import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import type { RecurringTransaction } from '../../types';
import { buildOccurrences, occurrenceDates } from '../../utils/scheduleModel';

test('a configured closed day changes the expected date while the contractual due date and override key stay fixed', () => {
  const rt: RecurringTransaction = {
    id: 'rent', description: 'Synthetic rent', amount: 25, currency: 'EUR', type: 'expense', accountId: 'checking',
    frequency: 'monthly', startDate: '2026-10-12', nextDueDate: '2026-10-12', weekendAdjustment: 'after',
    nonBusinessDates: ['2026-10-12', '2026-10-13'],
  };
  const today = new Date(2026, 9, 1);
  const input = { recurring: [rt], overrides: [], bills: [], accounts: [], transactions: [], from: today, today,
    to: new Date(2026, 9, 31), includeSynthetic: false };
  const [event] = buildOccurrences(input);
  assert.equal(event.date, '2026-10-14');
  assert.equal(event.key, 'rent|2026-10-12');
  assert.deepEqual(occurrenceDates(event), { due: '2026-10-12', expected: '2026-10-14', paid: undefined, partial: false });
  const [changed] = buildOccurrences({ ...input, overrides: [{ recurringTransactionId: rt.id, originalDate: '2026-10-12', date: '2026-10-16' }] });
  assert.equal(occurrenceDates(changed).expected, '2026-10-16');
  assert.equal(occurrenceDates(changed).due, '2026-10-12');
});

const { DEFAULT_RULES, evaluateAlerts } = createRequire(import.meta.url)('../../server/src/alertRules') as typeof import('../../server/src/alertRules');

test('low balance alerts use the same expected date for a series with user-configured closures', () => {
  const account = { id: 'checking', name: 'Synthetic account', type: 'Checking', currency: 'EUR', balance: 0 };
  const recurring = { id: 'rent', description: 'Synthetic rent', amount: 25, currency: 'EUR', type: 'expense',
    accountId: account.id, frequency: 'monthly', nextDueDate: '2026-10-12', weekendAdjustment: 'after',
    nonBusinessDates: ['2026-10-12', '2026-10-13'] };
  const alerts = evaluateAlerts({ accounts: [account], recurringTransactions: [recurring] },
    { ...DEFAULT_RULES, lowBalanceFloor: 0, lowBalanceDays: 7 }, new Date(2026, 9, 12));
  assert.match(alerts.find(alert => alert.kind === 'lowBalance')?.message ?? '', /2026-10-14/);
});
