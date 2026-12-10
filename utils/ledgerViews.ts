/*
 * Saved Ledger views (AT-301): a name and the filters it applies, kept in preferences so they follow you across devices.
 * Accounts are stored by id, so renaming an account doesn't break a view; ids that no longer exist are dropped on apply.
 */

export interface LedgerViewFilters {
  search: string;
  type: 'all' | 'income' | 'expense' | 'transfer';
  startDate: string;
  endDate: string;
  minAmount: string;
  maxAmount: string;
  merchant: string;
  accountIds: string[];
  categoryNames: string[];
  tagIds: string[];
  locations: string[];
}

export interface LedgerView { id: string; name: string; filters: LedgerViewFilters }

export const MAX_LEDGER_VIEWS = 20;

/** Adds a view, or replaces the one with the same name (case ignored). */
export const saveLedgerView = (views: readonly LedgerView[] | undefined, name: string, filters: LedgerViewFilters, id: string): LedgerView[] => {
  const clean = name.trim().slice(0, 60);
  const rest = (views ?? []).filter(view => view.name.toLowerCase() !== clean.toLowerCase());
  return [...rest, { id, name: clean, filters }].slice(-MAX_LEDGER_VIEWS);
};

/** The view's filters with accounts and tags that no longer exist left out. */
export const viewFiltersFor = (view: LedgerView, known: { accountIds: readonly string[]; tagIds: readonly string[] }): LedgerViewFilters => ({
  ...view.filters,
  accountIds: view.filters.accountIds.filter(id => known.accountIds.includes(id)),
  tagIds: view.filters.tagIds.filter(id => known.tagIds.includes(id)),
});

/** Ledger columns you can hide. Date, details and amount always show. */
export const OPTIONAL_LEDGER_COLUMNS = [
  { id: 'account', label: 'Account' },
  { id: 'category', label: 'Category' },
  { id: 'location', label: 'Location' },
  { id: 'tags', label: 'Tags' },
] as const;
export type OptionalLedgerColumn = typeof OPTIONAL_LEDGER_COLUMNS[number]['id'];
