import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
const require = createRequire(import.meta.url);
const { validateFinancialDataPayload } = require('../../server/src/schemas') as typeof import('../../server/src/schemas');
import type {
  Account,
  BillPayment,
  Category,
  FinancialGoal,
  ForecastScenario,
  RecurringTransaction,
  RecurringTransactionOverride,
} from '../../types';
import { forecastFromData, NO_ASSUMPTIONS } from '../../utils/forecastModel';
import { makeConverter } from '../../utils/scheduleModel';
import {
  buildScenarioApplyUpdates,
  computeScenarioBaselineRevision,
  DEFAULT_SCENARIO_ASSUMPTIONS,
  describeTargetSnapshot,
  evaluateScenarioProjection,
  previewScenarioApply,
  runDeterministicStressTest,
  scenarioFromStressConfig,
  STRESS_TEST_PRESETS,
} from '../../utils/scenarioStudio';

const today = new Date(2026, 2, 1); // 2026-03-01
const end = new Date(2026, 4, 31); // 2026-05-31
const convert = makeConverter('EUR');

const ACCOUNTS: Account[] = [
  { id: 'chk', name: 'Checking', type: 'Checking', balance: 2000, currency: 'EUR', isPrimary: true, status: 'open' },
  { id: 'usd', name: 'USD Travel', type: 'Checking', balance: 1000, currency: 'USD', status: 'open' },
];
const CATEGORIES: Category[] = [
  { id: 'c1', name: 'Subscriptions', classification: 'expense', icon: 'repeat', color: '#000', subCategories: [] },
  { id: 'c2', name: 'Salary', classification: 'income', icon: 'wallet-01', color: '#000', subCategories: [] },
];

const BASE_RECURRING: RecurringTransaction[] = [
  {
    id: 'rt-sal',
    description: 'Salary',
    amount: 3000,
    type: 'income',
    currency: 'EUR',
    category: 'Salary',
    accountId: 'chk',
    frequency: 'monthly',
    startDate: '2026-03-25',
    nextDueDate: '2026-03-25',
    dueDateOfMonth: 25,
    weekendAdjustment: 'on',
  },
  {
    id: 'rt-bonus',
    description: 'Conditional Bonus',
    amount: 1200,
    type: 'income',
    currency: 'EUR',
    category: 'Salary',
    accountId: 'chk',
    frequency: 'monthly',
    startDate: '2026-04-20',
    nextDueDate: '2026-04-20',
    dueDateOfMonth: 20,
    weekendAdjustment: 'on',
    incomeDetails: { kind: 'bonus', conditional: true },
  },
  {
    id: 'rt-allow',
    description: 'Weekly Dining Allowance',
    amount: 100,
    type: 'expense',
    currency: 'EUR',
    category: 'Subscriptions',
    accountId: 'chk',
    frequency: 'weekly',
    startDate: '2026-03-04',
    nextDueDate: '2026-03-04',
    weekendAdjustment: 'on',
    spendingAllowance: { kind: 'allowance', mode: 'manual' },
  },
];

const BASE_BILLS: BillPayment[] = [
  { id: 'b-ins', description: 'Car Insurance', amount: -600, type: 'payment', currency: 'EUR', dueDate: '2026-03-10', status: 'unpaid', accountId: 'chk' },
  { id: 'b-tax', description: 'Municipal Tax', amount: -2800, type: 'payment', currency: 'EUR', dueDate: '2026-03-15', status: 'unpaid', accountId: 'chk' },
];

const BASE_GOALS: FinancialGoal[] = [
  { id: 'g1', name: 'New Sofa', type: 'one-time', transactionType: 'expense', goalCategory: 'expense', amount: 800, currentAmount: 0, currency: 'EUR', date: '2026-04-10', paymentAccountId: 'chk' },
];

test('P5-05 & A72: Scenario overlays stay completely isolated from baseline and pass schema validation', () => {
  const rev = computeScenarioBaselineRevision({
    accounts: ACCOUNTS,
    recurringTransactions: BASE_RECURRING,
    recurringTransactionOverrides: [],
    billsAndPayments: BASE_BILLS,
    financialGoals: BASE_GOALS,
    activeGoalIds: ['g1'],
  });

  const scenario: ForecastScenario = {
    id: 'scen-1',
    name: 'Delay tax + Pause allowance 20%',
    version: 1,
    baselineRevision: rev,
    createdAt: '2026-03-01T10:00:00Z',
    updatedAt: '2026-03-01T10:00:00Z',
    assumptions: { ...DEFAULT_SCENARIO_ASSUMPTIONS, incomeChange: -10 },
    changes: [
      { id: 'ch-1', kind: 'defer-bill', label: 'Defer tax 14d', targetId: 'b-tax', delayDays: 14, snapshotValue: describeTargetSnapshot({ id: 'x', kind: 'defer-bill', label: '', targetId: 'b-tax' }, BASE_BILLS, BASE_RECURRING, ['g1']) },
      { id: 'ch-2', kind: 'adjust-allowance', label: 'Trim dining -25%', targetId: 'rt-allow', pctDelta: -25, snapshotValue: describeTargetSnapshot({ id: 'x', kind: 'adjust-allowance', label: '', targetId: 'rt-allow' }, BASE_BILLS, BASE_RECURRING, ['g1']) },
      { id: 'ch-3', kind: 'toggle-goal', label: 'Pause Sofa goal', targetId: 'g1', goalActive: false, snapshotValue: 'active' },
      { id: 'ch-4', kind: 'add-event', label: 'Temporary gig', amount: 500, date: '2026-04-05', cadence: 'one-time', accountId: 'chk' },
    ],
  };

  const valid = validateFinancialDataPayload({ forecastScenarios: [scenario] });
  assert.equal(valid.success, true, valid.error);

  const data = { recurring: BASE_RECURRING, overrides: [], bills: BASE_BILLS, invoices: [], categories: CATEGORIES, accounts: ACCOUNTS, transactions: [] };
  const baseProj = forecastFromData(data, ACCOUNTS, BASE_GOALS, ['g1'], today, end, convert, NO_ASSUMPTIONS);
  const scenProj = evaluateScenarioProjection({ data, selectedAccounts: ACCOUNTS, goals: BASE_GOALS, activeGoalIds: ['g1'], today, end, convert, scenario });

  // Baseline arrays were not mutated.
  assert.equal(BASE_BILLS[1].dueDate, '2026-03-15');
  assert.equal(BASE_RECURRING[2].amount, 100);
  // Tax moved to 2026-03-29 inside scenario, Sofa removed, Temporary gig added.
  assert.equal(baseProj.events.some(e => e.sourceId === 'b-tax' && e.date === '2026-03-15'), true);
  assert.equal(scenProj.events.some(e => e.sourceId === 'b-tax' && e.date === '2026-03-29'), true);
  assert.equal(scenProj.events.some(e => e.goalId === 'g1'), false);
  assert.equal(scenProj.events.some(e => e.description === 'Temporary gig' && e.amount === 450), true);
});

test('P5-05 & A73: Previewing & applying a scenario detects stale baseline revisions, modified sources, deleted sources, and manual locks', () => {
  const revOriginal = computeScenarioBaselineRevision({
    accounts: ACCOUNTS,
    recurringTransactions: BASE_RECURRING,
    recurringTransactionOverrides: [],
    billsAndPayments: BASE_BILLS,
    financialGoals: BASE_GOALS,
    activeGoalIds: ['g1'],
  });

  const scenario: ForecastScenario = {
    id: 'scen-stale',
    name: 'Stale conflict test',
    version: 1,
    baselineRevision: revOriginal,
    createdAt: '2026-03-01T10:00:00Z',
    updatedAt: '2026-03-01T10:00:00Z',
    assumptions: { ...DEFAULT_SCENARIO_ASSUMPTIONS },
    changes: [
      { id: 'c-bill', kind: 'defer-bill', label: 'Defer insurance', targetId: 'b-ins', delayDays: 10, snapshotValue: describeTargetSnapshot({ id: 'x', kind: 'defer-bill', label: '', targetId: 'b-ins' }, BASE_BILLS, BASE_RECURRING, ['g1']) },
      { id: 'c-lock', kind: 'pause-series', label: 'Pause allowance', targetId: 'rt-allow', snapshotValue: describeTargetSnapshot({ id: 'x', kind: 'pause-series', label: '', targetId: 'rt-allow' }, BASE_BILLS, BASE_RECURRING, ['g1']) },
      { id: 'c-gone', kind: 'suppress-bill', label: 'Suppress missing bill', targetId: 'b-missing' },
      { id: 'c-safe', kind: 'add-event', label: 'Safe planned expense', amount: -250, date: '2026-04-12', cadence: 'one-time', accountId: 'chk' },
    ],
  };

  // Mutate baseline: bill amount changed AND manual override lock added on rt-allow
  const modifiedBills: BillPayment[] = [
    { ...BASE_BILLS[0], amount: -650 },
    BASE_BILLS[1],
  ];
  const overrides: RecurringTransactionOverride[] = [
    { recurringTransactionId: 'rt-allow', originalDate: '2026-03-04', amount: 85, manualResolution: true, revision: 2 },
  ];
  const revCurrent = computeScenarioBaselineRevision({
    accounts: ACCOUNTS,
    recurringTransactions: BASE_RECURRING,
    recurringTransactionOverrides: overrides,
    billsAndPayments: modifiedBills,
    financialGoals: BASE_GOALS,
    activeGoalIds: ['g1'],
  });
  assert.notEqual(revOriginal, revCurrent);

  const preview = previewScenarioApply({
    scenario,
    currentBaselineRevision: revCurrent,
    bills: modifiedBills,
    recurring: BASE_RECURRING,
    overrides,
    goals: BASE_GOALS,
    activeGoalIds: ['g1'],
  });

  assert.equal(preview.baselineStale, true);
  assert.equal(preview.conflictCount, 3);
  assert.equal(preview.applicableCount, 1);

  const billPreview = preview.items.find(i => i.changeId === 'c-bill')!;
  const lockPreview = preview.items.find(i => i.changeId === 'c-lock')!;
  const gonePreview = preview.items.find(i => i.changeId === 'c-gone')!;
  const safePreview = preview.items.find(i => i.changeId === 'c-safe')!;
  assert.equal(billPreview.hasConflict, true);
  assert.equal(lockPreview.hasConflict, true);
  assert.equal(gonePreview.canApply, false);
  assert.equal(safePreview.hasConflict, false);

  // Applying all without conflict overrides applies ONLY c-safe and skips conflicts/deleted targets
  const applied = buildScenarioApplyUpdates({
    scenario,
    preview,
    selectedChangeIds: new Set(['c-bill', 'c-lock', 'c-gone', 'c-safe']),
    bills: modifiedBills,
    recurring: BASE_RECURRING,
    activeGoalIds: ['g1'],
    accounts: ACCOUNTS,
    today,
  });
  assert.deepEqual(applied.appliedChangeIds, ['c-safe']);
  assert.equal(applied.newBills.length, 1);
  assert.equal(applied.updatedBills.length, 0);
  assert.equal(applied.updatedRecurring.length, 0);
});

test('P5-08 & A69: Deterministic Stress Test computes account breach dates, runway, recovery, and FX shocks without touching ledger', () => {
  const data = { recurring: BASE_RECURRING, overrides: [], bills: BASE_BILLS, invoices: [], categories: CATEGORIES, accounts: ACCOUNTS, transactions: [] };
  const combinedPreset = STRESS_TEST_PRESETS.find(p => p.id === 'combined-downturn')!;

  const result = runDeterministicStressTest({
    data,
    selectedAccounts: ACCOUNTS,
    goals: BASE_GOALS,
    activeGoalIds: ['g1'],
    today,
    end,
    convert,
    config: combinedPreset,
    payingAccountId: 'chk',
    globalCushion: 300,
  });

  // Checking starts at 2000, hits -3200 repair/tax squeeze in March -> deficit runway & recovery computed deterministically
  assert.ok(result.closingDelta < 0);
  assert.equal(result.stressedProjection.events.some(e => e.certainty === 'conditional'), false); // conditional bonus excluded
  const chkImpact = result.accountImpacts.find(a => a.accountId === 'chk')!;
  assert.ok(chkImpact);
  assert.ok(chkImpact.stressedMin < 0);
  assert.ok(chkImpact.firstZeroBreachDate !== null);
  assert.ok(chkImpact.runwayDays !== null);
  assert.ok(chkImpact.recoveryDate !== null && chkImpact.recoveryDate > chkImpact.firstZeroBreachDate);

  // Rate stress disclosure appears when extraMonthlyDebtCost > 0
  assert.ok(result.unknowns.some(u => u.includes('contractual lender permissions remain unchanged')));

  // Converting stress config to persistent scenario works cleanly
  const rev = computeScenarioBaselineRevision({
    accounts: ACCOUNTS,
    recurringTransactions: BASE_RECURRING,
    recurringTransactionOverrides: [],
    billsAndPayments: BASE_BILLS,
    financialGoals: BASE_GOALS,
    activeGoalIds: ['g1'],
  });
  const savedDraft = scenarioFromStressConfig(combinedPreset, rev, 'chk', today);
  const schemaCheck = validateFinancialDataPayload({ forecastScenarios: [{ ...savedDraft, id: 'scen-stress-1' }] });
  assert.equal(schemaCheck.success, true);
});

test('P5-08 / A69 hardening: incomeDelayDays shifts 28th-of-month dates via overrides without detaching manual overrides or shifting July anchor', () => {
  const juneSalaryAnchor: RecurringTransaction = {
    id: 'sal-28',
    accountId: 'chk',
    description: 'Salary 28th',
    amount: 3000,
    type: 'income',
    currency: 'EUR',
    frequency: 'monthly',
    startDate: '2026-01-28',
    nextDueDate: '2026-06-28',
    dueDateOfMonth: 28,
    weekendAdjustment: 'on',
  };
  const juneOverride = {
    recurringTransactionId: 'sal-28',
    originalDate: '2026-06-28',
    amount: 3450,
    revision: 1,
    reason: 'Mid-year bonus override',
  };

  const todayJune = new Date('2026-06-15T12:00:00Z');
  const endAug = new Date('2026-08-31T12:00:00Z');
  const delayedProj = evaluateScenarioProjection({
    data: {
      recurring: [juneSalaryAnchor],
      overrides: [juneOverride],
      bills: [],
      invoices: [],
      categories: [],
      accounts: ACCOUNTS,
      transactions: [],
      loanPaymentOverrides: {},
    },
    selectedAccounts: [ACCOUNTS[0]],
    goals: [],
    activeGoalIds: [],
    today: todayJune,
    end: endAug,
    convert: makeConverter('EUR'),
    scenario: {
      id: 'scen-delay-anchor',
      assumptions: { ...DEFAULT_SCENARIO_ASSUMPTIONS, incomeDelayDays: 5 },
      changes: [],
    },
  });

  const juneEv = delayedProj.events.find(e => e.occurrence?.originalDate === '2026-06-28');
  const julyEv = delayedProj.events.find(e => e.occurrence?.originalDate === '2026-07-28');
  assert.ok(juneEv, 'Expected June 28 salary occurrence');
  assert.equal(juneEv!.date, '2026-07-03');
  assert.equal(juneEv!.amount, 3450, 'Manual override amount must survive income delay');
  assert.ok(julyEv, 'July occurrence must stay anchored to 2026-07-28 originalDate before 5d shift');
  assert.equal(julyEv!.date, '2026-08-02');
});
