import { convertCurrency, getMainCurrency, round2, safeAdd, safeSubtract, toLocalISOString } from '../utils';
import type {
  Account,
  Category,
  FinancialGoal,
  ForecastScenario,
  ForecastScenarioChange,
  LifeEvent,
  Transaction,
} from '../types';
import { actualAnalyticsTransactions, economicLoanTransactions } from './balanceEngine';
import { buildCone, type Cone, type ConeInput, type FanPoint, type FireDisplayBasis, type PlanEvent } from './fireCone';
import type { Projection } from './forecastModel';
import { addDays, iso } from './scheduleModel';

export interface FireCashBreakdown {
  monthsAnalyzed: number;
  monthlyIncome: number;
  monthlyEconomicSpending: number;
  /** Economic savings = income - economic expenses (includes loan interest expense, excludes principal paydown, A66). */
  economicMonthlySavings: number;
  /** Monthly principal retired on liabilities/loans (builds net worth equity, reduces cash flow). */
  monthlyPrincipalPaid: number;
  /** Cash surplus remaining after contractual loan/card principal repayments (`economicMonthlySavings - monthlyPrincipalPaid`). */
  cashSurplusAfterPrincipal: number;
  /** Near-term 1Y canonical Forecast average monthly operating cash surplus (`(closingCash - startCash) / 12`). */
  nearTermForecastMonthlySurplus: number | null;
  /** Recommended investable contribution before explicit user override (never forces 100% surplus investment). */
  recommendedInvestableMonthly: number;
}

/**
 * Separates economic savings, contractual debt principal payments, cash surplus after principal,
 * and near-term Forecast cash flow for FIRE (`P6-04`, `A66`).
 */
export function computeFireCashInputs(params: {
  accounts: readonly Account[];
  transactions: readonly Transaction[];
  expenseCategories: readonly Category[];
  today: Date;
  conversionRates?: Record<string, number>;
  nearTermProjection?: Projection;
  investableSharePct?: number;
  useForecastHandoff?: boolean;
  showAdjustments?: boolean;
}): FireCashBreakdown {
  const {
    accounts,
    transactions,
    expenseCategories,
    today,
    conversionRates,
    nearTermProjection,
    investableSharePct = 100,
    useForecastHandoff = false,
    showAdjustments = true,
  } = params;

  const main = getMainCurrency();
  const todayStr = toLocalISOString(today).slice(0, 10);
  const currentMonth = todayStr.slice(0, 7);
  const analyticsAccIds = new Set(
    accounts.filter(a => a.status !== 'closed' && (a.includeInAnalytics ?? true)).map(a => a.id),
  );
  const loanOrLiabilityIds = new Set(
    accounts.filter(a => a.type === 'Loan' || a.type === 'Credit Card' || a.type === 'Other Liabilities').map(a => a.id),
  );
  const expenseParentNames = new Set(expenseCategories.map(c => c.name));
  const childToParent = new Map<string, string>();
  for (const cat of expenseCategories) {
    for (const sub of cat.subCategories ?? []) childToParent.set(sub.name, cat.name);
  }
  const isExpenseRefund = (cat?: string) => !!(cat && (expenseParentNames.has(cat) || childToParent.has(cat)));

  const baseAnalytics = actualAnalyticsTransactions(transactions as Transaction[], todayStr);
  const economicTxs = economicLoanTransactions(baseAnalytics, accounts as Account[]);

  const monthsIncomeSpend = new Map<string, { income: number; spend: number }>();
  const monthsPrincipal = new Map<string, number>();

  for (const tx of economicTxs) {
    const ym = tx.date.slice(0, 7);
    if (ym >= currentMonth || !analyticsAccIds.has(tx.accountId)) continue;
    if (tx.transferId || tx.isSplitParent || tx.isCombinedParent || tx.isMarketAdjustment) continue;
    if (!showAdjustments && tx.isBalanceAdjustment) continue;
    const cell = monthsIncomeSpend.get(ym) ?? { income: 0, spend: 0 };
    const val = Math.abs(convertCurrency(tx.amount, tx.currency, main, conversionRates));
    if (tx.type === 'income' && isExpenseRefund(tx.category)) {
      cell.spend = safeSubtract(cell.spend, val);
    } else if (tx.type === 'income') {
      cell.income = safeAdd(cell.income, val);
    } else if (tx.type === 'expense') {
      cell.spend = safeAdd(cell.spend, val);
    }
    monthsIncomeSpend.set(ym, cell);
  }

  // Sum contractual principal retired on debt accounts per finished month (A66):
  // excludes interest charges (which already sit in `economicTxs` as Interest and fees expenses).
  for (const tx of baseAnalytics) {
    const ym = tx.date.slice(0, 7);
    if (ym >= currentMonth || !analyticsAccIds.has(tx.accountId)) continue;
    if (tx.isSplitParent || tx.isCombinedParent || tx.isMarketAdjustment || tx.isBalanceAdjustment) continue;
    if (!loanOrLiabilityIds.has(tx.accountId)) continue;
    if (!tx.transferId || tx.type !== 'income') continue;
    const rawPrincipal = tx.principalAmount !== undefined ? tx.principalAmount : Math.abs(tx.amount);
    if (rawPrincipal <= 0) continue;
    const convertedPrincipal = Math.abs(convertCurrency(rawPrincipal, tx.currency, main, conversionRates));
    monthsPrincipal.set(ym, safeAdd(monthsPrincipal.get(ym) ?? 0, convertedPrincipal));
  }

  const allMonths = [...new Set([...monthsIncomeSpend.keys(), ...monthsPrincipal.keys()])].sort();
  const windowMonths = allMonths.slice(-12);
  const recentMonths = windowMonths.length;
  const divisor = Math.max(1, recentMonths);

  let totalIncome = 0;
  let totalEconomicSpend = 0;
  let totalPrincipalPaid = 0;
  for (const ym of windowMonths) {
    const cell = monthsIncomeSpend.get(ym);
    if (cell) {
      totalIncome = safeAdd(totalIncome, cell.income);
      totalEconomicSpend = safeAdd(totalEconomicSpend, cell.spend);
    }
    totalPrincipalPaid = safeAdd(totalPrincipalPaid, monthsPrincipal.get(ym) ?? 0);
  }

  const monthlyIncome = recentMonths > 0 ? round2(totalIncome / divisor) : 0;
  const monthlyEconomicSpending = recentMonths > 0 ? round2(totalEconomicSpend / divisor) : 0;
  const economicMonthlySavings = recentMonths > 0 ? round2(safeSubtract(monthlyIncome, monthlyEconomicSpending)) : 0;
  const monthlyPrincipalPaid = recentMonths > 0 ? round2(totalPrincipalPaid / divisor) : 0;
  const cashSurplusAfterPrincipal = recentMonths > 0 ? round2(safeSubtract(economicMonthlySavings, monthlyPrincipalPaid)) : 0;

  let nearTermForecastMonthlySurplus: number | null = null;
  if (nearTermProjection && nearTermProjection.days.length > 0) {
    const endDay = nearTermProjection.days[nearTermProjection.days.length - 1];
    const endCash = round2(endDay.cash ?? endDay.total);
    const monthsSpan = Math.max(1, nearTermProjection.days.length / 30.4375);
    nearTermForecastMonthlySurplus = round2((endCash - nearTermProjection.start) / monthsSpan);
  }

  const share = Math.min(100, Math.max(0, investableSharePct)) / 100;
  const baseSurplus = useForecastHandoff && nearTermForecastMonthlySurplus !== null
    ? Math.max(0, nearTermForecastMonthlySurplus)
    : Math.max(0, cashSurplusAfterPrincipal);
  const recommendedInvestableMonthly = round2(baseSurplus * share);

  return {
    monthsAnalyzed: recentMonths,
    monthlyIncome,
    monthlyEconomicSpending,
    economicMonthlySavings,
    monthlyPrincipalPaid,
    cashSurplusAfterPrincipal,
    nearTermForecastMonthlySurplus,
    recommendedInvestableMonthly,
  };
}

export type FireLifeEventInput = LifeEvent & {
  impactAmount?: number;
  currency?: string;
};

/**
 * Deduplicates FIRE planned events against linked Goals and Life Events so identical commitments
 * cannot subtract twice from retirement projections (`P6-05`, `A68`).
 */
export function collectDeduplicatedFireEvents(params: {
  manualEvents: readonly PlanEvent[];
  goals?: readonly FinancialGoal[];
  lifeEvents?: readonly FireLifeEventInput[];
  today: Date;
  conversionRates?: Record<string, number>;
}): { merged: PlanEvent[]; addableGoalsCount: number; skippedDuplicatesCount: number } {
  const { manualEvents, goals = [], lifeEvents = [], today, conversionRates } = params;
  const main = getMainCurrency();
  const todayStr = toLocalISOString(today).slice(0, 10);

  const merged: PlanEvent[] = manualEvents.map(e => ({ ...e }));
  const seenKeys = new Set<string>(
    merged.flatMap(e => [
      ...(e.sourceId ? [e.sourceId] : []),
      ...(e.id ? [e.id] : []),
      `${e.label.trim().toLowerCase()}|${e.date}|${Math.abs(round2(e.amount))}`,
    ]),
  );

  let skippedDuplicatesCount = 0;

  // Include active LifeEvents without duplicating manually added items or goals
  for (const le of lifeEvents) {
    if (!le.date || le.date <= todayStr || !le.impactAmount) continue;
    const val = round2(convertCurrency(le.impactAmount, le.currency ?? main, main, conversionRates));
    const exactId = `life:${le.id}`;
    const fuzzy = `${le.title.trim().toLowerCase()}|${le.date}|${Math.abs(val)}`;
    if (seenKeys.has(exactId) || seenKeys.has(le.id) || seenKeys.has(fuzzy)) {
      skippedDuplicatesCount += 1;
      continue;
    }
    seenKeys.add(exactId);
    seenKeys.add(fuzzy);
    merged.push({ id: exactId, sourceId: exactId, label: le.title, date: le.date, amount: val });
  }

  let addableGoalsCount = 0;
  for (const g of goals) {
    if (g.completed || g.disabled || !g.date || g.date <= todayStr) continue;
    const remaining = round2(Math.max(0, convertCurrency(g.amount - g.currentAmount, g.currency, main, conversionRates)));
    if (remaining <= 0.005) continue;
    const goalKey = `goal:${g.id}`;
    const fuzzy = `${g.name.trim().toLowerCase()}|${g.date}|${Math.abs(remaining)}`;
    if (seenKeys.has(goalKey) || seenKeys.has(fuzzy)) {
      skippedDuplicatesCount += 1;
      continue;
    }
    addableGoalsCount += 1;
  }

  return {
    merged: merged.sort((a, b) => a.date.localeCompare(b.date)),
    addableGoalsCount,
    skippedDuplicatesCount,
  };
}

/** Scales real-value fan projections into nominal future currency when `displayBasis === 'nominal'`. */
export function projectFanDisplayBasis(
  fan: readonly FanPoint[],
  displayBasis: FireDisplayBasis,
  inflationRate = 0.025,
): FanPoint[] {
  if (displayBasis === 'real') return fan.map(p => ({ ...p }));
  const inf = Math.max(0, inflationRate);
  return fan.map(pt => {
    const factor = Math.pow(1 + inf, pt.year);
    return {
      year: pt.year,
      p10: round2(pt.p10 * factor),
      p25: round2(pt.p25 * factor),
      p50: round2(pt.p50 * factor),
      p75: round2(pt.p75 * factor),
      p90: round2(pt.p90 * factor),
    };
  });
}

export interface FireScenarioComparisonRow {
  id: string;
  label: string;
  retireInYears: number;
  monthlySaving: number;
  odds: number;
  endMedian: number;
  endP10: number;
}

export function compareFireScenarios(baseInput: ConeInput, baseCone: Cone): FireScenarioComparisonRow[] {
  const chosenYears = baseCone.chosen.years;
  const variants: { id: string; label: string; patch: Partial<ConeInput> }[] = [
    { id: 'current', label: 'Current plan', patch: { retireInYears: chosenYears } },
    { id: 'coast', label: 'Coast FIRE (€0/mo saved)', patch: { monthlySaving: 0, retireInYears: chosenYears } },
    {
      id: 'partial',
      label: 'Reduced work bridge (5y)',
      patch: {
        retireInYears: Math.max(0, chosenYears - 2),
        reducedWorkMonthly: Math.max(1000, Math.round((baseInput.annualSpending * 0.4) / 12)),
        reducedWorkYears: 5,
      },
    },
    {
      id: 'early',
      label: 'Earlier stop (-3y)',
      patch: { retireInYears: Math.max(0, chosenYears - 3) },
    },
  ];

  return variants.map(v => {
    if (v.id === 'current') {
      return {
        id: v.id,
        label: v.label,
        retireInYears: chosenYears,
        monthlySaving: baseInput.monthlySaving,
        odds: baseCone.chosen.odds,
        endMedian: baseCone.chosen.endMedian,
        endP10: baseCone.chosen.endP10,
      };
    }
    const sim = buildCone({ ...baseInput, paths: 400, ...v.patch });
    return {
      id: v.id,
      label: v.label,
      retireInYears: sim.chosen.years,
      monthlySaving: v.patch.monthlySaving ?? baseInput.monthlySaving,
      odds: sim.chosen.odds,
      endMedian: sim.chosen.endMedian,
      endP10: sim.chosen.endP10,
    };
  });
}

export interface FireSensitivityRow {
  label: string;
  lowLabel: string;
  lowOdds: number;
  baseOdds: number;
  highLabel: string;
  highOdds: number;
}

export function computeFireSensitivityMatrix(baseInput: ConeInput, chosenYears: number): FireSensitivityRow[] {
  const run = (patch: Partial<ConeInput>) =>
    buildCone({ ...baseInput, paths: 300, retireInYears: chosenYears, ...patch }).chosen.odds;

  const baseOdds = run({});
  return [
    {
      label: 'Monthly saving',
      lowLabel: '-25%',
      lowOdds: run({ monthlySaving: Math.max(0, baseInput.monthlySaving * 0.75) }),
      baseOdds,
      highLabel: '+25%',
      highOdds: run({ monthlySaving: baseInput.monthlySaving * 1.25 }),
    },
    {
      label: 'Annual spending',
      lowLabel: '+15%',
      lowOdds: run({ annualSpending: baseInput.annualSpending * 1.15 }),
      baseOdds,
      highLabel: '-15%',
      highOdds: run({ annualSpending: Math.max(1, baseInput.annualSpending * 0.85) }),
    },
    {
      label: 'Expected real return',
      lowLabel: '-2.0%/yr',
      lowOdds: run({ expectedReturn: baseInput.expectedReturn - 0.02 }),
      baseOdds,
      highLabel: '+2.0%/yr',
      highOdds: run({ expectedReturn: baseInput.expectedReturn + 0.02 }),
    },
  ];
}

/** Builds a compatible ForecastScenario linking FIRE monthly contributions into Forecast Studio (`P6-05`). */
export function buildFireForecastScenario(params: {
  name: string;
  baselineRevision: string;
  monthlyContribution: number;
  fundingAccountId: string;
  events: readonly PlanEvent[];
  today: Date;
}): Omit<ForecastScenario, 'id'> {
  const { name, baselineRevision, monthlyContribution, fundingAccountId, events, today } = params;
  const nowIso = new Date().toISOString();
  const changes: ForecastScenarioChange[] = [];

  if (monthlyContribution > 0.005) {
    changes.push({
      id: `chg-fire-contrib-${Date.now()}`,
      kind: 'add-event',
      label: 'FIRE monthly investment contribution',
      amount: -round2(monthlyContribution),
      date: iso(addDays(today, 25)),
      cadence: 'monthly',
      accountId: fundingAccountId,
    });
  }

  for (const ev of events.slice(0, 10)) {
    changes.push({
      id: `chg-fire-ev-${ev.id ?? ev.date}-${changes.length}`,
      kind: 'add-event',
      label: `FIRE event: ${ev.label}`,
      amount: round2(ev.amount),
      date: ev.date,
      cadence: 'one-time',
      accountId: fundingAccountId,
    });
  }

  return {
    name,
    description: 'Generated from Financial Independence plan. Compatible with Forecast Scenario Studio without altering ledger records.',
    version: 1,
    baselineRevision,
    createdAt: nowIso,
    updatedAt: nowIso,
    assumptions: {
      incomeChange: 0,
      marketReturn: 0,
      inflation: 0,
      creditedInterestOnly: true,
    },
    changes,
  };
}
