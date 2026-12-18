import type { Account, Transaction } from '../types';
import { safeAdd, safeRound } from '../utils';
import { currencyDigits } from './currencies';

/*
 * Structural integrity of transaction relationships (AT-102). Pure: it reports, it never repairs. Callers use it to refuse
 * a save that would break a link (`linkIssuesIntroduced`) and, later, to list structural problems in the data quality
 * view. Deliberately silent about bank-reported balances: a difference from the bank is not a structural problem.
 */

export type LinkIssueKind =
  | 'unknown-account'
  | 'transfer-leg-count'
  | 'transfer-same-account'
  | 'transfer-same-direction'
  | 'orphan-child'
  | 'child-account-mismatch'
  | 'split-sum'
  | 'combined-empty'
  | 'loan-components';

export interface LinkIssue {
  kind: LinkIssueKind;
  /** Transfer id or parent id the issue is about, else the transaction id. */
  key: string;
  transactionIds: string[];
  detail: string;
}

const day = (tx: Transaction) => tx.date.slice(0, 10);

export function validateTransactionLinks(transactions: readonly Transaction[], accounts: readonly Pick<Account, 'id'>[]): LinkIssue[] {
  const issues: LinkIssue[] = [];
  const accountIds = new Set(accounts.map(a => a.id));
  const byId = new Map(transactions.map(tx => [tx.id, tx]));
  const transfers = new Map<string, Transaction[]>();
  const children = new Map<string, Transaction[]>();

  for (const tx of transactions) {
    if (!accountIds.has(tx.accountId)) issues.push({ kind: 'unknown-account', key: tx.id, transactionIds: [tx.id], detail: `Account ${tx.accountId} does not exist` });
    if (tx.transferId) (transfers.get(tx.transferId) ?? transfers.set(tx.transferId, []).get(tx.transferId)!).push(tx);
    if (tx.parentTransactionId) (children.get(tx.parentTransactionId) ?? children.set(tx.parentTransactionId, []).get(tx.parentTransactionId)!).push(tx);
    if (tx.principalAmount != null && tx.interestAmount != null) {
      const digits = currencyDigits(tx.currency);
      const parts = safeRound(safeAdd(Math.abs(tx.principalAmount), Math.abs(tx.interestAmount)), digits);
      if (parts > safeRound(Math.abs(tx.amount), digits)) {
        issues.push({ kind: 'loan-components', key: tx.id, transactionIds: [tx.id], detail: `Principal and interest ${parts} exceed the payment ${Math.abs(tx.amount)}` });
      }
    }
  }

  for (const [transferId, legs] of transfers) {
    // Spare-change round-ups and similar keep their own pairing; only two-leg transfers are checked for direction.
    const ids = legs.map(l => l.id);
    if (legs.length !== 2) { issues.push({ kind: 'transfer-leg-count', key: transferId, transactionIds: ids, detail: `${legs.length} legs` }); continue; }
    const [a, b] = legs;
    if (a.accountId === b.accountId) issues.push({ kind: 'transfer-same-account', key: transferId, transactionIds: ids, detail: 'Both legs are on one account' });
    if (Math.sign(a.amount) === Math.sign(b.amount) && a.amount !== 0) issues.push({ kind: 'transfer-same-direction', key: transferId, transactionIds: ids, detail: 'Both legs move money the same way' });
  }

  for (const [parentId, rows] of children) {
    const parent = byId.get(parentId);
    const ids = rows.map(r => r.id);
    if (!parent || (!parent.isSplitParent && !parent.isCombinedParent)) {
      issues.push({ kind: 'orphan-child', key: parentId, transactionIds: ids, detail: 'Parent is missing or no longer split or combined' });
      continue;
    }
    if (parent.isSplitParent) {
      if (rows.some(r => r.accountId !== parent.accountId)) issues.push({ kind: 'child-account-mismatch', key: parentId, transactionIds: ids, detail: 'A split part is on another account' });
      const digits = currencyDigits(parent.currency);
      const sum = safeRound(rows.reduce((s, r) => safeAdd(s, r.amount), 0), digits);
      if (sum !== safeRound(parent.amount, digits)) issues.push({ kind: 'split-sum', key: parentId, transactionIds: [parentId, ...ids], detail: `Parts add up to ${sum}, the purchase is ${parent.amount}` });
    }
  }
  for (const tx of transactions) {
    if (tx.isCombinedParent && !children.has(tx.id)) issues.push({ kind: 'combined-empty', key: tx.id, transactionIds: [tx.id], detail: 'Combined entry has no transactions in it' });
  }

  return issues.sort((x, y) => x.kind.localeCompare(y.kind) || x.key.localeCompare(y.key) || day(byId.get(x.transactionIds[0]) ?? ({ date: '' } as Transaction)).localeCompare(day(byId.get(y.transactionIds[0]) ?? ({ date: '' } as Transaction))));
}

const issueKey = (i: LinkIssue) => `${i.kind}|${i.key}`;

/** Issues present after a change that were not there before, so a save can refuse to break a link without blocking on old problems. */
export function linkIssuesIntroduced(before: readonly Transaction[], after: readonly Transaction[], accounts: readonly Pick<Account, 'id'>[]): LinkIssue[] {
  const old = new Set(validateTransactionLinks(before, accounts).map(issueKey));
  return validateTransactionLinks(after, accounts).filter(i => !old.has(issueKey(i)));
}
