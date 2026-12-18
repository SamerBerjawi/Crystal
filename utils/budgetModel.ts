import type { Account, Budget, Category, Currency, FinancialGoal, GoalProjectionStatus, RecurringTransaction, Transaction } from '../types';
import { collectReversedTransactionIds } from './balanceEngine';
import type { Occurrence } from './scheduleModel';
import { parseAmount as parseTypedAmount } from './parseAmount';
import { round2, safeAdd, safeSubtract } from '../utils';

/*
 * Budget logic. Pure and strict-typed, so it is unit tested
 * (tests/unit/budgetModel.test.ts). Amounts are converted by an injected `convert` so this file needs no rates.
 */

export type Convert = (amount: number, currency: Currency) => number;

/** Accounts whose spending counts against a budget (classic parity: checking, savings and credit cards). */
export const BUDGET_ACCOUNT_TYPES: readonly string[] = ['Checking', 'Savings', 'Credit Card'];

/** History lengths for auto-fill (classic parity with the quick-create options). */
export const AUTOFILL_OPTIONS: { value: '1' | '3' | '6' | '12'; label: string }[] = [
  { value: '1', label: 'Last month' },
  { value: '3', label: '3-month avg' },
  { value: '6', label: '6-month avg' },
  { value: '12', label: '12-month avg' },
];

export const UNCATEGORIZED = 'Uncategorized';

/* ── Months ─────────────────────────────────────────────────────────────── */

/** A calendar month; `month` is 0–11. */
export interface Month { year: number; month: number }

export const monthOf = (d: Date): Month => ({ year: d.getFullYear(), month: d.getMonth() });

export const shiftMonth = (m: Month, offset: number): Month => {
  const total = m.year * 12 + m.month + offset;
  return { year: Math.floor(total / 12), month: ((total % 12) + 12) % 12 };
};

export const sameMonth = (a: Month, b: Month) => a.year === b.year && a.month === b.month;

/** -1 when `a` is before `b`, 0 when equal, 1 when after. */
export const compareMonths = (a: Month, b: Month) => Math.sign((a.year * 12 + a.month) - (b.year * 12 + b.month));

export const daysInMonth = (m: Month) => new Date(m.year, m.month + 1, 0).getDate();

const pad = (n: number) => String(n).padStart(2, '0');

/** First and last day of the month as `YYYY-MM-DD` (inclusive). */
export const monthBounds = (m: Month): { from: string; to: string } => ({
  from: `${m.year}-${pad(m.month + 1)}-01`,
  to: `${m.year}-${pad(m.month + 1)}-${pad(daysInMonth(m))}`,
});

/* ── Pace ───────────────────────────────────────────────────────────────── */

export interface Pace {
  days: number;
  /** Days of the month that have started (today counts). */
  elapsed: number;
  /** Days still to spend in, today included. 0 for a past month. */
  left: number;
  /** Share of the month gone, 0–100. */
  elapsedPct: number;
  when: 'past' | 'current' | 'future';
}

export const monthPace = (m: Month, today: Date): Pace => {
  const days = daysInMonth(m);
  const order = compareMonths(m, monthOf(today));
  if (order < 0) return { days, elapsed: days, left: 0, elapsedPct: 100, when: 'past' };
  if (order > 0) return { days, elapsed: 0, left: days, elapsedPct: 0, when: 'future' };
  const elapsed = today.getDate();
  return { days, elapsed, left: days - elapsed + 1, elapsedPct: (elapsed / days) * 100, when: 'current' };
};

/** Month-end spend if the current daily rate holds. A past month is what was spent; a future one has none yet. */
export const projectedSpend = (spent: number, pace: Pace) =>
  pace.when === 'current' ? (pace.elapsed > 0 ? (spent / pace.elapsed) * pace.days : spent) : spent;

/** Days of history before a month-end forecast is shown: earlier, one payment swings it too much. */
export const FORECAST_MIN_DAYS = 5;

/**
 * Month-end forecast that does not extrapolate fixed bills: recurring spending already paid
 * (`recurringPaid`) and still due this month (`recurringDue`) count once, and only the rest of
 * the spending is extrapolated at the current daily rate. Rent paid on the 1st is not ×30.
 * Null for the current month before day `FORECAST_MIN_DAYS`.
 */
export const forecastMonthEnd = (
  spent: number,
  pace: Pace,
  recurring: { paid: number; due: number } = { paid: 0, due: 0 },
): number | null => {
  if (pace.when !== 'current') return spent;
  if (pace.elapsed < FORECAST_MIN_DAYS) return null;
  const paid = Math.min(spent, Math.max(0, recurring.paid));
  const variable = Math.max(0, spent - paid);
  const projectedVariable = (variable / pace.elapsed) * pace.days;
  return safeAdd(safeAdd(paid, Math.max(0, recurring.due)), projectedVariable);
};

/* ── Spending ───────────────────────────────────────────────────────────── */

const hasDescendantCategory = (cat: Category, targetName: string): boolean => {
  if (cat.name === targetName) return true;
  return (cat.subCategories ?? []).some(sub => hasDescendantCategory(sub, targetName));
};

/** The top-level expense category a transaction's category belongs to (budgets are set on those). */
export const parentCategoryName = (name: string, categories: Category[]): string | undefined => {
  for (const parent of categories) {
    if (hasDescendantCategory(parent, name)) return parent.name;
  }
  return undefined;
};

export const budgetAccountIds = (accounts: Pick<Account, 'id' | 'type' | 'includeInAnalytics'>[]) =>
  new Set(accounts.filter(a => BUDGET_ACCOUNT_TYPES.includes(a.type) && a.includeInAnalytics !== false).map(a => a.id));

function iterateEligibleCategorySpend(
  transactions: Transaction[],
  range: { from: string; to: string },
  options: { accountIds: Set<string>; categories: Category[]; convert: Convert },
  onEntry: (kind: 'expense' | 'refund', category: string, accountId: string, amount: number) => void,
): void {
  const splitParents = new Set(transactions.filter(t => t.isSplitParent).map(t => t.id));
  const reversedIds = collectReversedTransactionIds(transactions);
  for (const t of transactions) {
    const day = t.date.slice(0, 10);
    if (day < range.from || day > range.to) continue;
    if (
      t.transferId ||
      t.isBalanceAdjustment ||
      t.isMarketAdjustment ||
      t.isSplitParent ||
      t.excludeFromBudget ||
      t.isPending ||
      t.isReversed ||
      reversedIds.has(t.id)
    ) continue;
    if (t.parentTransactionId && !splitParents.has(t.parentTransactionId)) continue;
    if (!options.accountIds.has(t.accountId)) continue;
    const parent = parentCategoryName(t.category, options.categories);
    const amount = Math.abs(options.convert(t.amount, t.currency));
    if (t.type === 'expense') {
      onEntry('expense', parent ?? UNCATEGORIZED, t.accountId, amount);
    } else if (t.type === 'income' && parent) {
      onEntry('refund', parent, t.accountId, amount);
    }
  }
}

/**
 * Expense spending per top-level category in `[from, to]`, in the display currency. Transfers, balance
 * adjustments, pending authorizations, reversed rows, market adjustments, transactions marked `excludeFromBudget`,
 * and other accounts are left out. A refund (income booked in an expense category) is netted against that category,
 * never below 0. A split counts through its parts (each has its own category); a combined transaction counts once
 * through its parent. Spending in no known category is `Uncategorized`.
 */
export const spendByCategory = (
  transactions: Transaction[],
  range: { from: string; to: string },
  options: { accountIds: Set<string>; categories: Category[]; convert: Convert },
): Map<string, number> => {
  const spend = new Map<string, number>();
  const refunds = new Map<string, number>();
  iterateEligibleCategorySpend(transactions, range, options, (kind, category, _accountId, amount) => {
    if (kind === 'expense') spend.set(category, round2(safeAdd(spend.get(category) ?? 0, amount)));
    else refunds.set(category, round2(safeAdd(refunds.get(category) ?? 0, amount)));
  });
  for (const [name, refunded] of refunds) {
    const spent = spend.get(name);
    if (spent !== undefined) spend.set(name, round2(Math.max(0, safeSubtract(spent, refunded))));
  }
  return spend;
};

/**
 * Expense spending grouped by top-level category and accountId using the exact same eligibility rules as `spendByCategory`.
 * Refunds are netted per category and account (floored at 0) so multi-account breakdowns stay consistent.
 */
export const spendByCategoryAndAccount = (
  transactions: Transaction[],
  range: { from: string; to: string },
  options: { accountIds: Set<string>; categories: Category[]; convert: Convert },
): Map<string, Map<string, number>> => {
  const spend = new Map<string, Map<string, number>>();
  const refunds = new Map<string, Map<string, number>>();
  iterateEligibleCategorySpend(transactions, range, options, (kind, category, accountId, amount) => {
    const target = kind === 'expense' ? spend : refunds;
    const byAcct = target.get(category) ?? new Map<string, number>();
    byAcct.set(accountId, round2(safeAdd(byAcct.get(accountId) ?? 0, amount)));
    target.set(category, byAcct);
  });
  for (const [name, refundedByAcct] of refunds) {
    const byAcct = spend.get(name);
    if (!byAcct) continue;
    for (const [acctId, refunded] of refundedByAcct) {
      const spent = byAcct.get(acctId);
      if (spent !== undefined) byAcct.set(acctId, round2(Math.max(0, safeSubtract(spent, refunded))));
    }
  }
  return spend;
};

/** Average monthly spend per category over the `months` full months before `current` (Uncategorized left out). */
export const averageMonthlySpend = (
  transactions: Transaction[],
  current: Month,
  months: number,
  options: { accountIds: Set<string>; categories: Category[]; convert: Convert },
): Map<string, number> => {
  const from = monthBounds(shiftMonth(current, -months)).from;
  const to = monthBounds(shiftMonth(current, -1)).to;
  const total = spendByCategory(transactions, { from, to }, options);
  total.delete(UNCATEGORIZED);
  const avg = new Map<string, number>();
  for (const [name, sum] of total) if (sum / months > 0) avg.set(name, sum / months);
  return avg;
};

/* ── Budget lines ───────────────────────────────────────────────────────── */

/** over: past the limit · near: 85%+ used · ahead: spending faster than the month is passing · ok. */
export type BudgetStatus = 'over' | 'near' | 'ahead' | 'ok';

export interface BudgetLine {
  budget: Budget;
  name: string;
  /** The limit in the display currency. */
  limit: number;
  spent: number;
  remaining: number;
  /** Spent as a share of the limit (can pass 100). */
  pct: number;
  status: BudgetStatus;
}

export const statusOf = (pct: number, pace: Pace): BudgetStatus => {
  if (pct > 100) return 'over';
  if (pct >= 85) return 'near';
  if (pace.when === 'current' && pct > pace.elapsedPct + 10) return 'ahead';
  return 'ok';
};

export const budgetLines = (budgets: Budget[], spend: Map<string, number>, convert: Convert, pace: Pace): BudgetLine[] =>
  budgets.map(budget => {
    const limit = round2(convert(budget.amount, budget.currency));
    const spent = round2(spend.get(budget.categoryName) ?? 0);
    const pct = limit > 0 ? (spent / limit) * 100 : spent > 0 ? 101 : 0;
    return { budget, name: budget.categoryName, limit, spent, remaining: round2(safeSubtract(limit, spent)), pct, status: statusOf(pct, pace) };
  });

export type LineSort = 'used' | 'left' | 'limit' | 'name';

export const LINE_SORTS: { value: LineSort; label: string }[] = [
  { value: 'used', label: 'Most used' },
  { value: 'left', label: 'Least left' },
  { value: 'limit', label: 'Largest budget' },
  { value: 'name', label: 'Name' },
];

export const sortLines = (lines: BudgetLine[], sort: LineSort): BudgetLine[] => {
  const copy = [...lines];
  if (sort === 'used') copy.sort((a, b) => b.pct - a.pct);
  else if (sort === 'left') copy.sort((a, b) => a.remaining - b.remaining);
  else if (sort === 'limit') copy.sort((a, b) => b.limit - a.limit);
  else copy.sort((a, b) => a.name.localeCompare(b.name));
  return copy;
};

export interface BudgetSummary {
  /** Total of every limit. */
  budgeted: number;
  /** Spent in categories that have a budget. */
  spent: number;
  remaining: number;
  /** spent / budgeted, 0–∞. */
  pct: number;
  /** Spent in categories without a budget (Uncategorized included). */
  outside: number;
  counts: Record<BudgetStatus, number>;
}

export const summarize = (lines: BudgetLine[], spend: Map<string, number>): BudgetSummary => {
  const budgeted = round2(lines.reduce((s, l) => safeAdd(s, l.limit), 0));
  const spent = round2(lines.reduce((s, l) => safeAdd(s, l.spent), 0));
  const named = new Set(lines.map(l => l.name));
  let outside = 0;
  for (const [name, value] of spend) if (!named.has(name)) outside = round2(safeAdd(outside, value));
  const counts: Record<BudgetStatus, number> = { over: 0, near: 0, ahead: 0, ok: 0 };
  for (const l of lines) counts[l.status] += 1;
  return { budgeted, spent, remaining: round2(safeSubtract(budgeted, spent)), pct: budgeted > 0 ? (spent / budgeted) * 100 : 0, outside, counts };
};

/** Categories with spending this month but no budget, largest first. */
export const unbudgeted = (spend: Map<string, number>, budgets: Budget[]) => {
  const named = new Set(budgets.map(b => b.categoryName));
  return [...spend.entries()]
    .filter(([name, value]) => !named.has(name) && value > 0)
    .map(([name, spent]) => ({ name, spent }))
    .sort((a, b) => b.spent - a.spent);
};

/** Safe to spend per remaining day; 0 when the month is over or nothing is left. */
export const dailyAllowance = (remaining: number, pace: Pace) => (pace.left > 0 ? Math.max(0, remaining / pace.left) : 0);

/* ── Suggestions and auto-fill ──────────────────────────────────────────── */

/** Rounds a suggested limit up to a friendly figure: 5s below 200, 10s below 1,000, then 50s. */
export const friendlyAmount = (value: number) => {
  if (value <= 0) return 0;
  const step = value < 200 ? 5 : value < 1000 ? 10 : 50;
  return Math.ceil(value / step) * step;
};

export interface Suggestion {
  categoryName: string;
  average: number;
  /** The current limit (display currency), when there is a budget. */
  current?: number;
  budget?: Budget;
  suggested: number;
  kind: 'new' | 'raise' | 'lower';
}

/**
 * Where the history disagrees with the budgets: a category with regular spending and no budget (new), or a
 * budget at least 15% (and 10 units) away from the average (raise or lower). Biggest gap first.
 */
export const budgetSuggestions = (average: Map<string, number>, budgets: Budget[], convert: Convert): Suggestion[] => {
  const byName = new Map(budgets.map(b => [b.categoryName, b]));
  const out: Suggestion[] = [];
  for (const [categoryName, avg] of average) {
    const budget = byName.get(categoryName);
    if (!budget) {
      if (avg >= 10) out.push({ categoryName, average: avg, suggested: friendlyAmount(avg), kind: 'new' });
      continue;
    }
    const current = convert(budget.amount, budget.currency);
    const gap = avg - current;
    if (Math.abs(gap) >= 10 && (current === 0 || Math.abs(gap) / current >= 0.15)) {
      out.push({ categoryName, average: avg, current, budget, suggested: friendlyAmount(avg), kind: gap > 0 ? 'raise' : 'lower' });
    }
  }
  const gapOf = (s: Suggestion) => Math.abs(s.average - (s.current ?? 0));
  return out.sort((a, b) => gapOf(b) - gapOf(a));
};

export type BudgetDraft = Omit<Budget, 'id'> & { id?: string };

/**
 * Auto-fill: one budget per category with history, at the same friendly amount the preview shows.
 * With `keepExisting` (the default) categories that already have a budget are left alone.
 */
export const autofillPlan = (
  average: Map<string, number>,
  budgets: Budget[],
  currency: Currency,
  options: { keepExisting?: boolean; categories?: Category[] } = {},
): BudgetDraft[] => {
  const keepExisting = options.keepExisting ?? true;
  return [...average.entries()]
    .map(([categoryName, avg]) => ({ categoryName, amount: friendlyAmount(avg), existing: budgets.find(b => b.categoryName === categoryName) }))
    .filter(item => item.amount > 0 && !(keepExisting && item.existing))
    .map(item => ({
      id: item.existing?.id,
      categoryId: item.existing?.categoryId ?? options.categories?.find(c => c.name === item.categoryName)?.id,
      categoryName: item.categoryName,
      amount: item.amount,
      period: 'monthly' as const,
      currency: item.existing?.currency ?? currency,
    }));
};

/**
 * Links budgets to their category by id (Q8) and keeps `categoryName` in step with that category's
 * current name, so renaming a category no longer orphans its budget. Returns the same array when nothing changed.
 */
export const linkBudgetsToCategories = (budgets: Budget[], categories: Category[]): Budget[] => {
  if (categories.length === 0) return budgets;
  let changed = false;
  const next = budgets.map(b => {
    const byId = b.categoryId ? categories.find(c => c.id === b.categoryId) : undefined;
    if (byId) {
      if (byId.name === b.categoryName) return b;
      changed = true;
      return { ...b, categoryName: byId.name };
    }
    const byName = categories.find(c => c.name === b.categoryName);
    if (byName && byName.id !== b.categoryId) {
      changed = true;
      return { ...b, categoryId: byName.id };
    }
    return b;
  });
  return changed ? next : budgets;
};

/**
 * Parses a typed amount in either style: "1,250.50", "1.250,50", "1250,5", "1.250" (= 1250).
 * Same parser as the CSV importer. NaN when it is not a number.
 */
export const parseAmount = (text: string) => parseTypedAmount(text);

/* ── Allocation ─────────────────────────────────────────────────────────── */

export interface Slice { name: string; value: number; pct: number }

/** Each budget's share of the total, largest first. Shares under `minPct` are folded into one "Other" slice. */
export const allocation = (lines: BudgetLine[], minPct = 4): Slice[] => {
  const total = lines.reduce((s, l) => safeAdd(s, Math.max(0, l.limit)), 0);
  if (total <= 0) return [];
  const slices = lines.filter(l => l.limit > 0).map(l => ({ name: l.name, value: l.limit, pct: (l.limit / total) * 100 })).sort((a, b) => b.value - a.value);
  const big = slices.filter(s => s.pct >= minPct);
  const small = slices.filter(s => s.pct < minPct);
  if (small.length < 2) return slices;
  const other = small.reduce((s, x) => safeAdd(s, x.value), 0);
  return [...big, { name: 'Other', value: other, pct: (other / total) * 100 }];
};

/* ── Goals ──────────────────────────────────────────────────────────────── */

export interface GoalView {
  id: string;
  name: string;
  target: number;
  saved: number;
  pct: number;
  /** Number of goals inside a bucket. */
  parts: number;
  done: boolean;
  status?: GoalProjectionStatus;
  /** Target date (one-time) or end date (recurring), `YYYY-MM-DD`. */
  due?: string;
  monthly?: number;
  recurring: boolean;
  subGoals?: GoalView[];
}

/**
 * Top-level goals in the display currency, active first and then by progress. A bucket adds up the goals
 * inside it. Disabled goals are left out.
 */
export const goalViews = (goals: FinancialGoal[], convert: Convert): GoalView[] => {
  const active = goals.filter(g => !g.disabled);
  return active
    .filter(g => !g.parentId)
    .map(g => {
      const children = active.filter(c => c.parentId === g.id);
      const members = children.length ? children : [g];
      const target = members.reduce((s, m) => safeAdd(s, convert(m.amount, m.currency)), 0);
      const saved = members.reduce((s, m) => safeAdd(s, convert(m.currentAmount ?? 0, m.currency)), 0);
      const pct = target > 0 ? Math.min(100, (saved / target) * 100) : 0;
      const done = !!g.completed || (target > 0 && saved >= target);

      const subGoals: GoalView[] = children.map(c => {
        const cTarget = convert(c.amount, c.currency);
        const cSaved = convert(c.currentAmount ?? 0, c.currency);
        const cPct = cTarget > 0 ? Math.min(100, (cSaved / cTarget) * 100) : 0;
        const cDone = !!c.completed || (cTarget > 0 && cSaved >= cTarget);
        return {
          id: c.id,
          name: c.name,
          target: cTarget,
          saved: cSaved,
          pct: cPct,
          parts: 0,
          done: cDone,
          status: c.projection?.status,
          due: c.type === 'one-time' ? c.date : c.endDate,
          monthly: c.monthlyContribution !== undefined ? convert(c.monthlyContribution, c.currency) : undefined,
          recurring: c.type === 'recurring',
        };
      }).sort((a, b) => Number(a.done) - Number(b.done) || b.pct - a.pct);

      return {
        id: g.id,
        name: g.name,
        target,
        saved,
        pct,
        parts: children.length,
        done,
        status: g.projection?.status,
        due: g.type === 'one-time' ? g.date : g.endDate,
        monthly: g.monthlyContribution !== undefined ? convert(g.monthlyContribution, g.currency) : undefined,
        recurring: g.type === 'recurring',
        subGoals: subGoals.length > 0 ? subGoals : undefined,
      };
    })
    .sort((a, b) => Number(a.done) - Number(b.done) || b.pct - a.pct);
};

/* ── Planning 3.0 Budget Experience (P3-02) ─────────────────────────────── */

export const effectiveBudgetAmount = (
  budget: Pick<Budget, 'amount' | 'seasonalAmounts'>,
  month: Month,
): number => {
  const seasonal = budget.seasonalAmounts?.[String(month.month + 1)];
  return seasonal !== undefined && Number.isFinite(seasonal) && seasonal >= 0 ? seasonal : budget.amount;
};

export interface RolloverBudgetResult {
  budget: Budget;
  baseLimit: number;
  rolloverDelta: number;
  effectiveLimit: number;
  hasSeasonalOverride: boolean;
  rolloverApplied: boolean;
}

/**
 * Resolves each budget's effective monthly limit in display currency after optional seasonal overrides
 * and per-budget or global rollover from the previous month. Purely analytics — never affects Forecast.
 */
export const applyBudgetRollover = (
  budgets: Budget[],
  prevMonthSpend: Map<string, number>,
  month: Month,
  convert: Convert,
  globalRollover = false,
  displayCurrency?: Currency,
): RolloverBudgetResult[] => {
  const prevMonth = shiftMonth(month, -1);
  const monthKey = String(month.month + 1);
  return budgets.map(budget => {
    const seasonal = budget.seasonalAmounts?.[monthKey];
    const hasSeasonalOverride = seasonal !== undefined && Number.isFinite(seasonal) && seasonal >= 0;
    const baseLimit = round2(convert(effectiveBudgetAmount(budget, month), budget.currency));
    const prevLimit = round2(convert(effectiveBudgetAmount(budget, prevMonth), budget.currency));
    const rolloverApplied = globalRollover || !!budget.rollover;
    const prevSpent = round2(prevMonthSpend.get(budget.categoryName) ?? 0);
    const rolloverDelta = rolloverApplied ? round2(safeSubtract(prevLimit, prevSpent)) : 0;
    const effectiveLimit = round2(Math.max(0, safeAdd(baseLimit, rolloverDelta)));
    return {
      budget: {
        ...budget,
        amount: effectiveLimit,
        currency: displayCurrency ?? budget.currency,
      },
      baseLimit,
      rolloverDelta,
      effectiveLimit,
      hasSeasonalOverride,
      rolloverApplied,
    };
  });
};

export interface ScheduledCategoryTotals {
  paid: number;
  due: number;
}

export interface ScheduledCategoryContext {
  byCategory: Map<string, ScheduledCategoryTotals>;
  total: ScheduledCategoryTotals;
  budgetedTotal: ScheduledCategoryTotals;
}

/**
 * Read-only scheduled expense context for Budget's month-end pace analytics (P3-02).
 * Explicitly excludes internal transfers, credit card statement settlements (`source === 'card'` / `cc-pmt-*`),
 * and loan transfers (`loan-pmt-*`) so category consumption is never summed with card settlements.
 */
export const scheduledCategoryContext = (
  occurrences: readonly Occurrence[],
  range: { from: string; to: string },
  categories: Category[],
  convert: Convert,
  budgetedCategories?: ReadonlySet<string>,
): ScheduledCategoryContext => {
  const byCategory = new Map<string, ScheduledCategoryTotals>();
  let totalPaid = 0;
  let totalDue = 0;
  let budgetedPaid = 0;
  let budgetedDue = 0;

  for (const o of occurrences) {
    if (o.date < range.from || o.date > range.to) continue;
    if (o.status === 'skipped' || o.suppressed) continue;
    if (
      o.flow !== 'out' ||
      o.type === 'transfer' ||
      o.source === 'card' ||
      o.sourceId.startsWith('cc-pmt-') ||
      o.sourceId.startsWith('loan-pmt-')
    ) continue;

    const category = o.category ? (parentCategoryName(o.category, categories) ?? o.category) : UNCATEGORIZED;
    const paid = o.status === 'paid'
      ? round2(convert(o.allocatedAmount ?? o.amount, o.currency))
      : o.allocatedAmount
        ? round2(convert(o.allocatedAmount, o.currency))
        : 0;
    const due = o.status === 'paid' ? 0 : round2(convert(o.amount, o.currency));

    const cur = byCategory.get(category) ?? { paid: 0, due: 0 };
    byCategory.set(category, {
      paid: round2(safeAdd(cur.paid, paid)),
      due: round2(safeAdd(cur.due, due)),
    });

    totalPaid = round2(safeAdd(totalPaid, paid));
    totalDue = round2(safeAdd(totalDue, due));
    if (!budgetedCategories || budgetedCategories.has(category)) {
      budgetedPaid = round2(safeAdd(budgetedPaid, paid));
      budgetedDue = round2(safeAdd(budgetedDue, due));
    }
  }

  return {
    byCategory,
    total: { paid: totalPaid, due: totalDue },
    budgetedTotal: { paid: budgetedPaid, due: budgetedDue },
  };
};

export interface AnnualBudgetMonthRow {
  month: Month;
  key: string;
  label: string;
  planned: number;
  actual: number;
  budgetedActual: number;
  unbudgeted: number;
  variance: number;
  isFuture: boolean;
  isCurrent: boolean;
}

export interface AnnualCategoryRow {
  budget: Budget;
  categoryName: string;
  classification?: 'essential' | 'discretionary';
  annualPlanned: number;
  annualActual: number;
  variance: number;
  seasonalMonths: number;
}

export interface AnnualBudgetPlan {
  year: number;
  months: AnnualBudgetMonthRow[];
  categories: AnnualCategoryRow[];
  totals: {
    planned: number;
    actual: number;
    budgetedActual: number;
    unbudgeted: number;
    essentialPlanned: number;
    essentialActual: number;
    discretionaryPlanned: number;
    discretionaryActual: number;
    unclassifiedPlanned: number;
    unclassifiedActual: number;
  };
}

export const annualBudgetPlan = (
  year: number,
  budgets: Budget[],
  transactions: Transaction[],
  accounts: Pick<Account, 'id' | 'type' | 'includeInAnalytics'>[],
  categories: Category[],
  convert: Convert,
  today: Date,
  options?: { accountIds?: Set<string> },
): AnnualBudgetPlan => {
  const accountIds = options?.accountIds ?? budgetAccountIds(accounts);
  const currentMonth = monthOf(today);
  const months: AnnualBudgetMonthRow[] = [];
  const catPlanned = new Map<string, number>();
  const catActual = new Map<string, number>();

  let totalPlanned = 0;
  let totalActual = 0;
  let totalBudgetedActual = 0;
  let totalUnbudgeted = 0;

  for (let m = 0; m < 12; m += 1) {
    const month: Month = { year, month: m };
    const bounds = monthBounds(month);
    const spend = spendByCategory(transactions, bounds, { accountIds, categories, convert });
    const cmp = compareMonths(month, currentMonth);

    let planned = 0;
    let budgetedActual = 0;
    const budgetedNames = new Set<string>();
    for (const b of budgets) {
      budgetedNames.add(b.categoryName);
      const limit = round2(convert(effectiveBudgetAmount(b, month), b.currency));
      const actual = round2(spend.get(b.categoryName) ?? 0);
      planned = round2(safeAdd(planned, limit));
      budgetedActual = round2(safeAdd(budgetedActual, actual));
      catPlanned.set(b.categoryName, round2(safeAdd(catPlanned.get(b.categoryName) ?? 0, limit)));
      catActual.set(b.categoryName, round2(safeAdd(catActual.get(b.categoryName) ?? 0, actual)));
    }

    let unbudgetedSpend = 0;
    for (const [name, value] of spend) {
      if (!budgetedNames.has(name)) unbudgetedSpend = round2(safeAdd(unbudgetedSpend, value));
    }
    const actual = round2(safeAdd(budgetedActual, unbudgetedSpend));
    const label = new Date(year, m, 1).toLocaleString('default', { month: 'short' });

    months.push({
      month,
      key: `${year}-${pad(m + 1)}`,
      label,
      planned,
      actual,
      budgetedActual,
      unbudgeted: unbudgetedSpend,
      variance: round2(safeSubtract(planned, budgetedActual)),
      isFuture: cmp > 0,
      isCurrent: cmp === 0,
    });

    totalPlanned = round2(safeAdd(totalPlanned, planned));
    totalActual = round2(safeAdd(totalActual, actual));
    totalBudgetedActual = round2(safeAdd(totalBudgetedActual, budgetedActual));
    totalUnbudgeted = round2(safeAdd(totalUnbudgeted, unbudgetedSpend));
  }

  let essentialPlanned = 0;
  let essentialActual = 0;
  let discretionaryPlanned = 0;
  let discretionaryActual = 0;
  let unclassifiedPlanned = 0;
  let unclassifiedActual = 0;

  const categoryRows: AnnualCategoryRow[] = budgets.map(budget => {
    const annualPlanned = round2(catPlanned.get(budget.categoryName) ?? 0);
    const annualActual = round2(catActual.get(budget.categoryName) ?? 0);
    if (budget.classification === 'essential') {
      essentialPlanned = round2(safeAdd(essentialPlanned, annualPlanned));
      essentialActual = round2(safeAdd(essentialActual, annualActual));
    } else if (budget.classification === 'discretionary') {
      discretionaryPlanned = round2(safeAdd(discretionaryPlanned, annualPlanned));
      discretionaryActual = round2(safeAdd(discretionaryActual, annualActual));
    } else {
      unclassifiedPlanned = round2(safeAdd(unclassifiedPlanned, annualPlanned));
      unclassifiedActual = round2(safeAdd(unclassifiedActual, annualActual));
    }
    const seasonalMonths = Object.values(budget.seasonalAmounts ?? {}).filter(v => Number.isFinite(v) && v >= 0).length;
    return {
      budget,
      categoryName: budget.categoryName,
      classification: budget.classification,
      annualPlanned,
      annualActual,
      variance: round2(safeSubtract(annualPlanned, annualActual)),
      seasonalMonths,
    };
  }).sort((a, b) => b.annualPlanned - a.annualPlanned);

  return {
    year,
    months,
    categories: categoryRows,
    totals: {
      planned: totalPlanned,
      actual: totalActual,
      budgetedActual: totalBudgetedActual,
      unbudgeted: totalUnbudgeted,
      essentialPlanned,
      essentialActual,
      discretionaryPlanned,
      discretionaryActual,
      unclassifiedPlanned,
      unclassifiedActual,
    },
  };
};

export interface AllowanceProposal {
  categoryName: string;
  allowanceId?: string;
  allowanceDescription?: string;
  currentWeeklyAmount?: number;
  proposedWeeklyAmount: number;
  currency: Currency;
}

export interface BudgetSimulationResult {
  baselineSummary: BudgetSummary;
  summary: BudgetSummary;
  lines: BudgetLine[];
  deltaBudgeted: number;
  proposedAllowanceUpdates: AllowanceProposal[];
}

/**
 * Pure analytics-only simulation of hypothetical budget limit changes (P3-02, P3-06, A84).
 * May propose matching allowance updates for review, but never applies them or touches Forecast.
 */
export const simulateBudgetAdjustment = (
  budgets: Budget[],
  adjustments: Record<string, number>,
  spend: Map<string, number>,
  convert: Convert,
  pace: Pace,
  allowances: readonly (Pick<RecurringTransaction, 'id' | 'category' | 'description' | 'amount' | 'frequency' | 'frequencyInterval' | 'currency' | 'pausedAt'> & {
    spendingAllowance?: { kind?: 'allowance'; originBudgetCategory?: string };
  })[] = [],
  displayCurrency?: Currency,
): BudgetSimulationResult => {
  const baselineLines = budgetLines(budgets, spend, convert, pace);
  const baselineSummary = summarize(baselineLines, spend);

  const adjustedIds = new Set<string>();
  const simulatedBudgets = budgets.map(b => {
    const nextLimit = adjustments[b.id] ?? adjustments[b.categoryName];
    if (nextLimit === undefined || !Number.isFinite(nextLimit) || nextLimit < 0) return b;
    adjustedIds.add(b.id);
    return { ...b, amount: round2(nextLimit), currency: displayCurrency ?? b.currency };
  });

  const lines = simulatedBudgets.map(budget => {
    const limit = adjustedIds.has(budget.id) && displayCurrency
      ? round2(budget.amount)
      : round2(convert(budget.amount, budget.currency));
    const spent = round2(spend.get(budget.categoryName) ?? 0);
    const pct = limit > 0 ? (spent / limit) * 100 : spent > 0 ? 101 : 0;
    return { budget, name: budget.categoryName, limit, spent, remaining: round2(safeSubtract(limit, spent)), pct, status: statusOf(pct, pace) };
  });
  const summary = summarize(lines, spend);

  const proposedAllowanceUpdates: AllowanceProposal[] = [];
  for (const b of budgets) {
    const nextMonthly = adjustments[b.id] ?? adjustments[b.categoryName];
    if (nextMonthly === undefined || !Number.isFinite(nextMonthly) || nextMonthly <= 0) continue;
    const currentMonthly = round2(convert(b.amount, b.currency));
    if (Math.abs(nextMonthly - currentMonthly) < 0.01) continue;
    const match = allowances.find(a => !a.pausedAt && a.spendingAllowance?.kind === 'allowance' && (a.category === b.categoryName || a.spendingAllowance.originBudgetCategory === b.categoryName));
    const proposedWeeklyAmount = round2((nextMonthly * 12) / 52);
    proposedAllowanceUpdates.push({
      categoryName: b.categoryName,
      allowanceId: match?.id,
      allowanceDescription: match?.description,
      currentWeeklyAmount: match ? round2(convert(match.amount, match.currency)) : undefined,
      proposedWeeklyAmount,
      currency: displayCurrency ?? b.currency,
    });
  }

  return {
    baselineSummary,
    summary,
    lines,
    deltaBudgeted: round2(safeSubtract(summary.budgeted, baselineSummary.budgeted)),
    proposedAllowanceUpdates,
  };
};
