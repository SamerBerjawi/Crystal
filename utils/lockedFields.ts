import type { Transaction } from '../types';

/*
 * Locked fields. Bank sync fills a synced transaction's merchant and description when they are empty, and settles a
 * pending row's amount and date when it books. When you edit one of the lockable fields on a synced transaction, it is
 * locked so a later sync or rule run leaves your value alone, even if you cleared it (AT-105). The bank's own values are
 * kept in `bankSource`, so any locked field can be reset to them explicitly. Pure, so it is unit tested
 * (tests/unit/lockedFields.test.ts).
 */

export const LOCKABLE_FIELDS = ['merchant', 'description', 'category', 'amount', 'date'] as const;
export type LockableField = (typeof LOCKABLE_FIELDS)[number];

/** A transaction brought in by a bank connection (as opposed to one you entered or imported from a file). */
export const isBankSynced = (tx: Pick<Transaction, 'importId'>) => !!tx.importId?.startsWith('enable-banking-');

export const isLocked = (tx: Pick<Transaction, 'lockedFields'>, field: LockableField) => !!tx.lockedFields?.includes(field);

/**
 * `next` with every lockable field you changed on a bank-synced transaction added to `lockedFields`.
 * Anything not synced, or not changed, comes back untouched.
 */
export const withEditLocks = <T extends Partial<Transaction>>(previous: Transaction | undefined, next: T): T => {
  if (!previous || !isBankSynced(previous)) return next;
  // A save that drops a lock (reset to the bank value) is an explicit unlock: that field is not locked again by the same save.
  const unlocked = 'lockedFields' in next ? (previous.lockedFields ?? []).filter(field => !next.lockedFields?.includes(field)) : [];
  const locked = new Set<LockableField>((previous.lockedFields ?? []).filter(field => !unlocked.includes(field)));
  for (const field of LOCKABLE_FIELDS) {
    if (!unlocked.includes(field) && field in next && (next[field] ?? '') !== (previous[field] ?? '')) locked.add(field);
  }
  if (unlocked.length === 0 && locked.size === (previous.lockedFields?.length ?? 0)) return next;
  return { ...next, lockedFields: LOCKABLE_FIELDS.filter(field => locked.has(field)) };
};

/**
 * What a sync may fill on an existing transaction: an empty merchant or description from the bank's record
 * (and a merchant that earlier syncs wrongly set to Apple), never a locked field. Undefined when there is nothing to change.
 */
export const syncFill = (existing: Transaction, incoming: Pick<Transaction, 'merchant' | 'description'> & Partial<Transaction>): Transaction | undefined => {
  // Earlier syncs read "Apple Pay" in card text as the merchant Apple. When the bank record now resolves to a
  // different merchant and you never edited it, correct it. A real Apple purchase resolves to Apple again.
  const wrongApple = existing.merchant === 'Apple' && !!incoming.merchant && incoming.merchant !== 'Apple';
  const merchant = (!existing.merchant || wrongApple) && incoming.merchant && !isLocked(existing, 'merchant') ? incoming.merchant : existing.merchant;
  const description = !existing.description && incoming.description && !isLocked(existing, 'description') ? incoming.description : existing.description;
  const source = bankSourceOf(incoming);
  // Only a change to evidence already held counts as an update; rows synced before AT-105 pick it up with their next real change.
  const sourceChanged = !!source && !!existing.bankSource && JSON.stringify(source) !== JSON.stringify(existing.bankSource);
  if (existing.isPending && !incoming.isPending && incoming.accountId === existing.accountId && incoming.amount !== undefined && incoming.date && incoming.currency && incoming.type) {
    return {
      ...existing, merchant, description, isPending: false,
      amount: isLocked(existing, 'amount') ? existing.amount : incoming.amount,
      date: isLocked(existing, 'date') ? existing.date : incoming.date,
      currency: incoming.currency, type: incoming.type,
      ...(source ? { bankSource: source } : {}),
    };
  }
  if (merchant === existing.merchant && description === existing.description && !sourceChanged) return undefined;
  return { ...existing, merchant, description, ...(source ? { bankSource: source } : {}) };
};

/** The bank's own values for a synced row: evidence kept apart from the values you see and edit. */
export const bankSourceOf = (tx: Partial<Transaction>): Transaction['bankSource'] | undefined =>
  tx.amount === undefined || !tx.date ? undefined : { merchant: tx.merchant ?? '', description: tx.description ?? '', amount: tx.amount, date: tx.date };

/** Export columns that keep the bank's values apart from yours (AT-207). Empty for rows the bank never sent. */
export const bankSourceColumns = (tx: Pick<Transaction, 'bankSource'>) => ({
  bankMerchant: tx.bankSource?.merchant ?? '',
  bankDescription: tx.bankSource?.description ?? '',
  bankAmount: tx.bankSource?.amount ?? '',
  bankDate: tx.bankSource?.date ?? '',
});

/** Puts one locked field back to the bank's value and unlocks it. Other locks stay. Undefined when there is no bank value. */
export const resetToSource = (tx: Transaction, field: LockableField): Transaction | undefined => {
  if (field === 'category') return { ...tx, lockedFields: tx.lockedFields?.filter(f => f !== field) };
  const source = tx.bankSource;
  if (!source) return undefined;
  return { ...tx, [field]: source[field], lockedFields: tx.lockedFields?.filter(f => f !== field) };
};
