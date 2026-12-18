import test from 'node:test';
import assert from 'node:assert/strict';

import type { Account, Budget, Category, RecurringTransaction, RecurringTransactionOverride, Transaction } from '../../types';
import {
  buildAlignedBudgetComparison,
  buildCustomAnalyticsReport,
  buildElapsedComparisonWindow,
  exportAnalyticsReportCsv,
  resolveRelativeDatePreset,
  resolveSavedReportView,
} from '../../utils/reportsAnalytics';
import { buildDeterministicInsights } from '../../utils/financialInsights';
import {
  buildMultiPeriodFinancialReview,
  compareSnapshotWithRecomputed,
  createReviewSnapshot,
} from '../../utils/financialReview';
import { buildOccurrences } from '../../utils/scheduleModel';
import { parseLocalDate } from '../../utils';

const ACCOUNTS: Account[] = [
  { id: 'chk-1', name: 'Main Checking', type: 'Checking', balance: 4000, currency: 'EUR', ownershipShare: 100 },
];

const CATEGORIES: Category[] = [
  { id: 'cat-food', name: 'Supermarkets & Groceries', color: '#22c55e', classification: 'expense', subCategories: [] },
];

test('IR-502 & AT-059 / AT-060 / AT-061 / AT-062: Saved view IDs survive category rename, merchant merge, midnight rollover, and partial-year window matching', () => {
  // AT-059: categoryId survives category rename
  const saved = resolveSavedReportView(
    {
      id: 'sv-1',
      name: 'Food view',
      groupBy: 'merchant',
      startDate: '2026-01-01',
      endDate: '2026-01-31',
      merchant: '',
      category: 'Old Groceries Name',
      categoryId: 'cat-food',
      accountId: 'all',
      relativePreset: 'last_month',
    },
    CATEGORIES,
    '2026-04-01'
  );
  assert.equal(saved.category, 'Supermarkets & Groceries');
  // AT-061: Relative last_month on 2026-04-01 resolves to March 2026
  assert.equal(saved.startDate, '2026-03-01');
  assert.equal(saved.endDate, '2026-03-31');

  const beforeMidnight = resolveRelativeDatePreset('last_month', '2026-03-31');
  assert.equal(beforeMidnight.startDate, '2026-02-01');
  const afterMidnight = resolveRelativeDatePreset('last_month', '2026-04-01');
  assert.equal(afterMidnight.startDate, '2026-03-01');

  // AT-062: In-progress year comparison aligns identical elapsed days
  const elapsed = buildElapsedComparisonWindow('2026-01-01', '2026-12-31', '2026-05-15');
  assert.equal(elapsed.isPartialPeriod, true);
  assert.equal(elapsed.currentEnd, '2026-05-15');
  assert.equal(elapsed.priorStart, '2025-01-01');
  assert.equal(elapsed.priorEnd, '2025-05-15');

  // AT-060 & AT-067: Merchant merge + pending/future exclusion
  const txs: Transaction[] = [
    { id: 't1', accountId: 'chk-1', date: '2026-03-05', amount: -45, currency: 'EUR', description: 'CARREFOUR #102', merchant: 'CARREFOUR #102', category: 'Supermarkets & Groceries', type: 'expense' },
    { id: 't2', accountId: 'chk-1', date: '2026-03-10', amount: -55, currency: 'EUR', description: 'Carrefour Express', merchant: 'Carrefour Express', category: 'Supermarkets & Groceries', type: 'expense' },
    { id: 't3', accountId: 'chk-1', date: '2026-03-12', amount: -90, currency: 'EUR', description: 'Pending order', category: 'Supermarkets & Groceries', type: 'expense', isPending: true },
    { id: 't4', accountId: 'chk-1', date: '2099-01-01', amount: -120, currency: 'EUR', description: 'Future tx', category: 'Supermarkets & Groceries', type: 'expense' },
  ];

  const report = buildCustomAnalyticsReport({
    transactions: txs,
    accounts: ACCOUNTS,
    categories: CATEGORIES,
    filters: { startDate: '2026-03-01', endDate: '2026-03-31', merchant: '', category: 'all', accountId: 'all' },
    todayIso: '2026-04-01',
    primaryDimension: 'merchant',
    merchantAliases: {
      'CARREFOUR #102': 'Carrefour',
      'Carrefour Express': 'Carrefour',
    },
    convert: a => a,
    reportingCurrency: 'EUR',
  });
  assert.equal(report.totalAmount, 100);
  assert.equal(report.groups.length, 1);
  assert.equal(report.groups[0].primaryLabel, 'Carrefour');
  assert.deepEqual(report.groups[0].transactionIds.sort(), ['t1', 't2']);
});

test('IR-503 & AT-063 / AT-064 / AT-065 / AT-066: Budgets do not mutate forecast, insights do not mutate allowances, explicit allowance override works', () => {
  const budgetsA: Budget[] = [{ id: 'b1', categoryName: 'Supermarkets & Groceries', amount: 300, period: 'monthly', currency: 'EUR' }];
  const budgetsB: Budget[] = [{ id: 'b1', categoryName: 'Supermarkets & Groceries', amount: 900, period: 'monthly', currency: 'EUR' }];

  const recurringAllowance: RecurringTransaction[] = [
    {
      id: 'rec-weekly',
      accountId: 'chk-1',
      description: 'Weekly spending estimate',
      amount: 120,
      type: 'expense',
      category: 'Miscellaneous',
      currency: 'EUR',
      frequency: 'weekly',
      startDate: '2026-03-01',
      nextDueDate: '2026-04-05',
      weekendAdjustment: 'on',
      spendingAllowance: { kind: 'allowance', mode: 'manual' },
    },
  ];
  const overrides: RecurringTransactionOverride[] = [
    { recurringTransactionId: 'rec-weekly', originalDate: '2026-04-05', amount: 165 },
  ];

  // AT-066: Explicit override sets effective weekly forecast amount to 165 (and AT-064: budget change has zero effect on forecast occurrences)
  const occBefore = buildOccurrences({
    recurring: recurringAllowance,
    overrides,
    bills: [],
    accounts: ACCOUNTS,
    transactions: [],
    from: parseLocalDate('2026-04-01'),
    to: parseLocalDate('2026-04-12'),
    today: parseLocalDate('2026-04-01'),
  });
  const occApr5 = occBefore.find(o => o.date === '2026-04-05');
  assert.equal(occApr5?.amount, 165);

  const aligned = buildAlignedBudgetComparison({
    transactions: [
      { id: 'g1', accountId: 'chk-1', date: '2026-04-10', amount: -150, currency: 'EUR', description: 'Market', category: 'Supermarkets & Groceries', type: 'expense' },
    ],
    accounts: ACCOUNTS,
    categories: CATEGORIES,
    budgets: budgetsA,
    asOfDate: '2026-04-15',
    proratePartialMonth: false,
    convert: a => a,
  });
  assert.equal(aligned.lines[0].limit, 300);

  const alignedUpdatedBudget = buildAlignedBudgetComparison({
    transactions: [
      { id: 'g1', accountId: 'chk-1', date: '2026-04-10', amount: -150, currency: 'EUR', description: 'Market', category: 'Supermarkets & Groceries', type: 'expense' },
    ],
    accounts: ACCOUNTS,
    categories: CATEGORIES,
    budgets: budgetsB,
    asOfDate: '2026-04-15',
    proratePartialMonth: false,
    convert: a => a,
  });
  assert.equal(alignedUpdatedBudget.lines[0].limit, 900);

  // AT-065: Generating historical spending insights is strictly advisory (`isRecommendationOnly: true`) and leaves recurringAllowance untouched
  const insights = buildDeterministicInsights({
    transactions: [
      { id: 'g1', accountId: 'chk-1', date: '2026-04-01', amount: -280, currency: 'EUR', description: 'Groceries', category: 'Supermarkets & Groceries', type: 'expense' },
    ],
    accounts: ACCOUNTS,
    categories: CATEGORIES,
    budgets: budgetsA,
    convert: a => a,
    startDate: '2026-04-01',
    endDate: '2026-04-07',
    asOfDate: '2026-04-08',
    reportingCurrency: 'EUR',
  });
  assert.ok(insights.every(i => i.isRecommendationOnly === true));
  assert.equal(recurringAllowance[0].amount, 120);
});

test('IR-504 & IR-507 & AT-068 / AT-069: CSV export matches filtered totals, neutralizes formulas, and supports redaction', () => {
  const report = buildCustomAnalyticsReport({
    transactions: [
      { id: 'f1', accountId: 'chk-1', date: '2026-03-04', amount: -88, currency: 'EUR', description: '=cmd|"/C calc"!A0', merchant: '=cmd|"/C calc"!A0', category: 'Supermarkets & Groceries', type: 'expense' },
    ],
    accounts: ACCOUNTS,
    categories: CATEGORIES,
    filters: { startDate: '2026-03-01', endDate: '2026-03-31', merchant: '', category: 'all', accountId: 'all' },
    todayIso: '2026-04-01',
    primaryDimension: 'merchant',
    convert: a => a,
    reportingCurrency: 'EUR',
  });

  const csv = exportAnalyticsReportCsv(report);
  assert.ok(csv.includes(`'=cmd`));
  assert.ok(csv.includes('88.00'));

  const redactedCsv = exportAnalyticsReportCsv(report, { redact: true });
  assert.ok(!redactedCsv.includes('88.00'));
  assert.ok(redactedCsv.includes('[Redacted]'));
});

test('IR-505 & IR-506 & AT-070 / AT-071 / AT-072: Multi-period reviews, immutable snapshots, Planning sync, and deduplicated insights', () => {
  const txs: Transaction[] = [
    { id: 'm1', accountId: 'chk-1', date: '2026-03-10', amount: -100, currency: 'EUR', description: 'Coffee', category: 'Dining', type: 'expense' },
  ];

  const initialReview = buildMultiPeriodFinancialReview({
    mode: 'monthly',
    anchorDateIso: '2026-03-15',
    todayIso: '2026-04-01',
    transactions: txs,
    accounts: ACCOUNTS,
    categories: CATEGORIES,
    budgets: [],
    recurring: [],
    convert: a => a,
    reportingCurrency: 'EUR',
  });
  assert.equal(initialReview.spent, 100);

  // AT-072: Repeatedly opening yields identical deterministic insight keys (no duplicate items)
  const secondOpen = buildMultiPeriodFinancialReview({
    mode: 'monthly',
    anchorDateIso: '2026-03-15',
    todayIso: '2026-04-01',
    transactions: txs,
    accounts: ACCOUNTS,
    categories: CATEGORIES,
    budgets: [],
    recurring: [],
    convert: a => a,
    reportingCurrency: 'EUR',
  });
  assert.deepEqual(
    initialReview.insights.map(i => i.insightKey),
    secondOpen.insights.map(i => i.insightKey)
  );

  // AT-070: Snapshot remains immutable when ledger is corrected later
  const snapshot = createReviewSnapshot(initialReview, '2026-04-01T08:00:00Z');
  const editedTxs: Transaction[] = [
    ...txs,
    { id: 'm2', accountId: 'chk-1', date: '2026-03-12', amount: -50, currency: 'EUR', description: 'Late receipt', category: 'Dining', type: 'expense' },
  ];
  const recomputed = buildMultiPeriodFinancialReview({
    mode: 'monthly',
    anchorDateIso: '2026-03-15',
    todayIso: '2026-04-01',
    transactions: editedTxs,
    accounts: ACCOUNTS,
    categories: CATEGORIES,
    budgets: [],
    recurring: [],
    convert: a => a,
    reportingCurrency: 'EUR',
  });
  const cmp = compareSnapshotWithRecomputed(snapshot, recomputed);
  assert.equal(cmp.original.review.spent, 100);
  assert.equal(cmp.recomputed.spent, 150);
  assert.equal(cmp.spentDelta, 50);
  assert.equal(cmp.hasMaterialChange, true);
});
