import { performance } from 'node:perf_hooks';
import type { Account, InvestmentTransaction, PriceHistoryEntry, Transaction } from '../../../types';
import { buildReport, NO_FILTERS } from '../../../utils/reportsModel';
import { buildPortfolioHistory } from '../../../utils/portfolioHistory';
import { buildHoldingsOverview } from '../../../utils/investments';
import { buildPerformance } from '../../../utils/investmentMetrics';
import { buildBenchmark } from '../../../utils/benchmark';
import { buildRecap, weekOf } from '../../../utils/weeklyRecap';
import { detectTrips } from '../../../utils/trips';
import { buildWrapped } from '../../../utils/wrappedModel';
import { buildTaxSummary } from '../../../utils/taxPack';
import { TAX_COUNTRIES } from '../../../utils/taxCountries';
import { challengeMetrics } from '../../../utils/challengesModel';

const day = (offset: number) => new Date(Date.UTC(2010, 0, 1 + offset)).toISOString().slice(0, 10);
const today = day(5000);
const todayDate = new Date(`${today}T12:00:00`);

const measure = (label: string, fn: () => unknown) => {
  const heapBefore = process.memoryUsage().heapUsed;
  const start = performance.now();
  fn();
  const ms = performance.now() - start;
  const heapDeltaMb = (process.memoryUsage().heapUsed - heapBefore) / (1024 * 1024);
  console.log(`${label}: ${ms.toFixed(2)} ms (heap Δ ${heapDeltaMb.toFixed(2)} MB)`);
  return ms;
};

console.log('=== Investments & Reports 3.0 — Phase 0 Baselines ===');

const makeTransactions = (size: number): Transaction[] =>
  Array.from({ length: size }, (_, i) => ({
    id: `tx-${i}`,
    date: day(4700 + (i % 301)),
    accountId: i % 3 === 0 ? 'chk-2' : 'chk-1',
    currency: i % 10 === 0 ? 'USD' : 'EUR',
    type: i % 12 === 0 ? 'income' : 'expense',
    amount: i % 12 === 0 ? 250 : -15,
    description: 'Synthetic Purchase',
    category: ['Groceries', 'Dining', 'Transport', 'Utilities', 'Travel'][i % 5],
    merchant: `Merchant ${i % 80}`,
    country: i % 25 === 0 ? 'France' : 'Belgium',
    city: i % 25 === 0 ? 'Paris' : 'Brussels',
  }));

const accounts: Account[] = [
  { id: 'chk-1', name: 'Checking 1', type: 'Checking', balance: 12000, currency: 'EUR' },
  { id: 'chk-2', name: 'Checking 2', type: 'Checking', balance: 4000, currency: 'EUR' },
];

for (const size of [10_000, 50_000]) {
  const txs = makeTransactions(size);
  measure(`buildReport (${size} txns)`, () => {
    const report = buildReport(txs, [], { ...NO_FILTERS, startDate: day(4700), endDate: today }, false, 'merchant', today);
    if (report.count === 0) throw new Error('Unexpected empty report');
  });
}

const txs10k = makeTransactions(10_000);
measure('buildRecap (10k txns)', () => buildRecap({
  transactions: txs10k,
  accounts,
  categories: [],
  budgets: [],
  recurring: [],
  convert: v => v,
  week: weekOf(todayDate),
  today: todayDate,
}));
measure('detectTrips (10k txns)', () => detectTrips(txs10k));
measure('buildWrapped (10k txns)', () => buildWrapped(Number(today.slice(0, 4)), txs10k, accounts, [], todayDate));
measure('buildTaxSummary (10k txns)', () => buildTaxSummary({
  year: Number(today.slice(0, 4)),
  country: TAX_COUNTRIES[0],
  transactions: txs10k,
  investmentTransactions: [],
  toMain: v => v,
}));
measure('challengeMetrics (10k txns)', () => challengeMetrics(accounts, txs10k, [], [], todayDate));

// 5,001 daily quotes x 25 holdings
const quoteSeries: PriceHistoryEntry[] = Array.from({ length: 5001 }, (_, i) => ({ date: day(i), price: 100 + i * 0.05 }));
const holdings25 = Array.from({ length: 25 }, (_, idx) => ({
  symbol: `SYM${idx}`,
  type: 'Standard' as const,
  quantity: 10 + idx,
  currentPrice: 350,
}));
const invAccounts50: Account[] = Array.from({ length: 50 }, (_, idx) => ({
  id: `inv-${idx}`,
  name: `Holding ${idx}`,
  type: 'Investment',
  subType: idx % 2 === 0 ? 'ETF' : 'Stock',
  symbol: `SYM${idx}`,
  balance: 0,
  currency: 'EUR',
}));
const trades2000: InvestmentTransaction[] = Array.from({ length: 2000 }, (_, i) => ({
  id: `inv-tx-${i}`,
  symbol: `SYM${i % 50}`,
  name: `Holding ${i % 50}`,
  quantity: i % 5 === 4 ? 2 : 5,
  price: 100 + (i % 40),
  date: day(3000 + i),
  type: i % 5 === 4 ? 'sell' : 'buy',
  currency: 'EUR',
}));
const priceMap50 = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`SYM${i}`, 150]));

measure('buildPortfolioHistory (25 holdings x 5,001 quotes)', () =>
  buildPortfolioHistory({
    holdings: holdings25,
    warrants: [],
    investmentTransactions: trades2000.slice(0, 500),
    allSegments: true,
    priceHistoryFor: () => quoteSeries,
    prices: priceMap50,
    nonSymbolAccounts: [],
    transactionsByAccount: {},
    toEur: v => v,
    currentValuation: 50_000,
    today,
  }),
);

measure('buildHoldingsOverview + buildPerformance + buildBenchmark (50 holdings, 2,000 trades)', () => {
  const overview = buildHoldingsOverview(invAccounts50, trades2000, [], priceMap50, { today });
  const perf = buildPerformance({
    trades: trades2000,
    holdings: overview.holdings,
    totalPortfolioValue: overview.totalValue,
    today: todayDate,
  });
  buildBenchmark({
    flows: perf.portfolio.flows,
    series: quoteSeries.map(p => ({ date: p.date, close: p.price })),
    yourValue: perf.portfolio.value,
    yourXirr: perf.portfolio.xirr,
  });
});
