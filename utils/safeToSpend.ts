import type { Account, BillPayment, Category, FinancialGoal, Invoice, RecurringTransaction, RecurringTransactionOverride, Transaction } from '../types';
import { convertCurrency, convertToMain, getMainCurrency, parseLocalDate, safeAdd, safeRound, safeSubtract, toLocalISOString } from '../utils';
import { asOfAccountBalance, collectSplitParentIds, confirmedFutureTransactions, effectiveBalanceEffect } from './balanceEngine';
import { reconcileAccountReserves, type ReserveCushionPolicy } from './goalReserves';
import { buildOccurrences, isOpen, matchPaid, OVERDUE_DAYS } from './scheduleModel';

const INCOME_LOOKAHEAD_DAYS = 62;
const DAY_MS = 86_400_000;

export interface SafeToSpendPayment {
  date: string;
  description: string;
  amount: number;
}

export interface SafeToSpend {
  /** Cash, less everything due before the next income, less the cushion. All in EUR. */
  amount: number;
  perDay: number;
  cash: number;
  upcoming: number;
  cushion: number;
  /** The next income date, or the last day of the month when none is scheduled. */
  until: string;
  untilReason: 'income' | 'monthEnd';
  daysLeft: number;
  accounts: Account[];
  payments: SafeToSpendPayment[];
  reserved?: number;
}

const isCash = (account: Account) => account.type === 'Other Assets' && account.otherSubType === 'Cash';

/** The primary checking account and cash accounts (D-076). With no primary set, every checking account counts. */
export const spendingAccounts = (accounts: Account[]): Account[] => {
  const open = accounts.filter(account => account.status !== 'closed' && (account.includeInAnalytics ?? true));
  const checking = open.filter(account => account.type === 'Checking');
  const primary = checking.filter(account => account.isPrimary);
  return [...(primary.length ? primary : checking), ...open.filter(isCash)];
};

interface SafeToSpendInput {
  accounts: Account[];
  transactions: Transaction[];
  /** Recurring items, including the synthetic loan and card payments. */
  recurringItems: RecurringTransaction[];
  bills: BillPayment[];
  overrides?: RecurringTransactionOverride[];
  cushion?: number;
  referenceDate?: Date;
  invoices?: Invoice[];
  categories?: Category[];
  goals?: FinancialGoal[];
  activeGoalIds?: readonly string[];
  goalOrder?: readonly string[];
  cushionPolicy?: ReserveCushionPolicy;
  conversionRates?: Record<string, number>;
}

export function computeSafeToSpend({
  accounts,
  transactions,
  recurringItems,
  bills,
  overrides = [],
  cushion = 0,
  referenceDate = new Date(),
  invoices = [],
  categories = [],
  goals,
  activeGoalIds,
  goalOrder,
  cushionPolicy,
  conversionRates,
}: SafeToSpendInput): SafeToSpend {
  const today = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate());
  const todayStr = toLocalISOString(today);
  const spending = spendingAccounts(accounts);
  const ids = new Set(spending.map(account => account.id));
  const accountsById = new Map(accounts.map(account => [account.id, account]));
  const splitParentIds = collectSplitParentIds(transactions);
  const mainCurrency = getMainCurrency();
  const toMain = (amt: number, cur: string) => (conversionRates ? convertCurrency(amt, cur, mainCurrency, conversionRates) : convertToMain(amt, cur));

  const todayBalances: Record<string, number> = {};
  const cash = spending.reduce((sum, account) => {
    const balance = asOfAccountBalance(account, transactions, todayStr, conversionRates, splitParentIds);
    const converted = toMain(balance, account.currency);
    todayBalances[account.id] = safeRound(converted, 2);
    return safeAdd(sum, converted);
  }, 0);

  const lookahead = new Date(today);
  lookahead.setDate(lookahead.getDate() + INCOME_LOOKAHEAD_DAYS);
  const lookaheadStr = toLocalISOString(lookahead);

  // Build canonical reconciled occurrences (excluding already-paid items and terminal warrant taxes).
  // `recurringItems` may already include synthetic loan/card payments from callers, so `includeSynthetic: false`.
  const occurrences = buildOccurrences({
    recurring: recurringItems,
    overrides,
    bills,
    invoices,
    categories,
    accounts,
    transactions,
    from: today,
    to: lookahead,
    today,
    overdueDays: OVERDUE_DAYS,
    includeSynthetic: false,
  });

  const openOccurrences = occurrences.filter(isOpen);

  // Confirmed future-dated Ledger entries (`date > today`), reconciled against open future occurrences
  // so each future inflow/outflow is counted exactly once (AUD-005, FIX-005).
  const futureTxs = confirmedFutureTransactions(transactions, todayStr, lookaheadStr, splitParentIds);
  const futureMatchedOccKeys = new Set<string>();
  if (futureTxs.length > 0) {
    const openFuture = openOccurrences.filter(o => o.date > todayStr);
    const seriesMap = new Map(openFuture.filter(o => o.series).map(o => [o.sourceId, o.series!]));
    const matched = matchPaid(openFuture, futureTxs, seriesMap);
    for (const key of matched.keys()) futureMatchedOccKeys.add(key);
  }

  const effectiveOccurrences = openOccurrences.filter(o => !futureMatchedOccKeys.has(o.key));

  // Next income landing in a spending account (either a reconciled planned occurrence or a confirmed future Ledger income).
  const futureLedgerIncomeDates = futureTxs
    .filter(tx => {
      if (!ids.has(tx.accountId)) return false;
      if (tx.transferId) {
        const pair = futureTxs.find(other => other.transferId === tx.transferId && other.id !== tx.id);
        if (pair && ids.has(pair.accountId)) return false; // internal move between two spending accounts
      }
      const acc = accountsById.get(tx.accountId);
      return effectiveBalanceEffect(tx, acc) > 0;
    })
    .map(tx => tx.date.slice(0, 10));

  const plannedIncomeDates = effectiveOccurrences
    .filter(o => {
      if (o.date <= todayStr) return false;
      if (o.type === 'income' || o.type === 'deposit') return !!o.accountId && ids.has(o.accountId);
      if (o.type === 'transfer') return !!o.toAccountId && ids.has(o.toAccountId) && !(o.accountId && ids.has(o.accountId));
      return false;
    })
    .map(o => o.date);

  const incomeDates = [...plannedIncomeDates, ...futureLedgerIncomeDates].sort();

  const until = incomeDates[0] ?? toLocalISOString(new Date(today.getFullYear(), today.getMonth() + 1, 0));
  const untilReason = incomeDates.length ? 'income' : 'monthEnd';
  const lastDay = new Date(parseLocalDate(until));
  // With a payday, what falls on that day is paid from the new income. A month end has no such cover, so it counts.
  if (untilReason === 'income') lastDay.setDate(lastDay.getDate() - 1);
  const lastDayStr = toLocalISOString(lastDay);

  const payments: SafeToSpendPayment[] = [];
  const overdueCutoff = toLocalISOString(new Date(today.getFullYear(), today.getMonth(), today.getDate() - OVERDUE_DAYS));

  // 1. Open planned outflows (recurring, synthetic, one-time bills) due up to `lastDay`.
  for (const o of effectiveOccurrences) {
    if (o.date > lastDayStr) continue;
    // Past-due recurring items follow the 7-day window; unpaid bills before lastDay are included when within window or unpaid.
    if (o.source !== 'bill' && o.date < overdueCutoff) continue;
    if (o.type === 'transfer') {
      if (!o.accountId || !ids.has(o.accountId)) continue;
      if (o.toAccountId && ids.has(o.toAccountId)) continue; // internal transfer between two spending accounts
      payments.push({ date: o.date, description: o.description, amount: toMain(o.amount, o.currency) });
    } else if (o.type === 'expense' || o.type === 'payment') {
      if (!o.accountId || !ids.has(o.accountId)) continue;
      payments.push({ date: o.date, description: o.description, amount: toMain(o.amount, o.currency) });
    }
  }

  // 2. Confirmed future Ledger outflows before `lastDay` (not internal moves between spending accounts).
  for (const tx of futureTxs) {
    const d = tx.date.slice(0, 10);
    if (d > lastDayStr) continue;
    if (!ids.has(tx.accountId)) continue;
    if (tx.transferId) {
      const pair = futureTxs.find(other => other.transferId === tx.transferId && other.id !== tx.id);
      if (pair && ids.has(pair.accountId)) continue;
    }
    const acc = accountsById.get(tx.accountId);
    const effect = effectiveBalanceEffect(tx, acc, conversionRates);
    if (effect < 0) {
      payments.push({
        date: d,
        description: tx.merchant || tx.description,
        amount: toMain(Math.abs(effect), acc?.currency || tx.currency),
      });
    }
  }

  payments.sort((a, b) => a.date.localeCompare(b.date));

  let reserved = 0;
  if (goals?.length) {
    const reserveSummary = reconcileAccountReserves({
      goals,
      activeGoalIds,
      accounts: spending,
      todayBalances,
      convert: (a, c) => toMain(a, c),
      goalOrder,
      globalCushion: cushion,
      cushionPolicy,
      transactions,
      todayStr,
    });
    reserved = safeRound(reserveSummary.totalAllocated, 2);
  }
  const effectiveFloor = cushionPolicy === 'overlap' ? Math.max(cushion, reserved) : safeAdd(cushion, reserved);

  const upcoming = payments.reduce((sum, payment) => safeAdd(sum, payment.amount), 0);
  const amount = safeRound(safeSubtract(safeSubtract(cash, upcoming), effectiveFloor), 2);
  const daysLeft = Math.max(1, Math.round((parseLocalDate(until).getTime() - today.getTime()) / DAY_MS));

  return {
    amount,
    perDay: amount > 0 ? safeRound(amount / daysLeft, 2) : 0,
    cash: safeRound(cash, 2),
    upcoming: safeRound(upcoming, 2),
    cushion,
    reserved,
    until,
    untilReason,
    daysLeft,
    accounts: spending,
    payments,
  };
}
