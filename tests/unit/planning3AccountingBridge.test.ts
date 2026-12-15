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

test('A43 cross-day transfer with fee surfaces in-transit balance, fee explanation, and scope consistency', () => {
  // Stored account.balance already includes future ledger rows (FIX-005):
  // Checking today = 3000 -> after -1000 on Dec 10, stored balance = 2000.
  // Savings today = 1000 -> after +995 on Dec 12, stored balance = 1995.
  const checking = acct('chk', { type: 'Checking', balance: 2000 });
  const savings = acct('sav', { type: 'Savings', balance: 1995, apy: 0 });
  const txOut = {
    id: 'tx-xday-out',
    accountId: 'chk',
    date: '2026-12-10',
    description: 'Wire to Savings',
    amount: -1000,
    category: 'Transfer',
    type: 'expense' as const,
    currency: 'EUR' as const,
    transferId: 'tr-xday-1',
  };
  const txIn = {
    id: 'tx-xday-in',
    accountId: 'sav',
    date: '2026-12-12',
    description: 'Wire from Checking',
    amount: 995,
    category: 'Transfer',
    type: 'income' as const,
    currency: 'EUR' as const,
    transferId: 'tr-xday-1',
  };

  const data = {
    accounts: [checking, savings],
    recurring: [],
    overrides: [],
    bills: [] as BillPayment[],
    transactions: [txOut, txIn],
  };

  // Both accounts in scope: on Dec 8-9, combined cash = 4000. On Dec 10-11, €995 is in transit & settled cash is 3000; on Dec 12, cash = 3995 (-€5 fee).
  const combinedProj = forecastFromData(data, [checking, savings], [], [], TODAY, d('2026-12-15'), eur, NO_ASSUMPTIONS);
  const d09 = combinedProj.days.find(day => day.date === '2026-12-09');
  const d10 = combinedProj.days.find(day => day.date === '2026-12-10');
  const d11 = combinedProj.days.find(day => day.date === '2026-12-11');
  const d12 = combinedProj.days.find(day => day.date === '2026-12-12');

  assert.equal(d09?.inTransit ?? 0, 0);
  assert.equal(d09?.cash, 4000);
  assert.equal(d10?.cash, 3000);
  assert.equal(d10?.inTransit, 995);
  assert.equal(d11?.inTransit, 995);
  assert.equal(d12?.inTransit ?? 0, 0);
  assert.equal(d12?.cash, 3995);
  const combinedBridge = accountingBridge(combinedProj, [checking, savings], 0, eur);
  assert.equal(combinedBridge.transferFees, 5);
  assert.equal(combinedBridge.inTransitEnd, 0);
  assert.equal(combinedBridge.netCash, -5);
  assert.equal(combinedBridge.closingCash, 3995);

  const sentEvent = combinedProj.events.find(e => e.key === 'ledger|tx-xday-out');
  assert.equal(sentEvent?.transferInfo?.status, 'sent');
  assert.equal(sentEvent?.transferInfo?.internalToScope, true);
  assert.equal(sentEvent?.transferInfo?.feeAmount, 5);
  assert.equal(sentEvent?.transferInfo?.inTransitDelta, 995);

  // Scope consistency: when only Checking is in scope, sending to Savings is an external outflow (-1000), NOT internal in-transit!
  const chkOnlyProj = forecastFromData(data, [checking], [], [], TODAY, d('2026-12-15'), eur, NO_ASSUMPTIONS);
  assert.equal(chkOnlyProj.days.find(day => day.date === '2026-12-10')?.inTransit ?? 0, 0);
  assert.equal(chkOnlyProj.days.find(day => day.date === '2026-12-15')?.cash, 2000);
  const chkEvent = chkOnlyProj.events.find(e => e.key === 'ledger|tx-xday-out');
  assert.equal(chkEvent?.transferInfo?.internalToScope, false);

  // Already-sent on/before today (2026-12-08): Checking already down to 2000 today, Savings arrives Dec 12 -> €995 is in transit on day 0!
  const midFlightData = {
    accounts: [acct('chk', { type: 'Checking', balance: 2000 }), acct('sav', { type: 'Savings', balance: 1995, apy: 0 })],
    recurring: [],
    overrides: [],
    bills: [] as BillPayment[],
    transactions: [{ ...txOut, date: '2026-12-08' }, txIn],
  };
  const midProj = forecastFromData(midFlightData, midFlightData.accounts, [], [], TODAY, d('2026-12-15'), eur, NO_ASSUMPTIONS);
  assert.equal(midProj.inTransitStart, 995);
  assert.equal(midProj.days.find(day => day.date === '2026-12-08')?.inTransit, 995);
  assert.equal(midProj.days.find(day => day.date === '2026-12-12')?.inTransit ?? 0, 0);
});
