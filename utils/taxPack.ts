import { exceedsAvailableShares } from './saleQuantity';
import { actualAnalyticsTransactions } from './balanceEngine';
import type { Currency, InvestmentTransaction, Transaction, Warrant } from '../types';
import { safeAdd, safeMultiply, round2, toLocalISOString } from '../utils';
import { taxYearRange, type ChecklistItem, type TaxCountry } from './taxCountries';

/*
 * The numbers for a tax year, worked out from the transactions already in Crystal: what came in, what looks deductible,
 * what the investments paid and what was sold. Everything is a summary to hand to an accountant or to check against your
 * own forms, not a tax return.
 */

export interface TaxLineItem {
  id: string;
  date: string;
  description: string;
  merchant?: string;
  amount: number;
  currency: string;
}

export interface TaxLine {
  category: string;
  total: number;
  count: number;
  items?: TaxLineItem[];
}

export interface TaxSale { date: string; symbol: string; name: string; quantity: number; proceeds: number; costBasis: number; gain: number }

export type CostBasisMethod = 'average' | 'fifo';

export interface WarrantTaxRecord {
  warrantId: string;
  warrantName: string;
  termId: string;
  label: string;
  date: string;
  amount: number;
  status: 'paid' | 'withheld' | 'partial';
}

export interface TaxSummary {
  year: number;
  label: string;
  start: string;
  end: string;
  costBasisMethod: CostBasisMethod;
  income: TaxLine[];
  incomeTotal: number;
  investmentIncome: TaxLine[];
  investmentIncomeTotal: number;
  deductible: TaxLine[];
  deductibleTotal: number;
  sales: TaxSale[];
  salesProceeds: number;
  salesGain: number;
  warrantTaxes: WarrantTaxRecord[];
  warrantTaxPaidTotal: number;
  warrantTaxWithheldTotal: number;
  transactionCount: number;
}

export interface TaxSummaryInput {
  year: number;
  country: TaxCountry;
  transactions: Transaction[];
  investmentTransactions: InvestmentTransaction[];
  warrants?: Warrant[];
  costBasisMethod?: CostBasisMethod;
  customDeductibleCategories?: string[];
  excludedDeductibleCategories?: string[];
  deductibleTagIds?: string[];
  /** Converts an amount to the main currency. */
  toMain: (amount: number, currency: Currency) => number;
}

const INVESTMENT_INCOME = /dividend|interest|coupon|capital gain|distribution/i;

const addTo = (map: Map<string, TaxLine>, category: string, amount: number, tx: Transaction) => {
  const line = map.get(category) ?? { category, total: 0, count: 0, items: [] };
  line.total = safeAdd(line.total, amount);
  line.count += 1;
  line.items!.push({
    id: tx.id,
    date: tx.date.slice(0, 10),
    description: tx.description,
    merchant: tx.merchant,
    amount: round2(amount),
    currency: tx.currency,
  });
  map.set(category, line);
};

const sorted = (map: Map<string, TaxLine>): TaxLine[] =>
  [...map.values()]
    .map(line => ({
      ...line,
      total: round2(line.total),
      items: [...(line.items ?? [])].sort((a, b) => b.date.localeCompare(a.date)),
    }))
    .sort((a, b) => b.total - a.total || a.category.localeCompare(b.category));

const sum = (lines: TaxLine[]) => round2(lines.reduce((total, line) => safeAdd(total, line.total), 0));

/** Realised gains by average cost or FIFO per symbol across all trades up to the year's end. */
export const salesInRange = (
  trades: InvestmentTransaction[],
  start: string,
  end: string,
  toMain: TaxSummaryInput['toMain'],
  method: CostBasisMethod = 'average',
  warrants: Warrant[] = [],
): TaxSale[] => {
  const events: InvestmentTransaction[] = [
    ...warrants.map(w => ({
      id: `warrant:${w.id}`,
      symbol: w.isin,
      name: w.name,
      quantity: Number(w.quantity) || 0,
      price: Number(w.grantPrice) || 0,
      date: w.grantDate,
      type: 'buy' as const,
      currency: w.grantCurrency ?? 'EUR',
    })),
    ...trades,
  ];

  const ordered = [...events]
    .filter(t => t.date.slice(0, 10) <= end)
    .sort((a, b) => a.date.slice(0, 10).localeCompare(b.date.slice(0, 10)) || (a.type === 'buy' ? -1 : 1));

  if (method === 'fifo') {
    const lotsBySymbol = new Map<string, { quantity: number; unitCost: number }[]>();
    const sales: TaxSale[] = [];
    for (const trade of ordered) {
      const sym = trade.symbol.toUpperCase();
      const day = trade.date.slice(0, 10);
      const value = toMain(safeMultiply(trade.quantity, trade.price), trade.currency ?? 'EUR');
      const lots = lotsBySymbol.get(sym) ?? [];
      if (trade.type === 'buy') {
        const unitCost = trade.quantity > 0 ? value / trade.quantity : 0;
        lots.push({ quantity: trade.quantity, unitCost });
      } else {
        if (exceedsAvailableShares(trade.quantity, lots.reduce((sum, lot) => sum + lot.quantity, 0))) continue;
        let remaining = trade.quantity;
        let costBasis = 0;
        while (remaining > 1e-9 && lots.length > 0) {
          const head = lots[0];
          const take = Math.min(remaining, head.quantity);
          costBasis = safeAdd(costBasis, take * head.unitCost);
          head.quantity -= take;
          remaining -= take;
          if (head.quantity <= 1e-9) lots.shift();
        }
        const roundedCost = round2(costBasis);
        if (day >= start) {
          sales.push({
            date: day,
            symbol: trade.symbol,
            name: trade.name,
            quantity: trade.quantity,
            proceeds: round2(value),
            costBasis: roundedCost,
            gain: round2(value - roundedCost),
          });
        }
      }
      lotsBySymbol.set(sym, lots);
    }
    return sales;
  }

  const book = new Map<string, { quantity: number; cost: number }>();
  const sales: TaxSale[] = [];
  for (const trade of ordered) {
    const sym = trade.symbol.toUpperCase();
    const day = trade.date.slice(0, 10);
    const value = toMain(safeMultiply(trade.quantity, trade.price), trade.currency ?? 'EUR');
    const held = book.get(sym) ?? { quantity: 0, cost: 0 };
    if (trade.type === 'buy') {
      held.quantity = safeAdd(held.quantity, trade.quantity);
      held.cost = safeAdd(held.cost, value);
    } else {
      if (exceedsAvailableShares(trade.quantity, held.quantity)) continue;
      const average = held.quantity > 0 ? held.cost / held.quantity : 0;
      const costBasis = round2(Math.min(trade.quantity, held.quantity) * average);
      held.quantity = Math.max(0, held.quantity - trade.quantity);
      held.cost = Math.max(0, held.cost - costBasis);
      if (day >= start) sales.push({ date: day, symbol: trade.symbol, name: trade.name, quantity: trade.quantity, proceeds: round2(value), costBasis, gain: round2(value - costBasis) });
    }
    book.set(sym, held);
  }
  return sales;
};

export const buildTaxSummary = ({
  year,
  country,
  transactions,
  investmentTransactions,
  warrants = [],
  costBasisMethod = 'average',
  customDeductibleCategories = [],
  excludedDeductibleCategories = [],
  deductibleTagIds = [],
  toMain,
}: TaxSummaryInput): TaxSummary => {
  const { start, end, label } = taxYearRange(country, year);
  const today = toLocalISOString(new Date());
  const cutoff = end < today ? end : today;
  const income = new Map<string, TaxLine>();
  const investment = new Map<string, TaxLine>();
  const deductible = new Map<string, TaxLine>();
  let transactionCount = 0;
  const keywords = country.deductibleKeywords.map(word => word.toLowerCase());
  const customSet = new Set(customDeductibleCategories.map(c => c.trim().toLowerCase()));
  const excludedSet = new Set(excludedDeductibleCategories.map(c => c.trim().toLowerCase()));
  const tagSet = new Set(deductibleTagIds);

  for (const tx of actualAnalyticsTransactions(transactions, cutoff)) {
    const day = tx.date.slice(0, 10);
    if (day < start || day > end) continue;
    if (tx.isSplitParent || tx.isCombinedParent || tx.transferId || tx.isBalanceAdjustment || tx.isMarketAdjustment) continue;
    const amount = toMain(Math.abs(tx.amount), tx.currency);
    if (tx.type === 'income') {
      transactionCount += 1;
      addTo(INVESTMENT_INCOME.test(`${tx.category} ${tx.description}`) ? investment : income, tx.category || 'Uncategorised', amount, tx);
    } else {
      const catLower = `${tx.category || ''}`.trim().toLowerCase();
      if (excludedSet.has(catLower)) continue;
      const hasTag = (tx.tagIds ?? []).some(id => tagSet.has(id));
      const matchesKeyword = keywords.length > 0 && keywords.some(word => catLower.includes(word));
      if (customSet.has(catLower) || hasTag || matchesKeyword) {
        transactionCount += 1;
        addTo(deductible, tx.category || 'Uncategorised', amount, tx);
      }
    }
  }

  // Preserve historical warrant tax records (paid vs withheld from income, excluding expired/cancelled)
  // without creating duplicate cash expenses.
  const warrantTaxes: WarrantTaxRecord[] = [];
  for (const w of warrants) {
    for (const tp of w.taxPayments ?? []) {
      if (tp.status !== 'paid' && tp.status !== 'withheld' && tp.status !== 'partial') continue;
      const effectiveDate = (tp.resolvedDate || tp.dueDate || w.grantDate || '').slice(0, 10);
      if (!effectiveDate || effectiveDate < start || effectiveDate > cutoff) continue;
      const settledAmount = tp.status === 'partial' ? (tp.paidAmount ?? 0) : tp.amount;
      if (settledAmount <= 0.005) continue;
      warrantTaxes.push({
        warrantId: w.id,
        warrantName: w.name || w.isin,
        termId: tp.id,
        label: tp.label,
        date: effectiveDate,
        amount: round2(settledAmount),
        status: tp.status,
      });
    }
  }
  warrantTaxes.sort((a, b) => a.date.localeCompare(b.date));
  const warrantTaxPaidTotal = round2(warrantTaxes.filter(t => t.status === 'paid' || t.status === 'partial').reduce((acc, t) => safeAdd(acc, t.amount), 0));
  const warrantTaxWithheldTotal = round2(warrantTaxes.filter(t => t.status === 'withheld').reduce((acc, t) => safeAdd(acc, t.amount), 0));

  const sales = salesInRange(investmentTransactions, start, cutoff, toMain, costBasisMethod, warrants);
  const incomeLines = sorted(income);
  const investmentLines = sorted(investment);
  const deductibleLines = sorted(deductible);
  return {
    year, label, start, end, costBasisMethod,
    income: incomeLines, incomeTotal: sum(incomeLines),
    investmentIncome: investmentLines, investmentIncomeTotal: sum(investmentLines),
    deductible: deductibleLines, deductibleTotal: sum(deductibleLines),
    sales, salesProceeds: round2(sales.reduce((total, s) => safeAdd(total, s.proceeds), 0)), salesGain: round2(sales.reduce((total, s) => safeAdd(total, s.gain), 0)),
    warrantTaxes, warrantTaxPaidTotal, warrantTaxWithheldTotal,
    transactionCount,
  };
};

export type ChecklistStatus = 'have' | 'missing' | 'optional';

export interface ChecklistRow extends ChecklistItem { status: ChecklistStatus; documents: number }

/** Each item the country asks for, against the documents attached for the year. Items your data does not touch are optional. */
export const buildChecklist = (country: TaxCountry, summary: TaxSummary, documents: { checklistKey: string | null }[]): ChecklistRow[] => {
  const applies = (item: ChecklistItem) => item.need === 'always'
    || (item.need === 'investmentIncome' && summary.investmentIncomeTotal > 0)
    || (item.need === 'sales' && summary.sales.length > 0)
    || (item.need === 'deductible' && summary.deductible.length > 0);
  return country.checklist.map(item => {
    const documentsFor = documents.filter(doc => doc.checklistKey === item.key).length;
    return { ...item, documents: documentsFor, status: documentsFor > 0 ? 'have' : applies(item) ? 'missing' : 'optional' };
  });
};

/** A spreadsheet cell that cannot run as a formula when opened. */
const cell = (value: string | number): string => {
  if (typeof value === 'number') return String(value);
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export const toCsv = (rows: (string | number)[][]): string => rows.map(row => row.map(cell).join(',')).join('\n') + '\n';

const lines = (heading: string, rows: TaxLine[]): (string | number)[][] => [[heading], ['Category', 'Transactions', 'Total'], ...rows.map(row => [row.category, row.count, row.total]), []];

export const summaryCsv = (summary: TaxSummary, country: TaxCountry, currency: string): string => toCsv([
  ['Crystal tax summary'],
  ['Tax year', summary.label], ['From', summary.start], ['To', summary.end], ['Country', country.name], ['Currency', currency], [],
  ...lines('Income', summary.income), ['Income total', '', summary.incomeTotal], [],
  ...lines('Investment income', summary.investmentIncome), ['Investment income total', '', summary.investmentIncomeTotal], [],
  ...lines('Spending in deductible categories', summary.deductible), ['Deductible categories total', '', summary.deductibleTotal], [],
  ['Sales proceeds', '', summary.salesProceeds], [`Realised gain (${summary.costBasisMethod === 'fifo' ? 'FIFO' : 'average cost'})`, '', summary.salesGain], [],
  ['A summary from your own records, not a tax return. What counts depends on your country and situation.'],
]);

export const salesCsv = (summary: TaxSummary): string => toCsv([
  ['Date', 'Symbol', 'Name', 'Quantity', 'Proceeds', summary.costBasisMethod === 'fifo' ? 'Cost (FIFO)' : 'Cost (average cost)', 'Gain'],
  ...summary.sales.map(s => [s.date, s.symbol, s.name, s.quantity, s.proceeds, s.costBasis, s.gain]),
]);

export const checklistCsv = (rows: ChecklistRow[]): string => toCsv([
  ['Document', 'What it is', 'Status', 'Files attached'],
  ...rows.map(row => [row.label, row.hint, row.status === 'have' ? 'Attached' : row.status === 'missing' ? 'Missing' : 'Not needed by your data', row.documents]),
]);

export const transactionsCsv = (transactions: Transaction[], summary: TaxSummary): string => toCsv([
  ['Date', 'Description', 'Category', 'Type', 'Amount', 'Currency'],
  ...actualAnalyticsTransactions(transactions, toLocalISOString(new Date()))
    .filter(tx => tx.date.slice(0, 10) >= summary.start && tx.date.slice(0, 10) <= summary.end && !tx.isSplitParent && !tx.isCombinedParent && !tx.transferId && !tx.isBalanceAdjustment && !tx.isMarketAdjustment)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(tx => [tx.date.slice(0, 10), tx.description, tx.category, tx.type, Math.abs(tx.amount), tx.currency]),
]);
