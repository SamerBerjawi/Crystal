import type {
  Account,
  BillPayment,
  Category,
  Currency,
  RecurringTransaction,
  Transaction,
} from '../types';
import { getMainCurrency, round2, safeAdd, safeDivide, safeMultiply, safeSubtract, toLocalISOString } from '../utils';
import { collectReversedTransactionIds, collectSplitParentIds } from './balanceEngine';
import {
  BUDGET_ACCOUNT_TYPES,
  budgetAccountIds,
  monthBounds,
  monthOf,
  parentCategoryName,
  shiftMonth,
  UNCATEGORIZED,
  type Convert,
  type Month,
} from './budgetModel';
import { isSpendingAllowance } from './spendingAllowances';

/*
 * Planning 3.0 Historical Spending Intelligence (P3-05).
 * Pure, deterministic, strict-typed analytics and reviewable weekly allowance suggestions.
 * Never creates or modifies recurring items, budgets, or ledger rows automatically (D-02, A03, A87).
 */

export interface SpendingAccountShare {
  accountId: string;
  accountName: string;
  currency: Currency;
  totalDisplay: number;
  totalNative: number;
  sharePct: number;
}

export interface CategorySeasonalSignal {
  peakMonth?: number; // 1-12
  peakMonthName?: string;
  peakMultiplier?: number;
  troughMonth?: number; // 1-12
  troughMonthName?: string;
  troughMultiplier?: number;
}

export interface WeeklyBacktestPrediction {
  weekIndex: number;
  predicted: number;
  actual: number;
  absError: number;
}

export interface WeeklyBacktestResult {
  weeksEvaluated: number;
  meanAbsError: number;
  medianAbsError: number;
  meanActual: number;
  withinTolerancePct: number;
  uncertainty: 'low' | 'medium' | 'high';
  predictions: WeeklyBacktestPrediction[];
}

export interface CategorySpendingInsight {
  categoryName: string;
  avg3m: number;
  avg6m: number;
  avg12m: number;
  observedAvg: number;
  medianMonthly: number;
  weeklyFromMedian: number;
  weeklyFromAvg3m: number;
  currentMonthSpend: number;
  monthsAvailable: number;
  incompleteHistory: boolean;
  trendPct: number | null;
  seasonal: CategorySeasonalSignal;
  excludedFixedTotal: number;
  excludedFixedCount: number;
  accountBreakdown: SpendingAccountShare[];
  weeklyTotals: number[];
  backtest: WeeklyBacktestResult;
}

export interface WeeklyAllowanceSuggestion {
  id: string;
  categoryName: string;
  recommendedWeeklyAmount: number;
  accountId: string;
  accountName: string;
  currency: Currency;
  recommendedNativeWeeklyAmount: number;
  existingAllowanceId?: string;
  uncertainty: 'low' | 'medium' | 'high';
  evidence: {
    avg3m: number;
    avg6m: number;
    avg12m: number;
    medianMonthly: number;
    monthsAvailable: number;
    incompleteHistory: boolean;
    trendPct: number | null;
    seasonal: CategorySeasonalSignal;
    excludedFixedTotal: number;
    excludedFixedCount: number;
    accountBreakdown: SpendingAccountShare[];
    backtest: WeeklyBacktestResult;
  };
}

export interface ForecastAllowanceCoverage {
  hasActiveAllowances: boolean;
  activeCount: number;
  hasHistoricalVariableSpend: boolean;
  historicalCategoryCount: number;
  status: 'covered' | 'no-allowances' | 'no-expenditure-data';
}

export interface AnalyzeSpendingOptions {
  accounts: Account[];
  transactions: Transaction[];
  categories: Category[];
  recurringTransactions: RecurringTransaction[];
  billsAndPayments?: BillPayment[];
  convert: Convert;
  today: Date;
  accountIds?: Set<string>;
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

const medianOf = (values: number[]): number => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return round2(sorted[mid]);
  return round2(safeDivide(safeAdd(sorted[mid - 1], sorted[mid]), 2));
};

const addDaysLocal = (d: Date, n: number): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

const mondayOfWeek = (d: Date): Date => {
  const day = d.getDay();
  const offset = day === 0 ? -6 : 1 - day;
  return addDaysLocal(d, offset);
};

const monthKey = (m: Month): string => `${m.year}-${String(m.month + 1).padStart(2, '0')}`;

const monthsBetweenInclusive = (fromYm: string, toYm: string): number => {
  const [fy, fm] = fromYm.split('-').map(Number);
  const [ty, tm] = toYm.split('-').map(Number);
  if (!Number.isFinite(fy) || !Number.isFinite(fm) || !Number.isFinite(ty) || !Number.isFinite(tm)) return 0;
  return (ty - fy) * 12 + (tm - fm) + 1;
};

/**
 * Strictly causal (no-lookahead) backtest over an ordered series of completed weekly totals.
 * Each week `i` (`i >= 1`) is predicted exclusively from trailing weeks `0 .. i - 1` (capped to last 12 weeks).
 */
export const backtestWeeklyEstimate = (weeklyTotals: number[]): WeeklyBacktestResult => {
  if (weeklyTotals.length < 2) {
    return {
      weeksEvaluated: 0,
      meanAbsError: 0,
      medianAbsError: 0,
      meanActual: weeklyTotals.length === 1 ? round2(Math.max(0, weeklyTotals[0])) : 0,
      withinTolerancePct: 0,
      uncertainty: 'high',
      predictions: [],
    };
  }

  const predictions: WeeklyBacktestPrediction[] = [];
  let sumErr = 0;
  let sumActual = 0;
  let withinCount = 0;

  for (let i = 1; i < weeklyTotals.length; i += 1) {
    const historyWindow = weeklyTotals.slice(Math.max(0, i - 12), i).map(v => Math.max(0, v));
    const predicted = medianOf(historyWindow);
    const actual = round2(Math.max(0, weeklyTotals[i]));
    const absError = round2(Math.abs(safeSubtract(actual, predicted)));
    const tolerance = Math.max(10, safeMultiply(Math.max(actual, predicted), 0.25));
    if (absError <= tolerance) withinCount += 1;
    sumErr = safeAdd(sumErr, absError);
    sumActual = safeAdd(sumActual, actual);
    predictions.push({ weekIndex: i, predicted, actual, absError });
  }

  const weeksEvaluated = predictions.length;
  const meanAbsError = round2(safeDivide(sumErr, weeksEvaluated));
  const medianAbsError = medianOf(predictions.map(p => p.absError));
  const meanActual = round2(safeDivide(sumActual, weeksEvaluated));
  const withinTolerancePct = round2(safeMultiply(safeDivide(withinCount, weeksEvaluated), 100));

  let uncertainty: 'low' | 'medium' | 'high' = 'high';
  if (weeksEvaluated >= 4) {
    const relErr = meanActual > 0 ? medianAbsError / meanActual : (medianAbsError > 0 ? 1 : 0);
    if (relErr <= 0.25 && weeksEvaluated >= 8) uncertainty = 'low';
    else if (relErr <= 0.5) uncertainty = 'medium';
  }

  return {
    weeksEvaluated,
    meanAbsError,
    medianAbsError,
    meanActual,
    withinTolerancePct,
    uncertainty,
    predictions,
  };
};

const collectLinkedBillTxIds = (bills: BillPayment[] = []): Set<string> => {
  const ids = new Set<string>();
  for (const bill of bills) {
    if (bill.linkedTransactionId) ids.add(bill.linkedTransactionId);
    for (const id of bill.linkedTransactionIds ?? []) ids.add(id);
  }
  return ids;
};

/**
 * Computes variable category spending insights (excluding transfers, adjustments, pending/reversed,
 * excluded one-offs, and fixed scheduled bills) across up to 12 full trailing months.
 */
export const analyzeCategorySpending = (options: AnalyzeSpendingOptions): CategorySpendingInsight[] => {
  const {
    accounts,
    transactions,
    categories,
    recurringTransactions,
    billsAndPayments = [],
    convert,
    today,
  } = options;

  const eligibleAccountIds = options.accountIds ?? budgetAccountIds(accounts);
  const accountById = new Map(accounts.map(a => [a.id, a]));
  const splitParents = collectSplitParentIds(transactions);
  const reversedIds = collectReversedTransactionIds(transactions);
  const fixedRecurringIds = new Set(
    recurringTransactions.filter(rt => !isSpendingAllowance(rt)).map(rt => rt.id),
  );
  const linkedBillTxIds = collectLinkedBillTxIds(billsAndPayments);

  const currentMonth = monthOf(today);
  const fullMonths: Month[] = [];
  for (let offset = -12; offset <= -1; offset += 1) {
    fullMonths.push(shiftMonth(currentMonth, offset));
  }
  const windowFrom = monthBounds(fullMonths[0]).from;
  const windowTo = monthBounds(fullMonths[11]).to;
  const currentMonthRange = monthBounds(currentMonth);

  // Build up to 26 completed Monday-anchored weeks strictly ending before current week's Monday.
  const currentWeekMonday = mondayOfWeek(today);
  const weekRanges: { start: string; end: string }[] = [];
  for (let w = 26; w >= 1; w -= 1) {
    const start = addDaysLocal(currentWeekMonday, -7 * w);
    const end = addDaysLocal(start, 6);
    weekRanges.push({ start: toLocalISOString(start), end: toLocalISOString(end) });
  }
  const firstWeekStart = weekRanges[0].start;
  const lastWeekEnd = weekRanges[weekRanges.length - 1].end;

  interface CatAccumulator {
    monthExpense: Map<string, number>;
    monthRefund: Map<string, number>;
    currentMonthExpense: number;
    currentMonthRefund: number;
    fixedExpenseTotal: number;
    fixedCount: number;
    byAccountDisplay: Map<string, number>;
    byAccountNative: Map<string, number>;
    byAccountRefundDisplay: Map<string, number>;
    byAccountRefundNative: Map<string, number>;
    weekExpense: number[];
    weekRefund: number[];
    earliestVariableMonth?: string;
    earliestVariableDate?: string;
  }

  const byCat = new Map<string, CatAccumulator>();
  const ensureCat = (name: string): CatAccumulator => {
    let acc = byCat.get(name);
    if (!acc) {
      acc = {
        monthExpense: new Map(),
        monthRefund: new Map(),
        currentMonthExpense: 0,
        currentMonthRefund: 0,
        fixedExpenseTotal: 0,
        fixedCount: 0,
        byAccountDisplay: new Map(),
        byAccountNative: new Map(),
        byAccountRefundDisplay: new Map(),
        byAccountRefundNative: new Map(),
        weekExpense: new Array<number>(weekRanges.length).fill(0),
        weekRefund: new Array<number>(weekRanges.length).fill(0),
      };
      byCat.set(name, acc);
    }
    return acc;
  };

  for (const tx of transactions) {
    if (
      tx.transferId ||
      tx.isBalanceAdjustment ||
      tx.isMarketAdjustment ||
      tx.isSplitParent ||
      tx.excludeFromBudget ||
      tx.isPending ||
      tx.isReversed ||
      reversedIds.has(tx.id)
    ) continue;
    if (tx.parentTransactionId && !splitParents.has(tx.parentTransactionId)) continue;
    if (!eligibleAccountIds.has(tx.accountId)) continue;

    const day = tx.date.slice(0, 10);
    const inFullWindow = day >= windowFrom && day <= windowTo;
    const inCurrentMonth = day >= currentMonthRange.from && day <= currentMonthRange.to;
    const inWeekWindow = day >= firstWeekStart && day <= lastWeekEnd;
    if (!inFullWindow && !inCurrentMonth && !inWeekWindow) continue;

    const parent = parentCategoryName(tx.category, categories);
    if (tx.type === 'income' && !parent) continue;
    const categoryName = parent ?? UNCATEGORIZED;
    if (categoryName === UNCATEGORIZED && tx.type === 'expense') {
      // Uncategorized still excluded from category allowance suggestions unless explicitly categorized; skip for suggestions clarity.
      continue;
    }

    const displayAmt = Math.abs(convert(tx.amount, tx.currency));
    const nativeAmt = Math.abs(tx.amount);
    const acc = ensureCat(categoryName);

    const isFixed = Boolean((tx.recurringSourceId && fixedRecurringIds.has(tx.recurringSourceId)) || linkedBillTxIds.has(tx.id));
    if (isFixed) {
      if (tx.type === 'expense' && (inFullWindow || inCurrentMonth)) {
        acc.fixedExpenseTotal = round2(safeAdd(acc.fixedExpenseTotal, displayAmt));
        acc.fixedCount += 1;
      }
      continue;
    }

    const ym = day.slice(0, 7);
    if (tx.type === 'expense') {
      if (!acc.earliestVariableMonth || ym < acc.earliestVariableMonth) acc.earliestVariableMonth = ym;
      if (!acc.earliestVariableDate || day < acc.earliestVariableDate) acc.earliestVariableDate = day;
    }

    if (inFullWindow) {
      if (tx.type === 'expense') {
        acc.monthExpense.set(ym, round2(safeAdd(acc.monthExpense.get(ym) ?? 0, displayAmt)));
        acc.byAccountDisplay.set(tx.accountId, round2(safeAdd(acc.byAccountDisplay.get(tx.accountId) ?? 0, displayAmt)));
        acc.byAccountNative.set(tx.accountId, round2(safeAdd(acc.byAccountNative.get(tx.accountId) ?? 0, nativeAmt)));
      } else {
        acc.monthRefund.set(ym, round2(safeAdd(acc.monthRefund.get(ym) ?? 0, displayAmt)));
        acc.byAccountRefundDisplay.set(tx.accountId, round2(safeAdd(acc.byAccountRefundDisplay.get(tx.accountId) ?? 0, displayAmt)));
        acc.byAccountRefundNative.set(tx.accountId, round2(safeAdd(acc.byAccountRefundNative.get(tx.accountId) ?? 0, nativeAmt)));
      }
    }

    if (inCurrentMonth) {
      if (tx.type === 'expense') {
        acc.currentMonthExpense = round2(safeAdd(acc.currentMonthExpense, displayAmt));
        if (!inFullWindow && !acc.earliestVariableMonth) {
          acc.earliestVariableMonth = ym;
        }
        if (acc.byAccountDisplay.size === 0) {
          acc.byAccountDisplay.set(tx.accountId, round2(safeAdd(acc.byAccountDisplay.get(tx.accountId) ?? 0, displayAmt)));
          acc.byAccountNative.set(tx.accountId, round2(safeAdd(acc.byAccountNative.get(tx.accountId) ?? 0, nativeAmt)));
        }
      } else {
        acc.currentMonthRefund = round2(safeAdd(acc.currentMonthRefund, displayAmt));
      }
    }

    if (inWeekWindow) {
      for (let w = 0; w < weekRanges.length; w += 1) {
        if (day >= weekRanges[w].start && day <= weekRanges[w].end) {
          if (tx.type === 'expense') acc.weekExpense[w] = round2(safeAdd(acc.weekExpense[w], displayAmt));
          else acc.weekRefund[w] = round2(safeAdd(acc.weekRefund[w], displayAmt));
          break;
        }
      }
    }
  }

  const lastCompletedYm = monthKey(fullMonths[11]);
  const currentYm = monthKey(currentMonth);
  const insights: CategorySpendingInsight[] = [];

  for (const [categoryName, acc] of byCat) {
    const monthlyNet: { month: Month; key: string; value: number }[] = fullMonths.map(m => {
      const k = monthKey(m);
      const net = round2(Math.max(0, safeSubtract(acc.monthExpense.get(k) ?? 0, acc.monthRefund.get(k) ?? 0)));
      return { month: m, key: k, value: net };
    });

    const totalLast3 = monthlyNet.slice(9, 12).reduce((s, m) => safeAdd(s, m.value), 0);
    const totalLast6 = monthlyNet.slice(6, 12).reduce((s, m) => safeAdd(s, m.value), 0);
    const totalLast12 = monthlyNet.reduce((s, m) => safeAdd(s, m.value), 0);
    const avg3m = round2(safeDivide(totalLast3, 3));
    const avg6m = round2(safeDivide(totalLast6, 6));
    const avg12m = round2(safeDivide(totalLast12, 12));

    let monthsAvailable = 0;
    if (acc.earliestVariableMonth && acc.earliestVariableMonth < currentYm) {
      monthsAvailable = Math.min(12, Math.max(0, monthsBetweenInclusive(acc.earliestVariableMonth, lastCompletedYm)));
    }
    const incompleteHistory = monthsAvailable < 3;

    const observedSlice = monthsAvailable > 0 ? monthlyNet.slice(12 - monthsAvailable) : [];
    const observedTotal = observedSlice.reduce((s, m) => safeAdd(s, m.value), 0);
    const observedAvg = monthsAvailable > 0 ? round2(safeDivide(observedTotal, monthsAvailable)) : 0;
    const medianMonthly = monthsAvailable > 0 ? medianOf(observedSlice.map(m => m.value)) : 0;

    let trendPct: number | null = null;
    if (monthsAvailable >= 6) {
      const recent3 = safeDivide(monthlyNet.slice(9, 12).reduce((s, m) => safeAdd(s, m.value), 0), 3);
      const prior3 = safeDivide(monthlyNet.slice(6, 9).reduce((s, m) => safeAdd(s, m.value), 0), 3);
      if (prior3 > 0) {
        trendPct = round2(safeMultiply(safeDivide(safeSubtract(recent3, prior3), prior3), 100));
      }
    }

    const seasonal: CategorySeasonalSignal = {};
    if (monthsAvailable >= 6 && observedAvg > 0) {
      let maxRow = observedSlice[0];
      let minRow = observedSlice[0];
      for (const row of observedSlice) {
        if (row.value > maxRow.value) maxRow = row;
        if (row.value < minRow.value) minRow = row;
      }
      const peakMult = round2(safeDivide(maxRow.value, observedAvg));
      if (peakMult >= 1.25) {
        seasonal.peakMonth = maxRow.month.month + 1;
        seasonal.peakMonthName = MONTH_NAMES[maxRow.month.month];
        seasonal.peakMultiplier = peakMult;
      }
      const troughMult = round2(safeDivide(minRow.value, observedAvg));
      if (troughMult <= 0.75) {
        seasonal.troughMonth = minRow.month.month + 1;
        seasonal.troughMonthName = MONTH_NAMES[minRow.month.month];
        seasonal.troughMultiplier = troughMult;
      }
    }

    const accountBreakdown: SpendingAccountShare[] = [];
    let accountTotalDisplay = 0;
    for (const [acctId, grossDisplay] of acc.byAccountDisplay) {
      const netDisplay = round2(Math.max(0, safeSubtract(grossDisplay, acc.byAccountRefundDisplay.get(acctId) ?? 0)));
      const grossNative = acc.byAccountNative.get(acctId) ?? 0;
      const netNative = round2(Math.max(0, safeSubtract(grossNative, acc.byAccountRefundNative.get(acctId) ?? 0)));
      if (netDisplay <= 0) continue;
      accountTotalDisplay = safeAdd(accountTotalDisplay, netDisplay);
      const acct = accountById.get(acctId);
      accountBreakdown.push({
        accountId: acctId,
        accountName: acct?.name ?? 'Account',
        currency: acct?.currency ?? getMainCurrency(),
        totalDisplay: netDisplay,
        totalNative: netNative,
        sharePct: 0,
      });
    }
    accountBreakdown.sort((a, b) => b.totalDisplay - a.totalDisplay);
    for (const item of accountBreakdown) {
      item.sharePct = accountTotalDisplay > 0 ? round2(safeMultiply(safeDivide(item.totalDisplay, accountTotalDisplay), 100)) : 0;
    }

    const weeklyNetAll = weekRanges.map((_, idx) => round2(Math.max(0, safeSubtract(acc.weekExpense[idx], acc.weekRefund[idx]))));
    // Trim leading zero weeks before first active week so zero-filled pre-history doesn't bias median/backtest.
    const firstActiveWeekIdx = weeklyNetAll.findIndex(v => v > 0);
    const weeklyTotals = firstActiveWeekIdx >= 0 ? weeklyNetAll.slice(firstActiveWeekIdx) : [];
    const backtest = backtestWeeklyEstimate(weeklyTotals);

    const currentMonthSpend = round2(Math.max(0, safeSubtract(acc.currentMonthExpense, acc.currentMonthRefund)));
    const monthlyAnchorForWeekly = monthsAvailable >= 3 ? avg3m : (monthsAvailable > 0 ? observedAvg : currentMonthSpend);
    const weeklyFromAvg3m = round2(safeDivide(safeMultiply(monthlyAnchorForWeekly, 12), 52));
    const weeklyFromMedian = round2(safeDivide(safeMultiply(medianMonthly > 0 ? medianMonthly : monthlyAnchorForWeekly, 12), 52));

    if (observedTotal <= 0 && currentMonthSpend <= 0 && acc.fixedExpenseTotal <= 0) continue;

    insights.push({
      categoryName,
      avg3m,
      avg6m,
      avg12m,
      observedAvg,
      medianMonthly,
      weeklyFromMedian,
      weeklyFromAvg3m,
      currentMonthSpend,
      monthsAvailable,
      incompleteHistory,
      trendPct,
      seasonal,
      excludedFixedTotal: acc.fixedExpenseTotal,
      excludedFixedCount: acc.fixedCount,
      accountBreakdown,
      weeklyTotals,
      backtest,
    });
  }

  return insights.sort((a, b) => b.weeklyFromAvg3m - a.weeklyFromAvg3m || a.categoryName.localeCompare(b.categoryName));
};

/**
 * Generates reviewable weekly allowance suggestions without modifying any data.
 * Filters out user-dismissed suggestions while allowing reset via `dismissedIds = []`.
 */
export const suggestSpendingAllowances = (
  insights: CategorySpendingInsight[],
  recurringTransactions: RecurringTransaction[],
  accounts: Account[],
  convert: Convert,
  dismissedIds: readonly string[] = [],
): WeeklyAllowanceSuggestion[] => {
  const dismissed = new Set(dismissedIds);
  const existingAllowances = recurringTransactions.filter(rt => isSpendingAllowance(rt) && !rt.pausedAt && !rt.isSkipped);
  const fallbackAccount = accounts.find(a => a.status !== 'closed' && a.isPrimary)
    ?? accounts.find(a => a.status !== 'closed' && BUDGET_ACCOUNT_TYPES.includes(a.type));

  const out: WeeklyAllowanceSuggestion[] = [];
  for (const insight of insights) {
    const id = `category:${insight.categoryName}`;
    if (dismissed.has(id)) continue;

    const baseWeekly = insight.weeklyFromMedian > 0 ? insight.weeklyFromMedian : insight.weeklyFromAvg3m;
    if (baseWeekly <= 0) continue;

    const topAccount = insight.accountBreakdown[0];
    const targetAccountId = topAccount?.accountId ?? fallbackAccount?.id;
    if (!targetAccountId) continue;
    const targetAccount = accounts.find(a => a.id === targetAccountId);
    const currency: Currency = topAccount?.currency ?? targetAccount?.currency ?? getMainCurrency();
    const rateInDisplay = convert(1, currency);
    const recommendedWeeklyAmount = round2(baseWeekly);
    const recommendedNativeWeeklyAmount = rateInDisplay > 0
      ? round2(safeDivide(recommendedWeeklyAmount, rateInDisplay))
      : recommendedWeeklyAmount;

    const matchingAllowance = existingAllowances.find(rt =>
      rt.category === insight.categoryName
      || rt.spendingAllowance?.originBudgetCategory === insight.categoryName
      || (rt.spendingAllowance?.eligibleCategories ?? []).includes(insight.categoryName),
    );

    out.push({
      id,
      categoryName: insight.categoryName,
      recommendedWeeklyAmount,
      accountId: targetAccountId,
      accountName: topAccount?.accountName ?? targetAccount?.name ?? 'Account',
      currency,
      recommendedNativeWeeklyAmount,
      existingAllowanceId: matchingAllowance?.id,
      uncertainty: insight.incompleteHistory ? 'high' : insight.backtest.uncertainty,
      evidence: {
        avg3m: insight.avg3m,
        avg6m: insight.avg6m,
        avg12m: insight.avg12m,
        medianMonthly: insight.medianMonthly,
        monthsAvailable: insight.monthsAvailable,
        incompleteHistory: insight.incompleteHistory,
        trendPct: insight.trendPct,
        seasonal: insight.seasonal,
        excludedFixedTotal: insight.excludedFixedTotal,
        excludedFixedCount: insight.excludedFixedCount,
        accountBreakdown: insight.accountBreakdown,
        backtest: insight.backtest,
      },
    });
  }

  return out;
};

/**
 * Reports whether the user has configured explicit spending allowances, and distinguishes
 * missing allowances with historical variable expenditure from genuinely sparse expenditure data (A87, PLN-01).
 */
export const forecastAllowanceCoverage = (
  recurringTransactions: RecurringTransaction[],
  transactions: Transaction[],
  accounts: Account[],
): ForecastAllowanceCoverage => {
  const activeAllowances = recurringTransactions.filter(rt =>
    isSpendingAllowance(rt) && !rt.pausedAt && !rt.isSkipped,
  );
  const eligibleAccounts = budgetAccountIds(accounts);
  const fixedRecurringIds = new Set(recurringTransactions.filter(rt => !isSpendingAllowance(rt)).map(rt => rt.id));
  const reversedIds = collectReversedTransactionIds(transactions);
  const splitParents = collectSplitParentIds(transactions);
  const variableCategories = new Set<string>();

  for (const tx of transactions) {
    if (
      tx.type !== 'expense' ||
      tx.transferId ||
      tx.isBalanceAdjustment ||
      tx.isMarketAdjustment ||
      tx.isSplitParent ||
      tx.excludeFromBudget ||
      tx.isPending ||
      tx.isReversed ||
      reversedIds.has(tx.id)
    ) continue;
    if (tx.parentTransactionId && !splitParents.has(tx.parentTransactionId)) continue;
    if (!eligibleAccounts.has(tx.accountId)) continue;
    if (tx.recurringSourceId && fixedRecurringIds.has(tx.recurringSourceId)) continue;
    if (tx.category) variableCategories.add(tx.category);
  }

  const hasActiveAllowances = activeAllowances.length > 0;
  const hasHistoricalVariableSpend = variableCategories.size > 0;
  const status: ForecastAllowanceCoverage['status'] = hasActiveAllowances
    ? 'covered'
    : hasHistoricalVariableSpend
      ? 'no-allowances'
      : 'no-expenditure-data';

  return {
    hasActiveAllowances,
    activeCount: activeAllowances.length,
    hasHistoricalVariableSpend,
    historicalCategoryCount: variableCategories.size,
    status,
  };
};
