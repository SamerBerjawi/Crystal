import assert from 'node:assert/strict';
import type { Account, FinancialGoal, Transaction } from '../types';
import { computeFinancialHealth } from './financialHealthModel';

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

run('strong profile yields >= 75 Strong pine score across all 7 pillars', () => {
  const accounts = [
    { id: 'c1', name: 'Checking', type: 'Checking', balance: 12000, currency: 'EUR' } as Account,
    { id: 'i1', name: 'Brokerage', type: 'Investment', balance: 38000, currency: 'EUR' } as Account,
  ];
  const transactions = [
    { id: 't1', accountId: 'c1', date: '2026-09-01', amount: 4000, type: 'income', currency: 'EUR' } as Transaction,
    { id: 't2', accountId: 'c1', date: '2026-09-10', amount: -2500, type: 'expense', currency: 'EUR' } as Transaction,
    { id: 't3', accountId: 'c1', date: '2026-10-01', amount: 4000, type: 'income', currency: 'EUR' } as Transaction,
    { id: 't4', accountId: 'c1', date: '2026-10-10', amount: -2600, type: 'expense', currency: 'EUR' } as Transaction,
    { id: 't5', accountId: 'c1', date: '2026-11-01', amount: 4000, type: 'income', currency: 'EUR' } as Transaction,
    { id: 't6', accountId: 'c1', date: '2026-11-10', amount: -2500, type: 'expense', currency: 'EUR' } as Transaction,
  ];
  const goals = [
    { id: 'g1', name: 'Emergency', type: 'one-time', transactionType: 'expense', amount: 10000, currentAmount: 9000, currency: 'EUR' } as FinancialGoal,
  ];

  const result = computeFinancialHealth({
    accounts,
    transactions,
    financialGoals: goals,
    liquidityRatio: 6.5,
    savingsRate: 35,
    lowestForecastBalance: { date: '2027-01-15', total: 5000 },
    cushion: 1000,
    formatMoney: fmt,
    referenceDate: ref,
  });

  assert.equal(result.pillars.length, 7);
  assert.ok(result.score >= 75, `Expected >= 75, got ${result.score}`);
  assert.equal(result.status, 'Strong');
  assert.equal(result.tone, 'pine');
});

run('stressed profile yields < 50 Attention loss score', () => {
  const accounts = [
    { id: 'c1', name: 'Checking', type: 'Checking', balance: 400, currency: 'EUR' } as Account,
    { id: 'l1', name: 'Loan', type: 'Loan', balance: -25000, currency: 'EUR' } as Account,
  ];
  const transactions = [
    { id: 't1', accountId: 'c1', date: '2026-10-01', amount: 2000, type: 'income', currency: 'EUR' } as Transaction,
    { id: 't2', accountId: 'c1', date: '2026-10-15', amount: -2400, type: 'expense', currency: 'EUR' } as Transaction,
    { id: 't3', accountId: 'c1', date: '2026-11-01', amount: 2000, type: 'income', currency: 'EUR' } as Transaction,
    { id: 't4', accountId: 'c1', date: '2026-11-15', amount: -2500, type: 'expense', currency: 'EUR' } as Transaction,
  ];
  const goals = [
    { id: 'g1', name: 'Trip', type: 'one-time', transactionType: 'expense', amount: 5000, currentAmount: 100, currency: 'EUR' } as FinancialGoal,
  ];

  const result = computeFinancialHealth({
    accounts,
    transactions,
    financialGoals: goals,
    liquidityRatio: 0.2,
    savingsRate: -15,
    lowestForecastBalance: { date: '2027-01-02', total: -350 },
    cushion: 500,
    formatMoney: fmt,
    referenceDate: ref,
  });

  assert.ok(result.score < 50, `Expected < 50, got ${result.score}`);
  assert.equal(result.status, 'Attention');
  assert.equal(result.tone, 'loss');
});

run('empty user data produces finite score without NaN and masks money in privacy mode', () => {
  const result = computeFinancialHealth({
    accounts: [{ id: 'c1', name: 'Checking', type: 'Checking', balance: 1000, currency: 'EUR' } as Account],
    transactions: [],
    financialGoals: [],
    liquidityRatio: 0,
    savingsRate: 0,
    lowestForecastBalance: { date: '2027-01-10', total: 800 },
    cushion: 200,
    formatMoney: fmt,
    isPrivate: true,
    referenceDate: ref,
  });

  assert.ok(Number.isFinite(result.score));
  const debtPillar = result.pillars.find(p => p.id === 'debtHealth');
  assert.ok(debtPillar?.inputs.every(i => i.value === '••••'));
});

if (failures > 0) {
  process.exit(1);
}
