import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  Account,
  Category,
  FinancialGoal,
  RecurringTransaction,
  RecurringTransactionOverride,
  Transaction,
} from '../../types';
import { NO_ASSUMPTIONS, defaultForecastAccounts, forecastFromData, rangeEnd } from '../../utils/forecastModel';
import { makeConverter } from '../../utils/scheduleModel';
import {
  analyzeSnapshotAccuracy,
  appendForecastSnapshot,
  buildForecastStructuredExport,
  createForecastSnapshot,
  deleteForecastSnapshot,
  exportForecastToCsv,
  pruneForecastSnapshots,
  shouldCaptureAutoSnapshot,
} from '../../utils/forecastSnapshots';
import { buildAssistantTools } from '../../utils/assistantTools';
import { defaultPreferences } from '../../demoData';

const TODAY = new Date('2026-06-15T12:00:00Z');
const SNAP_DATE = new Date('2026-05-01T12:00:00Z');
const TARGET_END = new Date('2026-05-31T12:00:00Z');
const CATS: Category[] = [{ id: 'cat-food', name: 'Food', color: '#2F6F4E', classification: 'expense', subCategories: [] }];

test('P7-03 & P7-04 / A78: immutable snapshot accuracy excludes post-target txs, quantifies bias & FX attribution, and guards scope mismatch', () => {
  const eurAcc: Account = { id: 'acc-eur', name: 'Main EUR', type: 'Checking', currency: 'EUR', balance: 450, includeInAnalytics: true, status: 'open', isPrimary: true };
  const usdAcc: Account = { id: 'acc-usd', name: 'USD Vault', type: 'Savings', currency: 'USD', balance: 1000, includeInAnalytics: true, status: 'open', isPrimary: true };

  // Actual transactions:
  // - 2026-05-20: -250 food spend on acc-eur
  // - 2026-06-10 (AFTER targetEndDate 2026-05-31): -1000 transfer/expense on acc-eur (MUST NOT pollute 2026-05-31 accuracy!)
  // So on 2026-05-31: acc-eur balance = 450 - (-1000) = 1450; acc-usd = 1000
  const txs: Transaction[] = [
    { id: 'tx-may', accountId: 'acc-eur', date: '2026-05-20', description: 'Market run', category: 'Food', type: 'expense', amount: -250, currency: 'EUR' },
    { id: 'tx-after', accountId: 'acc-eur', date: '2026-06-10', description: 'June purchase', category: 'Food', type: 'expense', amount: -1000, currency: 'EUR' },
  ];

  const allowance: RecurringTransaction = {
    id: 'rt-food',
    description: 'Weekly groceries',
    amount: -100,
    currency: 'EUR',
    category: 'Food',
    type: 'expense',
    frequency: 'weekly',
    weekendAdjustment: 'on',
    startDate: '2026-05-01',
    nextDueDate: '2026-05-15',
    accountId: 'acc-eur',
    spendingAllowance: { kind: 'allowance', mode: 'manual' },
  };

  // Capture prediction as of 2026-05-01 with snapshot USD->EUR = 0.90
  const snapRates = { USD: 0.9 };
  const convertAtSnap = makeConverter('EUR', snapRates);
  const projection = forecastFromData(
    {
      recurring: [allowance],
      overrides: [],
      bills: [],
      invoices: [],
      categories: CATS,
      accounts: [eurAcc, usdAcc],
      transactions: txs.filter(t => t.date <= '2026-05-01'),
      loanPaymentOverrides: {},
    },
    [eurAcc, usdAcc],
    [],
    [],
    SNAP_DATE,
    TARGET_END,
    convertAtSnap,
    NO_ASSUMPTIONS,
  );

  // Override closing figure explicitly to test clean arithmetic against known 2026-05-31 balance (1450 + 900 = 2350 at snapshot FX)
  const snap = {
    ...createForecastSnapshot({
      projection,
      scopeAccounts: [eurAcc, usdAcc],
      recurringTransactions: [allowance],
      modeLabel: 'Expected',
      assumptions: NO_ASSUMPTIONS,
      baselineRevision: 'rev-may-1',
      conversionRates: snapRates,
      today: SNAP_DATE,
      targetEndDate: TARGET_END,
      sourceType: 'explicit',
    }),
    projectedClosingCash: 2500,
    estimatedAllowancesTotal: 200,
  };

  // Evaluate on TODAY (2026-06-15) when USD->EUR moved to 0.80:
  // Actual at snapshot FX = 1450 + 1000*0.90 = 2350 => signedBias = 2350 - 2500 = -150, absError = 150
  // Actual at current FX  = 1450 + 1000*0.80 = 2250 => fxAttribution = 2250 - 2350 = -100
  const report = analyzeSnapshotAccuracy(snap, {
    accounts: [eurAcc, usdAcc],
    transactions: txs,
    recurringTransactions: [allowance],
    currentRates: { USD: 0.8 },
    today: TODAY,
  });

  assert.equal(report.coverageStatus, 'evaluated');
  assert.equal(report.actualClosingCashAtSnapshotFx, 2350);
  assert.equal(report.actualClosingCashAtCurrentFx, 2250);
  assert.equal(report.signedBias, -150);
  assert.equal(report.absoluteError, 150);
  assert.equal(report.fxAttribution, -100);
  assert.equal(report.actualAllowanceCategorySpend, 250);
  assert.equal(report.allowanceError, 50);
  assert.ok(report.suggestedRevisions.length >= 2);

  // Pending horizon guard: future targetEndDate cannot be evaluated early
  const futureSnap = { ...snap, targetEndDate: '2026-09-01' };
  const pending = analyzeSnapshotAccuracy(futureSnap, {
    accounts: [eurAcc, usdAcc],
    transactions: txs,
    today: TODAY,
  });
  assert.equal(pending.coverageStatus, 'pending-horizon');
  assert.equal(pending.signedBias, null);

  // Scope mismatch guard: deleted scoped account produces incomplete-coverage without guessing
  const missingScope = analyzeSnapshotAccuracy(snap, {
    accounts: [eurAcc], // usdAcc deleted!
    transactions: txs,
    today: TODAY,
  });
  assert.equal(missingScope.coverageStatus, 'incomplete-coverage');
});

test('P7-03: snapshot retention cap, delete, and bounded auto cadence scheduler', () => {
  const s1 = { id: 's1', createdAt: '2026-05-01T00:00:00Z', asOfDate: '2026-05-01', sourceType: 'scheduled' as const } as any;
  const s2 = { id: 's2', createdAt: '2026-06-01T00:00:00Z', asOfDate: '2026-06-01', sourceType: 'explicit' as const } as any;

  assert.equal(shouldCaptureAutoSnapshot({ cadence: 'off', maxRetained: 24 }, [s1], TODAY), false);
  assert.equal(shouldCaptureAutoSnapshot({ cadence: 'weekly', maxRetained: 24, lastAutoSnapshotDate: '2026-06-12' }, [s1], TODAY), false);
  assert.equal(shouldCaptureAutoSnapshot({ cadence: 'weekly', maxRetained: 24, lastAutoSnapshotDate: '2026-06-01' }, [s1], TODAY), true);

  const appended = appendForecastSnapshot([s1], s2, 1);
  assert.equal(appended.length, 1);
  assert.equal(appended[0].id, 's2');
  assert.equal(pruneForecastSnapshots([s1, s2], 1)[0].id, 's2');
  assert.equal(deleteForecastSnapshot([s1, s2], 's1').length, 1);
});

test('P7-05 / A85: structured export distinguishes actual/committed/estimate/scenario and Ask Crystal matches canonical forecast', () => {
  const acc: Account = { id: 'acc-1', name: 'Checking', type: 'Checking', currency: 'EUR', balance: 2000, includeInAnalytics: true, status: 'open', isPrimary: true };
  const allowance: RecurringTransaction = {
    id: 'rt-allow',
    description: 'Groceries',
    amount: -150,
    currency: 'EUR',
    category: 'Food',
    type: 'expense',
    frequency: 'weekly',
    weekendAdjustment: 'on',
    startDate: '2026-06-01',
    nextDueDate: '2026-06-22',
    accountId: 'acc-1',
    spendingAllowance: { kind: 'allowance', mode: 'manual' },
  };
  const rent: RecurringTransaction = {
    id: 'rt-rent',
    description: 'Rent',
    amount: -900,
    currency: 'EUR',
    category: 'Housing',
    type: 'expense',
    frequency: 'monthly',
    weekendAdjustment: 'on',
    startDate: '2026-05-25',
    nextDueDate: '2026-06-25',
    accountId: 'acc-1',
  };
  const ov: RecurringTransactionOverride = {
    recurringTransactionId: 'rt-rent',
    originalDate: '2026-07-25',
    amount: -950,
    reason: 'Rent adjustment',
  };
  const txs: Transaction[] = [
    { id: 'tx-act-1', accountId: 'acc-1', date: '2026-06-10', description: 'Past Grocery', category: 'Food', type: 'expense', amount: -80, currency: 'EUR' },
  ];
  const goals: FinancialGoal[] = [
    { id: 'g-1', name: 'Trip Fund', type: 'recurring', transactionType: 'expense', amount: 1200, currentAmount: 200, currency: 'EUR', frequency: 'monthly', dueDateOfMonth: 28, paymentAccountId: 'acc-1' },
  ];

  const prefs = { ...defaultPreferences, activeGoalIds: ['g-1'], safeToSpendCushion: 300 };
  const end90 = rangeEnd('90', TODAY);
  const canonical = forecastFromData(
    { recurring: [allowance, rent], overrides: [ov], bills: [], invoices: [], categories: CATS, accounts: [acc], transactions: txs, loanPaymentOverrides: {} },
    defaultForecastAccounts([acc]),
    goals,
    ['g-1'],
    TODAY,
    end90,
    makeConverter('EUR'),
    NO_ASSUMPTIONS,
    { goalOrder: ['g-1'], globalCushion: 300 },
  );

  // Structured CSV export differentiates actual vs committed vs estimate cleanly and uses override status
  const rows = buildForecastStructuredExport({
    projection: canonical,
    scenarioName: 'Baseline',
    accounts: [acc],
    transactions: txs,
    recurringTransactions: [allowance, rent],
    overrides: [ov],
    currency: 'EUR',
    today: TODAY,
  });
  assert.ok(rows.some(r => r.rowKind === 'actual' && r.settlementStatus === 'booked'));
  assert.ok(rows.some(r => r.rowKind === 'estimate' && r.description.includes('Groceries')));
  assert.ok(rows.some(r => r.rowKind === 'committed' && r.overrideStatus === 'overridden' && r.mainAmount === -950));
  const csv = exportForecastToCsv(rows);
  assert.ok(csv.startsWith('rowKind,date,scenarioName'));

  // Cross-page canonical equality (A85): Ask Crystal forecast tool returns exact identical end & min cash
  const tools = buildAssistantTools({
    accounts: [acc],
    transactions: txs,
    incomeCategories: [],
    expenseCategories: CATS,
    budgets: [],
    recurringTransactions: [allowance, rent],
    recurringOverrides: [ov],
    bills: [],
    invoices: [],
    loanPaymentOverrides: {},
    warrants: [],
    goals,
    goalOrder: ['g-1'],
    preferences: prefs,
    today: TODAY,
  });
  const forecastTool = tools.find(t => t.name === 'forecast')!;
  const res = forecastTool.run({ days: 90 }) as { balance_at_end: number; lowest_balance: number };
  const expectedEnd = canonical.days[canonical.days.length - 1].total;
  const expectedMin = Math.min(...canonical.days.map(d => d.total));
  assert.equal(res.balance_at_end, Math.round(expectedEnd * 100) / 100);
  assert.equal(res.lowest_balance, Math.round(expectedMin * 100) / 100);
});

test('P7-03 & P7-04 hardening: same-day asOfDate events count in snapshots and accuracy respects subcategories & excludedTransactionIds', () => {
  const chk: Account = { id: 'acc-chk', name: 'Checking', type: 'Checking', currency: 'EUR', balance: 500, status: 'open', isPrimary: true };
  const nestedCats: Category[] = [
    { id: 'cat-food', name: 'Food', color: '#2F6F4E', classification: 'expense', subCategories: [{ id: 'cat-groc', name: 'Groceries', color: '#2F6F4E', classification: 'expense', subCategories: [] }] },
  ];
  const allowance: RecurringTransaction = {
    id: 'rt-food',
    description: 'Food Allowance',
    amount: -120,
    currency: 'EUR',
    category: 'Food',
    type: 'expense',
    frequency: 'weekly',
    weekendAdjustment: 'on',
    startDate: '2026-05-01',
    nextDueDate: '2026-05-08',
    accountId: 'acc-chk',
    spendingAllowance: { kind: 'allowance', mode: 'manual', excludedTransactionIds: ['tx-excluded'] },
  };

  // Same-day movement landing directly on SNAP_DATE (`2026-05-01`)
  const projSameDay = forecastFromData(
    {
      recurring: [],
      overrides: [],
      bills: [{ id: 'bill-same-day', type: 'payment', description: 'Same day bill', amount: -100, currency: 'EUR', dueDate: '2026-05-01', status: 'unpaid', accountId: 'acc-chk' }],
      invoices: [],
      categories: nestedCats,
      accounts: [chk],
      transactions: [],
      loanPaymentOverrides: {},
    },
    [chk],
    [],
    [],
    SNAP_DATE,
    TARGET_END,
    makeConverter('EUR'),
    NO_ASSUMPTIONS,
  );
  const snap = createForecastSnapshot({
    projection: projSameDay,
    scopeAccounts: [chk],
    recurringTransactions: [allowance],
    modeLabel: 'Expected',
    assumptions: NO_ASSUMPTIONS,
    baselineRevision: 'rev-sameday',
    today: SNAP_DATE,
    targetEndDate: TARGET_END,
    sourceType: 'explicit',
  });
  assert.equal(snap.committedOutflows, 100);

  const report = analyzeSnapshotAccuracy(
    { ...snap, estimatedAllowancesTotal: 120 },
    {
      accounts: [chk],
      transactions: [
        { id: 'tx-subcat', accountId: 'acc-chk', date: '2026-05-12', description: 'Local Grocer', category: 'Groceries', type: 'expense', amount: -90, currency: 'EUR' },
        { id: 'tx-excluded', accountId: 'acc-chk', date: '2026-05-15', description: 'Excluded party', category: 'Groceries', type: 'expense', amount: -200, currency: 'EUR' },
      ],
      recurringTransactions: [allowance],
      expenseCategories: nestedCats,
      today: TODAY,
    },
  );
  assert.equal(report.actualAllowanceCategorySpend, 90);
  assert.equal(report.allowanceError, -30);
});
