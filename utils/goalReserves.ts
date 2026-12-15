import type { Account, Currency, FinancialGoal, GoalKind, GoalPriority, Transaction } from '../types';
import { round2, safeAdd } from '../utils';
import { collectReversedTransactionIds, collectSplitParentIds, isRestatedForBalance } from './balanceEngine';
import { isActiveGoal } from './goalSchedule';

export type ReserveCushionPolicy = 'stack' | 'overlap';

export const GOAL_KIND_LABELS: Record<GoalKind, string> = {
  'virtual-reserve': 'Virtual reserve',
  transfer: 'Account transfer',
  'expense-milestone': 'Expense milestone',
  'expected-income': 'Expected income',
  investment: 'Investment contribution',
  'debt-reduction': 'Debt reduction',
  ongoing: 'Ongoing objective',
  project: 'Project goal',
};

export const GOAL_PRIORITY_RANK: Record<GoalPriority, number> = {
  mandatory: 0,
  protected: 1,
  flexible: 2,
};

export const GOAL_PRIORITY_LABELS: Record<GoalPriority, string> = {
  mandatory: 'Mandatory',
  protected: 'Protected',
  flexible: 'Flexible',
};

export const goalPriorityOf = (goal: Pick<FinancialGoal, 'priority'>): GoalPriority => goal.priority ?? 'protected';

/**
 * Explicit Goal 3.0 lifecycle classification with lossless fallback for legacy records (P4-01).
 * Never mutates saved fields or reinterprets saved savings as spent.
 */
export function goalKindOf(goal: FinancialGoal, accounts?: readonly Account[]): GoalKind {
  if (goal.goalKind) return goal.goalKind;
  if (goal.milestones?.length) return 'project';
  if (goal.goalCategory === 'income' || goal.transactionType === 'income') return 'expected-income';
  if (goal.goalCategory === 'expense') return 'expense-milestone';
  if (goal.isVirtualReserve) return 'virtual-reserve';
  const dest = goal.destinationAccountId ? accounts?.find(a => a.id === goal.destinationAccountId) : undefined;
  if (dest?.type === 'Investment') return 'investment';
  if (dest && (dest.type === 'Loan' || dest.type === 'Credit Card' || dest.type === 'Other Liabilities')) return 'debt-reduction';
  if (goal.destinationAccountId && goal.paymentAccountId && goal.destinationAccountId !== goal.paymentAccountId) return 'transfer';
  if (goal.type === 'recurring') return 'ongoing';
  return 'transfer';
}

export const isVirtualReserveGoal = (goal: Pick<FinancialGoal, 'goalKind' | 'isVirtualReserve' | 'isBucket'>): boolean =>
  !goal.isBucket && (goal.goalKind === 'virtual-reserve' || goal.isVirtualReserve === true);

export const goalReserveAccountId = (goal: Pick<FinancialGoal, 'goalKind' | 'isVirtualReserve' | 'reserveAccountId' | 'destinationAccountId' | 'paymentAccountId' | 'isBucket'>): string | undefined => {
  if (!isVirtualReserveGoal(goal)) return undefined;
  return goal.reserveAccountId || goal.destinationAccountId || goal.paymentAccountId;
};

/** Validated expense settlements against a reserved expense goal (prevents double counting, A52). */
export function validatedGoalExpenseTransactions(
  goal: Pick<FinancialGoal, 'expenseTransactionIds' | 'currency'>,
  transactions: readonly Transaction[],
  todayStr: string,
): Transaction[] {
  const ids = goal.expenseTransactionIds ?? [];
  if (!ids.length) return [];
  const wanted = new Set(ids);
  const splitParents = collectSplitParentIds(transactions);
  const reversed = collectReversedTransactionIds(transactions);
  const seen = new Set<string>();
  const out: Transaction[] = [];
  for (const tx of transactions) {
    if (!wanted.has(tx.id) || seen.has(tx.id)) continue;
    seen.add(tx.id);
    if (tx.date.slice(0, 10) > todayStr) continue;
    if (isRestatedForBalance(tx, splitParents) || reversed.has(tx.id)) continue;
    if (tx.transferId || tx.isBalanceAdjustment || tx.isMarketAdjustment) continue;
    if (tx.type !== 'expense' || tx.amount >= 0) continue;
    if (tx.currency && goal.currency && tx.currency !== goal.currency) continue;
    out.push(tx);
  }
  return out;
}

export function goalSpentAmount(
  goal: Pick<FinancialGoal, 'expenseTransactionIds' | 'expenseSettledAmount' | 'currency'>,
  transactions: readonly Transaction[] = [],
  todayStr = '9999-12-31',
): number {
  const linked = validatedGoalExpenseTransactions(goal, transactions, todayStr)
    .reduce((sum, tx) => safeAdd(sum, Math.abs(tx.amount)), 0);
  const manual = Math.max(0, goal.expenseSettledAmount ?? 0);
  return round2(Math.max(linked, manual));
}

export interface GoalLifecycleState {
  kind: GoalKind;
  priority: GoalPriority;
  fundingStatus: 'unfunded' | 'partial' | 'funded';
  expenseStatus: 'not-applicable' | 'unpaid' | 'partial' | 'settled';
  fundedAmount: number;
  targetAmount: number;
  spentAmount: number;
  /** Remaining unspent virtual reserve held in cash (native goal currency). */
  reservedRemaining: number;
  outstandingExpense: number;
  /** True only when both funding and any explicit expense commitment are complete. */
  isSettledComplete: boolean;
}

export function goalLifecycleState(
  goal: FinancialGoal,
  accounts?: readonly Account[],
  transactions: readonly Transaction[] = [],
  todayStr = '9999-12-31',
): GoalLifecycleState {
  const kind = goalKindOf(goal, accounts);
  const priority = goalPriorityOf(goal);
  const targetAmount = Math.max(0, round2(goal.amount));
  const fundedAmount = Math.max(0, round2(goal.currentAmount ?? 0));
  const spentAmount = goalSpentAmount(goal, transactions, todayStr);
  const fundingStatus: GoalLifecycleState['fundingStatus'] =
    targetAmount <= 0 || fundedAmount + 0.005 >= targetAmount
      ? 'funded'
      : fundedAmount > 0.005
        ? 'partial'
        : 'unfunded';

  const hasExpenseCommitment = kind === 'expense-milestone' || kind === 'project' || goal.goalCategory === 'expense';
  const outstandingExpense = hasExpenseCommitment ? round2(Math.max(0, targetAmount - spentAmount)) : 0;
  const expenseStatus: GoalLifecycleState['expenseStatus'] = !hasExpenseCommitment
    ? 'not-applicable'
    : outstandingExpense <= 0.005
      ? 'settled'
      : spentAmount > 0.005
        ? 'partial'
        : 'unpaid';

  const reservedBase = isVirtualReserveGoal(goal) ? Math.min(targetAmount || fundedAmount, fundedAmount) : 0;
  const reservedRemaining = round2(Math.max(0, reservedBase - spentAmount));
  const isSettledComplete = !!goal.completed || (
    hasExpenseCommitment
      ? expenseStatus === 'settled' && fundingStatus === 'funded'
      : fundingStatus === 'funded'
  );

  return {
    kind,
    priority,
    fundingStatus,
    expenseStatus,
    fundedAmount,
    targetAmount,
    spentAmount,
    reservedRemaining,
    outstandingExpense,
    isSettledComplete,
  };
}

export interface GoalReserveAllocation {
  goalId: string;
  goalName: string;
  accountId: string;
  priority: GoalPriority;
  requested: number;
  allocated: number;
  shortfall: number;
  spentReleased: number;
  isEmergencyCushion: boolean;
}

export interface AccountReserveSummary {
  accountId: string;
  accountName: string;
  cashBalance: number;
  requested: number;
  allocated: number;
  overAllocatedBy: number;
  discretionary: number;
  allocations: GoalReserveAllocation[];
}

export interface ReserveReconciliationResult {
  totalRequested: number;
  totalAllocated: number;
  totalOverAllocated: number;
  totalDiscretionary: number;
  byAccount: AccountReserveSummary[];
  byGoal: Map<string, GoalReserveAllocation>;
  underfundedGoals: GoalReserveAllocation[];
  cushionOverlap: {
    policy: ReserveCushionPolicy;
    globalCushion: number;
    emergencyGoalIds: string[];
    emergencyReserveTotal: number;
    overlapAmount: number;
    effectiveProtectedCash: number;
  };
}

/**
 * Allocates virtual sinking-fund reservations against open cash accounts by priority without altering
 * bank balances, detects over-allocation across competing goals (A53), consumes released expenses once (A52),
 * and calculates global/emergency cushion stacking or overlap (P4-03).
 */
export function reconcileAccountReserves(params: {
  goals: readonly FinancialGoal[];
  activeGoalIds?: readonly string[];
  accounts: readonly Account[];
  todayBalances: Record<string, number>;
  convert: (amount: number, currency: Currency) => number;
  goalOrder?: readonly string[];
  globalCushion?: number;
  cushionPolicy?: ReserveCushionPolicy;
  transactions?: readonly Transaction[];
  todayStr?: string;
}): ReserveReconciliationResult {
  const {
    goals,
    activeGoalIds,
    accounts,
    todayBalances,
    convert,
    goalOrder = [],
    globalCushion = 0,
    cushionPolicy = 'stack',
    transactions = [],
    todayStr = '9999-12-31',
  } = params;

  const activeSet = new Set(activeGoalIds ?? goals.map(g => g.id));
  const byId = new Map(goals.map(g => [g.id, g]));
  const orderRank = new Map(goalOrder.map((id, i) => [id, i]));
  const accountMap = new Map(accounts.map(a => [a.id, a]));

  const candidateGoals = goals
    .filter(g => isVirtualReserveGoal(g) && !g.completed && !g.disabled && isActiveGoal(g, byId, activeSet))
    .map(g => ({
      goal: g,
      lifecycle: goalLifecycleState(g, accounts, transactions, todayStr),
      accountId: goalReserveAccountId(g),
      priority: goalPriorityOf(g),
    }))
    .filter((entry): entry is typeof entry & { accountId: string } => !!entry.accountId && entry.lifecycle.reservedRemaining > 0.005)
    .sort((a, b) => {
      const pDiff = GOAL_PRIORITY_RANK[a.priority] - GOAL_PRIORITY_RANK[b.priority];
      if (pDiff !== 0) return pDiff;
      const rDiff = (orderRank.get(a.goal.id) ?? 1e9) - (orderRank.get(b.goal.id) ?? 1e9);
      if (rDiff !== 0) return rDiff;
      return (a.goal.date || '9999-12-31').localeCompare(b.goal.date || '9999-12-31') || a.goal.id.localeCompare(b.goal.id);
    });

  const remainingByAccount = new Map<string, number>();
  const summaryByAccount = new Map<string, AccountReserveSummary>();

  for (const acc of accounts) {
    if (acc.status === 'closed' || (acc.type !== 'Checking' && acc.type !== 'Savings')) continue;
    const cash = round2(todayBalances[acc.id] ?? convert(acc.balance, acc.currency));
    remainingByAccount.set(acc.id, Math.max(0, cash));
    summaryByAccount.set(acc.id, {
      accountId: acc.id,
      accountName: acc.name,
      cashBalance: cash,
      requested: 0,
      allocated: 0,
      overAllocatedBy: 0,
      discretionary: cash,
      allocations: [],
    });
  }

  const byGoal = new Map<string, GoalReserveAllocation>();
  const underfundedGoals: GoalReserveAllocation[] = [];

  for (const { goal, lifecycle, accountId, priority } of candidateGoals) {
    const requested = round2(convert(lifecycle.reservedRemaining, goal.currency));
    const spentReleased = round2(convert(lifecycle.spentAmount, goal.currency));
    const isEmergencyCushion = !!goal.isEmergencyCushion || /\bemergency\b/i.test(goal.name);
    const available = remainingByAccount.get(accountId) ?? 0;
    const allocated = round2(Math.min(available, requested));
    const shortfall = round2(Math.max(0, requested - allocated));
    remainingByAccount.set(accountId, round2(Math.max(0, available - allocated)));

    const alloc: GoalReserveAllocation = {
      goalId: goal.id,
      goalName: goal.name,
      accountId,
      priority,
      requested,
      allocated,
      shortfall,
      spentReleased,
      isEmergencyCushion,
    };
    byGoal.set(goal.id, alloc);
    if (shortfall > 0.005) underfundedGoals.push(alloc);

    const acc = accountMap.get(accountId);
    const existing = summaryByAccount.get(accountId) ?? {
      accountId,
      accountName: acc?.name ?? 'Account',
      cashBalance: round2(todayBalances[accountId] ?? (acc ? convert(acc.balance, acc.currency) : 0)),
      requested: 0,
      allocated: 0,
      overAllocatedBy: 0,
      discretionary: 0,
      allocations: [],
    };
    existing.requested = round2(safeAdd(existing.requested, requested));
    existing.allocated = round2(safeAdd(existing.allocated, allocated));
    existing.overAllocatedBy = round2(Math.max(0, existing.requested - Math.max(0, existing.cashBalance)));
    existing.discretionary = round2(safeAdd(existing.cashBalance, -existing.allocated));
    existing.allocations.push(alloc);
    summaryByAccount.set(accountId, existing);
  }

  const byAccount = [...summaryByAccount.values()].filter(row => row.requested > 0.005 || row.cashBalance !== 0);
  const totalRequested = round2(byAccount.reduce((s, r) => safeAdd(s, r.requested), 0));
  const totalAllocated = round2(byAccount.reduce((s, r) => safeAdd(s, r.allocated), 0));
  const totalOverAllocated = round2(byAccount.reduce((s, r) => safeAdd(s, r.overAllocatedBy), 0));
  const totalCash = round2(byAccount.reduce((s, r) => safeAdd(s, r.cashBalance), 0));
  const totalDiscretionary = round2(safeAdd(totalCash, -totalAllocated));

  const emergencyGoals = [...byGoal.values()].filter(a => a.isEmergencyCushion);
  const emergencyReserveTotal = round2(emergencyGoals.reduce((s, a) => safeAdd(s, a.allocated), 0));
  const cushion = Math.max(0, round2(globalCushion));
  const overlapAmount = cushionPolicy === 'overlap'
    ? round2(Math.min(cushion, emergencyReserveTotal))
    : 0;
  const effectiveProtectedCash = round2(
    Math.max(0, safeAdd(safeAdd(cushion, totalAllocated), -overlapAmount)),
  );

  return {
    totalRequested,
    totalAllocated,
    totalOverAllocated,
    totalDiscretionary,
    byAccount,
    byGoal,
    underfundedGoals,
    cushionOverlap: {
      policy: cushionPolicy,
      globalCushion: cushion,
      emergencyGoalIds: emergencyGoals.map(g => g.goalId),
      emergencyReserveTotal,
      overlapAmount,
      effectiveProtectedCash,
    },
  };
}

/** Releases a virtual reservation back into discretionary cash without altering any bank balance or ledger transaction. */
export function releaseGoalReserve(goal: FinancialGoal, releaseAmount?: number): FinancialGoal {
  const current = Math.max(0, goal.currentAmount ?? 0);
  const delta = releaseAmount === undefined ? current : Math.max(0, Math.min(current, round2(releaseAmount)));
  const remaining = round2(Math.max(0, current - delta));
  return {
    ...goal,
    currentAmount: remaining,
    ...(releaseAmount === undefined ? { isVirtualReserve: false } : {}),
  };
}

/** Reallocates virtual reserved funds from one goal to another on the same cash pool without creating a ledger transfer. */
export function reallocateGoalReserve(
  fromGoal: FinancialGoal,
  toGoal: FinancialGoal,
  amount: number,
): { from: FinancialGoal; to: FinancialGoal; moved: number } {
  const available = Math.max(0, fromGoal.currentAmount ?? 0);
  const moved = round2(Math.max(0, Math.min(available, amount)));
  if (moved <= 0) return { from: fromGoal, to: toGoal, moved: 0 };
  return {
    from: { ...fromGoal, currentAmount: round2(available - moved) },
    to: {
      ...toGoal,
      currentAmount: round2(safeAdd(toGoal.currentAmount ?? 0, moved)),
      isVirtualReserve: toGoal.isVirtualReserve ?? (toGoal.goalKind === 'virtual-reserve' || true),
    },
    moved,
  };
}

/** Splits a contribution amount across configured funding sources while preserving exact total sum (P4-03). */
export function allocateGoalFundingLegs(
  goal: Pick<FinancialGoal, 'fundingSources' | 'paymentAccountId'>,
  amount: number,
): { accountId: string | undefined; amount: number }[] {
  const total = round2(Math.abs(amount));
  if (total <= 0) return [];
  const sources = (goal.fundingSources ?? []).filter(s => s.accountId);
  if (!sources.length) return [{ accountId: goal.paymentAccountId, amount: total }];

  const hasFixed = sources.some(s => (s.amount ?? 0) > 0);
  if (hasFixed) {
    const out: { accountId: string | undefined; amount: number }[] = [];
    let left = total;
    sources.forEach((s, index) => {
      const share = index === sources.length - 1
        ? round2(Math.max(0, left))
        : round2(Math.min(left, Math.max(0, s.amount ?? 0)));
      left = round2(Math.max(0, left - share));
      if (share > 0.005) out.push({ accountId: s.accountId, amount: share });
    });
    if (left > 0.005 && out.length > 0) {
      out[0].amount = round2(out[0].amount + left);
    }
    return out.length ? out : [{ accountId: goal.paymentAccountId, amount: total }];
  }

  const weightSum = sources.reduce((sum, s) => sum + Math.max(0, s.sharePct ?? 0), 0);
  if (weightSum <= 0) {
    const each = round2(total / sources.length);
    return sources.map((s, idx) => ({
      accountId: s.accountId,
      amount: idx === sources.length - 1 ? round2(total - each * (sources.length - 1)) : each,
    }));
  }
  const out: { accountId: string | undefined; amount: number }[] = [];
  let allocated = 0;
  sources.forEach((s, idx) => {
    const portion = idx === sources.length - 1
      ? round2(Math.max(0, total - allocated))
      : round2((total * Math.max(0, s.sharePct ?? 0)) / weightSum);
    allocated = round2(allocated + portion);
    if (portion > 0.005) out.push({ accountId: s.accountId, amount: portion });
  });
  return out;
}
