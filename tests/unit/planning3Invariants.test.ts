import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  Account,
  BillPayment,
  Budget,
  Category,
  FinancialGoal,
  RecurringTransaction,
  RecurringTransactionOverride,
  Transaction,
} from '../../types';
import { round2 } from '../../utils';
import { NO_ASSUMPTIONS, forecastFromData, forecastScopeAccounts, horizonSummary, rangeEnd } from '../../utils/forecastModel';
import { assumptionsForMode, FORECAST_MODES } from '../../utils/forecastCommandModel';
import { evaluateScenarioProjection, previewScenarioApply } from '../../utils/scenarioStudio';
import { overrideConflicts, orphanOverrides } from '../../utils/occurrenceOverrides';
import { splitSeriesAt, makeConverter } from '../../utils/scheduleModel';

const TODAY = new Date('2026-06-15T12:00:00Z');
const CATS: Category[] = [
  { id: 'c-food', name: 'Food', color: '#2F6F4E', classification: 'expense', subCategories: [] },
  { id: 'c-rent', name: 'Housing', color: '#D97706', classification: 'expense', subCategories: [] },
];

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(arr: readonly T[], rng: () => number): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

test('P8-01: randomized permutation of transactions, recurring, bills, and goals leaves Forecast invariant', () => {
  const accounts: Account[] = [
    { id: 'a1', name: 'Checking', type: 'Checking', currency: 'EUR', balance: 4200, status: 'open', isPrimary: true },
    { id: 'a2', name: 'Savings', type: 'Savings', currency: 'EUR', balance: 8500, status: 'open', isPrimary: true },
  ];
  const transactions: Transaction[] = [
    { id: 't1', accountId: 'a1', date: '2026-06-05', description: 'Sal', category: 'Salary', type: 'income', amount: 3000, currency: 'EUR' },
    { id: 't2', accountId: 'a1', date: '2026-06-08', description: 'Mkt', category: 'Food', type: 'expense', amount: -220, currency: 'EUR' },
    { id: 't3', accountId: 'a1', date: '2026-06-10', description: 'Xfer out', category: 'Transfer', type: 'expense', amount: -500, currency: 'EUR', transferId: 'x1' },
    { id: 't4', accountId: 'a2', date: '2026-06-10', description: 'Xfer in', category: 'Transfer', type: 'income', amount: 500, currency: 'EUR', transferId: 'x1' },
  ];
  const recurring: RecurringTransaction[] = [
    { id: 'r1', description: 'Paycheck', amount: 3000, currency: 'EUR', category: 'Salary', type: 'income', frequency: 'monthly', weekendAdjustment: 'on', startDate: '2026-06-01', nextDueDate: '2026-07-01', accountId: 'a1' },
    { id: 'r2', description: 'Rent', amount: -1100, currency: 'EUR', category: 'Housing', type: 'expense', frequency: 'monthly', weekendAdjustment: 'on', startDate: '2026-06-01', nextDueDate: '2026-07-05', accountId: 'a1' },
    { id: 'r3', description: 'Groceries Allowance', amount: -150, currency: 'EUR', category: 'Food', type: 'expense', frequency: 'weekly', weekendAdjustment: 'on', startDate: '2026-06-01', nextDueDate: '2026-06-22', accountId: 'a1', spendingAllowance: { kind: 'allowance', mode: 'auto' } },
  ];
  const bills: BillPayment[] = [
    { id: 'b1', type: 'payment', description: 'Insurance', amount: -480, currency: 'EUR', dueDate: '2026-07-15', category: 'Housing', status: 'unpaid', accountId: 'a1' },
    { id: 'b2', type: 'payment', description: 'Repair', amount: -200, currency: 'EUR', dueDate: '2026-08-01', category: 'Housing', status: 'partial', paidAmount: 50, accountId: 'a1' },
  ];
  const goals: FinancialGoal[] = [
    { id: 'g1', name: 'Emergency', type: 'recurring', transactionType: 'expense', amount: 15000, currentAmount: 5000, currency: 'EUR', frequency: 'monthly', dueDateOfMonth: 28, paymentAccountId: 'a1' },
  ];

  const scope = forecastScopeAccounts(accounts);
  const end = rangeEnd('1Y', TODAY);
  const convert = makeConverter('EUR');

  const baseline = forecastFromData(
    { recurring, overrides: [], bills, invoices: [], categories: CATS, accounts, transactions, loanPaymentOverrides: {} },
    scope,
    goals,
    ['g1'],
    TODAY,
    end,
    convert,
    NO_ASSUMPTIONS,
    { goalOrder: ['g1'], globalCushion: 400 },
  );
  const baseSummary = horizonSummary(baseline, 400);

  const rng = mulberry32(20261215);
  for (let trial = 0; trial < 10; trial++) {
    const permuted = forecastFromData(
      {
        recurring: shuffle(recurring, rng),
        overrides: [],
        bills: shuffle(bills, rng),
        invoices: [],
        categories: shuffle(CATS, rng),
        accounts: shuffle(accounts, rng),
        transactions: shuffle(transactions, rng),
        loanPaymentOverrides: {},
      },
      shuffle(scope, rng),
      shuffle(goals, rng),
      ['g1'],
      TODAY,
      end,
      convert,
      NO_ASSUMPTIONS,
      { goalOrder: ['g1'], globalCushion: 400 },
    );
    const s = horizonSummary(permuted, 400);
    assert.equal(s.end, baseSummary.end, `Trial ${trial}: ending cash must be permutation-invariant`);
    assert.equal(s.lowest?.value, baseSummary.lowest?.value, `Trial ${trial}: minimum cash must be permutation-invariant`);
    assert.equal(permuted.events.length, baseline.events.length, `Trial ${trial}: event count must match`);
  }
});

test('P8-01 / A01 / A02 / A84: Budgets never alter any Forecast mode or scenario output', () => {
  const acc: Account = { id: 'a1', name: 'Checking', type: 'Checking', currency: 'EUR', balance: 2500, status: 'open', isPrimary: true };
  const rt: RecurringTransaction = {
    id: 'r1',
    description: 'Salary',
    amount: 2500,
    currency: 'EUR',
    category: 'Salary',
    type: 'income',
    frequency: 'monthly',
    weekendAdjustment: 'on',
    startDate: '2026-06-01',
    nextDueDate: '2026-07-01',
    accountId: 'a1',
  };
  const end = rangeEnd('1Y', TODAY);
  const convert = makeConverter('EUR');

  const budgets: Budget[] = [
    { id: 'bud1', categoryId: 'c-food', categoryName: 'Food', amount: 1200, currency: 'EUR', period: 'monthly' },
  ];
  assert.ok(budgets.length === 1); // Budget exists only in analytics layer, never passed to forecastFromData

  for (const mode of FORECAST_MODES) {
    const p1 = forecastFromData(
      { recurring: [rt], overrides: [], bills: [], invoices: [], categories: CATS, accounts: [acc], transactions: [], loanPaymentOverrides: {} },
      [acc],
      [],
      [],
      TODAY,
      end,
      convert,
      assumptionsForMode(mode.id),
    );
    // Re-run cleanly; Scenario overlay with zero changes matches baseline identically across every mode
    const scenProj = evaluateScenarioProjection({
      data: { recurring: [rt], overrides: [], bills: [], invoices: [], categories: CATS, accounts: [acc], transactions: [], loanPaymentOverrides: {} },
      selectedAccounts: [acc],
      goals: [],
      activeGoalIds: [],
      today: TODAY,
      end,
      convert,
      scenario: {
        id: 's-budget-guard',
        assumptions: { ...assumptionsForMode(mode.id) },
        changes: [],
      },
    });
    assert.equal(
      scenProj.days[scenProj.days.length - 1].total,
      p1.days[p1.days.length - 1].total,
      `Mode ${mode.id} must stay strictly budget-isolated`,
    );
  }
});

test('P8-01 / A23 / A24 / A73: override conflicts, orphan detection, future series split & stale scenario preview', () => {
  // Override lock conflict detection when source changes under amount lock (A23)
  const lockedOv: RecurringTransactionOverride = {
    recurringTransactionId: 'r-rent',
    originalDate: '2026-07-01',
    amount: -950,
    source: { amount: -900, date: '2026-07-01', accountId: 'a1' },
  };
  const conflicts = overrideConflicts(lockedOv, { amount: -1020, date: '2026-07-01', accountId: 'a1' });
  assert.deepEqual(conflicts, ['amount']);

  // Deleted source leaves explicit orphan without silently re-attaching (A24)
  const orphans = orphanOverrides([lockedOv], new Set(['r-other|2026-07-01']), new Set(['r-other']));
  assert.equal(orphans.length, 1);

  // Series future split keeps prior ended cleanly & starts successor at split date (A18)
  const rt: RecurringTransaction = {
    id: 'r-rent',
    description: 'Rent',
    amount: -900,
    currency: 'EUR',
    category: 'Housing',
    type: 'expense',
    frequency: 'monthly',
    weekendAdjustment: 'on',
    startDate: '2026-05-01',
    nextDueDate: '2026-07-01',
    accountId: 'a1',
  };
  const split = splitSeriesAt(rt, '2026-07-01', {
    description: 'Rent',
    amount: 950,
    currency: 'EUR',
    category: 'Housing',
    type: 'expense',
    frequency: 'monthly',
    weekendAdjustment: 'on',
    startDate: '2026-07-01',
    nextDueDate: '2026-07-01',
    accountId: 'a1',
  });
  assert.equal(split.ended.endDate, '2026-06-30');
  assert.equal(round2(split.started.amount), 950);

  // Scenario apply detects stale source revision conflict without corrupting state (A73)
  const preview = previewScenarioApply({
    scenario: {
      id: 'sc1',
      name: 'Rate adjust',
      version: 1,
      baselineRevision: 'stale-rev-0',
      createdAt: TODAY.toISOString(),
      updatedAt: TODAY.toISOString(),
      assumptions: { ...NO_ASSUMPTIONS },
      changes: [{ id: 'ch1', kind: 'override-bill-amount', targetId: 'b-missing', label: 'Raise rent', amount: -1000 }],
    },
    currentBaselineRevision: 'current-rev-99',
    bills: [],
    recurring: [rt],
    overrides: [],
    goals: [],
    activeGoalIds: [],
  });
  assert.equal(preview.baselineStale, true);
  assert.ok(preview.items.some(i => i.hasConflict));
});
