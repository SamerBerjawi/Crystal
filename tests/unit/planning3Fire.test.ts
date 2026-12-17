import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCone, type ConeInput } from '../../utils/fireCone';
import {
  buildFireForecastScenario,
  collectDeduplicatedFireEvents,
  compareFireScenarios,
  computeFireCashInputs,
  computeFireSensitivityMatrix,
  projectFanDisplayBasis,
} from '../../utils/firePlanning3';
import type { Account, Category, FinancialGoal, Transaction } from '../../types';
import type { ForecastDay } from '../../utils/forecastModel';

const TODAY = new Date('2026-06-15T12:00:00Z');

const mkAccount = (id: string, type: Account['type'], balance: number): Account => ({
  id,
  name: id,
  type,
  currency: 'EUR',
  balance,
  includeInAnalytics: true,
});

const mkTx = (
  partial: Partial<Transaction> & Pick<Transaction, 'id' | 'accountId' | 'amount' | 'date' | 'type'>,
): Transaction => ({
  currency: 'EUR',
  description: partial.id,
  category: partial.category ?? 'Uncategorized',
  ...partial,
});

const mkCategory = (id: string, name: string, subCategories: Category[] = []): Category => ({
  id,
  name,
  color: '#2F6F4E',
  classification: 'expense',
  subCategories,
});

const EXPENSE_CATS: Category[] = [
  mkCategory('cat-housing', 'Housing', [
    mkCategory('cat-interest', 'Interest and fees'),
    mkCategory('cat-rent', 'Rent'),
  ]),
  mkCategory('cat-food', 'Food'),
];

const mkDay = (date: string, cash: number): ForecastDay => ({
  date,
  total: cash,
  cash,
  net: cash,
  byAccount: {},
  events: [],
});

test('P6-04 / A66: computeFireCashInputs separates economic savings from debt principal and near-term forecast', () => {
  const checking = mkAccount('acc-chk', 'Checking', 5000);
  const loan = mkAccount('acc-loan', 'Loan', -50000);

  // One finished month (2026-05):
  // Income: €3,200 salary
  // Groceries / Living expense: €1,300
  // Mortgage cash payment: €500 transfer (€400 principal reduction + €100 interest expense)
  // => Economic spending = €1,300 + €100 = €1,400
  // => Economic savings = €3,200 - €1,400 = €1,800 (builds net worth via cash + equity)
  // => Principal paid = €400
  // => Cash surplus after principal = €1,800 - €400 = €1,400 (available cash flow to invest)
  const txs: Transaction[] = [
    mkTx({ id: 'tx-inc', accountId: 'acc-chk', amount: 3200, date: '2026-05-01', type: 'income', category: 'Salary' }),
    mkTx({ id: 'tx-food', accountId: 'acc-chk', amount: -1300, date: '2026-05-10', type: 'expense', category: 'Food' }),
    mkTx({
      id: 'tx-mtg-cash',
      accountId: 'acc-chk',
      amount: -500,
      date: '2026-05-15',
      type: 'expense',
      transferId: 'tr-mtg-1',
    }),
    mkTx({
      id: 'tx-mtg-loan',
      accountId: 'acc-loan',
      amount: 500,
      principalAmount: 400,
      date: '2026-05-15',
      type: 'income',
      transferId: 'tr-mtg-1',
    }),
    // Pure cash savings transfer must NOT inflate spending or income
    mkTx({ id: 'tx-sav-out', accountId: 'acc-chk', amount: -600, date: '2026-05-20', type: 'expense', transferId: 'tr-sav-1' }),
  ];

  const breakdown = computeFireCashInputs({
    accounts: [checking, loan],
    transactions: txs,
    expenseCategories: EXPENSE_CATS,
    today: TODAY,
    investableSharePct: 50,
    nearTermProjection: {
      start: 5000,
      startByAccount: { 'acc-chk': 5000 },
      events: [],
      days: Array.from({ length: 365 }, (_, i) => mkDay(`2026-${String(i).padStart(3, '0')}`, i === 364 ? 17000 : 5000)),
    },
  });

  assert.equal(breakdown.monthsAnalyzed, 1);
  assert.equal(breakdown.monthlyIncome, 3200);
  assert.equal(breakdown.monthlyEconomicSpending, 1400);
  assert.equal(breakdown.economicMonthlySavings, 1800);
  assert.equal(breakdown.monthlyPrincipalPaid, 400);
  assert.equal(breakdown.cashSurplusAfterPrincipal, 1400);
  assert.equal(breakdown.recommendedInvestableMonthly, 700); // 50% of 1400
  assert.ok(breakdown.nearTermForecastMonthlySurplus !== null);
  assert.ok(Math.abs(breakdown.nearTermForecastMonthlySurplus! - 1000) < 5);

  const handoffBreakdown = computeFireCashInputs({
    accounts: [checking, loan],
    transactions: txs,
    expenseCategories: EXPENSE_CATS,
    today: TODAY,
    investableSharePct: 80,
    useForecastHandoff: true,
    nearTermProjection: {
      start: 5000,
      startByAccount: { 'acc-chk': 5000 },
      events: [],
      days: Array.from({ length: 365 }, (_, i) => mkDay(`d-${i}`, 17175)),
    },
  });
  assert.ok(handoffBreakdown.recommendedInvestableMonthly > 750 && handoffBreakdown.recommendedInvestableMonthly <= 850);
});

test('P6-05 / A68: collectDeduplicatedFireEvents prevents double counting between Goals, LifeEvents, and manual PlanEvents', () => {
  const goals: FinancialGoal[] = [
    {
      id: 'g-car',
      name: 'New Car',
      type: 'one-time',
      transactionType: 'expense',
      amount: 20000,
      currentAmount: 5000,
      currency: 'EUR',
      date: '2028-06-01',
    },
    {
      id: 'g-reno',
      name: 'Kitchen Renovation',
      type: 'one-time',
      transactionType: 'expense',
      amount: 12000,
      currentAmount: 2000,
      currency: 'EUR',
      date: '2029-01-01',
    },
  ];

  const manualEvents = [
    // Exact sourceId link for g-car
    { id: 'ev-1', sourceId: 'goal:g-car', label: 'New Car', date: '2028-06-01', amount: -15000 },
  ];

  const deduped = collectDeduplicatedFireEvents({
    manualEvents,
    goals,
    lifeEvents: [
      { id: 'le-1', date: '2028-06-01', title: 'New Car', kind: 'other', impactAmount: -15000 },
      { id: 'le-2', date: '2030-03-01', title: 'Sabbatical', kind: 'travel', impactAmount: -8000 },
    ],
    today: TODAY,
  });

  // g-car in lifeEvents skipped (fuzzy match), Sabbatical added, g-car goal skipped (sourceId match), g-reno remaining addable
  assert.equal(deduped.merged.length, 2);
  assert.equal(deduped.addableGoalsCount, 1);
  assert.equal(deduped.skippedDuplicatesCount, 2);
});

test('P6-05: projectFanDisplayBasis and buildFireForecastScenario preserve real values and build isolated scenario changes', () => {
  const realFan = [
    { year: 0, p10: 100000, p25: 100000, p50: 100000, p75: 100000, p90: 100000 },
    { year: 10, p10: 100000, p25: 100000, p50: 100000, p75: 100000, p90: 100000 },
  ];
  const nominal = projectFanDisplayBasis(realFan, 'nominal', 0.03);
  assert.equal(nominal[0].p50, 100000);
  const expectedYear10 = Math.round(100000 * Math.pow(1.03, 10) * 100) / 100;
  assert.equal(nominal[1].p50, expectedYear10);

  const scenario = buildFireForecastScenario({
    name: 'Coast FIRE test',
    baselineRevision: 'rev-fire-1',
    monthlyContribution: 900,
    fundingAccountId: 'acc-chk',
    events: [{ id: 'ev1', label: 'College fund', date: '2030-09-01', amount: -10000 }],
    today: TODAY,
  });
  assert.equal(scenario.name, 'Coast FIRE test');
  assert.equal(scenario.changes.length, 2);
  assert.equal(scenario.changes[0].amount, -900);
  assert.equal(scenario.changes[0].cadence, 'monthly');
  assert.equal(scenario.changes[1].amount, -10000);
});

test('P6-06 / A67: independent numerical verification of deterministic zero-return path, pension delay, withdrawal tax, and clamping', () => {
  // Hand arithmetic check (`planYears: 15`, `retireInYears: 5` => total horizon = 20 years = 240 months):
  // Start: €100,000
  // Pre-retirement saving: 5 years * 12 * €1,000 = +€60,000
  // One-time windfall event at Year 3: +€10,000
  // Retirement spending (Years 5..20 = 15 years = 180 months): -180 * €500 = -€90,000
  // Reduced-work bridge (Years 5..9 = 4 years = 48 months): +48 * €250 = +€12,000
  // State pension starting Year 10 (Years 10..20 = 10 years = 120 months): +120 * €200 = +€24,000
  // Exact closed-form ending wealth = 100,000 + 60,000 + 10,000 - 90,000 + 12,000 + 24,000 = €116,000
  const posInput: ConeInput = {
    start: 100000,
    monthlySaving: 1000,
    annualSpending: 6000, // €500/mo
    expectedReturn: 0,
    volatility: 0,
    planYears: 15,
    targetOdds: 0.85,
    maxWaitYears: 20,
    paths: 20,
    seed: 12345,
    today: TODAY,
    retireInYears: 5,
    pensionMonthly: 200,
    pensionStartYears: 10,
    reducedWorkMonthly: 250,
    reducedWorkYears: 4,
    effectiveTaxRate: 0,
    events: [{ id: 'bonus', label: 'Windfall', date: '2028-06-15', amount: 10000 }],
  };
  const posCone = buildCone(posInput);
  const expectedEnding = 100000 + 60 * 1000 + 10000 - 15 * 12 * 500 + 4 * 12 * 250 + 10 * 12 * 200;
  assert.equal(expectedEnding, 116000);
  // 1-month rounding boundary difference (<= €500) allowed on pension/reduced-work month index edge
  assert.ok(Math.abs(posCone.chosen.endMedian - expectedEnding) <= 500, `Expected ~${expectedEnding}, got ${posCone.chosen.endMedian}`);
  assert.equal(posCone.chosen.odds, 1);

  // Delayed pension & higher withdrawal tax reduce ending wealth deterministically
  const taxedInput: ConeInput = { ...posInput, effectiveTaxRate: 0.25, pensionStartYears: 15 };
  const taxedCone = buildCone(taxedInput);
  assert.ok(taxedCone.chosen.endMedian < posCone.chosen.endMedian);

  // Negative cash shock depletes cleanly to 0 floor and marks odds = 0 under deterministic depletion
  const failCone = buildCone({
    ...posInput,
    start: 20000,
    monthlySaving: 0,
    annualSpending: 24000,
    retireInYears: 0,
    pensionMonthly: 0,
    reducedWorkMonthly: 0,
    events: [],
  });
  assert.equal(failCone.chosen.endMedian, 0);
  assert.equal(failCone.chosen.odds, 0);

  // Comparison & Sensitivity helpers
  const scenarios = compareFireScenarios(posInput, posCone);
  assert.equal(scenarios.length, 4);
  assert.ok(scenarios.some(s => s.id === 'coast' && s.monthlySaving === 0));

  const matrix = computeFireSensitivityMatrix(
    { ...posInput, expectedReturn: 0.05, volatility: 0.14, paths: 300 },
    5,
  );
  assert.equal(matrix.length, 3);
  for (const row of matrix) {
    assert.ok(row.lowOdds >= 0 && row.lowOdds <= 1);
    assert.ok(row.highOdds >= 0 && row.highOdds <= 1);
  }
});
