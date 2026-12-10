import { useState, useMemo } from 'react';
import { Transaction, RecurringTransaction, BillPayment, Account, Currency } from '../types';
import { parseLocalDate, toLocalISOString, adjustDateForWeekend, advanceRecurrenceDate, convertToMain, safeAdd } from '../utils';
import { MatcherConfig, DEFAULT_MATCHER_CONFIG } from './useMatcherConfig';
import { warnIgnored } from '../utils/logging';
import { billLinkIds, coversOccurrence } from '../utils/scheduleModel';
import { projectionImpact, type ForecastData, type Projection } from '../utils/forecastModel';
import { explicitBillLinks, linkBillPayment, restoreOf } from '../utils/manualMatch';

export interface SyncedBillMatchSuggestion {
  id: string; // unique identifier for the match suggestion
  transaction: Transaction;
  itemType: 'recurring' | 'bill';
  recurringItem?: RecurringTransaction;
  billItem?: BillPayment;
  matchScore: number; // percentage confidence (e.g. 0 to 100)
  amountDiff: number; // difference in transaction currency
  amountDiffPercent: number; // e.g. 2.5 (%)
  daysDiff: number; // difference in days (e.g. 0, 1, 2)
  matchedDate: string; // planned date YYYY-MM-DD
  matchedAmount: number; // planned amount
  matchedCurrency?: Currency; // currency of the planned item
  matchedName: string; // planned description or merchant
  /** Other planned items this payment fits almost as well (within AMBIGUITY_MARGIN points): the user picks (P2-03). */
  alternatives?: { id: string; itemType: 'recurring' | 'bill'; name: string; date: string; score: number }[];
}

/** Two candidates this close in score are a coin flip, so neither is approved in bulk. */
export const AMBIGUITY_MARGIN = 5;

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

// Utility for cleaning and comparing merchant / vendor names
export const calculateNameSimilarity = (str1: string, str2: string): number => {
  if (!str1 || !str2) return 0;

  const normalize = (s: string) =>
    s
      .toLowerCase()
      .replace(/[\d\-_.,/\\#@!$%^&*()+=~`[\]{}|:;<>?]/g, ' ')
      .replace(
        /\b(inc|llc|ltd|gmb|gmbh|sepa|pos|card|payment|direct|debit|transfer|subscription|membership|fee|recurring|corp|corporation|nv|bv|co|company|org|bank|via|ref|xx|xxx|xxxx)\b/gi,
        ''
      )
      .replace(/\s+/g, ' ')
      .trim();

  const norm1 = normalize(str1);
  const norm2 = normalize(str2);

  if (!norm1 || !norm2) {
    const r1 = str1.toLowerCase().trim();
    const r2 = str2.toLowerCase().trim();
    if (r1 === r2) return 1.0;
    // Only substring-boost if the shorter side is meaningful (>=4 chars)
    if (r1.length >= 4 && r2.length >= 4 && (r1.includes(r2) || r2.includes(r1))) return 0.8;
    return 0;
  }

  if (norm1 === norm2) return 1.0;

  // Substring boost: only apply if the shorter string is >= 4 characters
  const shorter = norm1.length <= norm2.length ? norm1 : norm2;
  const longer  = norm1.length <= norm2.length ? norm2 : norm1;
  if (shorter.length >= 4 && longer.includes(shorter)) return 0.85;

  const tokens1 = norm1.split(' ').filter(t => t.length >= 2);
  const tokens2 = norm2.split(' ').filter(t => t.length >= 2);

  if (tokens1.length === 0 || tokens2.length === 0) {
    // Fallback to character-bigram Sørensen–Dice on raw normalized strings
    return bigramSimilarity(norm1, norm2);
  }

  const common = tokens1.filter(t => tokens2.some(t2 => t2.includes(t) || t.includes(t2)));
  if (common.length === 0) {
    // Fallback: bigram similarity on normalized strings
    return bigramSimilarity(norm1, norm2);
  }

  return Math.min(1.0, (2 * common.length) / (tokens1.length + tokens2.length));
};

/** Sørensen–Dice coefficient using character bigrams. Returns 0–1. */
function bigramSimilarity(a: string, b: string): number {
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0;
  const getBigrams = (s: string): Map<string, number> => {
    const map = new Map<string, number>();
    for (let i = 0; i < s.length - 1; i++) {
      const bg = s.slice(i, i + 2);
      map.set(bg, (map.get(bg) ?? 0) + 1);
    }
    return map;
  };
  const bg1 = getBigrams(a);
  const bg2 = getBigrams(b);
  let intersection = 0;
  for (const [bg, count] of bg1) {
    const c2 = bg2.get(bg) ?? 0;
    intersection += Math.min(count, c2);
  }
  return (2 * intersection) / (a.length - 1 + (b.length - 1));
}

// Multi-attribute text similarity calculator between transaction and scheduled item
function getBestTextSimilarity(
  txCandidates: (string | undefined)[],
  targetCandidates: (string | undefined)[]
): { maxSim: number; hasSubstring: boolean } {
  let maxSim = 0;
  let hasSubstring = false;

  for (const t of txCandidates) {
    if (!t || !t.trim()) continue;
    for (const tgt of targetCandidates) {
      if (!tgt || !tgt.trim()) continue;
      const sim = calculateNameSimilarity(t, tgt);
      if (sim > maxSim) maxSim = sim;

      const s1 = t.toLowerCase().trim();
      const s2 = tgt.toLowerCase().trim();
      const minLen = Math.min(s1.length, s2.length);
      if (minLen >= 4 && (s1.includes(s2) || s2.includes(s1))) {
        hasSubstring = true;
      }
    }
  }

  return { maxSim, hasSubstring };
}

// Helper to get the closest target due date for a recurring transaction relative to txDate
function getClosestRecurringDueDate(rt: RecurringTransaction, txDate: Date): { targetDate: Date; daysDiff: number } {
  const rtNextDate = parseLocalDate(rt.nextDueDate);
  const rtStartDate = rt.startDate ? parseLocalDate(rt.startDate) : rtNextDate;

  const rawDates: Date[] = [rtNextDate, rtStartDate];

  const txYear = txDate.getFullYear();
  const txMonth = txDate.getMonth();
  const interval = rt.frequencyInterval || 1;

  if (rt.frequency === 'monthly') {
    const day = rt.dueDateOfMonth || rtStartDate.getDate() || rtNextDate.getDate() || 1;
    for (let offset = -2; offset <= 2; offset++) {
      const targetMonth = txMonth + offset * interval;
      const lastDay = new Date(txYear, targetMonth + 1, 0).getDate();
      const d = new Date(txYear, targetMonth, Math.min(day, lastDay));
      rawDates.push(d);
    }
  } else if (rt.frequency === 'weekly' || rt.frequency === 'biweekly') {
    const intervalDays = (rt.frequency === 'biweekly' ? 14 : 7) * interval;
    const startMs = rtStartDate.getTime();
    const txMs = txDate.getTime();
    const diffDays = Math.round((txMs - startMs) / ONE_DAY_MS);
    const cycles = Math.round(diffDays / intervalDays);
    const targetMs = startMs + cycles * intervalDays * ONE_DAY_MS;
    rawDates.push(new Date(targetMs));
    rawDates.push(new Date(targetMs + intervalDays * ONE_DAY_MS));
    rawDates.push(new Date(targetMs - intervalDays * ONE_DAY_MS));
  } else if (rt.frequency === 'yearly') {
    const month = rtStartDate.getMonth();
    const day = rtStartDate.getDate();
    for (let offset = -1; offset <= 1; offset++) {
      rawDates.push(new Date(txYear + offset * interval, month, day));
    }
  } else if (rt.frequency === 'daily') {
    rawDates.push(txDate);
  }

  // Include weekend-adjusted versions of candidate dates if weekend strategy is active
  // Cycles before `nextDueDate` are already paid, skipped or posted: a payment is never suggested for them (P2-03).
  // `nextDueDate` itself is in the list, so there is always at least one open cycle.
  const openDates = rawDates.filter(d => d.getTime() >= rtNextDate.getTime());
  const datesToCheck: Date[] = [];
  for (const d of openDates) {
    datesToCheck.push(d);
    if (rt.weekendAdjustment && rt.weekendAdjustment !== 'on') {
      const adjStr = adjustDateForWeekend(toLocalISOString(d), rt.weekendAdjustment);
      datesToCheck.push(parseLocalDate(adjStr));
    }
  }

  let closest = datesToCheck[0];
  let minDiffMs = Math.abs(txDate.getTime() - closest.getTime());

  for (let i = 1; i < datesToCheck.length; i++) {
    const diffMs = Math.abs(txDate.getTime() - datesToCheck[i].getTime());
    if (diffMs < minDiffMs) {
      minDiffMs = diffMs;
      closest = datesToCheck[i];
    }
  }

  return {
    targetDate: closest,
    daysDiff: minDiffMs / ONE_DAY_MS,
  };
}

/** Every synced transaction's best planned match, with close runners-up as `alternatives`. Pure, for tests. */
export const findSyncedBillMatches = (
  transactions: Transaction[],
  recurringTransactions: RecurringTransaction[],
  billsAndPayments: BillPayment[],
  ignoredMatchIds: string[] = [],
  config: MatcherConfig = DEFAULT_MATCHER_CONFIG,
  now: Date = new Date(),
  invoiceReceiptIds: readonly string[] = [],
): SyncedBillMatchSuggestion[] => {
  const results: SyncedBillMatchSuggestion[] = [];

  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  const lookbackLimit = config.lookbackDays ?? 30;
  const maxDaysDiff = config.dateVarianceDays ?? 4;
  const maxAmountPercent = config.amountVariancePercent ?? 10;

  // Anchor to today's date so future scheduled transactions don't poison reference time
  const refTime = today.getTime();

  // Candidate transactions: non-transfer, non-recurring-linked, non-restated transactions within lookback window
  // A payment a bill already holds is spoken for: never offer it again for another item (P2-03, one payment once).
  const claimed = new Set([...billsAndPayments.flatMap(billLinkIds), ...invoiceReceiptIds]);
  const candidateTxs = transactions.filter(tx => {
    if (tx.transferId || tx.recurringSourceId || tx.linkedInvoiceId || claimed.has(tx.id) || tx.isBalanceAdjustment || tx.isSplitParent || tx.isCombinedParent) return false;

    const txDate = parseLocalDate(tx.date);
    const daysOld = (refTime - txDate.getTime()) / ONE_DAY_MS;
    // Allow recent past transactions up to lookbackLimit, and scheduled/future transactions up to 14 days
    return daysOld <= lookbackLimit && daysOld >= -14;
  });

  if (candidateTxs.length === 0) return results;

  // Track matched item IDs during this run to prevent assigning the same bill/recurring item twice
  const matchedBillIds = new Set<string>();
  const matchedRecurringIds = new Set<string>();

  for (const tx of candidateTxs) {
    const txDate = parseLocalDate(tx.date);
    const txCurrency = (tx.currency as Currency) || 'EUR';
    const txAmountEur = Math.abs(convertToMain(tx.amount, txCurrency));
    const txAmountAbs = Math.abs(tx.amount);
    const txCandidates = [tx.merchant, tx.description, tx.notes];

    let bestMatch: SyncedBillMatchSuggestion | null = null;
    let highestScore = 0;
    const contenders: NonNullable<SyncedBillMatchSuggestion['alternatives']> = [];

    // 1. Check against Unpaid Bills
    for (const bill of billsAndPayments) {
      if (bill.status !== 'unpaid' && bill.status !== 'partial') continue;
      if (matchedBillIds.has(bill.id)) continue;

      // Direction / type check
      const isBillPayment = bill.type === 'payment' || bill.amount < 0;
      const isBillDeposit = bill.type === 'deposit' || bill.amount > 0;
      if (tx.type === 'expense' && !isBillPayment) continue;
      if (tx.type === 'income' && !isBillDeposit) continue;

      const billDate = parseLocalDate(bill.dueDate);
      const billCurrency = (bill.currency as Currency) || 'EUR';
      const billAmountEur = Math.abs(convertToMain(bill.amount, billCurrency));
      const billAmountAbs = Math.abs(bill.amount);

      // Date variance check
      const daysDiff = Math.abs((txDate.getTime() - billDate.getTime()) / ONE_DAY_MS);
      if (daysDiff > maxDaysDiff + 0.5) continue;

      // Amount variance check (EUR normalized)
      const amountDiffEur = Math.abs(txAmountEur - billAmountEur);
      const amountDiffPercent = billAmountEur > 0 ? (amountDiffEur / billAmountEur) * 100 : 0;
      if (amountDiffPercent > maxAmountPercent + 0.5 && amountDiffEur > 2.0) continue;

      // Hard gate: wildly different amounts should never match
      if (amountDiffPercent > 20 && amountDiffEur > 5) continue;

      // Multi-attribute text similarity check
      const billCandidates = [bill.description, (bill as any).payee];
      const { maxSim: nameSim, hasSubstring } = getBestTextSimilarity(txCandidates, billCandidates);

      const isAccountMatch = !!(bill.accountId && tx.accountId && bill.accountId === tx.accountId);

      // Gate: if requireNameMatch is enabled, enforce it
      if (config.requireNameMatch && nameSim < 0.25 && !hasSubstring) continue;

      // If requireNameMatch is false, allow low name similarity only if amount and date are very close
      if (!config.requireNameMatch && nameSim < 0.15 && !hasSubstring) {
        const isHighPrecisionMatch = (amountDiffPercent <= 2 || amountDiffEur <= 0.5) && daysDiff <= 2.5;
        if (!isHighPrecisionMatch || (!isAccountMatch && amountDiffEur > 0.05)) {
          continue;
        }
      }

      // Calculate confidence score (0 - 100)
      // Date 30 + Amount 35 + Name 35 (+10 account match bonus)
      const dateScore = Math.max(0, 30 * (1 - daysDiff / (maxDaysDiff + 1)));
      const amountScore = Math.max(0, 35 * (1 - amountDiffPercent / (maxAmountPercent + 1)));
      const nameScore = hasSubstring ? Math.max(20, 35 * nameSim) : Math.min(35, 35 * nameSim);
      const accountBonus = isAccountMatch ? 10 : 0;
      const score = Math.min(100, Math.round(dateScore + amountScore + nameScore + accountBonus));

      const minScore = config.minMatchScore ?? 50;
      if (score >= minScore && !ignoredMatchIds.includes(`bill-${tx.id}-${bill.id}`)) {
        contenders.push({ id: `bill-${tx.id}-${bill.id}`, itemType: 'bill', name: bill.description, date: bill.dueDate, score });
      }
      if (score >= minScore && score > highestScore) {
        const matchId = `bill-${tx.id}-${bill.id}`;
        if (ignoredMatchIds.includes(matchId)) continue;

        highestScore = score;
        bestMatch = {
          id: matchId,
          transaction: tx,
          itemType: 'bill',
          billItem: bill,
          matchScore: score,
          amountDiff: txAmountAbs - billAmountAbs,
          amountDiffPercent: Math.round(amountDiffPercent * 10) / 10,
          daysDiff: Math.round(daysDiff),
          matchedDate: bill.dueDate,
          matchedAmount: billAmountAbs,
          matchedCurrency: billCurrency,
          matchedName: bill.description,
        };
      }
    }

    // 2. Check against Recurring Transactions
    for (const rt of recurringTransactions) {
      if (rt.isSkipped || rt.pausedAt) continue;
      if (matchedRecurringIds.has(rt.id)) continue;

      // Direction check
      if (tx.type !== rt.type && rt.type !== 'transfer') continue;

      const rtCurrency = (rt.currency as Currency) || 'EUR';
      const rtAmountEur = Math.abs(convertToMain(rt.amount, rtCurrency));
      const rtAmountAbs = Math.abs(rt.amount);

      // Calculate closest recurring cycle due date
      const { targetDate: rtClosestDate, daysDiff } = getClosestRecurringDueDate(rt, txDate);

      if (daysDiff > maxDaysDiff + 0.5) continue;

      // Amount variance check (EUR normalized)
      const amountDiffEur = Math.abs(txAmountEur - rtAmountEur);
      const amountDiffPercent = rtAmountEur > 0 ? (amountDiffEur / rtAmountEur) * 100 : 0;
      if (amountDiffPercent > maxAmountPercent + 0.5 && amountDiffEur > 2.0) continue;

      // Hard gate: wildly different amounts should never match
      if (amountDiffPercent > 20 && amountDiffEur > 5) continue;

      // Multi-attribute text similarity check
      const rtCandidates = [rt.merchant, rt.description];
      const { maxSim: nameSim, hasSubstring } = getBestTextSimilarity(txCandidates, rtCandidates);

      const isAccountMatch = !!(rt.accountId && tx.accountId && rt.accountId === tx.accountId);

      // Gate: if requireNameMatch is enabled, enforce it
      if (config.requireNameMatch && nameSim < 0.25 && !hasSubstring) continue;

      // If requireNameMatch is false, allow low name similarity only if amount and date are very close
      if (!config.requireNameMatch && nameSim < 0.15 && !hasSubstring) {
        const isHighPrecisionMatch = (amountDiffPercent <= 2 || amountDiffEur <= 0.5) && daysDiff <= 2.5;
        if (!isHighPrecisionMatch || (!isAccountMatch && amountDiffEur > 0.05)) {
          continue;
        }
      }

      // Calculate confidence score (0 - 100)
      // Date 30 + Amount 35 + Name 35 (+10 account match bonus)
      const dateScore = Math.max(0, 30 * (1 - daysDiff / (maxDaysDiff + 1)));
      const amountScore = Math.max(0, 35 * (1 - amountDiffPercent / (maxAmountPercent + 1)));
      const nameScore = hasSubstring ? Math.max(20, 35 * nameSim) : Math.min(35, 35 * nameSim);
      const accountBonus = isAccountMatch ? 10 : 0;
      const score = Math.min(100, Math.round(dateScore + amountScore + nameScore + accountBonus));

      const minScore = config.minMatchScore ?? 50;
      if (score >= minScore && !ignoredMatchIds.includes(`recurring-${tx.id}-${rt.id}`)) {
        contenders.push({ id: `recurring-${tx.id}-${rt.id}`, itemType: 'recurring', name: rt.merchant || rt.description, date: toLocalISOString(rtClosestDate), score });
      }
      if (score >= minScore && score > highestScore) {
        const matchId = `recurring-${tx.id}-${rt.id}`;
        if (ignoredMatchIds.includes(matchId)) continue;

        highestScore = score;
        bestMatch = {
          id: matchId,
          transaction: tx,
          itemType: 'recurring',
          recurringItem: rt,
          matchScore: score,
          amountDiff: txAmountAbs - rtAmountAbs,
          amountDiffPercent: Math.round(amountDiffPercent * 10) / 10,
          daysDiff: Math.round(daysDiff),
          matchedDate: toLocalISOString(rtClosestDate),
          matchedAmount: rtAmountAbs,
          matchedCurrency: rtCurrency,
          matchedName: rt.merchant || rt.description,
        };
      }
    }

    if (bestMatch) {
      const best = bestMatch;
      const alternatives = contenders.filter(c => c.id !== best.id && c.score >= best.matchScore - AMBIGUITY_MARGIN).sort((a, b) => b.score - a.score);
      if (alternatives.length) best.alternatives = alternatives;
      results.push(best);
      if (bestMatch.itemType === 'bill' && bestMatch.billItem) {
        matchedBillIds.add(bestMatch.billItem.id);
      } else if (bestMatch.itemType === 'recurring' && bestMatch.recurringItem) {
        matchedRecurringIds.add(bestMatch.recurringItem.id);
      }
    }
  }

  return results;
};

/**
 * What approving these matches saves, worked out in one pass so two matches in a batch build on each other (P2-03):
 * a bill takes the payment as one more link (part payments add up, the due date stays), and a series moves on
 * to its next date only once the payments on that occurrence cover it.
 */
export const planBillMatches = (
  list: SyncedBillMatchSuggestion[],
  transactions: Transaction[],
  recurringTransactions: RecurringTransaction[],
  bills: BillPayment[],
  accounts: Account[],
  today: Date,
) => {
  const txs = new Map<string, Transaction>();
  const billsOut = new Map<string, BillPayment>();
  const seriesOut = new Map<string, RecurringTransaction>();
  const ledger = () => transactions.map(tx => txs.get(tx.id) ?? tx);
  for (const suggestion of list) {
    const tx = txs.get(suggestion.transaction.id) ?? suggestion.transaction;
    if (suggestion.itemType === 'bill' && suggestion.billItem) {
      const bill = billsOut.get(suggestion.billItem.id) ?? bills.find(b => b.id === suggestion.billItem!.id) ?? suggestion.billItem;
      txs.set(tx.id, { ...tx, category: tx.category || 'Bills & Utilities' });
      billsOut.set(bill.id, linkBillPayment(bill, tx.id, ledger(), accounts, today));
    } else if (suggestion.itemType === 'recurring' && suggestion.recurringItem) {
      const rt = seriesOut.get(suggestion.recurringItem.id) ?? recurringTransactions.find(r => r.id === suggestion.recurringItem!.id) ?? suggestion.recurringItem;
      const occurrenceDate = suggestion.matchedDate || rt.nextDueDate;
      txs.set(tx.id, { ...tx, recurringSourceId: rt.id, recurringOccurrenceDate: occurrenceDate, category: rt.category || tx.category });
      const paid = ledger()
        .filter(t => t.recurringSourceId === rt.id && t.recurringOccurrenceDate === occurrenceDate)
        .reduce((sum, t) => safeAdd(sum, Math.abs(t.amount)), 0);
      // A part payment leaves the occurrence open (P2-03): only a covered one moves the series on.
      if (!coversOccurrence({ amount: Math.abs(rt.amount) }, paid)) continue;
      const matchedDateObj = parseLocalDate(occurrenceDate);
      const txDateObj = parseLocalDate(tx.date);
      const interval = rt.frequencyInterval || 1;
      const startDateLocal = parseLocalDate(rt.startDate || rt.nextDueDate);
      const anchorDay = rt.dueDateOfMonth || startDateLocal.getDate();
      let nextDueDate = advanceRecurrenceDate(matchedDateObj, rt.frequency, interval, anchorDay);
      let loopSafety = 0;
      while ((nextDueDate.getTime() <= matchedDateObj.getTime() || nextDueDate.getTime() <= txDateObj.getTime()) && loopSafety < 60) {
        nextDueDate = advanceRecurrenceDate(nextDueDate, rt.frequency, interval, anchorDay);
        loopSafety++;
      }
      const next = toLocalISOString(nextDueDate);
      if (next > rt.nextDueDate) seriesOut.set(rt.id, { ...rt, nextDueDate: next });
    }
  }
  return { transactions: [...txs.values()], bills: [...billsOut.values()], series: [...seriesOut.values()] };
};

/** Preview exactly the proposed link and compare it with the current forecast. */
export const previewBillMatch = (
  suggestion: SyncedBillMatchSuggestion,
  data: ForecastData,
  today: Date,
  before: Projection,
  project: (input: ForecastData) => Projection,
) => {
  const plan = planBillMatches([suggestion], data.transactions, data.recurring, data.bills, data.accounts, today);
  const updated = <T extends { id: string }>(original: T[], changes: T[]) => {
    const byId = new Map(changes.map(item => [item.id, item]));
    return original.map(item => byId.get(item.id) ?? item);
  };
  return projectionImpact(before, project({
    ...data,
    transactions: updated(data.transactions, plan.transactions),
    bills: updated(data.bills, plan.bills),
    recurring: updated(data.recurring, plan.series),
  }));
};

export const useSyncedBillMatcher = (
  transactions: Transaction[],
  recurringTransactions: RecurringTransaction[],
  billsAndPayments: BillPayment[],
  accounts: Account[],
  saveTransaction: (transactionsToSave: (Omit<Transaction, 'id'> & { id?: string })[], idsToDelete?: string[]) => void,
  saveRecurringTransaction: (recurringToSave: RecurringTransaction) => void,
  saveBillPayment: (billToSave: BillPayment) => void,
  config: MatcherConfig = DEFAULT_MATCHER_CONFIG,
  ignoredMatchIds: string[] = [],
  saveIgnoredIds: (ids: string[]) => void = () => undefined,
  invoiceReceiptIds: readonly string[] = [],
) => {

  const suggestions = useMemo(
    () => findSyncedBillMatches(transactions, recurringTransactions, billsAndPayments, ignoredMatchIds, config, new Date(), invoiceReceiptIds),
    [transactions, recurringTransactions, billsAndPayments, ignoredMatchIds, config, invoiceReceiptIds],
  );

  /** Applies the matches and returns an undo that puts every bill, series, transaction and dismissed list back (P2-03). */
  const confirmSelectedBillMatches = (selectedList: SyncedBillMatchSuggestion[]) => {
    const claimed = new Set([...invoiceReceiptIds, ...transactions.filter(tx => tx.linkedInvoiceId).map(tx => tx.id)]);
    const eligible = selectedList.filter(item => !claimed.has(item.transaction.id));
    if (!eligible.length) return () => undefined;
    const plan = planBillMatches(eligible, transactions, recurringTransactions, billsAndPayments, accounts, new Date());
    const previousIgnored = ignoredMatchIds;
    if (plan.transactions.length) saveTransaction(plan.transactions);
    plan.bills.forEach(saveBillPayment);
    plan.series.forEach(saveRecurringTransaction);
    saveIgnoredIds([...ignoredMatchIds, ...eligible.map(item => item.id)]);
    return () => {
      if (plan.transactions.length) saveTransaction(plan.transactions.map(tx => restoreOf(transactions.find(t => t.id === tx.id)!, tx)));
      plan.bills.forEach(bill => saveBillPayment(explicitBillLinks(billsAndPayments.find(b => b.id === bill.id)!)));
      plan.series.forEach(rt => saveRecurringTransaction(recurringTransactions.find(r => r.id === rt.id)!));
      saveIgnoredIds(previousIgnored);
    };
  };

  const confirmMatch = (suggestion: SyncedBillMatchSuggestion) => confirmSelectedBillMatches([suggestion]);

  const dismissSuggestion = (suggestion: SyncedBillMatchSuggestion) => {
    saveIgnoredIds([...ignoredMatchIds, suggestion.id]);
  };

  const dismissSelectedBillMatches = (selectedList: SyncedBillMatchSuggestion[]) => {
    const idsToIgnore = selectedList.map(s => s.id);
    saveIgnoredIds([...ignoredMatchIds, ...idsToIgnore]);
  };

  const confirmAllMatches = () => {
    confirmSelectedBillMatches(suggestions);
  };

  const dismissAllSuggestions = () => {
    dismissSelectedBillMatches(suggestions);
  };

  return {
    billSuggestions: suggestions,
    confirmBillMatch: confirmMatch,
    dismissBillMatch: dismissSuggestion,
    confirmSelectedBillMatches,
    dismissSelectedBillMatches,
    confirmAllBillMatches: confirmAllMatches,
    dismissAllBillMatches: dismissAllSuggestions,
  };
};

