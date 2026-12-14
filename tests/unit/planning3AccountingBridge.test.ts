import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, BillPayment, RecurringTransaction } from '../../types';
import { makeConverter } from '../../utils/scheduleModel';
import { accountingBridge, forecastFromData, lowestPoint, NO_ASSUMPTIONS } from '../../utils/forecastModel';
import { round2, safeAdd } from '../../utils';

const d = (s: string) => {
  const [y, m, day] = s.split('-').map(Number);
  return new Date(y, m - 1, day);
};
const TODAY = d('2026-12-08');
const END = d('2027-03-31');
const eur = makeConverter('EUR', { EUR: 1, USD: 0.5 });

const acct = (id: string, over: Partial<Account> = {}): Account => ({
  id, name: id, type: 'Checking', balance: 0, currency: 'EUR', ...over,
});

test('A45 / D-09 savings APY accrual stays in valuation/accruedInterest while credited interest enters cash', () => {
  const savings = acct('sav', { type: 'Savings', balance: 10000, apy: 4 });
  const checking = acct('chk', { type: 'Checking', balance: 1000 });
  const interestRt: RecurringTransaction = {
    id: 'int-payout',
    accountId: 'sav',
    description: 'Quarterly credited interest',
    amount: 75,
    type: 'income',
    currency: 'EUR',
    frequency: 'monthly',
    startDate: '2027-01-15',
    nextDueDate: '2027-01-15',
    weekendAdjustment: 'on',
    incomeDetails: { kind: 'credited-interest' },
  };
  const data = {
    accounts: [checking, savings],
    recurring: [interestRt],
    overrides: [],
    bills: [] as BillPayment[],
    transactions: [],
  };

  const defaultProj = forecastFromData(data, [checking, savings], [], [], TODAY, END, eur, NO_ASSUMPTIONS);
  const bridge = accountingBridge(defaultProj, [checking, savings], 0, eur);

  // Accrued APY is tracked separately and never raises lowestPoint cash
  assert.ok(bridge.accruedInterest > 0);
  assert.equal(bridge.marketValuation, 0);
  assert.equal(bridge.valuation, bridge.accruedInterest);
  // 3 credited-interest payouts (Jan 15, Feb 15, Mar 15) = €225 cash
  assert.equal(bridge.creditedInterest, 225);
  assert.equal(bridge.cashIn, 225);
  assert.equal(bridge.closingCash, 11225);
  assert.equal(lowestPoint(defaultProj.days)?.value, 11000);
  assert.equal(round2(safeAdd(safeAdd(bridge.openingTotal, bridge.netCash), bridge.valuation)), bridge.closingTotal);

  // D-09b opt-in: creditedInterestOnly removes APY accrual from total while preserving credited interest cash
  const creditedOnlyProj = forecastFromData(
    data,
    [checking, savings],
    [],
    [],
    TODAY,
    END,
    eur,
    { ...NO_ASSUMPTIONS, creditedInterestOnly: true },
  );
  const creditedBridge = accountingBridge(creditedOnlyProj, [checking, savings], 0, eur);
  assert.equal(creditedBridge.accruedInterest, 0);
  assert.equal(creditedBridge.valuation, 0);
  assert.equal(creditedBridge.creditedInterest, 225);
  assert.equal(creditedBridge.closingCash, 11225);
  assert.equal(creditedBridge.closingTotal, 11225);
});

test('P1-02 accounting bridge separates available credit, reserved cash, unassigned bills, and market valuation', () => {
  const checking = acct('chk', { type: 'Checking', balance: 2000 });
  const inv = acct('inv', { type: 'Investment', balance: 10000 });
  const card = acct('cc', { type: 'Credit Card', balance: -400, creditLimit: 2000, currency: 'USD' }); // avail = 1600 USD = 800 EUR
  const closedCard = acct('cc-closed', { type: 'Credit Card', balance: 0, creditLimit: 5000, status: 'closed' });
  const unassignedBill: BillPayment = {
    id: 'u1',
    description: 'Unassigned fee',
    amount: -150,
    type: 'payment',
    currency: 'EUR',
    dueDate: '2027-01-10',
    status: 'unpaid',
  };

  const proj = forecastFromData(
    {
      accounts: [checking, inv, card, closedCard],
      recurring: [],
      overrides: [],
      bills: [unassignedBill],
      transactions: [],
    },
    [checking, inv],
    [],
    [],
    TODAY,
    END,
    eur,
    { ...NO_ASSUMPTIONS, marketReturn: 8 },
  );

  const bridge = accountingBridge(proj, [checking, inv, card, closedCard], 500, eur);
  assert.equal(bridge.openingTotal, 12000);
  assert.equal(bridge.cashOut, -150);
  assert.equal(bridge.unassigned, -150);
  assert.ok(bridge.marketValuation > 0);
  assert.equal(bridge.accruedInterest, 0);
  assert.equal(bridge.closingCash, 11850);
  assert.equal(bridge.availableCredit, 800);
  assert.equal(bridge.reservedCash, 500);
  assert.equal(bridge.discretionaryCash, 11350);
  assert.equal(round2(safeAdd(safeAdd(bridge.openingTotal, bridge.netCash), bridge.valuation)), bridge.closingTotal);
});
