import type { Transaction } from '../types';
import { bankSourceOf, syncFill } from './lockedFields';

/*
 * How a bank sync batch meets the rows already in Crystal (AT-202, AT-203). Pure, so the cases are unit tested
 * (tests/unit/syncMatcher.test.ts).
 * - A bank id matches its row, whatever you edited on it.
 * - Rows without a bank id (`fallback-…`, a hash of the bank's own text) match as a multiset: N identical purchases
 *   stay N rows, whatever order or page they arrive in, and a deleted one stays deleted (TXN-08, TXN-12).
 * - Only synced rows are ever matched. A manual entry is never silently taken over by a bank row (TXN-08).
 * - A booked row settles its pending row even under a new bank id when exactly one pending row has the same account,
 *   amount and a date within the window; anything less certain is created and marked as a possible match, never merged
 *   (TXN-09). Pending rows never count toward the balance, so a suggestion cannot double a balance.
 */

export interface SyncMatchResult {
  created: Transaction[];
  updates: Transaction[];
  /** Rows you deleted earlier that the bank sent again, per Crystal account. */
  suppressed: Map<string, number>;
  /** New rows marked as possibly the booked version of a pending row. */
  suggestions: number;
}

const FALLBACK = /^(fallback-\d+)(?:-(\d+))?$/;
const baseOf = (sureId?: string) => (sureId ? FALLBACK.exec(sureId)?.[1] : undefined);
const isSynced = (tx: Transaction) => !!tx.importId?.startsWith('enable-banking-');
const dayDiff = (a: string, b: string) => Math.abs(Date.parse(a.slice(0, 10)) - Date.parse(b.slice(0, 10))) / 86_400_000;
const sameSign = (a: number, b: number) => (a < 0) === (b < 0);

export function matchSyncedTransactions(
  existing: readonly Transaction[],
  imported: readonly Transaction[],
  options: { deleted: Map<string, Set<string>>; syncedAt: string; pendingWindowDays?: number },
): SyncMatchResult {
  const window = options.pendingWindowDays ?? 10;
  const synced = existing.filter(isSynced);
  const byId = new Map(synced.map(tx => [tx.id, tx]));
  const bySure = new Map(synced.filter(tx => tx.sureId).map(tx => [`${tx.accountId}::${tx.sureId}`, tx]));
  const ids = new Set(existing.map(tx => tx.id));
  const claimed = new Set<string>();
  const updates = new Map<string, Transaction>();
  const created: Transaction[] = [];
  const suppressed = new Map<string, number>();
  const suppress = (tx: Transaction) => suppressed.set(tx.accountId, (suppressed.get(tx.accountId) ?? 0) + 1);
  let suggestions = 0;

  // Fallback pools: existing rows and remembered deletions per account and base id.
  const pool = new Map<string, Transaction[]>();
  const tombstones = new Map<string, number>();
  for (const tx of synced) {
    const base = baseOf(tx.sureId);
    if (!base) continue;
    const key = `${tx.accountId}::${base}`;
    pool.set(key, [...(pool.get(key) ?? []), tx]);
  }
  for (const [accountId, sureIds] of options.deleted) {
    for (const sureId of sureIds) {
      const base = baseOf(sureId);
      if (base) tombstones.set(`${accountId}::${base}`, (tombstones.get(`${accountId}::${base}`) ?? 0) + 1);
    }
  }

  const update = (current: Transaction, incoming: Transaction, extra: Partial<Transaction> = {}) => {
    claimed.add(current.id);
    const base = updates.get(current.id) ?? current;
    const filled = syncFill(base, incoming);
    const next = { ...(filled ?? base), ...extra };
    if (filled || Object.keys(extra).some(k => (base as unknown as Record<string, unknown>)[k] !== (extra as Record<string, unknown>)[k])) updates.set(current.id, next);
  };

  const pendingCandidates = (tx: Transaction) => synced.filter(row => row.isPending && !claimed.has(row.id) && row.accountId === tx.accountId
    && sameSign(row.amount, tx.amount) && dayDiff(row.date, tx.date) <= window);

  const create = (tx: Transaction, extra: Partial<Transaction> = {}) => {
    let row = tx;
    const base = baseOf(tx.sureId);
    if (base) {
      const key = `${tx.accountId}::${base}`;
      const idFor = (n: number) => (n ? `${tx.id}-${n}` : tx.id);
      let n = pool.get(key)?.length ?? 0;
      while (ids.has(idFor(n))) n += 1;
      if (n) row = { ...tx, id: idFor(n), sureId: `${base}-${n}` };
      pool.set(key, [...(pool.get(key) ?? []), row]);
    }
    const stamped: Transaction = { ...row, ...extra, needsReview: true, syncedAt: options.syncedAt, bankSource: bankSourceOf(row) };
    ids.add(stamped.id);
    claimed.add(stamped.id);
    if (!base && stamped.sureId) bySure.set(`${stamped.accountId}::${stamped.sureId}`, stamped);
    created.push(stamped);
  };

  for (const tx of imported) {
    const base = baseOf(tx.sureId);
    if (!base) {
      const match = byId.get(tx.id) ?? (tx.sureId ? bySure.get(`${tx.accountId}::${tx.sureId}`) : undefined);
      if (match && !claimed.has(match.id)) { update(match, tx); continue; }
      if (match) continue; // the same bank row twice in one batch (a repeated page)
      if (tx.sureId && options.deleted.get(tx.accountId)?.has(tx.sureId)) { suppress(tx); continue; }
    } else {
      const key = `${tx.accountId}::${base}`;
      const free = (pool.get(key) ?? []).find(row => !claimed.has(row.id) && byId.has(row.id));
      if (free) { update(free, tx); continue; }
      const deletedLeft = tombstones.get(key) ?? 0;
      if (deletedLeft > 0) { tombstones.set(key, deletedLeft - 1); suppress(tx); continue; }
    }

    const candidates = pendingCandidates(tx);
    if (!tx.isPending) {
      const exact = candidates.filter(row => row.amount === tx.amount);
      if (candidates.length === 1 && exact.length === 1) {
        update(exact[0], tx, { sureId: tx.sureId });
        continue;
      }
      if (candidates.length > 0) {
        suggestions += 1;
        create(tx, { settlesPendingId: (exact[0] ?? candidates[0]).id });
        continue;
      }
    } else {
      // A pending row the bank re-sent under a new id: same account, amount and day.
      const same = candidates.filter(row => row.amount === tx.amount && row.date.slice(0, 10) === tx.date.slice(0, 10));
      if (same.length === 1) { update(same[0], tx, { sureId: tx.sureId }); continue; }
    }
    create(tx);
  }

  return { created, updates: [...updates.values()], suppressed, suggestions };
}

/** The booked row taking over its pending twin: what you set on the pending row (locked merchant/description/category/date/amount, notes, tags) carries over. */
export const replacePendingWith = (booked: Transaction, pending: Transaction): Transaction => ({
  ...booked,
  settlesPendingId: undefined,
  ...(pending.lockedFields?.includes('category') ? { category: pending.category } : {}),
  ...(pending.lockedFields?.includes('merchant') ? { merchant: pending.merchant } : {}),
  ...(pending.lockedFields?.includes('description') ? { description: pending.description } : {}),
  ...(pending.lockedFields?.includes('date') ? { date: pending.date } : {}),
  ...(pending.lockedFields?.includes('amount') ? { amount: pending.amount } : {}),
  ...(pending.lockedFields?.length ? { lockedFields: pending.lockedFields } : {}),
  ...(pending.notes && !booked.notes ? { notes: pending.notes } : {}),
  ...(pending.tagIds?.length && !booked.tagIds?.length ? { tagIds: pending.tagIds } : {}),
});

/*
 * A row you entered by hand that the bank later sent too (AT-306). Suggested only when both sides are certain:
 * one bank row and one manual row on the same account, same amount, at most 3 days apart, neither with another
 * candidate. Links (transfers, splits) are never touched. Nothing is merged until you choose.
 */
export interface ManualDuplicate { id: string; bank: Transaction; manual: Transaction }
const DUPLICATE_DAYS = 3;
const linked = (tx: Transaction) => !!(tx.transferId || tx.parentTransactionId || tx.isSplitParent);

export const manualDuplicateSuggestions = (transactions: readonly Transaction[], rejected: readonly string[] = []): ManualDuplicate[] => {
  const bank = transactions.filter(tx => isSynced(tx) && !tx.isPending && !linked(tx));
  const manual = transactions.filter(tx => !tx.importId && !tx.isPending && !linked(tx));
  const near = (a: Transaction, b: Transaction) => a.accountId === b.accountId && a.amount === b.amount && dayDiff(a.date, b.date) <= DUPLICATE_DAYS;
  const ignored = new Set(rejected);
  return bank.flatMap(row => {
    const candidates = manual.filter(other => near(row, other));
    if (candidates.length !== 1) return [];
    const [hand] = candidates;
    if (bank.filter(other => near(other, hand)).length !== 1) return [];
    const id = `${row.id}:${hand.id}`;
    return ignored.has(id) ? [] : [{ id, bank: row, manual: hand }];
  });
};

/** The bank row keeping what you set by hand: your category (then locked by the save), notes and tags. */
export const keepBankRow = (bank: Transaction, manual: Transaction): Transaction => ({
  ...bank,
  ...(manual.category && manual.category !== 'Uncategorised' ? { category: manual.category } : {}),
  ...(manual.notes && !bank.notes ? { notes: manual.notes } : {}),
  ...(manual.tagIds?.length && !bank.tagIds?.length ? { tagIds: manual.tagIds } : {}),
});
