import { readFileSync } from 'node:fs';
import { realizedGains } from '../../../utils/investments';
import type { FinancialData } from '../../../types';

const [, , file, asOf] = process.argv;
if (!file || !/^\d{4}-\d{2}-\d{2}$/.test(asOf ?? '')) {
  throw new Error('Usage: node --import tsx docs/audits/financial-analytics/diagnose.ts snapshot.json YYYY-MM-DD');
}
const data: FinancialData = JSON.parse(readFileSync(file, 'utf8'));
const trades = data.investmentTransactions ?? [];
const grants = data.warrants ?? [];
const symbolCounts = new Map<string, number>();
for (const a of data.accounts ?? []) if (a.symbol) {
  const symbol = a.symbol.trim().toUpperCase();
  symbolCounts.set(symbol, (symbolCounts.get(symbol) ?? 0) + 1);
}
console.log(JSON.stringify({
  asOf,
  oversoldTrades: realizedGains(trades, grants, undefined, undefined, asOf).invalidSaleIds.length,
  buysWithoutPositiveBasis: trades.filter(t => t.date <= asOf && t.type === 'buy' && !(t.price > 0)).length,
  grantsWithoutPositiveBasis: grants.filter(w => w.grantDate <= asOf && !(w.grantPrice > 0)).length,
  symbolsUsedByMultipleAccounts: [...symbolCounts.values()].filter(count => count > 1).length,
  legacyTradesWithImplicitEur: trades.filter(t => !t.currency).length,
  grantsWithoutRecordedCurrency: grants.filter(w => !w.grantCurrency).length,
}, null, 2));
