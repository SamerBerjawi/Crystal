import { convertCurrency, generateAmortizationSchedule, getMainCurrency, parseLocalDate, round2, safeAdd, safeMultiply } from '../utils';
import type {
  Account,
  Currency,
  DebtContractTerms,
  DebtPlanSettings,
  FinancialGoal,
  ForecastScenario,
  ForecastScenarioChange,
  LoanPaymentOverrides,
  Transaction,
} from '../types';
import { HORIZON_MONTHS, type PlanDebt, type PlanOrderStep } from './debtPlan';
import {
  forecastFromData,
  isForecastCashAccount,
  lowestPoint,
  NO_ASSUMPTIONS,
  type ForecastData,
  type Projection,
} from './forecastModel';
import type { ReserveCushionPolicy } from './goalReserves';
import { addDays, iso, type Converter } from './scheduleModel';

export type ExtendedDebtStrategy =
  | 'minimums'
  | 'avalanche'
  | 'snowball'
  | 'periodic-lump'
  | 'cash-surplus'
  | 'target-date'
  | 'refinance'
  | 'custom';

export interface ContractAwareDebt extends PlanDebt {
  currency: Currency;
  nativeBalance: number;
  basis: 'contract-schedule' | 'constant-apr-approx' | 'zero-minimum';
  schedulePayments?: { month: number; date: string; totalPayment: number; principal: number; interest: number }[];
  contract?: DebtContractTerms;
  warning?: string;
}

export interface ProposedDebtPaymentLeg {
  month: number;
  date: string;
  debtId: string;
  debtName: string;
  scheduledMinimum: number;
  extraPaid: number;
  lumpPaid: number;
  totalPayment: number;
  principalPaid: number;
  interestPaid: number;
  feePaid: number;
  endingBalance: number;
  fundedByAccountId?: string;
}

export interface ReleasedCashStep {
  month: number;
  date: string;
  debtId: string;
  debtName: string;
  releasedMonthlyAmount: number;
}

export interface AdvancedDebtPlanInput {
  debts: readonly ContractAwareDebt[];
  strategy: ExtendedDebtStrategy;
  priorityOrder?: 'avalanche' | 'snowball' | 'custom';
  customOrderIds?: readonly string[];
  fixedExtra?: number;
  lumpSumToday?: number;
  periodicLump?: { amount: number; everyMonths: number; startMonth?: number };
  cashSurplusProjection?: Projection;
  cashSurplusMaxSharePct?: number;
  reserveFloor?: number;
  targetPayoffMonths?: number;
  refinanceOffer?: { targetDebtIds?: readonly string[]; newApr: number; closingFee: number; newMinimum?: number };
  fundingAccountId?: string;
  today: Date;
  maxMonths?: number;
}

export interface AdvancedDebtPlanResult {
  strategy: ExtendedDebtStrategy;
  months: number | null;
  payoff: string | null;
  totalInterest: number;
  totalFees: number;
  totalPaid: number;
  balances: number[];
  order: PlanOrderStep[];
  legs: ProposedDebtPaymentLeg[];
  releasedCash: ReleasedCashStep[];
  negativeAmortizationIds: string[];
  noMinimumOutstandingIds: string[];
  requiredExtraForTarget?: number;
  targetFeasible?: boolean;
  infeasibleReason?: string;
  assumptions: string[];
}

const monthDateStr = (today: Date, monthOffset: number): string => {
  const target = new Date(today.getFullYear(), today.getMonth() + monthOffset, Math.min(28, today.getDate()));
  return iso(target);
};

const monthKey = (today: Date, monthOffset: number): string => monthDateStr(today, monthOffset).slice(0, 7);

/**
 * Enriches `PlanDebt[]` with contractual schedule installments, native currencies, and optional
 * user-configured contract terms (`P6-01`, `A34`, `A64`). Never infers fees or lender permissions.
 */
export function buildContractAwareDebts(params: {
  baseDebts: readonly PlanDebt[];
  accounts: readonly Account[];
  transactions: readonly Transaction[];
  loanPaymentOverrides: LoanPaymentOverrides;
  settings: DebtPlanSettings;
  today: Date;
  conversionRates?: Record<string, number>;
}): ContractAwareDebt[] {
  const { baseDebts, accounts, transactions, loanPaymentOverrides, settings, today, conversionRates } = params;
  const accountById = new Map(accounts.map(a => [a.id, a]));
  const todayStr = iso(today);

  return baseDebts.map(d => {
    const acc = accountById.get(d.id);
    const currency: Currency = acc?.currency ?? (getMainCurrency() as Currency);
    const contract = settings.contracts?.[d.id];
    const hasCustomOverride = !!settings.overrides?.[d.id] && (settings.overrides[d.id].rate !== undefined || settings.overrides[d.id].payment !== undefined);

    let basis: ContractAwareDebt['basis'] = d.minimum <= 0.005 ? 'zero-minimum' : 'constant-apr-approx';
    let schedulePayments: ContractAwareDebt['schedulePayments'];
    let warning: string | undefined;

    if (acc?.type === 'Loan' && !hasCustomOverride) {
      const posted = transactions.filter(tx => tx.accountId === acc.id && tx.date.slice(0, 10) <= todayStr);
      const sched = generateAmortizationSchedule(acc, posted, loanPaymentOverrides[acc.id] || {}, today)
        .filter(p => p.status !== 'Paid' && (p.remainingAmount ?? p.totalPayment) > 0.005);
      if (sched.length > 0) {
        basis = 'contract-schedule';
        schedulePayments = sched.slice(0, 120).map((p, idx) => ({
          month: idx + 1,
          date: p.date,
          totalPayment: round2(p.status === 'Partial' ? (p.remainingAmount ?? p.totalPayment) : p.totalPayment),
          principal: round2(p.status === 'Partial' ? (p.remainingPrincipal ?? p.principal) : p.principal),
          interest: round2(p.status === 'Partial' ? (p.remainingInterest ?? p.interest) : p.interest),
        }));
      }
    }

    if (d.minimum <= 0.005 && !d.excluded) {
      warning = d.rate === 0
        ? '0% with no minimum payment — remains outstanding unless extra or lump sum allocates to it.'
        : 'No minimum payment configured — interest continues accruing until paid.';
    }

    return {
      ...d,
      currency,
      nativeBalance: conversionRates ? round2(d.balance) : round2(Math.abs(acc?.balance ?? d.balance)),
      basis,
      ...(schedulePayments ? { schedulePayments } : {}),
      ...(contract ? { contract } : {}),
      ...(warning ? { warning } : {}),
    };
  });
}

/**
 * Deterministic multi-strategy debt payoff simulator supporting contractual holidays, teaser/rate resets,
 * optional early-repayment fees, periodic lump sums, cash-surplus sweeps above protected reserves,
 * target-date solving, refinance comparisons, and custom priorities (`P6-01`, `P6-02`, `A63`–`A65`).
 */
export function simulateAdvancedDebtPlan(input: AdvancedDebtPlanInput): AdvancedDebtPlanResult {
  const {
    debts,
    strategy,
    priorityOrder = strategy === 'snowball' ? 'snowball' : strategy === 'custom' ? 'custom' : 'avalanche',
    customOrderIds = [],
    fixedExtra = 0,
    lumpSumToday = 0,
    periodicLump,
    cashSurplusProjection,
    cashSurplusMaxSharePct = 50,
    reserveFloor = 0,
    targetPayoffMonths,
    refinanceOffer,
    fundingAccountId,
    today,
    maxMonths = HORIZON_MONTHS,
  } = input;

  const activeDebts = debts.filter(d => !d.excluded && d.balance > 0.005);
  if (activeDebts.length === 0) {
    return {
      strategy,
      months: 0,
      payoff: monthKey(today, 0),
      totalInterest: 0,
      totalFees: 0,
      totalPaid: 0,
      balances: [0],
      order: [],
      legs: [],
      releasedCash: [],
      negativeAmortizationIds: [],
      noMinimumOutstandingIds: [],
      assumptions: [],
    };
  }

  // Target-date solver delegates cleanly to find minimum monthly extra required (`P6-02`).
  if (strategy === 'target-date' && targetPayoffMonths && targetPayoffMonths > 0) {
    const targetM = Math.max(1, Math.min(maxMonths, Math.round(targetPayoffMonths)));
    const testAt = (candidateExtra: number) => simulateAdvancedDebtPlan({
      ...input,
      strategy: priorityOrder === 'snowball' ? 'snowball' : priorityOrder === 'custom' ? 'custom' : 'avalanche',
      fixedExtra: candidateExtra,
      targetPayoffMonths: undefined,
    });
    const zeroTry = testAt(0);
    if (zeroTry.months !== null && zeroTry.months <= targetM) {
      return { ...zeroTry, strategy: 'target-date', requiredExtraForTarget: 0, targetFeasible: true };
    }
    const totalNow = activeDebts.reduce((s, d) => safeAdd(s, d.balance), 0);
    let lo = 0;
    let hi = Math.max(100, round2((totalNow * 1.5) / targetM + 500));
    let best: AdvancedDebtPlanResult | null = null;
    for (let iter = 0; iter < 22; iter += 1) {
      const mid = round2((lo + hi) / 2);
      const attempt = testAt(mid);
      if (attempt.months !== null && attempt.months <= targetM) {
        best = attempt;
        hi = mid;
      } else {
        lo = mid;
      }
    }
    const solvedExtra = round2(hi);
    const finalRun = best ?? testAt(solvedExtra);
    const feasible = finalRun.months !== null && finalRun.months <= targetM;
    return {
      ...finalRun,
      strategy: 'target-date',
      requiredExtraForTarget: solvedExtra,
      targetFeasible: feasible,
      ...(!feasible ? { infeasibleReason: `Cannot clear all debts in ${targetM} months even at ${solvedExtra}/mo extra.` } : {}),
    };
  }

  const refTargetSet = refinanceOffer?.targetDebtIds?.length
    ? new Set(refinanceOffer.targetDebtIds)
    : new Set(activeDebts.map(d => d.id));

  let totalFees = 0;
  let totalInterest = 0;
  let totalPaid = 0;
  const assumptions: string[] = [];

  if (activeDebts.some(d => d.basis === 'constant-apr-approx')) {
    assumptions.push('Debts without an amortization schedule use monthly compounding at APR/12.');
  }
  if (strategy === 'refinance' && refinanceOffer) {
    assumptions.push(`Simulated refinance comparison at ${refinanceOffer.newApr}% APR with ${round2(refinanceOffer.closingFee)} closing fee (saved accounts unchanged).`);
  }

  const live = activeDebts.map(d => {
    const isRef = strategy === 'refinance' && refinanceOffer && refTargetSet.has(d.id);
    const closingFee = isRef ? round2(Math.max(0, refinanceOffer!.closingFee / Math.max(1, refTargetSet.size))) : 0;
    if (closingFee > 0) totalFees = round2(safeAdd(totalFees, closingFee));
    return {
      id: d.id,
      name: d.name,
      startBalance: round2(d.balance),
      balance: round2(d.balance),
      rate: isRef ? Math.max(0, refinanceOffer!.newApr) : d.rate,
      minimum: round2(Math.max(0, isRef && refinanceOffer!.newMinimum !== undefined ? refinanceOffer!.newMinimum : d.minimum)),
      interestPaid: 0,
      contract: d.contract,
      schedulePayments: d.schedulePayments,
      holidaySet: new Set(d.contract?.paymentHolidays ?? []),
      clearedMonth: null as number | null,
      negativeAmortized: false,
      cutoffMonth: d.contract?.payoffCutoffMonths,
    };
  });

  const customRank = new Map(customOrderIds.map((id, i) => [id, i]));
  const prioritySort = (a: typeof live[number], b: typeof live[number]) => {
    if (priorityOrder === 'custom') {
      const ra = customRank.has(a.id) ? customRank.get(a.id)! : 9999;
      const rb = customRank.has(b.id) ? customRank.get(b.id)! : 9999;
      if (ra !== rb) return ra - rb;
    }
    if (priorityOrder === 'snowball') {
      return a.balance - b.balance || b.rate - a.rate || a.id.localeCompare(b.id);
    }
    return b.rate - a.rate || a.balance - b.balance || a.id.localeCompare(b.id);
  };

  const balances = [round2(live.reduce((s, d) => safeAdd(s, d.balance), 0))];
  const order: PlanOrderStep[] = [];
  const legs: ProposedDebtPaymentLeg[] = [];
  const releasedCash: ReleasedCashStep[] = [];

  // Optional lump sum today (`month === 0`)
  const todayStr = iso(today);
  const lumpPoolStart = strategy === 'minimums' ? 0 : round2(Math.max(0, lumpSumToday));
  if (lumpPoolStart > 0.005) {
    let pool = lumpPoolStart;
    for (const d of [...live].filter(x => x.balance > 0.005).sort(prioritySort)) {
      if (pool <= 0.005) break;
      const feePct = d.contract?.earlyRepaymentFeePct ?? 0;
      const maxBeforeFee = feePct > 0 ? round2(pool / (1 + feePct / 100)) : pool;
      const principalPay = round2(Math.min(maxBeforeFee, d.balance));
      const fee = feePct > 0 ? round2(principalPay * (feePct / 100)) : 0;
      const total = round2(principalPay + fee);
      d.balance = round2(Math.max(0, d.balance - principalPay));
      pool = round2(Math.max(0, pool - total));
      totalFees = round2(safeAdd(totalFees, fee));
      totalPaid = round2(safeAdd(totalPaid, total));
      legs.push({
        month: 0,
        date: todayStr,
        debtId: d.id,
        debtName: d.name,
        scheduledMinimum: 0,
        extraPaid: 0,
        lumpPaid: principalPay,
        totalPayment: total,
        principalPaid: principalPay,
        interestPaid: 0,
        feePaid: fee,
        endingBalance: d.balance,
        fundedByAccountId: fundingAccountId,
      });
      if (d.balance <= 0.005) {
        d.balance = 0;
        d.clearedMonth = 0;
        order.push({ id: d.id, name: d.name, month: 0, interestPaid: 0 });
      }
    }
    balances[0] = round2(live.reduce((s, d) => safeAdd(s, d.balance), 0));
  }

  // Monthly headroom map when `strategy === 'cash-surplus'`
  const monthlyCashHeadroom = new Map<number, number>();
  if (strategy === 'cash-surplus' && cashSurplusProjection) {
    for (let m = 1; m <= 60; m += 1) {
      const mKey = monthKey(today, m);
      const monthDays = cashSurplusProjection.days.filter(day => day.date.startsWith(mKey));
      if (monthDays.length === 0) continue;
      const minInMonth = Math.min(...monthDays.map(day => round2((day.cash ?? day.total) - (day.reservedCash ?? 0))));
      const safeAboveFloor = Math.max(0, round2(minInMonth - reserveFloor));
      const sweep = round2(safeAboveFloor * Math.min(100, Math.max(0, cashSurplusMaxSharePct)) / 100);
      monthlyCashHeadroom.set(m, sweep);
    }
  }

  const baseMonthlyBudget = round2(activeDebts.reduce((s, d) => safeAdd(s, d.minimum), 0));
  let month = 0;

  while (live.some(d => d.balance > 0.005) && month < maxMonths) {
    month += 1;
    const legDate = monthDateStr(today, month);

    // Emit freed contractual minimum cash in the month AFTER a debt was verified cleared (`A65`)
    for (const d of live) {
      if (d.clearedMonth !== null && d.clearedMonth === month - 1 && d.minimum > 0) {
        releasedCash.push({
          month,
          date: legDate,
          debtId: d.id,
          debtName: d.name,
          releasedMonthlyAmount: d.minimum,
        });
      }
    }

    // 1. Update rates for effective-date rate resets & accrue monthly interest (unless capped by cutoff)
    const interestThisMonth = new Map<string, number>();
    for (const d of live) {
      if (d.balance <= 0.005) continue;
      const rateChange = d.contract?.effectiveRateChanges?.find(rc => rc.effectiveMonth === month);
      if (rateChange) d.rate = Math.max(0, rateChange.newRate);
      const charge = round2(safeMultiply(d.balance, d.rate) / 1200);
      interestThisMonth.set(d.id, charge);
      d.balance = round2(safeAdd(d.balance, charge));
      d.interestPaid = round2(safeAdd(d.interestPaid, charge));
      totalInterest = round2(safeAdd(totalInterest, charge));
    }

    // 2. Determine total pool available this month
    const isMinimumOnly = strategy === 'minimums';
    let periodicAddon = 0;
    if (!isMinimumOnly && strategy === 'periodic-lump' && periodicLump && periodicLump.amount > 0 && periodicLump.everyMonths > 0) {
      const startM = periodicLump.startMonth ?? periodicLump.everyMonths;
      if (month >= startM && (month - startM) % periodicLump.everyMonths === 0) {
        periodicAddon = round2(periodicLump.amount);
      }
    }
    const surplusAddon = !isMinimumOnly && strategy === 'cash-surplus'
      ? (monthlyCashHeadroom.get(month) ?? 0)
      : 0;
    const fixedAddon = isMinimumOnly ? 0 : round2(Math.max(0, fixedExtra));

    // Rollover budget starts from full active-debt minimums so cleared debts roll their freed minimums into active targets!
    let extraPool = round2(safeAdd(fixedAddon, safeAdd(periodicAddon, surplusAddon)));
    let freedMinRollover = isMinimumOnly
      ? 0
      : round2(live.filter(d => d.balance <= 0.005).reduce((s, d) => safeAdd(s, d.minimum), 0));

    // Add contractual balloon amount if configured for this month
    const scheduledPaidByDebt = new Map<string, { min: number; balloon: number }>();
    for (const d of live) {
      if (d.balance <= 0.005) continue;
      if (d.holidaySet.has(month)) {
        scheduledPaidByDebt.set(d.id, { min: 0, balloon: 0 });
        continue;
      }
      const schedMatch = d.schedulePayments?.find(sp => sp.month === month);
      const contractMin = schedMatch ? schedMatch.totalPayment : d.minimum;
      const payMin = round2(Math.min(contractMin, d.balance));
      const balloonDue = d.contract?.balloonAmount && d.contract.balloonMonth === month
        ? round2(Math.min(d.contract.balloonAmount, Math.max(0, d.balance - payMin)))
        : 0;
      const totalContractPay = round2(payMin + balloonDue);
      const balanceBeforePay = d.balance;
      d.balance = round2(Math.max(0, d.balance - totalContractPay));
      if (d.balance > balanceBeforePay - (interestThisMonth.get(d.id) ?? 0) + 0.005 && payMin > 0 && totalContractPay < (interestThisMonth.get(d.id) ?? 0)) {
        d.negativeAmortized = true;
      }
      if (!isMinimumOnly && payMin < d.minimum) {
        freedMinRollover = round2(safeAdd(freedMinRollover, d.minimum - payMin));
      }
      scheduledPaidByDebt.set(d.id, { min: payMin, balloon: balloonDue });
    }

    let discretionaryPool = isMinimumOnly ? 0 : round2(safeAdd(extraPool, freedMinRollover));
    const extraPaidByDebt = new Map<string, { extra: number; fee: number }>();

    if (!isMinimumOnly && discretionaryPool > 0.005) {
      for (const d of [...live].filter(x => x.balance > 0.005).sort(prioritySort)) {
        if (discretionaryPool <= 0.005) break;
        const feePct = d.contract?.earlyRepaymentFeePct ?? 0;
        const capBeforeFee = feePct > 0 ? round2(discretionaryPool / (1 + feePct / 100)) : discretionaryPool;
        const applyExtra = round2(Math.min(capBeforeFee, d.balance));
        const fee = applyExtra > 0.005 && feePct > 0 ? round2(applyExtra * (feePct / 100)) : 0;
        d.balance = round2(Math.max(0, d.balance - applyExtra));
        discretionaryPool = round2(Math.max(0, discretionaryPool - applyExtra - fee));
        totalFees = round2(safeAdd(totalFees, fee));
        extraPaidByDebt.set(d.id, { extra: applyExtra, fee });
      }
    }

    // Record dated proposed legs & settlement tracking
    for (const d of live) {
      const sched = scheduledPaidByDebt.get(d.id);
      const ext = extraPaidByDebt.get(d.id);
      const minAmt = sched?.min ?? 0;
      const balloonAmt = sched?.balloon ?? 0;
      const extAmt = ext?.extra ?? 0;
      const feeAmt = ext?.fee ?? 0;
      const paySum = round2(minAmt + balloonAmt + extAmt);
      if (paySum > 0.005 || feeAmt > 0.005) {
        const interestPart = round2(Math.min(paySum, interestThisMonth.get(d.id) ?? 0));
        const principalPart = round2(Math.max(0, paySum - interestPart));
        totalPaid = round2(safeAdd(totalPaid, paySum + feeAmt));
        legs.push({
          month,
          date: legDate,
          debtId: d.id,
          debtName: d.name,
          scheduledMinimum: minAmt,
          extraPaid: extAmt,
          lumpPaid: balloonAmt + (periodicAddon > 0 && extAmt > 0 ? Math.min(extAmt, periodicAddon) : 0),
          totalPayment: round2(paySum + feeAmt),
          principalPaid: principalPart,
          interestPaid: interestPart,
          feePaid: feeAmt,
          endingBalance: d.balance,
          fundedByAccountId: fundingAccountId,
        });
      }

      if (d.balance <= 0.005 && d.clearedMonth === null) {
        d.balance = 0;
        d.clearedMonth = month;
        const flatFee = d.contract?.earlyRepaymentFeeFlat && month < (d.schedulePayments?.length ?? 999)
          ? round2(d.contract.earlyRepaymentFeeFlat)
          : 0;
        if (flatFee > 0) totalFees = round2(safeAdd(totalFees, flatFee));
        order.push({ id: d.id, name: d.name, month, interestPaid: d.interestPaid });
      }
    }

    balances.push(round2(live.reduce((s, d) => safeAdd(s, d.balance), 0)));
  }

  // Emit released cash for debts cleared in the final payoff month (month + 1, A65).
  const finalReleaseDate = monthDateStr(today, month + 1);
  for (const d of live) {
    if (d.clearedMonth !== null && d.clearedMonth === month && d.minimum > 0 && !releasedCash.some(r => r.debtId === d.id)) {
      releasedCash.push({
        month: month + 1,
        date: finalReleaseDate,
        debtId: d.id,
        debtName: d.name,
        releasedMonthlyAmount: d.minimum,
      });
    }
  }

  const allCleared = live.every(d => d.balance <= 0.005);
  const negativeAmortizationIds = live.filter(d => d.negativeAmortized || (d.balance > d.startBalance + 0.005)).map(d => d.id);
  const noMinimumOutstandingIds = live.filter(d => d.balance > 0.005 && d.minimum <= 0.005).map(d => d.id);
  const budgetNote = baseMonthlyBudget <= 0.005 && fixedExtra <= 0.005 ? 'No minimum or extra payment configured.' : undefined;

  return {
    strategy,
    months: allCleared ? month : null,
    payoff: allCleared ? monthKey(today, month) : null,
    totalInterest: round2(totalInterest),
    totalFees: round2(totalFees),
    totalPaid: round2(totalPaid),
    balances,
    order,
    legs,
    releasedCash,
    negativeAmortizationIds,
    noMinimumOutstandingIds,
    ...(budgetNote ? { infeasibleReason: budgetNote } : {}),
    assumptions,
  };
}

export interface DebtForecastIntegrationResult {
  baselineProjection: Projection;
  scenarioProjection: Projection;
  baselineLowest: { value: number; date: string } | null;
  scenarioLowest: { value: number; date: string } | null;
  closingCashDelta: number;
  isLiquiditySafe: boolean;
  firstBreachDate: string | null;
  releasedAnnualCash: number;
}

/**
 * Integrates proposed debt payoff payment legs with crystal's unified `forecastFromData` cash walk (`P6-03`, `A63`, `A65`):
 * - Strips synthetic card/loan baseline installments ONLY for debts replaced in this scenario to prevent double-counting.
 * - Injects dated strategy payment legs from the selected funding account until verified payoff zero.
 */
export function integrateDebtPlanWithForecast(params: {
  data: ForecastData;
  selectedAccounts: Account[];
  goals: FinancialGoal[];
  activeGoalIds: string[];
  today: Date;
  end: Date;
  convert: Converter;
  planResult: AdvancedDebtPlanResult;
  replaceDebtIds: ReadonlySet<string>;
  fundingAccountId: string;
  globalCushion?: number;
  goalOrder?: readonly string[];
  cushionPolicy?: ReserveCushionPolicy;
}): DebtForecastIntegrationResult {
  const {
    data,
    selectedAccounts,
    goals,
    activeGoalIds,
    today,
    end,
    convert,
    planResult,
    replaceDebtIds,
    fundingAccountId,
    globalCushion = 0,
    goalOrder,
    cushionPolicy,
  } = params;

  const endStr = iso(end);
  const baselineProjection = forecastFromData(
    data,
    selectedAccounts,
    goals,
    activeGoalIds,
    today,
    end,
    convert,
    NO_ASSUMPTIONS,
    { goalOrder, globalCushion, cushionPolicy },
  );

  const mainCurrency = getMainCurrency() as Currency;
  const suppressedIds = [...replaceDebtIds];

  const strategyBills = planResult.legs
    .filter(leg => leg.date <= endStr && leg.totalPayment > 0.005)
    .map((leg, idx) => ({
      id: `debt-scen-${leg.debtId}-${leg.month}-${idx}`,
      description: `Debt plan: ${leg.debtName}`,
      amount: -round2(leg.totalPayment),
      type: 'payment' as const,
      currency: mainCurrency,
      dueDate: leg.date,
      status: 'unpaid' as const,
      accountId: leg.fundedByAccountId || fundingAccountId,
    }));

  const scenarioProjection = forecastFromData(
    {
      ...data,
      bills: [...data.bills, ...strategyBills],
    },
    selectedAccounts,
    goals,
    activeGoalIds,
    today,
    end,
    convert,
    NO_ASSUMPTIONS,
    { goalOrder, globalCushion, cushionPolicy, suppressDebtAccountIds: suppressedIds },
  );

  const baseClose = round2(baselineProjection.days.at(-1)?.cash ?? baselineProjection.days.at(-1)?.total ?? baselineProjection.start);
  const scenClose = round2(scenarioProjection.days.at(-1)?.cash ?? scenarioProjection.days.at(-1)?.total ?? scenarioProjection.start);
  const baseLow = lowestPoint(baselineProjection.days);
  const scenLow = lowestPoint(scenarioProjection.days);

  const breachDay = scenarioProjection.days.find(d => {
    const cash = round2(d.cash ?? d.total);
    const reserved = round2(d.reservedCash ?? 0);
    return cash - reserved < globalCushion - 0.005 || cash < -0.005;
  });

  const releasedAnnualCash = round2(
    planResult.releasedCash
      .filter(rc => rc.date <= endStr)
      .reduce((s, rc) => {
        const d = parseLocalDate(rc.date);
        const monthsInHorizon = Math.max(
          1,
          (end.getFullYear() - d.getFullYear()) * 12 + (end.getMonth() - d.getMonth()) + (end.getDate() >= d.getDate() ? 1 : 0),
        );
        return safeAdd(s, safeMultiply(rc.releasedMonthlyAmount, monthsInHorizon));
      }, 0),
  );

  return {
    baselineProjection,
    scenarioProjection,
    baselineLowest: baseLow,
    scenarioLowest: scenLow,
    closingCashDelta: round2(safeAdd(scenClose, -baseClose)),
    isLiquiditySafe: !breachDay,
    firstBreachDate: breachDay?.date ?? null,
    releasedAnnualCash,
  };
}

/** Builds a non-mutating `ForecastScenario` snapshot from a Debt Payoff strategy (`P6-03`, `A63`, `A65`). */
export function buildDebtForecastScenario(params: {
  name: string;
  baselineRevision: string;
  planResult: AdvancedDebtPlanResult;
  fundingAccountId: string;
  fixedExtra?: number;
  replaceDebtIds?: readonly string[];
  today: Date;
}): Omit<ForecastScenario, 'id'> {
  const { name, baselineRevision, planResult, fundingAccountId, fixedExtra = 0, replaceDebtIds, today: _today } = params;
  void fixedExtra;
  void _today;
  const nowIso = new Date().toISOString();
  const suppressedIds = replaceDebtIds?.length
    ? [...new Set(replaceDebtIds)]
    : [...new Set(planResult.legs.map(l => l.debtId))];

  // Emit dated one-time strategy payment legs so Forecast reproduces the debt trajectory accurately
  // and automatically stops charging once each debt hits zero (`A63`, `A65`).
  const changes: ForecastScenarioChange[] = planResult.legs
    .filter(leg => leg.totalPayment > 0.005)
    .slice(0, 360)
    .map((leg, idx) => ({
      id: `chg-debt-leg-${leg.debtId}-${leg.month}-${idx}`,
      kind: 'add-event' as const,
      label: `Debt plan: ${leg.debtName}`,
      amount: -round2(leg.totalPayment),
      date: leg.date,
      cadence: 'one-time' as const,
      accountId: leg.fundedByAccountId || fundingAccountId,
    }));

  return {
    name,
    description: `Debt strategy overlay (${planResult.strategy}) — payoff ${planResult.payoff ?? 'open'}, total interest ${planResult.totalInterest.toFixed(2)}. Contractual minimums kept intact.`,
    version: 1,
    baselineRevision,
    createdAt: nowIso,
    updatedAt: nowIso,
    assumptions: {
      incomeChange: 0,
      marketReturn: 0,
      inflation: 0,
      excludeConditionalIncome: false,
      creditedInterestOnly: true,
    },
    changes,
    suppressDebtAccountIds: suppressedIds,
  };
}
