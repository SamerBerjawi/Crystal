import { round2, safeAdd, safeDivide, safeMultiply, safeRound, safeSubtract } from '../utils';
import type { Warrant } from '../types';

/** Computes safe net gain/loss wording for a vehicle so appreciating cars don't say "Lost €0". */
export function vehicleChangeSummary(purchasePrice: number, currentValue: number, ownedMonths: number): {
  delta: number;
  isGain: boolean;
  annualPct: number;
} {
  if (!purchasePrice || purchasePrice <= 0) return { delta: 0, isGain: false, annualPct: 0 };
  const delta = round2(safeSubtract(currentValue, purchasePrice));
  const isGain = delta > 0;
  const years = Math.max(1, ownedMonths) / 12;
  const annualPct = round2(safeMultiply(safeDivide(safeDivide(Math.abs(delta), purchasePrice), years), 100));
  return { delta, isGain, annualPct };
}

/** Splits vehicle cost-per-km into running costs vs. depreciation using safe math. */
export function vehicleCostPerKmBreakdown(runningCosts: number, depreciation: number, kmDriven: number): {
  runningPerKm: number | null;
  depreciationPerKm: number | null;
  totalPerKm: number | null;
} {
  if (!kmDriven || kmDriven <= 0) {
    return { runningPerKm: null, depreciationPerKm: null, totalPerKm: null };
  }
  const depPositive = Math.max(0, depreciation);
  const runningPerKm = safeRound(safeDivide(runningCosts, kmDriven), 3);
  const depreciationPerKm = safeRound(safeDivide(depPositive, kmDriven), 3);
  const totalPerKm = safeRound(safeDivide(safeAdd(runningCosts, depPositive), kmDriven), 3);
  return { runningPerKm, depreciationPerKm, totalPerKm };
}

/** Computes monthly net cash flow for a rental property: rent - monthly mortgage - monthly ownership costs. */
export function propertyMonthlyCashFlow(params: {
  monthlyRent: number;
  monthlyMortgage: number;
  yearlyCosts: number;
}): number {
  const monthlyCosts = safeDivide(params.yearlyCosts, 12);
  return round2(safeSubtract(safeSubtract(params.monthlyRent, params.monthlyMortgage), monthlyCosts));
}

/** Computes safe warrant totals, pre-tax gain, after-tax net gain, and return percentage. */
export function warrantAfterTaxSummary(
  grants: readonly Warrant[],
  unitPrice: number | null,
): {
  units: number;
  grantBasis: number;
  marketValue: number;
  taxTotal: number;
  preTaxGain: number;
  afterTaxGain: number;
  afterTaxReturnPct: number;
} {
  let units = 0;
  let grantBasis = 0;
  let taxTotal = 0;
  for (const grant of grants) {
    const qty = Number.isFinite(grant.quantity) ? grant.quantity : 0;
    const gPrice = Number.isFinite(grant.grantPrice) ? grant.grantPrice : 0;
    units = safeAdd(units, qty);
    grantBasis = safeAdd(grantBasis, safeMultiply(qty, gPrice));
    taxTotal = safeAdd(taxTotal, Number.isFinite(grant.taxAmount) ? (grant.taxAmount || 0) : 0);
  }
  const marketValue = unitPrice !== null ? round2(safeMultiply(units, unitPrice)) : round2(grantBasis);
  const roundedBasis = round2(grantBasis);
  const roundedTax = round2(taxTotal);
  const preTaxGain = round2(safeSubtract(marketValue, roundedBasis));
  const afterTaxGain = round2(safeSubtract(preTaxGain, roundedTax));
  const afterTaxReturnPct = roundedBasis > 0 ? round2(safeMultiply(safeDivide(afterTaxGain, roundedBasis), 100)) : 0;
  return {
    units,
    grantBasis: roundedBasis,
    marketValue,
    taxTotal: roundedTax,
    preTaxGain,
    afterTaxGain,
    afterTaxReturnPct,
  };
}

/** Adjusts a future nominal amount to today's purchasing power given an annual inflation percentage. */
export function realPurchasingPower(nominalAmount: number, annualInflationPct: number, years: number): number {
  if (!Number.isFinite(nominalAmount) || years <= 0 || !annualInflationPct || annualInflationPct <= 0) {
    return round2(nominalAmount || 0);
  }
  const factor = Math.pow(1 + annualInflationPct / 100, years);
  return round2(safeDivide(nominalAmount, factor));
}

/** Picks singular or plural label cleanly (e.g. `1 coffee` instead of `1 coffees`). */
export function equivalentUnitLabel(count: number, label: string, pluralLabel: string): string {
  return count === 1 ? label.toLowerCase() : pluralLabel;
}
