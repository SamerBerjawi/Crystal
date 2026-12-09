import type { RecurringTransaction, Transaction } from '../types';
import { actualAnalyticsTransactions, isRestatedForAnalytics } from './balanceEngine';

const keyFor = (item: Pick<Transaction, 'accountId' | 'currency' | 'description' | 'merchant'>) =>
  JSON.stringify([item.accountId, item.currency, (item.merchant || item.description).trim().toLowerCase()]);
const daysBetween = (a: string, b: string) => (Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / 86_400_000;

interface IncomePattern {
  id: string;
  description: string;
  accountId: string;
  currency: string;
  amountLow: number;
  amountHigh: number;
  payments: Transaction[];
}

/** Evidence for review only. Group by payer and native account/currency, then require a recent monthly pattern. */
export const suggestIncomePatterns = (
  transactions: Transaction[], recurring: RecurringTransaction[], today: string,
): IncomePattern[] => {
  const planned = new Set(recurring.filter(series => series.type === 'income').map(keyFor));
  const groups = new Map<string, Transaction[]>();
  for (const tx of actualAnalyticsTransactions(transactions, today)) {
    if (tx.type !== 'income' || !(tx.amount > 0) || tx.transferId || tx.recurringSourceId || tx.linkedInvoiceId ||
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
    if (daysBetween(latest.date, today) > 40 ||
        payments.slice(1).some((tx, i) => {
          const gap = daysBetween(payments[i].date, tx.date);
          return gap < 24 || gap > 38;
        })) continue;

    const amounts = payments.map(tx => tx.amount);
    const amountLow = Math.min(...amounts);
    const amountHigh = Math.max(...amounts);
    if (amountLow < amountHigh * 0.75) continue;
    results.push({ id, description: latest.merchant || latest.description, accountId: latest.accountId, currency: latest.currency, amountLow, amountHigh, payments });
  }
  return results.sort((a, b) => b.payments[2].date.localeCompare(a.payments[2].date) || a.id.localeCompare(b.id));
};
