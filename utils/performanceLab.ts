import type {
  Currency,
  InvestmentInstrument,
  InvestmentTransaction,
} from '../types';
import { getMainCurrency, parseLocalDate, round2, safeAdd, safeDivide, safeMultiply, safeRound, safeSubtract } from '../utils';
import { MIN_RELIABLE_DAYS, xirr, type Flow } from './investmentMetrics';
import { summarizeInvestmentIncome, type DividendCalendarEntry, type InvestmentIncomeSummary } from './investmentIncome';

export interface RobustXirrResult {
  rate: number | null;
  status: 'valid' | 'no_sign_change' | 'ambiguous_multiple_roots' | 'non_convergent' | 'insufficient_data';
  days: number;
  annualizedReliable: boolean;
  warning?: string;
}

export interface TwrObservation {
  date: string;
  marketValue: number;
  /** Positive for external contribution into portfolio, negative for external withdrawal out of portfolio. */
  externalFlow: number;
  valuationComplete?: boolean;
}

export interface TwrResult {
  twr: number | null;
  annualizedTwr: number | null;
  annualizedReliable: boolean;
  days: number;
  methodology: 'exact_twr' | 'approximate_twr' | 'unavailable';
  growthIndexSeries: { date: string; index: number }[];
  incompletePointsCount: number;
  warning?: string;
}

export interface FlowAdjustedRiskMetrics {
  maxDrawdown: number | null;
  peakDate?: string;
  troughDate?: string;
  recoveryDate?: string;
  annualizedVolatility: number | null;
  sampleCount: number;
  reliable: boolean;
  methodology: string;
  warning?: string;
}

export interface PortfolioAttributionBridge {
  reportingCurrency: Currency;
  openingValue: number;
  externalDeposits: number;
  externalWithdrawals: number;
  grantAdditions: number;
  priceEffect: number;
  fxEffect: number;
  netCashIncome: number;
  fees: number;
  withholdingTaxes: number;
  reinvestedIncomeInformational: number;
  residual: number;
  closingValue: number;
  crossTermConvention: string;
}

export interface InvestmentIncomeReportGroup {
  key: string;
  label: string;
  grossDividends: number;
  withholding: number;
  netCashDividends: number;
  interest: number;
  reinvested: number;
  fees: number;
}

export interface InvestmentIncomeReport {
  summary: InvestmentIncomeSummary;
  byMonth: InvestmentIncomeReportGroup[];
  bySymbol: InvestmentIncomeReportGroup[];
  approvedFutureReceipts: DividendCalendarEntry[];
}

export type ScenarioSimulationInput =
  | {
      kind: 'market_shock';
      currentPortfolioValue: number;
      shockPct: number; // e.g. -20 for -20%
      reportingCurrency: Currency;
    }
  | {
      kind: 'hypothetical_sale';
      symbol: string;
      quantityToSell: number;
      salePriceNative: number;
      unitBasisReporting: number;
      feeReporting?: number;
      fxRateToReporting?: number;
      reportingCurrency: Currency;
    }
  | {
      kind: 'contribution_change';
      monthlyDelta: number;
      months: number;
      annualExpectedReturnRate?: number;
      reportingCurrency: Currency;
    };

export interface ScenarioSimulationResult {
  kind: ScenarioSimulationInput['kind'];
  reportingCurrency: Currency;
  projectedValueDelta: number;
  preTaxEconomicGain?: number;
  grossProceeds?: number;
  isHypothetical: true;
  createsLedgerTransaction: false;
  injectsIntoForecast: false;
  disclaimer: string;
}

const DAY_MS = 86_400_000;

/**
 * Evaluates money-weighted XIRR while detecting missing sign changes, multiple NPV roots (AT-043),
 * and sub-90-day unreliable annualizations (AT-044).
 */
export function evaluateRobustXirr(
  flows: Flow[],
  opts: { minReliableDays?: number } = {}
): RobustXirrResult {
  const usable = flows
    .filter(f => Number.isFinite(f.amount) && f.amount !== 0)
    .sort((a, b) => a.date.localeCompare(b.date));

  if (usable.length < 2) {
    return {
      rate: null,
      status: 'insufficient_data',
      days: 0,
      annualizedReliable: false,
      warning: 'At least two non-zero dated cash flows or valuations are required for XIRR.',
    };
  }

  const hasNegative = usable.some(f => f.amount < 0);
  const hasPositive = usable.some(f => f.amount > 0);
  const times = usable.map(f => parseLocalDate(f.date).getTime());
  const minTime = Math.min(...times);
  const maxTime = Math.max(...times);
  const days = Math.max(0, Math.round((maxTime - minTime) / DAY_MS));
  const minReliableDays = opts.minReliableDays ?? MIN_RELIABLE_DAYS;

  if (!hasNegative || !hasPositive) {
    return {
      rate: null,
      status: 'no_sign_change',
      days,
      annualizedReliable: false,
      warning: 'XIRR requires both cash outflows (investments) and inflows or terminal valuation.',
    };
  }

  if (days === 0) {
    return {
      rate: null,
      status: 'insufficient_data',
      days: 0,
      annualizedReliable: false,
      warning: 'Zero elapsed days between cash flows; annualized return is undefined.',
    };
  }

  const years = times.map(t => (t - minTime) / DAY_MS / 365);
  const npv = (r: number) => usable.reduce((sum, f, idx) => sum + f.amount / Math.pow(1 + r, years[idx]), 0);

  // Scan grid across realistic annualized rates [-0.95, 5.0] to detect multiple sign changes
  const samples = [-0.95, -0.75, -0.5, -0.25, -0.1, 0, 0.1, 0.25, 0.5, 1.0, 2.0, 5.0];
  let signChanges = 0;
  let prevVal = npv(samples[0]);
  for (let i = 1; i < samples.length; i++) {
    const val = npv(samples[i]);
    if (Number.isFinite(prevVal) && Number.isFinite(val) && ((prevVal < 0 && val > 0) || (prevVal > 0 && val < 0))) {
      signChanges += 1;
    }
    if (Number.isFinite(val) && val !== 0) {
      prevVal = val;
    }
  }

  if (signChanges > 1) {
    return {
      rate: null,
      status: 'ambiguous_multiple_roots',
      days,
      annualizedReliable: false,
      warning: 'Multiple alternating cash flow roots detected; XIRR is ambiguous and withheld.',
    };
  }

  const solved = xirr(usable);
  if (solved === null || !Number.isFinite(solved)) {
    return {
      rate: null,
      status: 'non_convergent',
      days,
      annualizedReliable: false,
      warning: 'XIRR solver did not converge cleanly for this flow series.',
    };
  }

  const annualizedReliable = days >= minReliableDays;
  return {
    rate: solved,
    status: 'valid',
    days,
    annualizedReliable,
    warning: annualizedReliable ? undefined : `Holding period (${days} days) is under ${minReliableDays} days; annualized figure is a rough guide.`,
  };
}

/**
 * Computes chain-linked Time-Weighted Return (TWR) across boundary-adjusted external cash flows.
 * Pure external deposits/withdrawals without market change yield 0% TWR (AT-041, AT-042, AT-045).
 */
export function computeTimeWeightedReturn(observations: TwrObservation[]): TwrResult {
  const sorted = [...observations].sort((a, b) => a.date.localeCompare(b.date));
  if (sorted.length < 2) {
    return {
      twr: null,
      annualizedTwr: null,
      annualizedReliable: false,
      days: 0,
      methodology: 'unavailable',
      growthIndexSeries: sorted.map(s => ({ date: s.date, index: 100 })),
      incompletePointsCount: sorted.filter(s => s.valuationComplete === false).length,
      warning: 'At least two dated valuations are required for Time-Weighted Return.',
    };
  }

  let incompletePointsCount = sorted[0].valuationComplete === false ? 1 : 0;
  let growthFactor = 1;
  const growthIndexSeries: { date: string; index: number }[] = [{ date: sorted[0].date, index: 100 }];

  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    if (curr.valuationComplete === false) incompletePointsCount += 1;

    let periodReturn = 0;
    if (prev.marketValue > 0) {
      // Standard end-of-interval flow convention: R_i = (V_end - F_net) / V_start - 1
      periodReturn = safeSubtract(safeDivide(safeSubtract(curr.marketValue, curr.externalFlow), prev.marketValue), 1);
    } else if (curr.externalFlow > 0) {
      // Initial funding from zero base at period start
      periodReturn = safeSubtract(safeDivide(curr.marketValue, curr.externalFlow), 1);
    } else {
      return {
        twr: null,
        annualizedTwr: null,
        annualizedReliable: false,
        days: 0,
        methodology: 'unavailable',
        growthIndexSeries: [],
        incompletePointsCount,
        warning: `Zero opening denominator on ${prev.date} without an external inflow.`,
      };
    }

    if (!Number.isFinite(periodReturn)) {
      return {
        twr: null,
        annualizedTwr: null,
        annualizedReliable: false,
        days: 0,
        methodology: 'unavailable',
        growthIndexSeries: [],
        incompletePointsCount,
        warning: 'Non-finite sub-period return encountered.',
      };
    }

    growthFactor = safeMultiply(growthFactor, safeAdd(1, periodReturn));
    growthIndexSeries.push({
      date: curr.date,
      index: safeRound(safeMultiply(growthFactor, 100), 6),
    });
  }

  const twr = safeRound(safeSubtract(growthFactor, 1), 6);
  const days = Math.max(
    1,
    Math.round((parseLocalDate(sorted[sorted.length - 1].date).getTime() - parseLocalDate(sorted[0].date).getTime()) / DAY_MS)
  );
  const annualizedReliable = days >= MIN_RELIABLE_DAYS;
  const annualizedTwr = growthFactor > 0 && days >= 1
    ? safeRound(Math.pow(growthFactor, 365 / days) - 1, 6)
    : null;

  return {
    twr,
    annualizedTwr,
    annualizedReliable,
    days,
    methodology: incompletePointsCount > 0 ? 'approximate_twr' : 'exact_twr',
    growthIndexSeries,
    incompletePointsCount,
    warning: incompletePointsCount > 0
      ? `${incompletePointsCount} intermediate valuation points are incomplete; TWR is approximate.`
      : undefined,
  };
}

/**
 * Computes flow-adjusted max drawdown and annualized volatility strictly from a TWR growth index series,
 * ensuring pure external deposits/withdrawals never create artificial drawdowns (AT-049).
 */
export function computeFlowAdjustedRiskMetrics(
  growthIndexSeries: { date: string; index: number }[],
  options: { minVolatilityObservations?: number; periodsPerYear?: number } = {}
): FlowAdjustedRiskMetrics {
  const minObs = options.minVolatilityObservations ?? 10;
  const periodsPerYear = options.periodsPerYear ?? 12;

  if (growthIndexSeries.length < 2) {
    return {
      maxDrawdown: null,
      annualizedVolatility: null,
      sampleCount: growthIndexSeries.length,
      reliable: false,
      methodology: 'Flow-adjusted TWR index drawdown & sample volatility',
      warning: 'Insufficient valuation observations.',
    };
  }

  let peak = growthIndexSeries[0].index;
  let peakDate = growthIndexSeries[0].date;
  let currentPeakDate = peakDate;
  let troughDate = growthIndexSeries[0].date;
  let maxDrawdown = 0;
  let recoveryDate: string | undefined;
  let inDrawdown = false;

  const periodReturns: number[] = [];

  for (let i = 0; i < growthIndexSeries.length; i++) {
    const pt = growthIndexSeries[i];
    if (i > 0 && growthIndexSeries[i - 1].index > 0) {
      periodReturns.push(pt.index / growthIndexSeries[i - 1].index - 1);
    }

    if (pt.index >= peak) {
      if (inDrawdown && pt.date > troughDate && !recoveryDate) {
        recoveryDate = pt.date;
      }
      peak = pt.index;
      currentPeakDate = pt.date;
      inDrawdown = false;
    } else if (peak > 0) {
      inDrawdown = true;
      const dd = pt.index / peak - 1;
      if (dd < maxDrawdown) {
        maxDrawdown = dd;
        peakDate = currentPeakDate;
        troughDate = pt.date;
        recoveryDate = undefined;
      }
    }
  }

  const reliable = growthIndexSeries.length >= minObs;
  let annualizedVolatility: number | null = null;
  if (reliable && periodReturns.length >= 2) {
    const mean = periodReturns.reduce((a, b) => a + b, 0) / periodReturns.length;
    const variance = periodReturns.reduce((s, r) => s + Math.pow(r - mean, 2), 0) / (periodReturns.length - 1);
    annualizedVolatility = safeRound(Math.sqrt(variance) * Math.sqrt(periodsPerYear), 6);
  }

  return {
    maxDrawdown: safeRound(maxDrawdown, 6),
    peakDate,
    troughDate,
    recoveryDate,
    annualizedVolatility,
    sampleCount: growthIndexSeries.length,
    reliable,
    methodology: 'Flow-adjusted TWR index drawdown & sample volatility',
    warning: reliable ? undefined : `Only ${growthIndexSeries.length} observations (fewer than ${minObs}); volatility suppressed.`,
  };
}

/**
 * Reconciles opening market value to closing market value through explicit additive components
 * plus an explicit accounting residual so there is zero double-counting of reinvested distributions (AT-048).
 */
export function computePortfolioAttributionBridge(input: {
  reportingCurrency?: Currency;
  openingValue: number;
  externalDeposits: number;
  externalWithdrawals: number;
  grantAdditions: number;
  priceEffect: number;
  fxEffect: number;
  netCashIncome: number;
  fees: number;
  withholdingTaxes: number;
  reinvestedIncomeInformational?: number;
  closingValue: number;
}): PortfolioAttributionBridge {
  const reportingCurrency = input.reportingCurrency ?? getMainCurrency();
  const explainedClosing = round2(
    safeAdd(
      input.openingValue,
      safeSubtract(
        safeAdd(
          safeAdd(input.externalDeposits, input.grantAdditions),
          safeAdd(safeAdd(input.priceEffect, input.fxEffect), input.netCashIncome)
        ),
        safeAdd(input.externalWithdrawals, safeAdd(input.fees, input.withholdingTaxes))
      )
    )
  );
  const residual = round2(safeSubtract(input.closingValue, explainedClosing));

  return {
    reportingCurrency,
    openingValue: round2(input.openingValue),
    externalDeposits: round2(input.externalDeposits),
    externalWithdrawals: round2(input.externalWithdrawals),
    grantAdditions: round2(input.grantAdditions),
    priceEffect: round2(input.priceEffect),
    fxEffect: round2(input.fxEffect),
    netCashIncome: round2(input.netCashIncome),
    fees: round2(input.fees),
    withholdingTaxes: round2(input.withholdingTaxes),
    reinvestedIncomeInformational: round2(input.reinvestedIncomeInformational ?? 0),
    residual,
    closingValue: round2(input.closingValue),
    crossTermConvention: 'Additive decomposition: price-return measured in native currency first; FX translation cross-term folded into fxEffect.',
  };
}

export function buildInvestmentIncomeReport(input: {
  transactions: InvestmentTransaction[];
  instruments?: InvestmentInstrument[];
  reportingCurrency?: Currency;
  asOfDate?: string;
  calendarEntries?: DividendCalendarEntry[];
}): InvestmentIncomeReport {
  const summary = summarizeInvestmentIncome({
    transactions: input.transactions,
    instruments: input.instruments,
    reportingCurrency: input.reportingCurrency,
    asOfDate: input.asOfDate,
  });

  const byMonthMap = new Map<string, InvestmentIncomeReportGroup>();
  const bySymbolMap = new Map<string, InvestmentIncomeReportGroup>();

  const accumulate = (map: Map<string, InvestmentIncomeReportGroup>, key: string, label: string, evt: InvestmentIncomeSummary['events'][number]) => {
    const cur = map.get(key) ?? {
      key,
      label,
      grossDividends: 0,
      withholding: 0,
      netCashDividends: 0,
      interest: 0,
      reinvested: 0,
      fees: 0,
    };
    if (evt.eventType === 'dividend') {
      cur.grossDividends = round2(safeAdd(cur.grossDividends, evt.grossReporting));
      cur.netCashDividends = round2(safeAdd(cur.netCashDividends, evt.netCashReporting));
    } else if (evt.eventType === 'interest') {
      cur.interest = round2(safeAdd(cur.interest, evt.grossReporting));
    } else if (evt.eventType === 'reinvestment') {
      cur.reinvested = round2(safeAdd(cur.reinvested, evt.grossReporting));
    }
    cur.withholding = round2(safeAdd(cur.withholding, evt.withholdingReporting));
    cur.fees = round2(safeAdd(cur.fees, evt.feeReporting));
    map.set(key, cur);
  };

  for (const evt of summary.events) {
    const month = evt.date.slice(0, 7);
    accumulate(byMonthMap, month, month, evt);
    accumulate(bySymbolMap, evt.symbol, evt.symbol, evt);
  }

  return {
    summary,
    byMonth: Array.from(byMonthMap.values()).sort((a, b) => a.key.localeCompare(b.key)),
    bySymbol: Array.from(bySymbolMap.values()).sort((a, b) => (b.grossDividends + b.reinvested) - (a.grossDividends + a.reinvested)),
    approvedFutureReceipts: (input.calendarEntries ?? []).filter(e => e.approvedForPlanning),
  };
}

/**
 * Pure hypothetical modeling (market drawdown, sale proceeds/pre-tax gain, contribution rate changes).
 * Never posts ledger transactions, never executes trades, and never injects into Planning forecast (IR-406, AT-050).
 */
export function simulateInvestmentScenario(input: ScenarioSimulationInput): ScenarioSimulationResult {
  if (input.kind === 'market_shock') {
    const projectedValueDelta = round2(safeMultiply(input.currentPortfolioValue, safeDivide(input.shockPct, 100)));
    return {
      kind: 'market_shock',
      reportingCurrency: input.reportingCurrency,
      projectedValueDelta,
      isHypothetical: true,
      createsLedgerTransaction: false,
      injectsIntoForecast: false,
      disclaimer: 'Hypothetical stress simulation only. No trades or forecast obligations created.',
    };
  }

  if (input.kind === 'hypothetical_sale') {
    const fx = input.fxRateToReporting ?? 1;
    const grossProceeds = round2(safeMultiply(safeMultiply(input.quantityToSell, input.salePriceNative), fx));
    const fee = round2(input.feeReporting ?? 0);
    const totalBasis = round2(safeMultiply(input.quantityToSell, input.unitBasisReporting));
    const netProceeds = round2(safeSubtract(grossProceeds, fee));
    const preTaxEconomicGain = round2(safeSubtract(netProceeds, totalBasis));
    return {
      kind: 'hypothetical_sale',
      reportingCurrency: input.reportingCurrency,
      projectedValueDelta: -grossProceeds,
      grossProceeds,
      preTaxEconomicGain,
      isHypothetical: true,
      createsLedgerTransaction: false,
      injectsIntoForecast: false,
      disclaimer: 'Hypothetical sale proceeds and pre-tax economic gain only; jurisdiction tax requires Tax Pack review.',
    };
  }

  const rMonthly = safeDivide(input.annualExpectedReturnRate ?? 0, 12);
  let futureDelta = 0;
  for (let m = 0; m < Math.max(0, input.months); m++) {
    futureDelta = safeAdd(safeMultiply(futureDelta, safeAdd(1, rMonthly)), input.monthlyDelta);
  }
  return {
    kind: 'contribution_change',
    reportingCurrency: input.reportingCurrency,
    projectedValueDelta: round2(futureDelta),
    isHypothetical: true,
    createsLedgerTransaction: false,
    injectsIntoForecast: false,
    disclaimer: 'Hypothetical contribution sensitivity only; use Planning to approve an actual recurring transfer.',
  };
}
