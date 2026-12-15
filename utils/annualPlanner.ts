import { parseLocalDate, round2, safeAdd } from '../utils';
import type { Account, BillPayment, Budget, Currency, FinancialGoal, RecurringTransaction } from '../types';
import type { ForecastEvent, Projection } from './forecastModel';
import { addDays, iso, scheduledIncomeDetails, type Converter } from './scheduleModel';
import { isSpendingAllowance } from './spendingAllowances';
import type { Trip } from './trips';

export type AnnualHorizonMonths = 12 | 24 | 36;

export const ANNUAL_HORIZONS: { id: AnnualHorizonMonths; label: string }[] = [
  { id: 12, label: '12 months' },
  { id: 24, label: '24 months' },
  { id: 36, label: '36 months' },
];

export interface AnnualDraftIntention {
  id: string;
  name: string;
  /** Positive for expected inflow, negative for planned outflow. */
  amount: number;
  cadence: 'one-time' | 'monthly';
  /** YYYY-MM start month. */
  startMonth: string;
  /** Optional YYYY-MM end month (for monthly cadence). */
  endMonth?: string;
  accountId?: string;
  categoryName?: string;
  enabled: boolean;
}

export interface AnnualMonthRow {
  month: string; // YYYY-MM
  label: string;
  openingCash: number;
  closingCash: number;
  closingTotal: number;
  minCash: number;
  minDate: string;
  dipsBelowBuffer: boolean;
  /** Positive external/scheduled inflows (excluding internal scope transfers). */
  grossIncome: number;
  conditionalIncome: number;
  contractualCommitments: number;
  plannedEverydaySpending: number;
  majorExpensesAndGoals: number;
  investmentAndReserveMoves: number;
  internalTransferVolume: number;
  /** Exact net cash change on operating cash (`closingCash - openingCash`, up to valuation). */
  netCashSurplus: number;
  /** Cash surplus after earmarking goal reserve allocations/investment moves. */
  discretionarySurplus: number;
  /** Analytics-only reference budget total for the calendar month (NEVER deducted from cash). */
  budgetBenchmark: number;
  /** Optional baseline comparison closing cash (e.g. Expected baseline). */
  baselineClosingCash?: number;
  /** Draft intention delta (overlay only, zero side effects on baseline). */
  draftDelta: number;
  draftNetSurplus: number;
  draftClosingCash: number;
  eventCount: number;
  drivers: { label: string; amount: number }[];
}

export interface AnnualLinkedEntity {
  id: string;
  kind: 'goal' | 'schedule' | 'trip';
  title: string;
  statusLabel: string;
  plannedTotalInHorizon: number;
  targetOrSpendAmount?: number;
  nextDate?: string;
  isUnscheduledTrip?: boolean;
  sourceId: string;
}

export interface AnnualPlanSummary {
  months: AnnualMonthRow[];
  totalGrossIncome: number;
  totalContractual: number;
  totalEverydaySpending: number;
  totalMajorAndGoals: number;
  totalInvestmentAndReserveMoves: number;
  totalNetCashSurplus: number;
  totalBudgetBenchmark: number;
  openingCash: number;
  closingCash: number;
  lowestMonthCash: { month: string; value: number; date: string } | null;
  draftEndDelta: number;
  truncatedAt?: string;
  linkedEntities: AnnualLinkedEntity[];
}

const monthLabel = (ym: string) =>
  parseLocalDate(`${ym}-01`).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });

export function annualHorizonEnd(today: Date, months: AnnualHorizonMonths): Date {
  return new Date(today.getFullYear(), today.getMonth() + months, 0);
}

function isInternalTransfer(event: ForecastEvent): boolean {
  return event.legs.length > 1
    && event.legs.every(leg => leg.accountId !== null)
    && Math.abs(event.amount) < 0.005;
}

function monthBudgetBenchmark(budgets: readonly Budget[], ym: string, convert: Converter): number {
  const monthKey = String(Number(ym.slice(5, 7)));
  let total = 0;
  for (const b of budgets) {
    const raw = b.seasonalAmounts?.[monthKey] ?? b.amount;
    if (raw > 0) total = round2(safeAdd(total, convert(raw, b.currency)));
  }
  return round2(total);
}

/**
 * Builds the Annual Financial Planner breakdown (P5-07) directly from the unified Forecast projection:
 * classifies inflows, contractual obligations, explicit weekly spending allowances, major/goal outlays,
 * investment/reserve moves, and intra-month minimum cash risk (A71) while keeping Budgets and
 * unassigned draft intentions strictly non-mutating.
 */
export function buildAnnualPlan(params: {
  projection: Projection;
  baselineProjection?: Projection;
  accounts: readonly Account[];
  recurringTransactions: readonly RecurringTransaction[];
  billsAndPayments: readonly BillPayment[];
  goals: readonly FinancialGoal[];
  trips: readonly Trip[];
  budgets?: readonly Budget[];
  convert: Converter;
  today: Date;
  monthsCount: AnnualHorizonMonths;
  globalCushion?: number;
  draftIntentions?: readonly AnnualDraftIntention[];
}): AnnualPlanSummary {
  const {
    projection,
    baselineProjection,
    accounts,
    recurringTransactions,
    billsAndPayments,
    goals,
    trips,
    budgets = [],
    convert,
    today,
    monthsCount,
    globalCushion = 0,
    draftIntentions = [],
  } = params;

  const accountById = new Map(accounts.map(a => [a.id, a]));
  const recurringById = new Map(recurringTransactions.map(r => [r.id, r]));
  const horizonStartYm = iso(today).slice(0, 7);
  const horizonMonths: string[] = [];
  for (let i = 0; i < monthsCount; i += 1) {
    const d = new Date(today.getFullYear(), today.getMonth() + i, 1);
    horizonMonths.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }
  const monthSet = new Set(horizonMonths);

  const daysByMonth = new Map<string, typeof projection.days>();
  for (const day of projection.days) {
    const ym = day.date.slice(0, 7);
    if (!monthSet.has(ym)) continue;
    const list = daysByMonth.get(ym) ?? [];
    list.push(day);
    daysByMonth.set(ym, list);
  }

  const baseDaysByMonth = new Map<string, number>();
  if (baselineProjection) {
    for (const day of baselineProjection.days) {
      baseDaysByMonth.set(day.date.slice(0, 7), round2(day.cash ?? day.total));
    }
  }

  let runningOpeningCash = round2(projection.start);
  let cumulativeDraftDelta = 0;

  let totalGrossIncome = 0;
  let totalContractual = 0;
  let totalEverydaySpending = 0;
  let totalMajorAndGoals = 0;
  let totalInvestmentAndReserveMoves = 0;
  let totalBudgetBenchmark = 0;
  let lowestMonthCash: AnnualPlanSummary['lowestMonthCash'] = null;

  const months: AnnualMonthRow[] = [];

  for (const ym of horizonMonths) {
    const days = daysByMonth.get(ym);
    if (!days || days.length === 0) break;

    const openingCash = round2(runningOpeningCash);
    const lastDay = days[days.length - 1];
    const closingTotal = round2(lastDay.total);
    const closingCash = round2(lastDay.cash ?? lastDay.total);
    runningOpeningCash = closingCash;

    let minCash = closingCash;
    let minDate = lastDay.date;
    let grossIncome = 0;
    let conditionalIncome = 0;
    let contractualCommitments = 0;
    let plannedEverydaySpending = 0;
    let majorExpensesAndGoals = 0;
    let investmentAndReserveMoves = 0;
    let internalTransferVolume = 0;
    let eventCount = 0;
    const driverMap = new Map<string, number>();

    for (const day of days) {
      const dCash = round2(day.cash ?? day.total);
      if (dCash < minCash - 0.005 || (Math.abs(dCash - minCash) < 0.005 && day.date < minDate)) {
        minCash = dCash;
        minDate = day.date;
      }

      for (const e of day.events) {
        eventCount += 1;
        if (isInternalTransfer(e)) {
          const moved = e.legs.reduce((s, l) => (l.amount > 0 ? safeAdd(s, l.amount) : s), 0);
          internalTransferVolume = round2(safeAdd(internalTransferVolume, moved));
          const toAcc = e.toAccountId ? accountById.get(e.toAccountId) : undefined;
          if (e.kind === 'goal' || (toAcc && (toAcc.type === 'Investment' || toAcc.type === 'Savings'))) {
            investmentAndReserveMoves = round2(safeAdd(investmentAndReserveMoves, moved));
          }
          continue;
        }

        if (e.amount > 0) {
          grossIncome = round2(safeAdd(grossIncome, e.amount));
          if (e.certainty === 'conditional' || scheduledIncomeDetails(e.occurrence)?.conditional) {
            conditionalIncome = round2(safeAdd(conditionalIncome, e.amount));
          }
        } else if (e.amount < 0) {
          const absOut = Math.abs(e.amount);
          const rec = e.occurrence?.source === 'recurring' ? recurringById.get(e.occurrence.sourceId) : undefined;
          const destAcc = e.toAccountId ? accountById.get(e.toAccountId) : undefined;

          if ((rec && isSpendingAllowance(rec)) || e.certainty === 'estimated') {
            plannedEverydaySpending = round2(safeAdd(plannedEverydaySpending, absOut));
          } else if (
            e.kind === 'loan'
            || e.kind === 'card'
            || e.kind === 'property'
            || e.sourceDomain === 'warrant-tax'
            || e.certainty === 'contractual'
            || (e.kind === 'recurring' && (!destAcc || destAcc.type !== 'Investment'))
          ) {
            contractualCommitments = round2(safeAdd(contractualCommitments, absOut));
          } else if (e.kind === 'goal' && e.goalOccurrence?.flow === 'move') {
            investmentAndReserveMoves = round2(safeAdd(investmentAndReserveMoves, absOut));
          } else if (destAcc && (destAcc.type === 'Investment' || destAcc.subType === 'Pension Fund')) {
            investmentAndReserveMoves = round2(safeAdd(investmentAndReserveMoves, absOut));
          } else {
            majorExpensesAndGoals = round2(safeAdd(majorExpensesAndGoals, absOut));
          }
        }

        const driverLabel = e.description.replace(/ \(contribution\)$/, '').replace(/\s*#\d+.*$/, '');
        driverMap.set(driverLabel, round2(safeAdd(driverMap.get(driverLabel) ?? 0, e.amount)));
      }
    }

    if (!lowestMonthCash || minCash < lowestMonthCash.value - 0.005) {
      lowestMonthCash = { month: ym, value: minCash, date: minDate };
    }

    const netCashSurplus = round2(safeAdd(closingCash, -openingCash));
    const discretionarySurplus = round2(safeAdd(netCashSurplus, -investmentAndReserveMoves));
    const budgetBenchmark = monthBudgetBenchmark(budgets, ym, convert);

    let draftDelta = 0;
    for (const draft of draftIntentions) {
      if (!draft.enabled || Math.abs(draft.amount) < 0.005) continue;
      if (draft.cadence === 'one-time') {
        if (draft.startMonth === ym) draftDelta = round2(safeAdd(draftDelta, draft.amount));
      } else {
        if (ym >= draft.startMonth && (!draft.endMonth || ym <= draft.endMonth)) {
          draftDelta = round2(safeAdd(draftDelta, draft.amount));
        }
      }
    }
    cumulativeDraftDelta = round2(safeAdd(cumulativeDraftDelta, draftDelta));

    const drivers = [...driverMap.entries()]
      .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
      .slice(0, 4)
      .map(([label, amount]) => ({ label, amount }));

    totalGrossIncome = round2(safeAdd(totalGrossIncome, grossIncome));
    totalContractual = round2(safeAdd(totalContractual, contractualCommitments));
    totalEverydaySpending = round2(safeAdd(totalEverydaySpending, plannedEverydaySpending));
    totalMajorAndGoals = round2(safeAdd(totalMajorAndGoals, majorExpensesAndGoals));
    totalInvestmentAndReserveMoves = round2(safeAdd(totalInvestmentAndReserveMoves, investmentAndReserveMoves));
    totalBudgetBenchmark = round2(safeAdd(totalBudgetBenchmark, budgetBenchmark));

    months.push({
      month: ym,
      label: monthLabel(ym),
      openingCash,
      closingCash,
      closingTotal,
      minCash,
      minDate,
      dipsBelowBuffer: minCash < -0.005 || (globalCushion > 0 && minCash < globalCushion - 0.005),
      grossIncome,
      conditionalIncome,
      contractualCommitments,
      plannedEverydaySpending,
      majorExpensesAndGoals,
      investmentAndReserveMoves,
      internalTransferVolume,
      netCashSurplus,
      discretionarySurplus,
      budgetBenchmark,
      ...(baseDaysByMonth.has(ym) ? { baselineClosingCash: baseDaysByMonth.get(ym) } : {}),
      draftDelta,
      draftNetSurplus: round2(safeAdd(netCashSurplus, draftDelta)),
      draftClosingCash: round2(safeAdd(closingCash, cumulativeDraftDelta)),
      eventCount,
      drivers,
    });
  }

  // Linked entities: Goals, Non-monthly/Major Schedules, and Trips
  const linkedEntities: AnnualLinkedEntity[] = [];

  for (const goal of goals) {
    if (goal.disabled) continue;
    const goalEvents = projection.events.filter(e => e.goalId === goal.id);
    const totalInHorizon = round2(goalEvents.reduce((s, e) => safeAdd(s, Math.abs(e.amount)), 0));
    linkedEntities.push({
      id: `goal:${goal.id}`,
      kind: 'goal',
      title: goal.name,
      statusLabel: goalEvents.length > 0 ? `${goalEvents.length} projected legs` : 'Paused or outside scope',
      plannedTotalInHorizon: totalInHorizon,
      targetOrSpendAmount: convert(goal.amount, goal.currency),
      nextDate: goalEvents[0]?.date,
      sourceId: goal.id,
    });
  }

  for (const rt of recurringTransactions) {
    if (rt.pausedAt || rt.isSkipped || isSpendingAllowance(rt)) continue;
    if (rt.frequency === 'weekly' || rt.frequency === 'biweekly' || rt.frequency === 'monthly') continue;
    const seriesEvents = projection.events.filter(e => e.sourceId === rt.id && e.kind === 'recurring');
    if (seriesEvents.length === 0) continue;
    const totalInHorizon = round2(seriesEvents.reduce((s, e) => safeAdd(s, e.amount), 0));
    linkedEntities.push({
      id: `schedule:${rt.id}`,
      kind: 'schedule',
      title: rt.merchant || rt.description,
      statusLabel: `${rt.frequency} · ${seriesEvents.length}×`,
      plannedTotalInHorizon: totalInHorizon,
      nextDate: seriesEvents[0]?.date,
      sourceId: rt.id,
    });
  }

  for (const trip of trips.slice(0, 6)) {
    const tripBills = billsAndPayments.filter(b => b.tripId === trip.id);
    const plannedTotal = round2(
      tripBills
        .filter(b => b.status !== 'paid' && b.status !== 'cancelled' && b.status !== 'expired' && b.status !== 'withheld')
        .reduce((s, b) => safeAdd(s, convert(Math.abs(b.amount), b.currency)), 0),
    );
    const isFutureOrRecent = trip.end >= `${horizonStartYm}-01` || plannedTotal > 0;
    if (!isFutureOrRecent && linkedEntities.filter(l => l.kind === 'trip').length >= 3) continue;
    linkedEntities.push({
      id: `trip:${trip.id}`,
      kind: 'trip',
      title: trip.name,
      statusLabel: plannedTotal > 0
        ? `${tripBills.length} linked payment(s)`
        : `${trip.start} · history only`,
      plannedTotalInHorizon: plannedTotal,
      targetOrSpendAmount: round2(trip.spend),
      nextDate: tripBills[0]?.dueDate ?? trip.start,
      isUnscheduledTrip: plannedTotal <= 0,
      sourceId: trip.id,
    });
  }

  const endCash = months.at(-1)?.closingCash ?? round2(projection.start);
  const startCash = months[0]?.openingCash ?? round2(projection.start);

  return {
    months,
    totalGrossIncome,
    totalContractual,
    totalEverydaySpending,
    totalMajorAndGoals,
    totalInvestmentAndReserveMoves,
    totalNetCashSurplus: round2(safeAdd(endCash, -startCash)),
    totalBudgetBenchmark,
    openingCash: startCash,
    closingCash: endCash,
    lowestMonthCash,
    draftEndDelta: cumulativeDraftDelta,
    truncatedAt: projection.truncatedAt,
    linkedEntities,
  };
}

export function normalizeAnnualHorizonDate(today: Date, months: AnnualHorizonMonths): Date {
  return addDays(today, Math.min(1827, months * 31));
}
