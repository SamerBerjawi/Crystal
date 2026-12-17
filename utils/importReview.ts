import type { Transaction } from '../types';
import { safeAdd } from '../utils';

/*
 * Import review and recovery (AT-207). Pure, so it is unit tested (tests/unit/importReview.test.ts).
 * - Each file row is "new", "existing" (the same account, day, amount, currency and text is already in Crystal) or
 *   "possible" (same account, amount and currency within two days, different text). Matching is one-to-one, so two
 *   identical purchases in a file and one in Crystal give one existing and one new: reimporting a file adds nothing,
 *   and nothing is merged or deleted.
 * - The balance impact is the plain sum per account of the rows that will be added; no correction rows are created.
 * - Undoing an import removes only rows still as imported; rows you edited since stay.
 */

export type ImportRowStatus = 'new' | 'existing' | 'possible';
type Row = Pick<Transaction, 'accountId' | 'date' | 'amount' | 'currency' | 'description' | 'merchant'>;

const text = (tx: Row) => `${tx.description ?? ''}|${tx.merchant ?? ''}`.trim().toLowerCase();
const day = (tx: Row) => tx.date.slice(0, 10);
const days = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

export function classifyImportRows(rows: readonly Row[], existing: readonly Transaction[]): ImportRowStatus[] {
  const pool = existing.filter(tx => !tx.isSplitParent && !tx.isCombinedParent);
  const used = new Set<string>();
  const sameMoney = (a: Row, b: Row) => a.accountId === b.accountId && a.amount === b.amount && a.currency === b.currency;
  const take = (match: (tx: Transaction) => boolean) => {
    const found = pool.find(tx => !used.has(tx.id) && match(tx));
    if (found) used.add(found.id);
    return !!found;
  };
  // Exact matches first across the whole file, so a near-match never takes a row an exact one needs.
  const status: ImportRowStatus[] = rows.map(row => (take(tx => sameMoney(tx, row) && day(tx) === day(row) && text(tx) === text(row)) ? 'existing' : 'new'));
  return status.map((s, i) => (s === 'new' && take(tx => sameMoney(tx, rows[i]) && days(day(tx), day(rows[i])) <= 2) ? 'possible' : s));
}

export const importImpact = (rows: readonly Pick<Transaction, 'accountId' | 'amount'>[]) =>
  rows.reduce((sum, row) => sum.set(row.accountId, safeAdd(sum.get(row.accountId) ?? 0, row.amount)), new Map<string, number>());

/** Marks an imported row you changed, so undoing its import leaves it alone. */
export const markImportEdit = <T extends Partial<Transaction>>(previous: Transaction | undefined, next: T): T => {
  if (!previous?.importId?.startsWith('imp-') || previous.editedAfterImport) return next;
  const fields = ['accountId', 'date', 'amount', 'currency', 'description', 'merchant', 'category', 'notes', 'tagIds'] as const;
  const changed = fields.some(field => field in next && JSON.stringify(next[field] ?? null) !== JSON.stringify(previous[field] ?? null));
  return changed ? { ...next, editedAfterImport: true } : next;
};

/** Which rows undoing an import removes, and how many it keeps because you edited them. */
export const importUndo = (importId: string, transactions: readonly Transaction[]) => {
  const rows = transactions.filter(tx => tx.importId === importId);
  return { remove: rows.filter(tx => !tx.editedAfterImport).map(tx => tx.id), kept: rows.filter(tx => tx.editedAfterImport).length };
};

/** Column choices remembered for a file layout (AT-206/207). Kept in preferences so they follow you across devices. */
export interface SavedImportMapping {
  columnMap: Record<string, string>;
  dateFormat: string;
  amountConfig: string;
  accountSource: 'column' | 'single';
  accountId?: string;
  savedAt: string;
}

const MAX_SAVED_MAPPINGS = 20;

/** The same columns in any order are the same layout. */
export const importMappingKey = (importType: string, headers: readonly string[]) =>
  `${importType}:${[...headers].map(h => h.trim().toLowerCase()).sort().join('|')}`;

/** A saved mapping, minus any column the file no longer has. */
export const savedMappingFor = (saved: Record<string, SavedImportMapping> | undefined, key: string, headers: readonly string[]) => {
  const hit = saved?.[key];
  if (!hit) return undefined;
  const columnMap = Object.fromEntries(Object.entries(hit.columnMap).filter(([, col]) => !col || headers.includes(col)));
  return { ...hit, columnMap };
};

/** Adds or replaces one mapping, keeping the most recent ones. */
export const rememberMapping = (saved: Record<string, SavedImportMapping> | undefined, key: string, mapping: SavedImportMapping) =>
  Object.fromEntries(
    Object.entries({ ...saved, [key]: mapping })
      .sort(([, a], [, b]) => b.savedAt.localeCompare(a.savedAt))
      .slice(0, MAX_SAVED_MAPPINGS),
  );
