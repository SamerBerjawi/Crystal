import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, Budget, Category, RecurringTransaction, Transaction } from '../../types';
import {
  annualBudgetPlan,
  applyBudgetRollover,
  budgetAccountIds,
  effectiveBudgetAmount,
  forecastMonthEnd,
  monthBounds,
  monthPace,
  scheduledCategoryContext,
  simulateBudgetAdjustment,
  spendByCategory,
} from '../../utils/budgetModel';
import { buildOccurrences, makeConverter } from '../../utils/scheduleModel';

const d = (s: string) => {
  const [y, m, day] = s.split('-').map(Number);
  return new Date(y, m - 1, day);
};

const eur = makeConverter('EUR', { EUR: 1, USD: 0.5 });

const cat = (name: string, subs: string[] = []): Category => ({
  id: name.toLowerCase(),
  name,
  color: '#2F5C50',
  classification: 'expense',
  subCategories: subs.map(s => ({
    id: s.toLowerCase(),
    name: s,
    color: '#2F5C50',
    classification: 'expense',
    subCategories: [],
    parentId: name.toLowerCase(),
  })),
});

const categories = [cat('Housing', ['Rent']), cat('Food', ['Groceries']), cat('Entertainment')];

const accounts: Account[] = [
  { id: 'chk', name: 'Checking', type: 'Checking', balance: 4000, currency: 'EUR', isPrimary: true },
  { id: 'cc', name: 'Card', type: 'Credit Card', balance: -300, currency: 'EUR', statementStartDate: 1, paymentDate: 20, settlementAccountId: 'chk', creditLimit: 2000 },
];

test('P3-02 seasonal limits and rollover apply per month and never go negative', () => {
  const budgets: Budget[] = [
    {
      id: 'b-food',
      categoryName: 'Food',
      amount: 500,
      period: 'monthly',
      currency: 'EUR',
      classification: 'essential',
      seasonalAmounts: { '12': 750 }, // December boost
      rollover: true,
    },
    {
      id: 'b-ent',
      categoryName: 'Entertainment',
      amount: 100,
      period: 'monthly',
      currency: 'EUR',
      classification: 'discretionary',
    },
  ];

  assert.equal(effectiveBudgetAmount(budgets[0], { year: 2026, month: 10 }), 500);
  assert.equal(effectiveBudgetAmount(budgets[0], { year: 2026, month: 11 }), 750);

  // Nov spend: Food spent 420 (80 left), Ent spent 150 (50 over)
  const prevSpend = new Map([['Food', 420], ['Entertainment', 150]]);

  // Without global rollover: only Food (rollover: true) carries +80 onto Dec's seasonal 750 = 830
  const perBudgetOnly = applyBudgetRollover(budgets, prevSpend, { year: 2026, month: 11 }, eur, false, 'EUR');
  assert.equal(perBudgetOnly[0].hasSeasonalOverride, true);
  assert.equal(perBudgetOnly[0].rolloverDelta, 80);
  assert.equal(perBudgetOnly[0].effectiveLimit, 830);
  assert.equal(perBudgetOnly[1].rolloverApplied, false);
  assert.equal(perBudgetOnly[1].effectiveLimit, 100);

  // With global rollover: Ent carries -50 onto 100 = 50; if Nov Ent was 260 (-160 delta), effective floored at 0
  const heavyOverspend = applyBudgetRollover(
    budgets,
    new Map([['Food', 420], ['Entertainment', 260]]),
    { year: 2026, month: 11 },
    eur,
    true,
    'EUR',
  );
  assert.equal(heavyOverspend[1].rolloverDelta, -160);
  assert.equal(heavyOverspend[1].effectiveLimit, 0);
});

test('P3-02 scheduledCategoryContext excludes card settlements and transfers while forecastMonthEnd separates fixed rent from variable spend', () => {
  const today = d('2026-12-10');
  const recurring: RecurringTransaction[] = [
    {
      id: 'rt-rent',
      accountId: 'chk',
      description: 'Rent',
      amount: 1000,
      type: 'expense',
      category: 'Rent',
      currency: 'EUR',
      frequency: 'monthly',
      startDate: '2026-01-01',
      nextDueDate: '2026-12-01',
      weekendAdjustment: 'on',
    },
    {
      id: 'rt-internet',
      accountId: 'chk',
      description: 'Internet',
      amount: 60,
      type: 'expense',
      category: 'Housing',
      currency: 'EUR',
      frequency: 'monthly',
      startDate: '2026-01-20',
      nextDueDate: '2026-12-20',
      weekendAdjustment: 'on',
    },
    {
      id: 'rt-xfer',
      accountId: 'chk',
      toAccountId: 'cc',
      description: 'Internal transfer',
      amount: 500,
      type: 'transfer',
      currency: 'EUR',
      frequency: 'monthly',
      startDate: '2026-01-15',
      nextDueDate: '2026-12-15',
      weekendAdjustment: 'on',
    },
  ];
  const txs: Transaction[] = [
    // Rent already paid Dec 1
    { id: 'tx-rent', accountId: 'chk', date: '2026-12-01', description: 'Rent', amount: -1000, category: 'Rent', type: 'expense', currency: 'EUR', recurringSourceId: 'rt-rent', recurringOccurrenceDate: '2026-12-01' },
    // Variable groceries €100 across 10 days -> €10/day -> €310 projected variable
    { id: 'tx-groc', accountId: 'chk', date: '2026-12-05', description: 'Groceries', amount: -100, category: 'Groceries', type: 'expense', currency: 'EUR' },
    // Credit card purchase €200 in Nov (creates a synthetic cc-pmt-* statement settlement due Dec 20)
    { id: 'tx-cc-nov', accountId: 'cc', date: '2026-11-15', description: 'Nov food', amount: -200, category: 'Groceries', type: 'expense', currency: 'EUR' },
  ];

  const decMonth = { year: 2026, month: 11 };
  const bounds = monthBounds(decMonth);
  const occs = buildOccurrences({
    recurring,
    overrides: [],
    bills: [],
    accounts,
    transactions: txs,
    from: d(bounds.from),
    to: d(bounds.to),
    today,
    includeSynthetic: true,
  });

  // Verify synthetic card payment is present in occs, yet excluded from scheduledCategoryContext
  assert.ok(occs.some(o => o.source === 'card'));
  const ctx = scheduledCategoryContext(occs, bounds, categories, eur, new Set(['Housing', 'Food']));
  assert.deepEqual(ctx.byCategory.get('Housing'), { paid: 1000, due: 60 });
  assert.deepEqual(ctx.budgetedTotal, { paid: 1000, due: 60 });

  const spend = spendByCategory(txs, bounds, { accountIds: budgetAccountIds(accounts), categories, convert: eur });
  const totalSpent = (spend.get('Housing') ?? 0) + (spend.get('Food') ?? 0); // 1100
  const pace = monthPace(decMonth, today); // 10 elapsed of 31 days
  const projected = forecastMonthEnd(totalSpent, pace, ctx.budgetedTotal);
  // Rent (1000 paid) + Internet (60 due) + variable (100 / 10 * 31 = 310) = 1370 (NOT 1100 / 10 * 31 = 3410!)
  assert.equal(projected, 1370);

  // Incomplete early-month history (< 5 days) returns null
  assert.equal(forecastMonthEnd(totalSpent, monthPace(decMonth, d('2026-12-03')), ctx.budgetedTotal), null);
});

test('P3-02 annualBudgetPlan and simulateBudgetAdjustment compute accurate analytics without mutating inputs', () => {
  const budgets: Budget[] = [
    { id: 'b-house', categoryName: 'Housing', amount: 1000, period: 'monthly', currency: 'EUR', classification: 'essential' },
    { id: 'b-food', categoryName: 'Food', amount: 400, period: 'monthly', currency: 'EUR', classification: 'discretionary', seasonalAmounts: { '12': 600 } },
  ];
  const txs: Transaction[] = [
    { id: 't1', accountId: 'chk', date: '2026-06-10', description: 'Rent', amount: -1000, category: 'Rent', type: 'expense', currency: 'EUR' },
    { id: 't2', accountId: 'chk', date: '2026-06-12', description: 'Groceries', amount: -320, category: 'Groceries', type: 'expense', currency: 'EUR' },
    { id: 't3', accountId: 'chk', date: '2026-06-15', description: 'Cinema', amount: -45, category: 'Fun', type: 'expense', currency: 'EUR' },
  ];

  const plan = annualBudgetPlan(2026, budgets, txs, accounts, categories, eur, d('2026-06-20'));
  assert.equal(plan.months.length, 12);
  // Planned = 12*1000 (Housing) + 11*400 + 600 (Food) = 17000
  assert.equal(plan.totals.planned, 17000);
  assert.equal(plan.totals.essentialPlanned, 12000);
  assert.equal(plan.totals.discretionaryPlanned, 5000);
  assert.equal(plan.totals.budgetedActual, 1320);
  assert.equal(plan.totals.unbudgeted, 45);
  assert.equal(plan.categories.find(c => c.categoryName === 'Food')?.seasonalMonths, 1);

  const decSpend = new Map([['Food', 300], ['Housing', 1000]]);
  const sim = simulateBudgetAdjustment(
    budgets,
    { 'b-food': 520 },
    decSpend,
    eur,
    monthPace({ year: 2026, month: 11 }, d('2026-12-10')),
    [{ id: 'allow-1', category: 'Food', description: 'Groceries allowance', amount: 90, frequency: 'weekly', currency: 'EUR', spendingAllowance: { kind: 'allowance' } }],
    'EUR',
  );
  assert.equal(sim.baselineSummary.budgeted, 1400);
  assert.equal(sim.summary.budgeted, 1520);
  assert.equal(sim.deltaBudgeted, 120);
  assert.equal(sim.proposedAllowanceUpdates.length, 1);
  assert.equal(sim.proposedAllowanceUpdates[0].allowanceId, 'allow-1');
  assert.equal(sim.proposedAllowanceUpdates[0].proposedWeeklyAmount, 120);
  // Original budget record unchanged
  assert.equal(budgets[1].amount, 400);
});
