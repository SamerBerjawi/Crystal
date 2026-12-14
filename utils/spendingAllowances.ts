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
  originalDate: string;
  date: string;
  amount: number;
  currency: Currency;
  category?: string;
  accountId?: string;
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

  for (const prep of preps) {
    const { occ, bounds } = prep;
    const rt = occ.series!;
    const cfg = rt.spendingAllowance!;
    const mode: SpendingAllowanceMode = cfg.mode ?? 'manual';
    const sourceAmount = occ.sourceValues?.amount ?? effectiveAllowanceAmount(rt, occ.originalDate);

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

    const autoSuggestedRemaining = round2(Math.max(0, safeSubtract(sourceAmount, actualSpent)));
    const overrun = round2(Math.max(0, safeSubtract(actualSpent, sourceAmount)));
    const isSkippedOrSuppressed = occ.status === 'skipped' || !!occ.suppressed;
    const closedPeriod = !!occ.override?.closedPeriod || (bounds.periodEndExclusive <= todayStr && cfg.carryPolicy !== 'carry-unused');

    let remainingEstimate = occ.amount;
    let overlapWarning = false;
    let lockConflict = false;

    if (isSkippedOrSuppressed) {
      remainingEstimate = 0;
    } else if (closedPeriod) {
      remainingEstimate = 0;
      occ.status = 'paid';
      occ.manualResolution = true;
      occ.amount = 0;
    } else if (mode === 'manual') {
      remainingEstimate = round2(occ.amount);
      overlapWarning = actualSpent > 0.005 && remainingEstimate > 0.005;
    } else {
      const hasAmountLock = occ.override?.amount !== undefined;
      if (hasAmountLock) {
        remainingEstimate = round2(Math.abs(occ.override!.amount!));
        lockConflict = Math.abs(autoSuggestedRemaining - remainingEstimate) > 0.005;
        occ.originalAmount = sourceAmount;
        occ.allocatedAmount = round2(Math.min(sourceAmount, actualSpent));
        occ.amount = remainingEstimate;
      } else {
        remainingEstimate = autoSuggestedRemaining;
        occ.originalAmount = sourceAmount;
        occ.allocatedAmount = round2(Math.min(sourceAmount, actualSpent));
        occ.amount = remainingEstimate;
        if (remainingEstimate <= 0.005) {
          occ.status = 'paid';
        }
      }
    }

    occ.allowanceState = {
      mode,
      periodStart: bounds.periodStart,
      periodEnd: bounds.periodEndInclusive,
      periodEndExclusive: bounds.periodEndExclusive,
      sourceAmount,
      actualSpent,
      pendingAmount,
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
