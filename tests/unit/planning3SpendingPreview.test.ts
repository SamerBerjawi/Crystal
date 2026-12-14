import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  Account,
  Budget,
  Category,
  RecurringTransaction,
  RecurringTransactionOverride,
  Transaction,
} from '../../types';
import { buildOccurrences } from '../../utils/scheduleModel';
import {
  buildSpendingCoveragePreview,
  detectAllowanceCollisions,
} from '../../utils/spendingAllowances';
import { monthPace, simulateBudgetAdjustment, spendByCategory } from '../../utils/budgetModel';
import { forecastFromData } from '../../utils/forecastModel';

const personalChecking: Account = {
  id: 'chk-personal',
  name: 'Personal Checking',
  type: 'Checking',
  balance: 2500,
  currency: 'EUR',
  isPrimary: true,
};

const jointGbp: Account = {
  id: 'chk-joint-gbp',
  name: 'Joint GBP',
  type: 'Checking',
  balance: 1000,
  currency: 'GBP',
};

const everydayCard: Account = {
  id: 'cc-everyday',
  name: 'Everyday Card',
  type: 'Credit Card',
  balance: -300,
  currency: 'EUR',
};

const categories: Category[] = [
  { id: 'cat-food', name: 'Food & Groceries', classification: 'expense', subCategories: [], icon: 'utensils', color: '#16a34a' },
  { id: 'cat-home', name: 'Housing', classification: 'expense', subCategories: [], icon: 'home', color: '#2563eb' },
];

// Display currency EUR; GBP = 1.2 EUR
const convertEur = (amount: number, currency: string) => (currency === 'GBP' ? Number((amount * 1.2).toFixed(2)) : amount);

test('buildSpendingCoveragePreview computes week and month views in native currencies, splitting multi-account allowances and excluding allowances from knownScheduled', () => {
  const today = new Date(2026, 6, 8); // Wednesday 2026-07-08 -> week Mon 2026-07-06..Sun 2026-07-12
  const splitAllowance: RecurringTransaction = {
    id: 'alw-split',
    accountId: 'chk-personal',
    description: 'Weekly groceries',
    amount: 200,
    category: 'Food & Groceries',
    type: 'expense',
    currency: 'EUR',
    frequency: 'weekly',
    startDate: '2026-07-06',
    nextDueDate: '2026-07-06',
    weekendAdjustment: 'on',
    spendingAllowance: {
      kind: 'allowance',
      mode: 'manual',
      accountAllocations: [
        { accountId: 'chk-personal', amount: 120 },
        { accountId: 'chk-joint-gbp', amount: 80 },
      ],
    },
  };

  const rent: RecurringTransaction = {
    id: 'rt-rent',
    accountId: 'chk-personal',
    description: 'Monthly Rent',
    amount: 950,
    category: 'Housing',
    type: 'expense',
    currency: 'EUR',
    frequency: 'monthly',
    startDate: '2026-07-01',
    nextDueDate: '2026-07-25',
    dueDateOfMonth: 25,
    weekendAdjustment: 'on',
  };

  const txs: Transaction[] = [
    // Booked spend in week: 60 - 10 refund = 50 on Personal
    { id: 'tx-1', accountId: 'chk-personal', date: '2026-07-07', description: 'Market', amount: -60, category: 'Food & Groceries', type: 'expense', currency: 'EUR' },
    { id: 'tx-ref', accountId: 'chk-personal', date: '2026-07-08', description: 'Market refund', amount: 10, category: 'Food & Groceries', type: 'income', currency: 'EUR' },
    // Pending authorization on card: 25
    { id: 'tx-pend', accountId: 'cc-everyday', date: '2026-07-08', description: 'Coffee pending', amount: -25, category: 'Food & Groceries', type: 'expense', currency: 'EUR', isPending: true },
  ];

  const occs = buildOccurrences({
    recurring: [splitAllowance, rent],
    overrides: [],
    bills: [],
    categories,
    accounts: [personalChecking, jointGbp, everydayCard],
    transactions: txs,
    from: new Date(2026, 6, 1),
    to: new Date(2026, 6, 31),
    today,
    includeSynthetic: false,
  });

  const week = buildSpendingCoveragePreview({
    period: 'week',
    today,
    accounts: [personalChecking, jointGbp, everydayCard],
    transactions: txs,
    categories,
    occurrences: occs,
    convert: convertEur,
  });

  assert.equal(week.periodStart, '2026-07-06');
  assert.equal(week.periodEnd, '2026-07-12');
  const personalRow = week.byAccount.find(r => r.accountId === 'chk-personal');
  const jointRow = week.byAccount.find(r => r.accountId === 'chk-joint-gbp');
  const cardRow = week.byAccount.find(r => r.accountId === 'cc-everyday');
  assert.equal(personalRow?.actualBooked, 50);
  assert.equal(personalRow?.remainingEstimate, 120);
  assert.equal(personalRow?.knownScheduled, 0);
  assert.equal(jointRow?.remainingEstimate, 80);
  assert.equal(cardRow?.pendingAuthorizations, 25);

  const month = buildSpendingCoveragePreview({
    period: 'month',
    today,
    accounts: [personalChecking, jointGbp, everydayCard],
    transactions: txs,
    categories,
    occurrences: occs,
    convert: convertEur,
  });
  const personalMonth = month.byAccount.find(r => r.accountId === 'chk-personal');
  assert.equal(personalMonth?.knownScheduled, 950);
  // 4 Mondays in July 2026 (6, 13, 20, 27) -> 4 * 120 = 480 on Personal
  assert.equal(personalMonth?.remainingEstimate, 480);
  assert.equal(month.totals.actualBooked, 50);
  assert.equal(month.totals.pendingAuthorizations, 25);
  assert.equal(month.totals.knownScheduled, 950);
  assert.equal(month.totals.remainingEstimate, 800);
});

test('detectAllowanceCollisions flags duplicate allowances (A12), manual overlap (A08), card-funded separation (A15), £/€ FX mismatch (A14), and lock conflict (A86)', () => {
  const today = new Date(2026, 6, 8);
  const a1: RecurringTransaction = {
    id: 'alw-1',
    accountId: 'chk-personal',
    description: 'Groceries primary',
    amount: 150,
    category: 'Food & Groceries',
    type: 'expense',
    currency: 'EUR',
    frequency: 'weekly',
    startDate: '2026-07-06',
    nextDueDate: '2026-07-06',
    weekendAdjustment: 'on',
    spendingAllowance: {
      kind: 'allowance',
      mode: 'manual',
      eligibleAccountIds: ['chk-personal', 'cc-everyday'],
      eligibleCategories: ['Food & Groceries'],
    },
  };
  const a2: RecurringTransaction = {
    id: 'alw-2',
    accountId: 'chk-personal',
    description: 'Groceries extra',
    amount: 100,
    category: 'Food & Groceries',
    type: 'expense',
    currency: 'EUR',
    frequency: 'weekly',
    startDate: '2026-07-06',
    nextDueDate: '2026-07-06',
    weekendAdjustment: 'on',
    spendingAllowance: {
      kind: 'allowance',
      mode: 'auto',
      eligibleAccountIds: ['chk-personal'],
      eligibleCategories: ['Food & Groceries'],
    },
  };

  // Manual lock override on alw-2 while actual spend is €40 -> auto suggests €60, lock keeps €75 -> lockConflict!
  const lockOverride: RecurringTransactionOverride = {
    recurringTransactionId: 'alw-2',
    originalDate: '2026-07-06',
    amount: 75,
    revision: 1,
    updatedAt: '2026-07-08T10:00:00.000Z',
  };

  const txs: Transaction[] = [
    // Eligible EUR tx on chk-personal -> triggers manual overlap on a1 + ambiguous ownership across a1 & a2 + auto lock conflict on a2
    { id: 'tx-e1', accountId: 'chk-personal', date: '2026-07-07', description: 'Aldi', amount: -40, category: 'Food & Groceries', type: 'expense', currency: 'EUR' },
    // Card purchase matching a1 -> triggers card-funded separation callout (A15)
    { id: 'tx-card', accountId: 'cc-everyday', date: '2026-07-07', description: 'Deli card', amount: -20, category: 'Food & Groceries', type: 'expense', currency: 'EUR' },
    // £ GBP foreign spend against EUR allowance -> currency mismatch callout (A14)
    { id: 'tx-fx', accountId: 'chk-personal', date: '2026-07-07', description: 'London cafe', amount: -15, category: 'Food & Groceries', type: 'expense', currency: 'GBP' },
  ];

  const occs = buildOccurrences({
    recurring: [a1, a2],
    overrides: [lockOverride],
    bills: [],
    categories,
    accounts: [personalChecking, everydayCard],
    transactions: txs,
    from: new Date(2026, 6, 6),
    to: new Date(2026, 6, 12),
    today,
    includeSynthetic: false,
  });

  const collisions = detectAllowanceCollisions({
    recurringTransactions: [a1, a2],
    occurrences: occs,
    accounts: [personalChecking, everydayCard],
  });

  const kinds = new Set(collisions.map(c => c.kind));
  assert.ok(kinds.has('duplicate-allowance'), 'duplicate allowance detected');
  assert.ok(kinds.has('ambiguous-ownership'), 'ambiguous ownership detected');
  assert.ok(kinds.has('manual-overlap'), 'manual overlap detected');
  assert.ok(kinds.has('card-funded-separation'), 'card-funded separation detected');
  assert.ok(kinds.has('currency-mismatch'), 'FX mismatch detected');
  assert.ok(kinds.has('lock-conflict'), 'manual lock conflict detected');
});

test('simulateBudgetAdjustment proposes weekly allowance updates without mutating budgets, recurring allowances, or Forecast (A84)', () => {
  const today = new Date(2026, 6, 8);
  const budgets: Budget[] = [
    { id: 'b-food', categoryName: 'Food & Groceries', categoryId: 'cat-food', amount: 520, period: 'monthly', currency: 'EUR' },
  ];
  const allowance: RecurringTransaction = {
    id: 'alw-food',
    accountId: 'chk-personal',
    description: 'Groceries allowance',
    amount: 120,
    category: 'Food & Groceries',
    type: 'expense',
    currency: 'EUR',
    frequency: 'weekly',
    startDate: '2026-07-06',
    nextDueDate: '2026-07-06',
    weekendAdjustment: 'on',
    spendingAllowance: { kind: 'allowance', mode: 'manual', originBudgetCategory: 'Food & Groceries' },
  };

  const end = new Date(2026, 7, 31);
  const beforeForecast = forecastFromData(
    { recurring: [allowance], overrides: [], bills: [], accounts: [personalChecking], categories, transactions: [] },
    [personalChecking],
    [],
    [],
    today,
    end,
    convertEur,
  );

  const spend = spendByCategory([], { from: '2026-07-01', to: '2026-07-31' }, {
    accountIds: new Set(['chk-personal']),
    categories,
    convert: convertEur,
  });

  const sim = simulateBudgetAdjustment(
    budgets,
    { 'b-food': 650 },
    spend,
    convertEur,
    monthPace({ year: 2026, month: 6 }, today),
    [allowance],
    'EUR',
  );

  assert.equal(sim.deltaBudgeted, 130);
  assert.equal(sim.proposedAllowanceUpdates.length, 1);
  assert.equal(sim.proposedAllowanceUpdates[0].allowanceId, 'alw-food');
  assert.equal(sim.proposedAllowanceUpdates[0].proposedWeeklyAmount, 150);

  // Original budget & allowance remain untouched; Forecast remains identical!
  assert.equal(budgets[0].amount, 520);
  assert.equal(allowance.amount, 120);
  const afterForecast = forecastFromData(
    { recurring: [allowance], overrides: [], bills: [], accounts: [personalChecking], categories, transactions: [] },
    [personalChecking],
    [],
    [],
    today,
    end,
    convertEur,
  );
  assert.deepEqual(afterForecast.events, beforeForecast.events);
  assert.equal(afterForecast.days.at(-1)?.total, beforeForecast.days.at(-1)?.total);
});
