import type {
  Account,
  BillPayment,
  Budget,
  Category,
  Currency,
  RecurringTransaction,
  RecurringTransactionOverride,
  Transaction,
} from '../types';
import type { DataIssue } from './dataQuality';
import { getMainCurrency, parseLocalDate, round2, safeAdd, safeSubtract, toLocalISOString } from '../utils';
import { accountIdsIn } from './accountScope';
import { actualAnalyticsTransactions, economicLoanTransactions } from './balanceEngine';
import { buildOccurrences } from './scheduleModel';
import { buildDeterministicInsights, type DeterministicFinancialInsight } from './financialInsights';
import { buildElapsedComparisonWindow } from './reportsAnalytics';
import { buildRecap, weekOf } from './weeklyRecap';

export type ReviewPeriodMode = 'weekly' | 'monthly' | 'quarterly' | 'annual';

export interface MultiPeriodFinancialReview {
  mode: ReviewPeriodMode;
  startDate: string;
  endDate: string;
  priorStartDate: string;
  priorEndDate: string;
  inProgress: boolean;
  elapsedDays: number;
  reportingCurrency: Currency;
  spent: number;
  earned: number;
  saved: number;
  prevSpent: number;
  prevEarned: number;
  spentChange?: number;
  transactionCount: number;
  upcomingCommitments: { name: string; date: string; amount: number; source: string }[];
  upcomingTotal: number;
  insights: DeterministicFinancialInsight[];
  asOfDate: string;
}

export interface ImmutableReviewSnapshot {
  id: string;
  capturedAtIso: string;
  methodVersion: string;
  review: MultiPeriodFinancialReview;
}

export interface SnapshotComparisonResult {
  original: ImmutableReviewSnapshot;
  recomputed: MultiPeriodFinancialReview;
  spentDelta: number;
  earnedDelta: number;
  savedDelta: number;
  hasMaterialChange: boolean;
}

export function resolveReviewPeriodRange(
  mode: ReviewPeriodMode,
  anchorDateIso: string
): { startDate: string; endDate: string } {
  const anchor = parseLocalDate(anchorDateIso.slice(0, 10));
  if (mode === 'weekly') {
    const w = weekOf(anchor);
    return { startDate: w.start, endDate: w.end };
  }
  const y = anchor.getFullYear();
  const m = anchor.getMonth();
  if (mode === 'monthly') {
    return {
      startDate: toLocalISOString(new Date(y, m, 1)),
      endDate: toLocalISOString(new Date(y, m + 1, 0)),
    };
  }
  if (mode === 'quarterly') {
    const qStart = Math.floor(m / 3) * 3;
    return {
      startDate: toLocalISOString(new Date(y, qStart, 1)),
      endDate: toLocalISOString(new Date(y, qStart + 3, 0)),
    };
  }
  return {
    startDate: `${y}-01-01`,
    endDate: `${y}-12-31`,
  };
}

/**
 * Multi-period Financial Review (weekly/monthly/quarterly/annual) sharing the exact same
 * booked actuals, Planning commitments (`buildOccurrences`), and deterministic insights engine (`IR-505`, `AT-071`, `AT-072`).
 */
export function buildMultiPeriodFinancialReview(input: {
  mode: ReviewPeriodMode;
  anchorDateIso: string;
  todayIso: string;
  transactions: Transaction[];
  accounts: Account[];
  categories: Category[];
  budgets: Budget[];
  recurring: RecurringTransaction[];
  overrides?: RecurringTransactionOverride[];
  bills?: BillPayment[];
  convert: (amount: number, currency: Currency) => number;
  reportingCurrency?: Currency;
  dataQualityIssues?: DataIssue[];
}): MultiPeriodFinancialReview {
  const reportingCurrency = input.reportingCurrency ?? getMainCurrency();
  const { startDate, endDate } = resolveReviewPeriodRange(input.mode, input.anchorDateIso);
  const window = buildElapsedComparisonWindow(startDate, endDate, input.todayIso);

  if (input.mode === 'weekly') {
    const week = { start: startDate, end: endDate };
    const recap = buildRecap({
      transactions: input.transactions,
      accounts: input.accounts,
      categories: input.categories,
      budgets: input.budgets,
      recurring: input.recurring,
      overrides: input.overrides,
      bills: input.bills,
      convert: input.convert,
      week,
      today: parseLocalDate(input.todayIso.slice(0, 10)),
    });
    const insights = buildDeterministicInsights({
      transactions: input.transactions,
      accounts: input.accounts,
      categories: input.categories,
      budgets: input.budgets,
      convert: input.convert,
      startDate: window.currentStart,
      endDate: window.currentEnd,
      previousStartDate: window.priorStart,
      previousEndDate: window.priorEnd,
      asOfDate: input.todayIso,
      reportingCurrency,
      dataQualityIssues: input.dataQualityIssues,
    });
    return {
      mode: 'weekly',
      startDate,
      endDate,
      priorStartDate: window.priorStart,
      priorEndDate: window.priorEnd,
      inProgress: recap.inProgress,
      elapsedDays: window.elapsedDays,
      reportingCurrency,
      spent: recap.spent,
      earned: recap.earned,
      saved: recap.saved,
      prevSpent: recap.prevSpent,
      prevEarned: recap.prevEarned,
      spentChange: recap.spentChange,
      transactionCount: recap.transactionCount,
      upcomingCommitments: recap.upcoming,
      upcomingTotal: recap.upcomingTotal,
      insights,
      asOfDate: input.todayIso,
    };
  }

  const analyticsIds = accountIdsIn(input.accounts, 'reports');
  const scopedTransactions = input.accounts.length > 0
    ? input.transactions.filter(tx => analyticsIds.has(tx.accountId))
    : input.transactions;
  const actuals = economicLoanTransactions(
    actualAnalyticsTransactions(input.transactions, input.todayIso.slice(0, 10)),
    input.accounts
  ).filter(tx => input.accounts.length === 0 || analyticsIds.has(tx.accountId));

  const isCounted = (tx: Transaction) =>
    !tx.isSplitParent &&
    !tx.isCombinedParent &&
    !tx.isBalanceAdjustment &&
    !tx.isMarketAdjustment &&
    !tx.transferId;

  const absVal = (tx: Transaction) => Math.abs(input.convert(tx.amount, tx.currency));
  const sumPeriod = (from: string, to: string, kind: 'expense' | 'income') => {
    const rows = actuals.filter(tx => {
      const d = tx.date.slice(0, 10);
      return isCounted(tx) && tx.type === kind && d >= from && d <= to;
    });
    return {
      total: round2(rows.reduce((s, tx) => safeAdd(s, absVal(tx)), 0)),
      count: rows.length,
    };
  };

  const curExp = sumPeriod(window.currentStart, window.currentEnd, 'expense');
  const curInc = sumPeriod(window.currentStart, window.currentEnd, 'income');
  const prevExp = sumPeriod(window.priorStart, window.priorEnd, 'expense');
  const prevInc = sumPeriod(window.priorStart, window.priorEnd, 'income');

  const todayDate = parseLocalDate(input.todayIso.slice(0, 10));
  const horizonEnd = toLocalISOString(new Date(todayDate.getFullYear(), todayDate.getMonth(), todayDate.getDate() + 14));
  const upcomingCommitments = buildOccurrences({
    recurring: input.recurring.filter(rt => !rt.isSynthetic && !rt.isSkipped),
    overrides: input.overrides ?? [],
    bills: input.bills ?? [],
    accounts: input.accounts,
    transactions: scopedTransactions,
    from: todayDate,
    to: parseLocalDate(horizonEnd),
    today: todayDate,
    overdueDays: 0,
    includeSynthetic: false,
  })
    .filter(o => o.flow === 'out' && o.status !== 'skipped' && o.status !== 'paid')
    .map(o => ({
      name: o.merchant?.trim() || o.description,
      date: o.date,
      amount: round2(Math.abs(input.convert(o.amount, o.currency))),
      source: o.source,
    }));

  const insights = buildDeterministicInsights({
    transactions: input.transactions,
    accounts: input.accounts,
    categories: input.categories,
    budgets: input.budgets,
    convert: input.convert,
    startDate: window.currentStart,
    endDate: window.currentEnd,
    previousStartDate: window.priorStart,
    previousEndDate: window.priorEnd,
    asOfDate: input.todayIso,
    reportingCurrency,
    dataQualityIssues: input.dataQualityIssues,
  });

  return {
    mode: input.mode,
    startDate,
    endDate,
    priorStartDate: window.priorStart,
    priorEndDate: window.priorEnd,
    inProgress: window.isPartialPeriod,
    elapsedDays: window.elapsedDays,
    reportingCurrency,
    spent: curExp.total,
    earned: curInc.total,
    saved: round2(safeSubtract(curInc.total, curExp.total)),
    prevSpent: prevExp.total,
    prevEarned: prevInc.total,
    spentChange: prevExp.total > 0 ? (curExp.total - prevExp.total) / prevExp.total : undefined,
    transactionCount: curExp.count + curInc.count,
    upcomingCommitments,
    upcomingTotal: round2(upcomingCommitments.reduce((s, c) => safeAdd(s, c.amount), 0)),
    insights,
    asOfDate: input.todayIso,
  };
}

/**
 * Captures a deep-cloned immutable historical review snapshot (AT-070).
 */
export function createReviewSnapshot(
  review: MultiPeriodFinancialReview,
  capturedAtIso: string,
  methodVersion = '3.0.0'
): ImmutableReviewSnapshot {
  const clone = JSON.parse(JSON.stringify(review)) as MultiPeriodFinancialReview;
  return {
    id: `review-snap:${review.mode}:${review.startDate}:${capturedAtIso}`,
    capturedAtIso,
    methodVersion,
    review: clone,
  };
}

export function compareSnapshotWithRecomputed(
  original: ImmutableReviewSnapshot,
  recomputed: MultiPeriodFinancialReview
): SnapshotComparisonResult {
  const spentDelta = round2(safeSubtract(recomputed.spent, original.review.spent));
  const earnedDelta = round2(safeSubtract(recomputed.earned, original.review.earned));
  const savedDelta = round2(safeSubtract(recomputed.saved, original.review.saved));
  return {
    original,
    recomputed,
    spentDelta,
    earnedDelta,
    savedDelta,
    hasMaterialChange:
      Math.abs(spentDelta) >= 0.01 || Math.abs(earnedDelta) >= 0.01 || Math.abs(savedDelta) >= 0.01,
  };
}
