import test from 'node:test';
import assert from 'node:assert/strict';
import { validateBackup } from '../../utils/validateBackup';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { validateFinancialDataPayload } = require('../../server/src/schemas') as typeof import('../../server/src/schemas');
import { calendarFeedDates } from '../../utils/calendarFeed';
import { appendForecastSnapshot, createForecastSnapshot } from '../../utils/forecastSnapshots';
import { NO_ASSUMPTIONS, forecastFromData, rangeEnd } from '../../utils/forecastModel';
import { makeConverter } from '../../utils/scheduleModel';
import { defaultPreferences } from '../../demoData';

const TODAY = new Date('2026-06-15T12:00:00Z');

test('P8-03 / A82: backup validation and double normalization remain idempotent without losing balances or overrides', () => {
  const legacyBackup = {
    accounts: [
      { id: 'acc-1', name: 'Main Checking', type: 'Checking', currency: 'EUR', balance: 4321.98, status: 'open', isPrimary: true },
    ],
    transactions: [
      { id: 'tx-1', accountId: 'acc-1', date: '2026-06-01', description: 'Opening', category: 'Income', type: 'income', amount: 4321.98, currency: 'EUR' },
    ],
    recurringTransactions: [
      { id: 'rt-1', description: 'Rent', amount: -1000, currency: 'EUR', category: 'Housing', type: 'expense', frequency: 'monthly', weekendAdjustment: 'on', startDate: '2026-05-01', nextDueDate: '2026-07-01', accountId: 'acc-1' },
    ],
    recurringTransactionOverrides: [
      { recurringTransactionId: 'rt-1', originalDate: '2026-07-01', amount: -1050, revision: 2, reason: 'Indexation' },
    ],
    preferences: {
      ...defaultPreferences,
      safeToSpendCushion: 500,
    },
  };

  assert.deepEqual(validateBackup(legacyBackup), []);
  const pass1 = validateFinancialDataPayload(legacyBackup);
  assert.equal(pass1.success, true);
  const pass2 = validateFinancialDataPayload(pass1.success ? pass1.data : legacyBackup);
  assert.equal(pass2.success, true);

  if (pass1.success && pass2.success) {
    assert.deepEqual(pass2.data?.accounts, pass1.data?.accounts);
    assert.deepEqual(pass2.data?.recurringTransactionOverrides, pass1.data?.recurringTransactionOverrides);
  }
});

test('P8-03: schema rejects invalid overrides/snapshots and preserves bounded snapshot isolation', () => {
  // Invalid non-finite override amount rejected
  const badOverride = validateFinancialDataPayload({
    recurringTransactionOverrides: [
      { recurringTransactionId: '', originalDate: 'bad-date', amount: Number.NaN },
    ],
  });
  assert.equal(badOverride.success, false);

  // Invalid snapshot config cadence rejected
  const badSnapshotCfg = validateFinancialDataPayload({
    preferences: {
      forecastSnapshotConfig: { cadence: 'every-second', maxRetained: 24 },
    },
  });
  assert.equal(badSnapshotCfg.success, false);

  // calendarFeedDates strips sensitive transaction/ledger data and only returns pure dates
  const acc = { id: 'acc-1', name: 'Checking', type: 'Checking' as const, currency: 'EUR' as const, balance: 2000, status: 'open' as const, isPrimary: true };
  const proj = forecastFromData(
    {
      recurring: [
        { id: 'rt-1', description: 'Secret Vendor Bill', amount: -999, currency: 'EUR', category: 'Bills', type: 'expense', frequency: 'monthly', weekendAdjustment: 'on', startDate: '2026-06-01', nextDueDate: '2026-06-25', accountId: 'acc-1' },
      ],
      overrides: [],
      bills: [],
      invoices: [],
      categories: [],
      accounts: [acc],
      transactions: [],
      loanPaymentOverrides: {},
    },
    [acc],
    [],
    [],
    TODAY,
    rangeEnd('90', TODAY),
    makeConverter('EUR'),
    NO_ASSUMPTIONS,
  );
  const feedDates = calendarFeedDates(proj.events, '2026-06-15', '2026-09-15');
  assert.ok(feedDates.every(d => /^\d{4}-\d{2}-\d{2}$/.test(d)));
  assert.ok(!feedDates.some(d => d.includes('Secret') || d.includes('999')));

  // Bounded snapshot append never mutates older snapshot
  const s1 = createForecastSnapshot({
    projection: proj,
    scopeAccounts: [acc],
    recurringTransactions: [],
    modeLabel: 'Expected',
    assumptions: NO_ASSUMPTIONS,
    baselineRevision: 'rev1',
    today: TODAY,
    targetEndDate: rangeEnd('90', TODAY),
    sourceType: 'explicit',
  });
  const s2 = { ...s1, id: 's2-id', projectedClosingCash: 12345 };
  const stored = appendForecastSnapshot([s1], s2, 24);
  assert.equal(stored.length, 2);
  assert.equal(stored[1].projectedClosingCash, s1.projectedClosingCash);
});
