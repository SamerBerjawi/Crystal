import type { Account, Currency, FinancialGoal, GoalCategory, GoalFundingSource, GoalKind, GoalMilestone, GoalPriority, GoalProjectionStatus, GoalSourceLink, RecurrenceFrequency, RecurringTransactionOverride } from '../types';
import { advanceRecurrenceDate, parseLocalDate, round2, safeAdd } from '../utils';
import { addDays, iso, parseAmountInput, type Converter } from './scheduleModel';
import type { ForecastDay } from './forecastModel';
import { goalPriorityOf, isVirtualReserveGoal } from './goalReserves';
export { GOAL_KIND_LABELS, GOAL_PRIORITY_LABELS, allocateGoalFundingLegs, goalKindOf, goalLifecycleState, goalPriorityOf, goalReserveAccountId, isVirtualReserveGoal, reallocateGoalReserve, reconcileAccountReserves, releaseGoalReserve } from './goalReserves';
import { contributionDay, firstGoalContributionDate, goalCategoryOf, goalMovements, isActiveGoal } from './goalSchedule';

/*
 * Goals model. A goal is projected from its own saved amount
 * and contributions, never from an account balance (F-05); amounts are converted before they are added (F-06);
 * savings, spending and income are never mixed into one figure (F-07). Unit tested in tests/unit/goalsModel.test.ts.
 */

const DAY_MS = 86400000;

export interface GoalProjectionView {
  /** Projected date it is reached, `YYYY-MM-DD`; undefined when there is no plan to reach it. */
  projectedDate?: string;
  status: GoalProjectionStatus | 'done' | 'no-plan';
  /** Per month needed to be reached by its date (one-time goals with a date in the future). */
  neededMonthly?: number;
  remaining: number;
}

/** Periods per year of a contribution cadence. */
const perYear = (f: RecurrenceFrequency = 'monthly') => (f === 'daily' ? 365 : f === 'weekly' ? 52 : f === 'biweekly' ? 26 : f === 'yearly' ? 1 : 12);

/** When the goal is reached from its saved amount and contributions, and whether that is in time (F-05). */
export const projectGoal = (g: FinancialGoal, today: Date): GoalProjectionView => {
  const remaining = round2(g.amount - (g.currentAmount ?? 0));
  if (g.completed || remaining <= 0.005) return { status: 'done', remaining: Math.max(0, remaining) };
  const todayStr = iso(today);
  let projectedDate: string | undefined;
  const contribution = g.monthlyContribution && g.monthlyContribution > 0 ? g.monthlyContribution : 0;
  if (contribution > 0) {
    const frequency = g.frequency || 'monthly';
    const periods = Math.ceil(remaining / contribution);
    const day = contributionDay(g);
    let d = firstGoalContributionDate(g, today);
    for (let i = 1; i < periods && i < 5000; i++) d = advanceRecurrenceDate(d, frequency, 1, day);
    projectedDate = iso(d);
  }
  let neededMonthly: number | undefined;
  if (g.type === 'one-time' && g.date && g.date > todayStr) {
    const months = Math.max(1, (parseLocalDate(g.date).getTime() - today.getTime()) / (DAY_MS * 30.44));
    neededMonthly = round2(remaining / months);
  }
  if (!projectedDate) return { status: 'no-plan', remaining, neededMonthly };
  const target = g.type === 'one-time' ? g.date : g.endDate;
  if (!target) return { projectedDate, status: 'on-track', remaining, neededMonthly };
  if (projectedDate <= target) return { projectedDate, status: 'on-track', remaining, neededMonthly };
  const late = (parseLocalDate(projectedDate).getTime() - parseLocalDate(target).getTime()) / DAY_MS;
  return { projectedDate, status: late <= 60 ? 'at-risk' : 'off-track', remaining, neededMonthly };
};

export interface GoalNode { goal: FinancialGoal; children: FinancialGoal[] }

/** Top-level goals (buckets with their items) in the user's order, then any not in the order. */
export const goalTree = (goals: FinancialGoal[], order: string[]): GoalNode[] => {
  const top = goals.filter(g => !g.parentId || !goals.some(p => p.id === g.parentId));
  const rank = new Map(order.map((id, i) => [id, i]));
  const sorted = [...top].sort((a, b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9));
  return sorted.map(goal => ({ goal, children: goals.filter(c => c.parentId === goal.id) }));
};

/** `order` with `id` moved one place up or down among the top-level goals. */
export const moveGoal = (tree: GoalNode[], id: string, direction: -1 | 1): string[] => {
  const ids = tree.map(n => n.goal.id);
  const i = ids.indexOf(id);
  const j = i + direction;
  if (i < 0 || j < 0 || j >= ids.length) return ids;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  return ids;
};

export interface Ring { category: GoalCategory; label: string; saved: number; target: number; pct: number; count: number }

/** Savings, spending and income progress (F-07), each in the display currency (F-06). Buckets and done goals left out. */
export const summaryRings = (goals: FinancialGoal[], convert: Converter): Ring[] => {
  const rings: Record<GoalCategory, Ring> = {
    savings: { category: 'savings', label: 'Savings', saved: 0, target: 0, pct: 0, count: 0 },
    expense: { category: 'expense', label: 'Spending', saved: 0, target: 0, pct: 0, count: 0 },
    income: { category: 'income', label: 'Income', saved: 0, target: 0, pct: 0, count: 0 },
  };
  for (const g of goals) {
    if (g.isBucket || g.disabled || g.completed) continue;
    const r = rings[goalCategoryOf(g)];
    r.saved = safeAdd(r.saved, convert(Math.min(g.currentAmount ?? 0, g.amount), g.currency));
    r.target = safeAdd(r.target, convert(g.amount, g.currency));
    r.count += 1;
  }
  return (['savings', 'expense', 'income'] as GoalCategory[]).map(c => {
    const r = rings[c];
    return { ...r, saved: round2(r.saved), target: round2(r.target), pct: r.target > 0 ? Math.min(100, (r.saved / r.target) * 100) : 0 };
  });
};

export interface Coverage { accountId: string; goalsTotal: number; projected: number; byDate: string }

/**
 * Accounts whose savings goals need more than the account is projected to hold on the latest goal date (F-05). Uses
 * the projection when the account is in it, else today's balance.
 */
export const accountCoverage = (
  goals: FinancialGoal[], days: ForecastDay[], todayBalances: Record<string, number>, convert: Converter,
): Coverage[] => {
  const groups = new Map<string, { total: number; latest: string }>();
  for (const g of goals) {
    if (g.isBucket || g.disabled || g.completed || goalCategoryOf(g) !== 'savings') continue;
    const accountId = g.destinationAccountId || g.paymentAccountId;
    if (!accountId) continue;
    const entry = groups.get(accountId) ?? { total: 0, latest: '' };
    entry.total = safeAdd(entry.total, convert(g.amount, g.currency));
    const due = g.type === 'one-time' ? g.date ?? '' : g.endDate ?? '';
    if (due > entry.latest) entry.latest = due;
    groups.set(accountId, entry);
  }
  const out: Coverage[] = [];
  for (const [accountId, { total, latest }] of groups) {
    const day = latest ? [...days].reverse().find(d => d.date <= latest) : days[days.length - 1];
    const projected = day?.byAccount[accountId] ?? todayBalances[accountId];
    if (projected === undefined) continue;
    if (projected + 0.005 < total) out.push({ accountId, goalsTotal: round2(total), projected: round2(projected), byDate: latest || day?.date || '' });
  }
  return out;
};

export interface MonthlyTarget { key: string; label: string; income: number; savings: number; expense: number }
export interface TargetGroup { key: string; label: string; items: MonthlyTarget[] }

const monthName = (ym: string) => parseLocalDate(`${ym}-01`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

const goalEntries = (g: FinancialGoal, today: Date, months: number, overrides?: RecurringTransactionOverride[]) =>
  goalMovements(g, today, new Date(today.getFullYear(), today.getMonth() + months, 0), overrides)
    .filter(item => !item.excluded && item.date >= iso(today))
    .map(item => ({ ym: item.date.slice(0, 7), amount: item.amount, accountId: item.accountId }));

const targetGoals = (goals: FinancialGoal[], activeIds: string[]) => {
  const active = new Set(activeIds);
  const byId = new Map(goals.map(goal => [goal.id, goal]));
  return goals.filter(goal => isActiveGoal(goal, byId, active));
};

const addTo = (t: MonthlyTarget, category: GoalCategory, amount: number) => {
  const field = category === 'income' ? 'income' : category === 'expense' ? 'expense' : 'savings';
  t[field] = round2(t[field] + amount);
};

/**
 * What goals ask of each month for the next `months` months (F9): a dated goal's remainder in its month, a recurring
 * goal's contribution every month. By account or by month, in the display currency.
 */
export const monthlyTargets = (
  goals: FinancialGoal[], activeIds: string[], accountName: (id?: string) => string, today: Date, convert: Converter, by: 'account' | 'month', months = 6, overrides?: RecurringTransactionOverride[],
): MonthlyTarget[] => {
  const map = new Map<string, MonthlyTarget>();
  for (const g of targetGoals(goals, activeIds)) {
    const category = goalCategoryOf(g);
    for (const e of goalEntries(g, today, months, overrides)) {
      const [key, label] = by === 'account' ? [e.accountId || 'none', accountName(e.accountId) || 'No account'] : [e.ym, monthName(e.ym)];
      const t = map.get(key) ?? { key, label, income: 0, savings: 0, expense: 0 };
      addTo(t, category, convert(e.amount, g.currency));
      map.set(key, t);
    }
  }
  return [...map.values()].sort((a, b) => (by === 'month' ? (a.key < b.key ? -1 : 1) : a.label.localeCompare(b.label)));
};

/**
 * The same figures one level deeper: by account, each account's months; by month, each month's accounts. Every cell is
 * one account in one month, so nothing is lost to a total.
 */
export const monthlyTargetGroups = (
  goals: FinancialGoal[], activeIds: string[], accountName: (id?: string) => string, today: Date, convert: Converter, by: 'account' | 'month', months = 12, overrides?: RecurringTransactionOverride[], accountFilter?: string,
): TargetGroup[] => {
  const cells = new Map<string, { account: string; accountLabel: string; ym: string; target: MonthlyTarget }>();
  for (const g of targetGoals(goals, activeIds)) {
    const category = goalCategoryOf(g);
    for (const e of goalEntries(g, today, months, overrides)) {
      if (accountFilter && e.accountId && e.accountId !== accountFilter) continue;
      const account = e.accountId || 'none';
      const accountLabel = accountName(e.accountId) || 'No account';
      const id = `${account}|${e.ym}`;
      const cell = cells.get(id) ?? { account, accountLabel, ym: e.ym, target: { key: id, label: '', income: 0, savings: 0, expense: 0 } };
      addTo(cell.target, category, convert(e.amount, g.currency));
      cells.set(id, cell);
    }
  }
  const groups = new Map<string, TargetGroup>();
  for (const cell of cells.values()) {
    const [groupKey, groupLabel, label] = by === 'account' ? [cell.account, cell.accountLabel, monthName(cell.ym)] : [cell.ym, monthName(cell.ym), cell.accountLabel];
    const group = groups.get(groupKey) ?? { key: groupKey, label: groupLabel, items: [] };
    group.items.push({ ...cell.target, key: `${groupKey}|${by === 'account' ? cell.ym : cell.account}`, label });
    groups.set(groupKey, group);
  }
  const itemOrder = (x: MonthlyTarget, y: MonthlyTarget) => (by === 'account' ? (x.key < y.key ? -1 : 1) : x.label.localeCompare(y.label));
  return [...groups.values()]
    .map(group => ({ ...group, items: group.items.sort(itemOrder) }))
    .sort((x, y) => (by === 'month' ? (x.key < y.key ? -1 : 1) : x.label.localeCompare(y.label)));
};

// ---------------------------------------------------------------------------------------------------------------
// The goal form
// ---------------------------------------------------------------------------------------------------------------

export interface GoalDraft {
  category: GoalCategory | 'bucket';
  goalKind?: GoalKind;
  priority: GoalPriority;
  isVirtualReserve: boolean;
  reserveAccountId: string;
  isEmergencyCushion: boolean;
  fundingSources: GoalFundingSource[];
  milestones: GoalMilestone[];
  sourceLinks: GoalSourceLink[];
  notes: string;
  name: string;
  amount: string;
  saved: string;
  currency: Currency;
  timing: 'by-date' | 'ongoing';
  date: string;
  frequency: RecurrenceFrequency;
  startDate: string;
  contribution: string;
  dayOfMonth: string;
  paymentAccountId: string;
  destinationAccountId: string;
  parentId: string;
}

export const emptyGoalDraft = (currency: Currency, today: Date, parentId = ''): GoalDraft => ({
  category: 'savings', priority: 'protected', isVirtualReserve: false, reserveAccountId: '', isEmergencyCushion: false,
  fundingSources: [], milestones: [], sourceLinks: [], notes: '', name: '', amount: '', saved: '', currency, timing: 'by-date', date: iso(addDays(today, 365)), frequency: 'monthly',
  startDate: iso(today), contribution: '', dayOfMonth: '', paymentAccountId: '', destinationAccountId: '', parentId,
});

export const draftFromGoal = (g: FinancialGoal): GoalDraft => ({
  category: g.isBucket ? 'bucket' : goalCategoryOf(g),
  goalKind: g.goalKind,
  priority: goalPriorityOf(g),
  isVirtualReserve: isVirtualReserveGoal(g),
  reserveAccountId: g.reserveAccountId ?? '',
  isEmergencyCushion: !!g.isEmergencyCushion,
  fundingSources: g.fundingSources ? g.fundingSources.map(s => ({ ...s })) : [],
  milestones: g.milestones ? g.milestones.map(m => ({ ...m })) : [],
  sourceLinks: g.sourceLinks ? g.sourceLinks.map(l => ({ ...l })) : [],
  notes: g.notes ?? '',
  name: g.name,
  amount: g.isBucket ? '' : String(g.amount),
  saved: g.isBucket ? '' : String(g.currentAmount ?? 0),
  currency: g.currency,
  timing: g.type === 'recurring' ? 'ongoing' : 'by-date',
  date: g.date ?? '',
  frequency: g.frequency ?? 'monthly',
  startDate: g.startDate ?? '',
  contribution: g.monthlyContribution ? String(g.monthlyContribution) : '',
  dayOfMonth: g.dueDateOfMonth ? String(g.dueDateOfMonth) : '',
  paymentAccountId: g.paymentAccountId ?? '',
  destinationAccountId: g.destinationAccountId ?? '',
  parentId: g.parentId ?? '',
});

export type GoalPlan = { ok: true; goal: Omit<FinancialGoal, 'id'> & { id?: string } } | { ok: false; error: string };

/** Validates a draft and builds the goal (classic `GoalScenarioModal` rules: a bucket has no amount, no account and no parent). */
export const planGoal = (draft: GoalDraft, existing?: FinancialGoal): GoalPlan => {
  const name = draft.name.trim();
  if (!name) return { ok: false, error: 'Add a name' };
  if (draft.category === 'bucket') {
    if (existing?.bookedContributions?.length) return { ok: false, error: 'Unlink booked contributions before converting this goal to a bucket.' };
    return {
      ok: true,
      goal: {
        ...(existing ?? {}), id: existing?.id, name, type: 'one-time', goalCategory: 'savings', transactionType: 'expense', amount: 0, currentAmount: 0,
        currency: draft.currency, isBucket: true, parentId: undefined, paymentAccountId: undefined, destinationAccountId: undefined,
        date: undefined, frequency: undefined, startDate: undefined, monthlyContribution: undefined, dueDateOfMonth: undefined,
      },
    };
  }
  const amount = round2(parseAmountInput(draft.amount));
  if (!(amount > 0)) return { ok: false, error: 'Enter a target amount' };
  const saved = draft.saved.trim() ? round2(parseAmountInput(draft.saved)) : 0;
  if (Number.isNaN(saved) || saved < 0) return { ok: false, error: 'Saved so far must be zero or more' };
  const attributed = (existing?.bookedContributions ?? []).reduce((total, link) => safeAdd(total, link.manualOverlap), 0);
  if (saved < attributed) return { ok: false, error: 'Unlink the attributed contributions before reducing manual progress below their total.' };

  const contribution = draft.contribution.trim() ? round2(parseAmountInput(draft.contribution)) : undefined;
  if (contribution !== undefined && (Number.isNaN(contribution) || contribution < 0)) return { ok: false, error: 'Check the contribution' };
  const ongoing = draft.timing === 'ongoing';
  if (!ongoing && !draft.date) return { ok: false, error: 'Choose a date' };
  if (ongoing && !contribution) return { ok: false, error: 'An ongoing goal needs a contribution' };
  const day = Number(draft.dayOfMonth);
  const usesDay = ongoing ? draft.frequency === 'monthly' || draft.frequency === 'yearly' : !!contribution;
  const cleanedFunding = draft.fundingSources
    .filter(s => s.accountId && ((s.sharePct ?? 0) > 0 || (s.amount ?? 0) > 0))
    .map(s => ({ accountId: s.accountId, ...(s.sharePct !== undefined ? { sharePct: round2(s.sharePct) } : {}), ...(s.amount !== undefined ? { amount: round2(s.amount) } : {}) }));
  const cleanedMilestones = draft.milestones
    .filter(m => m.name.trim() && m.date && m.amount > 0)
    .map(m => ({ ...m, name: m.name.trim(), amount: round2(m.amount) }));
  const cleanedSourceLinks = draft.sourceLinks.filter(l => l.id && l.kind);
  const nextGoalKind = draft.goalKind
    ?? (cleanedMilestones.length ? 'project' : undefined)
    ?? (draft.isVirtualReserve ? (draft.category === 'expense' ? 'expense-milestone' : 'virtual-reserve') : undefined);
  return {
    ok: true,
    goal: {
      ...(existing ?? {}),
      id: existing?.id,
      name,
      type: ongoing ? 'recurring' : 'one-time',
      goalCategory: draft.category,
      transactionType: draft.category === 'income' ? 'income' : 'expense',
      amount,
      currentAmount: saved,
      currency: draft.currency,
      isBucket: false,
      goalKind: nextGoalKind,
      priority: draft.priority !== 'protected' || existing?.priority ? draft.priority : undefined,
      isVirtualReserve: draft.isVirtualReserve || nextGoalKind === 'virtual-reserve' || undefined,
      reserveAccountId: (draft.isVirtualReserve || nextGoalKind === 'virtual-reserve')
        ? (draft.reserveAccountId || draft.destinationAccountId || draft.paymentAccountId || undefined)
        : undefined,
      isEmergencyCushion: draft.isEmergencyCushion || undefined,
      fundingSources: cleanedFunding.length ? cleanedFunding : undefined,
      milestones: cleanedMilestones.length ? cleanedMilestones : undefined,
      sourceLinks: cleanedSourceLinks.length ? cleanedSourceLinks : undefined,
      notes: draft.notes.trim() || undefined,
      parentId: draft.parentId || undefined,
      paymentAccountId: draft.paymentAccountId || undefined,
      destinationAccountId: draft.category === 'savings' && draft.destinationAccountId ? draft.destinationAccountId : undefined,
      date: ongoing ? undefined : draft.date,
      frequency: ongoing ? draft.frequency : undefined,
      startDate: ongoing ? (draft.startDate || undefined) : undefined,
      monthlyContribution: contribution,
      dueDateOfMonth: usesDay && day >= 1 && day <= 31 ? day : undefined,
    },
  };
};

/** Accounts a goal can pay from or into (open, not debts). */
export const goalAccounts = (accounts: Account[]) => accounts.filter(a => a.status !== 'closed' && !['Credit Card', 'Loan', 'Other Liabilities'].includes(a.type));

// ---------------------------------------------------------------------------------------------------------------
// The Goals page
// ---------------------------------------------------------------------------------------------------------------

export const isGoalDone = (g: Pick<FinancialGoal, 'completed' | 'amount' | 'currentAmount' | 'goalKind' | 'expenseSettledAmount'>) => {
  if (g.completed) return true;
  if (g.goalKind === 'expense-milestone' || g.goalKind === 'project') {
    return g.amount > 0 && (g.expenseSettledAmount ?? 0) >= g.amount;
  }
  return g.amount > 0 && (g.currentAmount ?? 0) >= g.amount;
};

/** A goal shown on a card. A bucket adds up its items, with their latest date and worst status. */
export interface GoalCardView extends GoalProjectionView { target: number; saved: number; pct: number; date?: string; done: boolean }

const worstStatus = (views: GoalProjectionView[]): GoalProjectionView['status'] => {
  const open = views.filter(v => v.status !== 'done');
  if (!views.length) return 'no-plan';
  if (!open.length) return 'done';
  for (const status of ['off-track', 'at-risk', 'no-plan'] as const) if (open.some(v => v.status === status)) return status;
  return 'on-track';
};

export const goalCardView = (goal: FinancialGoal, children: FinancialGoal[], today: Date, convert: Converter = a => a): GoalCardView => {
  if (!goal.isBucket) {
    const view = projectGoal(goal, today);
    const target = round2(convert(goal.amount, goal.currency));
    const saved = round2(convert(goal.currentAmount ?? 0, goal.currency));
    const remaining = round2(convert(view.remaining, goal.currency));
    const neededMonthly = view.neededMonthly !== undefined ? round2(convert(view.neededMonthly, goal.currency)) : undefined;
    return { ...view, target, saved, remaining, neededMonthly, pct: target > 0 ? Math.min(100, (saved / target) * 100) : 0, date: goal.type === 'one-time' ? goal.date : goal.endDate, done: isGoalDone(goal) };
  }
  const views = children.map(child => ({ child, view: projectGoal(child, today) }));
  const target = round2(children.reduce((sum, child) => safeAdd(sum, convert(child.amount, child.currency)), 0));
  const saved = round2(children.reduce((sum, child) => safeAdd(sum, convert(child.currentAmount ?? 0, child.currency)), 0));
  const status = goal.completed ? 'done' : worstStatus(views.map(v => v.view));
  return {
    target,
    saved,
    pct: target > 0 ? Math.min(100, (saved / target) * 100) : 0,
    remaining: Math.max(0, round2(target - saved)),
    status,
    projectedDate: views.map(v => v.view.projectedDate).filter(Boolean).sort().pop(),
    date: children.map(child => child.date).filter(Boolean).sort().pop(),
    neededMonthly: views.some(v => v.view.neededMonthly) ? round2(views.reduce((sum, { child, view }) => sum + (view.neededMonthly ? convert(view.neededMonthly, child.currency) : 0), 0)) : undefined,
    done: status === 'done',
  };
};

export type PlanLine =
  | { kind: 'done' }
  | { kind: 'no-plan'; need?: number; date?: string }
  | { kind: 'late'; date: string }
  | { kind: 'ongoing'; contribution: number; projectedDate?: string }
  | { kind: 'on-pace'; monthly: number; date: string }
  | { kind: 'short'; need: number; contribution: number; date: string; projectedDate?: string };

/** The sentence under a goal: what a month gets you there, or what falls short. */
export const planLine = (goal: FinancialGoal, view: GoalCardView, today: Date, convert: Converter = a => a): PlanLine => {
  if (view.done) return { kind: 'done' };
  const date = view.date;
  const rawContribution = goal.monthlyContribution && goal.monthlyContribution > 0 ? (goal.monthlyContribution * perYear(goal.frequency)) / 12 : 0;
  const contribution = rawContribution > 0 ? round2(convert(rawContribution, goal.currency)) : 0;
  if (date && date < iso(today) && goal.type === 'one-time') return { kind: 'late', date };
  if (!contribution) return { kind: 'no-plan', need: view.neededMonthly, date };
  if (!date) return { kind: 'ongoing', contribution, projectedDate: view.projectedDate };
  if (view.status === 'on-track') return { kind: 'on-pace', monthly: contribution, date };
  const monthsToDate = Math.max(1, (parseLocalDate(date).getTime() - today.getTime()) / (DAY_MS * 30.44));
  return { kind: 'short', need: view.neededMonthly ?? round2(view.remaining / monthsToDate), contribution, date, projectedDate: view.projectedDate };
};

/** What the unfinished goals ask for each month: their contribution, or the amount needed by their date. */
export const monthlyNeed = (goals: FinancialGoal[], today: Date, convert: Converter = a => a) => round2(goals.reduce((total, goal) => {
  if (goal.isBucket || goal.disabled || isGoalDone(goal)) return total;
  if (goal.monthlyContribution && goal.monthlyContribution > 0) {
    return total + convert((goal.monthlyContribution * perYear(goal.frequency)) / 12, goal.currency);
  }
  const needed = projectGoal(goal, today).neededMonthly ?? 0;
  return total + convert(needed, goal.currency);
}, 0));

/** The goals to save when one is ticked: a bucket's items follow it, and a bucket follows its last item. */
export const completionChanges = (goal: FinancialGoal, goals: FinancialGoal[]): FinancialGoal[] => {
  const next = !isGoalDone(goal);
  if (goal.isBucket) return [goal, ...goals.filter(item => item.parentId === goal.id)].map(item => ({ ...item, completed: next }));
  const changes = [{ ...goal, completed: next }];
  const parent = goal.parentId ? goals.find(item => item.id === goal.parentId) : undefined;
  if (parent) {
    const othersDone = goals.filter(item => item.parentId === parent.id && item.id !== goal.id).every(isGoalDone);
    if (next && othersDone) changes.push({ ...parent, completed: true });
    else if (!next) changes.push({ ...parent, completed: false });
  }
  return changes;
};
