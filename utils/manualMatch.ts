import type { Account, BillPayment, Transaction } from '../types';
import { parseLocalDate, round2, safeSubtract } from '../utils';
import { reconcileLinkedObligationsOnTxChange } from './forecastModel';
import { billLinkIds, iso, type Occurrence } from './scheduleModel';

/*
 * Planning 3.0 P2-03: matching a bill or recurring payment to Ledger payments by hand, and undoing it. Status always comes from the same
 * reconcile the Ledger uses (matchPaidDetailed via reconcileLinkedObligationsOnTxChange), never from the click.
 */

const WINDOW_DAYS = 45;
const dayGap = (a: string, b: string) => Math.abs(parseLocalDate(a).getTime() - parseLocalDate(b).getTime()) / 86_400_000;

/**
 * Booked payments that could settle this bill or recurring payment: same account, currency and direction, booked by
 * today, within 45 days of the due date, and not already claimed by a bill or a series. Rows the engine would reject
 * (pending, reversed, transfers, adjustments, split or combined parents) are left out. Closest amount, then date.
 */
export const paymentCandidates = (o: Occurrence, transactions: Transaction[], bills: BillPayment[], today: Date, limit = 5, otherClaims: readonly string[] = []): Transaction[] => {
  const isBill = o.source === 'bill' && !!(o.bill || o.invoiceTermId);
  const isSeries = o.source === 'recurring' && !!o.series && !o.isReadOnly;
  if ((!isBill && !isSeries) || o.flow === 'move') return [];
  const claimed = new Set([...bills.flatMap(billLinkIds), ...otherClaims]);
  const due = o.invoiceTermId ? (o.sourceValues?.date || o.date || iso(today)) : o.originalDate;
  const todayIso = iso(today);
  const wantsOut = o.flow === 'out';
  return transactions
    .filter(tx =>
      tx.accountId === o.accountId && tx.currency === o.currency && !tx.isPending && !tx.isReversed && !tx.transferId &&
      !tx.isBalanceAdjustment && !tx.isMarketAdjustment && !tx.isSplitParent && !tx.isCombinedParent &&
      !tx.recurringSourceId && !tx.linkedInvoiceId && (!o.invoiceTermId || !tx.parentTransactionId) && !claimed.has(tx.id) &&
      (wantsOut ? tx.type === 'expense' && tx.amount < 0 : tx.type === 'income' && tx.amount > 0) &&
      tx.date.slice(0, 10) <= todayIso && dayGap(tx.date.slice(0, 10), due) <= WINDOW_DAYS)
    .sort((a, b) => Math.abs(Math.abs(a.amount) - o.amount) - Math.abs(Math.abs(b.amount) - o.amount) || dayGap(a.date.slice(0, 10), due) - dayGap(b.date.slice(0, 10), due) || a.id.localeCompare(b.id))
    .slice(0, limit);
};

/** A transaction marked as paying one recurring occurrence, the explicit link the engine settles first (pass 1). */
export const linkSeriesPayment = (tx: Transaction, o: Occurrence): Transaction => ({ ...tx, recurringSourceId: o.sourceId, recurringOccurrenceDate: o.originalDate });

const withLinks = (bill: BillPayment, links: string[]): BillPayment => {
  const { linkedTransactionIds: _previous, ...rest } = bill;
  return { ...rest, linkedTransactionId: links[0], ...(links.length > 1 ? { linkedTransactionIds: links.slice(1) } : {}) };
};

// saveBillPayment merges into the stored bill, so a cleared field must be sent as `undefined`, not left out.
/** What to save to put `original` back after `changed` was merged over it: fields the change added are cleared explicitly (saves merge). */
export const restoreOf = <T extends object>(original: T, changed: T): T => ({
  ...Object.fromEntries(Object.keys(changed).filter(key => !(key in original)).map(key => [key, undefined])),
  ...original,
}) as T;

export const explicitBillLinks = (bill: BillPayment): BillPayment => ({ linkedTransactionId: undefined, linkedTransactionIds: undefined, paidAmount: undefined, resolvedDate: undefined, reopeningReason: undefined, ...bill });

/** The bill with `txId` added to its payments, and its status, paid amount and date as the Ledger now settles them. */
export const linkBillPayment = (bill: BillPayment, txId: string, transactions: Transaction[], accounts: Account[], today: Date): BillPayment => {
  const next = withLinks({ ...bill, reopeningReason: undefined }, [...billLinkIds(bill).filter(id => id !== txId), txId]);
  return explicitBillLinks(reconcileLinkedObligationsOnTxChange([next], [], transactions, [], accounts, today).bills[0]);
};

/** Quick posting uses booked coverage and retains the original due date and earlier links. */
export function planQuickBillPayment(
  bill: BillPayment, account: Account | undefined, transactions: Transaction[], accounts: Account[],
  txId: string, date: string,
): { ok: true; transaction: Transaction; bill: BillPayment } | { ok: false; error: string } {
  if (bill.status !== 'unpaid' && bill.status !== 'partial') return { ok: false, error: 'This bill is already closed.' };
  if (!account || account.status === 'closed' || bill.currency !== account.currency || bill.type === 'transfer') {
    return { ok: false, error: 'Open Calendar to review the account and record this payment.' };
  }
  const today = parseLocalDate(date);
  const links = new Set(billLinkIds(bill));
  if (transactions.some(tx => links.has(tx.id) && (tx.isPending || tx.date.slice(0, 10) > date))) {
    return { ok: false, error: 'This bill has a pending or future payment. Review it in Calendar.' };
  }
  const current = reconcileLinkedObligationsOnTxChange([bill], [], transactions, [], accounts, today).bills[0];
  const paid = current.paidAmount ?? 0;
  if (current.status === 'paid' || (bill.status === 'partial' && (!links.size || paid !== (bill.paidAmount ?? 0)))) {
    return { ok: false, error: 'Review the existing payment evidence in Calendar.' };
  }
  const remaining = round2(safeSubtract(Math.abs(current.amount), paid));
  if (remaining <= 0) return { ok: false, error: 'This bill has no remaining payment.' };
  const transaction: Transaction = {
    id: txId, accountId: account.id, date, description: current.description,
    amount: current.type === 'deposit' ? remaining : -remaining,
    category: current.category || (current.type === 'deposit' ? 'Income' : 'Bills & Utilities'),
    type: current.type === 'deposit' ? 'income' : 'expense', currency: current.currency,
  };
  const next = linkBillPayment(current, txId, [...transactions, transaction], accounts, today);
  return next.status === 'paid'
    ? { ok: true, transaction, bill: next }
    : { ok: false, error: 'Review the existing payment evidence in Calendar.' };
}

/** The bill without `txId`; with no payment left it is open again (unpaid, nothing paid, no resolved date). */
export const unlinkBillPayment = (bill: BillPayment, txId: string, transactions: Transaction[], accounts: Account[], today: Date): BillPayment => {
  const links = billLinkIds(bill).filter(id => id !== txId);
  if (!links.length) {
    return { ...bill, status: 'unpaid', linkedTransactionId: undefined, linkedTransactionIds: undefined, paidAmount: undefined, resolvedDate: undefined, reopeningReason: undefined };
  }
  const next = reconcileLinkedObligationsOnTxChange([withLinks(bill, links)], [], transactions, [], accounts, today).bills[0];
  return explicitBillLinks({ ...next, reopeningReason: undefined });
};
