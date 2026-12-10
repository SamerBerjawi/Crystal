import type { Account } from '../types';

/*
 * What an account counts in (AT-402, ACC-02). Three separate choices, each falling back to the older single switch
 * (`includeInAnalytics`), so an account you never touched behaves exactly as before:
 * - net worth: Accounts and Dashboard totals, net-worth history, FIRE;
 * - reports: spending, income and other figures worked out from its transactions;
 * - forecast: Safe to spend and other looks ahead.
 * `ownershipShare` (1-100, unset = all of it) scales only net worth; the account's own balance stays the full amount.
 * Nothing about who can see the data changes: this is your own accounting, not sharing.
 */
export type AccountScope = 'netWorth' | 'reports' | 'forecast';
const FIELD = { netWorth: 'inNetWorth', reports: 'inReports', forecast: 'inForecast' } as const;

export const countsIn = (account: Pick<Account, 'includeInAnalytics' | 'inNetWorth' | 'inReports' | 'inForecast'>, scope: AccountScope): boolean =>
  account[FIELD[scope]] ?? account.includeInAnalytics ?? true;

/** The part of the account that is yours, as a fraction. Unset or out of range is all of it (never assumed 50/50). */
export const ownedFraction = (account: Pick<Account, 'ownershipShare'>): number => {
  const share = account.ownershipShare;
  return typeof share === 'number' && share > 0 && share < 100 ? share / 100 : 1;
};

/** Ids of accounts counted in one scope, for the many places that filter transactions by account. */
export const accountIdsIn = (accounts: readonly Account[], scope: AccountScope) =>
  new Set(accounts.filter(account => countsIn(account, scope)).map(account => account.id));

/** D-AT-08 (AT-401): open, or closed with money still in it or still owed; such an account keeps counting in totals. */
export const holdsMoney = (account: Pick<Account, 'status' | 'balance'>) =>
  account.status !== 'closed' || Math.abs(account.balance ?? 0) >= 0.005;

/**
 * AT-403/405: money you can't take out today: a fixed term that hasn't matured, or a savings account that needs notice.
 * Display only; it still counts in your balance and net worth.
 */
export const notAvailableToday = (account: Pick<Account, 'maturityDate' | 'noticeDays'>, today: string) =>
  (!!account.maturityDate && account.maturityDate > today) || (account.noticeDays ?? 0) > 0;

/**
 * AT-406: an open account that has transactions but none in the last year: the last day it moved, else null.
 * Display only; a dormant account keeps counting and nothing changes on it.
 */
export const dormantSince = (account: Pick<Account, 'status'>, transactionDates: string[], today: string): string | null => {
  if (account.status === 'closed' || transactionDates.length === 0) return null;
  const last = transactionDates.reduce((max, date) => (date > max ? date : max)).slice(0, 10);
  const yearAgo = `${Number(today.slice(0, 4)) - 1}${today.slice(4, 10)}`;
  return last < yearAgo ? last : null;
};
