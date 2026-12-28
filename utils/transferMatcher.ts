import type { Account, Currency, Transaction } from '../types';
import { convertToMain, parseLocalDate, round2, safeSubtract } from '../utils';
import { DEFAULT_MATCHER_CONFIG, type MatcherConfig } from './matcherConfig';

export type TransferSuggestion = {
  expenseTx: Transaction;
  incomeTx: Transaction;
  id: string; // [tx1.id, tx2.id].sort().join('|')
  matchScore: number; // 0 to 100
  daysDiff: number; // whole calendar day difference between expense and income
  amountDiff: number; // absolute difference in comparison currency
  amountDiffPercent: number;
  hasAccountMatch?: boolean;
  isExactSameDay?: boolean;
};

// Transfer-related keywords in common banking languages
const TRANSFER_KEYWORDS = [
  'transfer', 'transfers', 'transferred',
  'overboeken', 'overboeking', 'overschrijving',
  'virement', 'virer',
  'überweisung', 'überwiesen',
  'traspaso', 'transferencia',
  'bonifico',
  'internal', 'between accounts',
  'own account', 'my account',
  'naar eigen', 'to own',
];

const utcDayIndex = (dateStr: string): number => {
  const d = parseLocalDate(dateStr.slice(0, 10));
  return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000);
};

const combinedTxText = (tx: Transaction): string =>
  [tx.merchant, tx.description, tx.notes, tx.structuredReference]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .join(' ')
    .toLowerCase();

/** Returns 0–20 based on how many transfer keywords appear across either leg's text fields. */
export function descriptionTransferScore(text1: string, text2: string): number {
  const combined = `${text1} ${text2}`.toLowerCase();
  let hits = 0;
  for (const kw of TRANSFER_KEYWORDS) {
    if (combined.includes(kw)) {
      hits++;
      if (hits >= 2) break;
    }
  }
  return Math.min(20, hits * 12);
}

const normalizeAlphaNum = (value: string): string => value.toLowerCase().replace(/[^a-z0-9]/g, '');

const mentionsAccount = (text: string, account?: Account): boolean => {
  if (!account || !text) return false;
  const lower = text.toLowerCase();
  const compact = normalizeAlphaNum(text);
  const name = account.name.trim().toLowerCase();
  if (name.length >= 4 && lower.includes(name)) return true;
  if (account.accountNumber) {
    const iban = normalizeAlphaNum(account.accountNumber);
    if (iban.length >= 8 && compact.includes(iban)) return true;
    const ibanTail = iban.slice(-4);
    if (ibanTail.length === 4 && /\d{4}/.test(ibanTail) && lower.includes(ibanTail)) return true;
  }
  if (account.last4 && account.last4.length === 4 && lower.includes(account.last4.toLowerCase())) {
    return true;
  }
  return false;
};

const isTransferCandidate = (tx: Transaction): boolean =>
  !tx.transferId
  && !tx.isPending
  && !tx.isReversed
  && !tx.reversesTransactionId
  && !tx.parentTransactionId
  && !tx.isSplitParent
  && !tx.isCombinedParent
  && !tx.isBalanceAdjustment
  && !tx.isMarketAdjustment;

const isOutgoingLeg = (tx: Transaction): boolean => tx.type === 'expense';

const isIncomingLeg = (tx: Transaction): boolean => tx.type === 'income';

export interface FindTransferOptions {
  accounts?: Account[];
  convert?: (amount: number, currency: Currency) => number;
}

/**
 * Finds best 1-to-1 internal transfer pairs (an outgoing leg on one account and an incoming leg on another)
 * within the configured lookback window and tolerance thresholds.
 */
export function findTransferSuggestions(
  transactions: Transaction[],
  config: MatcherConfig = DEFAULT_MATCHER_CONFIG,
  ignoredSuggestionIds: string[] = [],
  now: Date = new Date(),
  options: FindTransferOptions = {},
): TransferSuggestion[] {
  const refDay = Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000);
  const lookbackLimit = config.lookbackDays || 90;
  const maxDaysDiff = config.dateVarianceDays ?? 4;
  const crossCurrMaxPct = config.amountVariancePercent ?? 10;
  const sameCurrMaxPct = config.sameCurrencyVariancePercent ?? 2;
  const minScore = config.minMatchScore ?? 45;
  const ignoredSet = new Set(ignoredSuggestionIds);
  const convert = options.convert ?? ((amount: number, currency: Currency) => convertToMain(amount, currency));
  const accountById = new Map((options.accounts ?? []).map(a => [a.id, a]));

  const candidates = transactions.filter(tx => {
    if (!isTransferCandidate(tx)) return false;
    const daysOld = refDay - utcDayIndex(tx.date);
    return daysOld <= lookbackLimit && daysOld >= -7;
  });

  const expenses = candidates.filter(isOutgoingLeg);
  const incomes = candidates.filter(isIncomingLeg);
  const scoredPairs: TransferSuggestion[] = [];

  for (const expense of expenses) {
    const expenseDay = utcDayIndex(expense.date);
    const expenseText = combinedTxText(expense);
    const expenseAbs = Math.abs(expense.amount);
    const expenseAcc = accountById.get(expense.accountId);

    for (const income of incomes) {
      if (expense.accountId === income.accountId) continue;

      const daysDiff = Math.abs(expenseDay - utcDayIndex(income.date));
      if (daysDiff > maxDaysDiff) continue;

      const sameCurrency = expense.currency === income.currency;
      const incomeAbs = Math.abs(income.amount);
      const leftAmount = sameCurrency ? expenseAbs : Math.abs(convert(expense.amount, expense.currency));
      const rightAmount = sameCurrency ? incomeAbs : Math.abs(convert(income.amount, income.currency));

      // Skip cross-currency pairs when one side cannot be converted to the main currency.
      if (!sameCurrency && ((expenseAbs > 0 && leftAmount === 0) || (incomeAbs > 0 && rightAmount === 0))) {
        continue;
      }

      const amountDiff = round2(Math.abs(safeSubtract(leftAmount, rightAmount)));
      const denom = Math.max(leftAmount, rightAmount);
      const amountDiffPct = denom > 0 ? (amountDiff / denom) * 100 : 0;
      const allowedPct = sameCurrency ? sameCurrMaxPct : crossCurrMaxPct;
      if (amountDiffPct > allowedPct + 0.001 && amountDiff > 2.0) continue;

      const suggestionId = [expense.id, income.id].sort().join('|');
      if (ignoredSet.has(suggestionId)) continue;

      const incomeText = combinedTxText(income);
      const incomeAcc = accountById.get(income.accountId);
      const hasAccountMatch = mentionsAccount(expenseText, incomeAcc) || mentionsAccount(incomeText, expenseAcc);
      const isExactSameDay = sameCurrency && daysDiff === 0 && amountDiff <= 0.01;

      const dateScore = Math.max(0, 40 * (1 - daysDiff / (maxDaysDiff + 1)));
      const amountScore = Math.max(0, 40 * (1 - amountDiffPct / (allowedPct + 1)));
      const descScore = descriptionTransferScore(expenseText, incomeText);
      const accountBonus = hasAccountMatch ? 15 : 0;

      // Exact same-day, same-currency, exact-amount pairs on distinct accounts are high-confidence transfers
      // even when banks omit transfer keywords, preventing recurring/bill matchers from hiding them.
      let score = Math.min(100, Math.round(dateScore + amountScore + descScore + accountBonus));
      if (isExactSameDay && score < 92) score = 92;

      if (score >= minScore) {
        scoredPairs.push({
          expenseTx: expense,
          incomeTx: income,
          id: suggestionId,
          matchScore: score,
          daysDiff,
          amountDiff,
          amountDiffPercent: Math.round(amountDiffPct * 10) / 10,
          hasAccountMatch,
          isExactSameDay,
        });
      }
    }
  }

  // Assign highest-confidence pairs first so a weaker candidate never steals a leg from a better match.
  scoredPairs.sort(
    (a, b) =>
      b.matchScore - a.matchScore
      || a.daysDiff - b.daysDiff
      || a.amountDiffPercent - b.amountDiffPercent
      || a.id.localeCompare(b.id),
  );

  const matchedExpenseIds = new Set<string>();
  const matchedIncomeIds = new Set<string>();
  const result: TransferSuggestion[] = [];

  for (const pair of scoredPairs) {
    if (matchedExpenseIds.has(pair.expenseTx.id) || matchedIncomeIds.has(pair.incomeTx.id)) continue;
    matchedExpenseIds.add(pair.expenseTx.id);
    matchedIncomeIds.add(pair.incomeTx.id);
    result.push(pair);
  }

  return result;
}

/**
 * Returns the expense/income pair when two selected ledger transactions can be linked as
 * an internal transfer across two distinct accounts, or null otherwise.
 */
export function resolveManualTransferPair(
  selectedTransactions: Transaction[],
): { expenseTx: Transaction; incomeTx: Transaction } | null {
  if (selectedTransactions.length !== 2) return null;
  const [first, second] = selectedTransactions;
  if (first.accountId === second.accountId) return null;
  if (!isTransferCandidate(first) || !isTransferCandidate(second)) return null;

  const expenseTx = isOutgoingLeg(first) ? first : isOutgoingLeg(second) ? second : null;
  const incomeTx = isIncomingLeg(first) ? first : isIncomingLeg(second) ? second : null;
  if (!expenseTx || !incomeTx || expenseTx.id === incomeTx.id) return null;

  return { expenseTx, incomeTx };
}

const preserveMemoNote = (tx: Transaction, nextDescription: string): string | undefined => {
  const orig = (tx.description || '').trim();
  const existing = (tx.notes || '').trim();
  if (!orig || orig.toLowerCase() === nextDescription.toLowerCase()) return tx.notes;
  if (!existing) return orig;
  if (existing.toLowerCase().includes(orig.toLowerCase())) return tx.notes;
  return `${existing}\n${orig}`;
};

/** Builds the paired transaction updates that link an outgoing leg and incoming leg into one internal transfer. */
export function buildTransferPairUpdates(
  expenseTx: Transaction,
  incomeTx: Transaction,
  accounts: Account[],
  transferId: string,
): [Transaction, Transaction] {
  const fromAccount = accounts.find(a => a.id === expenseTx.accountId);
  const toAccount = accounts.find(a => a.id === incomeTx.accountId);

  const expenseDesc = `Transfer to ${toAccount?.name || 'account'}`;
  const incomeDesc = `Transfer from ${fromAccount?.name || 'account'}`;
  const expenseNotes = preserveMemoNote(expenseTx, expenseDesc);
  const incomeNotes = preserveMemoNote(incomeTx, incomeDesc);

  const expenseUpdate: Transaction = {
    ...expenseTx,
    category: 'Transfer',
    transferId,
    description: expenseDesc,
    ...(expenseNotes !== undefined ? { notes: expenseNotes } : {}),
    ...(expenseTx.needsReview ? { needsReview: false } : {}),
  };

  const incomeUpdate: Transaction = {
    ...incomeTx,
    category: 'Transfer',
    transferId,
    description: incomeDesc,
    ...(incomeNotes !== undefined ? { notes: incomeNotes } : {}),
    ...(incomeTx.needsReview ? { needsReview: false } : {}),
  };

  return [expenseUpdate, incomeUpdate];
}
