import type { Account, MealVoucherTopUpConfig, Transaction } from '../types';
import { currencySign, round2, safeMultiply } from '../utils';

/**
 * Formats a voucher value cleanly for descriptions: drops `.00` for whole numbers
 * (`8` -> `€8`), keeps decimals otherwise (`7.5` -> `€7.50`).
 */
export function formatVoucherValue(value: number, currency: string): string {
  const rounded = round2(value);
  const symbol = currencySign(currency);
  const formatted = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
  return `${symbol}${formatted}`;
}

/**
 * Builds the default transaction description, e.g. `€8 x 22 vouchers` (or `€8 x 1 voucher`).
 */
export function formatVoucherTopUpDescription(voucherValue: number, count: number, currency: string): string {
  const unit = count === 1 ? 'voucher' : 'vouchers';
  return `${formatVoucherValue(voucherValue, currency)} x ${count} ${unit}`;
}

/** Total top-up amount using safe decimal math (`voucherValue * count`). */
export function computeVoucherTopUpTotal(voucherValue: number, count: number): number {
  if (!Number.isFinite(voucherValue) || !Number.isFinite(count) || voucherValue <= 0 || count <= 0) return 0;
  return round2(safeMultiply(voucherValue, count));
}

export interface VoucherTopUpDraft {
  voucherValue: number;
  count: number;
  date: string;
  merchant?: string;
  category: string;
  description?: string;
  notes?: string;
}

/** Builds the income transaction recorded when topping up a meal voucher account. */
export function buildVoucherTopUpTransaction(account: Account, draft: VoucherTopUpDraft): Omit<Transaction, 'id'> {
  const total = computeVoucherTopUpTotal(draft.voucherValue, draft.count);
  const description = draft.description?.trim() || formatVoucherTopUpDescription(draft.voucherValue, draft.count, account.currency);
  const merchant = draft.merchant?.trim() || undefined;
  const notes = draft.notes?.trim() || undefined;
  return {
    accountId: account.id,
    date: draft.date,
    description,
    ...(merchant ? { merchant } : {}),
    amount: total,
    category: draft.category.trim() || 'Meal Vouchers',
    type: 'income',
    currency: account.currency,
    ...(notes ? { notes } : {}),
  };
}

/** Picks the best default saved configuration for a meal voucher account. */
export function defaultVoucherConfig(account: Account, incomeCategoryNames: readonly string[]): MealVoucherTopUpConfig {
  const saved = account.mealVoucherConfig;
  const preferredCategory = saved?.category
    || incomeCategoryNames.find(name => /meal|voucher/i.test(name))
    || incomeCategoryNames.find(name => /benefit|bonus|salary/i.test(name))
    || incomeCategoryNames[0]
    || 'Meal Vouchers';
  return {
    merchant: saved?.merchant ?? (account.financialInstitution || account.name),
    voucherValue: saved?.voucherValue && saved.voucherValue > 0 ? saved.voucherValue : 8,
    vouchersPerMonth: saved?.vouchersPerMonth && saved.vouchersPerMonth > 0 ? saved.vouchersPerMonth : 20,
    category: preferredCategory,
    notes: saved?.notes ?? '',
  };
}
