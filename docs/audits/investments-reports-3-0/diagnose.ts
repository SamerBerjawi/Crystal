import { readFileSync } from 'node:fs';
import type { FinancialData } from '../../../types';
import { initialFinancialData } from '../../../demoSeed';
import { realizedGains } from '../../../utils/investments';
import { invoiceLedgerStatus } from '../../../utils/invoicesModel';
import { actualAnalyticsTransactions } from '../../../utils/balanceEngine';

const inputPath = process.argv[2];
const data: FinancialData = inputPath
  ? JSON.parse(readFileSync(inputPath, 'utf8'))
  : initialFinancialData;

const today = new Date().toISOString().slice(0, 10);
const mainCurrency = data.preferences?.currency?.split(' ')[0] || 'EUR';

// 1. Symbol collisions across investment accounts or currencies
const accountsBySymbol = new Map<string, Set<string>>();
for (const acc of data.accounts ?? []) {
  if (acc.type === 'Investment' && acc.symbol) {
    const key = acc.symbol.toUpperCase();
    const set = accountsBySymbol.get(key) ?? new Set<string>();
    set.add(acc.id);
    accountsBySymbol.set(key, set);
  }
}
const symbolAccountCollisions = [...accountsBySymbol.values()].filter(s => s.size > 1).length;

const currenciesBySymbol = new Map<string, Set<string>>();
for (const tx of data.investmentTransactions ?? []) {
  const key = tx.symbol.toUpperCase();
  const set = currenciesBySymbol.get(key) ?? new Set<string>();
  set.add(tx.currency ?? mainCurrency);
  currenciesBySymbol.set(key, set);
}
const symbolCurrencyCollisions = [...currenciesBySymbol.values()].filter(s => s.size > 1).length;

// 2. Holdings lacking acquisition trades/dates or missing current prices
const tradedSymbols = new Set([
  ...(data.investmentTransactions ?? []).map(t => t.symbol.toUpperCase()),
  ...(data.warrants ?? []).map(w => w.isin.toUpperCase()),
]);
const untradedInvestmentAccounts = (data.accounts ?? []).filter(
  a => a.type === 'Investment' && (!a.symbol || !tradedSymbols.has(a.symbol.toUpperCase())),
).length;
const tradesMissingDate = (data.investmentTransactions ?? []).filter(t => !/^\d{4}-\d{2}-\d{2}/.test(t.date ?? '')).length;

// 3. Oversell events
const gains = realizedGains(data.investmentTransactions ?? [], data.warrants ?? [], v => v, () => mainCurrency, today);
const oversellCount = gains.invalidSaleIds.length;

// 4. Non-main currency trades and transactions needing historical FX
const foreignInvestmentTrades = (data.investmentTransactions ?? []).filter(t => (t.currency || mainCurrency) !== mainCurrency).length;
const foreignLedgerTxs = (data.transactions ?? []).filter(t => (t.currency || mainCurrency) !== mainCurrency).length;

// 5. Invoices marked paid without full ledger settlement
const actualIds = new Set(actualAnalyticsTransactions(data.transactions ?? [], today).map(t => t.id));
let paidWithoutLedgerEvidence = 0;
let partialOrMismatchInvoices = 0;
for (const inv of data.invoices ?? []) {
  const ledgerState = invoiceLedgerStatus(inv, data.transactions ?? [], actualIds);
  if (inv.status === 'paid' && !ledgerState) paidWithoutLedgerEvidence++;
  if (ledgerState === 'Partially settled' || ledgerState === 'Check payment currency' || ledgerState === 'Linked payment missing') {
    partialOrMismatchInvoices++;
  }
}

// 6. Legacy trip overrides keyed by ephemeral trip:<date>
const tripSettings = data.preferences?.trips;
const legacyDateTripKeys = new Set([
  ...Object.keys(tripSettings?.customNames ?? {}),
  ...Object.keys(tripSettings?.pinnedTransactionIds ?? {}),
]).size;

// 7. Legacy saved report views (fixed dates / mutable names)
const savedViews = (data.preferences?.savedReportViews ?? []) as unknown[];

console.log(JSON.stringify({
  source: inputPath ? 'custom-snapshot' : 'demoSeed',
  mainCurrency,
  counts: {
    accounts: data.accounts?.length ?? 0,
    transactions: data.transactions?.length ?? 0,
    investmentTransactions: data.investmentTransactions?.length ?? 0,
    warrants: data.warrants?.length ?? 0,
    invoices: data.invoices?.length ?? 0,
  },
  diagnostics: {
    symbolAccountCollisions,
    symbolCurrencyCollisions,
    untradedInvestmentAccounts,
    tradesMissingDate,
    oversellCount,
    foreignInvestmentTrades,
    foreignLedgerTxs,
    paidWithoutLedgerEvidence,
    partialOrMismatchInvoices,
    legacyDateTripKeys,
    savedReportViews: savedViews.length,
  },
}, null, 2));
