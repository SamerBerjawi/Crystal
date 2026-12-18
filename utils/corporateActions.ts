import type {
  Currency,
  InvestmentEventType,
  InvestmentTransaction,
  PriceHistoryEntry,
} from '../types';
import { safeDivide, safeMultiply, safeRound, safeSubtract } from '../utils';
import { effectiveSplitAdjustment } from './investmentValuations';
import { v4 as uuidv4 } from 'uuid';

export interface SplitActionInput {
  symbol: string;
  name?: string;
  accountId?: string;
  date: string;
  numerator: number; // e.g. 4 in a 4-for-1 split
  denominator: number; // e.g. 1 in a 4-for-1 split
  currency?: Currency;
  notes?: string;
}

export interface SplitImpactPreview {
  ratio: number;
  preSplitQuantity: number;
  postSplitQuantity: number;
  preSplitUnitCost: number;
  postSplitUnitCost: number;
  totalCostPreserved: number;
}

export interface InKindTransferInput {
  symbol: string;
  name?: string;
  sourceAccountId: string;
  targetAccountId: string;
  quantity: number;
  unitCostNative: number;
  currency: Currency;
  date: string;
  notes?: string;
}

export interface SpinOffInput {
  parentSymbol: string;
  parentBasisTotal: number;
  childSymbol: string;
  childName?: string;
  childQuantity: number;
  parentFairValueAllocationRatio: number; // between 0 and 1, e.g. 0.85 parent / 0.15 child
  currency: Currency;
  accountId?: string;
  date: string;
  notes?: string;
}

export type CorporateActionClassification =
  | { supported: true; normalizedType: InvestmentEventType; reason: string }
  | { supported: false; normalizedType: 'correction'; requiresManualReview: true; reason: string };

/** Computes exact post-split quantity and unit cost while preserving total economic cost basis (AT-026). */
export function previewSplitImpact(
  preSplitQuantity: number,
  preSplitUnitCost: number,
  numerator: number,
  denominator: number
): SplitImpactPreview {
  if (!(numerator > 0) || !(denominator > 0)) {
    throw new Error('Split ratio numerator and denominator must be positive.');
  }
  const ratio = safeDivide(numerator, denominator);
  const postSplitQuantity = safeRound(safeMultiply(preSplitQuantity, ratio), 8);
  const totalCostPreserved = safeRound(safeMultiply(preSplitQuantity, preSplitUnitCost), 4);
  const postSplitUnitCost = postSplitQuantity > 0
    ? safeRound(safeDivide(totalCostPreserved, postSplitQuantity), 8)
    : safeRound(safeDivide(preSplitUnitCost, ratio), 8);
  return {
    ratio,
    preSplitQuantity,
    postSplitQuantity,
    preSplitUnitCost,
    postSplitUnitCost,
    totalCostPreserved,
  };
}

export function createSplitEvent(input: SplitActionInput): InvestmentTransaction {
  if (!(input.numerator > 0) || !(input.denominator > 0)) {
    throw new Error('Split ratio must be positive.');
  }
  const ratio = safeDivide(input.numerator, input.denominator);
  return {
    id: uuidv4(),
    accountId: input.accountId,
    symbol: input.symbol.trim().toUpperCase(),
    name: input.name?.trim() || `${input.symbol.trim().toUpperCase()} Split ${input.numerator}:${input.denominator}`,
    quantity: input.numerator,
    price: input.denominator,
    splitRatio: ratio,
    date: input.date,
    type: 'buy',
    eventType: 'split',
    status: 'booked',
    currency: input.currency,
    notes: input.notes ?? `${input.numerator}-for-${input.denominator} stock split`,
    sourceEvidence: {
      splitNumerator: input.numerator,
      splitDenominator: input.denominator,
    },
  };
}

/**
 * Generates paired transfer_out + transfer_in events that preserve cost basis across accounts
 * without generating external cash flow or realized gain/loss (AT-025).
 */
export function createInKindTransferEvents(input: InKindTransferInput): {
  transferOut: InvestmentTransaction;
  transferIn: InvestmentTransaction;
} {
  if (!(input.quantity > 0)) {
    throw new Error('Transfer quantity must be greater than zero.');
  }
  const linkedTransferId = uuidv4();
  const sym = input.symbol.trim().toUpperCase();
  const transferOut: InvestmentTransaction = {
    id: uuidv4(),
    accountId: input.sourceAccountId,
    targetAccountId: input.targetAccountId,
    linkedTransferId,
    symbol: sym,
    name: input.name?.trim() || sym,
    quantity: input.quantity,
    price: input.unitCostNative,
    basisKnown: true,
    date: input.date,
    type: 'sell',
    eventType: 'transfer_out',
    status: 'booked',
    currency: input.currency,
    notes: input.notes ?? `In-kind transfer to account ${input.targetAccountId}`,
    sourceEvidence: {
      transferGroupId: linkedTransferId,
      counterpartyAccountId: input.targetAccountId,
      inKind: true,
    },
  };
  const transferIn: InvestmentTransaction = {
    id: uuidv4(),
    accountId: input.targetAccountId,
    targetAccountId: input.sourceAccountId,
    linkedTransferId,
    symbol: sym,
    name: input.name?.trim() || sym,
    quantity: input.quantity,
    price: input.unitCostNative,
    basisKnown: true,
    date: input.date,
    type: 'buy',
    eventType: 'transfer_in',
    status: 'booked',
    currency: input.currency,
    notes: input.notes ?? `In-kind transfer from account ${input.sourceAccountId}`,
    sourceEvidence: {
      transferGroupId: linkedTransferId,
      counterpartyAccountId: input.sourceAccountId,
      inKind: true,
    },
  };
  return { transferOut, transferIn };
}

/**
 * Allocates cost basis between a parent holding and a spun-off security according to a user-provided ratio.
 */
export function allocateSpinOffBasis(input: SpinOffInput): {
  parentRemainingBasis: number;
  childAllocatedBasis: number;
  childOpeningEvent: InvestmentTransaction;
} {
  if (input.parentFairValueAllocationRatio < 0 || input.parentFairValueAllocationRatio > 1) {
    throw new Error('Spin-off allocation ratio must be between 0 and 1.');
  }
  if (!(input.childQuantity > 0)) {
    throw new Error('Spin-off quantity must be positive.');
  }
  const parentRemainingBasis = safeRound(safeMultiply(input.parentBasisTotal, input.parentFairValueAllocationRatio), 4);
  const childAllocatedBasis = safeRound(safeSubtract(input.parentBasisTotal, parentRemainingBasis), 4);
  const childUnitCost = safeRound(safeDivide(childAllocatedBasis, input.childQuantity), 8);
  const sym = input.childSymbol.trim().toUpperCase();
  return {
    parentRemainingBasis,
    childAllocatedBasis,
    childOpeningEvent: {
      id: uuidv4(),
      accountId: input.accountId,
      symbol: sym,
      name: input.childName?.trim() || sym,
      quantity: input.childQuantity,
      price: childUnitCost,
      basisKnown: true,
      date: input.date,
      type: 'buy',
      eventType: 'transfer_in',
      status: 'booked',
      currency: input.currency,
      notes: input.notes ?? `Spin-off from ${input.parentSymbol.toUpperCase()}`,
      sourceEvidence: {
        spinOffParent: input.parentSymbol.toUpperCase(),
        parentAllocationRatio: input.parentFairValueAllocationRatio,
      },
    },
  };
}

/**
 * Classifies corporate actions and flags complex reorganizations/rights/mergers for explicit manual review
 * rather than fabricating lots or disposal values (AT-027).
 */
export function classifyCorporateAction(rawActionType: string): CorporateActionClassification {
  const normalized = rawActionType.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (normalized === 'split' || normalized === 'stock_split') {
    return { supported: true, normalizedType: 'split', reason: 'Stock split changes share count and per-share basis proportionally.' };
  }
  if (normalized === 'reverse_split') {
    return { supported: true, normalizedType: 'reverse_split', reason: 'Reverse split consolidates shares and adjusts per-share basis proportionally.' };
  }
  if (normalized === 'dividend' || normalized === 'cash_dividend') {
    return { supported: true, normalizedType: 'dividend', reason: 'Cash distribution recorded in investment income.' };
  }
  if (normalized === 'drip' || normalized === 'reinvestment' || normalized === 'dividend_reinvestment') {
    return { supported: true, normalizedType: 'reinvestment', reason: 'Reinvested distribution creates a new acquisition lot.' };
  }
  if (normalized === 'transfer_in' || normalized === 'acats_in') {
    return { supported: true, normalizedType: 'transfer_in', reason: 'Inbound security transfer.' };
  }
  if (normalized === 'transfer_out' || normalized === 'acats_out') {
    return { supported: true, normalizedType: 'transfer_out', reason: 'Outbound security transfer.' };
  }
  return {
    supported: false,
    normalizedType: 'correction',
    requiresManualReview: true,
    reason: `Unsupported corporate action "${rawActionType}" requires manual review so Crystal does not fabricate lots or gains.`,
  };
}

/**
 * Ensures pre-split quotes aren't double-adjusted when a provider already supplies split-adjusted history (AT-016).
 */
export function adjustQuoteForSplitIfNeeded(
  entry: PriceHistoryEntry,
  cumulativeSplitRatioSinceEntry: number
): number {
  const effectiveFactor = effectiveSplitAdjustment(entry, cumulativeSplitRatioSinceEntry);
  if (!(effectiveFactor > 0) || Math.abs(effectiveFactor - 1) < 1e-9) {
    return entry.price;
  }
  return safeRound(safeDivide(entry.price, effectiveFactor), 6);
}
