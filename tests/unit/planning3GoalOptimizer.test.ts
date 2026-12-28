import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, BillPayment, FinancialGoal } from '../../types';
import { forecastFromData } from '../../utils/forecastModel';
import { optimizeGoalFunding } from '../../utils/goalOptimizer';
import { goalMovements } from '../../utils/goalSchedule';
import { accountCoverage } from '../../utils/goalsModel';

const eur = (amount: number) => amount;
const TODAY = new Date(2026, 11, 15);
const END = new Date(2027, 3, 1);

const checking: Account = {
  id: 'chk',
  name: 'Checking',
  type: 'Checking',
  balance: 5000,
  currency: 'EUR',
  isPrimary: true,
};

test('P4-04: project goal emits exact dated milestones, respects overrides cleanly, and deduplicates linked bills', () => {
  const bill: BillPayment = {
    id: 'bill-contractor',
    description: 'Contractor Deposit',
    amount: -500,
    type: 'payment',
    currency: 'EUR',
    dueDate: '2026-12-20',
    status: 'unpaid',
    accountId: 'chk',
  };

  const projectGoal: FinancialGoal = {
    id: 'proj-reno',
    name: 'Home Renovation',
    type: 'one-time',
    goalCategory: 'expense',
    goalKind: 'project',
    transactionType: 'expense',
    amount: 3000,
    currentAmount: 0,
    currency: 'EUR',
    paymentAccountId: 'chk',
    date: '2027-03-01',
    milestones: [
      { id: 'ms-1', name: 'Deposit (Bill)', kind: 'deposit', amount: 500, date: '2026-12-20', sourceLink: { kind: 'bill', id: 'bill-contractor' } },
      { id: 'ms-2', name: 'Mid installment', kind: 'installment', amount: 1000, date: '2027-01-15' },
      { id: 'ms-3', name: 'Already paid item', kind: 'installment', amount: 300, date: '2027-01-20', paid: true },
      { id: 'ms-4', name: 'Final payment', kind: 'final-payment', amount: 1500, date: '2027-03-01' },
    ],
  };

  const rawMovements = goalMovements(projectGoal, TODAY, END);
  assert.equal(rawMovements.length, 3); // ms-3 excluded because paid: true

  const projection = forecastFromData(
    { accounts: [checking], transactions: [], recurring: [], overrides: [], bills: [bill] },
    [checking],
    [projectGoal],
    [projectGoal.id],
    TODAY,
    END,
    eur,
  );

  // ms-1 was deduplicated against bill-contractor: total cash out is 500 + 1000 + 1500 = 3000 (NOT 3500!).
  const totalOut = projection.events.reduce((sum, e) => sum + e.amount, 0);
  assert.equal(totalOut, -3000);
  assert.equal(projection.days.at(-1)?.cash, 2000);

  // Forecast override survives a milestone date edit on the source
  const ms2Key = rawMovements.find(m => m.milestoneId === 'ms-2')!;
  const overridden = forecastFromData(
    {
      accounts: [checking],
      transactions: [],
      recurring: [],
      overrides: [{ recurringTransactionId: ms2Key.sourceId, originalDate: ms2Key.originalDate, date: '2027-01-28', amount: 900 }],
      bills: [bill],
    },
    [checking],
    [{
      ...projectGoal,
      milestones: projectGoal.milestones!.map(m => (m.id === 'ms-2' ? { ...m, date: '2027-01-18' } : m)),
    }],
    [projectGoal.id],
    TODAY,
    END,
    eur,
  );
  const ms2Event = overridden.events.find(e => e.goalOccurrence?.sourceId === ms2Key.sourceId)!;
  assert.equal(ms2Event.date, '2027-01-28');
  assert.equal(ms2Event.amount, -900);
});

test('P4-05 / PLN-07 / A57: detects future projected account shortfall even when today balance is sufficient', () => {
  const rent: BillPayment = {
    id: 'bill-big',
    description: 'Annual Insurance',
    amount: -3500,
    type: 'payment',
    currency: 'EUR',
    dueDate: '2026-12-20',
    status: 'unpaid',
    accountId: 'chk',
  };
  const futureGoal: FinancialGoal = {
    id: 'g-future',
    name: 'Reserve Target',
    type: 'one-time',
    goalCategory: 'savings',
    priority: 'mandatory',
    transactionType: 'expense',
    amount: 3000,
    currentAmount: 0,
    currency: 'EUR',
    paymentAccountId: 'chk',
    date: '2026-12-28',
  };

  const projection = forecastFromData(
    { accounts: [checking], transactions: [], recurring: [], overrides: [], bills: [rent] },
    [checking],
    [],
    [],
    TODAY,
    END,
    eur,
  );

  // With today balance only (5000 >= 3000), old code missed the shortfall:
  assert.equal(accountCoverage([futureGoal], [], { chk: 5000 }, eur).length, 0);
  // With real dated projection.days (Dec 20 drops balance to 1500 < 3000), A57 / PLN-07 flags it:
  const datedCoverage = accountCoverage([futureGoal], projection.days, { chk: 5000 }, eur);
  assert.equal(datedCoverage.length, 1);
  assert.equal(datedCoverage[0].projected, 1500);
  assert.equal(datedCoverage[0].byDate, '2026-12-28');

  const opt = optimizeGoalFunding({
    goals: [futureGoal],
    activeGoalIds: [futureGoal.id],
    accounts: [checking],
    days: projection.days,
    today: TODAY,
    globalCushion: 500,
    convert: eur,
    strategy: 'constant',
  });

  assert.equal(opt.feasible, false);
  assert.equal(opt.infeasibleCount, 1);
  assert.equal(opt.items[0].fundingKind, 'lump-sum');
  assert.equal(opt.totalFundingMonthly, 0); // 13-day lump sum must NOT become a fake monthly rate
  assert.equal(opt.totalDueSoon, 3000);
  assert.equal(opt.items[0].projectedBalanceAtDeadline, 1500);
  assert.equal(opt.items[0].tradeoffs.delayDate, undefined); // no future income makes it affordable in horizon
  assert.ok((opt.items[0].tradeoffs.reducedTarget ?? 0) <= 1000);
});

test('P4-05: compares constant vs flexible vs priority strategies without mutating saved goals', () => {
  const rent: BillPayment = {
    id: 'bill-dip',
    description: 'Tax Bill',
    amount: -3800,
    type: 'payment',
    currency: 'EUR',
    dueDate: '2026-12-20',
    status: 'unpaid',
    accountId: 'chk',
  };
  const mandatoryGoal: FinancialGoal = {
    id: 'g-1', name: 'Mandatory Car Repair', type: 'one-time', goalCategory: 'expense', goalKind: 'expense-milestone',
    priority: 'mandatory', transactionType: 'expense', amount: 800, currentAmount: 0, currency: 'EUR',
    paymentAccountId: 'chk', date: '2027-02-01', monthlyContribution: 400,
  };
  const flexibleGoal: FinancialGoal = {
    id: 'g-2', name: 'Flexible Upgrade', type: 'one-time', goalCategory: 'savings',
    priority: 'flexible', transactionType: 'expense', amount: 1200, currentAmount: 0, currency: 'EUR',
    paymentAccountId: 'chk', destinationAccountId: 'sav', date: '2027-02-01', monthlyContribution: 600,
  };
  const goals = [flexibleGoal, mandatoryGoal];
  const savings: Account = { id: 'sav', name: 'Savings', type: 'Savings', balance: 0, currency: 'EUR' };

  const projection = forecastFromData(
    { accounts: [checking, savings], transactions: [], recurring: [], overrides: [], bills: [rent] },
    [checking, savings],
    [],
    [],
    TODAY,
    END,
    eur,
  );
  const constant = optimizeGoalFunding({
    goals, accounts: [checking, savings], days: projection.days, today: TODAY, convert: eur, strategy: 'constant',
  });
  const flexiblePlan = optimizeGoalFunding({
    goals, accounts: [checking, savings], days: projection.days, today: TODAY, convert: eur, strategy: 'flexible',
  });

  assert.equal(constant.items.length, 2);
  assert.equal(flexiblePlan.items.length, 2);
  assert.equal(constant.totalScheduledExpenditure, 800); // expenditure separated from total savings funding
  assert.equal(flexibleGoal.monthlyContribution, 600); // source untouched
});

test('goal optimizer: real delayDate, priority order, pausing frees cash, and transferHint', () => {
  const payday: BillPayment = {
    id: 'pay-jan',
    description: 'Salary',
    amount: 3000,
    type: 'deposit',
    currency: 'EUR',
    dueDate: '2027-01-25',
    status: 'unpaid',
    accountId: 'chk',
  };
  const chkLow: Account = { id: 'chk', name: 'Checking', type: 'Checking', balance: 1200, currency: 'EUR', isPrimary: true };
  const savRich: Account = { id: 'sav', name: 'Savings', type: 'Savings', balance: 4000, currency: 'EUR' };

  const urgentDiscretionary: FinancialGoal = {
    id: 'g-flex', name: 'Weekend Trip', type: 'one-time', goalCategory: 'expense', priority: 'flexible',
    transactionType: 'expense', amount: 800, currentAmount: 0, currency: 'EUR',
    paymentAccountId: 'chk', date: '2026-12-22',
  };
  const criticalLater: FinancialGoal = {
    id: 'g-mand', name: 'Insurance', type: 'one-time', goalCategory: 'expense', priority: 'mandatory',
    transactionType: 'expense', amount: 900, currentAmount: 0, currency: 'EUR',
    paymentAccountId: 'chk', date: '2026-12-29',
  };

  const projection = forecastFromData(
    { accounts: [chkLow, savRich], transactions: [], recurring: [], overrides: [], bills: [payday] },
    [chkLow, savRich],
    [],
    [],
    TODAY,
    END,
    eur,
  );

  // Priority order puts Mandatory Insurance BEFORE Flexible Weekend Trip even though Trip is earlier
  const byPriority = optimizeGoalFunding({
    goals: [urgentDiscretionary, criticalLater],
    accounts: [chkLow, savRich],
    days: projection.days,
    today: TODAY,
    globalCushion: 200,
    convert: eur,
    sortOrder: 'priority',
  });
  assert.equal(byPriority.items[0].goalId, 'g-mand');
  assert.equal(byPriority.items[0].feasible, true); // 1200 - 900 = 300 >= 200 cushion
  assert.equal(byPriority.items[1].goalId, 'g-flex');
  assert.equal(byPriority.items[1].feasible, false); // only 300 left, cannot cover 800 + 200
  assert.equal(byPriority.items[1].tradeoffs.delayDate, '2027-01-25'); // exact real payday!
  assert.equal(byPriority.items[1].transferHint?.fromAccountId, 'sav');
  assert.equal(byPriority.items[1].transferHint?.coversFull, true);

  // Pausing Mandatory frees cash immediately for Flexible
  const afterPause = optimizeGoalFunding({
    goals: [urgentDiscretionary, criticalLater],
    accounts: [chkLow, savRich],
    days: projection.days,
    today: TODAY,
    globalCushion: 200,
    convert: eur,
    sortOrder: 'priority',
    excludedGoalIds: ['g-mand'],
  });
  assert.equal(afterPause.items.length, 1);
  assert.equal(afterPause.items[0].goalId, 'g-flex');
  assert.equal(afterPause.items[0].feasible, true);

  // Zero-progress unaffordable goal must never suggest €0.00 reduced target
  const zeroHeadroom: Account = { id: 'chk', name: 'Checking', type: 'Checking', balance: 100, currency: 'EUR', isPrimary: true };
  const zeroOpt = optimizeGoalFunding({
    goals: [urgentDiscretionary],
    accounts: [zeroHeadroom],
    days: [],
    today: TODAY,
    globalCushion: 500,
    convert: eur,
  });
  assert.equal(zeroOpt.items[0].feasible, false);
  assert.equal(zeroOpt.items[0].tradeoffs.reducedTarget, undefined);
});
