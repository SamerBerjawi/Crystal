import type { Currency, FinancialGoal, GoalMilestone, GoalSourceLink, RecurrenceFrequency, RecurringTransactionOverride } from '../types';
import { advanceRecurrenceDate, parseLocalDate, round2 } from '../utils';
import { addDays, iso } from './scheduleModel';

export const isActiveGoal = (g: FinancialGoal, goalsById: Map<string, FinancialGoal>, activeIds: Set<string>) => {
  if (g.isBucket || g.disabled || g.completed) return false;
  if (!activeIds.has(g.id)) return false;
  const visited = new Set([g.id]);
  let parentId = g.parentId;
  while (parentId) {
    if (visited.has(parentId)) return false;
    visited.add(parentId);
    const parent = goalsById.get(parentId);
    if (!parent) break;
    if (parent.disabled || parent.completed || !activeIds.has(parent.id)) return false;
    parentId = parent.parentId;
  }
  return true;
};

export const goalCategoryOf = (g: FinancialGoal) => g.goalCategory || (g.transactionType === 'income' ? 'income' : 'savings');

type GoalMovementKind = 'contribution' | 'target' | 'milestone';

export interface GoalMovement {
  id: string;
  sourceId: string;
  originalDate: string;
  sourceDate: string;
  sourceAmount: number;
  date: string;
  amount: number;
  currency?: Currency;
  accountId?: string;
  kind: GoalMovementKind;
  milestoneId?: string;
  milestoneName?: string;
  milestoneKind?: GoalMilestone['kind'];
  override?: RecurringTransactionOverride;
  excluded: boolean;
}

export const goalOccurrenceSource = (goalId: string, kind: string) => `goal:${encodeURIComponent(goalId)}:${kind}`;
// A target or milestone has one identity; its lookup key survives edits to source due date.
const goalOccurrenceDate = (kind: GoalMovementKind, date: string) => (kind === 'target' || kind === 'milestone') ? '1970-01-01' : date;
export const sourceLinkKey = (link: Pick<GoalSourceLink, 'kind' | 'id'>) => `${link.kind}:${link.id}`;
const calendarDay = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000;
export const contributionDay = (g: Pick<FinancialGoal, 'frequency' | 'dueDateOfMonth' | 'startDate'>) =>
  g.dueDateOfMonth || (g.frequency === 'yearly' && g.startDate ? parseLocalDate(g.startDate).getDate() : 1);

/**
 * Shared first contribution date for a goal on or after `today` (AUD-010).
 * Used by both `goalMovements()` (Forecast) and `projectGoal()` (Goals) so both modules agree on cadence dates.
 */
export const firstGoalContributionDate = (g: Pick<FinancialGoal, 'frequency' | 'dueDateOfMonth' | 'startDate'>, today: Date): Date => {
  const todayStr = iso(today);
  const frequency: RecurrenceFrequency = g.frequency || 'monthly';
  const day = contributionDay(g);
  const anchor = g.startDate ? parseLocalDate(g.startDate) : today;
  const startFrom = iso(anchor) > todayStr ? anchor : today;
  let next = startFrom;
  if (frequency === 'weekly' || frequency === 'biweekly') {
    const interval = frequency === 'weekly' ? 7 : 14;
    const steps = Math.ceil((calendarDay(startFrom) - calendarDay(anchor)) / interval);
    next = addDays(anchor, steps * interval);
  }
  if (frequency === 'monthly' || frequency === 'yearly') {
    const month = frequency === 'yearly' ? anchor.getMonth() : startFrom.getMonth();
    const year = startFrom.getFullYear();
    next = new Date(year, month, Math.min(day, new Date(year, month + 1, 0).getDate()));
    if (iso(next) < iso(startFrom)) next = advanceRecurrenceDate(next, frequency, 1, day);
  }
  return next;
};

/**
 * When a goal moves money between today and `end` (E-03, F-10, AUD-010): contributions at the goal's cadence until it is
 * reached or its date, then (one-time goals) what is still missing on the date. Amounts in the goal's currency.
 */
export const goalMovements = (
  g: FinancialGoal,
  today: Date,
  end: Date,
  overrides: readonly RecurringTransactionOverride[] = [],
  scheduledLinkKeys?: ReadonlySet<string>,
): GoalMovement[] => {
  const todayStr = iso(today);
  const endStr = iso(end);
  if (g.isBucket || g.completed || g.disabled) return [];
  if (scheduledLinkKeys?.size && g.sourceLinks?.some(link => scheduledLinkKeys.has(sourceLinkKey(link)))) {
    return [];
  }
  const hasTransferDest = !!(g.destinationAccountId && g.paymentAccountId && g.destinationAccountId !== g.paymentAccountId);
  // Pure virtual account reservations earmark cash via `reservedCash` without creating bank withdrawals.
  if (g.goalKind === 'virtual-reserve' && !hasTransferDest) return [];
  const prefix = `goal:${encodeURIComponent(g.id)}:`;
  const relevant = overrides.filter(override => override.recurringTransactionId.startsWith(prefix));
  const byKey = new Map(relevant.map(override => [`${override.recurringTransactionId}|${override.originalDate}`, override]));

  // Project goals with explicit dated milestones use each unpaid milestone directly (without double-counting linked bills/trips).
  if (g.milestones?.length) {
    const milestoneMovements: GoalMovement[] = [];
    for (const m of g.milestones) {
      if (m.paid || m.amount <= 0.005) continue;
      if (m.sourceLink && scheduledLinkKeys?.has(sourceLinkKey(m.sourceLink))) continue;
      const sourceId = goalOccurrenceSource(g.id, `milestone:${encodeURIComponent(m.id)}`);
      const originalDate = '1970-01-01';
      const id = `${sourceId}|${originalDate}`;
      const override = byKey.get(id);
      const date = override?.date ?? m.date;
      const amount = override?.amount ?? round2(m.amount);
      if (date > endStr) continue;
      milestoneMovements.push({
        id,
        sourceId,
        originalDate,
        sourceDate: m.date,
        sourceAmount: round2(m.amount),
        date,
        amount,
        currency: m.currency ?? g.currency,
        accountId: override?.accountId ?? m.accountId ?? g.paymentAccountId,
        kind: 'milestone',
        milestoneId: m.id,
        milestoneName: m.name,
        milestoneKind: m.kind,
        override,
        excluded: !!(override?.suppressed || override?.isSkipped || override?.manualResolution || amount <= 0.005),
      });
    }
    return milestoneMovements.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  }

  const reservedExpense = !!g.isVirtualReserve && (g.goalKind === 'expense-milestone' || g.goalCategory === 'expense') && !hasTransferDest;
  let remaining = reservedExpense
    ? round2(Math.max(0, g.amount - Math.max(0, g.expenseSettledAmount ?? 0)))
    : round2(g.amount - (g.currentAmount ?? 0));
  if (remaining <= 0.005) return [];
  const out: GoalMovement[] = [];
  const contributionId = goalOccurrenceSource(g.id, 'contribution');
  const add = (sourceDate: string, sourceAmount: number, kind: GoalMovementKind) => {
    const sourceId = goalOccurrenceSource(g.id, kind);
    const originalDate = goalOccurrenceDate(kind, sourceDate);
    const id = `${sourceId}|${originalDate}`;
    const override = byKey.get(id);
    const date = override?.date ?? sourceDate;
    const amount = override?.amount ?? sourceAmount;
    if (date > endStr) return;
    out.push({ id, sourceId, originalDate, sourceDate, sourceAmount, date, amount, currency: g.currency, kind, override,
      accountId: override?.accountId ?? g.paymentAccountId,
      excluded: !!(override?.suppressed || override?.isSkipped || override?.manualResolution || amount <= 0.005),
    });
  };
  const contribution = g.monthlyContribution && g.monthlyContribution > 0 ? g.monthlyContribution : 0;
  const stopStr = (g.type === 'one-time' ? g.date : g.endDate) || '9999-12-31';
  if (!reservedExpense && contribution > 0) {
    const frequency = g.frequency || 'monthly';
    const day = contributionDay(g);
    // Historical slots are included only when the user explicitly saved an override for that slot.
    const datedOverrides = relevant.filter(item => item.recurringTransactionId === contributionId);
    for (const override of datedOverrides.sort((a, b) => a.originalDate.localeCompare(b.originalDate))) {
      if (override.originalDate >= todayStr || override.originalDate > stopStr || remaining <= 0.005) continue;
      if (iso(firstGoalContributionDate(g, parseLocalDate(override.originalDate))) !== override.originalDate) continue;
      const amount = round2(Math.min(contribution, remaining));
      add(override.originalDate, amount, 'contribution');
      if (override.date && !override.suppressed && !override.isSkipped && !override.manualResolution) {
        remaining = round2(remaining - amount);
      }
    }
    const lastSourceDate = datedOverrides.reduce((last, override) =>
      override.date && override.date <= endStr && override.originalDate > last ? override.originalDate : last, endStr);
    let next = firstGoalContributionDate(g, today);
    let guard = 0;
    while (remaining > 0.005 && guard++ < 2000) {
      const date = iso(next);
      if (date > lastSourceDate || date > stopStr) break;
      const amount = round2(Math.min(contribution, remaining));
      add(date, amount, 'contribution');
      remaining = round2(remaining - amount);
      next = advanceRecurrenceDate(next, frequency, 1, day);
    }
  }
  if (g.type === 'one-time' && g.date && remaining > 0.005) add(g.date, remaining, 'target');
  return out;
};
