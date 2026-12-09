import type { Account, BillPayment, Transaction } from '../types';
import { parseLocalDate } from '../utils';
import { reconcileLinkedObligationsOnTxChange } from './forecastModel';
import { billLinkIds, iso, type Occurrence } from './scheduleModel';

/*
 * Planning 3.0 P2-03: matching a bill to Ledger payments by hand, and undoing it. Status always comes from the same
 * reconcile the Ledger uses (matchPaidDetailed via reconcileLinkedObligationsOnTxChange), never from the click.
 */

const WINDOW_DAYS = 45;
const dayGap = (a: string, b: string) => Math.abs(parseLocalDate(a).getTime() - parseLocalDate(b).getTime()) / 86_400_000;

/**
 * Booked payments that could settle this bill: same account and direction, booked by today, within 45 days of the
 * due date, and not already claimed by a bill or a series. Closest amount first, then closest date.
 */
export const billPaymentCandidates = (o: Occurrence, transactions: Transaction[], bills: BillPayment[], today: Date, limit = 5): Transaction[] => {
  if (o.source !== 'bill' || !o.bill || (o.type !== 'payment' && o.type !== 'deposit')) return [];
  const claimed = new Set(bills.flatMap(billLinkIds));
  const due = o.originalDate;
  const todayIso = iso(today);
  const wantsOut = o.type === 'payment';
  return transactions
    .filter(tx =>
      tx.accountId === o.accountId && !tx.isPending && !tx.isReversed && !tx.transferId && !tx.recurringSourceId &&
      !claimed.has(tx.id) && (wantsOut ? tx.amount < 0 : tx.amount > 0) &&
      tx.date.slice(0, 10) <= todayIso && dayGap(tx.date.slice(0, 10), due) <= WINDOW_DAYS)
    .sort((a, b) => Math.abs(Math.abs(a.amount) - o.amount) - Math.abs(Math.abs(b.amount) - o.amount) || dayGap(a.date.slice(0, 10), due) - dayGap(b.date.slice(0, 10), due) || a.id.localeCompare(b.id))
    .slice(0, limit);
};

const withLinks = (bill: BillPayment, links: string[]): BillPayment => {
  const { linkedTransactionIds: _previous, ...rest } = bill;
  return { ...rest, linkedTransactionId: links[0], ...(links.length > 1 ? { linkedTransactionIds: links.slice(1) } : {}) };
};

// saveBillPayment merges into the stored bill, so a cleared field must be sent as `undefined`, not left out.
export const explicitBillLinks = (bill: BillPayment): BillPayment => ({ linkedTransactionId: undefined, linkedTransactionIds: undefined, paidAmount: undefined, resolvedDate: undefined, ...bill });

/** The bill with `txId` added to its payments, and its status, paid amount and date as the Ledger now settles them. */
export const linkBillPayment = (bill: BillPayment, txId: string, transactions: Transaction[], accounts: Account[], today: Date): BillPayment => {
  const next = withLinks(bill, [...billLinkIds(bill).filter(id => id !== txId), txId]);
  return explicitBillLinks(reconcileLinkedObligationsOnTxChange([next], [], transactions, [], accounts, today).bills[0]);
};

/** The bill without `txId`; with no payment left it is open again (unpaid, nothing paid, no resolved date). */
export const unlinkBillPayment = (bill: BillPayment, txId: string, transactions: Transaction[], accounts: Account[], today: Date): BillPayment => {
  const links = billLinkIds(bill).filter(id => id !== txId);
  if (!links.length) {
    return { ...bill, status: 'unpaid', linkedTransactionId: undefined, linkedTransactionIds: undefined, paidAmount: undefined, resolvedDate: undefined };
  }
  return explicitBillLinks(reconcileLinkedObligationsOnTxChange([withLinks(bill, links)], [], transactions, [], accounts, today).bills[0]);
};
