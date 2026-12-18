import type {
  Account,
  Currency,
  HoldingSummary,
  InvestmentInstrument,
  InvestmentTransaction,
  PriceHistoryEntry,
  Warrant,
} from '../types';
import { getMainCurrency, round2, safeAdd, safeDivide, safeMultiply, safeRound, safeSubtract } from '../utils';
import { summarizeInvestmentIncome } from './investmentIncome';
import { summarizeQuoteCoverage, type QuoteCoverageSummary } from './quoteManager';

export type ExposureDimension =
  | 'asset_class'
  | 'currency'
  | 'broker'
  | 'ownership'
  | 'sector'
  | 'geography'
  | 'employer';

export interface ExposureSlice {
  id: string;
  label: string;
  value: number;
  weightPct: number;
  isUnknown?: boolean;
}

export interface EtfLookthroughSummary {
  exposures: ExposureSlice[];
  coveredWeightPct: number;
  unknownWeightPct: number;
  disclosureDates: Record<string, string>;
}

export interface AllocationDriftRow {
  category: string;
  actualValue: number;
  actualPct: number;
  targetPct: number;
  driftPctPoints: number;
  /** Hypothetical adjustment in reporting currency (never auto-executed or added to forecast). */
  hypotheticalDelta: number;
  isHypothetical: true;
}

export interface WealthCommandSummary {
  reportingCurrency: Currency;
  marketValue: number;
  personalCashInvested: number;
  grantCapitalValue: number;
  totalExternalCapital: number;
  costBasisPriced: number;
  unrealizedGain: number;
  realizedGain: number;
  investmentIncomeNet: number;
  totalEconomicReturn: number;
  activePositionCount: number;
  closedPositionCount: number;
  coverage: QuoteCoverageSummary;
}

export function buildWealthCommandSummary(input: {
  holdings: HoldingSummary[];
  accounts: Account[];
  warrants: Warrant[];
  investmentTransactions: InvestmentTransaction[];
  prices: Record<string, number>;
  priceHistory: Record<string, PriceHistoryEntry[]>;
  realizedTotal: number;
  asOfDate: string;
  reportingCurrency?: Currency;
  personalCashInvested?: number;
  grantedCapital?: number;
}): WealthCommandSummary {
  const reportingCurrency = input.reportingCurrency ?? getMainCurrency();
  const activeHoldings = input.holdings.filter(h => h.quantity > 1e-8 || h.type === 'Warrant');
  const closedHoldings = input.holdings.filter(h => Math.abs(h.quantity) <= 1e-8 && h.type !== 'Warrant');

  let marketValue = 0;
  let unpricedValue = 0;
  let costBasisPriced = 0;
  let totalCostAll = 0;
  for (const h of activeHoldings) {
    marketValue = round2(safeAdd(marketValue, h.currentValue));
    totalCostAll = round2(safeAdd(totalCostAll, h.totalCost));
    if (h.priceUnavailable) {
      unpricedValue = round2(safeAdd(unpricedValue, h.currentValue));
    } else {
      costBasisPriced = round2(safeAdd(costBasisPriced, h.totalCost));
    }
  }

  const pricedMarketValue = round2(safeSubtract(marketValue, unpricedValue));
  const unrealizedGain = round2(safeSubtract(pricedMarketValue, costBasisPriced));
  const incomeSummary = summarizeInvestmentIncome({
    transactions: input.investmentTransactions,
    reportingCurrency,
    asOfDate: input.asOfDate,
  });
  const investmentIncomeNet = round2(safeAdd(incomeSummary.netCashDividendsReporting, incomeSummary.interestReporting));
  const grantCapitalValue = round2(input.grantedCapital ?? input.warrants.reduce((s, w) => safeAdd(s, w.quantity * w.grantPrice), 0));
  const personalCashInvested = round2(input.personalCashInvested ?? Math.max(0, safeSubtract(totalCostAll, grantCapitalValue)));
  const totalExternalCapital = round2(safeAdd(personalCashInvested, grantCapitalValue));
  const totalEconomicReturn = round2(safeAdd(safeAdd(unrealizedGain, input.realizedTotal), investmentIncomeNet));
  const coverage = summarizeQuoteCoverage(activeHoldings, input.prices, input.priceHistory, input.asOfDate);

  return {
    reportingCurrency,
    marketValue,
    personalCashInvested,
    grantCapitalValue,
    totalExternalCapital,
    costBasisPriced,
    unrealizedGain,
    realizedGain: round2(input.realizedTotal),
    investmentIncomeNet,
    totalEconomicReturn,
    activePositionCount: activeHoldings.length,
    closedPositionCount: closedHoldings.length,
    coverage,
  };
}

function addToBucket(map: Map<string, number>, key: string, value: number): void {
  if (!(value > 0)) return;
  map.set(key, round2(safeAdd(map.get(key) ?? 0, value)));
}

function resolveInstrument(
  holding: HoldingSummary,
  instruments: InvestmentInstrument[]
): InvestmentInstrument | undefined {
  if (holding.instrumentId) {
    const byId = instruments.find(i => i.id === holding.instrumentId);
    if (byId) return byId;
  }
  const sym = holding.symbol.trim().toUpperCase();
  return instruments.find(i => i.aliases.some(a => a.toUpperCase() === sym));
}

/**
 * Computes exposure slices by dimension.
 * IMPORTANT (IR-302 / AT-051): Never infers geography or sector from exchange or quote currency;
 * unverified holdings are placed explicitly into 'Unknown / Unclassified'.
 */
export function computeExposureBreakdown(input: {
  dimension: ExposureDimension;
  holdings: HoldingSummary[];
  accounts?: Account[];
  instruments?: InvestmentInstrument[];
}): ExposureSlice[] {
  const buckets = new Map<string, number>();
  const accountsById = new Map((input.accounts ?? []).map(a => [a.id, a]));
  const instruments = input.instruments ?? [];
  let total = 0;

  for (const h of input.holdings) {
    if (!(h.currentValue > 0)) continue;
    total = round2(safeAdd(total, h.currentValue));
    const inst = resolveInstrument(h, instruments);
    const acc = h.accountId ? accountsById.get(h.accountId) : input.accounts?.find(a => a.symbol?.toUpperCase() === h.symbol.toUpperCase());

    switch (input.dimension) {
      case 'asset_class': {
        const label = h.type === 'Warrant' ? 'Warrant' : h.subType ?? inst?.subType ?? 'Other';
        addToBucket(buckets, label, h.currentValue);
        break;
      }
      case 'currency': {
        const label = (inst?.economicCurrency ?? h.currency ?? getMainCurrency()).toUpperCase();
        addToBucket(buckets, label, h.currentValue);
        break;
      }
      case 'broker': {
        const label = acc?.financialInstitution?.trim() || acc?.name || 'Unassigned account';
        addToBucket(buckets, label, h.currentValue);
        break;
      }
      case 'ownership': {
        const owner = acc?.ownershipShare !== undefined && acc.ownershipShare < 100 ? 'Joint' : 'Personal';
        addToBucket(buckets, owner, h.currentValue);
        break;
      }
      case 'employer': {
        if (h.type === 'Warrant') {
          addToBucket(buckets, 'Employer equity / warrants', h.currentValue);
        } else {
          addToBucket(buckets, 'Non-employer assets', h.currentValue);
        }
        break;
      }
      case 'sector':
      case 'geography': {
        const map = input.dimension === 'sector' ? inst?.sectorExposure : inst?.geographyExposure;
        if (!map || Object.keys(map).length === 0) {
          addToBucket(buckets, 'Unknown / Unclassified', h.currentValue);
          break;
        }
        let allocatedWeight = 0;
        for (const [k, pct] of Object.entries(map)) {
          if (!(pct > 0)) continue;
          const clampedPct = Math.min(100 - allocatedWeight, pct);
          allocatedWeight = safeRound(safeAdd(allocatedWeight, clampedPct), 4);
          const part = round2(safeMultiply(h.currentValue, safeDivide(clampedPct, 100)));
          addToBucket(buckets, k, part);
        }
        const remainderPct = safeSubtract(100, allocatedWeight);
        if (remainderPct > 0.01) {
          const unknownPart = round2(safeMultiply(h.currentValue, safeDivide(remainderPct, 100)));
          addToBucket(buckets, 'Unknown / Unclassified', unknownPart);
        }
        break;
      }
    }
  }

  return Array.from(buckets.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([label, value]) => ({
      id: label.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
      label,
      value,
      weightPct: total > 0 ? round2(safeMultiply(safeDivide(value, total), 100)) : 0,
      isUnknown: label === 'Unknown / Unclassified',
    }));
}

/**
 * Aggregates underlying ETF constituent weights ONLY where dated fund disclosures exist (AT-051).
 * Holdings without disclosures contribute to `unknownWeightPct` rather than invented look-through.
 */
export function computeEtfLookthrough(input: {
  holdings: HoldingSummary[];
  instruments: InvestmentInstrument[];
}): EtfLookthroughSummary {
  let totalValue = 0;
  let coveredValue = 0;
  const constituentValues = new Map<string, number>();
  const disclosureDates: Record<string, string> = {};

  for (const h of input.holdings) {
    if (!(h.currentValue > 0)) continue;
    totalValue = round2(safeAdd(totalValue, h.currentValue));
    const inst = resolveInstrument(h, input.instruments);
    const underlying = inst?.fundDisclosures?.underlyingHoldings;
    if (!underlying || Object.keys(underlying).length === 0) {
      continue;
    }

    if (inst?.fundDisclosures?.asOfDate) {
      disclosureDates[h.symbol] = inst.fundDisclosures.asOfDate;
    }

    let pctSum = 0;
    for (const [ticker, weightPct] of Object.entries(underlying)) {
      if (!(weightPct > 0)) continue;
      const clamped = Math.min(100 - pctSum, weightPct);
      pctSum = safeRound(safeAdd(pctSum, clamped), 4);
      const val = round2(safeMultiply(h.currentValue, safeDivide(clamped, 100)));
      coveredValue = round2(safeAdd(coveredValue, val));
      addToBucket(constituentValues, ticker.toUpperCase(), val);
    }
  }

  const unknownValue = Math.max(0, round2(safeSubtract(totalValue, coveredValue)));
  const coveredWeightPct = totalValue > 0 ? round2(safeMultiply(safeDivide(coveredValue, totalValue), 100)) : 0;
  const unknownWeightPct = totalValue > 0 ? round2(safeSubtract(100, coveredWeightPct)) : 100;

  const exposures: ExposureSlice[] = Array.from(constituentValues.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([label, value]) => ({
      id: label.toLowerCase(),
      label,
      value,
      weightPct: totalValue > 0 ? round2(safeMultiply(safeDivide(value, totalValue), 100)) : 0,
    }));

  if (unknownValue > 0) {
    exposures.push({
      id: 'unknown',
      label: 'Unknown / No verified disclosure',
      value: unknownValue,
      weightPct: unknownWeightPct,
      isUnknown: true,
    });
  }

  return {
    exposures,
    coveredWeightPct,
    unknownWeightPct,
    disclosureDates,
  };
}

/**
 * Compares actual allocation slices against user-defined target weights in percentage points.
 * Strictly read-only hypothetical guidance: never creates transactions or forecast obligations (AT-050).
 */
export function computeAllocationDrift(
  actualSlices: ExposureSlice[],
  targetWeightsPct: Record<string, number>,
  totalPortfolioValue: number
): AllocationDriftRow[] {
  const categories = new Set<string>([
    ...actualSlices.map(s => s.label),
    ...Object.keys(targetWeightsPct),
  ]);
  const actualByLabel = new Map(actualSlices.map(s => [s.label, s]));

  return Array.from(categories)
    .map(category => {
      const actual = actualByLabel.get(category);
      const actualValue = actual?.value ?? 0;
      const actualPct = totalPortfolioValue > 0
        ? round2(safeMultiply(safeDivide(actualValue, totalPortfolioValue), 100))
        : 0;
      const targetPct = round2(targetWeightsPct[category] ?? 0);
      const driftPctPoints = round2(safeSubtract(actualPct, targetPct));
      const targetValue = round2(safeMultiply(totalPortfolioValue, safeDivide(targetPct, 100)));
      const hypotheticalDelta = round2(safeSubtract(targetValue, actualValue));
      return {
        category,
        actualValue,
        actualPct,
        targetPct,
        driftPctPoints,
        hypotheticalDelta,
        isHypothetical: true as const,
      };
    })
    .sort((a, b) => Math.abs(b.driftPctPoints) - Math.abs(a.driftPctPoints));
}
