import type { Invoice, RecurringTransaction, Transaction } from '../types';
import { actualAnalyticsTransactions, isRestatedForAnalytics } from './balanceEngine';

const keyFor = (item: Pick<Transaction, 'accountId' | 'currency' | 'description' | 'merchant'>) =>
  JSON.stringify([item.accountId, item.currency, (item.merchant || item.description).trim().toLowerCase()]);
const daysBetween = (a: string, b: string) => (Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / 86_400_000;

const CADENCES = [
  { cadence: 'weekly', minGap: 6, maxGap: 8, maxAge: 11 },
  { cadence: 'biweekly', minGap: 12, maxGap: 16, maxAge: 22 },
  { cadence: 'monthly', minGap: 24, maxGap: 38, maxAge: 40 },
] as const;

interface IncomePattern {
  id: string;
  description: string;
  accountId: string;
  currency: string;
  cadence: typeof CADENCES[number]['cadence'];
  amountLow: number;
  amountHigh: number;
  payments: Transaction[];
}

/** Evidence for review only. Group by payer and native account/currency, then require a recent consistent pay cadence. */
export const suggestIncomePatterns = (
  transactions: Transaction[], recurring: RecurringTransaction[], today: string, invoices: Invoice[] = [],
): IncomePattern[] => {
  const planned = new Set(recurring.filter(series => series.type === 'income').map(keyFor));
  const invoiceReceipts = new Set(invoices.flatMap(invoice => [
    invoice.linkedTransactionId, ...(invoice.paymentTerms ?? []).map(term => term.linkedTransactionId),
  ]));
  const groups = new Map<string, Transaction[]>();
  for (const tx of actualAnalyticsTransactions(transactions, today)) {
    if (tx.type !== 'income' || !(tx.amount > 0) || tx.transferId || tx.recurringSourceId || tx.linkedInvoiceId || invoiceReceipts.has(tx.id) ||
        tx.isBalanceAdjustment || tx.isMarketAdjustment || isRestatedForAnalytics(tx) ||
        daysBetween(tx.date, today) > 110 || !(tx.merchant || tx.description).trim()) continue;
    const id = keyFor(tx);
    if (planned.has(id)) continue;
    const group = groups.get(id) ?? [];
    group.push(tx);
    groups.set(id, group);
  }

  const results: IncomePattern[] = [];
  for (const [id, group] of groups) {
    if (group.length < 3) continue;
    const payments = group.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)).slice(-3);
    const latest = payments[2];
    const age = daysBetween(latest.date, today);
    const gaps = payments.slice(1).map((tx, i) => daysBetween(payments[i].date, tx.date));
    const cadence = CADENCES.find(c => age <= c.maxAge && gaps.every(gap => gap >= c.minGap && gap <= c.maxGap));
    if (!cadence) continue;

    const amounts = payments.map(tx => tx.amount);
    const amountLow = Math.min(...amounts);
    const amountHigh = Math.max(...amounts);
    if (amountLow < amountHigh * 0.75) continue;
    results.push({ id, description: latest.merchant || latest.description, accountId: latest.accountId, currency: latest.currency, cadence: cadence.cadence, amountLow, amountHigh, payments });
  }
  return results.sort((a, b) => b.payments[2].date.localeCompare(a.payments[2].date) || a.id.localeCompare(b.id));
};
