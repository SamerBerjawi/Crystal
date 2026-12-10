import type { Account, Transaction } from '../types';
import { convertCurrency, safeAdd, safeDivide, safeMultiply, safeRound, safeSubtract } from '../utils';
import { currencyDigits } from './currencies';

/**
 * Canonical Balance Engine (FIX-006, FIX-007).
 *
 * Establishes one authoritative definition of how Ledger transactions affect account balances:
 * - Split children whose parent is a split parent (`isSplitParent`) restate the parent's movement
 *   for balance accounting (while spending/category analytics use the split children).
 * - Combined parents (`isCombinedParent`) restate their constituent bank transactions.
 * - Loan repayments (`Loan` + `income` + `principalAmount`) reduce liability ONLY by principal.
 * - Lending repayments (`Lending` + `expense` + `principalAmount`) reduce asset ONLY by principal.
 * - As-of-date balances (`asOfBalance`) exclude strictly future-dated balance-effective movements
 *   using the exact same rules as Ledger mutations (`planTransactionChanges`).
 */

/** Collects IDs of split parents so split children are recognized as balance restatements. */
export function collectSplitParentIds(transactions: readonly Pick<Transaction, 'id' | 'isSplitParent'>[]): Set<string> {
  const ids = new Set<string>();
  for (const tx of transactions) {
    if (tx.isSplitParent && tx.id) ids.add(tx.id);
  }
  return ids;
}

/**
 * True when a transaction restates money already accounted for on the account balance (or is an unbooked pending authorization):
 * - A combined parent restates its underlying transactions.
 * - A split child whose parent exists as a split parent restates the parent's balance effect.
 * - A pending bank-synchronized authorization (`isPending`) has not booked yet.
 */
/** A balance or market-value correction: it moves a balance but is not spending or income (ACC-09). One test for every analytic. */
export const isCorrection = (tx: Pick<Transaction, 'isBalanceAdjustment' | 'isMarketAdjustment'>): boolean => !!(tx.isBalanceAdjustment || tx.isMarketAdjustment);

export function isRestatedForBalance(
  tx: Pick<Transaction, 'isCombinedParent' | 'parentTransactionId' | 'isPending'>,
  splitParentIds: ReadonlySet<string>,
): boolean {
  return !!tx.isPending || !!tx.isCombinedParent || (!!tx.parentTransactionId && splitParentIds.has(tx.parentTransactionId));
}

/**
 * True when a transaction restates spending/income for category-level analytics:
 * - Split parents are excluded so their categorized children are counted once.
 * - Combined parents are excluded so their underlying transactions are counted once.
 */
export function isRestatedForAnalytics(
  tx: Pick<Transaction, 'isSplitParent' | 'isCombinedParent'>,
): boolean {
  return !!tx.isSplitParent || !!tx.isCombinedParent;
}

/**
 * Signed balance change in `account.currency` caused by `tx`.
 * - Loan incoming payment with `principalAmount`: `+abs(principalAmount)` (interest is expense, not principal reduction).
 * - Lending outgoing repayment with `principalAmount`: `-abs(principalAmount)` (interest is income, not principal reduction).
 * - All other transactions: `tx.amount` converted to `account.currency`.
 */
export function effectiveBalanceEffect(
  tx: Pick<Transaction, 'amount' | 'type' | 'currency' | 'principalAmount'>,
  account?: Pick<Account, 'type' | 'currency'>,
  conversionRates?: Record<string, number>,
): number {
  if (!account) return 0;
  let rawAmount = tx.amount;
  if (account.type === 'Loan' && tx.type === 'income' && tx.principalAmount != null) {
    rawAmount = Math.abs(tx.principalAmount);
  } else if (account.type === 'Lending' && tx.type === 'expense' && tx.principalAmount != null) {
    rawAmount = -Math.abs(tx.principalAmount);
  }
  const sourceCurrency = tx.currency || account.currency;
  return sourceCurrency === account.currency
    ? rawAmount
    : convertCurrency(rawAmount, sourceCurrency, account.currency, conversionRates);
}

/** Rounds a balance using currency-specific decimal precision (e.g. 8 for BTC, 0 for JPY, 2 for EUR/USD). */
export function roundForCurrency(value: number, currency: string): number {
  return safeRound(value, currencyDigits(currency));
}

/**
 * Computes an account's authoritative actual balance as of `asOfDateIso` (`YYYY-MM-DD`),
 * in the account's own currency, by removing balance-effective movements dated strictly after `asOfDateIso`.
 */
export function asOfAccountBalance(
  account: Account,
  allTransactions: readonly Transaction[],
  asOfDateIso: string,
  conversionRates?: Record<string, number>,
  splitParentIds?: ReadonlySet<string>,
): number {
  const parents = splitParentIds ?? collectSplitParentIds(allTransactions);
  let balance = account.balance;
  for (const tx of allTransactions) {
    if (tx.accountId !== account.id) continue;
    if (isRestatedForBalance(tx, parents)) continue;
    if (tx.date.slice(0, 10) > asOfDateIso) {
      balance = safeSubtract(balance, effectiveBalanceEffect(tx, account, conversionRates));
    }
  }
  return roundForCurrency(balance, account.currency);
}

/**
 * Returns balance-effective Ledger transactions dated strictly after `asOfDateIso` (and optionally `<= maxDateIso`),
 * ready for projection in the Forecast engine (FIX-005).
 */
export function confirmedFutureTransactions(
  allTransactions: readonly Transaction[],
  asOfDateIso: string,
  maxDateIso?: string,
  splitParentIds?: ReadonlySet<string>,
): Transaction[] {
  const parents = splitParentIds ?? collectSplitParentIds(allTransactions);
  const out: Transaction[] = [];
  for (const tx of allTransactions) {
    if (isRestatedForBalance(tx, parents)) continue;
    const d = tx.date.slice(0, 10);
    if (d <= asOfDateIso) continue;
    if (maxDateIso && d > maxDateIso) continue;
    out.push(tx);
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

/**
 * Accumulates daily balance deltas (in display currency via `convert`) for a set of accounts
 * up to `asOfDateIso`, using canonical balance-effect rules. Used by historical balance walks.
 */
export function buildDailyBalanceDeltas(
  selectedAccounts: readonly Account[],
  allTransactions: readonly Transaction[],
  asOfDateIso: string,
  convert: (amount: number, currency: string) => number,
  conversionRates?: Record<string, number>,
): Map<string, Map<string, number>> {
  const accountsById = new Map(selectedAccounts.map(a => [a.id, a]));
  const splitParentIds = collectSplitParentIds(allTransactions);
  const byDate = new Map<string, Map<string, number>>();

  for (const tx of allTransactions) {
    const account = accountsById.get(tx.accountId);
    if (!account) continue;
    if (isRestatedForBalance(tx, splitParentIds)) continue;
    const d = tx.date.slice(0, 10);
    if (d > asOfDateIso) continue;
    const nativeEffect = effectiveBalanceEffect(tx, account, conversionRates);
    const displayEffect = convert(nativeEffect, account.currency);
    let acctMap = byDate.get(d);
    if (!acctMap) {
      acctMap = new Map<string, number>();
      byDate.set(d, acctMap);
    }
    acctMap.set(account.id, safeAdd(acctMap.get(account.id) ?? 0, displayEffect));
  }
  return byDate;
}

const REVERSAL_DESC_RE = /\b(revers|return|bounc|chargeback|failed|undo|cancel|clawback)/i;

const REVERSAL_WORDS_RE = /\b(revers\w*|return\w*|bounc\w*|chargeback|failed|undo|cancel\w*|clawback|refund\w*)\b/gi;
const counterpartyText = (value: string | undefined) =>
  (value || '').toLowerCase().replace(REVERSAL_WORDS_RE, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Evidence that a reversal and its original are with the same party: the same merchant, or one description inside the other. */
export const sameCounterparty = (reversal: Transaction, original: Transaction): boolean => {
  if (reversal.merchant && original.merchant) return counterpartyText(reversal.merchant) === counterpartyText(original.merchant);
  const a = counterpartyText(original.merchant || original.description);
  const b = counterpartyText(reversal.merchant || reversal.description);
  return !!a && !!b && (a.includes(b) || b.includes(a));
};

/** A unique equal-amount reversal candidate without same-party evidence: shown for review, never applied (TXN-10, AT-305). */
export interface ReversalSuggestion { id: string; reversal: Transaction; original: Transaction }

const reversalPairs = (transactions: readonly Transaction[]) => {
  const reversed = new Set<string>();
  const suggestions: ReversalSuggestion[] = [];
  const byId = new Map(transactions.map(tx => [tx.id, tx]));
  const byAccount = new Map<string, Transaction[]>();
  const paired = new Set<string>();
  for (const tx of transactions) {
    if (tx.isReversed) reversed.add(tx.id);
    // A link you confirmed wins over any guess.
    const target = tx.reversesTransactionId ? byId.get(tx.reversesTransactionId) : undefined;
    if (target) { reversed.add(tx.id); reversed.add(target.id); paired.add(tx.id); paired.add(target.id); }
    const list = byAccount.get(tx.accountId);
    if (list) list.push(tx);
    else byAccount.set(tx.accountId, [tx]);
  }
  for (const list of byAccount.values()) {
    const revCandidates = list.filter(t => !t.isPending && !paired.has(t.id) && REVERSAL_DESC_RE.test(`${t.description || ''} ${t.category || ''}`));
    for (const rev of revCandidates) {
      const revAmt = Math.abs(rev.amount);
      const revDate = rev.date.slice(0, 10);
      const candidates = list.filter(orig =>
        orig.id !== rev.id &&
        !orig.isPending &&
        (!reversed.has(orig.id) || orig.isReversed) &&
        !paired.has(orig.id) &&
        orig.currency === rev.currency &&
        Math.sign(orig.amount) === -Math.sign(rev.amount) &&
        Math.abs(Math.abs(orig.amount) - revAmt) < 0.01 &&
        orig.date.slice(0, 10) <= revDate &&
        (Date.parse(revDate) - Date.parse(orig.date.slice(0, 10))) <= 14 * 86400000,
      );
      const flagged = candidates.filter(t => t.isReversed);
      const matches = flagged.length ? flagged : candidates;
      if (matches.length !== 1) continue;
      const match = matches[0];
      if (!match.isReversed && !sameCounterparty(rev, match)) {
        suggestions.push({ id: `${rev.id}:${match.id}`, reversal: rev, original: match });
        continue;
      }
      paired.add(match.id);
      reversed.add(match.id);
      reversed.add(rev.id);
    }
  }
  return { reversed, suggestions };
};

/**
 * Transactions that have been reversed: flagged `isReversed`, linked by you (`reversesTransactionId`), or paired with a
 * reversal entry on the same account and currency within 14 days that is with the same party.
 */
export const collectReversedTransactionIds = (transactions: readonly Transaction[]): Set<string> => reversalPairs(transactions).reversed;

/** Possible reversals to confirm or reject. Rejected ids stay out. */
export const reversalSuggestions = (transactions: readonly Transaction[], rejected: readonly string[] = []): ReversalSuggestion[] => {
  const skip = new Set(rejected);
  return reversalPairs(transactions).suggestions.filter(item => !skip.has(item.id));
};

/** Booked activity available on the reference day, before account or category filters. */
export function actualAnalyticsTransactions(transactions: Transaction[], day: string): Transaction[] {
  const booked = transactions.filter(tx => !tx.isPending && tx.date.slice(0, 10) <= day);
  const reversed = collectReversedTransactionIds(booked);
  const excludedParents = new Set(transactions.filter(tx => tx.isSplitParent &&
    (tx.isPending || reversed.has(tx.id) || tx.date.slice(0, 10) > day)).map(tx => tx.id));
  return booked.filter(tx => !reversed.has(tx.id) && !(tx.parentTransactionId && excludedParents.has(tx.parentTransactionId)));
}

/** Economic view of a booked loan transfer. The ledger keeps the full cash movement. */
export function economicLoanTransactions(rows: Transaction[], accounts: Account[]): Transaction[] {
  const accountTypes = new Map(accounts.map(account => [account.id, account.type]));
  const groups = new Map<string, Transaction[]>();
  for (const tx of rows) {
    if (!tx.transferId) continue;
    const group = groups.get(tx.transferId);
    if (group) group.push(tx);
    else groups.set(tx.transferId, [tx]);
  }
  const replacements = new Map<string, Transaction | null>();
  for (const legs of groups.values()) {
    if (legs.length !== 2) continue;
    const loan = legs.find(tx => tx.principalAmount !== undefined && (
      (accountTypes.get(tx.accountId) === 'Loan' && tx.type === 'income') ||
      (accountTypes.get(tx.accountId) === 'Lending' && tx.type === 'expense')
    ));
    const cash = legs.find(tx => loan && tx.accountId !== loan.accountId && tx.type !== loan.type);
    if (!loan || !cash || !loan.amount) continue;
    const total = Math.abs(loan.amount);
    const principal = loan.principalAmount!;
    if (principal < 0 || principal > total) continue;
    const component = safeRound(safeMultiply(cash.amount, safeDivide(safeSubtract(total, principal), total)), currencyDigits(cash.currency));
    replacements.set(loan.id, null);
    replacements.set(cash.id, component ? { ...cash, transferId: undefined, amount: component, category: 'Interest and fees' } : null);
  }
  return rows.flatMap(tx => replacements.has(tx.id) ? replacements.get(tx.id) ?? [] : tx);
}

/** Accounts whose balance is the sum of their transactions, so a closing balance per day means something (AT-307). */
export const hasLedgerBalance = (account: Pick<Account, 'type'>) => ['Checking', 'Savings', 'Credit Card', 'Loan', 'Lending'].includes(account.type);
