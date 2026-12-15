import assert from 'node:assert/strict';
import test from 'node:test';
import type { Account, BillPayment, Budget, Category, FinancialGoal, RecurringTransaction } from '../../types';
import { NO_ASSUMPTIONS, accountingBridge, forecastFromData } from '../../utils/forecastModel';
import {
  aggregateForecastBuckets,
  assumptionsForMode,
  buildForecastWaterfall,
  computeCommandDiagnostics,
} from '../../utils/forecastCommandModel';
import { annualHorizonEnd, buildAnnualPlan, type AnnualDraftIntention } from '../../utils/annualPlanner';
import { computeAccountLiquidity } from '../../utils/forecastLiquidity';
import type { Trip } from '../../utils/trips';
import { makeConverter } from '../../utils/scheduleModel';

const today = new Date(2026, 2, 1); // 2026-03-01
const convert = makeConverter('EUR');

const makeAccounts = (): Account[] => [
  { id: 'chk', name: 'Checking', type: 'Checking', balance: 2000, currency: 'EUR', isPrimary: true, status: 'open' },
  { id: 'sav', name: 'Savings', type: 'Savings', balance: 5000, currency: 'EUR', apy: 3.65, status: 'open' },
  { id: 'cc', name: 'Visa', type: 'Credit Card', balance: -300, creditLimit: 3000, currency: 'EUR', status: 'open' },
];

const CATEGORIES: Category[] = [
  { id: 'cat-groceries', name: 'Groceries', classification: 'expense', icon: 'shopping-cart-01', color: '#000', subCategories: [] },
  { id: 'cat-salary', name: 'Salary', classification: 'income', icon: 'wallet-01', color: '#000', subCategories: [] },
];

test('P5-01 & A69: Forecast modes (Committed/Expected/Conservative) isolate allowances & conditional inflows, and Budgets never affect cash', () => {
  const accounts = makeAccounts();
  const recurring: RecurringTransaction[] = [
    {
      id: 'rt-salary',
      description: 'Monthly Salary',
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
      description: 'Conditional Quarterly Bonus',
      amount: 1500,
      type: 'income',
      currency: 'EUR',
      category: 'Salary',
      accountId: 'chk',
      frequency: 'monthly',
      startDate: '2026-03-20',
      nextDueDate: '2026-03-20',
      dueDateOfMonth: 20,
      weekendAdjustment: 'on',
      incomeDetails: { kind: 'bonus', conditional: true },
    },
    {
      id: 'rt-groceries',
      description: 'Weekly Groceries Allowance',
      amount: 100,
      type: 'expense',
      currency: 'EUR',
      category: 'Groceries',
      accountId: 'chk',
      frequency: 'weekly',
      startDate: '2026-03-04',
      nextDueDate: '2026-03-04',
      weekendAdjustment: 'on',
      spendingAllowance: { kind: 'allowance', mode: 'manual' },
    },
  ];
  const bills: BillPayment[] = [
    { id: 'bill-rent', description: 'Rent', amount: -1200, type: 'payment', currency: 'EUR', dueDate: '2026-03-10', status: 'unpaid', accountId: 'chk' },
    { id: 'bill-xfer', description: 'Save transfer', amount: -400, type: 'transfer', currency: 'EUR', dueDate: '2026-03-26', status: 'unpaid', accountId: 'chk', toAccountId: 'sav' },
  ];

  const end = new Date(2026, 2, 31);
  const run = (assumptions = NO_ASSUMPTIONS) => forecastFromData(
    { recurring, overrides: [], bills, invoices: [], categories: CATEGORIES, accounts, transactions: [] },
    accounts, [], [], today, end, convert, assumptions,
  );

  const expected = run(assumptionsForMode('expected'));
  const committed = run(assumptionsForMode('committed'));
  const conservative = run(assumptionsForMode('conservative'));

  // Expected includes Bonus (+1500) + Salary (+3000) - Rent (-1200) - 4×Weekly groceries (-400).
  assert.equal(expected.events.some(e => e.certainty === 'conditional'), true);
  assert.equal(expected.events.some(e => e.certainty === 'estimated'), true);

  // Committed excludes both conditional bonus and spending allowance!
  assert.equal(committed.events.some(e => e.certainty === 'conditional'), false);
  assert.equal(committed.events.some(e => e.certainty === 'estimated'), false);

  // Conservative (A69) excludes conditional bonus and stresses explicit allowances (+10%) while keeping expected unchanged.
  assert.equal(conservative.events.some(e => e.certainty === 'conditional'), false);
  const allowanceEventCons = conservative.events.find(e => e.certainty === 'estimated');
  const allowanceEventExp = expected.events.find(e => e.certainty === 'estimated');
  assert.ok(allowanceEventCons && allowanceEventExp);
  assert.ok(Math.abs(allowanceEventCons.amount) > Math.abs(allowanceEventExp.amount));

  const liquidity = computeAccountLiquidity({ projection: conservative, accounts, convert, globalCushion: 200 });
  const diag = computeCommandDiagnostics(conservative, expected, liquidity);
  assert.equal(diag.excludedConditionalCount, 1);
  assert.equal(diag.excludedConditionalTotal, 1500);
});

test('P5-02 & A71: Monthly chart aggregation retains intra-period low and waterfall reconciles cash vs valuation & reserves', () => {
  const accounts = makeAccounts().slice(0, 2); // chk (2000) + sav (5000)
  const bills: BillPayment[] = [
    // Mid-month spike drives checking and aggregate cash negative even though salary on 28th closes well above 2000.
    { id: 'bill-dip', description: 'Heavy tax bill', amount: -7300, type: 'payment', currency: 'EUR', dueDate: '2026-03-15', status: 'unpaid', accountId: 'chk' },
    { id: 'bill-pay', description: 'Late month paycheck', amount: 8500, type: 'deposit', currency: 'EUR', dueDate: '2026-03-28', status: 'unpaid', accountId: 'chk' },
    { id: 'bill-int', description: 'Sweep to savings', amount: -500, type: 'transfer', currency: 'EUR', dueDate: '2026-03-29', status: 'unpaid', accountId: 'chk', toAccountId: 'sav' },
  ];
  const goals: FinancialGoal[] = [
    {
      id: 'goal-res',
      name: 'Roof reserve',
      type: 'one-time',
      transactionType: 'expense',
      goalCategory: 'expense',
      goalKind: 'virtual-reserve',
      isVirtualReserve: true,
      amount: 1000,
      currentAmount: 400,
      currency: 'EUR',
      date: '2026-06-01',
      paymentAccountId: 'sav',
      reserveAccountId: 'sav',
    },
  ];
  const end = new Date(2026, 3, 15);
  const projection = forecastFromData(
    { recurring: [], overrides: [], bills, invoices: [], categories: CATEGORIES, accounts, transactions: [] },
    accounts, goals, ['goal-res'], today, end, convert, NO_ASSUMPTIONS,
    { globalCushion: 500 },
  );

  const buckets = aggregateForecastBuckets(projection.days, 'monthly', 500, undefined, projection.start);
  const march = buckets.find(b => b.key === '2026-03');
  assert.ok(march, 'March bucket exists');
  assert.ok(march.closingCash > 7000, `Month-end closes high (${march.closingCash})`);
  assert.ok(march.minCash < 0, `True mid-month deficit (${march.minCash}) MUST NOT be hidden by monthly aggregation`);
  assert.equal(march.minDate, '2026-03-15');
  assert.equal(march.hidesLowerDip, true);
  assert.equal(march.hasIntraPeriodRisk, true);

  const bridge = accountingBridge(projection, makeAccounts(), undefined, convert);
  const wf = buildForecastWaterfall(projection, makeAccounts(), bridge);
  assert.equal(wf.reconcilesExact, true);
  assert.equal(wf.internalTransferVolume, 500);
  assert.equal(wf.availableCredit, 2700); // Credit card 3000 - 300 separated from liquid cash!
});

test('P5-07 & A84: Annual Financial Planner classifies 12/24m cash flows, isolates drafts, links trips, and ignores budgets in cash balance', () => {
  const accounts = makeAccounts().slice(0, 2);
  const recurring: RecurringTransaction[] = [
    {
      id: 'rt-sal',
      description: 'Salary',
      amount: 4000,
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
      id: 'rt-allow',
      description: 'Groceries allowance',
      amount: 150,
      type: 'expense',
      currency: 'EUR',
      category: 'Groceries',
      accountId: 'chk',
      frequency: 'weekly',
      startDate: '2026-03-04',
      nextDueDate: '2026-03-04',
      weekendAdjustment: 'on',
      spendingAllowance: { kind: 'allowance', mode: 'manual' },
    },
  ];
  const bills: BillPayment[] = [
    { id: 'b-trip', description: 'Lisbon flights', amount: -450, type: 'payment', currency: 'EUR', dueDate: '2026-05-10', status: 'unpaid', accountId: 'chk', tripId: 'trip-lisbon' },
  ];
  const goals: FinancialGoal[] = [
    { id: 'g-1', name: 'New Bike', type: 'one-time', transactionType: 'expense', goalCategory: 'expense', amount: 1200, currentAmount: 0, currency: 'EUR', date: '2026-09-01', paymentAccountId: 'chk' },
  ];
  const trips: Trip[] = [
    {
      id: 'trip-lisbon',
      name: 'Lisbon',
      defaultName: 'Lisbon',
      start: '2026-06-12',
      end: '2026-06-18',
      days: 7,
      countries: ['Portugal'],
      cities: ['Lisbon'],
      currencies: ['EUR'],
      currenciesBreakdown: [{ currency: 'EUR', originalAmount: 450, mainAmount: 450, count: 1 }],
      transactionIds: [],
      spend: 0,
      perDay: 0,
      topCategories: [],
      topMerchants: [],
      places: [],
      homePerDay: null,
    },
  ];
  const budgets: Budget[] = [
    { id: 'bud-1', categoryName: 'Dining', amount: 900, period: 'monthly', currency: 'EUR' },
  ];

  const end12 = annualHorizonEnd(today, 12);
  const projNoBudget = forecastFromData(
    { recurring, overrides: [], bills, invoices: [], categories: CATEGORIES, accounts, transactions: [] },
    accounts, goals, ['g-1'], today, end12, convert, NO_ASSUMPTIONS,
  );
  const drafts: AnnualDraftIntention[] = [
    { id: 'd-1', name: 'Language course', amount: -200, cadence: 'monthly', startMonth: '2026-04', enabled: true },
  ];

  const planWithoutDrafts = buildAnnualPlan({
    projection: projNoBudget,
    accounts,
    recurringTransactions: recurring,
    billsAndPayments: bills,
    goals,
    trips,
    budgets: [],
    convert,
    today,
    monthsCount: 12,
    globalCushion: 500,
    draftIntentions: [],
  });
  const planWithBudgetsAndDrafts = buildAnnualPlan({
    projection: projNoBudget,
    accounts,
    recurringTransactions: recurring,
    billsAndPayments: bills,
    goals,
    trips,
    budgets,
    convert,
    today,
    monthsCount: 12,
    globalCushion: 500,
    draftIntentions: drafts,
  });

  // Budgets appear as analytics benchmark ONLY — closing cash & net cash surplus remain strictly identical (A84).
  assert.equal(planWithBudgetsAndDrafts.totalBudgetBenchmark, 10800);
  assert.equal(planWithBudgetsAndDrafts.closingCash, planWithoutDrafts.closingCash);
  assert.equal(planWithBudgetsAndDrafts.totalNetCashSurplus, planWithoutDrafts.totalNetCashSurplus);

  // Draft intention shows isolated delta without mutating baseline closingCash.
  assert.equal(planWithBudgetsAndDrafts.draftEndDelta, -2200); // Apr 2026..Feb 2027 = 11 months * -200
  const lastMonth = planWithBudgetsAndDrafts.months.at(-1)!;
  assert.equal(lastMonth.draftClosingCash, Number((lastMonth.closingCash - 2200).toFixed(2)));

  // Linked goal & trip appear properly classified.
  assert.ok(planWithBudgetsAndDrafts.linkedEntities.some(e => e.kind === 'goal' && e.title === 'New Bike'));
  const linkedTrip = planWithBudgetsAndDrafts.linkedEntities.find(e => e.kind === 'trip' && e.sourceId === 'trip-lisbon');
  assert.ok(linkedTrip);
  assert.equal(linkedTrip.plannedTotalInHorizon, 450);
  assert.equal(linkedTrip.isUnscheduledTrip, false);
});
