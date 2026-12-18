import assert from 'node:assert/strict';
import type { Account, RecurringTransaction, Transaction } from '../types';
import { generateOpportunities } from './opportunitiesModel';

let failures = 0;

function run(name: string, fn: () => void) {
  try {
    fn();
    console.log(`✓ ${name}`);
  } catch (err) {
    failures += 1;
    console.error(`✕ ${name}`);
    console.error(err);
  }
}

const fmt = (n: number) => `€${Math.round(n)}`;
const ref = new Date(2026, 11, 18);

run('generateOpportunities detects idle checking cash, subscriptions, high-APR loan, and concentration', () => {
  const accounts = [
    { id: 'c1', name: 'Checking', type: 'Checking', balance: 25000, currency: 'EUR' } as Account,
    { id: 'l1', name: 'Car Loan', type: 'Loan', balance: -10000, interestRate: 6, currency: 'EUR' } as Account,
  ];
  const transactions = [
    { id: 't1', accountId: 'c1', date: '2026-10-10', amount: -1000, type: 'expense', currency: 'EUR' } as Transaction,
    { id: 't2', accountId: 'c1', date: '2026-11-10', amount: -1000, type: 'expense', currency: 'EUR' } as Transaction,
    { id: 't3', accountId: 'c1', date: '2026-12-10', amount: -1000, type: 'expense', currency: 'EUR' } as Transaction,
  ];
  const recurring: RecurringTransaction[] = [
    { id: 'r1', accountId: 'c1', description: 'Cloud', amount: 60, type: 'expense', currency: 'EUR', frequency: 'monthly', startDate: '2026-01-01', nextDueDate: '2027-01-01', weekendAdjustment: 'on' },
    { id: 'r2', accountId: 'c1', description: 'Gym', amount: 50, type: 'expense', currency: 'EUR', frequency: 'monthly', startDate: '2026-01-01', nextDueDate: '2027-01-01', weekendAdjustment: 'on' },
  ];

  const items = generateOpportunities({
    accounts,
    transactions,
    recurringTransactions: recurring,
    liquidityRatio: 8,
    cushion: 1000,
    investmentSnapshot: {
      portfolioValue: 10000,
      dailyChange: null,
      dailyChangePct: null,
      monthlyReturn: null,
      monthlyReturnPct: null,
      allocation: [],
      dividendForecast12m: 0,
      largestPosition: { symbol: 'NVDA', name: 'Nvidia', value: 7500, pct: 75 },
      bestPerformer: null,
      worstPerformer: null,
      holdingsCount: 3,
    },
    formatMoney: fmt,
    referenceDate: ref,
  });

  const categories = items.map(i => i.category);
  assert.ok(categories.includes('cash'));
  assert.ok(categories.includes('subscriptions'));
  assert.ok(categories.includes('debt'));
  assert.ok(categories.includes('rebalance'));
  // Sorted descending by impactValue
  for (let i = 1; i < items.length; i += 1) {
    assert.ok(items[i - 1].impactValue >= items[i].impactValue);
  }
});

run('generateOpportunities flags emergency fund gap when liquidity < 3 months and masks in privacy mode', () => {
  const accounts = [
    { id: 'c1', name: 'Checking', type: 'Checking', balance: 1000, currency: 'EUR' } as Account,
  ];
  const transactions = [
    { id: 't1', accountId: 'c1', date: '2026-10-10', amount: -3000, type: 'expense', currency: 'EUR' } as Transaction,
    { id: 't2', accountId: 'c1', date: '2026-11-10', amount: -3000, type: 'expense', currency: 'EUR' } as Transaction,
    { id: 't3', accountId: 'c1', date: '2026-12-10', amount: -3000, type: 'expense', currency: 'EUR' } as Transaction,
  ];

  const items = generateOpportunities({
    accounts,
    transactions,
    recurringTransactions: [],
    liquidityRatio: 0.5,
    formatMoney: fmt,
    isPrivate: true,
    referenceDate: ref,
  });

  assert.equal(items.length, 1);
  assert.equal(items[0].category, 'emergency');
  assert.equal(items[0].impactLabel, '0.5 mo');
  assert.ok(items[0].why.includes('••••'));
});

if (failures > 0) {
  process.exit(1);
}
