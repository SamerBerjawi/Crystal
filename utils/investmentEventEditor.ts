import type {
  Currency,
  InvestmentEventType,
  InvestmentTransaction,
} from '../types';
import { convertCurrency, round2, safeAdd, safeMultiply, safeRound, safeSubtract } from '../utils';
import { effectiveEventType } from './investmentEngine';

export interface InvestmentEventImpactInput {
  eventType: InvestmentEventType;
  quantity: number;
  price: number;
  fee?: number;
  withholding?: number;
  currency: Currency;
  targetCashCurrency?: Currency;
  conversionRates?: Record<string, number>;
  splitRatioNumerator?: number;
  splitRatioDenominator?: number;
}

export interface InvestmentEventImpactPreview {
  eventType: InvestmentEventType;
  positionDelta: number;
  grossAmountNative: number;
  feeNative: number;
  withholdingNative: number;
  netCashDeltaNative: number;
  netCashDeltaAccount: number;
  accountCurrency: Currency;
  acquisitionBasisNative: number;
  cashDirection: 'inflow' | 'outflow' | 'none';
}

export interface LockedFieldConflict {
  field: string;
  preservedValue: unknown;
  incomingValue: unknown;
}

const CASH_ONLY_EVENTS = new Set<InvestmentEventType>([
  'dividend',
  'interest',
  'fee',
  'withholding',
  'deposit',
  'withdrawal',
]);

export function previewInvestmentEventImpact(input: InvestmentEventImpactInput): InvestmentEventImpactPreview {
  const qty = Number.isFinite(input.quantity) ? Math.max(0, input.quantity) : 0;
  const price = Number.isFinite(input.price) ? Math.max(0, input.price) : 0;
  const fee = Number.isFinite(input.fee) ? Math.max(0, input.fee ?? 0) : 0;
  const withholding = Number.isFinite(input.withholding) ? Math.max(0, input.withholding ?? 0) : 0;

  let grossAmountNative = 0;
  let netCashDeltaNative = 0;
  let positionDelta = 0;
  let acquisitionBasisNative = 0;

  switch (input.eventType) {
    case 'buy':
    case 'opening_position': {
      grossAmountNative = safeRound(safeMultiply(qty, price), 4);
      positionDelta = qty;
      acquisitionBasisNative = safeRound(safeAdd(grossAmountNative, fee), 4);
      netCashDeltaNative = input.eventType === 'buy'
        ? safeRound(-safeAdd(grossAmountNative, fee), 2)
        : 0;
      break;
    }
    case 'sell':
    case 'redemption': {
      grossAmountNative = safeRound(safeMultiply(qty, price), 4);
      positionDelta = -qty;
      netCashDeltaNative = safeRound(safeSubtract(grossAmountNative, safeAdd(fee, withholding)), 2);
      break;
    }
    case 'reinvestment': {
      grossAmountNative = safeRound(safeMultiply(qty, price), 4);
      positionDelta = qty;
      acquisitionBasisNative = safeRound(safeAdd(grossAmountNative, fee), 4);
      netCashDeltaNative = 0;
      break;
    }
    case 'dividend':
    case 'interest': {
      grossAmountNative = qty > 0 && price > 0 ? safeRound(safeMultiply(qty, price), 4) : round2(price || qty);
      const net = safeSubtract(grossAmountNative, safeAdd(fee, withholding));
      netCashDeltaNative = round2(net);
      break;
    }
    case 'deposit': {
      grossAmountNative = qty > 0 && price > 0 ? safeRound(safeMultiply(qty, price), 4) : round2(price || qty);
      netCashDeltaNative = round2(safeSubtract(grossAmountNative, fee));
      break;
    }
    case 'withdrawal':
    case 'fee':
    case 'withholding': {
      grossAmountNative = qty > 0 && price > 0 ? safeRound(safeMultiply(qty, price), 4) : round2(price || qty);
      netCashDeltaNative = -round2(safeAdd(grossAmountNative, fee));
      break;
    }
    case 'transfer_in':
    case 'grant':
    case 'vest':
    case 'exercise': {
      grossAmountNative = safeRound(safeMultiply(qty, price), 4);
      positionDelta = qty;
      acquisitionBasisNative = grossAmountNative;
      netCashDeltaNative = 0;
      break;
    }
    case 'transfer_out':
    case 'expiry': {
      grossAmountNative = safeRound(safeMultiply(qty, price), 4);
      positionDelta = -qty;
      netCashDeltaNative = 0;
      break;
    }
    case 'split':
    case 'reverse_split':
    case 'spinoff':
    case 'merger':
    case 'valuation':
    case 'correction': {
      positionDelta = 0;
      netCashDeltaNative = 0;
      break;
    }
  }

  const accountCurrency = input.targetCashCurrency ?? input.currency;
  const netCashDeltaAccount = accountCurrency === input.currency
    ? netCashDeltaNative
    : round2(convertCurrency(netCashDeltaNative, input.currency, accountCurrency, input.conversionRates));

  const cashDirection: InvestmentEventImpactPreview['cashDirection'] =
    netCashDeltaNative > 0 ? 'inflow' : netCashDeltaNative < 0 ? 'outflow' : 'none';

  return {
    eventType: input.eventType,
    positionDelta,
    grossAmountNative: round2(grossAmountNative),
    feeNative: round2(fee),
    withholdingNative: round2(withholding),
    netCashDeltaNative,
    netCashDeltaAccount,
    accountCurrency,
    acquisitionBasisNative: round2(acquisitionBasisNative),
    cashDirection,
  };
}

export function isCashOnlyInvestmentEvent(eventType: InvestmentEventType): boolean {
  return CASH_ONLY_EVENTS.has(eventType);
}

export function duplicateInvestmentEventDraft(
  source: InvestmentTransaction,
  newDate?: string
): Omit<InvestmentTransaction, 'id'> {
  const resolvedType = effectiveEventType(source);
  return {
    accountId: source.accountId,
    instrumentId: source.instrumentId,
    listingId: source.listingId,
    symbol: source.symbol,
    name: source.name,
    quantity: source.quantity,
    price: source.price,
    fee: source.fee,
    withholding: source.withholding,
    grossAmount: source.grossAmount,
    netAmount: source.netAmount,
    currency: source.currency,
    settlementCurrency: source.settlementCurrency,
    date: newDate ?? source.date,
    settlementDate: undefined,
    type: resolvedType === 'sell' || resolvedType === 'transfer_out' ? 'sell' : 'buy',
    eventType: resolvedType,
    status: 'booked',
    notes: source.notes,
    sourceEvidence: undefined,
  };
}

export function mergeInvestmentEventWithLocks(
  existing: InvestmentTransaction,
  incoming: Partial<InvestmentTransaction>,
  options: { forceUserOverride?: boolean; newlyLockedFields?: string[] } = {}
): { merged: InvestmentTransaction; conflicts: LockedFieldConflict[] } {
  const locks = new Set(existing.lockedFields ?? []);
  for (const field of options.newlyLockedFields ?? []) {
    locks.add(field);
  }
  const conflicts: LockedFieldConflict[] = [];
  const merged: InvestmentTransaction = { ...existing };

  const candidateKeys = Object.keys(incoming) as Array<keyof InvestmentTransaction>;
  for (const key of candidateKeys) {
    if (key === 'id' || key === 'lockedFields') continue;
    const nextValue = incoming[key];
    if (nextValue === undefined) continue;
    const currentValue = existing[key];
    if (locks.has(key) && !options.forceUserOverride && currentValue !== nextValue) {
      conflicts.push({
        field: key,
        preservedValue: currentValue,
        incomingValue: nextValue,
      });
      continue;
    }
    (merged as unknown as Record<string, unknown>)[key] = nextValue;
  }

  merged.lockedFields = Array.from(locks);
  return { merged, conflicts };
}
