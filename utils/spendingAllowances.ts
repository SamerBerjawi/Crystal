import type {
  Account,
  AllowanceAccountAllocation,
  Category,
  Currency,
  RecurrenceFrequency,
  RecurringTransaction,
  RecurringTransactionOverride,
  SpendingAllowanceMode,
  Transaction,
} from '../types';
import {
  adjustDateForWeekend,
  advanceRecurrenceDate,
  parseLocalDate,
  round2,
  safeAdd,
  safeDivide,
  safeMultiply,
  safeSubtract,
  toLocalISOString,
} from '../utils';
import { collectReversedTransactionIds, collectSplitParentIds } from './balanceEngine';
import { parentCategoryName } from './budgetModel';

/*
 * Planning 3.0 Explicit Spending Allowances & Optional Consumption Reconciliation (P3-03, P3-04).
 * Pure and strict-typed: built on top of `RecurringTransaction` without creating a competing engine.
 */

export interface AllowancePeriodBounds {
  periodStart: string;
  periodEndExclusive: string;
  periodEndInclusive: string;
}

export interface AllowanceOccurrenceState {
  mode: SpendingAllowanceMode;
  periodStart: string;
  periodEnd: string;
  periodEndExclusive: string;
  sourceAmount: number;
  actualSpent: number;
  pendingAmount: number;
  pendingDeducted?: number;
  carriedIn?: number;
  remainingEstimate: number;
  overrun: number;
  evidenceTxIds: string[];
  pendingTxIds: string[];
  excludedTxIds: string[];
  overlapWarning: boolean;
  lockConflict: boolean;
  autoSuggestedRemaining: number;
  collisionAllowanceIds: string[];
  currencyMismatchCount: number;
  cardFundedWarning: boolean;
  closedPeriod: boolean;
}

export interface AllowanceOccurrenceTarget {
  key: string;
  source: string;
  sourceId: string;
  type?: 'payment' | 'income' | 'expense' | 'transfer' | 'deposit';
  originalDate: string;
  date: string;
  amount: number;
  currency: Currency;
  category?: string;
  accountId?: string;
  toAccountId?: string;
  status: string;
  suppressed?: boolean;
  manualResolution?: boolean;
  originalAmount?: number;
  allocatedAmount?: number;
  override?: RecurringTransactionOverride;
  sourceValues?: { amount: number; date: string; accountId?: string };
  series?: RecurringTransaction;
  allowanceState?: AllowanceOccurrenceState;
}

const addDaysLocal = (d: Date, n: number): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

export const isSpendingAllowance = (rt?: Pick<RecurringTransaction, 'spendingAllowance'> | null): boolean =>
  rt?.spendingAllowance?.kind === 'allowance';

/**
 * DST-safe local calendar interval `[periodStart, periodEndExclusive)` for an allowance occurrence (A06).
 * Relies on local calendar arithmetic rather than fixed 86400s millisecond offsets.
 */
export const allowancePeriodBounds = (
  originalDate: string,
  frequency: RecurrenceFrequency,
  interval = 1,
): AllowancePeriodBounds => {
  const start = parseLocalDate(originalDate);
  const step = Math.max(1, interval || 1);
  const next = advanceRecurrenceDate(start, frequency, step, start.getDate());
  const periodEndExclusive = toLocalISOString(next);
  const endInclusiveDate = addDaysLocal(next, -1);
  const periodEndInclusive = toLocalISOString(endInclusiveDate) < originalDate
    ? originalDate
    : toLocalISOString(endInclusiveDate);
  return {
    periodStart: originalDate,
    periodEndExclusive,
    periodEndInclusive,
  };
};

/**
 * Effective baseline allowance amount for `originalDate`, applying any matching effective-dated
 * seasonal override (`fromDate <= originalDate <= toDate`).
 */
export const effectiveAllowanceAmount = (
  rt: Pick<RecurringTransaction, 'amount' | 'spendingAllowance'>,
  originalDate: string,
): number => {
  const rules = rt.spendingAllowance?.seasonalAmounts;
  if (rules?.length) {
    let matched: number | undefined;
    for (const rule of rules) {
      if (
        rule.fromDate <= originalDate &&
        originalDate <= rule.toDate &&
        Number.isFinite(rule.amount) &&
        rule.amount >= 0
      ) {
        matched = rule.amount;
      }
    }
    if (matched !== undefined) return round2(matched);
  }
  return round2(Math.abs(rt.amount));
};

export const validateAllowanceAllocations = (
  totalAmount: number,
  allocations: readonly AllowanceAccountAllocation[],
  accounts?: readonly Pick<Account, 'id' | 'currency' | 'status'>[],
  expectedCurrency?: Currency,
): { ok: true } | { ok: false; error: string } => {
  if (!allocations.length) {
    return { ok: false, error: 'Choose at least one funding account.' };
  }
  const seen = new Set<string>();
  let sum = 0;
  for (const alloc of allocations) {
    if (!alloc.accountId) return { ok: false, error: 'Each allocation must select an account.' };
    if (seen.has(alloc.accountId)) return { ok: false, error: 'Each funding account can appear only once in an allowance split.' };
    seen.add(alloc.accountId);
    if (!Number.isFinite(alloc.amount) || alloc.amount <= 0) {
      return { ok: false, error: 'Each account allocation must be greater than zero.' };
    }
    if (accounts) {
      const acct = accounts.find(a => a.id === alloc.accountId);
      if (!acct) return { ok: false, error: 'An allocated funding account could not be found.' };
      if (acct.status === 'closed') return { ok: false, error: 'Closed accounts cannot be used to fund a spending allowance.' };
      if (expectedCurrency && acct.currency !== expectedCurrency) {
        return { ok: false, error: `Allocated accounts must match the allowance currency (${expectedCurrency}).` };
      }
    }
    sum = round2(safeAdd(sum, alloc.amount));
  }
  const target = round2(Math.abs(totalAmount));
  if (Math.abs(sum - target) > 0.005) {
    return { ok: false, error: `Account split (${sum.toFixed(2)}) must equal the allowance amount (${target.toFixed(2)}).` };
  }
  return { ok: true };
};

/**
 * Splits `effectiveAmount` across configured account allocations using cent-safe proportional distribution
 * so the returned account legs always sum exactly to `round2(effectiveAmount)` (A14).
 */
export const splitAmountAcrossAllocations = (
  effectiveAmount: number,
  allocations: readonly AllowanceAccountAllocation[],
): { accountId: string; amount: number }[] => {
  if (!allocations.length) return [];
  const target = round2(effectiveAmount);
  if (allocations.length === 1) {
    return [{ accountId: allocations[0].accountId, amount: target }];
  }
  const configuredTotal = allocations.reduce((sum, item) => safeAdd(sum, Math.max(0, item.amount)), 0);
  if (configuredTotal <= 0) {
    return [{ accountId: allocations[0].accountId, amount: target }];
  }
  let assigned = 0;
  return allocations.map((item, idx) => {
    if (idx === allocations.length - 1) {
      return { accountId: item.accountId, amount: round2(safeSubtract(target, assigned)) };
    }
    const share = round2(safeMultiply(target, safeDivide(Math.max(0, item.amount), configuredTotal)));
    assigned = round2(safeAdd(assigned, share));
    return { accountId: item.accountId, amount: share };
  });
};

export interface AllowanceMonthlyTotals {
  exactTotal: number;
  occurrenceCount: number;
  occurrenceDates: string[];
  monthlyAverage: number;
}

/**
 * Computes both the exact dated monthly total (e.g. 4 weeks = €800, 5 weeks = €1,000) and the
 * separate annualized monthly average (`amount * 52 / 12` for weekly) for a spending allowance (A05).
 */
export const allowanceMonthlyTotals = (
  rt: RecurringTransaction,
  overrides: readonly RecurringTransactionOverride[],
  year: number,
  month0: number,
): AllowanceMonthlyTotals => {
  const pad = (n: number) => String(n).padStart(2, '0');
  const monthStart = `${year}-${pad(month0 + 1)}-01`;
  const lastDay = new Date(year, month0 + 1, 0).getDate();
  const monthEnd = `${year}-${pad(month0 + 1)}-${pad(lastDay)}`;

  const step = Math.max(1, rt.frequencyInterval || 1);
  const perYear = rt.frequency === 'daily' ? 365 : rt.frequency === 'weekly' ? 52 : rt.frequency === 'biweekly' ? 26 : rt.frequency === 'yearly' ? 1 : 12;
  const monthlyAverage = round2((Math.abs(rt.amount) * perYear) / 12 / step);

  if (rt.pausedAt) {
    return { exactTotal: 0, occurrenceCount: 0, occurrenceDates: [], monthlyAverage };
  }

  const overrideMap = new Map(
    overrides
      .filter(o => o.recurringTransactionId === rt.id)
      .map(o => [o.originalDate, o]),
  );
  const anchorDay = rt.dueDateOfMonth || parseLocalDate(rt.startDate || rt.nextDueDate).getDate();
  const firstAnchor = rt.startDate && rt.startDate <= monthEnd ? rt.startDate : rt.nextDueDate;
  let next = parseLocalDate(firstAnchor);
  const scanFrom = toLocalISOString(addDaysLocal(parseLocalDate(monthStart), -14));
  const scanTo = toLocalISOString(addDaysLocal(parseLocalDate(monthEnd), 14));
  let guard = 0;
  while (toLocalISOString(next) < scanFrom && guard++ < 20000) {
    next = advanceRecurrenceDate(next, rt.frequency, step, anchorDay);
  }

  const dates: string[] = [];
  let exactTotal = 0;
  guard = 0;
  while (guard++ < 20000) {
    const raw = toLocalISOString(next);
    if (raw > scanTo || (rt.endDate && raw > rt.endDate)) break;
    const ov = overrideMap.get(raw);
    const scheduled = adjustDateForWeekend(raw, rt.weekendAdjustment, rt.nonBusinessDates);
    const effectiveDate = ov?.date || scheduled;
    if (effectiveDate >= monthStart && effectiveDate <= monthEnd && !ov?.isSkipped && !ov?.suppressed && !ov?.closedPeriod) {
      const amt = ov?.amount !== undefined ? round2(Math.abs(ov.amount)) : effectiveAllowanceAmount(rt, raw);
      exactTotal = round2(safeAdd(exactTotal, amt));
      dates.push(effectiveDate);
    }
    next = advanceRecurrenceDate(next, rt.frequency, step, anchorDay);
  }

  return {
    exactTotal,
    occurrenceCount: dates.length,
    occurrenceDates: dates,
    monthlyAverage,
  };
};

const allowanceFundingAccountIds = (occ: AllowanceOccurrenceTarget): string[] => {
  const cfg = occ.series?.spendingAllowance;
  if (occ.override?.accountId) return [occ.override.accountId];
  if (cfg?.accountAllocations?.length) return cfg.accountAllocations.map(a => a.accountId);
  const single = occ.accountId ?? (occ.series?.accountId && occ.series.accountId !== 'external' ? occ.series.accountId : undefined);
  return single ? [single] : [];
};

const allowanceEligibleAccountSet = (occ: AllowanceOccurrenceTarget): Set<string> => {
  const cfg = occ.series?.spendingAllowance;
  if (cfg?.eligibleAccountIds?.length) return new Set(cfg.eligibleAccountIds);
  return new Set(allowanceFundingAccountIds(occ));
};

const categoryMatches = (
  txCategory: string,
  eligibleCategories: readonly string[],
  categories: readonly Category[],
): boolean => {
  if (!eligibleCategories.length) return false;
  const txParent = categories.length ? (parentCategoryName(txCategory, categories as Category[]) ?? txCategory) : txCategory;
  for (const cat of eligibleCategories) {
    if (cat === txCategory) return true;
    const targetParent = categories.length ? (parentCategoryName(cat, categories as Category[]) ?? cat) : cat;
    if (targetParent === txParent || targetParent === txCategory) return true;
  }
  return false;
};

/**
 * Reconciles explicit spending allowance occurrences against eligible booked and pending Ledger activity (P3-04):
 * - Manual mode (default): preserves full user estimate, warns on overlap with actual spending (A08).
 * - Auto mode (opt-in): consumes eligible booked consumption once per interval to zero floor, separates overrun and pending (A09-A13, A15).
 * - Exclusive allocation: no booked transaction is ever consumed by two allowances; collisions are flagged (A12).
 * - Manual amount locks remain authoritative and surface conflict warnings when new actuals arrive (A86).
 * - Closed/expired periods without carry policy never turn into phantom overdue debt (A16).
 */
export const reconcileSpendingAllowances = <T extends AllowanceOccurrenceTarget>(
  occurrences: T[],
  transactions: readonly Transaction[],
  accounts: readonly Account[],
  categories: readonly Category[],
  claimedTxIds: ReadonlySet<string>,
  todayStr: string,
): T[] => {
  const allowanceOccs = occurrences
    .filter(o => o.source === 'recurring' && o.series && isSpendingAllowance(o.series))
    .sort((a, b) => a.originalDate.localeCompare(b.originalDate) || a.sourceId.localeCompare(b.sourceId) || a.key.localeCompare(b.key));
  if (!allowanceOccs.length) return occurrences;

  const accountsById = new Map(accounts.map(a => [a.id, a]));
  const splitParents = collectSplitParentIds(transactions);
  const reversedIds = collectReversedTransactionIds(transactions);

  interface OccPrep {
    occ: T;
    bounds: AllowancePeriodBounds;
    eligibleAccounts: Set<string>;
    eligibleCategories: string[];
    excludedSet: Set<string>;
    fundingHasCashOnly: boolean;
    bookedCandidates: Transaction[];
    pendingCandidates: Transaction[];
    excludedMatches: string[];
    currencyMismatchCount: number;
    cardFundedWarning: boolean;
  }

  const eligibleOwnersByTxId = new Map<string, Set<string>>();
  const preps: OccPrep[] = [];

  for (const occ of allowanceOccs) {
    const rt = occ.series!;
    const cfg = rt.spendingAllowance!;
    const bounds = allowancePeriodBounds(occ.originalDate, rt.frequency, rt.frequencyInterval || 1);
    const eligibleAccounts = allowanceEligibleAccountSet(occ);
    const eligibleCategories = cfg.eligibleCategories?.length
      ? cfg.eligibleCategories
      : rt.category
        ? [rt.category]
        : [];
    const excludedSet = new Set(cfg.excludedTransactionIds ?? []);
    const fundingIds = allowanceFundingAccountIds(occ);
    const fundingHasCashOnly = fundingIds.length > 0 && fundingIds.every(id => {
      const t = accountsById.get(id)?.type;
      return t === 'Checking' || t === 'Savings' || t === 'Other Assets';
    });

    const bookedCandidates: Transaction[] = [];
    const pendingCandidates: Transaction[] = [];
    const excludedMatches: string[] = [];
    let currencyMismatchCount = 0;
    let cardFundedWarning = false;

    for (const tx of transactions) {
      if (
        tx.transferId ||
        tx.isBalanceAdjustment ||
        tx.isMarketAdjustment ||
        tx.isSplitParent ||
        tx.isReversed ||
        reversedIds.has(tx.id) ||
        tx.amount === 0
      ) continue;
      if (tx.parentTransactionId && !splitParents.has(tx.parentTransactionId)) continue;
      const txDay = tx.date.slice(0, 10);
      if (txDay < bounds.periodStart || txDay >= bounds.periodEndExclusive) continue;

      const catOk = categoryMatches(tx.category, eligibleCategories, categories);
      if (!catOk) continue;

      const txAcct = accountsById.get(tx.accountId);
      if (!eligibleAccounts.has(tx.accountId)) {
        // Card spending matching category on a checking-funded allowance raises a visible warning without offsetting cash (A15)
        if (fundingHasCashOnly && txAcct?.type === 'Credit Card' && !tx.isPending && txDay <= todayStr) {
          cardFundedWarning = true;
        }
        continue;
      }

      // Even if a credit card were placed in eligibleAccountIds on a checking-funded allowance without card funding, refuse silent offset (A15)
      if (fundingHasCashOnly && txAcct?.type === 'Credit Card') {
        cardFundedWarning = true;
        continue;
      }

      if (tx.currency && tx.currency !== rt.currency) {
        currencyMismatchCount += 1;
        continue;
      }
      if (excludedSet.has(tx.id)) {
        excludedMatches.push(tx.id);
        continue;
      }
      if (claimedTxIds.has(tx.id)) continue;

      if (tx.isPending) {
        if (tx.type === 'expense') pendingCandidates.push(tx);
        continue;
      }
      if (txDay > todayStr) continue;

      if (tx.type === 'expense' || tx.type === 'income') {
        bookedCandidates.push(tx);
        const owners = eligibleOwnersByTxId.get(tx.id) ?? new Set<string>();
        owners.add(occ.sourceId);
        eligibleOwnersByTxId.set(tx.id, owners);
      }
    }

    preps.push({
      occ,
      bounds,
      eligibleAccounts,
      eligibleCategories,
      excludedSet,
      fundingHasCashOnly,
      bookedCandidates,
      pendingCandidates,
      excludedMatches,
      currencyMismatchCount,
      cardFundedWarning,
    });
  }

  // Exclusive booked transaction allocation across all allowances (A12)
  const consumedBookedTxIds = new Set<string>();
  const carryForwardBySeries = new Map<string, number>();

  for (const prep of preps) {
    const { occ, bounds } = prep;
    const rt = occ.series!;
    const cfg = rt.spendingAllowance!;
    const mode: SpendingAllowanceMode = cfg.mode ?? 'manual';
    const baseSourceAmount = occ.sourceValues?.amount ?? effectiveAllowanceAmount(rt, occ.originalDate);
    const carriedIn = cfg.carryPolicy === 'carry-unused'
      ? round2(carryForwardBySeries.get(occ.sourceId) ?? 0)
      : 0;
    const sourceAmount = baseSourceAmount;
    const effectivePool = round2(safeAdd(baseSourceAmount, carriedIn));

    let grossExpense = 0;
    let grossRefund = 0;
    const evidenceTxIds: string[] = [];
    const collisionAllowanceIds = new Set<string>();

    for (const tx of prep.bookedCandidates) {
      const owners = eligibleOwnersByTxId.get(tx.id);
      if (owners && owners.size > 1) {
        for (const otherId of owners) {
          if (otherId !== occ.sourceId) collisionAllowanceIds.add(otherId);
        }
      }
      if (consumedBookedTxIds.has(tx.id)) continue;
      consumedBookedTxIds.add(tx.id);
      evidenceTxIds.push(tx.id);
      if (tx.type === 'expense') grossExpense = round2(safeAdd(grossExpense, Math.abs(tx.amount)));
      else if (tx.type === 'income') grossRefund = round2(safeAdd(grossRefund, Math.abs(tx.amount)));
    }

    const actualSpent = round2(Math.max(0, safeSubtract(grossExpense, grossRefund)));
    const pendingAmount = round2(
      prep.pendingCandidates.reduce((sum, tx) => safeAdd(sum, Math.abs(tx.amount)), 0),
    );
    const pendingTxIds = prep.pendingCandidates.map(tx => tx.id);
    const pendingDeducted = mode === 'auto' && cfg.includePendingInAuto ? pendingAmount : 0;
    const consumedTotal = round2(safeAdd(actualSpent, pendingDeducted));

    const autoSuggestedRemaining = round2(Math.max(0, safeSubtract(effectivePool, consumedTotal)));
    const overrun = round2(Math.max(0, safeSubtract(consumedTotal, effectivePool)));
    const isSkippedOrSuppressed = occ.status === 'skipped' || !!occ.suppressed;
    const explicitlyClosed = !!occ.override?.closedPeriod;
    const isPeriodEnded = bounds.periodEndExclusive <= todayStr;
    const closedPeriod = explicitlyClosed || isPeriodEnded;

    let remainingEstimate = occ.amount;
    let overlapWarning = false;
    let lockConflict = false;

    if (isSkippedOrSuppressed || explicitlyClosed) {
      remainingEstimate = 0;
      if (explicitlyClosed) {
        occ.status = 'paid';
        occ.manualResolution = true;
        occ.amount = 0;
      }
      carryForwardBySeries.set(occ.sourceId, 0);
    } else if (isPeriodEnded) {
      remainingEstimate = 0;
      occ.status = 'paid';
      occ.manualResolution = true;
      occ.amount = 0;
      if (cfg.carryPolicy === 'carry-unused') {
        const consumedForCarry = mode === 'auto' ? consumedTotal : actualSpent;
        carryForwardBySeries.set(occ.sourceId, round2(Math.max(0, safeSubtract(effectivePool, consumedForCarry))));
      } else {
        carryForwardBySeries.set(occ.sourceId, 0);
      }
    } else if (mode === 'manual') {
      if (carriedIn > 0 && occ.override?.amount === undefined) {
        remainingEstimate = effectivePool;
        occ.originalAmount = sourceAmount;
        occ.amount = remainingEstimate;
      } else {
        remainingEstimate = round2(occ.amount);
      }
      overlapWarning = actualSpent > 0.005 && remainingEstimate > 0.005;
      carryForwardBySeries.set(occ.sourceId, 0);
    } else {
      const hasAmountLock = occ.override?.amount !== undefined;
      if (hasAmountLock) {
        remainingEstimate = round2(Math.abs(occ.override!.amount!));
        lockConflict = Math.abs(autoSuggestedRemaining - remainingEstimate) > 0.005;
        occ.originalAmount = sourceAmount;
        occ.allocatedAmount = round2(Math.min(effectivePool, consumedTotal));
        occ.amount = remainingEstimate;
      } else {
        remainingEstimate = autoSuggestedRemaining;
        occ.originalAmount = sourceAmount;
        occ.allocatedAmount = round2(Math.min(effectivePool, consumedTotal));
        occ.amount = remainingEstimate;
        if (remainingEstimate <= 0.005) {
          occ.status = 'paid';
        }
      }
      carryForwardBySeries.set(occ.sourceId, 0);
    }

    occ.allowanceState = {
      mode,
      periodStart: bounds.periodStart,
      periodEnd: bounds.periodEndInclusive,
      periodEndExclusive: bounds.periodEndExclusive,
      sourceAmount,
      actualSpent,
      pendingAmount,
      ...(pendingDeducted > 0 ? { pendingDeducted } : {}),
      ...(carriedIn > 0 ? { carriedIn } : {}),
      remainingEstimate,
      overrun,
      evidenceTxIds,
      pendingTxIds,
      excludedTxIds: prep.excludedMatches,
      overlapWarning,
      lockConflict,
      autoSuggestedRemaining,
      collisionAllowanceIds: [...collisionAllowanceIds].sort(),
      currencyMismatchCount: prep.currencyMismatchCount,
      cardFundedWarning: prep.cardFundedWarning,
      closedPeriod,
    };
  }

  return occurrences;
};

/** Computes the manual override remaining estimate after batch-reconciling a set of transaction amounts (P3-04). */
export const batchReconcileAllowanceAmount = (
  baseRemainingAmount: number,
  selectedAmounts: readonly number[],
): { deductedTotal: number; remainingAmount: number } => {
  const deductedTotal = round2(
    selectedAmounts.reduce((sum, amt) => safeAdd(sum, Number.isFinite(amt) ? Math.abs(amt) : 0), 0),
  );
  return {
    deductedTotal,
    remainingAmount: round2(Math.max(0, safeSubtract(Math.max(0, baseRemainingAmount), deductedTotal))),
  };
};

export interface CoverageAccountRow {
  accountId: string;
  accountName: string;
  accountType: Account['type'];
  currency: Currency;
  actualBooked: number;
  remainingEstimate: number;
  knownScheduled: number;
  pendingAuthorizations: number;
}

export interface CoverageCategoryRow {
  categoryName: string;
  actualBooked: number;
  remainingEstimate: number;
  knownScheduled: number;
  pendingAuthorizations: number;
}

export interface SpendingCoveragePreview {
  period: 'week' | 'month';
  periodStart: string;
  periodEnd: string;
  byAccount: CoverageAccountRow[];
  byCategory: CoverageCategoryRow[];
  totals: {
    actualBooked: number;
    remainingEstimate: number;
    knownScheduled: number;
    pendingAuthorizations: number;
  };
}

export type AllowanceCollisionKind =
  | 'duplicate-allowance'
  | 'ambiguous-ownership'
  | 'manual-overlap'
  | 'card-funded-separation'
  | 'currency-mismatch'
  | 'lock-conflict';

export interface AllowanceCollision {
  id: string;
  kind: AllowanceCollisionKind;
  severity: 'warning' | 'info';
  title: string;
  detail: string;
  allowanceIds: string[];
  occurrenceKey?: string;
}

const previewPeriodBounds = (today: Date, period: 'week' | 'month'): { periodStart: string; periodEnd: string } => {
  if (period === 'week') {
    const day = today.getDay();
    const mondayOffset = day === 0 ? -6 : 1 - day;
    const start = addDaysLocal(today, mondayOffset);
    const end = addDaysLocal(start, 6);
    return { periodStart: toLocalISOString(start), periodEnd: toLocalISOString(end) };
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  const y = today.getFullYear();
  const m0 = today.getMonth();
  const lastDay = new Date(y, m0 + 1, 0).getDate();
  return {
    periodStart: `${y}-${pad(m0 + 1)}-01`,
    periodEnd: `${y}-${pad(m0 + 1)}-${pad(lastDay)}`,
  };
};

/**
 * Summarizes actual booked spend, remaining allowance estimates, known fixed scheduled outflows,
 * and pending authorizations for the active week or month without double-counting (P3-06).
 */
export const buildSpendingCoveragePreview = (options: {
  period: 'week' | 'month';
  today: Date;
  accounts: Account[];
  transactions: Transaction[];
  categories: Category[];
  occurrences: readonly AllowanceOccurrenceTarget[];
  convert: (amount: number, currency: Currency) => number;
}): SpendingCoveragePreview => {
  const { period, today, accounts, transactions, categories, occurrences, convert } = options;
  const { periodStart, periodEnd } = previewPeriodBounds(today, period);
  const accountById = new Map(accounts.map(a => [a.id, a]));
  const splitParents = collectSplitParentIds(transactions);
  const reversedIds = collectReversedTransactionIds(transactions);

  const actualExpenseByAcct = new Map<string, number>();
  const actualRefundByAcct = new Map<string, number>();
  const pendingByAcct = new Map<string, number>();

  const actualExpenseByCat = new Map<string, number>();
  const actualRefundByCat = new Map<string, number>();
  const pendingByCat = new Map<string, number>();

  const addTo = (map: Map<string, number>, key: string, value: number) => {
    map.set(key, round2(safeAdd(map.get(key) ?? 0, value)));
  };

  for (const tx of transactions) {
    const day = tx.date.slice(0, 10);
    if (day < periodStart || day > periodEnd) continue;
    if (
      tx.transferId ||
      tx.isBalanceAdjustment ||
      tx.isMarketAdjustment ||
      tx.isSplitParent ||
      tx.excludeFromBudget ||
      tx.isReversed ||
      reversedIds.has(tx.id)
    ) continue;
    if (tx.parentTransactionId && !splitParents.has(tx.parentTransactionId)) continue;
    if (!accountById.has(tx.accountId)) continue;

    const parentCat = tx.category ? parentCategoryName(tx.category, categories) : undefined;
    const catName = parentCat ?? (tx.category || 'Uncategorized');
    const nativeAmt = Math.abs(tx.amount);
    const displayAmt = Math.abs(convert(tx.amount, tx.currency));

    if (tx.isPending) {
      if (tx.type === 'expense') {
        addTo(pendingByAcct, tx.accountId, nativeAmt);
        addTo(pendingByCat, catName, displayAmt);
      }
      continue;
    }

    if (tx.type === 'expense') {
      addTo(actualExpenseByAcct, tx.accountId, nativeAmt);
      addTo(actualExpenseByCat, catName, displayAmt);
    } else if (tx.type === 'income' && parentCat) {
      addTo(actualRefundByAcct, tx.accountId, nativeAmt);
      addTo(actualRefundByCat, parentCat, displayAmt);
    }
  }

  const remainingByAcct = new Map<string, number>();
  const knownScheduledByAcct = new Map<string, number>();
  const remainingByCat = new Map<string, number>();
  const knownScheduledByCat = new Map<string, number>();

  for (const occ of occurrences) {
    if (occ.date < periodStart || occ.date > periodEnd) continue;
    if (occ.suppressed || occ.status === 'skipped') continue;

    const rawCat = occ.category || occ.series?.category;
    const parentCat = rawCat ? parentCategoryName(rawCat, categories) : undefined;
    const catName = parentCat ?? (rawCat || 'Uncategorized');

    if (isSpendingAllowance(occ.series)) {
      if (occ.status === 'paid' || occ.allowanceState?.closedPeriod) continue;
      const remaining = occ.allowanceState
        ? round2(Math.max(0, occ.allowanceState.remainingEstimate))
        : round2(Math.abs(occ.amount));
      if (remaining <= 0.005) continue;

      const fallbackAcctId = occ.accountId ?? occ.series?.accountId;
      const configuredAllocs = occ.series?.spendingAllowance?.accountAllocations ?? [];
      const splitLegs = splitAmountAcrossAllocations(remaining, configuredAllocs);
      const legs = splitLegs.length > 0
        ? splitLegs
        : fallbackAcctId
          ? [{ accountId: fallbackAcctId, amount: remaining }]
          : [];
      for (const leg of legs) {
        if (!leg.accountId || leg.amount <= 0) continue;
        addTo(remainingByAcct, leg.accountId, leg.amount);
      }
      addTo(remainingByCat, catName, round2(Math.abs(convert(remaining, occ.currency))));
      continue;
    }

    if (occ.status === 'paid') continue;
    if (
      occ.type === 'income' ||
      occ.type === 'deposit' ||
      occ.type === 'transfer' ||
      occ.series?.type === 'income' ||
      occ.series?.type === 'transfer'
    ) {
      continue;
    }
    const scheduledNative = round2(Math.abs(occ.amount));
    if (scheduledNative <= 0.005) continue;
    if (occ.accountId) addTo(knownScheduledByAcct, occ.accountId, scheduledNative);
    addTo(knownScheduledByCat, catName, round2(Math.abs(convert(scheduledNative, occ.currency))));
  }

  const byAccount: CoverageAccountRow[] = [];
  for (const acct of accounts) {
    const actualBooked = round2(Math.max(0, safeSubtract(actualExpenseByAcct.get(acct.id) ?? 0, actualRefundByAcct.get(acct.id) ?? 0)));
    const remainingEstimate = round2(remainingByAcct.get(acct.id) ?? 0);
    const knownScheduled = round2(knownScheduledByAcct.get(acct.id) ?? 0);
    const pendingAuthorizations = round2(pendingByAcct.get(acct.id) ?? 0);
    if (actualBooked + remainingEstimate + knownScheduled + pendingAuthorizations <= 0.005) continue;
    byAccount.push({
      accountId: acct.id,
      accountName: acct.name,
      accountType: acct.type,
      currency: acct.currency,
      actualBooked,
      remainingEstimate,
      knownScheduled,
      pendingAuthorizations,
    });
  }
  byAccount.sort((a, b) =>
    (b.remainingEstimate + b.actualBooked + b.knownScheduled) - (a.remainingEstimate + a.actualBooked + a.knownScheduled),
  );

  const catKeys = new Set<string>([
    ...actualExpenseByCat.keys(),
    ...remainingByCat.keys(),
    ...knownScheduledByCat.keys(),
    ...pendingByCat.keys(),
  ]);
  const byCategory: CoverageCategoryRow[] = [];
  let totalBooked = 0;
  let totalRemaining = 0;
  let totalScheduled = 0;
  let totalPending = 0;

  for (const catName of catKeys) {
    const actualBooked = round2(Math.max(0, safeSubtract(actualExpenseByCat.get(catName) ?? 0, actualRefundByCat.get(catName) ?? 0)));
    const remainingEstimate = round2(remainingByCat.get(catName) ?? 0);
    const knownScheduled = round2(knownScheduledByCat.get(catName) ?? 0);
    const pendingAuthorizations = round2(pendingByCat.get(catName) ?? 0);
    if (actualBooked + remainingEstimate + knownScheduled + pendingAuthorizations <= 0.005) continue;
    totalBooked = round2(safeAdd(totalBooked, actualBooked));
    totalRemaining = round2(safeAdd(totalRemaining, remainingEstimate));
    totalScheduled = round2(safeAdd(totalScheduled, knownScheduled));
    totalPending = round2(safeAdd(totalPending, pendingAuthorizations));
    byCategory.push({
      categoryName: catName,
      actualBooked,
      remainingEstimate,
      knownScheduled,
      pendingAuthorizations,
    });
  }
  byCategory.sort((a, b) =>
    (b.remainingEstimate + b.actualBooked + b.knownScheduled) - (a.remainingEstimate + a.actualBooked + a.knownScheduled),
  );

  return {
    period,
    periodStart,
    periodEnd,
    byAccount,
    byCategory,
    totals: {
      actualBooked: totalBooked,
      remainingEstimate: totalRemaining,
      knownScheduled: totalScheduled,
      pendingAuthorizations: totalPending,
    },
  };
};

const allowanceScope = (rt: RecurringTransaction): { accounts: Set<string>; categories: Set<string> } => {
  const cfg = rt.spendingAllowance;
  const accts = new Set<string>();
  if (rt.accountId) accts.add(rt.accountId);
  for (const leg of cfg?.accountAllocations ?? []) if (leg.accountId) accts.add(leg.accountId);
  for (const id of cfg?.eligibleAccountIds ?? []) if (id) accts.add(id);

  const cats = new Set<string>();
  if (rt.category) cats.add(rt.category);
  for (const c of cfg?.eligibleCategories ?? []) if (c) cats.add(c);
  return { accounts: accts, categories: cats };
};

/**
 * Flags overlapping allowances, ambiguous transaction ownership, manual overlaps,
 * card-funded vs checking allowance separations, native currency mismatches, and lock conflicts (P3-06).
 */
export const detectAllowanceCollisions = (options: {
  recurringTransactions: RecurringTransaction[];
  occurrences: readonly AllowanceOccurrenceTarget[];
  accounts: Account[];
}): AllowanceCollision[] => {
  const { recurringTransactions, occurrences, accounts } = options;
  const accountNameById = new Map(accounts.map(a => [a.id, a.name]));
  const collisions: AllowanceCollision[] = [];
  const seen = new Set<string>();

  const activeAllowances = recurringTransactions.filter(rt =>
    isSpendingAllowance(rt) && !rt.pausedAt && !rt.isSkipped,
  );

  for (let i = 0; i < activeAllowances.length; i += 1) {
    for (let j = i + 1; j < activeAllowances.length; j += 1) {
      const a = activeAllowances[i];
      const b = activeAllowances[j];
      const scopeA = allowanceScope(a);
      const scopeB = allowanceScope(b);
      const sharedCats = [...scopeA.categories].filter(c => scopeB.categories.has(c));
      const sharedAccts = [...scopeA.accounts].filter(id => scopeB.accounts.has(id));
      if (sharedCats.length > 0 && sharedAccts.length > 0) {
        const pairIds = [a.id, b.id].sort();
        const key = `dup:${pairIds.join(',')}`;
        if (!seen.has(key)) {
          seen.add(key);
          const acctLabels = sharedAccts.map(id => accountNameById.get(id) ?? id).join(', ');
          collisions.push({
            id: key,
            kind: 'duplicate-allowance',
            severity: 'warning',
            title: `Overlapping allowances in ${sharedCats.join(', ')}`,
            detail: `${a.description} and ${b.description} both cover ${sharedCats.join(', ')} on ${acctLabels}. Confirm whether both belong in your forecast.`,
            allowanceIds: pairIds,
          });
        }
      }
    }
  }

  for (const occ of occurrences) {
    const st = occ.allowanceState;
    if (!st) continue;

    if (st.collisionAllowanceIds.length > 0) {
      const involved = [occ.sourceId, ...st.collisionAllowanceIds].sort();
      const key = `ambig:${involved.join(',')}:${st.periodStart}`;
      if (!seen.has(key)) {
        seen.add(key);
        collisions.push({
          id: key,
          kind: 'ambiguous-ownership',
          severity: 'warning',
          title: `Shared transaction ownership (${occ.source})`,
          detail: `Booked transactions in ${st.periodStart}..${st.periodEnd} match multiple allowances. Each transaction is counted once and never double-deducted.`,
          allowanceIds: involved,
          occurrenceKey: occ.key,
        });
      }
    }

    if (st.overlapWarning) {
      const key = `overlap:${occ.key}`;
      if (!seen.has(key)) {
        seen.add(key);
        collisions.push({
          id: key,
          kind: 'manual-overlap',
          severity: 'warning',
          title: `Manual overlap on ${occ.source}`,
          detail: `Booked spending already occurred in ${st.periodStart}..${st.periodEnd} while the manual estimate remains active. Adjust or close the period manually if needed.`,
          allowanceIds: [occ.sourceId],
          occurrenceKey: occ.key,
        });
      }
    }

    if (st.cardFundedWarning) {
      const key = `card:${occ.sourceId}`;
      if (!seen.has(key)) {
        seen.add(key);
        collisions.push({
          id: key,
          kind: 'card-funded-separation',
          severity: 'info',
          title: `Card-funded spending tracked separately (${occ.source})`,
          detail: `Credit card purchases matched this allowance; card settlement transfers remain excluded so cash isn't counted twice.`,
          allowanceIds: [occ.sourceId],
          occurrenceKey: occ.key,
        });
      }
    }

    if (st.currencyMismatchCount > 0) {
      const key = `fx:${occ.key}`;
      if (!seen.has(key)) {
        seen.add(key);
        collisions.push({
          id: key,
          kind: 'currency-mismatch',
          severity: 'warning',
          title: `Foreign-currency spend skipped (${occ.source})`,
          detail: `${st.currencyMismatchCount} ${st.currencyMismatchCount === 1 ? 'transaction' : 'transactions'} outside ${occ.currency} cannot be auto-subtracted without explicit FX conversion.`,
          allowanceIds: [occ.sourceId],
          occurrenceKey: occ.key,
        });
      }
    }

    if (st.lockConflict) {
      const key = `lock:${occ.key}`;
      if (!seen.has(key)) {
        seen.add(key);
        collisions.push({
          id: key,
          kind: 'lock-conflict',
          severity: 'info',
          title: `Manual lock preserved (${occ.source})`,
          detail: `Your locked amount overrides auto-reconciliation (${st.autoSuggestedRemaining} suggested).`,
          allowanceIds: [occ.sourceId],
          occurrenceKey: occ.key,
        });
      }
    }
  }

  return collisions;
};
