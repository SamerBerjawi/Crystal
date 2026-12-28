import type { Account, Currency, FinancialGoal } from '../types';
import { parseLocalDate, round2, safeAdd, safeSubtract } from '../utils';
import type { ForecastDay } from './forecastModel';
import { goalCategoryOf, isActiveGoal } from './goalSchedule';
import { iso } from './scheduleModel';

export type OptimizerStrategy = 'constant' | 'flexible';
export type OptimizerOrder = 'priority' | 'deadline';
export type GoalFundingKind = 'overdue' | 'lump-sum' | 'scheduled' | 'ongoing';

export interface GoalTradeoffOptions {
  /** Earliest date in the forecast horizon where the funding account can cover the goal while staying above the cash floor. */
  delayDate?: string;
  /** Maximum target achievable by current deadline given free cash headroom (omitted if <= current progress or >= target). */
  reducedTarget?: number;
  /** Maximum sustainable monthly contribution above the cash floor. */
  maxMonthly?: number;
}

export interface GoalTransferHint {
  fromAccountId: string;
  fromAccountName: string;
  available: number;
  coversFull: boolean;
}

export interface GoalOptimizationItem {
  goalId: string;
  goalName: string;
  accountId?: string;
  accountName: string;
  deadline?: string;
  fundingKind: GoalFundingKind;
  /** Days from today to deadline (negative if overdue, undefined if ongoing). */
  daysUntilDeadline?: number;
  /** Remaining capital to fund (in display currency, excluding already-paid milestones & linked schedule bills). */
  remainingFunding: number;
  /** Planned cash expenditure when this goal is spent (0 for savings/reserve transfers). */
  plannedExpenditure: number;
  /** Current monthly contribution in display currency. */
  currentMonthly: number;
  /** Scenario-proposed monthly funding in display currency (0 for lump-sum / overdue goals). */
  proposedMonthly: number;
  /** Native monthly value corresponding to `proposedMonthly` so Apply can write cleanly in goal currency. */
  proposedNativeMonthly: number;
  /** Minimum projected balance on the funding account between today and deadline (before this goal's unallocated draw). */
  projectedAccountMin?: number;
  /** Projected balance on the funding account at the goal's deadline (before this goal's draw, after higher-priority goals). */
  projectedBalanceAtDeadline?: number;
  /** Positive shortfall amount when account liquidity is below needed funding + floor. */
  shortfall?: number;
  tightestDate?: string;
  feasible: boolean;
  reason: string;
  tradeoffs: GoalTradeoffOptions;
  /** Another open liquid account with spare headroom above the floor that could cover this shortfall. */
  transferHint?: GoalTransferHint;
}

export interface GoalOptimizerResult {
  strategy: OptimizerStrategy;
  sortOrder: OptimizerOrder;
  feasible: boolean;
  /** Monthly saving rate across scheduled & ongoing goals only (excludes <30d lump sums and overdue bills). */
  totalFundingMonthly: number;
  /** Lump-sum and overdue goals due within 30 days. */
  totalDueSoon: number;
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

const DAY_MS = 86_400_000;
const LUMP_SUM_WINDOW_DAYS = 30;

const perYear = (freq: FinancialGoal['frequency'] = 'monthly') =>
  freq === 'daily' ? 365 : freq === 'weekly' ? 52 : freq === 'biweekly' ? 26 : freq === 'yearly' ? 1 : 12;

const priorityRank = (priority?: FinancialGoal['priority']): number => {
  switch (priority) {
    case 'mandatory': return 0;
    case 'protected': return 1;
    case 'flexible': return 2;
    default: return 3;
  }
};

const isLiquidAccount = (acc: Account) =>
  acc.status !== 'closed' && (acc.type === 'Checking' || acc.type === 'Savings');

/** Remaining unlinked amount for a goal (avoids double-counting paid milestones and bills linked via `sourceLink`). */
function computeUnlinkedRemaining(goal: FinancialGoal): number {
  const rawRemaining = round2(Math.max(0, safeSubtract(goal.amount, goal.currentAmount ?? 0)));
  if (goal.sourceLinks?.length) return 0;
  if (!goal.milestones?.length) return rawRemaining;
  const unlinkedMilestones = goal.milestones.filter(m => !m.paid && !m.sourceLink);
  const milestoneSum = round2(unlinkedMilestones.reduce((sum, m) => safeAdd(sum, m.amount), 0));
  return Math.min(rawRemaining, milestoneSum);
}

/** Generate YYYY-MM-DD monthly checkpoint dates from today up to `deadline`. */
function monthlyCheckpoints(today: Date, deadline: string): string[] {
  const dates: string[] = [];
  const todayStr = iso(today);
  const cursor = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  for (let i = 0; i < 60; i += 1) {
    const d = iso(cursor);
    if (d > deadline) break;
    if (d >= todayStr) dates.push(d);
    cursor.setMonth(cursor.getMonth() + 1);
  }
  if (!dates.length) dates.push(deadline >= todayStr ? deadline : todayStr);
  return dates;
}

/**
 * Goal-free baseline funding optimizer.
 * Pass a goal-free `days` timeline (`activeGoalIds: []`) so each goal's cash flows are deducted once
 * along a mutable per-account balance timeline, ensuring pausing/delaying/resizing goals immediately
 * updates headroom for lower-priority goals.
 */
export function optimizeGoalFunding(params: {
  goals: readonly FinancialGoal[];
  activeGoalIds?: readonly string[];
  accounts: readonly Account[];
  days: readonly ForecastDay[];
  today: Date;
  globalCushion?: number;
  convert: (amount: number, currency: Currency) => number;
  goalOrder?: readonly string[];
  strategy?: OptimizerStrategy;
  sortOrder?: OptimizerOrder;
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
    convert,
    goalOrder = [],
    strategy = 'constant',
    sortOrder = 'priority',
    excludedGoalIds = [],
    adjustments = {},
  } = params;

  const todayStr = iso(today);
  const activeSet = new Set(activeGoalIds ?? goals.map(g => g.id));
  const excludedSet = new Set(excludedGoalIds);
  const byId = new Map(goals.map(g => [g.id, g]));
  const rankMap = new Map(goalOrder.map((id, i) => [id, i]));
  const accountMap = new Map(accounts.map(a => [a.id, a]));
  const liquidAccounts = accounts.filter(isLiquidAccount);
  const cushion = Math.max(0, round2(globalCushion));

  // Mutable running balance per account across the forecast timeline (goal-free baseline input).
  const simDays = days.map(d => ({
    date: d.date,
    byAccount: { ...d.byAccount },
  }));

  const eligible = goals
    .filter(g => !excludedSet.has(g.id) && isActiveGoal(g, byId, activeSet) && !g.completed && goalCategoryOf(g) !== 'income')
    .map(g => {
      const adj = adjustments[g.id];
      return adj
        ? {
            ...g,
            ...(adj.monthlyContribution !== undefined ? { monthlyContribution: adj.monthlyContribution } : {}),
            ...(adj.date !== undefined ? { date: adj.date } : {}),
            ...(adj.amount !== undefined ? { amount: adj.amount } : {}),
          }
        : g;
    })
    .filter(g => round2(safeSubtract(g.amount, g.currentAmount ?? 0)) > 0.005 || (g.milestones?.some(m => !m.paid && !m.sourceLink) ?? false))
    .sort((a, b) => {
      const dA = a.type === 'one-time' ? a.date || '9999-12-31' : a.endDate || '9999-12-31';
      const dB = b.type === 'one-time' ? b.date || '9999-12-31' : b.endDate || '9999-12-31';
      if (sortOrder === 'priority') {
        const pDiff = priorityRank(a.priority) - priorityRank(b.priority);
        if (pDiff !== 0) return pDiff;
        const rDiff = (rankMap.get(a.id) ?? 1e9) - (rankMap.get(b.id) ?? 1e9);
        if (rDiff !== 0) return rDiff;
        return dA.localeCompare(dB);
      }
      if (dA !== dB) return dA.localeCompare(dB);
      const pDiff = priorityRank(a.priority) - priorityRank(b.priority);
      if (pDiff !== 0) return pDiff;
      return (rankMap.get(a.id) ?? 1e9) - (rankMap.get(b.id) ?? 1e9);
    });

  const fallbackCashId =
    accounts.find(a => a.status !== 'closed' && a.isPrimary)?.id
    || liquidAccounts[0]?.id;

  const getBal = (dayIdx: number, accId: string, fallback: number): number =>
    simDays[dayIdx]?.byAccount[accId] ?? fallback;

  const items: GoalOptimizationItem[] = [];
  let totalShortfall = 0;
  let totalDueSoon = 0;
  let bottleneckAccountId: string | undefined;
  let bottleneckDate: string | undefined;
  let worstShortfall = 0;

  for (const g of eligible) {
    const accountId = g.paymentAccountId || fallbackCashId;
    const acc = accountId ? accountMap.get(accountId) : undefined;
    const accountName = acc?.name ?? 'Unassigned';
    const deadline = g.type === 'one-time' ? g.date : g.endDate;
    const fallbackBal = acc ? round2(convert(acc.balance, acc.currency)) : 0;

    const nativeRemaining = computeUnlinkedRemaining(g);
    const remainingFunding = round2(convert(nativeRemaining, g.currency));
    const category = goalCategoryOf(g);
    const plannedExpenditure = category === 'expense' || (g.milestones?.length ?? 0) > 0
      ? remainingFunding
      : 0;

    const currentNativeMonthly = g.monthlyContribution && g.monthlyContribution > 0
      ? round2((g.monthlyContribution * perYear(g.frequency)) / 12)
      : 0;
    const currentMonthly = round2(convert(currentNativeMonthly, g.currency));

    // Classify timing cleanly instead of clamping short deadlines to 1 month or inventing 365 days.
    let fundingKind: GoalFundingKind;
    let daysUntilDeadline: number | undefined;
    if (!deadline) {
      fundingKind = 'ongoing';
    } else {
      daysUntilDeadline = Math.round((parseLocalDate(deadline).getTime() - today.getTime()) / DAY_MS);
      if (daysUntilDeadline < 0) fundingKind = 'overdue';
      else if (daysUntilDeadline < LUMP_SUM_WINDOW_DAYS) fundingKind = 'lump-sum';
      else fundingKind = 'scheduled';
    }

    const monthsRemaining = daysUntilDeadline !== undefined && daysUntilDeadline >= LUMP_SUM_WINDOW_DAYS
      ? Math.max(1, round2(daysUntilDeadline / 30.44))
      : undefined;

    // Proposed monthly contribution is only meaningful for scheduled or ongoing plans.
    let proposedMonthly = 0;
    if (fundingKind === 'scheduled' && monthsRemaining) {
      proposedMonthly = round2(remainingFunding / monthsRemaining);
    } else if (fundingKind === 'ongoing') {
      proposedMonthly = currentMonthly;
    }

    const unitRate = nativeRemaining > 0 ? remainingFunding / nativeRemaining : 1;
    const proposedNativeMonthly = unitRate > 0 ? round2(proposedMonthly / unitRate) : round2(proposedMonthly);

    const canCheckAccount = !!(accountId && acc);
    const accountAccessible = !acc || isLiquidAccount(acc);

    // Measure current running balance along `[today, deadline]` BEFORE this goal's draw.
    let projectedAccountMin: number | undefined;
    let projectedBalanceAtDeadline: number | undefined;
    let tightestDate: string | undefined;

    if (canCheckAccount && simDays.length > 0) {
      const limitDate = deadline && deadline >= todayStr ? deadline : undefined;
      let lastInWindowIdx = simDays.length - 1;
      for (let i = 0; i < simDays.length; i += 1) {
        const d = simDays[i];
        if (limitDate && d.date > limitDate) {
          lastInWindowIdx = Math.max(0, i - 1);
          break;
        }
        const bal = getBal(i, accountId!, fallbackBal);
        if (projectedAccountMin === undefined || bal < projectedAccountMin) {
          projectedAccountMin = round2(bal);
          tightestDate = d.date;
        }
        lastInWindowIdx = i;
      }
      projectedBalanceAtDeadline = round2(getBal(lastInWindowIdx, accountId!, fallbackBal));
    } else if (canCheckAccount) {
      projectedAccountMin = fallbackBal;
      projectedBalanceAtDeadline = fallbackBal;
      tightestDate = todayStr;
    }

    // Build dated cash outflows for this goal along `simDays`.
    const draws: { date: string; amount: number }[] = [];
    const isInternalSameAccount = g.destinationAccountId === accountId;
    if (remainingFunding > 0.005 && !isInternalSameAccount) {
      if (fundingKind === 'overdue' || fundingKind === 'lump-sum') {
        const drawDate = deadline && deadline >= todayStr ? deadline : todayStr;
        draws.push({ date: drawDate, amount: remainingFunding });
      } else if (fundingKind === 'scheduled' && deadline) {
        const checkpoints = monthlyCheckpoints(today, deadline);
        const perStep = round2(remainingFunding / checkpoints.length);
        let allocated = 0;
        for (let i = 0; i < checkpoints.length; i += 1) {
          const amt = i === checkpoints.length - 1 ? round2(safeSubtract(remainingFunding, allocated)) : perStep;
          if (amt > 0.005) {
            draws.push({ date: checkpoints[i], amount: amt });
            allocated = round2(safeAdd(allocated, amt));
          }
        }
      } else if (fundingKind === 'ongoing' && proposedMonthly > 0.005 && simDays.length > 0) {
        const horizonEnd = simDays[simDays.length - 1].date;
        for (const dt of monthlyCheckpoints(today, horizonEnd)) {
          draws.push({ date: dt, amount: proposedMonthly });
        }
      }
    }

    // Simulate applying `draws` tentatively to the funding account's running balance.
    let feasible = true;
    let shortfall: number | undefined;
    let minAfterDraw: number | undefined;
    let minAfterDate: string | undefined;
    const tradeoffs: GoalTradeoffOptions = {};
    let transferHint: GoalTransferHint | undefined;

    if (!accountAccessible) {
      feasible = false;
    } else if (canCheckAccount && draws.length > 0 && simDays.length > 0) {
      // Build cumulative draw per day index.
      const cumulativeAt = new Float64Array(simDays.length);
      let runningDraw = 0;
      let drawIdx = 0;
      for (let i = 0; i < simDays.length; i += 1) {
        while (drawIdx < draws.length && draws[drawIdx].date <= simDays[i].date) {
          runningDraw = round2(safeAdd(runningDraw, draws[drawIdx].amount));
          drawIdx += 1;
        }
        cumulativeAt[i] = runningDraw;
      }

      // Check every day after applying this goal's draws.
      for (let i = 0; i < simDays.length; i += 1) {
        const after = round2(safeSubtract(getBal(i, accountId!, fallbackBal), cumulativeAt[i]));
        if (minAfterDraw === undefined || after < minAfterDraw) {
          minAfterDraw = after;
          minAfterDate = simDays[i].date;
        }
      }

      if (fundingKind === 'overdue') {
        const need = round2(safeAdd(remainingFunding, cushion));
        const balToday = getBal(0, accountId!, fallbackBal);
        if (balToday + 0.005 < need || (minAfterDraw !== undefined && minAfterDraw < cushion - 0.005)) {
          feasible = false;
          shortfall = round2(Math.max(0, cushion - (minAfterDraw ?? balToday - remainingFunding)));
        }
      } else if (minAfterDraw !== undefined && minAfterDraw < cushion - 0.005) {
        feasible = false;
        shortfall = round2(safeSubtract(cushion, minAfterDraw));
        tightestDate = minAfterDate ?? tightestDate;
      }

      // Flexible strategy: if constant pace dips below floor, compute max safe monthly contribution.
      if (!feasible && strategy === 'flexible' && fundingKind === 'scheduled' && monthsRemaining) {
        const headroomBefore = Math.max(0, round2(safeSubtract(projectedAccountMin ?? 0, cushion)));
        const safeMonthly = round2(headroomBefore / monthsRemaining);
        if (safeMonthly >= 0) {
          proposedMonthly = Math.min(proposedMonthly, safeMonthly);
          tradeoffs.maxMonthly = safeMonthly;
        }
      }

      // Commit draws to the running balance when feasible so lower-priority goals don't double-spend cash.
      if (feasible) {
        for (let i = 0; i < simDays.length; i += 1) {
          if (cumulativeAt[i] > 0) {
            simDays[i].byAccount[accountId!] = round2(safeSubtract(getBal(i, accountId!, fallbackBal), cumulativeAt[i]));
          }
        }
      }
    } else if (canCheckAccount && draws.length > 0) {
      // No forecast days provided; compare directly against current balance.
      const after = round2(safeSubtract(fallbackBal, remainingFunding));
      if (after < cushion - 0.005) {
        feasible = false;
        shortfall = round2(safeSubtract(cushion, after));
      }
    }

    // Compute truthful trade-offs when strained.
    let reason: string;
    if (!accountAccessible) {
      reason = `${accountName} is not an open liquid cash account.`;
    } else if (!feasible && shortfall !== undefined) {
      totalShortfall = round2(safeAdd(totalShortfall, shortfall));
      if (shortfall > worstShortfall) {
        worstShortfall = shortfall;
        bottleneckAccountId = accountId;
        bottleneckDate = tightestDate ?? deadline;
      }

      // Real affordable target: current saved + spare headroom above floor within window.
      const headroom = Math.max(0, round2(safeSubtract(projectedAccountMin ?? 0, cushion)));
      const savedBase = convert(g.currentAmount ?? 0, g.currency);
      const reducedTarget = round2(safeAdd(savedBase, headroom));
      if (reducedTarget > savedBase + 0.01 && reducedTarget < convert(g.amount, g.currency) - 0.01) {
        tradeoffs.reducedTarget = reducedTarget;
      }
      if (monthsRemaining && tradeoffs.maxMonthly === undefined) {
        tradeoffs.maxMonthly = round2(headroom / monthsRemaining);
      }

      // Real earliest affordable date: scan forward along `simDays` for the first date where
      // the account holds >= remainingFunding + cushion AND stays >= cushion for all subsequent days.
      if (canCheckAccount && simDays.length > 0 && remainingFunding > 0.005) {
        let suffixMin = Infinity;
        let earliestAffordable: string | undefined;
        for (let i = simDays.length - 1; i >= 0; i -= 1) {
          const bal = getBal(i, accountId!, fallbackBal);
          if (bal < suffixMin) suffixMin = bal;
          const after = suffixMin - remainingFunding;
          if (after >= cushion - 0.005) {
            earliestAffordable = simDays[i].date;
          }
        }
        if (earliestAffordable && (!deadline || earliestAffordable > deadline)) {
          tradeoffs.delayDate = earliestAffordable;
        }
      }

      // Check other open liquid accounts for spare cash above the floor that could cover this shortfall.
      if (canCheckAccount && simDays.length > 0) {
        let bestTransfer: GoalTransferHint | undefined;
        const limitDate = deadline && deadline >= todayStr ? deadline : undefined;
        for (const other of liquidAccounts) {
          if (other.id === accountId) continue;
          const otherFallback = round2(convert(other.balance, other.currency));
          let otherMin = Infinity;
          for (const d of simDays) {
            if (limitDate && d.date > limitDate) break;
            const bal = d.byAccount[other.id];
            if (bal === undefined) continue;
            if (bal < otherMin) otherMin = bal;
          }
          if (!Number.isFinite(otherMin)) otherMin = otherFallback;
          const spare = round2(Math.max(0, safeSubtract(otherMin, cushion)));
          if (spare >= 10 && (!bestTransfer || spare > bestTransfer.available)) {
            bestTransfer = {
              fromAccountId: other.id,
              fromAccountName: other.name,
              available: spare,
              coversFull: spare + 0.005 >= shortfall,
            };
          }
        }
        transferHint = bestTransfer;
      }

      reason = fundingKind === 'overdue'
        ? `Overdue. Short by ${shortfall.toFixed(2)} on ${accountName} to cover ${remainingFunding.toFixed(2)} above your buffer.`
        : `Short by ${shortfall.toFixed(2)} on ${accountName}${tightestDate ? ` on ${tightestDate}` : ''}.`;
    } else if (fundingKind === 'overdue') {
      reason = `Overdue — enough cash on ${accountName} to settle now.`;
    } else if (fundingKind === 'lump-sum') {
      reason = `Due soon — covered by projected cash on ${accountName}.`;
    } else if (fundingKind === 'ongoing') {
      reason = proposedMonthly > 0
        ? `Ongoing ${proposedMonthly.toFixed(2)}/mo fits projected cash on ${accountName}.`
        : `No monthly contribution set.`;
    } else {
      reason = `${proposedMonthly.toFixed(2)}/mo fits projected cash on ${accountName}.`;
    }

    if (fundingKind === 'lump-sum' || fundingKind === 'overdue') {
      totalDueSoon = round2(safeAdd(totalDueSoon, remainingFunding));
    }

    items.push({
      goalId: g.id,
      goalName: g.name,
      accountId,
      accountName,
      deadline,
      fundingKind,
      daysUntilDeadline,
      remainingFunding,
      plannedExpenditure,
      currentMonthly,
      proposedMonthly,
      proposedNativeMonthly,
      projectedAccountMin,
      projectedBalanceAtDeadline,
      shortfall,
      tightestDate,
      feasible,
      reason,
      tradeoffs,
      transferHint,
    });
  }

  const totalFundingMonthly = round2(
    items
      .filter(i => i.fundingKind === 'scheduled' || i.fundingKind === 'ongoing')
      .reduce((s, i) => safeAdd(s, i.proposedMonthly), 0),
  );
  const totalScheduledExpenditure = round2(items.reduce((s, i) => safeAdd(s, i.plannedExpenditure), 0));
  const feasibleCount = items.filter(i => i.feasible).length;
  const infeasibleCount = items.length - feasibleCount;

  return {
    strategy,
    sortOrder,
    feasible: infeasibleCount === 0,
    totalFundingMonthly,
    totalDueSoon,
    totalScheduledExpenditure,
    feasibleCount,
    infeasibleCount,
    totalShortfall,
    bottleneckAccountId,
    bottleneckDate,
    items,
  };
}
