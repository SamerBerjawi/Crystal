import type { RecurringTransaction, Transaction } from '../types';

export function rememberDeletedRecurringReceipts(
  series: RecurringTransaction[], deleted: readonly Transaction[], today: string,
): RecurringTransaction[] {
  const evidence = new Map<string, Record<string, string>>();
  for (const tx of deleted) {
    const source = tx.recurringSourceId;
    const date = tx.recurringOccurrenceDate;
    if (!source || !date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || tx.date.slice(0, 10) > today
      || tx.isPending || tx.isReversed || tx.isBalanceAdjustment || tx.isMarketAdjustment || tx.isSplitParent || tx.isCombinedParent) continue;
    const dates = evidence.get(source) ?? {};
    dates[date] = tx.id;
    evidence.set(source, dates);
  }
  if (!evidence.size) return series;
  return series.map(item => {
    const dates = evidence.get(item.id);
    return dates ? { ...item, deletedReceiptIds: { ...item.deletedReceiptIds, ...dates } } : item;
  });
}
