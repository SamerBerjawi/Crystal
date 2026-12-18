import { performance } from 'node:perf_hooks';
import type { Transaction } from '../../../types';
import { buildReport, NO_FILTERS } from '../../../utils/reportsModel';
import { buildPortfolioHistory } from '../../../utils/portfolioHistory';

const day = (offset: number) => new Date(Date.UTC(2010, 0, 1 + offset)).toISOString().slice(0, 10);
const today = day(5000);
for (const size of [10000, 50000]) {
  const transactions: Transaction[] = Array.from({ length: size }, (_, i) => ({
    id: String(i), date: day(4700 + i % 301), accountId: 'checking', currency: 'EUR', type: 'expense',
    amount: -10, description: 'Purchase', category: 'Food', merchant: 'Merchant ' + (i % 50),
  }));
  const start = performance.now();
  const report = buildReport(transactions, [], { ...NO_FILTERS, startDate: day(4700), endDate: today }, false, 'merchant', today);
  if (report.totalSpend !== size * 10) throw new Error('Incorrect report total');
  console.log(size, 'transactions:', (performance.now() - start).toFixed(1), 'ms');
}
const prices = Array.from({ length: 5001 }, (_, i) => ({ date: day(i), price: 100 + i }));
const start = performance.now();
const history = buildPortfolioHistory({
  holdings: [{ symbol: 'S', type: 'Standard', quantity: 1, currentPrice: 5100 }],
  investmentTransactions: [{ id: 'buy', name: 'S', symbol: 'S', type: 'buy', quantity: 1, price: 100, date: day(0) }],
  allSegments: true, warrants: [], priceHistoryFor: () => prices, prices: {}, nonSymbolAccounts: [], transactionsByAccount: {},
  toEur: v => v, currentValuation: 5100, today,
});
if (history.length !== 5001 || history[2500].price !== 2600) throw new Error('Incorrect history');
console.log(history.length, 'daily quotes:', (performance.now() - start).toFixed(1), 'ms');
