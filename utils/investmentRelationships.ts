import type { Account, Currency, InvestmentTransaction, Transaction } from '../types';
import { round2, safeAdd, safeMultiply, safeRound, safeSubtract } from '../utils';
import { currencyDigits } from './currencies';
import { effectiveEventType } from './investmentEngine';

export interface InvestmentCashLegPlan {
  cashTransaction?: Omit<Transaction, 'id'>;
  transferLegs?: [Omit<Transaction, 'id'>, Omit<Transaction, 'id'>];
  cashImpactNative: number;
  currency: Currency;
  eventType: string;
}

/**
 * Computes the exact cash leg(s) for an investment event in native settlement currency.
 * - Buy: -(qty * price + fee) (AT-019: 10 * 120 + 2.50 = -1202.50)
 * - Sell: +(qty * price - fee)
 * - Dividend / Interest: +(gross - withholding) (AT-028: 100 - 15 = +85)
 * - Fee / Withholding: -amount
 * - Deposit (checking -> brokerage cash account): neutral paired transfer (AT-022)
 * - Withdrawal (brokerage cash account -> checking): neutral paired transfer
 */
export function buildInvestmentCashLeg(
  event: InvestmentTransaction,
  cashAccount: Account,
  opts: {
    brokerageCashAccount?: Account;
    transferId?: string;
    category?: string;
  } = {},
): InvestmentCashLegPlan {
  const et = effectiveEventType(event);
  const currency = event.settlementCurrency ?? event.currency ?? cashAccount.currency;
  const digits = currencyDigits(currency);
  const q = Number(event.quantity) || 0;
  const p = Number(event.price) || 0;
  const fee = Number(event.fee) || 0;
  const withholding = Number(event.withholding) || 0;
  const date = (event.settlementDate ?? event.effectiveDate ?? event.date).slice(0, 10);

  if (et === 'deposit' && opts.brokerageCashAccount && opts.transferId) {
    const amt = Math.abs(event.settlementAmount ?? event.grossAmount ?? p);
    const rounded = safeRound(amt, digits);
    const outLeg: Omit<Transaction, 'id'> = {
      accountId: cashAccount.id,
      date,
      description: `Broker deposit: ${event.name || event.symbol}`,
      category: 'Transfer',
      type: 'expense',
      amount: -rounded,
      currency: cashAccount.currency,
      transferId: opts.transferId,
    };
    const inLeg: Omit<Transaction, 'id'> = {
      accountId: opts.brokerageCashAccount.id,
      date,
      description: `Broker deposit: ${event.name || event.symbol}`,
      category: 'Transfer',
      type: 'income',
      amount: rounded,
      currency: opts.brokerageCashAccount.currency,
      transferId: opts.transferId,
    };
    return { transferLegs: [outLeg, inLeg], cashImpactNative: -rounded, currency, eventType: et };
  }

  if (et === 'withdrawal' && opts.brokerageCashAccount && opts.transferId) {
    const amt = Math.abs(event.settlementAmount ?? event.grossAmount ?? p);
    const rounded = safeRound(amt, digits);
    const outLeg: Omit<Transaction, 'id'> = {
      accountId: opts.brokerageCashAccount.id,
      date,
      description: `Broker withdrawal: ${event.name || event.symbol}`,
      category: 'Transfer',
      type: 'expense',
      amount: -rounded,
      currency: opts.brokerageCashAccount.currency,
      transferId: opts.transferId,
    };
    const inLeg: Omit<Transaction, 'id'> = {
      accountId: cashAccount.id,
      date,
      description: `Broker withdrawal: ${event.name || event.symbol}`,
      category: 'Transfer',
      type: 'income',
      amount: rounded,
      currency: cashAccount.currency,
      transferId: opts.transferId,
    };
    return { transferLegs: [outLeg, inLeg], cashImpactNative: rounded, currency, eventType: et };
  }

  if (et === 'buy') {
    const gross = event.grossAmount ?? safeMultiply(q, p);
    const totalOut = safeRound(event.settlementAmount !== undefined ? Math.abs(event.settlementAmount) : safeAdd(gross, fee), digits);
    return {
      cashTransaction: {
        accountId: cashAccount.id,
        date,
        description: `Buy ${q} ${event.symbol}`,
        category: opts.category ?? 'Investments',
        type: 'expense',
        amount: -totalOut,
        currency,
      },
      cashImpactNative: -totalOut,
      currency,
      eventType: et,
    };
  }

  if (et === 'sell' || et === 'redemption') {
    const gross = event.grossAmount ?? safeMultiply(q, p);
    const netIn = safeRound(event.settlementAmount !== undefined ? Math.abs(event.settlementAmount) : Math.max(0, safeSubtract(gross, fee)), digits);
    return {
      cashTransaction: {
        accountId: cashAccount.id,
        date,
        description: `Sell ${q} ${event.symbol}`,
        category: opts.category ?? 'Investments',
        type: 'income',
        amount: netIn,
        currency,
      },
      cashImpactNative: netIn,
      currency,
      eventType: et,
    };
  }

  if (et === 'dividend' || et === 'interest') {
    const gross = event.grossAmount ?? (p > 0 && q > 0 ? safeMultiply(q, p) : p);
    const netIn = safeRound(event.netAmount !== undefined ? event.netAmount : Math.max(0, safeSubtract(gross, withholding)), digits);
    return {
      cashTransaction: {
        accountId: cashAccount.id,
        date,
        description: `${et === 'dividend' ? 'Dividend' : 'Interest'} ${event.symbol}`,
        category: opts.category ?? 'Investment Income',
        type: 'income',
        amount: netIn,
        currency,
      },
      cashImpactNative: netIn,
      currency,
      eventType: et,
    };
  }

  if (et === 'fee' || et === 'withholding') {
    const amt = safeRound(Math.abs(et === 'withholding' ? (withholding || p) : (fee || p)), digits);
    return {
      cashTransaction: {
        accountId: cashAccount.id,
        date,
        description: `${et === 'withholding' ? 'Withholding tax' : 'Brokerage fee'} ${event.symbol}`,
        category: opts.category ?? 'Investment Fees',
        type: 'expense',
        amount: -amt,
        currency,
      },
      cashImpactNative: -amt,
      currency,
      eventType: et,
    };
  }

  return { cashImpactNative: 0, currency, eventType: et };
}

export type BoundaryFlowRole = 'external_contribution' | 'external_withdrawal' | 'internal_trade' | 'income_cash' | 'non_cash';

/**
 * Classifies whether an investment event crosses the portfolio boundary (AT-022, AT-024):
 * - When `brokerCashModel === 'cash_account'` (broker cash is inside portfolio scope), `deposit`/`withdrawal`
 *   are external portfolio flows while `buy`/`sell` settle inside broker cash (`internal_trade`).
 * - Under `direct_settlement`, `buy`/`sell` themselves are portfolio inflows/outflows.
 */
export function classifyPortfolioBoundaryFlow(
  event: InvestmentTransaction,
  brokerCashModel: 'direct_settlement' | 'cash_account' = 'direct_settlement',
): BoundaryFlowRole {
  const et = effectiveEventType(event);
  if (et === 'split' || et === 'reverse_split' || et === 'spinoff' || et === 'merger' || et === 'transfer_in' || et === 'transfer_out' || et === 'grant' || et === 'vest' || et === 'opening_position' || et === 'valuation' || et === 'reinvestment') {
    return 'non_cash';
  }
  if (et === 'dividend' || et === 'interest') return 'income_cash';
  if (brokerCashModel === 'cash_account') {
    if (et === 'deposit') return 'external_contribution';
    if (et === 'withdrawal') return 'external_withdrawal';
    if (et === 'buy' || et === 'sell' || et === 'redemption') return 'internal_trade';
  } else {
    if (et === 'buy' || et === 'deposit') return 'external_contribution';
    if (et === 'sell' || et === 'redemption' || et === 'withdrawal') return 'external_withdrawal';
  }
  return 'non_cash';
}

export interface ConservationCheckResult {
  valid: boolean;
  orphanCashLinks: { eventId: string; linkedTransactionId: string; symbol: string }[];
  mismatchedSettlements: { eventId: string; expectedCash: number; actualTxAmount: number; symbol: string }[];
}

/**
 * Checks conservation between investment events and linked Ledger cash transactions (AT-022, AT-023, AT-040).
 */
export function validateInvestmentConservation(
  accounts: Account[],
  ledgerTxs: Transaction[],
  investmentEvents: InvestmentTransaction[],
): ConservationCheckResult {
  const txById = new Map(ledgerTxs.map(t => [t.id, t]));
  const accById = new Map(accounts.map(a => [a.id, a]));
  const orphanCashLinks: ConservationCheckResult['orphanCashLinks'] = [];
  const mismatchedSettlements: ConservationCheckResult['mismatchedSettlements'] = [];

  for (const ev of investmentEvents) {
    if (!ev.linkedTransactionId) continue;
    const tx = txById.get(ev.linkedTransactionId);
    if (!tx) {
      orphanCashLinks.push({ eventId: ev.id, linkedTransactionId: ev.linkedTransactionId, symbol: ev.symbol });
      continue;
    }
    const acc = accById.get(tx.accountId);
    if (!acc) continue;
    const plan = buildInvestmentCashLeg(ev, acc);
    if (plan.cashImpactNative !== 0 && round2(Math.abs(tx.amount - plan.cashImpactNative)) > 0.02) {
      // Only flag when currencies match; cross-currency settlements use settlementAmount
      if ((ev.settlementCurrency ?? ev.currency ?? acc.currency) === tx.currency) {
        mismatchedSettlements.push({
          eventId: ev.id,
          expectedCash: plan.cashImpactNative,
          actualTxAmount: tx.amount,
          symbol: ev.symbol,
        });
      }
    }
  }

  return {
    valid: orphanCashLinks.length === 0 && mismatchedSettlements.length === 0,
    orphanCashLinks,
    mismatchedSettlements,
  };
}
