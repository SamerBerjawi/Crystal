import type {
  Account,
  Currency,
  HistoricalFxStore,
  InvestmentEventType,
  InvestmentLibrary,
  InvestmentTransaction,
  Warrant,
} from '../types';
import { parseLocalDate, round2, safeAdd, safeDivide, safeMultiply, safeRound, safeSubtract, toLocalISOString } from '../utils';
import { exceedsAvailableShares } from './saleQuantity';
import { normalizeTicker, resolveInstrumentForSymbol } from './investmentInstruments';

export type CostBasisMethod = 'average' | 'fifo';

export interface AcquisitionLot {
  id: string;
  positionKey: string;
  accountId?: string;
  instrumentId?: string;
  listingId?: string;
  symbol: string;
  acquiredDate: string;
  originalQuantity: number;
  remainingQuantity: number;
  unitCostNative: number;
  nativeCurrency: Currency;
  unitCostReporting: number;
  reportingCurrency: Currency;
  sourceEventId: string;
  sourceKind: 'buy' | 'grant' | 'reinvestment' | 'transfer_in' | 'opening_position';
  grantFairValueUnit?: number;
  personalCashCostUnit?: number;
  taxableBasisUnit?: number;
  basisKnown: boolean;
  fxSource: string;
}

export interface LotConsumption {
  lotId: string;
  acquiredDate: string;
  quantity: number;
  unitCostReporting: number;
  costReporting: number;
  basisKnown: boolean;
}

export interface DisposalRecord {
  eventId: string;
  date: string;
  positionKey: string;
  accountId?: string;
  instrumentId?: string;
  symbol: string;
  name: string;
  quantity: number;
  grossProceedsNative: number;
  feesNative: number;
  netProceedsNative: number;
  unitPriceReporting: number;
  unitBasisReporting: number | null;
  proceedsReporting: number;
  feesReporting: number;
  costBasisReporting: number | null;
  gainReporting: number | null;
  gainPercent: number | null;
  method: CostBasisMethod;
  basisComplete: boolean;
  consumedLots: LotConsumption[];
  fxSource: string;
}

export interface IncomeEventRecord {
  eventId: string;
  date: string;
  eventType: 'dividend' | 'interest' | 'reinvestment';
  positionKey: string;
  accountId?: string;
  instrumentId?: string;
  symbol: string;
  grossAmountNative: number;
  withholdingNative: number;
  netAmountNative: number;
  currency: Currency;
  grossReporting: number;
  withholdingReporting: number;
  netReporting: number;
  linkedTransactionId?: string;
}

export interface FeeEventRecord {
  eventId: string;
  date: string;
  eventType: 'fee' | 'withholding';
  positionKey: string;
  accountId?: string;
  instrumentId?: string;
  symbol: string;
  amountNative: number;
  currency: Currency;
  amountReporting: number;
}

export interface UnresolvedInvestmentEvent {
  eventId: string;
  reason: 'oversell' | 'unknown_basis' | 'ambiguous_identity' | 'unsupported_corporate_action' | 'invalid_quantity';
  detail: string;
  symbol: string;
  accountId?: string;
  date: string;
  shortfallQuantity?: number;
}

export interface PositionState {
  positionKey: string;
  accountId?: string;
  instrumentId?: string;
  listingId?: string;
  symbol: string;
  name: string;
  quantity: number;
  lots: AcquisitionLot[];
  totalCostReporting: number;
  personalCashCostReporting: number;
  grantValueReporting: number;
  basisComplete: boolean;
  openingDate?: string;
  lastTradePriceNative?: number;
  lastTradeCurrency?: Currency;
  status: 'open' | 'closed';
  isWarrant: boolean;
  warrantId?: string;
}

export interface ReplayInput {
  accounts?: Account[];
  trades: InvestmentTransaction[];
  warrants?: Warrant[];
  today?: string;
  method?: CostBasisMethod;
  reportingCurrency?: Currency;
  library?: InvestmentLibrary;
  historicalFx?: HistoricalFxStore;
  includeFeesInBasis?: boolean;
  /** Date-aware converter returning reporting currency value. Falls back to `toEur(amount, currency)`. */
  convertToReporting?: (amount: number, currency: Currency, date: string, event?: InvestmentTransaction) => { amount: number | null; source: string };
  toEur?: (amount: number, currency: Currency) => number;
  currencyOf?: (symbol: string) => Currency;
  /** Group key policy: 'account_and_instrument' preserves broker positions; 'symbol' preserves legacy flat view. */
  positionGrouping?: 'account_and_instrument' | 'symbol';
}

export interface ReplayResult {
  positions: PositionState[];
  disposals: DisposalRecord[];
  incomeEvents: IncomeEventRecord[];
  feeEvents: FeeEventRecord[];
  unresolvedEvents: UnresolvedInvestmentEvent[];
  invalidSaleIds: string[];
  excludedFutureEventIds: string[];
  excludedPendingEventIds: string[];
}

const QTY_EPSILON = 1e-8;
const SUPPORTED_EVENT_TYPES = new Set<InvestmentEventType>([
  'buy',
  'sell',
  'grant',
  'reinvestment',
  'opening_position',
  'split',
  'reverse_split',
  'transfer_in',
  'transfer_out',
  'dividend',
  'interest',
  'fee',
  'withholding',
  'deposit',
  'withdrawal',
  'valuation',
  'correction',
]);

const eventTypePriority = (et: InvestmentEventType): number => {
  switch (et) {
    case 'opening_position':
      return 0;
    case 'grant':
      return 1;
    case 'buy':
    case 'reinvestment':
    case 'transfer_in':
      return 2;
    case 'split':
    case 'reverse_split':
      return 3;
    case 'sell':
    case 'transfer_out':
    case 'redemption':
    case 'exercise':
    case 'expiry':
      return 4;
    default:
      return 5;
  }
};

export const effectiveEventType = (tx: Pick<InvestmentTransaction, 'type' | 'eventType'>): InvestmentEventType => {
  if (tx.eventType) return tx.eventType;
  return tx.type?.toLowerCase() === 'sell' ? 'sell' : 'buy';
};

export function replayInvestmentPositions(input: ReplayInput): ReplayResult {
  const today = input.today ?? toLocalISOString(new Date());
  const method: CostBasisMethod = input.method ?? 'average';
  const reportingCurrency = (input.reportingCurrency ?? 'EUR').toUpperCase();
  const currencyOf = input.currencyOf ?? (() => 'EUR' as Currency);
  const grouping = input.positionGrouping ?? 'account_and_instrument';
  const includeFeesInBasis = input.includeFeesInBasis ?? true;

  const convert = (amount: number, currency: Currency, date: string, event?: InvestmentTransaction): { amount: number; source: string; missing: boolean } => {
    if (currency.toUpperCase() === reportingCurrency) {
      return { amount, source: 'identity', missing: false };
    }
    if (event?.settlementAmount !== undefined && event.settlementCurrency?.toUpperCase() === reportingCurrency && event.grossAmount) {
      const ratio = safeDivide(Math.abs(event.settlementAmount), Math.abs(event.grossAmount));
      return { amount: safeMultiply(amount, ratio), source: 'settlement', missing: false };
    }
    if (event?.fxRate !== undefined && event.fxRate > 0) {
      return { amount: safeMultiply(amount, event.fxRate), source: event.fxSource ?? 'event_fx', missing: false };
    }
    if (input.convertToReporting) {
      const res = input.convertToReporting(amount, currency, date, event);
      if (res.amount !== null && Number.isFinite(res.amount)) {
        return { amount: res.amount, source: res.source, missing: false };
      }
      return { amount: 0, source: 'unavailable', missing: true };
    }
    if (input.toEur) {
      return { amount: input.toEur(amount, currency), source: 'current_rate_estimate', missing: false };
    }
    return { amount, source: 'unconverted', missing: false };
  };

  // Pre-seed positions from investment accounts that carry explicit openingQuantity (without backfilling trades)
  const positionsMap = new Map<string, PositionState>();
  const accountById = new Map((input.accounts ?? []).map(a => [a.id, a]));
  const accountBySymbol = new Map<string, Account>();
  for (const acc of input.accounts ?? []) {
    if (acc.type === 'Investment' && acc.symbol) {
      const sym = normalizeTicker(acc.symbol);
      if (!accountBySymbol.has(sym)) accountBySymbol.set(sym, acc);
    }
  }

  const resolveKey = (symbol: string, accountId?: string, instrumentId?: string, listingId?: string, currency?: Currency) => {
    const sym = normalizeTicker(symbol);
    const resolved = resolveInstrumentForSymbol(input.library, sym, {
      instrumentId,
      listingId,
      currency,
    });
    const instId = instrumentId ?? resolved.instrument?.id;
    const lstId = listingId ?? resolved.listing?.id;
    if (grouping === 'symbol') {
      return { positionKey: sym, instrumentId: instId, listingId: lstId, ambiguous: resolved.ambiguous };
    }
    const entityKey = instId ?? (lstId ? `lst:${lstId}` : `sym:${sym}`);
    const positionKey = accountId ? `${accountId}::${entityKey}` : entityKey;
    return { positionKey, instrumentId: instId, listingId: lstId, ambiguous: resolved.ambiguous };
  };

  const ensurePosition = (params: {
    symbol: string;
    name: string;
    accountId?: string;
    instrumentId?: string;
    listingId?: string;
    isWarrant?: boolean;
    warrantId?: string;
    currency?: Currency;
  }): PositionState => {
    const sym = normalizeTicker(params.symbol);
    const { positionKey, instrumentId, listingId } = resolveKey(sym, params.accountId, params.instrumentId, params.listingId, params.currency);
    let pos = positionsMap.get(positionKey);
    if (!pos) {
      pos = {
        positionKey,
        accountId: params.accountId,
        instrumentId,
        listingId,
        symbol: sym,
        name: params.name || sym,
        quantity: 0,
        lots: [],
        totalCostReporting: 0,
        personalCashCostReporting: 0,
        grantValueReporting: 0,
        basisComplete: true,
        status: 'open',
        isWarrant: !!params.isWarrant,
        warrantId: params.warrantId,
      };
      positionsMap.set(positionKey, pos);
    } else {
      if (params.isWarrant) {
        pos.isWarrant = true;
        pos.warrantId = params.warrantId ?? pos.warrantId;
      }
      if (!pos.instrumentId && instrumentId) pos.instrumentId = instrumentId;
      if (!pos.listingId && listingId) pos.listingId = listingId;
    }
    return pos;
  };

  const excludedFutureEventIds: string[] = [];
  const excludedPendingEventIds: string[] = [];
  const unresolvedEvents: UnresolvedInvestmentEvent[] = [];
  const disposals: DisposalRecord[] = [];
  const incomeEvents: IncomeEventRecord[] = [];
  const feeEvents: FeeEventRecord[] = [];
  const invalidSaleIds: string[] = [];

  type NormalizedEvent = {
    id: string;
    symbol: string;
    name: string;
    date: string;
    eventType: InvestmentEventType;
    quantity: number;
    price: number;
    currency: Currency;
    accountId?: string;
    targetAccountId?: string;
    instrumentId?: string;
    listingId?: string;
    fee: number;
    feeCurrency: Currency;
    withholding: number;
    withholdingCurrency: Currency;
    grossAmount?: number;
    netAmount?: number;
    splitRatio?: number;
    basisKnown: boolean;
    personalCashCost?: number;
    taxableBasis?: number;
    isGrant: boolean;
    warrantId?: string;
    rawTx?: InvestmentTransaction;
  };

  const normalized: NormalizedEvent[] = [];

  // Accounts with explicit dated opening snapshots (never backfill without openingDate + openingQuantity)
  for (const acc of input.accounts ?? []) {
    if (acc.type !== 'Investment' || !acc.symbol) continue;
    if (acc.openingDate && acc.openingDate.slice(0, 10) <= today && typeof acc.openingQuantity === 'number' && acc.openingQuantity > 0) {
      normalized.push({
        id: `opening:${acc.id}`,
        symbol: acc.symbol,
        name: acc.name,
        date: acc.openingDate.slice(0, 10),
        eventType: 'opening_position',
        quantity: acc.openingQuantity,
        price: acc.openingCostBasis && acc.openingQuantity > 0 ? safeDivide(acc.openingCostBasis, acc.openingQuantity) : 0,
        currency: acc.currency ?? 'EUR',
        accountId: acc.id,
        fee: 0,
        feeCurrency: acc.currency ?? 'EUR',
        withholding: 0,
        withholdingCurrency: acc.currency ?? 'EUR',
        basisKnown: acc.openingBasisKnown ?? (typeof acc.openingCostBasis === 'number' && acc.openingCostBasis >= 0),
        isGrant: false,
      });
    }
  }

  for (const w of input.warrants ?? []) {
    const day = (w.grantDate || '').slice(0, 10);
    if (!day) continue;
    if (day > today) {
      excludedFutureEventIds.push(`warrant:${w.id}`);
      continue;
    }
    const gCurr = w.grantCurrency ?? currencyOf(w.isin);
    const accId = w.accountId ?? (grouping === 'account_and_instrument' ? accountBySymbol.get(normalizeTicker(w.isin))?.id : undefined);
    normalized.push({
      id: `warrant:${w.id}`,
      symbol: w.isin,
      name: w.name || w.isin,
      date: day,
      eventType: 'grant',
      quantity: Number(w.quantity) || 0,
      price: Number(w.grantPrice) || 0,
      currency: gCurr,
      accountId: accId,
      fee: 0,
      feeCurrency: gCurr,
      withholding: 0,
      withholdingCurrency: gCurr,
      basisKnown: true,
      personalCashCost: typeof w.personalCost === 'number' ? w.personalCost : 0,
      taxableBasis: typeof w.taxableBasisPerUnit === 'number' ? w.taxableBasisPerUnit : (Number(w.grantPrice) || 0),
      isGrant: true,
      warrantId: w.id,
    });
  }

  for (const tx of input.trades) {
    if (!tx.symbol) continue;
    const day = (tx.effectiveDate ?? tx.tradeDate ?? tx.date ?? '').slice(0, 10);
    if (!day) continue;
    if (tx.status === 'pending' || tx.status === 'reversed') {
      excludedPendingEventIds.push(tx.id);
      continue;
    }
    if (day > today || tx.status === 'future') {
      excludedFutureEventIds.push(tx.id);
      continue;
    }
    const et = effectiveEventType(tx);
    const txCurrency = tx.currency ?? 'EUR';
    const accId = tx.accountId ?? (grouping === 'account_and_instrument' ? accountBySymbol.get(normalizeTicker(tx.symbol))?.id : undefined);
    normalized.push({
      id: tx.id,
      symbol: tx.symbol,
      name: tx.name || tx.symbol,
      date: day,
      eventType: et,
      quantity: Number(tx.quantity) || 0,
      price: Number(tx.price) || 0,
      currency: txCurrency,
      accountId: accId,
      targetAccountId: tx.targetAccountId,
      instrumentId: tx.instrumentId,
      listingId: tx.listingId,
      fee: Number(tx.fee) || 0,
      feeCurrency: tx.feeCurrency ?? txCurrency,
      withholding: Number(tx.withholding) || 0,
      withholdingCurrency: tx.withholdingCurrency ?? txCurrency,
      grossAmount: tx.grossAmount,
      netAmount: tx.netAmount,
      splitRatio: tx.splitRatio,
      basisKnown: tx.basisKnown ?? true,
      personalCashCost: tx.personalCashCost,
      taxableBasis: tx.taxableBasis,
      isGrant: et === 'grant',
      rawTx: tx,
    });
  }

  normalized.sort((a, b) =>
    parseLocalDate(a.date).getTime() - parseLocalDate(b.date).getTime()
    || eventTypePriority(a.eventType) - eventTypePriority(b.eventType)
    || a.id.localeCompare(b.id),
  );

  // Track pending outbound transfer lots when transfer_in/transfer_out are paired across accounts
  const pendingTransfers = new Map<string, AcquisitionLot[]>();

  for (const ev of normalized) {
    if (!SUPPORTED_EVENT_TYPES.has(ev.eventType)) {
      unresolvedEvents.push({
        eventId: ev.id,
        reason: 'unsupported_corporate_action',
        detail: `Unsupported event type "${ev.eventType}" requires manual review.`,
        symbol: normalizeTicker(ev.symbol),
        accountId: ev.accountId,
        date: ev.date,
      });
      continue;
    }

    const pos = ensurePosition({
      symbol: ev.symbol,
      name: ev.name,
      accountId: ev.accountId,
      instrumentId: ev.instrumentId,
      listingId: ev.listingId,
      isWarrant: ev.isGrant,
      warrantId: ev.warrantId,
      currency: ev.currency,
    });

    if (!pos.openingDate || ev.date < pos.openingDate) {
      pos.openingDate = ev.date;
    }

    if (ev.eventType === 'buy' || ev.eventType === 'grant' || ev.eventType === 'reinvestment' || ev.eventType === 'opening_position' || ev.eventType === 'transfer_in') {
      const q = ev.quantity;
      if (q <= 0) {
        if (ev.eventType !== 'opening_position') {
          unresolvedEvents.push({
            eventId: ev.id,
            reason: 'invalid_quantity',
            detail: `Non-positive acquisition quantity (${q}) for ${pos.symbol}.`,
            symbol: pos.symbol,
            accountId: pos.accountId,
            date: ev.date,
          });
        }
        continue;
      }

      if (ev.eventType === 'transfer_in' && ev.rawTx?.linkedTransferId && pendingTransfers.has(ev.rawTx.linkedTransferId)) {
        const carriedLots = pendingTransfers.get(ev.rawTx.linkedTransferId)!;
        pendingTransfers.delete(ev.rawTx.linkedTransferId);
        for (const lot of carriedLots) {
          pos.lots.push({ ...lot, positionKey: pos.positionKey, accountId: pos.accountId });
          pos.quantity = safeAdd(pos.quantity, lot.remainingQuantity);
        }
        continue;
      }

      const grossNative = safeMultiply(q, ev.price);
      const feeConv = ev.fee > 0 ? convert(ev.fee, ev.feeCurrency, ev.date, ev.rawTx) : { amount: 0, source: 'identity', missing: false };
      const grossConv = convert(grossNative, ev.currency, ev.date, ev.rawTx);
      const totalReporting = includeFeesInBasis ? safeAdd(grossConv.amount, feeConv.amount) : grossConv.amount;
      const unitCostNative = q > 0 ? safeDivide(includeFeesInBasis && ev.feeCurrency === ev.currency ? safeAdd(grossNative, ev.fee) : grossNative, q) : 0;
      const unitCostReporting = q > 0 ? safeDivide(totalReporting, q) : 0;
      const basisKnown = ev.basisKnown && !grossConv.missing;

      const sourceKind: AcquisitionLot['sourceKind'] =
        ev.eventType === 'grant' ? 'grant'
        : ev.eventType === 'reinvestment' ? 'reinvestment'
        : ev.eventType === 'transfer_in' ? 'transfer_in'
        : ev.eventType === 'opening_position' ? 'opening_position'
        : 'buy';

      const personalUnit = ev.isGrant
        ? (typeof ev.personalCashCost === 'number' ? safeDivide(convert(ev.personalCashCost, ev.currency, ev.date, ev.rawTx).amount, q) : 0)
        : unitCostReporting;
      const grantFmvUnit = ev.isGrant ? unitCostReporting : undefined;
      const taxableUnit = typeof ev.taxableBasis === 'number'
        ? convert(ev.taxableBasis, ev.currency, ev.date, ev.rawTx).amount
        : unitCostReporting;

      const lot: AcquisitionLot = {
        id: `lot:${ev.id}`,
        positionKey: pos.positionKey,
        accountId: pos.accountId,
        instrumentId: pos.instrumentId,
        listingId: pos.listingId,
        symbol: pos.symbol,
        acquiredDate: ev.date,
        originalQuantity: q,
        remainingQuantity: q,
        unitCostNative,
        nativeCurrency: ev.currency,
        unitCostReporting,
        reportingCurrency,
        sourceEventId: ev.id,
        sourceKind,
        grantFairValueUnit: grantFmvUnit,
        personalCashCostUnit: personalUnit,
        taxableBasisUnit: taxableUnit,
        basisKnown,
        fxSource: grossConv.source,
      };

      pos.lots.push(lot);
      pos.quantity = safeAdd(pos.quantity, q);
      if (!basisKnown) pos.basisComplete = false;
      if (ev.eventType === 'buy' && ev.price > 0) {
        pos.lastTradePriceNative = ev.price;
        pos.lastTradeCurrency = ev.currency;
      }
      if (ev.fee > 0) {
        feeEvents.push({
          eventId: ev.id,
          date: ev.date,
          eventType: 'fee',
          positionKey: pos.positionKey,
          accountId: pos.accountId,
          instrumentId: pos.instrumentId,
          symbol: pos.symbol,
          amountNative: ev.fee,
          currency: ev.feeCurrency,
          amountReporting: feeConv.amount,
        });
      }
      if (ev.eventType === 'reinvestment') {
        const netNative = ev.netAmount ?? grossNative;
        const grossInc = ev.grossAmount ?? netNative;
        const whNative = ev.withholding;
        incomeEvents.push({
          eventId: ev.id,
          date: ev.date,
          eventType: 'reinvestment',
          positionKey: pos.positionKey,
          accountId: pos.accountId,
          instrumentId: pos.instrumentId,
          symbol: pos.symbol,
          grossAmountNative: grossInc,
          withholdingNative: whNative,
          netAmountNative: netNative,
          currency: ev.currency,
          grossReporting: convert(grossInc, ev.currency, ev.date, ev.rawTx).amount,
          withholdingReporting: whNative > 0 ? convert(whNative, ev.withholdingCurrency, ev.date, ev.rawTx).amount : 0,
          netReporting: convert(netNative, ev.currency, ev.date, ev.rawTx).amount,
          linkedTransactionId: ev.rawTx?.linkedTransactionId,
        });
      }
      continue;
    }

    if (ev.eventType === 'split' || ev.eventType === 'reverse_split') {
      const ratio = ev.splitRatio;
      if (!ratio || !Number.isFinite(ratio) || ratio <= 0) {
        unresolvedEvents.push({
          eventId: ev.id,
          reason: 'unsupported_corporate_action',
          detail: `Corporate action ${ev.eventType} on ${pos.symbol} has invalid splitRatio.`,
          symbol: pos.symbol,
          accountId: pos.accountId,
          date: ev.date,
        });
        continue;
      }
      const effectiveRatio = ev.eventType === 'reverse_split' && ratio > 1 ? safeDivide(1, ratio) : ratio;
      pos.quantity = safeMultiply(pos.quantity, effectiveRatio);
      pos.lots = pos.lots.map(lot => ({
        ...lot,
        originalQuantity: safeMultiply(lot.originalQuantity, effectiveRatio),
        remainingQuantity: safeMultiply(lot.remainingQuantity, effectiveRatio),
        unitCostNative: safeDivide(lot.unitCostNative, effectiveRatio),
        unitCostReporting: safeDivide(lot.unitCostReporting, effectiveRatio),
        grantFairValueUnit: lot.grantFairValueUnit !== undefined ? safeDivide(lot.grantFairValueUnit, effectiveRatio) : undefined,
        personalCashCostUnit: lot.personalCashCostUnit !== undefined ? safeDivide(lot.personalCashCostUnit, effectiveRatio) : undefined,
        taxableBasisUnit: lot.taxableBasisUnit !== undefined ? safeDivide(lot.taxableBasisUnit, effectiveRatio) : undefined,
      }));
      continue;
    }

    if (ev.eventType === 'transfer_out') {
      const q = ev.quantity;
      if (q <= 0 || exceedsAvailableShares(q, pos.quantity)) {
        invalidSaleIds.push(ev.id);
        unresolvedEvents.push({
          eventId: ev.id,
          reason: 'oversell',
          detail: `Transfer out of ${q} exceeds held ${pos.quantity} on ${pos.symbol}.`,
          symbol: pos.symbol,
          accountId: pos.accountId,
          date: ev.date,
          shortfallQuantity: Math.max(0, safeSubtract(q, pos.quantity)),
        });
        continue;
      }
      let toTransfer = Math.min(q, pos.quantity);
      const movedLots: AcquisitionLot[] = [];
      for (const lot of pos.lots) {
        if (toTransfer <= QTY_EPSILON) break;
        if (lot.remainingQuantity <= QTY_EPSILON) continue;
        const take = Math.min(toTransfer, lot.remainingQuantity);
        lot.remainingQuantity = safeSubtract(lot.remainingQuantity, take);
        toTransfer = safeSubtract(toTransfer, take);
        movedLots.push({ ...lot, remainingQuantity: take, originalQuantity: take });
      }
      pos.lots = pos.lots.filter(l => l.remainingQuantity > QTY_EPSILON);
      pos.quantity = Math.max(0, safeSubtract(pos.quantity, Math.min(q, pos.quantity)));
      if (pos.quantity <= QTY_EPSILON) pos.quantity = 0;

      if (ev.targetAccountId) {
        const targetAcc = accountById.get(ev.targetAccountId);
        const dest = ensurePosition({
          symbol: ev.symbol,
          name: targetAcc?.name || ev.name,
          accountId: ev.targetAccountId,
          instrumentId: pos.instrumentId,
          listingId: pos.listingId,
          isWarrant: pos.isWarrant,
          currency: ev.currency,
        });
        for (const lot of movedLots) {
          dest.lots.push({ ...lot, positionKey: dest.positionKey, accountId: ev.targetAccountId });
          dest.quantity = safeAdd(dest.quantity, lot.remainingQuantity);
          if (!lot.basisKnown) dest.basisComplete = false;
        }
      } else if (ev.rawTx?.linkedTransferId) {
        pendingTransfers.set(ev.rawTx.linkedTransferId, movedLots);
      }
      continue;
    }

    if (ev.eventType === 'sell' || ev.eventType === 'redemption' || ev.eventType === 'exercise' || ev.eventType === 'expiry') {
      const q = ev.quantity;
      if (q <= 0) {
        unresolvedEvents.push({
          eventId: ev.id,
          reason: 'invalid_quantity',
          detail: `Non-positive disposal quantity (${q}) on ${pos.symbol}.`,
          symbol: pos.symbol,
          accountId: pos.accountId,
          date: ev.date,
        });
        continue;
      }

      if (exceedsAvailableShares(q, pos.quantity)) {
        invalidSaleIds.push(ev.id);
        unresolvedEvents.push({
          eventId: ev.id,
          reason: 'oversell',
          detail: `Sold ${q} units of ${pos.symbol} while only ${pos.quantity} held.`,
          symbol: pos.symbol,
          accountId: pos.accountId,
          date: ev.date,
          shortfallQuantity: safeSubtract(q, pos.quantity),
        });
        continue;
      }

      const effectiveSaleQty = Math.min(q, pos.quantity);
      const grossNative = safeMultiply(q, ev.price);
      const feesNative = ev.fee;
      const netNative = Math.max(0, safeSubtract(grossNative, feesNative));
      const grossConv = convert(grossNative, ev.currency, ev.date, ev.rawTx);
      const feeConv = feesNative > 0 ? convert(feesNative, ev.feeCurrency, ev.date, ev.rawTx) : { amount: 0, source: 'identity', missing: false };
      const proceedsReporting = Math.max(0, safeSubtract(grossConv.amount, feeConv.amount));

      if (ev.eventType === 'sell' && ev.price > 0) {
        pos.lastTradePriceNative = ev.price;
        pos.lastTradeCurrency = ev.currency;
      }

      const consumedLots: LotConsumption[] = [];
      let totalBasisReporting = 0;
      let basisComplete = !grossConv.missing;

      if (method === 'fifo') {
        let remaining = effectiveSaleQty;
        for (const lot of pos.lots) {
          if (remaining <= QTY_EPSILON) break;
          if (lot.remainingQuantity <= QTY_EPSILON) continue;
          const take = Math.min(remaining, lot.remainingQuantity);
          const cost = safeMultiply(take, lot.unitCostReporting);
          totalBasisReporting = safeAdd(totalBasisReporting, cost);
          if (!lot.basisKnown) basisComplete = false;
          consumedLots.push({
            lotId: lot.id,
            acquiredDate: lot.acquiredDate,
            quantity: take,
            unitCostReporting: lot.unitCostReporting,
            costReporting: cost,
            basisKnown: lot.basisKnown,
          });
          lot.remainingQuantity = safeSubtract(lot.remainingQuantity, take);
          remaining = safeSubtract(remaining, take);
        }
      } else {
        // Average cost over all currently held lots
        const totalLotQty = pos.lots.reduce((sum, lot) => safeAdd(sum, lot.remainingQuantity), 0);
        const totalLotCost = pos.lots.reduce((sum, lot) => safeAdd(sum, safeMultiply(lot.remainingQuantity, lot.unitCostReporting)), 0);
        const anyUnknown = pos.lots.some(lot => lot.remainingQuantity > QTY_EPSILON && !lot.basisKnown);
        if (anyUnknown) basisComplete = false;
        const avgUnitCost = totalLotQty > QTY_EPSILON ? safeDivide(totalLotCost, totalLotQty) : 0;
        totalBasisReporting = safeMultiply(effectiveSaleQty, avgUnitCost);
        const sellFraction = totalLotQty > QTY_EPSILON ? Math.min(1, safeDivide(effectiveSaleQty, totalLotQty)) : 0;
        for (const lot of pos.lots) {
          if (lot.remainingQuantity <= QTY_EPSILON) continue;
          const take = safeMultiply(lot.remainingQuantity, sellFraction);
          consumedLots.push({
            lotId: lot.id,
            acquiredDate: lot.acquiredDate,
            quantity: take,
            unitCostReporting: avgUnitCost,
            costReporting: safeMultiply(take, avgUnitCost),
            basisKnown: lot.basisKnown,
          });
          lot.remainingQuantity = safeSubtract(lot.remainingQuantity, take);
        }
      }

      pos.lots = pos.lots.filter(lot => lot.remainingQuantity > QTY_EPSILON);
      pos.quantity = Math.max(0, safeSubtract(pos.quantity, effectiveSaleQty));
      if (pos.quantity <= QTY_EPSILON) {
        pos.quantity = 0;
        pos.lots = [];
      }

      const unitPriceReporting = q > 0 ? safeDivide(grossConv.amount, q) : 0;
      const unitBasisReporting = basisComplete && effectiveSaleQty > 0 ? safeDivide(totalBasisReporting, effectiveSaleQty) : null;
      const costBasisReporting = basisComplete ? totalBasisReporting : null;
      const gainReporting = basisComplete && costBasisReporting !== null ? safeSubtract(proceedsReporting, costBasisReporting) : null;
      const gainPercent = gainReporting !== null && costBasisReporting && costBasisReporting > 0
        ? safeMultiply(safeDivide(gainReporting, costBasisReporting), 100)
        : null;

      disposals.push({
        eventId: ev.id,
        date: ev.date,
        positionKey: pos.positionKey,
        accountId: pos.accountId,
        instrumentId: pos.instrumentId,
        symbol: pos.symbol,
        name: pos.name,
        quantity: q,
        grossProceedsNative: grossNative,
        feesNative,
        netProceedsNative: netNative,
        unitPriceReporting,
        unitBasisReporting,
        proceedsReporting,
        feesReporting: feeConv.amount,
        costBasisReporting,
        gainReporting,
        gainPercent,
        method,
        basisComplete,
        consumedLots,
        fxSource: grossConv.source,
      });

      if (feesNative > 0) {
        feeEvents.push({
          eventId: ev.id,
          date: ev.date,
          eventType: 'fee',
          positionKey: pos.positionKey,
          accountId: pos.accountId,
          instrumentId: pos.instrumentId,
          symbol: pos.symbol,
          amountNative: feesNative,
          currency: ev.feeCurrency,
          amountReporting: feeConv.amount,
        });
      }
      continue;
    }

    if (ev.eventType === 'dividend' || ev.eventType === 'interest') {
      const grossNative = ev.grossAmount ?? (ev.price > 0 && ev.quantity > 0 ? safeMultiply(ev.quantity, ev.price) : ev.price);
      const whNative = ev.withholding;
      const netNative = ev.netAmount ?? Math.max(0, safeSubtract(grossNative, whNative));
      incomeEvents.push({
        eventId: ev.id,
        date: ev.date,
        eventType: ev.eventType,
        positionKey: pos.positionKey,
        accountId: pos.accountId,
        instrumentId: pos.instrumentId,
        symbol: pos.symbol,
        grossAmountNative: grossNative,
        withholdingNative: whNative,
        netAmountNative: netNative,
        currency: ev.currency,
        grossReporting: convert(grossNative, ev.currency, ev.date, ev.rawTx).amount,
        withholdingReporting: whNative > 0 ? convert(whNative, ev.withholdingCurrency, ev.date, ev.rawTx).amount : 0,
        netReporting: convert(netNative, ev.currency, ev.date, ev.rawTx).amount,
        linkedTransactionId: ev.rawTx?.linkedTransactionId,
      });
      continue;
    }

    if (ev.eventType === 'fee' || ev.eventType === 'withholding') {
      const amtNative = ev.eventType === 'withholding'
        ? (ev.withholding > 0 ? ev.withholding : ev.price)
        : (ev.fee > 0 ? ev.fee : ev.price);
      const amtCurr = ev.eventType === 'withholding' ? ev.withholdingCurrency : ev.feeCurrency;
      feeEvents.push({
        eventId: ev.id,
        date: ev.date,
        eventType: ev.eventType,
        positionKey: pos.positionKey,
        accountId: pos.accountId,
        instrumentId: pos.instrumentId,
        symbol: pos.symbol,
        amountNative: amtNative,
        currency: amtCurr,
        amountReporting: convert(amtNative, amtCurr, ev.date, ev.rawTx).amount,
      });
    }
  }

  // Finalize position cost aggregates from remaining lots
  const positions = [...positionsMap.values()].map(pos => {
    const totalCostReporting = pos.lots.reduce((sum, lot) => safeAdd(sum, safeMultiply(lot.remainingQuantity, lot.unitCostReporting)), 0);
    const personalCashCostReporting = pos.lots.reduce((sum, lot) => safeAdd(sum, safeMultiply(lot.remainingQuantity, lot.personalCashCostUnit ?? lot.unitCostReporting)), 0);
    const grantValueReporting = pos.lots.reduce((sum, lot) => safeAdd(sum, safeMultiply(lot.remainingQuantity, lot.grantFairValueUnit ?? 0)), 0);
    const basisComplete = pos.lots.every(lot => lot.basisKnown);
    const status: 'open' | 'closed' = pos.quantity > QTY_EPSILON ? 'open' : 'closed';
    return {
      ...pos,
      quantity: pos.quantity > QTY_EPSILON ? safeRound(pos.quantity, 8) : 0,
      totalCostReporting,
      personalCashCostReporting,
      grantValueReporting,
      basisComplete,
      status,
    };
  });

  return {
    positions,
    disposals,
    incomeEvents,
    feeEvents,
    unresolvedEvents,
    invalidSaleIds,
    excludedFutureEventIds,
    excludedPendingEventIds,
  };
}
