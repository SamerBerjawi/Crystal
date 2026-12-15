import type { Account, Currency, FinancialGoal, GoalKind, GoalPriority } from '../types';
import { parseLocalDate, round2, safeAdd } from '../utils';
import type { ForecastDay } from './forecastModel';
import { goalKindOf, goalPriorityOf, type ReserveReconciliationResult } from './goalReserves';
import { goalCategoryOf, isActiveGoal } from './goalSchedule';
import { addDays, iso } from './scheduleModel';

export type OptimizerStrategy = 'constant' | 'flexible' | 'priority';

export interface GoalTradeoffOptions {
  /** Suggested extended deadline where cash flow covers remaining need at current pace. */
  delayDate?: string;
  /** Maximum target achievable by current deadline given free cash headroom. */
  reducedTarget?: number;
  /** Maximum sustainable monthly contribution above the cash floor. */
  maxMonthly?: number;
}

export interface GoalOptimizationItem {
  goalId: string;
  goalName: string;
  kind: GoalKind;
  priority: GoalPriority;
  accountId?: string;
  accountName: string;
  deadline?: string;
  /** Remaining capital to fund (in display currency). */
  remainingFunding: number;
  /** Planned cash expenditure when this goal is spent (0 for savings/reserve transfers). */
  plannedExpenditure: number;
  /** Current monthly contribution in display currency. */
  currentMonthly: number;
  /** Scenario-proposed monthly funding in display currency. */
  proposedMonthly: number;
  /** Native monthly value corresponding to `proposedMonthly` so Apply can write cleanly in goal currency. */
  proposedNativeMonthly: number;
  /** Minimum projected balance on the funding account between today and deadline (PLN-07/A57). */
  projectedAccountMin?: number;
  /** Projected balance on the funding account at the goal's deadline (or horizon end). */
  projectedBalanceAtDeadline?: number;
  tightestDate?: string;
  feasible: boolean;
  reason: string;
  tradeoffs: GoalTradeoffOptions;
}

export interface GoalOptimizerResult {
  strategy: OptimizerStrategy;
  feasible: boolean;
  totalFundingMonthly: number;
  totalScheduledExpenditure: number;
  feasibleCount: number;
  infeasibleCount: number;
  totalShortfall: number;
  bottleneckAccountId?: string;
  bottleneckDate?: string;
  items: GoalOptimizationItem[];
}

export interface GoalScenarioAdjustment {
  monthlyContribution?: number;
  date?: string;
  amount?: number;
}

const PRIORITY_RANK: Record<GoalPriority, number> = {
  mandatory: 0,
  protected: 1,
  flexible: 2,
};

const perYear = (freq: FinancialGoal['frequency'] = 'monthly') =>
  freq === 'daily' ? 365 : freq === 'weekly' ? 52 : freq === 'biweekly' ? 26 : freq === 'yearly' ? 1 : 12;

/**
 * Deterministic goal funding optimizer (P4-05, PLN-07, A57).
 * Evaluates each active goal against real dated `projection.days` account balances, competing virtual
 * reserves, and the global cash floor without mutating saved goals or ledger records.
 */
export function optimizeGoalFunding(params: {
  goals: readonly FinancialGoal[];
  activeGoalIds?: readonly string[];
  accounts: readonly Account[];
  days: readonly ForecastDay[];
  today: Date;
  globalCushion?: number;
  reserveSummary?: ReserveReconciliationResult;
  convert: (amount: number, currency: Currency) => number;
  goalOrder?: readonly string[];
  strategy?: OptimizerStrategy;
  excludedGoalIds?: readonly string[];
  adjustments?: Record<string, GoalScenarioAdjustment>;
}): GoalOptimizerResult {
  const {
    goals,
    activeGoalIds,
    accounts,
    days,
    today,
    globalCushion = 0,
    reserveSummary,
    convert,
    goalOrder = [],
    strategy = 'constant',
    excludedGoalIds = [],
    adjustments = {},
  } = params;

  const todayStr = iso(today);
  const activeSet = new Set(activeGoalIds ?? goals.map(g => g.id));
  const excludedSet = new Set(excludedGoalIds);
  const byId = new Map(goals.map(g => [g.id, g]));
  const rankMap = new Map(goalOrder.map((id, i) => [id, i]));
  const accountMap = new Map(accounts.map(a => [a.id, a]));
  const cushion = Math.max(0, round2(globalCushion));

  const eligible = goals
    .filter(g => !excludedSet.has(g.id) && isActiveGoal(g, byId, activeSet) && !g.completed && goalCategoryOf(g) !== 'income')
    .map(g => {
      const adj = adjustments[g.id];
      const patched: FinancialGoal = adj
        ? {
            ...g,
            ...(adj.monthlyContribution !== undefined ? { monthlyContribution: adj.monthlyContribution } : {}),
            ...(adj.date !== undefined ? { date: adj.date } : {}),
            ...(adj.amount !== undefined ? { amount: adj.amount } : {}),
          }
        : g;
      return patched;
    })
    .filter(g => round2(g.amount - (g.currentAmount ?? 0)) > 0.005 || (g.milestones?.some(m => !m.paid) ?? false))
    .sort((a, b) => {
      const pDiff = PRIORITY_RANK[goalPriorityOf(a)] - PRIORITY_RANK[goalPriorityOf(b)];
      if (pDiff !== 0) return pDiff;
      const dA = a.type === 'one-time' ? a.date || '9999-12-31' : a.endDate || '9999-12-31';
      const dB = b.type === 'one-time' ? b.date || '9999-12-31' : b.endDate || '9999-12-31';
      if (dA !== dB) return dA.localeCompare(dB);
      return (rankMap.get(a.id) ?? 1e9) - (rankMap.get(b.id) ?? 1e9);
    });

  // Track cumulative claimed monthly / lump-sum cash per funding account so competing goals don't spend the same headroom twice.
  const claimedReserveByAcc = new Map<string, number>();
  for (const accSummary of reserveSummary?.byAccount ?? []) {
    claimedReserveByAcc.set(accSummary.accountId, accSummary.allocated);
  }
  const claimedNewCashByAcc = new Map<string, number>();
  const items: GoalOptimizationItem[] = [];
  let totalShortfall = 0;
  let bottleneckAccountId: string | undefined;
  let bottleneckDate: string | undefined;
  let minObservedRatio = Infinity;

  const fallbackCashId =
    accounts.find(a => a.status !== 'closed' && a.isPrimary)?.id
    || accounts.find(a => a.status !== 'closed' && (a.type === 'Checking' || a.type === 'Savings'))?.id;

  for (const g of eligible) {
    const kind = goalKindOf(g, accounts);
    const priority = goalPriorityOf(g);
    const accountId = g.paymentAccountId || g.reserveAccountId || fallbackCashId;
    const acc = accountId ? accountMap.get(accountId) : undefined;
    const accountName = acc?.name ?? 'Unassigned';
    const deadline = g.type === 'one-time' ? g.date : g.endDate;

    const nativeRemaining = round2(Math.max(0, g.amount - (g.currentAmount ?? 0)));
    const remainingFunding = round2(convert(nativeRemaining, g.currency));
    const category = goalCategoryOf(g);
    const plannedExpenditure = category === 'expense' || kind === 'expense-milestone' || kind === 'project'
      ? round2(convert(Math.max(0, g.amount - (g.expenseSettledAmount ?? 0)), g.currency))
      : 0;

    const currentNativeMonthly = g.monthlyContribution && g.monthlyContribution > 0
      ? round2((g.monthlyContribution * perYear(g.frequency)) / 12)
      : 0;
    const currentMonthly = round2(convert(currentNativeMonthly, g.currency));

    const daysToDeadline = deadline && deadline > todayStr
      ? Math.max(1, Math.round((parseLocalDate(deadline).getTime() - today.getTime()) / 86400000))
      : 365;
    const monthsRemaining = Math.max(1, round2(daysToDeadline / 30.44));
    const constantNeededMonthly = round2(remainingFunding / monthsRemaining);

    // Inspect actual dated projected balances along `[today, deadline]` (PLN-07 / A57).
    let projectedAccountMin: number | undefined;
    let projectedBalanceAtDeadline: number | undefined;
    let tightestDate: string | undefined;

    if (accountId && days.length > 0) {
      const relevantDays = deadline
        ? days.filter(d => d.date <= deadline)
        : days;
      const horizonDays = relevantDays.length ? relevantDays : days;
      for (const day of horizonDays) {
        const bal = day.byAccount[accountId];
        if (bal === undefined) continue;
        if (projectedAccountMin === undefined || bal < projectedAccountMin) {
          projectedAccountMin = round2(bal);
          tightestDate = day.date;
        }
      }
      const endDay = horizonDays[horizonDays.length - 1];
      if (endDay && endDay.byAccount[accountId] !== undefined) {
        projectedBalanceAtDeadline = round2(endDay.byAccount[accountId]);
      } else if (acc) {
        projectedBalanceAtDeadline = round2(convert(acc.balance, acc.currency));
      }
    } else if (acc) {
      projectedBalanceAtDeadline = round2(convert(acc.balance, acc.currency));
      projectedAccountMin = projectedBalanceAtDeadline;
      tightestDate = todayStr;
    }

    const priorNewClaim = accountId ? (claimedNewCashByAcc.get(accountId) ?? 0) : 0;
    const accountReserve = accountId ? (claimedReserveByAcc.get(accountId) ?? 0) : 0;
    const floorRequired = round2(safeAdd(cushion, safeAdd(accountReserve, priorNewClaim)));

    // Estimate available cash headroom above floor; note if projectedBalanceAtDeadline already counts this goal's scheduled transfers/debts, avoid subtracting double!
    const baselineAtDeadline = projectedBalanceAtDeadline ?? 0;
    const availableAboveFloor = round2(Math.max(0, baselineAtDeadline - floorRequired));
    const canCheckAccount = !!(accountId && acc);
    const accountAccessible = !acc || acc.status !== 'closed' && (acc.type === 'Checking' || acc.type === 'Savings');

    // Compute strategy proposal
    let proposedMonthly = currentMonthly > 0 ? currentMonthly : constantNeededMonthly;
    if (strategy === 'constant') {
      proposedMonthly = constantNeededMonthly;
    } else if (strategy === 'flexible') {
      // If minimum projected balance hits floor, ease monthly contribution proportionally when priority isn't mandatory.
      if (canCheckAccount && (projectedAccountMin ?? 0) < floorRequired && priority !== 'mandatory') {
        proposedMonthly = round2(Math.min(constantNeededMonthly, Math.max(0, availableAboveFloor / monthsRemaining)));
      } else {
        proposedMonthly = constantNeededMonthly;
      }
    } else if (strategy === 'priority') {
      if (canCheckAccount && availableAboveFloor < remainingFunding && priority === 'flexible') {
        proposedMonthly = round2(availableAboveFloor / monthsRemaining);
      } else {
        proposedMonthly = constantNeededMonthly;
      }
    }

    const unitRate = nativeRemaining > 0 ? remainingFunding / nativeRemaining : 1;
    const proposedNativeMonthly = unitRate > 0 ? round2(proposedMonthly / unitRate) : round2(proposedMonthly);

    let feasible = true;
    let reason = `Constant ${constantNeededMonthly.toFixed(2)}/mo fits projected account liquidity.`;
    const tradeoffs: GoalTradeoffOptions = {};

    if (!accountAccessible) {
      feasible = false;
      reason = `${accountName} is not an open liquid cash account for funding.`;
    } else if (canCheckAccount && (projectedAccountMin !== undefined && projectedAccountMin < 0)) {
      const deficit = round2(Math.abs(projectedAccountMin));
      feasible = false;
      totalShortfall = round2(safeAdd(totalShortfall, deficit));
      reason = `Projected balance on ${accountName} dips to ${projectedAccountMin.toFixed(2)} on ${tightestDate ?? 'horizon'} before funding completes.`;
      if (projectedAccountMin < minObservedRatio) {
        minObservedRatio = projectedAccountMin;
        bottleneckAccountId = accountId;
        bottleneckDate = tightestDate;
      }
    } else if (canCheckAccount && baselineAtDeadline + 0.005 < safeAdd(remainingFunding, floorRequired) && (g.destinationAccountId !== accountId)) {
      // For expenses or transfers out of the account where deadline requires cash > headroom above floor
      const shortfall = round2(Math.max(0, safeAdd(remainingFunding, floorRequired) - baselineAtDeadline));
      if (shortfall > 0.005) {
        feasible = false;
        totalShortfall = round2(safeAdd(totalShortfall, shortfall));
        reason = `${accountName} needs ${remainingFunding.toFixed(2)} plus ${floorRequired.toFixed(2)} floor/reserves, leaving a ${shortfall.toFixed(2)} shortfall${deadline ? ` by ${deadline}` : ''}.`;
        if (-shortfall < minObservedRatio) {
          minObservedRatio = -shortfall;
          bottleneckAccountId = accountId;
          bottleneckDate = tightestDate ?? deadline;
        }
      }
    }

    if (!feasible) {
      const maxMonthly = round2(Math.max(0, availableAboveFloor / monthsRemaining));
      const sustainableMonths = currentMonthly > 0.01 ? Math.ceil(remainingFunding / currentMonthly) : Math.ceil(monthsRemaining * 1.5);
      tradeoffs.maxMonthly = maxMonthly;
      tradeoffs.reducedTarget = round2(safeAdd(convert(g.currentAmount ?? 0, g.currency), availableAboveFloor));
      tradeoffs.delayDate = iso(addDays(today, Math.min(1825, Math.max(daysToDeadline + 30, sustainableMonths * 30))));
    } else if (strategy === 'flexible' && proposedMonthly < constantNeededMonthly) {
      reason = `Smoothed flexible pace (${proposedMonthly.toFixed(2)}/mo) respects lower mid-horizon cash.`;
    } else if (strategy === 'priority' && priority === 'mandatory') {
      reason = `Mandatory priority reserved first (${proposedMonthly.toFixed(2)}/mo).`;
    }

    if (accountId && feasible) {
      claimedNewCashByAcc.set(accountId, round2(safeAdd(priorNewClaim, proposedMonthly)));
    }

    items.push({
      goalId: g.id,
      goalName: g.name,
      kind,
      priority,
      accountId,
      accountName,
      deadline,
      remainingFunding,
      plannedExpenditure,
      currentMonthly,
      proposedMonthly,
      proposedNativeMonthly,
      projectedAccountMin,
      projectedBalanceAtDeadline,
      tightestDate,
      feasible,
      reason,
      tradeoffs,
    });
  }

  const totalFundingMonthly = round2(items.reduce((s, i) => safeAdd(s, i.proposedMonthly), 0));
  const totalScheduledExpenditure = round2(items.reduce((s, i) => safeAdd(s, i.plannedExpenditure), 0));
  const feasibleCount = items.filter(i => i.feasible).length;
  const infeasibleCount = items.length - feasibleCount;

  return {
    strategy,
    feasible: infeasibleCount === 0,
    totalFundingMonthly,
    totalScheduledExpenditure,
    feasibleCount,
    infeasibleCount,
    totalShortfall,
    bottleneckAccountId,
    bottleneckDate,
    items,
  };
}
