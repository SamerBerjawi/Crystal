import type { RecurringTransaction, Transaction } from '../types';

const isBookedReceipt = (tx: Transaction, today: string) =>
  tx.date.slice(0, 10) <= today && !tx.isPending && !tx.isReversed && !tx.isBalanceAdjustment &&
  !tx.isMarketAdjustment && !tx.isSplitParent && !tx.isCombinedParent;

export function rememberDeletedRecurringReceipts(
  series: RecurringTransaction[], deleted: readonly Transaction[], today: string,
): RecurringTransaction[] {
  const evidence = new Map<string, Record<string, string>>();
  for (const tx of deleted) {
    const source = tx.recurringSourceId;
    const date = tx.recurringOccurrenceDate;
    if (!source || !date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !isBookedReceipt(tx, today)) continue;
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

export function rememberReducedRecurringReceipts(
  series: RecurringTransaction[], prior: readonly Transaction[], updated: readonly Transaction[], today: string,
): RecurringTransaction[] {
  const nextById = new Map(updated.map(tx => [tx.id, tx]));
  const reduced = prior.flatMap(tx => {
    const source = tx.recurringSourceId;
    const date = tx.recurringOccurrenceDate;
    const next = nextById.get(tx.id);
    if (!source || !date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !next ||
        next.recurringSourceId !== source || next.recurringOccurrenceDate !== date || next.currency !== tx.currency ||
        next.accountId !== tx.accountId || next.type !== tx.type || !isBookedReceipt(tx, today) ||
        !isBookedReceipt(next, today) || Math.abs(next.amount) >= Math.abs(tx.amount)) return [];
    return [{ source, date, id: tx.id, amount: Math.abs(tx.amount) }];
  });
  if (!reduced.length) return series;
  return series.map(item => {
    let amounts = item.reducedReceiptAmounts;
    for (const receipt of reduced) {
      if (receipt.source !== item.id) continue;
      const dateAmounts = amounts?.[receipt.date];
      amounts = { ...amounts, [receipt.date]: { ...dateAmounts, [receipt.id]: Math.max(receipt.amount, dateAmounts?.[receipt.id] ?? 0) } };
    }
    return amounts === item.reducedReceiptAmounts ? item : { ...item, reducedReceiptAmounts: amounts };
  });
}
