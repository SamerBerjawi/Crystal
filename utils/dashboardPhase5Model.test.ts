import assert from 'node:assert/strict';
import type { Account, FinancialGoal, InvestmentTransaction, PriceHistoryEntry, Transaction } from '../types';
import {
  computeGoalsOverview,
  computeInvestmentSnapshot,
  computeSpendingActivity,
} from './dashboardPhase5Model';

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

run('computeInvestmentSnapshot computes portfolio value, returns, allocation, dividends, and movers', () => {
  const accounts = [
    { id: 'inv1', name: 'Stocks', type: 'Investment', subType: 'ETF', balance: 0, currency: 'EUR' } as Account,
    { id: 'inv2', name: 'Crypto', type: 'Investment', subType: 'Crypto', balance: 0, currency: 'EUR' } as Account,
  ];
  const invTxs: InvestmentTransaction[] = [
    { id: 'i1', symbol: 'VWCE', name: 'Vanguard All-World', quantity: 10, price: 100, date: '2026-01-10', type: 'buy', accountId: 'inv1', currency: 'EUR' },
    { id: 'i2', symbol: 'BTC', name: 'Bitcoin', quantity: 1, price: 500, date: '2026-02-01', type: 'buy', accountId: 'inv2', currency: 'EUR' },
    { id: 'i3', symbol: 'VWCE', name: 'Vanguard All-World', quantity: 1, price: 45, date: '2026-06-15', type: 'dividend', eventType: 'dividend', grossAmount: 45, accountId: 'inv1', currency: 'EUR' } as unknown as InvestmentTransaction,
  ];
  const prices = { VWCE: 120, BTC: 400 };
  const priceHistory: Record<string, PriceHistoryEntry[]> = {
    VWCE: [
      { date: '2026-11-18', price: 110 },
      { date: '2026-12-17', price: 118 },
      { date: '2026-12-18', price: 120 },
    ],
    BTC: [
      { date: '2026-11-18', price: 450 },
      { date: '2026-12-17', price: 410 },
      { date: '2026-12-18', price: 400 },
    ],
  };

  const snap = computeInvestmentSnapshot({
    accounts,
    investmentTransactions: invTxs,
    warrants: [],
    prices,
    priceHistory,
    currencyOf: () => 'EUR',
    toEur: amt => amt,
    todayIso: '2026-12-18',
  });

  assert.equal(snap.portfolioValue, 1600);
  // Daily: VWCE +2*10=+20, BTC -10*1=-10 => +10
  assert.equal(snap.dailyChange, 10);
  // Monthly: VWCE +10*10=+100, BTC -50*1=-50 => +50
  assert.equal(snap.monthlyReturn, 50);
  assert.equal(snap.dividendForecast12m, 45);
  assert.equal(snap.largestPosition?.symbol, 'VWCE');
  assert.equal(snap.largestPosition?.pct, 75);
  assert.equal(snap.bestPerformer?.symbol, 'VWCE');
  assert.equal(snap.worstPerformer?.symbol, 'BTC');
  assert.equal(snap.allocation.length, 2);
});

run('computeSpendingActivity builds 28d heatmap, 14d trend, largest purchases, category deltas, and merchants', () => {
  const ref = new Date(2026, 11, 18);
  const txs = [
    { id: 't1', accountId: 'a1', date: '2026-12-18', amount: -120, type: 'expense', currency: 'EUR', category: 'Dining', merchant: 'Bistro' } as Transaction,
    { id: 't2', accountId: 'a1', date: '2026-12-18', amount: -80, type: 'expense', currency: 'EUR', category: 'Groceries', merchant: 'Market' } as Transaction,
    { id: 't3', accountId: 'a1', date: '2026-12-10', amount: -40, type: 'expense', currency: 'EUR', category: 'Dining', merchant: 'Bistro' } as Transaction,
    { id: 't4', accountId: 'a1', date: '2026-11-10', amount: -100, type: 'expense', currency: 'EUR', category: 'Dining', merchant: 'Bistro' } as Transaction,
    { id: 't5', accountId: 'a1', date: '2026-12-12', amount: -500, type: 'expense', currency: 'EUR', category: 'Transfer', transferId: 'tr1' } as Transaction,
  ];

  const activity = computeSpendingActivity(txs, ref);
  assert.equal(activity.heatmapDays.length, 28);
  assert.equal(activity.dailyTrend.length, 14);
  assert.equal(activity.total30d, 240);
  assert.equal(activity.largestPurchases[0].id, 't1');
  assert.equal(activity.topMerchants[0].merchant, 'Bistro');
  assert.equal(activity.topMerchants[0].count, 2);
  assert.equal(activity.topMerchants[0].total, 160);
  const dining = activity.categoryChanges.find(c => c.category === 'Dining');
  assert.equal(dining?.current, 160);
});

run('computeGoalsOverview tags goals, finds next milestone, and computes overall completion', () => {
  const goals: FinancialGoal[] = [
    { id: 'g1', name: 'Emergency Buffer', type: 'one-time', transactionType: 'expense', amount: 10000, currentAmount: 4000, currency: 'EUR', monthlyContribution: 500 },
    { id: 'g2', name: 'Summer Trip', type: 'one-time', transactionType: 'expense', amount: 2000, currentAmount: 2000, currency: 'EUR', completed: true },
  ];

  const overview = computeGoalsOverview(goals, amt => amt, new Date(2026, 11, 18));
  assert.equal(overview.totalSaved, 6000);
  assert.equal(overview.totalTarget, 12000);
  assert.equal(overview.overallPct, 50);
  assert.equal(overview.activeCount, 1);
  assert.equal(overview.completedCount, 1);
  const g1 = overview.items.find(i => i.id === 'g1');
  assert.equal(g1?.tag, 'Emergency');
  assert.equal(g1?.nextMilestonePct, 50);
  assert.equal(g1?.remainingToMilestone, 1000);
  assert.ok(g1?.etaLabel);
});

if (failures > 0) {
  process.exit(1);
}
