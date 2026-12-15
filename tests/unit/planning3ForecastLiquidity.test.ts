import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, BillPayment, FinancialGoal, RecurringTransaction } from '../../types';
import { computeAccountLiquidity, computePaydayPlan, evaluateForecastHealth, solveMaxSafePurchase } from '../../utils/forecastLiquidity';
import { blockedContractualMoves, bufferSuggestions, forecastFromData, transferSuggestions } from '../../utils/forecastModel';

const eur = (n: number) => n;
const TODAY = new Date(2026, 11, 15);
const END = new Date(2027, 0, 15);

const checking: Account = { id: 'chk', name: 'Checking', type: 'Checking', balance: 1000, currency: 'EUR', isPrimary: true };
const savings: Account = { id: 'sav', name: 'Savings', type: 'Savings', balance: 5000, currency: 'EUR' };
const card: Account = { id: 'card', name: 'Visa', type: 'Credit Card', balance: -200, creditLimit: 3000, currency: 'EUR' };

test('P5-03 / A46 / A70: detects negative account risk despite aggregate surplus, enforces per-account floors, and refuses incomplete FX coverage', () => {
  const bigBill: BillPayment = {
    id: 'b-chk',
    description: 'Rent',
    amount: -1400,
    type: 'payment',
    currency: 'EUR',
    dueDate: '2026-12-20',
    status: 'unpaid',
    accountId: 'chk',
  };
  const proj = forecastFromData(
    { accounts: [checking, savings, card], transactions: [], recurring: [], overrides: [], bills: [bigBill] },
    [checking, savings, card],
    [],
    [],
    TODAY,
    END,
    eur,
  );
  const liq = computeAccountLiquidity({
    projection: proj,
    accounts: [checking, savings, card],
    globalCushion: 200,
    perAccountFloors: { sav: 4000 },
    convert: eur,
  });

  // Aggregate cash stays +4600, yet Checking dips to -400
  assert.equal(liq.hasAccountDeficitDespiteAggregateSurplus, true);
  assert.equal(liq.negativeAccountCount, 1);
  assert.equal(liq.rows.find(r => r.accountId === 'chk')?.lowestCash, -400);
  assert.equal(liq.totalAvailableCredit, 2800);

  // Safe purchase on Savings respects Savings's 4000 per-account floor + global cushion (only 1000 headroom, not 4600!)
  const safeSav = solveMaxSafePurchase({
    projection: proj,
    liquidity: liq,
    payingAccountId: 'sav',
    purchaseDate: '2026-12-15',
    globalCushion: 200,
  });
  assert.equal(safeSav.safeToSpend, 1000);
  assert.equal(safeSav.availableCreditExcluded, 2800);

  // Incomplete FX blocks positive safe-to-spend claim (A40)
  const xofChecking: Account = { id: 'xof', name: 'XOF Checking', type: 'Checking', balance: 1000, currency: 'XOF', isPrimary: true };
  const fxProj = forecastFromData(
    { accounts: [xofChecking], transactions: [], recurring: [], overrides: [], bills: [] },
    [xofChecking],
    [],
    [],
    TODAY,
    END,
    eur,
  );
  const fxLiq = computeAccountLiquidity({ projection: fxProj, accounts: [xofChecking], rates: {}, convert: eur });
  const fxSafe = solveMaxSafePurchase({ projection: fxProj, liquidity: fxLiq, payingAccountId: 'xof', purchaseDate: '2026-12-15' });
  assert.equal(fxSafe.safeToSpend, null);
  assert.match(fxSafe.blockedReason ?? '', /Missing FX rates/);
});

test('P5-04 / PLN-12 / A47 / PLN-13 / A48: joint transfer planner respects reserves, marks partial relief, and blocks fixed contracts', () => {
  const donor: Account = { id: 'donor', name: 'Vault', type: 'Savings', balance: 600, currency: 'EUR' };
  const recA: Account = { id: 'a', name: 'Ops A', type: 'Checking', balance: 0, currency: 'EUR', isPrimary: true };
  const recB: Account = { id: 'b', name: 'Ops B', type: 'Checking', balance: 0, currency: 'EUR' };
  const reserveGoal: FinancialGoal = {
    id: 'res', name: 'Tax Sinking Reserve', type: 'one-time', goalCategory: 'savings', transactionType: 'expense',
    goalKind: 'virtual-reserve', isVirtualReserve: true, reserveAccountId: 'donor', paymentAccountId: 'donor',
    amount: 200, currentAmount: 200, currency: 'EUR',
  };
  const fixedBill: BillPayment = {
    id: 'ba', description: 'Contractual Tax', amount: -300, type: 'payment', currency: 'EUR',
    dueDate: '2026-12-16', status: 'unpaid', accountId: 'a', fixedPaymentDate: true,
  };
  const secondBill: BillPayment = {
    id: 'bb', description: 'Utility', amount: -300, type: 'payment', currency: 'EUR',
    dueDate: '2026-12-18', status: 'unpaid', accountId: 'b',
  };
  const salaryLater: RecurringTransaction = {
    id: 'sal', accountId: 'a', description: 'Salary', amount: 2000, type: 'income', currency: 'EUR',
    frequency: 'monthly', startDate: '2026-12-25', nextDueDate: '2026-12-25', weekendAdjustment: 'on',
  };

  const proj = forecastFromData(
    { accounts: [donor, recA, recB], transactions: [], recurring: [salaryLater], overrides: [], bills: [fixedBill, secondBill] },
    [donor, recA, recB],
    [reserveGoal],
    [reserveGoal.id],
    TODAY,
    END,
    eur,
  );

  // Donor has €600 total minus €200 protected reserve = €400 usable surplus max across BOTH recipients!
  const plan = transferSuggestions(proj, [donor, recA, recB], 5);
  const totalFromDonor = plan.filter(s => s.fromAccountId === 'donor').reduce((s, p) => s + p.amount, 0);
  assert.equal(totalFromDonor, 400);
  assert.equal(plan[0].amount, 300); // recA covered on Dec 16
  assert.equal(plan[1].amount, 100); // recB receives remaining 100
  assert.equal(plan[1].partialRelief, true);
  assert.equal(plan[1].shortfallRemaining, 200);

  // fixedPaymentDate bill is blocked from auto-move suggestions (PLN-13 / A48)
  const blocked = blockedContractualMoves(proj, 100);
  assert.ok(blocked.some(b => b.description === 'Contractual Tax'));
  const suggestedMoves = bufferSuggestions(proj, 100);
  assert.equal(suggestedMoves.some(s => s.event.description === 'Contractual Tax'), false);
});

test('P5-06 & P5-09: multi-salary payday planner separates conditional inflows, and forecast health distinguishes valid zero & empty without fake percentages', () => {
  const emptyHealth = evaluateForecastHealth({
    projection: { start: 0, startByAccount: {}, days: [], events: [] },
    liquidity: {
      rows: [], aggregateOpeningCash: 0, aggregateClosingCash: 0, aggregateLowestCash: 0, aggregateLowestDate: '',
      totalReserved: 0, totalAvailableCredit: 0, negativeAccountCount: 0, floorBreachAccountCount: 0,
      hasAccountDeficitDespiteAggregateSurplus: false, hasIntradayRisk: false, coverageBlocked: false, coverageBlockReasons: [],
    },
    accounts: [],
    recurringTransactions: [],
    overrides: [],
    today: TODAY,
  });
  assert.equal(emptyHealth.status, 'empty');

  const salary: RecurringTransaction = {
    id: 'sal-1', accountId: 'chk', description: 'Primary Salary', amount: 3000, type: 'income', currency: 'EUR',
    frequency: 'monthly', startDate: '2026-12-25', nextDueDate: '2026-12-25', weekendAdjustment: 'on',
  };
  const bonus: BillPayment = {
    id: 'bonus-1', description: 'Discretionary Bonus', amount: 1500, type: 'deposit', currency: 'EUR',
    dueDate: '2026-12-20', status: 'unpaid', accountId: 'chk', incomeDetails: { kind: 'bonus', conditional: true },
  };
  const groceries: RecurringTransaction = {
    id: 'alw-1', accountId: 'chk', description: 'Weekly Groceries', amount: 100, type: 'expense', currency: 'EUR',
    frequency: 'weekly', startDate: '2026-12-18', nextDueDate: '2026-12-18', weekendAdjustment: 'on',
    spendingAllowance: { kind: 'allowance', mode: 'manual' },
  };
  const rent: BillPayment = {
    id: 'rent-1', description: 'Rent', amount: -400, type: 'payment', currency: 'EUR',
    dueDate: '2026-12-19', status: 'unpaid', accountId: 'chk',
  };

  const proj = forecastFromData(
    { accounts: [checking], transactions: [], recurring: [salary, groceries], overrides: [{ recurringTransactionId: 'alw-1', originalDate: '2026-12-18', amount: 120 }], bills: [bonus, rent] },
    [checking],
    [],
    [],
    TODAY,
    END,
    eur,
  );
  const liq = computeAccountLiquidity({ projection: proj, accounts: [checking], globalCushion: 100, convert: eur });
  const payday = computePaydayPlan({ projection: proj, accounts: [checking], today: TODAY, globalCushion: 100, liquidity: liq });

  // Payday is Dec 25 (Salary); Dec 20 conditional bonus does NOT falsely advance payday or inflate guaranteed cover!
  assert.equal(payday.paydayDate, '2026-12-25');
  assert.equal(payday.daysUntilPayday, 10);
  assert.equal(payday.conditionalInflows, 1500);
  assert.equal(payday.plannedOutflows, 400);
  assert.equal(payday.remainingAllowances, 120);
  // 1000 cash - 100 cushion - 400 rent - 120 allowance = 380 discretionary -> 38/day
  assert.equal(payday.discretionaryBeforePayday, 380);
  assert.equal(payday.safeDailyDiscretionary, 38);

  const health = evaluateForecastHealth({
    projection: proj,
    liquidity: liq,
    accounts: [checking],
    recurringTransactions: [salary, groceries],
    overrides: [{ recurringTransactionId: 'alw-1', originalDate: '2026-12-18', amount: 120 }],
    allowanceCoverage: {
      hasActiveAllowances: false,
      activeCount: 0,
      hasHistoricalVariableSpend: true,
      historicalCategoryCount: 2,
      status: 'no-allowances',
    },
    globalCushion: 100,
    today: TODAY,
  });
  assert.equal(health.overrideCount, 1);
  assert.equal(health.conditionalIncomeTotal, 1500);
  assert.ok(health.issues.some(i => i.id === 'estimates:missing-allowances'));
  assert.ok(health.issues.some(i => i.id === 'locks:overrides'));
});
