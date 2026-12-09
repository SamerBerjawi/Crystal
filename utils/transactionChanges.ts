import { v4 as uuidv4 } from 'uuid';
import { Account, Transaction } from '../types';
import { collectSplitParentIds, effectiveBalanceEffect, isRestatedForBalance, roundForCurrency } from './balanceEngine';
import { defaultCategory } from './overviewSummary';
import { safeAdd } from '../utils';
import { withoutBookkeeping } from './transactionHistory';

export type TransactionInput = Omit<Transaction, 'id'> & { id?: string };

export interface TransactionChanges {
  deletedIds: string[];
  updated: Transaction[];
  added: Transaction[];
  /** By account id, in that account's own currency. */
  balanceChanges: Record<string, number>;
}

/**
 * Works out a save once, with its ids and balance changes settled. React may run a state updater twice, so the updaters
 * that apply this must do nothing but apply it.
 */
export const planTransactionChanges = (current: Transaction[], saved: TransactionInput[], idsToDelete: string[], accounts: Account[]): TransactionChanges => {
  const balanceChanges: Record<string, number> = {};
  const accountOf = (id: string) => accounts.find(account => account.id === id);
  const splitParents = collectSplitParentIds([...current, ...saved] as Pick<Transaction, 'id' | 'isSplitParent'>[]);
  const move = (tx: Transaction, sign: 1 | -1) => {
    if (isRestatedForBalance(tx, splitParents)) return;
    const effect = sign * effectiveBalanceEffect(tx, accountOf(tx.accountId));
    balanceChanges[tx.accountId] = safeAdd(balanceChanges[tx.accountId] || 0, effect);
  };

  current.filter(tx => idsToDelete.includes(tx.id)).forEach(tx => move(tx, -1));
  const remaining = idsToDelete.length > 0 ? current.filter(tx => !idsToDelete.includes(tx.id)) : current;

  const updated: Transaction[] = [];
  const added: Transaction[] = [];
  saved.forEach(data => {
    const original = data.id ? remaining.find(tx => tx.id === data.id) : undefined;
    if (original) {
      const next = { ...original, ...data } as Transaction;
      move(original, -1);
      move(next, 1);
      updated.push(next);
    } else {
      const next = { ...data, category: data.category || defaultCategory(data), id: data.id || `txn-${uuidv4()}` } as Transaction;
      move(next, 1);
      added.push(next);
    }
  });

  return { deletedIds: idsToDelete, updated, added, balanceChanges };
};

export const applyTransactionChanges = (transactions: Transaction[], { deletedIds, updated, added }: TransactionChanges): Transaction[] => {
  const kept = deletedIds.length > 0 ? transactions.filter(tx => !deletedIds.includes(tx.id)) : transactions;
  return [...kept.map(tx => updated.find(item => item.id === tx.id) || tx), ...added];
};

export const applyBalanceChanges = (accounts: Account[], balanceChanges: Record<string, number>): Account[] => accounts.map(account => {
  const change = balanceChanges[account.id];
  if (!change) return account;
  return { ...account, balance: roundForCurrency(safeAdd(account.balance, change), account.currency) };
});

/**
 * Conflict-aware undo (AT-106/107, A103). Puts each row back to `before` only if it still looks exactly as the action
 * left it (`after`); a row edited or deleted since is reported as a conflict and left alone, never blindly replaced.
 */
export const undoUnlessChanged = (before: readonly Transaction[], after: readonly Transaction[], current: readonly Transaction[]) => {
  const now = new Map(current.map(tx => [tx.id, tx]));
  const restore: Transaction[] = [];
  const conflicts: string[] = [];
  before.forEach(original => {
    const applied = after.find(tx => tx.id === original.id);
    const present = now.get(original.id);
    // Locks and history are bookkeeping: a lock or revision added by the save itself is not a later edit.
    if (!applied || !present || JSON.stringify(withoutBookkeeping(present)) !== JSON.stringify(withoutBookkeeping(applied))) conflicts.push(original.id);
    else restore.push(original);
  });
  return { restore, conflicts };
};

/** What a delete really removes: a split purchase takes its parts, a transfer takes both sides (AT-304). */
export const expandDeletion = (transactions: readonly Transaction[], ids: readonly string[]): string[] => {
  const chosen = new Set(ids);
  const splitParents = new Set(transactions.filter(t => t.isSplitParent && chosen.has(t.id)).map(t => t.id));
  transactions.forEach(t => { if (t.parentTransactionId && splitParents.has(t.parentTransactionId)) chosen.add(t.id); });
  const transferIds = new Set(transactions.filter(t => t.transferId && chosen.has(t.id)).map(t => t.transferId));
  transactions.forEach(t => { if (t.transferId && transferIds.has(t.transferId)) chosen.add(t.id); });
  return [...chosen].filter(id => transactions.some(t => t.id === id));
};

/** The rows a delete removes and how each account's balance moves, from the same plan the save uses (AT-303). */
export const deletionImpact = (transactions: Transaction[], ids: readonly string[], accounts: Account[]) => {
  const all = expandDeletion(transactions, ids);
  return { ids: all, balanceChanges: planTransactionChanges(transactions, [], all, accounts).balanceChanges };
};
