import type {
  Account,
  Currency,
  InvestmentTransaction,
  PaymentTerm,
  Warrant,
} from '../types';
import { getMainCurrency, round2, safeAdd, safeMultiply, safeRound, safeSubtract } from '../utils';
import {
  isArchivedPaymentTermStatus,
  isOpenPaymentTermStatus,
  warrantTaxBills,
  warrantTaxScheduleTotals,
} from './forecastModel';
import { effectiveEventType } from './investmentEngine';

export interface WarrantInstallmentSummary {
  termId: string;
  label: string;
  amount: number;
  settledAmount: number;
  remainingAmount: number;
  currency?: Currency;
  currencyUnverified: boolean;
  contractualDueDate: string;
  effectiveForecastDate: string;
  isDeferred: boolean;
  status: PaymentTerm['status'];
  archived: boolean;
  projectsIntoForecast: boolean;
  legalNote?: string;
}

export interface WarrantGrantSummary {
  grantId: string;
  isin: string;
  name: string;
  grantDate: string;
  grantCurrency: Currency;
  grantedQuantity: number;
  soldQuantity: number;
  remainingQuantity: number;
  grantFairValueNative: number;
  grantFairValueReporting: number;
  personalCashCostReporting: number;
  economicBasisReporting: number;
  taxableBasisReporting: number;
  realizedProceedsReporting: number;
  currentValueReporting: number;
  unrealizedGainReporting: number | null;
  taxTotalScheduled: number;
  taxSettledTotal: number;
  taxRemainingTotal: number;
  taxCurrency?: Currency;
  installments: WarrantInstallmentSummary[];
}

export function deferWarrantTaxInstallment(
  warrant: Warrant,
  termId: string,
  effectiveForecastDate: string
): Warrant {
  return {
    ...warrant,
    taxPayments: (warrant.taxPayments ?? []).map(term =>
      term.id === termId
        ? { ...term, effectiveForecastDate }
        : term
    ),
  };
}

export function settledInstallmentAmount(term: PaymentTerm): number {
  if (term.status === 'paid' || term.status === 'withheld') {
    return round2(Math.abs(term.amount));
  }
  if (term.status === 'partial') {
    return round2(Math.min(Math.abs(term.amount), Math.max(0, term.paidAmount ?? 0)));
  }
  return 0;
}

/**
 * Computes complete warrant & equity compensation summaries across one or more grants per ISIN.
 * - Keeps grant fair value strictly distinct from personal cash cost (AT-031).
 * - Allocates partial sales across grants chronologically without inventing cash inflows (AT-032).
 * - Reconciles partial settlements, deferred dates, and expired non-waiver statuses (AT-033..035).
 */
export function buildWarrantSummaries(input: {
  warrants: Warrant[];
  investmentTransactions: InvestmentTransaction[];
  accounts: Account[];
  prices: Record<string, number | null>;
  toEur: (amount: number, currency: Currency) => number;
  currencyOf: (symbol: string) => Currency;
  asOfDate: string;
}): WarrantGrantSummary[] {
  const orderedGrants = [...input.warrants]
    .filter(w => w.grantDate.slice(0, 10) <= input.asOfDate)
    .sort((a, b) => a.grantDate.localeCompare(b.grantDate));

  // Chronological sells grouped by normalized ISIN/symbol
  const sellsByIsin = new Map<string, InvestmentTransaction[]>();
  for (const tx of [...input.investmentTransactions].sort((a, b) => a.date.localeCompare(b.date))) {
    if (tx.date.slice(0, 10) > input.asOfDate) continue;
    if (tx.status === 'reversed' || tx.status === 'future' || tx.status === 'pending') continue;
    if (effectiveEventType(tx) !== 'sell') continue;
    const key = tx.symbol.trim().toUpperCase();
    const list = sellsByIsin.get(key) ?? [];
    list.push(tx);
    sellsByIsin.set(key, list);
  }

  const remainingSellQty = new Map<string, { qty: number; proceedsReporting: number }>();
  for (const [sym, txs] of sellsByIsin) {
    let qty = 0;
    let proceeds = 0;
    for (const tx of txs) {
      qty = safeAdd(qty, Math.abs(tx.quantity));
      const txCurr = tx.currency ?? input.currencyOf(sym);
      const net = tx.netAmount ?? safeSubtract(safeMultiply(Math.abs(tx.quantity), tx.price), tx.fee ?? 0);
      proceeds = safeAdd(proceeds, input.toEur(net, txCurr));
    }
    remainingSellQty.set(sym, { qty, proceedsReporting: round2(proceeds) });
  }

  // Also check forecast active bills from authoritative warrantTaxBills
  const activeForecastBillIds = new Set(warrantTaxBills(orderedGrants, input.accounts, input.accounts).map(b => b.id));

  return orderedGrants.map(w => {
    const sym = w.isin.trim().toUpperCase();
    const grantCurrency = w.grantCurrency ?? input.currencyOf(w.isin) ?? getMainCurrency();
    const grantedQty = Math.max(0, w.quantity);

    const pool = remainingSellQty.get(sym);
    const allocatedSold = pool ? Math.min(grantedQty, pool.qty) : 0;
    let allocatedProceeds = 0;
    if (pool && pool.qty > 0 && allocatedSold > 0) {
      const share = allocatedSold / pool.qty;
      allocatedProceeds = round2(safeMultiply(pool.proceedsReporting, share));
      pool.qty = safeRound(safeSubtract(pool.qty, allocatedSold), 8);
      pool.proceedsReporting = round2(safeSubtract(pool.proceedsReporting, allocatedProceeds));
    }
    const remainingQty = safeRound(safeSubtract(grantedQty, allocatedSold), 8);

    const grantFairValueNative = round2(safeMultiply(grantedQty, w.grantPrice));
    const grantFairValueReporting = round2(input.toEur(grantFairValueNative, grantCurrency));
    const personalCashCostReporting = round2(w.personalCost ?? 0);
    const remainingFraction = grantedQty > 0 ? remainingQty / grantedQty : 0;
    const economicBasisReporting = round2(safeMultiply(grantFairValueReporting, remainingFraction));
    const taxableBasisPerUnit = w.taxableBasisPerUnit ?? w.grantPrice;
    const taxableBasisReporting = round2(
      input.toEur(safeMultiply(remainingQty, taxableBasisPerUnit), grantCurrency)
    );

    const rawPrice = input.prices[w.isin] ?? input.prices[sym];
    const hasPrice = typeof rawPrice === 'number' && Number.isFinite(rawPrice) && rawPrice >= 0;
    const priceCurr = input.currencyOf(w.isin);
    const currentValueReporting = hasPrice
      ? round2(input.toEur(safeMultiply(remainingQty, rawPrice), priceCurr))
      : 0;
    const unrealizedGainReporting = hasPrice
      ? round2(safeSubtract(currentValueReporting, economicBasisReporting))
      : null;

    const terms = w.taxPayments ?? [];
    const taxCurrency = w.taxCurrency ?? (w.taxType === 'percentage' ? grantCurrency : undefined);
    const { subtotals } = warrantTaxScheduleTotals(terms, w.taxAmount ?? 0, taxCurrency);
    const taxTotalScheduled = terms.reduce((s, t) => round2(safeAdd(s, Math.abs(t.amount))), 0);

    let taxSettledTotal = 0;
    let taxRemainingTotal = 0;
    const installments: WarrantInstallmentSummary[] = terms.map(term => {
      const settled = settledInstallmentAmount(term);
      const isCancelledOrWaived = term.status === 'cancelled' || term.status === 'waived';
      const archived = isArchivedPaymentTermStatus(term.status);
      // Note AT-034: 'expired' stops recurring forecast generation, NOT a legal waiver — keep underlying balance visible if unsettled
      const remaining = isCancelledOrWaived
        ? 0
        : round2(Math.max(0, safeSubtract(Math.abs(term.amount), settled)));
      taxSettledTotal = round2(safeAdd(taxSettledTotal, settled));
      taxRemainingTotal = round2(safeAdd(taxRemainingTotal, remaining));

      const billId = `warrant-tax-${w.id}-${term.id}`;
      const projectsIntoForecast = activeForecastBillIds.has(billId) && isOpenPaymentTermStatus(term.status);
      const contractualDueDate = term.dueDate;
      const effectiveForecastDate = term.effectiveForecastDate || term.dueDate;

      return {
        termId: term.id,
        label: term.label,
        amount: round2(Math.abs(term.amount)),
        settledAmount: settled,
        remainingAmount: remaining,
        currency: term.currency ?? taxCurrency ?? (subtotals[0]?.[0]),
        currencyUnverified: !term.currency,
        contractualDueDate,
        effectiveForecastDate,
        isDeferred: Boolean(term.effectiveForecastDate && term.effectiveForecastDate !== term.dueDate),
        status: term.status,
        archived,
        projectsIntoForecast,
        legalNote: term.status === 'expired'
          ? 'Expired forecast occurrence — not regenerated in cash flow, and not a legal waiver of underlying tax liability.'
          : undefined,
      };
    });

    return {
      grantId: w.id,
      isin: w.isin,
      name: w.name,
      grantDate: w.grantDate,
      grantCurrency,
      grantedQuantity: grantedQty,
      soldQuantity: allocatedSold,
      remainingQuantity: remainingQty,
      grantFairValueNative,
      grantFairValueReporting,
      personalCashCostReporting,
      economicBasisReporting,
      taxableBasisReporting,
      realizedProceedsReporting: allocatedProceeds,
      currentValueReporting,
      unrealizedGainReporting,
      taxTotalScheduled,
      taxSettledTotal,
      taxRemainingTotal,
      taxCurrency,
      installments,
    };
  });
}
