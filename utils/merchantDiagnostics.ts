import type { Transaction } from '../types';
import { safeAdd, safeDivide, safeRound } from '../utils';
import { isCorrection } from './balanceEngine';
import { normalizeMerchantKey } from './brandfetch';

/**
 * Finds merchants whose non-transfer, non-correction transactions are spread across 2+ distinct categories.
 */
export function findInconsistentMerchants(transactions: readonly Transaction[]): Map<string, string[]> {
  const byMerchant = new Map<string, Set<string>>();
  for (const tx of transactions) {
    if (tx.isPending || tx.isSplitParent || tx.isCombinedParent || tx.transferId || isCorrection(tx)) continue;
    const key = normalizeMerchantKey(tx.merchant);
    const cat = tx.category?.trim();
    if (!key || !cat || /^uncategori[sz]ed$/i.test(cat)) continue;
    let set = byMerchant.get(key);
    if (!set) { set = new Set(); byMerchant.set(key, set); }
    set.add(cat);
  }
  const result = new Map<string, string[]>();
  for (const [key, categories] of byMerchant) {
    if (categories.size > 1) result.set(key, [...categories].sort());
  }
  return result;
}

export interface MerchantSplitSummary {
  spendTotal: number;
  spendCount: number;
  avgSpend: number;
  refundTotal: number;
  refundCount: number;
  avgRefund: number;
}

/** Splits a merchant's booked transactions into spending vs. refunds/income with safe decimal math. */
export function merchantSpendRefundSplit(
  transactions: readonly Transaction[],
  logoKey: string,
  convert: (amount: number, currency: string) => number,
): MerchantSplitSummary {
  let spendTotal = 0;
  let spendCount = 0;
  let refundTotal = 0;
  let refundCount = 0;
  for (const tx of transactions) {
    if (tx.isPending || tx.isSplitParent || tx.isCombinedParent || tx.transferId || isCorrection(tx)) continue;
    if (normalizeMerchantKey(tx.merchant) !== logoKey) continue;
    const val = convert(tx.amount, tx.currency);
    if (val < 0) {
      spendTotal = safeAdd(spendTotal, Math.abs(val));
      spendCount += 1;
    } else if (val > 0) {
      refundTotal = safeAdd(refundTotal, val);
      refundCount += 1;
    }
  }
  return {
    spendTotal: safeRound(spendTotal, 2),
    spendCount,
    avgSpend: spendCount > 0 ? safeRound(safeDivide(spendTotal, spendCount), 2) : 0,
    refundTotal: safeRound(refundTotal, 2),
    refundCount,
    avgRefund: refundCount > 0 ? safeRound(safeDivide(refundTotal, refundCount), 2) : 0,
  };
}

/** Builds transaction updates merging `fromLogoKey` into `targetMerchantName`. */
export function buildMerchantMergePayload(
  transactions: readonly Transaction[],
  fromLogoKey: string,
  targetMerchantName: string,
): Transaction[] {
  const cleanTarget = targetMerchantName.trim();
  if (!fromLogoKey || !cleanTarget) return [];
  const updates: Transaction[] = [];
  for (const tx of transactions) {
    if (normalizeMerchantKey(tx.merchant) === fromLogoKey && tx.merchant !== cleanTarget) {
      updates.push({ ...tx, merchant: cleanTarget });
    }
  }
  return updates;
}
