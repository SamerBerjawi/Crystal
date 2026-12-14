import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, BillPayment, Category, RecurringTransaction, Transaction } from '../../types';
import {
  analyzeCategorySpending,
  backtestWeeklyEstimate,
  forecastAllowanceCoverage,
  suggestSpendingAllowances,
} from '../../utils/spendingIntelligence';
import { forecastFromData } from '../../utils/forecastModel';

const checking: Account = {
  id: 'chk-1',
  name: 'Main Checking',
  type: 'Checking',
  balance: 3000,
  currency: 'EUR',
  isPrimary: true,
};

const card: Account = {
  id: 'cc-1',
  name: 'Everyday Card',
  type: 'Credit Card',
  balance: -400,
  currency: 'EUR',
};

const categories: Category[] = [
  { id: 'cat-food', name: 'Food & Groceries', classification: 'expense', subCategories: [], icon: 'utensils', color: '#16a34a' },
  { id: 'cat-utils', name: 'Utilities', classification: 'expense', subCategories: [], icon: 'bolt', color: '#ca8a04' },
];

const convert = (amount: number) => amount;

test('analyzeCategorySpending computes 3/6/12m averages, median, seasonal signal, trend, accounts, and excludes fixed scheduled costs', () => {
  const today = new Date(2026, 6, 15); // 2026-07-15 -> completed 12m window is 2025-07 .. 2026-06
  const fixedUtilitySeries: RecurringTransaction = {
    id: 'rt-fixed-power',
    accountId: 'chk-1',
    description: 'Power utility contract',
    amount: 90,
    category: 'Utilities',
    type: 'expense',
    currency: 'EUR',
    frequency: 'monthly',
    startDate: '2025-07-01',
    nextDueDate: '2026-08-01',
    weekendAdjustment: 'on',
  };

  const bill: BillPayment = {
    id: 'bill-1',
    description: 'Annual boiler check',
    amount: -240,
    type: 'payment',
    currency: 'EUR',
    dueDate: '2026-05-10',
    status: 'paid',
    accountId: 'chk-1',
    linkedTransactionId: 'tx-bill-linked',
  };

  const monthlyFood = [
    // 2025-07 .. 2025-12
    { ym: '2025-07', amt: 400 },
    { ym: '2025-08', amt: 400 },
    { ym: '2025-09', amt: 400 },
    { ym: '2025-10', amt: 400 },
    { ym: '2025-11', amt: 400 },
    { ym: '2025-12', amt: 900 }, // strong December peak
    // 2026-01 .. 2026-03 (prior 3m = 400 avg)
    { ym: '2026-01', amt: 400 },
    { ym: '2026-02', amt: 400 },
    { ym: '2026-03', amt: 400 },
    // 2026-04 .. 2026-06 (recent 3m = 600 avg -> +50% trend vs prior 3m)
    { ym: '2026-04', amt: 600 },
    { ym: '2026-05', amt: 600 },
    { ym: '2026-06', amt: 600 },
  ];

  const txs: Transaction[] = [];
  monthlyFood.forEach((m, idx) => {
    txs.push({
      id: `food-chk-${idx}`,
      accountId: 'chk-1',
      date: `${m.ym}-10`,
      description: 'Supermarket',
      amount: -(m.amt * 0.75),
      category: 'Food & Groceries',
      type: 'expense',
      currency: 'EUR',
    });
    txs.push({
      id: `food-cc-${idx}`,
      accountId: 'cc-1',
      date: `${m.ym}-18`,
      description: 'Groceries card',
      amount: -(m.amt * 0.25),
      category: 'Food & Groceries',
      type: 'expense',
      currency: 'EUR',
    });
  });

  // Noise & fixed items that must NOT inflate variable Food or Utilities estimates:
  txs.push(
    {
      id: 'tx-fixed-power',
      accountId: 'chk-1',
      date: '2026-06-01',
      description: 'Power utility contract',
      amount: -90,
      category: 'Utilities',
      type: 'expense',
      currency: 'EUR',
      recurringSourceId: 'rt-fixed-power',
    },
    {
      id: 'tx-bill-linked',
      accountId: 'chk-1',
      date: '2026-05-10',
      description: 'Boiler check',
      amount: -240,
      category: 'Utilities',
      type: 'expense',
      currency: 'EUR',
    },
    {
      id: 'tx-pending-food',
      accountId: 'cc-1',
      date: '2026-06-29',
      description: 'Pending auth',
      amount: -500,
      category: 'Food & Groceries',
      type: 'expense',
      currency: 'EUR',
      isPending: true,
    },
    {
      id: 'tx-excluded-oneoff',
      accountId: 'chk-1',
      date: '2026-06-14',
      description: 'Party catering one-off',
      amount: -800,
      category: 'Food & Groceries',
      type: 'expense',
      currency: 'EUR',
      excludeFromBudget: true,
    },
    {
      id: 'tx-transfer',
      accountId: 'chk-1',
      date: '2026-06-05',
      description: 'Transfer',
      amount: -1000,
      category: 'Food & Groceries',
      type: 'expense',
      currency: 'EUR',
      transferId: 'tr-1',
    },
  );

  const insights = analyzeCategorySpending({
    accounts: [checking, card],
    transactions: txs,
    categories,
    recurringTransactions: [fixedUtilitySeries],
    billsAndPayments: [bill],
    convert,
    today,
  });

  const food = insights.find(i => i.categoryName === 'Food & Groceries');
  assert.ok(food, 'Food & Groceries insight present');
  assert.equal(food.monthsAvailable, 12);
  assert.equal(food.incompleteHistory, false);
  assert.equal(food.avg3m, 600);
  assert.equal(food.avg6m, 500);
  assert.equal(food.avg12m, 491.67);
  assert.equal(food.medianMonthly, 400);
  assert.equal(food.trendPct, 50);
  assert.equal(food.seasonal.peakMonth, 12);
  assert.equal(food.seasonal.peakMonthName, 'Dec');
  assert.equal(food.accountBreakdown.length, 2);
  assert.equal(food.accountBreakdown[0].accountId, 'chk-1');
  assert.equal(food.accountBreakdown[0].sharePct, 75);
  assert.equal(food.accountBreakdown[1].sharePct, 25);

  const utils = insights.find(i => i.categoryName === 'Utilities');
  assert.ok(utils, 'Utilities insight still records excluded fixed total without turning into variable allowance');
  assert.equal(utils.excludedFixedTotal, 330);
  assert.equal(utils.excludedFixedCount, 2);
  assert.equal(utils.weeklyFromAvg3m, 0);
});

test('analyzeCategorySpending flags incomplete history when fewer than 3 completed months exist', () => {
  const today = new Date(2026, 6, 15);
  const txs: Transaction[] = [
    { id: 't1', accountId: 'chk-1', date: '2026-05-12', description: 'Market', amount: -150, category: 'Food & Groceries', type: 'expense', currency: 'EUR' },
    { id: 't2', accountId: 'chk-1', date: '2026-06-12', description: 'Market', amount: -210, category: 'Food & Groceries', type: 'expense', currency: 'EUR' },
  ];

  const insights = analyzeCategorySpending({
    accounts: [checking],
    transactions: txs,
    categories,
    recurringTransactions: [],
    convert,
    today,
  });

  assert.equal(insights.length, 1);
  assert.equal(insights[0].monthsAvailable, 2);
  assert.equal(insights[0].incompleteHistory, true);
  assert.equal(insights[0].observedAvg, 180);
});

test('backtestWeeklyEstimate is strictly causal (zero lookahead)', () => {
  const base = [100, 110, 95, 105, 120, 100, 115, 108, 102, 112];
  const mutatedFuture = [100, 110, 95, 105, 120, 9999, 8888, 7777, 6666, 5555];

  const resA = backtestWeeklyEstimate(base);
  const resB = backtestWeeklyEstimate(mutatedFuture);

  // Predictions for indices 1..5 must be bit-for-bit identical even though indices 5..9 changed wildly.
  for (let idx = 0; idx < 5; idx += 1) {
    assert.equal(
      resA.predictions[idx].predicted,
      resB.predictions[idx].predicted,
      `prediction at step ${idx} must not see index >= 5`,
    );
  }
  assert.equal(resA.weeksEvaluated, 9);
  assert.equal(resA.uncertainty, 'low');
});

test('suggestSpendingAllowances is advisory-only (A03) and supports dismiss & reset', () => {
  const today = new Date(2026, 6, 15);
  const txs: Transaction[] = [
    { id: 't1', accountId: 'chk-1', date: '2026-04-10', description: 'Market', amount: -260, category: 'Food & Groceries', type: 'expense', currency: 'EUR' },
    { id: 't2', accountId: 'chk-1', date: '2026-05-10', description: 'Market', amount: -260, category: 'Food & Groceries', type: 'expense', currency: 'EUR' },
    { id: 't3', accountId: 'chk-1', date: '2026-06-10', description: 'Market', amount: -260, category: 'Food & Groceries', type: 'expense', currency: 'EUR' },
  ];
  const recurring: RecurringTransaction[] = [];

  const end = new Date(2026, 7, 31);
  const forecastArgs = {
    recurring,
    overrides: [],
    bills: [],
    accounts: [checking],
    categories,
    transactions: txs,
  };
  const beforeForecast = forecastFromData(forecastArgs, [checking], [], [], today, end, convert);

  const insights = analyzeCategorySpending({
    accounts: [checking],
    transactions: txs,
    categories,
    recurringTransactions: recurring,
    convert,
    today,
  });

  const suggested = suggestSpendingAllowances(insights, recurring, [checking], convert, []);
  assert.equal(suggested.length, 1);
  assert.equal(suggested[0].categoryName, 'Food & Groceries');
  assert.equal(suggested[0].recommendedWeeklyAmount, 60);

  // Forecast remains completely untouched by historical analysis & suggestions (A03):
  const afterForecast = forecastFromData(forecastArgs, [checking], [], [], today, end, convert);
  assert.deepEqual(afterForecast.events, beforeForecast.events);
  assert.equal(afterForecast.days.at(-1)?.total, beforeForecast.days.at(-1)?.total);
  assert.equal(recurring.length, 0);

  // Dismiss and reset behavior:
  const dismissed = suggestSpendingAllowances(insights, recurring, [checking], convert, [suggested[0].id]);
  assert.equal(dismissed.length, 0);
  const restored = suggestSpendingAllowances(insights, recurring, [checking], convert, []);
  assert.equal(restored.length, 1);
});

test('forecastAllowanceCoverage distinguishes covered, missing allowances with history, and empty expenditure data (A87)', () => {
  const empty = forecastAllowanceCoverage([], [], [checking]);
  assert.equal(empty.status, 'no-expenditure-data');
  assert.equal(empty.hasActiveAllowances, false);
  assert.equal(empty.hasHistoricalVariableSpend, false);

  const withHistory = forecastAllowanceCoverage(
    [],
    [{ id: 't1', accountId: 'chk-1', date: '2026-06-10', description: 'Market', amount: -50, category: 'Food & Groceries', type: 'expense', currency: 'EUR' }],
    [checking],
  );
  assert.equal(withHistory.status, 'no-allowances');
  assert.equal(withHistory.hasActiveAllowances, false);
  assert.equal(withHistory.hasHistoricalVariableSpend, true);

  const allowance: RecurringTransaction = {
    id: 'alw-1',
    accountId: 'chk-1',
    description: 'Groceries allowance',
    amount: 120,
    category: 'Food & Groceries',
    type: 'expense',
    currency: 'EUR',
    frequency: 'weekly',
    startDate: '2026-07-01',
    nextDueDate: '2026-07-08',
    weekendAdjustment: 'on',
    spendingAllowance: { kind: 'allowance', mode: 'manual' },
  };
  const covered = forecastAllowanceCoverage([allowance], [], [checking]);
  assert.equal(covered.status, 'covered');
  assert.equal(covered.activeCount, 1);
});
