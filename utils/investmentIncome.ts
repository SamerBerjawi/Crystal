import type {
  BillPayment,
  Currency,
  HistoricalFxStore,
  InvestmentInstrument,
  InvestmentTransaction,
} from '../types';
import { getMainCurrency, round2, safeAdd, safeSubtract } from '../utils';
import { convertHistoricalAmount } from './historicalFx';
import { effectiveEventType } from './investmentEngine';

export interface DividendCalendarEntry {
  id: string;
  symbol: string;
  instrumentId?: string;
  exDate?: string;
  payDate: string;
  expectedGrossAmount: number;
  expectedWithholdingAmount: number;
  expectedNetAmount: number;
  currency: Currency;
  status: 'announced' | 'estimated';
  /** Informational only unless the user explicitly approves adding a Planning commitment. */
  approvedForPlanning: boolean;
  linkedCommitmentId?: string;
}

export interface AccumulatingFundNotice {
  symbol: string;
  instrumentName: string;
  distributionPolicy: 'accumulating';
  reportedCashDividend: 0;
  explanation: string;
}

export interface InvestmentIncomeEventSummary {
  eventId: string;
  date: string;
  symbol: string;
  eventType: 'dividend' | 'interest' | 'reinvestment' | 'fee' | 'withholding';
  grossNative: number;
  withholdingNative: number;
  feeNative: number;
  netCashNative: number;
  currency: Currency;
  grossReporting: number;
  withholdingReporting: number;
  feeReporting: number;
  netCashReporting: number;
  linkedTransactionId?: string;
  fxSource: string;
}

export interface InvestmentIncomeSummary {
  reportingCurrency: Currency;
  grossDividendsReporting: number;
  withholdingReporting: number;
  netCashDividendsReporting: number;
  interestReporting: number;
  reinvestedIncomeReporting: number;
  feesReporting: number;
  events: InvestmentIncomeEventSummary[];
  accumulatingFundNotices: AccumulatingFundNotice[];
}

export function isAccumulatingInstrument(
  symbol: string,
  instruments: InvestmentInstrument[] = [],
  transactions: InvestmentTransaction[] = []
): boolean {
  const sym = symbol.trim().toUpperCase();
  const inst = instruments.find(i => i.aliases.some(alias => alias.toUpperCase() === sym));
  if (inst?.fundDisclosures?.accumulating) return true;
  return transactions.some(tx => {
    const ev = tx.sourceEvidence as Record<string, unknown> | undefined;
    return tx.symbol.toUpperCase() === sym && (ev?.distributionPolicy === 'accumulating' || ev?.accumulating === true);
  });
}

/**
 * Summarizes realized investment income, withholding, reinvestments, and fees.
 * - Dividend 100 less 15 withholding => gross 100, withholding 15, net cash 85 (AT-028).
 * - Reinvested dividend => recorded in reinvestedIncomeReporting without double-counting cash receipt (AT-029).
 * - Accumulating ETF/fund => never fabricates personal cash dividends (AT-030).
 */
export function summarizeInvestmentIncome(input: {
  transactions: InvestmentTransaction[];
  instruments?: InvestmentInstrument[];
  reportingCurrency?: Currency;
  historicalFx?: HistoricalFxStore;
  currentRates?: Record<string, number>;
  startDate?: string;
  endDate?: string;
  asOfDate?: string;
}): InvestmentIncomeSummary {
  const reportingCurrency = input.reportingCurrency ?? getMainCurrency();
  const asOfDate = input.asOfDate ?? '9999-12-31';

  let grossDividendsReporting = 0;
  let withholdingReporting = 0;
  let netCashDividendsReporting = 0;
  let interestReporting = 0;
  let reinvestedIncomeReporting = 0;
  let feesReporting = 0;
  const events: InvestmentIncomeEventSummary[] = [];

  for (const tx of input.transactions) {
    if (tx.status === 'reversed' || tx.status === 'future' || tx.status === 'pending' || tx.date > asOfDate) {
      continue;
    }
    if (input.startDate && tx.date < input.startDate) continue;
    if (input.endDate && tx.date > input.endDate) continue;

    const kind = effectiveEventType(tx);
    if (
      kind !== 'dividend' &&
      kind !== 'interest' &&
      kind !== 'reinvestment' &&
      kind !== 'fee' &&
      kind !== 'withholding'
    ) {
      continue;
    }

    const currency = tx.currency ?? reportingCurrency;
    const rawGross = tx.grossAmount ?? (tx.quantity > 0 && tx.price > 0 ? tx.quantity * tx.price : tx.price);
    const fee = Math.max(0, tx.fee ?? (kind === 'fee' ? rawGross : 0));
    const withholding = Math.max(0, tx.withholding ?? (kind === 'withholding' ? rawGross : 0));
    const grossNative = kind === 'fee' || kind === 'withholding' ? 0 : round2(rawGross);
    const netCashNative = kind === 'reinvestment'
      ? 0
      : round2(safeSubtract(grossNative, safeAdd(fee, withholding)));

    const fxOpts = {
      from: currency,
      to: reportingCurrency,
      date: tx.date,
      store: input.historicalFx,
      currentRates: input.currentRates,
      allowCurrentRateEstimate: true,
    };

    const fxGross = convertHistoricalAmount(grossNative, fxOpts);
    const fxWh = convertHistoricalAmount(withholding, fxOpts);
    const fxFee = convertHistoricalAmount(fee, fxOpts);
    const fxNet = convertHistoricalAmount(netCashNative, fxOpts);

    const grossReporting = round2(fxGross.amount ?? 0);
    const withholdingRep = round2(fxWh.amount ?? 0);
    const feeRep = round2(fxFee.amount ?? 0);
    const netReporting = round2(fxNet.amount ?? 0);

    if (kind === 'dividend') {
      grossDividendsReporting = round2(safeAdd(grossDividendsReporting, grossReporting));
      withholdingReporting = round2(safeAdd(withholdingReporting, withholdingRep));
      netCashDividendsReporting = round2(safeAdd(netCashDividendsReporting, netReporting));
      feesReporting = round2(safeAdd(feesReporting, feeRep));
    } else if (kind === 'interest') {
      interestReporting = round2(safeAdd(interestReporting, grossReporting));
      withholdingReporting = round2(safeAdd(withholdingReporting, withholdingRep));
      feesReporting = round2(safeAdd(feesReporting, feeRep));
    } else if (kind === 'reinvestment') {
      reinvestedIncomeReporting = round2(safeAdd(reinvestedIncomeReporting, grossReporting));
      withholdingReporting = round2(safeAdd(withholdingReporting, withholdingRep));
      feesReporting = round2(safeAdd(feesReporting, feeRep));
    } else if (kind === 'fee') {
      feesReporting = round2(safeAdd(feesReporting, feeRep));
    } else if (kind === 'withholding') {
      withholdingReporting = round2(safeAdd(withholdingReporting, withholdingRep));
    }

    events.push({
      eventId: tx.id,
      date: tx.date,
      symbol: tx.symbol.toUpperCase(),
      eventType: kind,
      grossNative,
      withholdingNative: round2(withholding),
      feeNative: round2(fee),
      netCashNative,
      currency,
      grossReporting,
      withholdingReporting: withholdingRep,
      feeReporting: feeRep,
      netCashReporting: netReporting,
      linkedTransactionId: tx.linkedTransactionId,
      fxSource: fxGross.fx.source,
    });
  }

  const accumulatingFundNotices: AccumulatingFundNotice[] = [];
  const seenAcc = new Set<string>();
  for (const inst of input.instruments ?? []) {
    if (inst.fundDisclosures?.accumulating) {
      const sym = (inst.aliases[0] ?? inst.name).toUpperCase();
      if (seenAcc.has(sym)) continue;
      seenAcc.add(sym);
      accumulatingFundNotices.push({
        symbol: sym,
        instrumentName: inst.name,
        distributionPolicy: 'accumulating',
        reportedCashDividend: 0,
        explanation: 'Accumulating fund: internal income is retained inside NAV and never recognized as personal cash distribution.',
      });
    }
  }

  for (const tx of input.transactions) {
    const ev = tx.sourceEvidence as Record<string, unknown> | undefined;
    if (ev?.distributionPolicy === 'accumulating' || ev?.accumulating === true) {
      const sym = tx.symbol.toUpperCase();
      if (seenAcc.has(sym)) continue;
      seenAcc.add(sym);
      accumulatingFundNotices.push({
        symbol: sym,
        instrumentName: tx.name,
        distributionPolicy: 'accumulating',
        reportedCashDividend: 0,
        explanation: 'Accumulating fund: internal income is retained inside NAV and never recognized as personal cash distribution.',
      });
    }
  }

  return {
    reportingCurrency,
    grossDividendsReporting,
    withholdingReporting,
    netCashDividendsReporting,
    interestReporting,
    reinvestedIncomeReporting,
    feesReporting,
    events: events.sort((a, b) => b.date.localeCompare(a.date)),
    accumulatingFundNotices,
  };
}

export const dividendCommitmentIdFor = (entryId: string): string => `div-commit:${entryId}`;

/**
 * Only when the user explicitly confirms a DividendCalendarEntry does Crystal create ONE
 * Planning BillPayment deposit obligation. Calling again preserves any existing commitment/status (no duplicates).
 */
export function buildApprovedDividendCommitment(
  entry: DividendCalendarEntry,
  existingBills: BillPayment[],
  targetAccountId?: string
): { bills: BillPayment[]; commitment: BillPayment; created: boolean } {
  if (!entry.approvedForPlanning) {
    throw new Error('Dividend calendar entries cannot enter Planning forecast without explicit user approval.');
  }
  const commitId = entry.linkedCommitmentId || dividendCommitmentIdFor(entry.id);
  const existing = existingBills.find(b => b.id === commitId);
  if (existing) {
    return { bills: existingBills, commitment: existing, created: false };
  }
  const commitment: BillPayment = {
    id: commitId,
    description: `${entry.symbol} dividend distribution`,
    amount: round2(Math.abs(entry.expectedNetAmount)),
    type: 'deposit',
    currency: entry.currency,
    dueDate: entry.payDate,
    status: 'unpaid',
    accountId: targetAccountId,
    merchant: entry.symbol,
    category: 'Investments',
    fixedPaymentDate: entry.status === 'announced',
  };
  return {
    bills: [...existingBills, commitment],
    commitment,
    created: true,
  };
}
