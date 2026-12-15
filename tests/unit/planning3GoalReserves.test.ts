import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, FinancialGoal, Transaction } from '../../types';
import { accountingBridge, forecastFromData } from '../../utils/forecastModel';
import {
  allocateGoalFundingLegs,
  goalKindOf,
  goalLifecycleState,
  isGoalDone,
  reallocateGoalReserve,
  reconcileAccountReserves,
  releaseGoalReserve,
} from '../../utils/goalsModel';

const eur = (amount: number) => amount;
const TODAY = new Date(2026, 11, 15);
const END = new Date(2026, 11, 31);

const checking: Account = {
  id: 'chk',
  name: 'Checking',
  type: 'Checking',
  balance: 5000,
  currency: 'EUR',
  isPrimary: true,
};

const savings: Account = {
  id: 'sav',
  name: 'Savings',
  type: 'Savings',
  balance: 1000,
  currency: 'EUR',
};

const inv: Account = {
  id: 'inv',
  name: 'Brokerage',
  type: 'Investment',
  balance: 10000,
  currency: 'EUR',
};

const loan: Account = {
  id: 'loan',
  name: 'Car Loan',
  type: 'Loan',
  balance: -4000,
  currency: 'EUR',
};

test('P4-01 / PLN-02: distinguishes goal lifecycle kinds cleanly without altering legacy semantics', () => {
  const accounts = [checking, savings, inv, loan];
  const virtual: FinancialGoal = {
    id: 'g-vr', name: 'Tax Reserve', type: 'one-time', goalCategory: 'savings', transactionType: 'expense',
    amount: 2000, currentAmount: 2000, currency: 'EUR', isVirtualReserve: true, paymentAccountId: 'chk',
  };
  const transfer: FinancialGoal = {
    id: 'g-tr', name: 'House Fund', type: 'one-time', goalCategory: 'savings', transactionType: 'expense',
    amount: 5000, currentAmount: 1000, currency: 'EUR', paymentAccountId: 'chk', destinationAccountId: 'sav', date: '2027-06-01',
  };
  const expense: FinancialGoal = {
    id: 'g-ex', name: 'Roof Repair', type: 'one-time', goalCategory: 'expense', transactionType: 'expense',
    amount: 2000, currentAmount: 2000, currency: 'EUR', goalKind: 'expense-milestone', isVirtualReserve: true, paymentAccountId: 'chk', date: '2026-12-20',
  };
  const income: FinancialGoal = {
    id: 'g-in', name: 'Consulting', type: 'one-time', goalCategory: 'income', transactionType: 'income',
    amount: 1200, currentAmount: 0, currency: 'EUR', paymentAccountId: 'chk', date: '2026-12-22',
  };
  const investmentGoal: FinancialGoal = {
    id: 'g-inv', name: 'Index ETF', type: 'recurring', goalCategory: 'savings', transactionType: 'expense',
    amount: 6000, currentAmount: 0, currency: 'EUR', paymentAccountId: 'chk', destinationAccountId: 'inv', frequency: 'monthly', monthlyContribution: 500,
  };
  const debtGoal: FinancialGoal = {
    id: 'g-debt', name: 'Pay off car', type: 'one-time', goalCategory: 'savings', transactionType: 'expense',
    amount: 4000, currentAmount: 0, currency: 'EUR', paymentAccountId: 'chk', destinationAccountId: 'loan', date: '2027-05-01',
  };

  assert.equal(goalKindOf(virtual, accounts), 'virtual-reserve');
  assert.equal(goalKindOf(transfer, accounts), 'transfer');
  assert.equal(goalKindOf(expense, accounts), 'expense-milestone');
  assert.equal(goalKindOf(income, accounts), 'expected-income');
  assert.equal(goalKindOf(investmentGoal, accounts), 'investment');
  assert.equal(goalKindOf(debtGoal, accounts), 'debt-reduction');

  // An expense milestone 100% funded is NOT completed until its expense actually settles.
  const lifecycle = goalLifecycleState(expense, accounts);
  assert.equal(lifecycle.fundingStatus, 'funded');
  assert.equal(lifecycle.expenseStatus, 'unpaid');
  assert.equal(lifecycle.reservedRemaining, 2000);
  assert.equal(isGoalDone(expense), false);
});

test('A50: €2,000 virtual goal reserve leaves cash unchanged and lowers discretionary cash', () => {
  const reserveGoal: FinancialGoal = {
    id: 'res-1', name: 'Car buffer', type: 'one-time', goalCategory: 'savings', transactionType: 'expense',
    goalKind: 'virtual-reserve', isVirtualReserve: true, reserveAccountId: 'chk', paymentAccountId: 'chk',
    amount: 2000, currentAmount: 2000, currency: 'EUR', date: '2027-06-01',
  };

  const projection = forecastFromData(
    { accounts: [checking], transactions: [], recurring: [], overrides: [], bills: [] },
    [checking],
    [reserveGoal],
    [reserveGoal.id],
    TODAY,
    END,
    eur,
  );
  assert.equal(projection.start, 5000);
  assert.equal(projection.days[0].cash, 5000);
  assert.equal(projection.days[0].reservedCash, 2000);
  assert.equal(projection.days[0].discretionaryCash, 3000);
  assert.equal(projection.events.length, 0);

  const bridge = accountingBridge(projection, [checking], undefined, eur);
  assert.equal(bridge.closingCash, 5000);
  assert.equal(bridge.reservedCash, 2000);
  assert.equal(bridge.discretionaryCash, 3000);
});

test('A51: €500 goal savings transfer moves cash between accounts with zero total cash change', () => {
  const xferGoal: FinancialGoal = {
    id: 'xfer-1', name: 'Rainy transfer', type: 'one-time', goalCategory: 'savings', transactionType: 'expense',
    goalKind: 'transfer', amount: 500, currentAmount: 0, currency: 'EUR',
    paymentAccountId: 'chk', destinationAccountId: 'sav', date: '2026-12-20',
  };
  const projection = forecastFromData(
    { accounts: [checking, savings], transactions: [], recurring: [], overrides: [], bills: [] },
    [checking, savings],
    [xferGoal],
    [xferGoal.id],
    TODAY,
    END,
    eur,
  );
  assert.equal(projection.startByAccount.chk, 5000);
  assert.equal(projection.startByAccount.sav, 1000);
  assert.equal(projection.days.at(-1)?.byAccount.chk, 4500);
  assert.equal(projection.days.at(-1)?.byAccount.sav, 1500);
  assert.equal(projection.days.at(-1)?.total, 6000);
});

test('A52: spending previously reserved funds consumes cash once and releases reserve once', () => {
  const roof: FinancialGoal = {
    id: 'roof', name: 'Roof Repair', type: 'one-time', goalCategory: 'expense', transactionType: 'expense',
    goalKind: 'expense-milestone', isVirtualReserve: true, reserveAccountId: 'chk', paymentAccountId: 'chk',
    amount: 2000, currentAmount: 2000, currency: 'EUR', date: '2026-12-20',
  };

  // Before expense date (Dec 15) vs on/after expense date (Dec 20)
  const projected = forecastFromData(
    { accounts: [checking], transactions: [], recurring: [], overrides: [], bills: [] },
    [checking],
    [roof],
    [roof.id],
    TODAY,
    END,
    eur,
  );
  const beforeDay = projected.days.find(d => d.date === '2026-12-19')!;
  const spentDay = projected.days.find(d => d.date === '2026-12-20')!;
  assert.equal(beforeDay.cash, 5000);
  assert.equal(beforeDay.reservedCash, 2000);
  assert.equal(beforeDay.discretionaryCash, 3000);
  assert.equal(spentDay.cash, 3000);
  assert.equal(spentDay.reservedCash, 0);
  assert.equal(spentDay.discretionaryCash, 3000);

  // Actual booked ledger settlement of -2000 on Dec 15
  const tx: Transaction = {
    id: 'tx-roof', accountId: 'chk', date: '2026-12-15', description: 'Roof contractor',
    amount: -2000, type: 'expense', category: 'Home', currency: 'EUR',
  };
  const settledGoal: FinancialGoal = { ...roof, expenseTransactionIds: ['tx-roof'] };
  const afterChecking: Account = { ...checking, balance: 3000 };
  const afterBooked = forecastFromData(
    { accounts: [afterChecking], transactions: [tx], recurring: [], overrides: [], bills: [] },
    [afterChecking],
    [settledGoal],
    [settledGoal.id],
    TODAY,
    END,
    eur,
  );
  assert.equal(afterBooked.start, 3000);
  assert.equal(afterBooked.reservedCash ?? 0, 0);
  assert.equal(afterBooked.days.at(-1)?.cash, 3000);
  assert.equal(afterBooked.events.length, 0);
  const lifecycle = goalLifecycleState(settledGoal, [afterChecking], [tx], '2026-12-15');
  assert.equal(lifecycle.expenseStatus, 'settled');
  assert.equal(lifecycle.reservedRemaining, 0);
  assert.equal(lifecycle.isSettledComplete, true);
});

test('A53 & P4-03: competing reserves prioritize mandatory goals, surface shortfalls, handle cushion overlap, and release/reallocate safely', () => {
  const tightChecking: Account = { ...checking, balance: 2000 };
  const goalMandatory: FinancialGoal = {
    id: 'g-m', name: 'Emergency Reserve', type: 'one-time', goalCategory: 'savings', transactionType: 'expense',
    goalKind: 'virtual-reserve', isVirtualReserve: true, isEmergencyCushion: true, priority: 'mandatory',
    paymentAccountId: 'chk', amount: 1500, currentAmount: 1500, currency: 'EUR',
  };
  const goalFlexible: FinancialGoal = {
    id: 'g-f', name: 'Vacation', type: 'one-time', goalCategory: 'savings', transactionType: 'expense',
    goalKind: 'virtual-reserve', isVirtualReserve: true, priority: 'flexible',
    paymentAccountId: 'chk', amount: 1200, currentAmount: 1200, currency: 'EUR',
  };

  const stacked = reconcileAccountReserves({
    goals: [goalFlexible, goalMandatory],
    accounts: [tightChecking],
    todayBalances: { chk: 2000 },
    convert: eur,
    globalCushion: 1000,
    cushionPolicy: 'stack',
  });
  assert.equal(stacked.totalRequested, 2700);
  assert.equal(stacked.totalAllocated, 2000);
  assert.equal(stacked.totalOverAllocated, 700);
  assert.equal(stacked.totalDiscretionary, 0);
  assert.equal(stacked.byGoal.get('g-m')?.allocated, 1500);
  assert.equal(stacked.byGoal.get('g-m')?.shortfall, 0);
  assert.equal(stacked.byGoal.get('g-f')?.allocated, 500);
  assert.equal(stacked.byGoal.get('g-f')?.shortfall, 700);
  assert.equal(stacked.underfundedGoals.length, 1);
  assert.equal(stacked.cushionOverlap.overlapAmount, 0);
  assert.equal(stacked.cushionOverlap.effectiveProtectedCash, 3000);

  const overlapped = reconcileAccountReserves({
    goals: [goalMandatory, goalFlexible],
    accounts: [tightChecking],
    todayBalances: { chk: 2000 },
    convert: eur,
    globalCushion: 1000,
    cushionPolicy: 'overlap',
  });
  assert.equal(overlapped.cushionOverlap.overlapAmount, 1000);
  assert.equal(overlapped.cushionOverlap.effectiveProtectedCash, 2000);

  // Release and reallocate are pure metadata actions
  const released = releaseGoalReserve(goalFlexible, 400);
  assert.equal(released.currentAmount, 800);
  const { from, to, moved } = reallocateGoalReserve(goalMandatory, goalFlexible, 300);
  assert.equal(moved, 300);
  assert.equal(from.currentAmount, 1200);
  assert.equal(to.currentAmount, 1500);
});

test('P4-03: multiple funding sources split goal contribution legs without rounding drift', () => {
  const multiGoal: FinancialGoal = {
    id: 'multi', name: 'Trip Reserve', type: 'one-time', goalCategory: 'expense', transactionType: 'expense',
    amount: 300, currentAmount: 0, currency: 'EUR', date: '2026-12-20', paymentAccountId: 'chk',
    fundingSources: [
      { accountId: 'chk', sharePct: 70 },
      { accountId: 'sav', sharePct: 30 },
    ],
  };
  const legs = allocateGoalFundingLegs(multiGoal, 100);
  assert.deepEqual(legs, [{ accountId: 'chk', amount: 70 }, { accountId: 'sav', amount: 30 }]);

  const projection = forecastFromData(
    { accounts: [checking, savings], transactions: [], recurring: [], overrides: [], bills: [] },
    [checking, savings],
    [multiGoal],
    [multiGoal.id],
    TODAY,
    END,
    eur,
  );
  assert.equal(projection.days.at(-1)?.byAccount.chk, 4790);
  assert.equal(projection.days.at(-1)?.byAccount.sav, 910);
});
