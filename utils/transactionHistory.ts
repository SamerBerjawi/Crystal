import type { Transaction } from '../types';

/*
 * Edit history per transaction (AT-302). Each of your saves that changes a tracked field adds one revision: when, and each
 * field's value before and after. Kept on the transaction, so it follows the row across devices and backups. Bank sync
 * and new rows add none. Capped so one busy row cannot grow the data without limit.
 */

export const TRACKED_FIELDS = ['date', 'amount', 'currency', 'accountId', 'merchant', 'description', 'category', 'type', 'notes'] as const;
export type TrackedField = typeof TRACKED_FIELDS[number];
type Value = string | number | null;
export interface TransactionRevision { at: string; changes: { field: TrackedField; from: Value; to: Value }[] }

export const MAX_REVISIONS = 20;
const MAX_TEXT = 200;
const value = (v: unknown): Value => v === undefined || v === null || v === '' ? null : typeof v === 'number' ? v : String(v).slice(0, MAX_TEXT);

/** `next` with the history carried over and, when a tracked field changed, one revision added. */
export const withRevision = <T extends Partial<Transaction>>(previous: Transaction | undefined, next: T, at: string): T => {
  if (!previous) return next;
  const changes = TRACKED_FIELDS.flatMap(field => {
    if (!(field in next)) return [];
    const from = value(previous[field]);
    const to = value(next[field]);
    return from === to ? [] : [{ field, from, to }];
  });
  const history = previous.revisions ?? [];
  if (changes.length === 0) return history.length ? { ...next, revisions: history } : next;
  return { ...next, revisions: [...history, { at, changes }].slice(-MAX_REVISIONS) };
};

/** Fields that record what happened to a row rather than what it is; ignored when checking whether a row changed. */
export const BOOKKEEPING_FIELDS = ['revisions', 'lockedFields', 'editedAfterImport'] as const;
export const withoutBookkeeping = (tx: Transaction) => {
  const copy: Partial<Transaction> = { ...tx };
  for (const field of BOOKKEEPING_FIELDS) delete copy[field];
  return copy;
};
