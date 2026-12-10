import type { Account, Category, Transaction } from '../types';
import { resolveAccountBalance, convertToMain, round2, safeAdd, safeSubtract, toLocalISOString } from '../utils';
import { netWorthHistory } from "./accountPagesModel";
import { collectSplitParentIds, effectiveBalanceEffect, isRestatedForBalance, actualAnalyticsTransactions, economicLoanTransactions } from './balanceEngine';
import { parentCategoryName } from './budgetModel';
import { isCounted } from './reportsModel';
import { countsIn, holdsMoney } from './accountScope';

/*
 * What FIRE starts from: the counted accounts, their history and your savings rate. Pure, and tested in tests/unit/fireModel.test.ts.
 *
 * Everything is in today's money. The expected return is a REAL return (after inflation), so the FI number does not
 * drift and contributions need no inflation adjustment. Amounts are in the main currency.
 *
 * This is arithmetic on your own figures, not advice: it assumes steady returns and steady saving, which real life does
 * not. The page says so, and shows a range.
 */

// ---- accounts and history ----

const inAnalytics = (account: Account) => holdsMoney(account) && countsIn(account, 'netWorth');

/** Cash, savings and investments, which is what most people count toward independence. A home or a car is not spendable. */
export const defaultFireAccounts = (accounts: Account[]): Account[] =>
  accounts.filter(account => inAnalytics(account) && (account.type === 'Checking' || account.type === 'Savings' || account.type === 'Investment' || (account.type === 'Other Assets' && account.otherSubType === 'Cash')));

const monthKeyOf = (date: string) => date.slice(0, 7);
const keyOfDate = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
const addMonthsToKey = (key: string, months: number) => {
  const [year, month] = key.split('-').map(Number);
  const index = year * 12 + (month - 1) + months;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
};
const monthsBetweenKeys = (from: string, to: string) => {
  const [fy, fm] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  return (ty - fy) * 12 + (tm - fm);
};

export interface ValuePoint { month: string; value: number }

/** Ledger history at current FX. Only recorded market adjustments affect prior values. */
export const balanceHistory = (selected: Account[], transactions: Transaction[], today: Date, maxMonths = 60, rates?: Record<string, number>): ValuePoint[] => {
  const parents = collectSplitParentIds(transactions);
  const current = keyOfDate(today);
  const day = toLocalISOString(today);
  let earliest: string | undefined;
  const byAccount = new Map<string, Transaction[]>();
  for (const row of transactions) {
    if (isRestatedForBalance(row, parents)) continue;
    const own = byAccount.get(row.accountId) ?? [];
    own.push(row);
    byAccount.set(row.accountId, own);
  }
  const items = defaultFireAccounts(selected).map(account => {
    const rows = byAccount.get(account.id) ?? [];
    const amounts = maxMonths === 0 ? [] : rows.map(tx => {
      const date = tx.date.slice(0, 10);
      if (date <= day && (!earliest || date < earliest)) earliest = date;
      return { date, amount: effectiveBalanceEffect(tx, account, rates) };
    });
    return { account, amounts, todayBalance: resolveAccountBalance(account, rows, {}, { referenceDate: today, rates }) };
  });
  const length = earliest ? Math.min(maxMonths, monthsBetweenKeys(monthKeyOf(earliest), current)) + 2 : 1;
  return netWorthHistory(items, length, (value, a) => convertToMain(value, a.currency, rates), today)
    .map(point => ({ month: point.month, value: point.net }));
};

// ---- savings rate ----

export interface MonthCashflow { month: string; income: number; spending: number; saved: number; rate: number | null; partial: boolean }

/** Income and spending per month for the last `months` months. Transfers are neither, so moving money to savings is saving. */
export const monthlyCashflow = (transactions: Transaction[], accounts: Account[], today: Date, months = 24, showAdjustments = false, expenseCategories: Category[] = []): MonthCashflow[] => {
  const ids = new Set(accounts.filter(inAnalytics).map(account => account.id));
  const currentMonth = keyOfDate(today);
  const todayKey = toLocalISOString(today).slice(0, 10);
  const totals = new Map<string, { income: number; spending: number }>();
  economicLoanTransactions(actualAnalyticsTransactions(transactions, todayKey), accounts).forEach(tx => {
    if (!ids.has(tx.accountId) || !isCounted(tx, showAdjustments) || tx.date.slice(0, 10) > todayKey) return;
    const cell = totals.get(monthKeyOf(tx.date)) ?? { income: 0, spending: 0 };
    if (tx.type === 'income' && parentCategoryName(tx.category, expenseCategories)) cell.spending = safeSubtract(cell.spending, Math.abs(convertToMain(tx.amount, tx.currency)));
    else if (tx.type === 'income') cell.income = safeAdd(cell.income, Math.abs(convertToMain(tx.amount, tx.currency)));
    else if (tx.type === 'expense') cell.spending = safeAdd(cell.spending, Math.abs(convertToMain(tx.amount, tx.currency)));
    totals.set(monthKeyOf(tx.date), cell);
  });
  const earliest = [...totals.keys()].sort()[0];
  if (!earliest) return [];
  const start = monthsBetweenKeys(earliest, currentMonth) >= months ? addMonthsToKey(currentMonth, -(months - 1)) : earliest;
  const out: MonthCashflow[] = [];
  for (let key = start; key <= currentMonth; key = addMonthsToKey(key, 1)) {
    const cell = totals.get(key) ?? { income: 0, spending: 0 };
    const saved = round2(safeSubtract(cell.income, cell.spending));
    out.push({ month: key, income: round2(cell.income), spending: round2(cell.spending), saved, rate: cell.income > 0 ? saved / cell.income : null, partial: key === currentMonth });
  }
  return out;
};

export interface TrailingSavings { income: number; spending: number; saved: number; rate: number | null; months: number }

/** The last `count` finished calendar months since first activity. A short history is used as far as it goes. */
export const trailingSavings = (series: MonthCashflow[], count = 12): TrailingSavings => {
  const used = series.filter(month => !month.partial).slice(-count);
  const income = used.reduce((sum, month) => safeAdd(sum, month.income), 0);
  const spending = used.reduce((sum, month) => safeAdd(sum, month.spending), 0);
  return { income: round2(income), spending: round2(spending), saved: round2(safeSubtract(income, spending)), rate: income > 0 ? safeSubtract(income, spending) / income : null, months: used.length };
};
