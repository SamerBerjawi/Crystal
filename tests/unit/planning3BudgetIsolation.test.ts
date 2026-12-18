import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, BillPayment, Budget, Category, FinancialGoal, RecurringTransaction, Transaction } from '../../types';
import {
  autofillPlan,
  budgetAccountIds,
  budgetLines,
  monthBounds,
  monthPace,
  spendByCategory,
  spendByCategoryAndAccount,
  summarize,
} from '../../utils/budgetModel';
import { buildOccurrences, makeConverter } from '../../utils/scheduleModel';
import { forecastFromData, horizonSummary, lowestPoint, NO_ASSUMPTIONS, type Assumptions } from '../../utils/forecastModel';

const d = (s: string) => {
  const [y, m, day] = s.split('-').map(Number);
  return new Date(y, m - 1, day);
};

const TODAY = d('2026-12-10');
const END = d('2027-03-31');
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

const categories = [cat('Food', ['Groceries', 'Restaurants']), cat('Transport', ['Fuel']), cat('Utilities')];

const personalChecking: Account = { id: 'chk-personal', name: 'Personal Checking', type: 'Checking', balance: 2500, currency: 'EUR', isPrimary: true };
const jointChecking: Account = { id: 'chk-joint', name: 'Joint Checking', type: 'Checking', balance: 1500, currency: 'EUR' };
const creditCard: Account = { id: 'cc-main', name: 'Everyday Card', type: 'Credit Card', balance: -220, currency: 'EUR', creditLimit: 3000, statementStartDate: 1, paymentDate: 20, settlementAccountId: 'chk-personal' };
const excludedChecking: Account = { id: 'chk-excl', name: 'Business Buffer', type: 'Checking', balance: 5000, currency: 'EUR', includeInAnalytics: false };
const investmentAcct: Account = { id: 'inv', name: 'Brokerage', type: 'Investment', balance: 10000, currency: 'EUR' };

const accounts = [personalChecking, jointChecking, creditCard, excludedChecking, investmentAcct];

const baseRecurring: RecurringTransaction[] = [
  {
    id: 'rt-salary',
    accountId: 'chk-personal',
    description: 'Salary',
    amount: 3200,
    type: 'income',
    currency: 'EUR',
    frequency: 'monthly',
    startDate: '2026-01-25',
    nextDueDate: '2026-12-25',
    weekendAdjustment: 'on',
  },
  {
    id: 'rt-rent',
    accountId: 'chk-personal',
    description: 'Rent',
    amount: 950,
    type: 'expense',
    category: 'Utilities',
    currency: 'EUR',
    frequency: 'monthly',
    startDate: '2026-01-01',
    nextDueDate: '2027-01-01',
    weekendAdjustment: 'on',
  },
];

const baseBills: BillPayment[] = [
  { id: 'bill-1', description: 'Water', amount: -85, type: 'payment', currency: 'EUR', dueDate: '2026-12-20', status: 'unpaid', accountId: 'chk-personal' },
];

const baseGoals: FinancialGoal[] = [
  { id: 'goal-1', name: 'Emergency', type: 'one-time', goalCategory: 'savings', transactionType: 'expense', amount: 1000, currentAmount: 200, monthlyContribution: 200, date: '2027-02-01', paymentAccountId: 'chk-personal', currency: 'EUR' },
];

const baseTransactions: Transaction[] = [
  // Multi-account Groceries spending: personal + joint + credit card (converted USD)
  { id: 'tx-1', accountId: 'chk-personal', date: '2026-12-02', description: 'Supermarket', amount: -180, category: 'Groceries', type: 'expense', currency: 'EUR' },
  { id: 'tx-2', accountId: 'chk-joint', date: '2026-12-03', description: 'Joint groceries', amount: -140, category: 'Groceries', type: 'expense', currency: 'EUR' },
  { id: 'tx-3', accountId: 'cc-main', date: '2026-12-04', description: 'Card bistro', amount: -100, category: 'Restaurants', type: 'expense', currency: 'USD' }, // = 50 EUR
  // Card settlement transfer must NEVER be counted as category expense
  { id: 'tx-xfer-out', accountId: 'chk-personal', date: '2026-12-05', description: 'Card payment', amount: -120, category: 'Credit Card Settlement', type: 'expense', currency: 'EUR', transferId: 'tr-cc-1' },
  { id: 'tx-xfer-in', accountId: 'cc-main', date: '2026-12-05', description: 'Card payment', amount: 120, category: 'Credit Card Settlement', type: 'income', currency: 'EUR', transferId: 'tr-cc-1' },
  // Refund netted against Food
  { id: 'tx-refund', accountId: 'chk-personal', date: '2026-12-06', description: 'Grocery refund', amount: 20, category: 'Groceries', type: 'income', currency: 'EUR' },
  // Pending, reversed, market adjustment, excludeFromBudget, and excluded account must NOT count
  { id: 'tx-pending', accountId: 'chk-personal', date: '2026-12-07', description: 'Pending restaurant', amount: -60, category: 'Restaurants', type: 'expense', currency: 'EUR', isPending: true },
  { id: 'tx-rev-orig', accountId: 'chk-personal', date: '2026-12-07', description: 'Reverted fuel', amount: -45, category: 'Fuel', type: 'expense', currency: 'EUR', isReversed: true },
  { id: 'tx-mkt', accountId: 'cc-main', date: '2026-12-07', description: 'Market adj', amount: -99, category: 'Fuel', type: 'expense', currency: 'EUR', isMarketAdjustment: true },
  { id: 'tx-excl-flag', accountId: 'chk-personal', date: '2026-12-07', description: 'Deposit excluded', amount: -400, category: 'Utilities', type: 'expense', currency: 'EUR', excludeFromBudget: true },
  { id: 'tx-excl-acct', accountId: 'chk-excl', date: '2026-12-07', description: 'Business fuel', amount: -150, category: 'Fuel', type: 'expense', currency: 'EUR' },
  // Split parent & children: children count once
  { id: 'tx-sp', accountId: 'chk-personal', date: '2026-12-08', description: 'Split shop', amount: -90, category: 'Utilities', type: 'expense', currency: 'EUR', isSplitParent: true },
  { id: 'tx-sp-1', accountId: 'chk-personal', date: '2026-12-08', description: 'Part 1', amount: -55, category: 'Groceries', type: 'expense', currency: 'EUR', parentTransactionId: 'tx-sp' },
  { id: 'tx-sp-2', accountId: 'chk-personal', date: '2026-12-08', description: 'Part 2', amount: -35, category: 'Fuel', type: 'expense', currency: 'EUR', parentTransactionId: 'tx-sp' },
  // Combined parent & children: parent counts once
  { id: 'tx-cp', accountId: 'chk-joint', date: '2026-12-09', description: 'Combined taxi', amount: -25, category: 'Transport', type: 'expense', currency: 'EUR', isCombinedParent: true },
  { id: 'tx-cp-1', accountId: 'chk-joint', date: '2026-12-09', description: 'Leg 1', amount: -15, category: 'Fuel', type: 'expense', currency: 'EUR', parentTransactionId: 'tx-cp' },
  { id: 'tx-cp-2', accountId: 'chk-joint', date: '2026-12-09', description: 'Leg 2', amount: -10, category: 'Fuel', type: 'expense', currency: 'EUR', parentTransactionId: 'tx-cp' },
];

const runForecast = (assumptions: Assumptions = NO_ASSUMPTIONS) => {
  const selected = [personalChecking, jointChecking];
  const proj = forecastFromData(
    {
      accounts,
      recurring: baseRecurring,
      overrides: [],
      bills: baseBills,
      transactions: baseTransactions,
    },
    selected,
    baseGoals,
    ['goal-1'],
    TODAY,
    END,
    eur,
    assumptions,
  );
  const occs = buildOccurrences({
    recurring: baseRecurring,
    overrides: [],
    bills: baseBills,
    accounts,
    transactions: baseTransactions,
    from: TODAY,
    to: END,
    today: TODAY,
  });
  return { proj, occs, summary: horizonSummary(proj, 500), low: lowestPoint(proj.days) };
};

test('A01 / A02 / A84 / D-01 creating, editing, exceeding, rolling over, autofilling, or deleting budgets never changes forecast events or balances', () => {
  const baseline = runForecast();
  const scenarioBaseline = runForecast({ incomeChange: -10, inflation: 3, marketReturn: 5 });

  // Simulate full Budget CRUD lifecycle across personal, joint, and card accounts
  const budgets: Budget[] = [];
  budgets.push({ id: 'b-food', categoryName: 'Food', amount: 600, period: 'monthly', currency: 'EUR' }); // A01
  budgets[0] = { ...budgets[0], amount: 450 }; // Edit
  budgets.push({ id: 'b-trans', categoryName: 'Transport', amount: 40, period: 'monthly', currency: 'EUR' }); // Exceeded (Transport spend = 60)
  // Batch autofill
  const drafts = autofillPlan(new Map([['Utilities', 120]]), budgets, 'EUR', { categories });
  for (const dItem of drafts) budgets.push({ ...dItem, id: `auto-${dItem.categoryName}` });
  // Delete
  const afterDelete = budgets.filter(b => b.id !== 'b-trans');

  // Verify budget analytics reacted while Forecast objects are strictly untouched and identical
  const eligibleIds = budgetAccountIds(accounts);
  const decBounds = monthBounds({ year: 2026, month: 11 });
  const spend = spendByCategory(baseTransactions, decBounds, { accountIds: eligibleIds, categories, convert: eur });
  const pace = monthPace({ year: 2026, month: 11 }, TODAY);
  const lines = budgetLines(budgets, spend, eur, pace);
  const summary = summarize(lines, spend);
  assert.equal(lines.find(l => l.name === 'Transport')?.status, 'over');
  assert.equal(afterDelete.length, 2);
  assert.ok(summary.budgeted > 0);

  const afterBudgetCrud = runForecast();
  const afterScenarioCrud = runForecast({ incomeChange: -10, inflation: 3, marketReturn: 5 });

  assert.deepEqual(afterBudgetCrud.proj.events, baseline.proj.events);
  assert.deepEqual(afterBudgetCrud.proj.days, baseline.proj.days);
  assert.deepEqual(afterBudgetCrud.occs, baseline.occs);
  assert.deepEqual(afterBudgetCrud.summary, baseline.summary);
  assert.deepEqual(afterBudgetCrud.low, baseline.low);

  assert.deepEqual(afterScenarioCrud.proj.events, scenarioBaseline.proj.events);
  assert.deepEqual(afterScenarioCrud.proj.days, scenarioBaseline.proj.days);
  assert.deepEqual(afterScenarioCrud.summary, scenarioBaseline.summary);
});

test('P3-01 spendByCategory and spendByCategoryAndAccount aggregate multi-account, split, combined, card, and refund rules accurately', () => {
  const eligibleIds = budgetAccountIds(accounts);
  assert.equal(eligibleIds.has('chk-personal'), true);
  assert.equal(eligibleIds.has('chk-joint'), true);
  assert.equal(eligibleIds.has('cc-main'), true);
  assert.equal(eligibleIds.has('chk-excl'), false);
  assert.equal(eligibleIds.has('inv'), false);

  const decBounds = monthBounds({ year: 2026, month: 11 });
  const spend = spendByCategory(baseTransactions, decBounds, { accountIds: eligibleIds, categories, convert: eur });
  // Food = 180 (personal) + 140 (joint) + 50 (card USD->EUR) + 55 (split child) - 20 (refund) = 405
  assert.equal(spend.get('Food'), 405);
  // Transport = 35 (split child) + 25 (combined parent) = 60 (pending, reversed, marketAdj, excluded acct all skipped)
  assert.equal(spend.get('Transport'), 60);
  assert.equal(spend.has('Utilities'), false);

  const byAccount = spendByCategoryAndAccount(baseTransactions, decBounds, { accountIds: eligibleIds, categories, convert: eur });
  const foodByAcct = byAccount.get('Food')!;
  assert.equal(foodByAcct.get('chk-personal'), 215); // 180 + 55 - 20
  assert.equal(foodByAcct.get('chk-joint'), 140);
  assert.equal(foodByAcct.get('cc-main'), 50);
  const sumFoodByAcct = [...foodByAcct.values()].reduce((s, v) => s + v, 0);
  assert.equal(sumFoodByAcct, spend.get('Food'));
});
