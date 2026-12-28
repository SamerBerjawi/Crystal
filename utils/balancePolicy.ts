import type { Account, Currency, Transaction } from '../types';
import { safeAdd } from '../utils';
import { collectSplitParentIds, effectiveBalanceEffect, isRestatedForBalance, roundForCurrency } from './balanceEngine';

/*
 * What a bank balance report does to a linked account (AT-103, AT-104, AT-205; D-AT-10, binding decision A).
 * The report is always kept as a neutral observation. It replaces the effective balance only when the account's policy is
 * `bank` and the sync asked to update balances, and never when the bank reports another currency: that needs an explicit
 * decision, not a silent reinterpretation of the account's amounts (ACC-06). Nothing here compares the two balances or
 * creates a transaction.
 */

export interface BankBalanceReport {
  amount: number;
  currency: Currency;
  type?: string;
  observedAt: string;
}

export type BankBalanceOutcome = 'updated' | 'kept-by-policy' | 'not-requested' | 'currency-differs';

export function applyBankBalance(
  account: Account,
  report: BankBalanceReport,
  transactions: readonly Transaction[],
  options: { todayIso: string; updateBalance: boolean },
): { account: Account; outcome: BankBalanceOutcome } {
  const observed: Account = { ...account, bankObservation: { ...report }, balanceSource: 'enable_banking' };
  if (report.currency !== account.currency) return { account: observed, outcome: 'currency-differs' };
  if (!options.updateBalance) return { account: observed, outcome: 'not-requested' };
  if (account.balancePolicy === 'manual') return { account: observed, outcome: 'kept-by-policy' };
  // The stored balance includes confirmed future-dated rows, the bank's does not: add them so today's balance matches the report.
  const splitParents = collectSplitParentIds(transactions);
  let futureOffset = 0;
  for (const tx of transactions) {
    if (tx.accountId !== account.id || isRestatedForBalance(tx, splitParents)) continue;
    if (tx.date.slice(0, 10) > options.todayIso) futureOffset = safeAdd(futureOffset, effectiveBalanceEffect(tx, account));
  }
  return {
    account: { ...observed, balance: roundForCurrency(safeAdd(report.amount, futureOffset), account.currency), balanceLastSyncedAt: report.observedAt },
    outcome: 'updated',
  };
}
