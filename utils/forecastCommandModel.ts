import { parseLocalDate, round2, safeAdd } from '../utils';
import type { Account } from '../types';
import type { AccountLiquiditySummary } from './forecastLiquidity';
import type { AccountingBridge, Assumptions, ForecastDay, ForecastEvent, Projection } from './forecastModel';
import { NO_ASSUMPTIONS } from './forecastModel';

export type ForecastMode = 'committed' | 'expected' | 'conservative' | 'custom';

export interface ForecastModeMeta {
  id: ForecastMode;
  label: string;
  shortPolicy: string;
  description: string;
}

export const FORECAST_MODE_DETAILS: Record<ForecastMode, ForecastModeMeta> = {
  committed: {
    id: 'committed',
    label: 'Committed',
    shortPolicy: 'Confirmed & contractual only · estimates excluded',
    description: 'Only confirmed ledger rows, contractual debt/card/tax obligations, and scheduled commitments. Spending allowances, conditional inflows, and accrued interest are excluded.',
  },
  expected: {
    id: 'expected',
    label: 'Expected',
    shortPolicy: 'User commitments & explicit estimates · budgets excluded',
    description: 'Scheduled obligations, expected income, active goals, and explicit user spending allowances. Budgets never create or modify cash movements.',
  },
  conservative: {
    id: 'conservative',
    label: 'Conservative',
    shortPolicy: 'No conditional inflows · +10% estimate stress',
    description: 'Excludes conditional inflows, stresses explicit spending allowances by +10% (2% annual expense inflation), and counts credited interest only. Baseline records stay untouched.',
  },
  custom: {
    id: 'custom',
    label: 'Custom',
    shortPolicy: 'Custom what-if stress overlay · budgets excluded',
    description: 'User-configured stress assumptions overlay on top of expected cash flow. Baseline schedule and ledger remain unchanged.',
  },
};

export const FORECAST_MODES: { id: ForecastMode; label: string }[] = [
  { id: 'committed', label: 'Committed' },
  { id: 'expected', label: 'Expected' },
  { id: 'conservative', label: 'Conservative' },
  { id: 'custom', label: 'Custom' },
];

export function assumptionsForMode(mode: ForecastMode, customAssumptions?: Assumptions): Assumptions {
  switch (mode) {
    case 'committed':
      return {
        incomeChange: 0,
        marketReturn: 0,
        inflation: 0,
        excludeConditionalIncome: true,
        excludeSpendingAllowances: true,
        creditedInterestOnly: true,
      };
    case 'expected':
      return { ...NO_ASSUMPTIONS };
    case 'conservative':
      return {
        incomeChange: 0,
        marketReturn: 0,
        inflation: 2,
        allowanceChange: 10,
        excludeConditionalIncome: true,
        creditedInterestOnly: true,
      };
    case 'custom':
    default:
      return customAssumptions ? { ...customAssumptions } : { ...NO_ASSUMPTIONS };
  }
}

export type ChartGranularity = 'daily' | 'weekly' | 'monthly';

export const CHART_GRANULARITIES: { id: ChartGranularity; label: string }[] = [
  { id: 'daily', label: 'Daily' },
  { id: 'weekly', label: 'Weekly' },
  { id: 'monthly', label: 'Monthly' },
];

export interface AggregatedForecastPoint {
  key: string;
  label: string;
  /** Bucket end date plotted along the timeline axis. */
  date: string;
  startDate: string;
  endDate: string;
  openingCash: number;
  closingCash: number;
  closingTotal: number;
  /** True intra-period minimum cash (A71), never masked by month-end recovery. */
  minCash: number;
  minDate: string;
  hasIntraPeriodRisk: boolean;
  hidesLowerDip: boolean;
  cashIn: number;
  cashOut: number;
  netCash: number;
  valuation: number;
  internalMoved: number;
  byAccount: Record<string, number>;
  byAccountMin: Record<string, number>;
  eventsCount: number;
  baselineClosingCash?: number;
  baselineClosingTotal?: number;
}

const monthLabel = (ym: string) =>
  parseLocalDate(`${ym}-01`).toLocaleDateString(undefined, { month: 'short', year: '2-digit' });

const dayShort = (dateStr: string) =>
  parseLocalDate(dateStr).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

function isInternalTransferEvent(event: ForecastEvent): boolean {
  return event.legs.length > 1
    && event.legs.every(leg => leg.accountId !== null)
    && Math.abs(event.amount) < 0.005;
}

/**
 * Aggregates daily projection rows into daily, weekly (7-day blocks from first day), or calendar monthly
 * buckets while preserving true intra-period daily minimum cash and risk markers (P5-02, A71).
 */
export function aggregateForecastBuckets(
  days: readonly ForecastDay[],
  granularity: ChartGranularity,
  cushion = 0,
  baselineDays?: readonly ForecastDay[],
  openingCashStart?: number,
): AggregatedForecastPoint[] {
  if (days.length === 0) return [];

  const baselineByDate = baselineDays
    ? new Map(baselineDays.map(d => [d.date, d]))
    : undefined;

  const grouped: { key: string; label: string; items: ForecastDay[] }[] = [];
  if (granularity === 'daily') {
    for (const d of days) {
      grouped.push({ key: d.date, label: dayShort(d.date), items: [d] });
    }
  } else if (granularity === 'weekly') {
    for (let i = 0; i < days.length; i += 7) {
      const slice = days.slice(i, i + 7);
      const first = slice[0];
      const last = slice[slice.length - 1];
      grouped.push({
        key: `${first.date}..${last.date}`,
        label: slice.length > 1 ? `${dayShort(first.date)}–${dayShort(last.date)}` : dayShort(first.date),
        items: slice,
      });
    }
  } else {
    let currentKey = '';
    let bucket: ForecastDay[] = [];
    for (const d of days) {
      const ym = d.date.slice(0, 7);
      if (ym !== currentKey) {
        if (bucket.length > 0) {
          grouped.push({ key: currentKey, label: monthLabel(currentKey), items: bucket });
        }
        currentKey = ym;
        bucket = [d];
      } else {
        bucket.push(d);
      }
    }
    if (bucket.length > 0) {
      grouped.push({ key: currentKey, label: monthLabel(currentKey), items: bucket });
    }
  }

  let prevClosingCash = openingCashStart ?? round2(days[0].cash ?? days[0].total - (days[0].net ?? 0));

  return grouped.map(group => {
    const first = group.items[0];
    const last = group.items[group.items.length - 1];
    const openingCash = round2(prevClosingCash);
    const closingTotal = round2(last.total);
    const closingCash = round2(last.cash ?? last.total);
    const valuation = round2(last.valuation ?? 0);

    let minCash = closingCash;
    let minDate = last.date;
    let cashIn = 0;
    let cashOut = 0;
    let internalMoved = 0;
    let eventsCount = 0;
    const byAccountMin: Record<string, number> = { ...first.byAccount };

    for (const day of group.items) {
      const dCash = round2(day.cash ?? day.total);
      if (dCash < minCash - 0.005 || (Math.abs(dCash - minCash) < 0.005 && day.date < minDate)) {
        minCash = dCash;
        minDate = day.date;
      }
      for (const [accId, bal] of Object.entries(day.byAccount)) {
        if (byAccountMin[accId] === undefined || bal < byAccountMin[accId]) {
          byAccountMin[accId] = round2(bal);
        }
      }
      for (const event of day.events) {
        eventsCount += 1;
        if (isInternalTransferEvent(event)) {
          const moved = event.legs.reduce((s, l) => (l.amount > 0 ? safeAdd(s, l.amount) : s), 0);
          internalMoved = round2(safeAdd(internalMoved, moved));
        } else if (event.amount > 0) {
          cashIn = round2(safeAdd(cashIn, event.amount));
        } else if (event.amount < 0) {
          cashOut = round2(safeAdd(cashOut, event.amount));
        }
      }
    }

    const baseMatch = baselineByDate?.get(last.date);
    prevClosingCash = closingCash;

    return {
      key: group.key,
      label: group.label,
      date: last.date,
      startDate: first.date,
      endDate: last.date,
      openingCash,
      closingCash,
      closingTotal,
      minCash: round2(minCash),
      minDate,
      hasIntraPeriodRisk: minCash < -0.005 || (cushion > 0 && minCash < cushion - 0.005),
      hidesLowerDip: minCash < closingCash - 0.005,
      cashIn: round2(cashIn),
      cashOut: round2(cashOut),
      netCash: round2(safeAdd(cashIn, cashOut)),
      valuation,
      internalMoved: round2(internalMoved),
      byAccount: { ...last.byAccount },
      byAccountMin,
      eventsCount,
      ...(baseMatch ? {
        baselineClosingCash: round2(baseMatch.cash ?? baseMatch.total),
        baselineClosingTotal: round2(baseMatch.total),
      } : {}),
    };
  });
}

export interface WaterfallStep {
  id: string;
  label: string;
  kind: 'opening' | 'in' | 'out' | 'subtotal' | 'valuation' | 'closing';
  amount: number;
  startY: number;
  endY: number;
  detail?: string;
}

export interface ForecastWaterfallSummary {
  steps: WaterfallStep[];
  openingCash: number;
  cashIn: number;
  cashOut: number;
  netCash: number;
  closingCash: number;
  valuation: number;
  accruedInterest: number;
  marketValuation: number;
  closingTotal: number;
  reservedCash: number;
  discretionaryCash: number;
  unassignedExposure: number;
  internalTransferVolume: number;
  availableCredit: number;
  reconcilesExact: boolean;
}

/**
 * Builds the reconciled opening -> inflows -> outflows -> closing cash -> valuation -> closing total
 * waterfall series (P5-02), separating reserves, internal transfers, unassigned exposure, and credit.
 */
export function buildForecastWaterfall(
  projection: Projection,
  _accounts: readonly Account[],
  bridge: AccountingBridge,
): ForecastWaterfallSummary {
  const openingCash = round2(bridge.openingTotal);
  const cashIn = round2(bridge.cashIn);
  const cashOut = round2(bridge.cashOut);
  const closingCash = round2(bridge.closingCash);
  const valuation = round2(bridge.valuation);
  const closingTotal = round2(bridge.closingTotal);

  let internalTransferVolume = 0;
  for (const event of projection.events) {
    if (isInternalTransferEvent(event)) {
      const moved = event.legs.reduce((s, l) => (l.amount > 0 ? safeAdd(s, l.amount) : s), 0);
      internalTransferVolume = round2(safeAdd(internalTransferVolume, moved));
    }
  }

  const afterIn = round2(safeAdd(openingCash, cashIn));
  const afterOut = round2(safeAdd(afterIn, cashOut));
  const steps: WaterfallStep[] = [
    {
      id: 'opening',
      label: 'Opening',
      kind: 'opening',
      amount: openingCash,
      startY: 0,
      endY: openingCash,
      detail: 'Starting scope balance',
    },
    {
      id: 'in',
      label: 'Inflows',
      kind: 'in',
      amount: cashIn,
      startY: openingCash,
      endY: afterIn,
      detail: bridge.creditedInterest > 0 ? `Includes ${round2(bridge.creditedInterest)} credited interest` : undefined,
    },
    {
      id: 'out',
      label: 'Outflows',
      kind: 'out',
      amount: cashOut,
      startY: afterIn,
      endY: afterOut,
      detail: bridge.unassigned !== 0 ? `Includes ${round2(bridge.unassigned)} unassigned exposure` : undefined,
    },
    {
      id: 'closing-cash',
      label: 'Closing cash',
      kind: 'subtotal',
      amount: closingCash,
      startY: 0,
      endY: closingCash,
      detail: bridge.reservedCash > 0
        ? `Discretionary ${round2(bridge.discretionaryCash)} after ${round2(bridge.reservedCash)} reserved`
        : undefined,
    },
  ];

  if (Math.abs(valuation) >= 0.005) {
    steps.push({
      id: 'valuation',
      label: 'Valuation',
      kind: 'valuation',
      amount: valuation,
      startY: closingCash,
      endY: closingTotal,
      detail: 'Non-cash accrued yield & market return',
    });
    steps.push({
      id: 'closing-total',
      label: 'Closing total',
      kind: 'closing',
      amount: closingTotal,
      startY: 0,
      endY: closingTotal,
    });
  }

  const cashReconciles = Math.abs(closingCash - round2(safeAdd(openingCash, bridge.netCash))) < 0.05;
  const totalReconciles = Math.abs(closingTotal - round2(safeAdd(closingCash, valuation))) < 0.05;

  return {
    steps,
    openingCash,
    cashIn,
    cashOut,
    netCash: round2(bridge.netCash),
    closingCash,
    valuation,
    accruedInterest: round2(bridge.accruedInterest),
    marketValuation: round2(bridge.marketValuation),
    closingTotal,
    reservedCash: round2(bridge.reservedCash),
    discretionaryCash: round2(bridge.discretionaryCash),
    unassignedExposure: round2(bridge.unassigned),
    internalTransferVolume: round2(internalTransferVolume),
    availableCredit: round2(bridge.availableCredit),
    reconcilesExact: cashReconciles && totalReconciles,
  };
}

export interface CommandCenterDiagnostics {
  includedConditionalCount: number;
  includedConditionalTotal: number;
  excludedConditionalCount: number;
  excludedConditionalTotal: number;
  estimatedCount: number;
  estimatedTotal: number;
  reserveBreachAccounts: { accountId: string; accountName: string; minCash: number; reserved: number }[];
  unallocatedReserveShortfall: number;
  unassignedCount: number;
  unassignedNet: number;
  overriddenCount: number;
  conflictCount: number;
  modeDeltaClosingCash: number;
}

/**
 * Extracts Command Center operational drivers: uncertain/conditional inflows (included or excluded by mode),
 * estimate volume, reserve breaches, unassigned movements, and override conflict counts (P5-01).
 */
export function computeCommandDiagnostics(
  projection: Projection,
  baselineProjection: Projection | undefined,
  liquidity: AccountLiquiditySummary,
): CommandCenterDiagnostics {
  let includedConditionalCount = 0;
  let includedConditionalTotal = 0;
  let estimatedCount = 0;
  let estimatedTotal = 0;
  let unassignedCount = 0;
  let overriddenCount = 0;
  let conflictCount = 0;

  for (const e of projection.events) {
    if (e.certainty === 'conditional' && e.amount > 0) {
      includedConditionalCount += 1;
      includedConditionalTotal = round2(safeAdd(includedConditionalTotal, e.amount));
    }
    if (e.certainty === 'estimated') {
      estimatedCount += 1;
      estimatedTotal = round2(safeAdd(estimatedTotal, e.amount));
    }
    if (e.legs.some(leg => leg.accountId === null && Math.abs(leg.amount) >= 0.005)) {
      unassignedCount += 1;
    }
    if (e.overridden) overriddenCount += 1;
    if (e.occurrence?.conflicts?.length || e.goalOccurrence?.conflicts?.length) {
      conflictCount += 1;
    }
  }

  let excludedConditionalCount = 0;
  let excludedConditionalTotal = 0;
  if (baselineProjection) {
    const activeKeys = new Set(projection.events.map(e => e.key));
    for (const baseEvent of baselineProjection.events) {
      if (baseEvent.certainty === 'conditional' && baseEvent.amount > 0 && !activeKeys.has(baseEvent.key)) {
        excludedConditionalCount += 1;
        excludedConditionalTotal = round2(safeAdd(excludedConditionalTotal, baseEvent.amount));
      }
    }
  }

  const reserveBreachAccounts = liquidity.rows
    .filter(row => row.belowFloor || row.belowZero)
    .map(row => ({
      accountId: row.accountId,
      accountName: row.accountName,
      minCash: row.lowestCash,
      reserved: row.reservedCash,
    }));

  const currentClosingCash = round2(projection.days.at(-1)?.cash ?? projection.days.at(-1)?.total ?? projection.start);
  const baselineClosingCash = baselineProjection
    ? round2(baselineProjection.days.at(-1)?.cash ?? baselineProjection.days.at(-1)?.total ?? baselineProjection.start)
    : currentClosingCash;

  return {
    includedConditionalCount,
    includedConditionalTotal: round2(includedConditionalTotal),
    excludedConditionalCount,
    excludedConditionalTotal: round2(excludedConditionalTotal),
    estimatedCount,
    estimatedTotal: round2(estimatedTotal),
    reserveBreachAccounts,
    unallocatedReserveShortfall: round2(projection.reserveSummary?.totalOverAllocated ?? 0),
    unassignedCount,
    unassignedNet: round2(projection.unassigned ?? 0),
    overriddenCount,
    conflictCount,
    modeDeltaClosingCash: round2(safeAdd(currentClosingCash, -baselineClosingCash)),
  };
}
