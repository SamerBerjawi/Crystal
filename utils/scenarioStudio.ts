import { getMainCurrency, parseLocalDate, round2, safeAdd } from '../utils';
import type {
  Account,
  BillPayment,
  Category,
  Currency,
  FinancialGoal,
  ForecastScenario,
  ForecastScenarioAssumptions,
  ForecastScenarioChange,
  ForecastScenarioChangeKind,
  Invoice,
  LoanPaymentOverrides,
  RecurringTransaction,
  RecurringTransactionOverride,
  Transaction,
} from '../types';
import {
  forecastFromData,
  forecastRateGaps,
  isForecastCashAccount,
  lowestPoint,
  NO_ASSUMPTIONS,
  type Assumptions,
  type ForecastData,
  type Projection,
} from './forecastModel';
import type { ReserveCushionPolicy } from './goalReserves';
import { addDays, buildOccurrences, iso, type Converter } from './scheduleModel';
import { isSpendingAllowance } from './spendingAllowances';

export const DEFAULT_SCENARIO_ASSUMPTIONS: ForecastScenarioAssumptions = {
  incomeChange: 0,
  marketReturn: 0,
  inflation: 0,
  excludeConditionalIncome: false,
  excludeSpendingAllowances: false,
  allowanceChange: 0,
  creditedInterestOnly: false,
  fxShockPct: 0,
  incomeDelayDays: 0,
  extraMonthlyDebtCost: 0,
};

function fnv1aHex(str: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/**
 * Computes a deterministic fingerprint of the current planning baseline (A73).
 * Any change to accounts, recurring series, overrides, bills, goals, active goals, or FX rates updates this revision.
 */
export function computeScenarioBaselineRevision(params: {
  accounts: readonly Account[];
  recurringTransactions: readonly RecurringTransaction[];
  recurringTransactionOverrides: readonly RecurringTransactionOverride[];
  billsAndPayments: readonly BillPayment[];
  financialGoals: readonly FinancialGoal[];
  activeGoalIds: readonly string[];
  rates?: Record<string, number>;
}): string {
  const accSig = params.accounts
    .filter(a => a.status !== 'closed')
    .map(a => `${a.id}:${round2(a.balance)}:${a.currency}`)
    .sort()
    .join('|');
  const recSig = params.recurringTransactions
    .map(r => `${r.id}:${round2(r.amount)}:${r.nextDueDate}:${r.pausedAt ?? ''}:${r.isSkipped ? '1' : '0'}`)
    .sort()
    .join('|');
  const ovSig = params.recurringTransactionOverrides
    .map(o => `${o.recurringTransactionId}:${o.originalDate}:${o.amount ?? ''}:${o.date ?? ''}:${o.revision ?? 0}`)
    .sort()
    .join('|');
  const billSig = params.billsAndPayments
    .map(b => `${b.id}:${round2(b.amount)}:${b.dueDate}:${b.status}`)
    .sort()
    .join('|');
  const goalSig = `${params.financialGoals.map(g => `${g.id}:${round2(g.amount)}:${g.date ?? ''}:${g.disabled ? '1' : '0'}`).sort().join('|')}#${[...params.activeGoalIds].sort().join(',')}`;
  const rateSig = params.rates ? Object.entries(params.rates).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('|') : '';
  return `rev-${fnv1aHex([accSig, recSig, ovSig, billSig, goalSig, rateSig].join('::'))}`;
}

export function normalizeScenarioAssumptions(input?: Partial<ForecastScenarioAssumptions>): ForecastScenarioAssumptions {
  return {
    ...DEFAULT_SCENARIO_ASSUMPTIONS,
    ...(input ?? {}),
  };
}

/** Converts scenario assumptions to core forecastModel Assumptions (keeping core engine untouched). */
export function toCoreAssumptions(a: ForecastScenarioAssumptions): Assumptions {
  return {
    incomeChange: a.incomeChange || 0,
    excludeConditionalIncome: !!a.excludeConditionalIncome,
    excludeSpendingAllowances: !!a.excludeSpendingAllowances,
    allowanceChange: a.allowanceChange || 0,
    marketReturn: a.marketReturn || 0,
    inflation: a.inflation || 0,
    creditedInterestOnly: !!a.creditedInterestOnly,
  };
}

function buildShockedConverter(baseConvert: Converter, fxShockPct = 0): Converter {
  if (!fxShockPct || Math.abs(fxShockPct) < 0.005) return baseConvert;
  const main = getMainCurrency();
  const factor = 1 + fxShockPct / 100;
  const shocked = ((amount: number, currency: Currency) => {
    const converted = baseConvert(amount, currency);
    if (currency === main) return converted;
    return round2(converted * factor);
  }) as Converter;
  if (baseConvert.rateBasis) shocked.rateBasis = baseConvert.rateBasis;
  return shocked;
}

export interface EvaluateScenarioInput {
  data: ForecastData;
  selectedAccounts: Account[];
  goals: FinancialGoal[];
  activeGoalIds: string[];
  today: Date;
  end: Date;
  convert: Converter;
  scenario: Pick<ForecastScenario, 'id' | 'assumptions' | 'changes' | 'suppressDebtAccountIds'>;
  goalOrder?: readonly string[];
  globalCushion?: number;
  cushionPolicy?: ReserveCushionPolicy;
}

/**
 * Pure, isolated scenario evaluation over the canonical `forecastFromData` engine (P5-05, P5-08, A72).
 * Never mutates stored records or booked transactions.
 */
export function evaluateScenarioProjection(input: EvaluateScenarioInput): Projection {
  const {
    data,
    selectedAccounts,
    goals,
    activeGoalIds,
    today,
    end,
    convert,
    scenario,
    goalOrder,
    globalCushion,
    cushionPolicy,
  } = input;

  const todayStr = iso(today);
  const a = normalizeScenarioAssumptions(scenario.assumptions);
  const fallbackAccId =
    selectedAccounts.find(acc => acc.status !== 'closed' && isForecastCashAccount(acc))?.id
    ?? selectedAccounts[0]?.id
    ?? data.accounts.find(acc => acc.status !== 'closed' && isForecastCashAccount(acc))?.id
    ?? data.accounts[0]?.id
    ?? '';
  const mainCurrency = getMainCurrency() as Currency;

  let nextRecurring = data.recurring.map(r => ({ ...r }));
  let nextOverrides = data.overrides.map(o => ({ ...o }));
  let nextBills = data.bills.map(b => ({ ...b }));
  let nextActiveGoalIds = [...activeGoalIds];

  // Global income receipt delay shock (P5-08 / A69)
  const delayDays = Math.round(a.incomeDelayDays ?? 0);
  if (delayDays > 0) {
    nextBills = nextBills.map(b => {
      if (b.amount > 0 && b.dueDate >= todayStr && b.status === 'unpaid') {
        return { ...b, dueDate: iso(addDays(parseLocalDate(b.dueDate), delayDays)) };
      }
      return b;
    });

    // Shift individual recurring income occurrences via occurrence overrides instead of mutating
    // the series' anchor dates so existing overrides keep their originalDate key (`A69`).
    const incomeOccs = buildOccurrences({
      recurring: nextRecurring.filter(r => r.type === 'income' && !r.pausedAt),
      overrides: nextOverrides,
      bills: [],
      accounts: data.accounts,
      transactions: data.transactions,
      from: today,
      to: end,
      today,
      includeSynthetic: false,
    });
    for (const o of incomeOccs) {
      if (o.source !== 'recurring' || o.status === 'paid' || o.status === 'skipped') continue;
      if (o.date < todayStr || o.override?.manualResolution || o.override?.suppressed) continue;
      const shiftedDate = iso(addDays(parseLocalDate(o.date), delayDays));
      const existingIdx = nextOverrides.findIndex(
        ov => ov.recurringTransactionId === o.sourceId && ov.originalDate === o.originalDate,
      );
      if (existingIdx >= 0) {
        nextOverrides[existingIdx] = {
          ...nextOverrides[existingIdx],
          date: shiftedDate,
        };
      } else {
        nextOverrides.push({
          recurringTransactionId: o.sourceId,
          originalDate: o.originalDate,
          date: shiftedDate,
        });
      }
    }
  }

  // Global user-configured variable debt/rate cost stress (explicit synthetic overlay, never alters loan contracts)
  const extraMonthlyDebt = round2(a.extraMonthlyDebtCost ?? 0);
  if (extraMonthlyDebt > 0 && fallbackAccId) {
    const firstMonthDate = iso(addDays(today, 15));
    nextRecurring.push({
      id: `scen-debt-stress-${scenario.id}`,
      accountId: fallbackAccId,
      description: 'Rate stress extra debt cost',
      amount: extraMonthlyDebt,
      type: 'expense',
      currency: mainCurrency,
      frequency: 'monthly',
      startDate: firstMonthDate,
      nextDueDate: firstMonthDate,
      dueDateOfMonth: parseLocalDate(firstMonthDate).getDate(),
      weekendAdjustment: 'on',
      isSynthetic: true,
    });
  }

  for (const ch of scenario.changes) {
    switch (ch.kind) {
      case 'add-event':
      case 'income-shift': {
        const amt = round2(ch.amount ?? 0);
        if (Math.abs(amt) < 0.005) break;
        const accId = ch.accountId || fallbackAccId;
        const evDate = ch.date || iso(addDays(today, 7));
        if (ch.cadence === 'monthly') {
          nextRecurring.push({
            id: `scen-rec-${ch.id}`,
            accountId: accId,
            description: ch.label || 'Scenario recurring adjustment',
            amount: Math.abs(amt),
            type: amt >= 0 ? 'income' : 'expense',
            currency: mainCurrency,
            frequency: 'monthly',
            startDate: evDate,
            endDate: ch.endDate,
            nextDueDate: evDate,
            dueDateOfMonth: parseLocalDate(evDate).getDate(),
            weekendAdjustment: 'on',
            isSynthetic: true,
          });
        } else {
          nextBills.push({
            id: `scen-bill-${ch.id}`,
            description: ch.label || 'Scenario adjustment',
            amount: amt,
            type: amt >= 0 ? 'deposit' : 'payment',
            currency: mainCurrency,
            dueDate: evDate,
            status: 'unpaid',
            accountId: accId || undefined,
          });
        }
        break;
      }
      case 'defer-bill': {
        if (!ch.targetId) break;
        const shiftDays = Math.round(ch.delayDays ?? 14);
        nextBills = nextBills.map(b => {
          if (b.id !== ch.targetId) return b;
          const nextDate = ch.date || iso(addDays(parseLocalDate(b.dueDate), shiftDays));
          return { ...b, dueDate: nextDate };
        });
        break;
      }
      case 'override-bill-amount': {
        if (!ch.targetId || ch.amount === undefined) break;
        nextBills = nextBills.map(b => (b.id === ch.targetId ? { ...b, amount: round2(ch.amount!) } : b));
        break;
      }
      case 'suppress-bill': {
        if (!ch.targetId) break;
        nextBills = nextBills.map(b => (b.id === ch.targetId ? { ...b, status: 'cancelled' } : b));
        break;
      }
      case 'pause-series': {
        if (!ch.targetId) break;
        nextRecurring = nextRecurring.map(r => (r.id === ch.targetId ? { ...r, pausedAt: todayStr } : r));
        break;
      }
      case 'adjust-allowance': {
        if (!ch.targetId) break;
        nextRecurring = nextRecurring.map(r => {
          if (r.id !== ch.targetId || !isSpendingAllowance(r)) return r;
          const nextAmt = ch.amount !== undefined
            ? round2(Math.abs(ch.amount))
            : round2(r.amount * (1 + (ch.pctDelta ?? 0) / 100));
          return { ...r, amount: Math.max(0, nextAmt) };
        });
        break;
      }
      case 'toggle-goal': {
        if (!ch.targetId) break;
        if (ch.goalActive) {
          if (!nextActiveGoalIds.includes(ch.targetId)) nextActiveGoalIds.push(ch.targetId);
        } else {
          nextActiveGoalIds = nextActiveGoalIds.filter(id => id !== ch.targetId);
        }
        break;
      }
    }
  }

  const shockedConvert = buildShockedConverter(convert, a.fxShockPct);
  return forecastFromData(
    {
      ...data,
      recurring: nextRecurring,
      overrides: nextOverrides,
      bills: nextBills,
    },
    selectedAccounts,
    goals,
    nextActiveGoalIds,
    today,
    end,
    shockedConvert,
    toCoreAssumptions(a),
    {
      goalOrder,
      globalCushion,
      cushionPolicy,
      ...(scenario.suppressDebtAccountIds?.length ? { suppressDebtAccountIds: scenario.suppressDebtAccountIds } : {}),
    },
  );
}

export interface ScenarioApplyPreviewItem {
  changeId: string;
  label: string;
  kind: ForecastScenarioChangeKind;
  targetExists: boolean;
  hasConflict: boolean;
  conflictReason?: string;
  canApply: boolean;
  actionSummary: string;
}

export interface ScenarioApplyPreview {
  baselineStale: boolean;
  currentBaselineRevision: string;
  scenarioBaselineRevision: string;
  applicableCount: number;
  conflictCount: number;
  items: ScenarioApplyPreviewItem[];
}

export function describeTargetSnapshot(
  change: ForecastScenarioChange,
  bills: readonly BillPayment[],
  recurring: readonly RecurringTransaction[],
  activeGoalIds: readonly string[],
): string | undefined {
  if (!change.targetId) return undefined;
  if (change.kind === 'defer-bill' || change.kind === 'override-bill-amount' || change.kind === 'suppress-bill') {
    const b = bills.find(item => item.id === change.targetId);
    return b ? `${b.dueDate}:${round2(b.amount)}:${b.status}` : undefined;
  }
  if (change.kind === 'pause-series' || change.kind === 'adjust-allowance') {
    const r = recurring.find(item => item.id === change.targetId);
    return r ? `${round2(r.amount)}:${r.pausedAt ?? ''}` : undefined;
  }
  if (change.kind === 'toggle-goal') {
    return activeGoalIds.includes(change.targetId) ? 'active' : 'paused';
  }
  return undefined;
}

/**
 * Previews applying a saved scenario's explicit changes to baseline Planning entities with
 * staleness & manual-lock conflict checking (P5-05, A73). Never modifies Ledger transactions.
 */
export function previewScenarioApply(params: {
  scenario: ForecastScenario;
  currentBaselineRevision: string;
  bills: readonly BillPayment[];
  recurring: readonly RecurringTransaction[];
  overrides: readonly RecurringTransactionOverride[];
  goals: readonly FinancialGoal[];
  activeGoalIds: readonly string[];
}): ScenarioApplyPreview {
  const { scenario, currentBaselineRevision, bills, recurring, overrides, goals, activeGoalIds } = params;
  const baselineStale = scenario.baselineRevision !== currentBaselineRevision;

  const items: ScenarioApplyPreviewItem[] = scenario.changes.map(ch => {
    if (ch.kind === 'add-event' || ch.kind === 'income-shift') {
      return {
        changeId: ch.id,
        label: ch.label,
        kind: ch.kind,
        targetExists: true,
        hasConflict: false,
        canApply: true,
        actionSummary: ch.cadence === 'monthly'
          ? `Create planned recurring item (${round2(ch.amount ?? 0)}) from ${ch.date ?? 'upcoming'}`
          : `Create planned one-time item (${round2(ch.amount ?? 0)}) on ${ch.date ?? 'upcoming'}`,
      };
    }

    if (ch.kind === 'defer-bill' || ch.kind === 'override-bill-amount' || ch.kind === 'suppress-bill') {
      const target = bills.find(b => b.id === ch.targetId);
      if (!target) {
        return {
          changeId: ch.id,
          label: ch.label,
          kind: ch.kind,
          targetExists: false,
          hasConflict: true,
          conflictReason: 'Source bill no longer exists in baseline.',
          canApply: false,
          actionSummary: 'Cannot apply (missing bill)',
        };
      }
      const liveSnap = describeTargetSnapshot(ch, bills, recurring, activeGoalIds);
      const isSettled = target.status === 'paid' || target.status === 'partial';
      const changedSinceAuthor = !!ch.snapshotValue && ch.snapshotValue !== liveSnap;
      const hasConflict = isSettled || changedSinceAuthor;
      return {
        changeId: ch.id,
        label: ch.label,
        kind: ch.kind,
        targetExists: true,
        hasConflict,
        conflictReason: isSettled
          ? 'Bill already has booked/partial settlement.'
          : changedSinceAuthor
            ? 'Baseline bill changed since scenario was authored.'
            : undefined,
        canApply: true,
        actionSummary: ch.kind === 'defer-bill'
          ? `Move bill due date for "${target.description}"`
          : ch.kind === 'override-bill-amount'
            ? `Update planned bill amount for "${target.description}" to ${round2(ch.amount ?? target.amount)}`
            : `Cancel planned bill "${target.description}"`,
      };
    }

    if (ch.kind === 'pause-series' || ch.kind === 'adjust-allowance') {
      const target = recurring.find(r => r.id === ch.targetId);
      if (!target) {
        return {
          changeId: ch.id,
          label: ch.label,
          kind: ch.kind,
          targetExists: false,
          hasConflict: true,
          conflictReason: 'Source recurring series was deleted.',
          canApply: false,
          actionSummary: 'Cannot apply (missing series)',
        };
      }
      const liveSnap = describeTargetSnapshot(ch, bills, recurring, activeGoalIds);
      const hasLockedOverride = overrides.some(o => o.recurringTransactionId === target.id && (o.manualResolution || o.revision));
      const changedSinceAuthor = !!ch.snapshotValue && ch.snapshotValue !== liveSnap;
      const hasConflict = hasLockedOverride || changedSinceAuthor;
      return {
        changeId: ch.id,
        label: ch.label,
        kind: ch.kind,
        targetExists: true,
        hasConflict,
        conflictReason: hasLockedOverride
          ? 'Manual override lock exists on occurrences of this series.'
          : changedSinceAuthor
            ? 'Series modified since scenario creation.'
            : undefined,
        canApply: true,
        actionSummary: ch.kind === 'pause-series'
          ? `Pause "${target.description}"`
          : `Update allowance "${target.description}"`,
      };
    }

    // toggle-goal
    const goal = goals.find(g => g.id === ch.targetId);
    if (!goal) {
      return {
        changeId: ch.id,
        label: ch.label,
        kind: ch.kind,
        targetExists: false,
        hasConflict: true,
        conflictReason: 'Goal no longer exists.',
        canApply: false,
        actionSummary: 'Cannot apply (missing goal)',
      };
    }
    const liveSnap = describeTargetSnapshot(ch, bills, recurring, activeGoalIds);
    const changedSinceAuthor = !!ch.snapshotValue && ch.snapshotValue !== liveSnap;
    return {
      changeId: ch.id,
      label: ch.label,
      kind: ch.kind,
      targetExists: true,
      hasConflict: changedSinceAuthor,
      conflictReason: changedSinceAuthor ? 'Goal inclusion state changed in baseline.' : undefined,
      canApply: true,
      actionSummary: `${ch.goalActive ? 'Include' : 'Pause'} goal "${goal.name}" in forecast`,
    };
  });

  return {
    baselineStale,
    currentBaselineRevision,
    scenarioBaselineRevision: scenario.baselineRevision,
    applicableCount: items.filter(i => i.canApply && !i.hasConflict).length,
    conflictCount: items.filter(i => i.hasConflict).length,
    items,
  };
}

export interface AppliedScenarioResult {
  newRecurring: RecurringTransaction[];
  updatedRecurring: RecurringTransaction[];
  newBills: BillPayment[];
  updatedBills: BillPayment[];
  nextActiveGoalIds: string[];
  appliedChangeIds: string[];
  skippedChangeIds: string[];
}

/** Computes concrete entity updates for user-selected scenario changes while skipping blocked conflicts unless explicitly allowed. */
export function buildScenarioApplyUpdates(params: {
  scenario: ForecastScenario;
  preview: ScenarioApplyPreview;
  selectedChangeIds: ReadonlySet<string>;
  allowConflictOverrideIds?: ReadonlySet<string>;
  bills: readonly BillPayment[];
  recurring: readonly RecurringTransaction[];
  activeGoalIds: readonly string[];
  accounts: readonly Account[];
  today: Date;
}): AppliedScenarioResult {
  const {
    scenario,
    preview,
    selectedChangeIds,
    allowConflictOverrideIds = new Set<string>(),
    bills,
    recurring,
    activeGoalIds,
    accounts,
    today,
  } = params;

  const todayStr = iso(today);
  const fallbackAccId = accounts.find(a => a.status !== 'closed' && isForecastCashAccount(a))?.id ?? accounts[0]?.id ?? '';
  const mainCurrency = getMainCurrency() as Currency;

  const newRecurring: RecurringTransaction[] = [];
  const updatedRecurring: RecurringTransaction[] = [];
  const newBills: BillPayment[] = [];
  const updatedBills: BillPayment[] = [];
  let nextActiveGoalIds = [...activeGoalIds];
  const appliedChangeIds: string[] = [];
  const skippedChangeIds: string[] = [];

  for (const ch of scenario.changes) {
    if (!selectedChangeIds.has(ch.id)) continue;
    const itemPreview = preview.items.find(i => i.changeId === ch.id);
    if (!itemPreview || !itemPreview.canApply || (itemPreview.hasConflict && !allowConflictOverrideIds.has(ch.id))) {
      skippedChangeIds.push(ch.id);
      continue;
    }

    appliedChangeIds.push(ch.id);
    if (ch.kind === 'add-event' || ch.kind === 'income-shift') {
      const amt = round2(ch.amount ?? 0);
      const evDate = ch.date || iso(addDays(today, 7));
      const accId = ch.accountId || fallbackAccId;
      if (ch.cadence === 'monthly') {
        newRecurring.push({
          id: `rec-scen-${Date.now()}-${ch.id}`,
          accountId: accId,
          description: ch.label,
          amount: Math.abs(amt),
          type: amt >= 0 ? 'income' : 'expense',
          currency: mainCurrency,
          frequency: 'monthly',
          startDate: evDate,
          endDate: ch.endDate,
          nextDueDate: evDate,
          dueDateOfMonth: parseLocalDate(evDate).getDate(),
          weekendAdjustment: 'on',
        });
      } else {
        newBills.push({
          id: `bill-scen-${Date.now()}-${ch.id}`,
          description: ch.label,
          amount: amt,
          type: amt >= 0 ? 'deposit' : 'payment',
          currency: mainCurrency,
          dueDate: evDate,
          status: 'unpaid',
          accountId: accId || undefined,
        });
      }
    } else if (ch.kind === 'defer-bill') {
      const bill = bills.find(b => b.id === ch.targetId);
      if (bill) {
        const nextDate = ch.date || iso(addDays(parseLocalDate(bill.dueDate), Math.round(ch.delayDays ?? 14)));
        updatedBills.push({ ...bill, dueDate: nextDate });
      }
    } else if (ch.kind === 'override-bill-amount') {
      const bill = bills.find(b => b.id === ch.targetId);
      if (bill && ch.amount !== undefined) updatedBills.push({ ...bill, amount: round2(ch.amount) });
    } else if (ch.kind === 'suppress-bill') {
      const bill = bills.find(b => b.id === ch.targetId);
      if (bill) updatedBills.push({ ...bill, status: 'cancelled', resolvedDate: todayStr });
    } else if (ch.kind === 'pause-series') {
      const rt = recurring.find(r => r.id === ch.targetId);
      if (rt) updatedRecurring.push({ ...rt, pausedAt: todayStr });
    } else if (ch.kind === 'adjust-allowance') {
      const rt = recurring.find(r => r.id === ch.targetId);
      if (rt) {
        const nextAmt = ch.amount !== undefined
          ? round2(Math.abs(ch.amount))
          : round2(rt.amount * (1 + (ch.pctDelta ?? 0) / 100));
        updatedRecurring.push({ ...rt, amount: Math.max(0, nextAmt) });
      }
    } else if (ch.kind === 'toggle-goal' && ch.targetId) {
      if (ch.goalActive) {
        if (!nextActiveGoalIds.includes(ch.targetId)) nextActiveGoalIds.push(ch.targetId);
      } else {
        nextActiveGoalIds = nextActiveGoalIds.filter(id => id !== ch.targetId);
      }
    }
  }

  return {
    newRecurring,
    updatedRecurring,
    newBills,
    updatedBills,
    nextActiveGoalIds,
    appliedChangeIds,
    skippedChangeIds,
  };
}

export interface StressTestConfig {
  id: string;
  label: string;
  description: string;
  incomeDropPct: number;
  incomeDelayDays: number;
  unexpectedRepairAmount: number;
  unexpectedRepairDate?: string;
  allowanceOverrunPct: number;
  extraMonthlyDebtCost: number;
  fxShockPct: number;
  excludeConditionalIncome: boolean;
}

export const STRESS_TEST_PRESETS: StressTestConfig[] = [
  {
    id: 'income-shock',
    label: 'Income drop (-25%) & bonus cut',
    description: 'Simulates a 25% household income reduction while excluding conditional inflows.',
    incomeDropPct: 25,
    incomeDelayDays: 0,
    unexpectedRepairAmount: 0,
    allowanceOverrunPct: 0,
    extraMonthlyDebtCost: 0,
    fxShockPct: 0,
    excludeConditionalIncome: true,
  },
  {
    id: 'pay-delay',
    label: 'Income delayed +14 days',
    description: 'Tests cash timing resilience if expected payroll or invoices slip by 14 days (A69).',
    incomeDropPct: 0,
    incomeDelayDays: 14,
    unexpectedRepairAmount: 0,
    allowanceOverrunPct: 0,
    extraMonthlyDebtCost: 0,
    fxShockPct: 0,
    excludeConditionalIncome: false,
  },
  {
    id: 'emergency-repair',
    label: 'Unexpected €2,500 repair + 15% allowance overrun',
    description: 'Adds a one-off €2,500 emergency bill in 10 days alongside a 15% variable spending surge.',
    incomeDropPct: 0,
    incomeDelayDays: 0,
    unexpectedRepairAmount: 2500,
    allowanceOverrunPct: 15,
    extraMonthlyDebtCost: 0,
    fxShockPct: 0,
    excludeConditionalIncome: false,
  },
  {
    id: 'rate-fx-squeeze',
    label: 'Rate +€180/mo & -10% FX squeeze',
    description: 'Applies user-configured variable debt pressure (+€180/mo) and an adverse 10% foreign currency move.',
    incomeDropPct: 0,
    incomeDelayDays: 0,
    unexpectedRepairAmount: 0,
    allowanceOverrunPct: 0,
    extraMonthlyDebtCost: 180,
    fxShockPct: -10,
    excludeConditionalIncome: true,
  },
  {
    id: 'combined-downturn',
    label: 'Combined downturn',
    description: 'Stacks -15% income, +10d pay delay, €1,500 emergency cost, +10% allowances, and -10% FX shock.',
    incomeDropPct: 15,
    incomeDelayDays: 10,
    unexpectedRepairAmount: 1500,
    allowanceOverrunPct: 10,
    extraMonthlyDebtCost: 120,
    fxShockPct: -10,
    excludeConditionalIncome: true,
  },
];

export interface StressAccountImpact {
  accountId: string;
  accountName: string;
  baselineMin: number;
  stressedMin: number;
  minDelta: number;
  firstZeroBreachDate: string | null;
  firstCushionBreachDate: string | null;
  runwayDays: number | null;
  recoveryDate: string | null;
}

export interface StressTestResult {
  baselineProjection: Projection;
  stressedProjection: Projection;
  baselineClosingCash: number;
  stressedClosingCash: number;
  closingDelta: number;
  baselineLowest: { value: number; date: string } | null;
  stressedLowest: { value: number; date: string } | null;
  lowestDelta: number;
  aggregateRunwayDays: number | null;
  aggregateRecoveryDate: string | null;
  accountImpacts: StressAccountImpact[];
  missingRates: string[];
  unknowns: string[];
}

function daysBetween(fromIso: string, toIso: string): number {
  return Math.max(0, Math.round((parseLocalDate(toIso).getTime() - parseLocalDate(fromIso).getTime()) / 86_400_000));
}

/**
 * Runs a deterministic, reversible Stress Test against the unified Forecast engine (P5-08).
 */
export function runDeterministicStressTest(params: {
  data: ForecastData;
  selectedAccounts: Account[];
  goals: FinancialGoal[];
  activeGoalIds: string[];
  today: Date;
  end: Date;
  convert: Converter;
  rates?: Record<string, number>;
  config: StressTestConfig;
  payingAccountId?: string;
  globalCushion?: number;
  goalOrder?: readonly string[];
  cushionPolicy?: ReserveCushionPolicy;
}): StressTestResult {
  const {
    data,
    selectedAccounts,
    goals,
    activeGoalIds,
    today,
    end,
    convert,
    rates,
    config,
    payingAccountId,
    globalCushion = 0,
    goalOrder,
    cushionPolicy,
  } = params;

  const todayStr = iso(today);
  const repairDate = config.unexpectedRepairDate || iso(addDays(today, 10));
  const baselineProjection = forecastFromData(
    data, selectedAccounts, goals, activeGoalIds, today, end, convert, NO_ASSUMPTIONS,
    { goalOrder, globalCushion, cushionPolicy },
  );

  const changes: ForecastScenarioChange[] = [];
  if (config.unexpectedRepairAmount > 0) {
    changes.push({
      id: 'stress-repair',
      kind: 'add-event',
      label: `Stress repair (${config.label})`,
      amount: -round2(Math.abs(config.unexpectedRepairAmount)),
      date: repairDate,
      cadence: 'one-time',
      accountId: payingAccountId,
    });
  }

  const scenarioOverlay: Pick<ForecastScenario, 'id' | 'assumptions' | 'changes'> = {
    id: `stress-${config.id}`,
    assumptions: {
      incomeChange: -Math.abs(config.incomeDropPct || 0),
      incomeDelayDays: Math.max(0, config.incomeDelayDays || 0),
      allowanceChange: config.allowanceOverrunPct || 0,
      extraMonthlyDebtCost: Math.max(0, config.extraMonthlyDebtCost || 0),
      fxShockPct: config.fxShockPct || 0,
      excludeConditionalIncome: config.excludeConditionalIncome,
      marketReturn: 0,
      inflation: 0,
      creditedInterestOnly: true,
    },
    changes,
  };

  const stressedProjection = evaluateScenarioProjection({
    data,
    selectedAccounts,
    goals,
    activeGoalIds,
    today,
    end,
    convert,
    scenario: scenarioOverlay,
    goalOrder,
    globalCushion,
    cushionPolicy,
  });

  const cashOf = (d: { cash?: number; total: number }) => round2(d.cash ?? d.total);
  const baseClose = stressedDayOrStart(baselineProjection);
  const stressClose = stressedDayOrStart(stressedProjection);
  const baseLow = lowestPoint(baselineProjection.days);
  const stressLow = lowestPoint(stressedProjection.days);

  // Aggregate breach / runway / recovery dates
  const aggFirstBreach = stressedProjection.days.find(d => cashOf(d) < 0);
  const aggRecovery = aggFirstBreach
    ? stressedProjection.days.find(d => d.date > aggFirstBreach.date && cashOf(d) >= 0)
    : undefined;

  const accountImpacts: StressAccountImpact[] = selectedAccounts
    .filter(a => a.status !== 'closed' && isForecastCashAccount(a))
    .map(a => {
      const baseVals = baselineProjection.days.map(d => round2(d.byAccount[a.id] ?? 0));
      const stressSeries = stressedProjection.days.map(d => ({ date: d.date, val: round2(d.byAccount[a.id] ?? 0) }));
      const baselineMin = baseVals.length ? Math.min(...baseVals) : 0;
      const stressedMin = stressSeries.length ? Math.min(...stressSeries.map(s => s.val)) : 0;
      const firstZero = stressSeries.find(s => s.val < -0.005);
      const firstCushion = globalCushion > 0 ? stressSeries.find(s => s.val < globalCushion - 0.005) : undefined;
      const recovered = firstZero
        ? stressSeries.find(s => s.date > firstZero.date && s.val >= 0)
        : undefined;
      return {
        accountId: a.id,
        accountName: a.name,
        baselineMin: round2(baselineMin),
        stressedMin: round2(stressedMin),
        minDelta: round2(safeAdd(stressedMin, -baselineMin)),
        firstZeroBreachDate: firstZero?.date ?? null,
        firstCushionBreachDate: firstCushion?.date ?? null,
        runwayDays: firstZero ? daysBetween(todayStr, firstZero.date) : null,
        recoveryDate: recovered?.date ?? null,
      };
    });

  const missingRates = forecastRateGaps(stressedProjection, selectedAccounts, rates);
  const unknowns: string[] = [];
  if (missingRates.length > 0) {
    unknowns.push(`Missing FX conversion rates for: ${missingRates.join(', ')}.`);
  }
  if (config.extraMonthlyDebtCost > 0) {
    unknowns.push('Rate stress reflects user-configured extra monthly payment burden; contractual lender permissions remain unchanged.');
  }
  if (selectedAccounts.some(a => !isForecastCashAccount(a))) {
    unknowns.push('Non-cash accounts are excluded from account-level cash runway calculations.');
  }

  return {
    baselineProjection,
    stressedProjection,
    baselineClosingCash: baseClose,
    stressedClosingCash: stressClose,
    closingDelta: round2(safeAdd(stressClose, -baseClose)),
    baselineLowest: baseLow,
    stressedLowest: stressLow,
    lowestDelta: baseLow && stressLow ? round2(safeAdd(stressLow.value, -baseLow.value)) : 0,
    aggregateRunwayDays: aggFirstBreach ? daysBetween(todayStr, aggFirstBreach.date) : null,
    aggregateRecoveryDate: aggRecovery?.date ?? null,
    accountImpacts,
    missingRates,
    unknowns,
  };
}

function stressedDayOrStart(p: Projection): number {
  const last = p.days.at(-1);
  return round2(last ? (last.cash ?? last.total) : p.start);
}

/** Converts a StressTestConfig into a persistent Scenario draft (never auto-saved unless user clicks Save). */
export function scenarioFromStressConfig(
  config: StressTestConfig,
  baselineRevision: string,
  payingAccountId: string | undefined,
  today: Date,
): Omit<ForecastScenario, 'id'> {
  const nowIso = new Date().toISOString();
  const changes: ForecastScenarioChange[] = [];
  if (config.unexpectedRepairAmount > 0) {
    changes.push({
      id: `chg-repair-${Date.now()}`,
      kind: 'add-event',
      label: `Stress repair (${config.label})`,
      amount: -round2(Math.abs(config.unexpectedRepairAmount)),
      date: config.unexpectedRepairDate || iso(addDays(today, 10)),
      cadence: 'one-time',
      accountId: payingAccountId,
    });
  }
  return {
    name: config.label,
    description: config.description,
    version: 1,
    baselineRevision,
    createdAt: nowIso,
    updatedAt: nowIso,
    isStressPreset: true,
    assumptions: {
      incomeChange: -Math.abs(config.incomeDropPct || 0),
      incomeDelayDays: Math.max(0, config.incomeDelayDays || 0),
      allowanceChange: config.allowanceOverrunPct || 0,
      extraMonthlyDebtCost: Math.max(0, config.extraMonthlyDebtCost || 0),
      fxShockPct: config.fxShockPct || 0,
      excludeConditionalIncome: config.excludeConditionalIncome,
      marketReturn: 0,
      inflation: 0,
      creditedInterestOnly: true,
    },
    changes,
  };
}

export type ScenarioStudioHelpers = {
  data: ForecastData;
  categories: Category[];
  transactions: Transaction[];
  invoices: Invoice[];
  loanPaymentOverrides?: LoanPaymentOverrides;
};
