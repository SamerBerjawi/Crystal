import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { getMainCurrency } from '../utils';
import { makeConverter } from '../utils/scheduleModel';
import { invoicePaymentIds } from '../utils/invoicesModel';
import { liveSeries } from '../utils/scheduleModel';
import type { Transaction } from '../types';
import { useAccountsContext, useInvoicesContext, usePreferencesContext, useTransactionsContext } from './DomainProviders';
import { useScheduleContext } from './FinancialDataContext';
import { useMatcherConfig, type MatcherConfig } from '../hooks/useMatcherConfig';
import { useTransactionMatcher, type Suggestion } from '../hooks/useTransactionMatcher';
import { useSyncedBillMatcher, type SyncedBillMatchSuggestion } from '../hooks/useSyncedBillMatcher';
import { isUncategorised } from '../utils/overviewSummary';
import { isUnreviewedSync, markTransactionsReviewedPatch } from '../utils/syncedReviewModel';
import { reversalSuggestions, type ReversalSuggestion } from '../utils/balanceEngine';
import { replacePendingWith, keepBankRow, manualDuplicateSuggestions, type ManualDuplicate } from '../utils/syncMatcher';
import { validateTransactionLinks, type LinkIssue } from '../utils/transactionLinks';

/** A booked bank row that may be the same payment as a pending one (AT-203). */
export interface PendingTwin { id: string; booked: Transaction; pending: Transaction }
/** A broken relationship between transactions (AT-102). Reported, never repaired on its own. */
export interface StructuralItem { id: string; issue: LinkIssue; tx: Transaction }

const HIGH_CONFIDENCE = 80;

interface ReviewContextValue {
  transfers: Suggestion[];
  billMatches: SyncedBillMatchSuggestion[];
  reversals: ReversalSuggestion[];
  duplicates: ManualDuplicate[];
  resolveDuplicate: (match: ManualDuplicate, keepBank: boolean) => void;
  pendingTwins: PendingTwin[];
  resolvePendingTwin: (twin: PendingTwin, replace: boolean) => void;
  structural: StructuralItem[];
  confirmReversal: (suggestion: ReversalSuggestion) => void;
  dismissReversal: (suggestion: ReversalSuggestion) => void;
  toCategorise: Transaction[];
  newlySynced: Transaction[];
  isSyncReviewOpen: boolean;
  setSyncReviewOpen: (open: boolean) => void;
  markReviewed: (ids: string[]) => void;
  markAccountReviewed: (accountId: string) => void;
  markAllReviewed: () => void;
  likelyCount: number;
  ignoredCount: number;
  clearIgnoredMatches: () => void;
  confirmTransfer: (suggestion: Suggestion) => () => void;
  dismissTransfer: (suggestion: Suggestion) => void;
  confirmBill: (suggestion: SyncedBillMatchSuggestion) => () => void;
  dismissBill: (suggestion: SyncedBillMatchSuggestion) => void;
  /** Returns an undo for everything it applied. */
  confirmMatches: (transfers: Suggestion[], bills: SyncedBillMatchSuggestion[]) => () => void;
  dismissMatches: (transfers: Suggestion[], bills: SyncedBillMatchSuggestion[]) => void;
  confirmLikely: () => void;
  dismissAll: () => void;
  config: MatcherConfig;
  updateConfig: (updates: Partial<MatcherConfig>) => void;
  resetConfig: () => void;
}

const ReviewContext = createContext<ReviewContextValue | null>(null);

/**
 * One source for what's waiting (D-008), shared by Overview and the Review queue. It sits above the pages because
 * dismissed transfer matches live in memory, and would come back each time a page opened its own copy.
 */
export const ReviewProvider: React.FC<{
  children: React.ReactNode;
  isSyncReviewOpen?: boolean;
  onSyncReviewOpenChange?: (open: boolean) => void;
}> = ({ children, isSyncReviewOpen: controlledOpen, onSyncReviewOpenChange }) => {
  const { accounts } = useAccountsContext();
  const { invoices } = useInvoicesContext();
  const invoiceReceiptIds = useMemo(() => invoices.flatMap(invoicePaymentIds), [invoices]);
  const { transactions, saveTransaction } = useTransactionsContext();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const isSyncReviewOpen = controlledOpen ?? uncontrolledOpen;
  const setSyncReviewOpen = useCallback((open: boolean) => {
    if (onSyncReviewOpenChange) onSyncReviewOpenChange(open);
    else setUncontrolledOpen(open);
  }, [onSyncReviewOpenChange]);
  const { recurringTransactions: everySeries, billsAndPayments, saveRecurringTransaction, saveBillPayment } = useScheduleContext();
  const recurringTransactions = useMemo(() => liveSeries(everySeries), [everySeries]);
  const { config, updateConfig, resetConfig } = useMatcherConfig();
  const { preferences, setPreferences } = usePreferencesContext();
  const ignoredBillMatches = useMemo(() => preferences.ignoredBillMatches ?? [], [preferences.ignoredBillMatches]);
  const ignoredTransferMatches = useMemo(() => preferences.ignoredTransferMatches ?? [], [preferences.ignoredTransferMatches]);
  const ignoredReversalMatches = useMemo(() => preferences.ignoredReversalMatches ?? [], [preferences.ignoredReversalMatches]);
  const ignoredDuplicateMatches = useMemo(() => preferences.ignoredDuplicateMatches ?? [], [preferences.ignoredDuplicateMatches]);

  const mainCurrency = getMainCurrency();
  const convert = useMemo(
    () => makeConverter(mainCurrency, preferences.conversionRates),
    [mainCurrency, preferences.conversionRates],
  );
  const { suggestions, confirmMatch, dismissSuggestion, confirmSelectedMatches, dismissSelectedMatches, dismissAllSuggestions } =
    useTransactionMatcher(
      transactions,
      accounts,
      saveTransaction,
      config,
      ignoredTransferMatches,
      ids => setPreferences(prev => ({ ...prev, ignoredTransferMatches: ids })),
      convert,
    );
  const { billSuggestions, confirmBillMatch, dismissBillMatch, confirmSelectedBillMatches, dismissSelectedBillMatches, dismissAllBillMatches } =
    useSyncedBillMatcher(transactions, recurringTransactions, billsAndPayments, accounts, saveTransaction, saveRecurringTransaction, saveBillPayment, config, ignoredBillMatches, ids => setPreferences(prev => ({ ...prev, ignoredBillMatches: ids })), invoiceReceiptIds);

  // A transaction in both lists goes to whichever matcher is more confident, so it never gets two conflicting prompts.
  const { transfers, billMatches } = useMemo(() => {
    const billByTx = new Map(billSuggestions.map(bill => [bill.transaction.id, bill]));
    const hiddenTransfers = new Set<string>();
    const hiddenBills = new Set<string>();
    suggestions.forEach(transfer => {
      const conflict = billByTx.get(transfer.expenseTx.id) || billByTx.get(transfer.incomeTx.id);
      if (!conflict) return;
      if (transfer.matchScore >= conflict.matchScore) hiddenBills.add(conflict.id);
      else hiddenTransfers.add(transfer.id);
    });
    return {
      transfers: suggestions.filter(item => !hiddenTransfers.has(item.id)),
      billMatches: billSuggestions.filter(item => !hiddenBills.has(item.id)),
    };
  }, [suggestions, billSuggestions]);

  // AT-305: refunds Crystal won't link on its own, because the merchant differs.
  const reversals = useMemo(() => reversalSuggestions(transactions, ignoredReversalMatches), [transactions, ignoredReversalMatches]);
  const confirmReversal = useCallback((suggestion: ReversalSuggestion) => {
    saveTransaction([{ ...suggestion.reversal, reversesTransactionId: suggestion.original.id }], [], { skipRules: true });
  }, [saveTransaction]);
  const dismissReversal = useCallback((suggestion: ReversalSuggestion) => {
    setPreferences(prev => ({ ...prev, ignoredReversalMatches: [...new Set([...(prev.ignoredReversalMatches ?? []), suggestion.id])] }));
  }, [setPreferences]);

  // AT-306: a manual entry the bank also sent. Keeping the bank's removes yours and keeps your category, notes and tags.
  const duplicates = useMemo(() => manualDuplicateSuggestions(transactions, ignoredDuplicateMatches), [transactions, ignoredDuplicateMatches]);
  const resolveDuplicate = useCallback((match: ManualDuplicate, keepBank: boolean) => {
    if (keepBank) saveTransaction([keepBankRow(match.bank, match.manual)], [match.manual.id]);
    else setPreferences(prev => ({ ...prev, ignoredDuplicateMatches: [...new Set([...(prev.ignoredDuplicateMatches ?? []), match.id])] }));
  }, [saveTransaction, setPreferences]);

  const pendingTwins = useMemo<PendingTwin[]>(() => {
    const byId = new Map(transactions.map(tx => [tx.id, tx]));
    return transactions.flatMap(booked => {
      const pending = booked.settlesPendingId ? byId.get(booked.settlesPendingId) : undefined;
      return pending?.isPending ? [{ id: `pending:${booked.id}`, booked, pending }] : [];
    });
  }, [transactions]);
  const resolvePendingTwin = useCallback((twin: PendingTwin, replace: boolean) => {
    if (replace) saveTransaction([replacePendingWith(twin.booked, twin.pending)], [twin.pending.id]);
    else saveTransaction([{ ...twin.booked, settlesPendingId: undefined }]);
  }, [saveTransaction]);

  const structural = useMemo<StructuralItem[]>(() => {
    const byId = new Map(transactions.map(tx => [tx.id, tx]));
    return validateTransactionLinks(transactions, accounts).flatMap(issue => {
      const tx = issue.transactionIds.map(id => byId.get(id)).find(Boolean);
      return tx ? [{ id: `link:${issue.kind}:${issue.key}`, issue, tx }] : [];
    });
  }, [transactions, accounts]);

  const toCategorise = useMemo(
    () => transactions.filter(isUncategorised).sort((a, b) => b.date.localeCompare(a.date)),
    [transactions]
  );

  const newlySynced = useMemo(
    () => transactions.filter(isUnreviewedSync).sort((a, b) => b.date.localeCompare(a.date)),
    [transactions]
  );

  const markReviewed = useCallback((ids: string[]) => {
    const patches = markTransactionsReviewedPatch(transactions, ids);
    if (patches.length > 0) saveTransaction(patches, [], { skipRules: true });
  }, [saveTransaction, transactions]);

  const markAccountReviewed = useCallback((accountId: string) => {
    const ids = newlySynced.filter(tx => tx.accountId === accountId).map(tx => tx.id);
    if (ids.length > 0) markReviewed(ids);
  }, [markReviewed, newlySynced]);

  const markAllReviewed = useCallback(() => {
    const ids = newlySynced.map(tx => tx.id);
    if (ids.length > 0) markReviewed(ids);
  }, [markReviewed, newlySynced]);

  const autoMergedIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!config.autoMergeExactTransfers) return;
    const exactOwnAccount = transfers.filter(
      item => item.isExactSameDay && item.hasAccountMatch && !autoMergedIdsRef.current.has(item.id),
    );
    if (exactOwnAccount.length === 0) return;
    exactOwnAccount.forEach(item => autoMergedIdsRef.current.add(item.id));
    const undo = confirmSelectedMatches(exactOwnAccount);
    toast.success(
      `Auto-merged ${exactOwnAccount.length} exact ${exactOwnAccount.length === 1 ? 'transfer' : 'transfers'}`,
      { action: { label: 'Undo', onClick: undo } },
    );
  }, [config.autoMergeExactTransfers, transfers, confirmSelectedMatches]);

  const confirmMatches = useCallback((selectedTransfers: Suggestion[], bills: SyncedBillMatchSuggestion[]) => {
    const undoTransfers = selectedTransfers.length ? confirmSelectedMatches(selectedTransfers) : undefined;
    const undoBills = bills.length ? confirmSelectedBillMatches(bills) : undefined;
    return () => { undoTransfers?.(); undoBills?.(); };
  }, [confirmSelectedMatches, confirmSelectedBillMatches]);

  const dismissMatches = useCallback((selectedTransfers: Suggestion[], bills: SyncedBillMatchSuggestion[]) => {
    if (selectedTransfers.length) dismissSelectedMatches(selectedTransfers);
    if (bills.length) dismissSelectedBillMatches(bills);
  }, [dismissSelectedMatches, dismissSelectedBillMatches]);

  const ignoredCount = ignoredTransferMatches.length + ignoredBillMatches.length + ignoredReversalMatches.length + ignoredDuplicateMatches.length;

  const clearIgnoredMatches = useCallback(() => {
    setPreferences(prev => ({
      ...prev,
      ignoredTransferMatches: [],
      ignoredBillMatches: [],
      ignoredReversalMatches: [],
      ignoredDuplicateMatches: [],
    }));
  }, [setPreferences]);

  const value = useMemo<ReviewContextValue>(() => {
    const likelyTransfers = transfers.filter(item => item.matchScore >= HIGH_CONFIDENCE);
    // A payment that fits two planned items about equally is never approved in bulk (P2-03).
    const likelyBills = billMatches.filter(item => item.matchScore >= HIGH_CONFIDENCE && !item.alternatives?.length);
    return {
      transfers,
      billMatches,
      reversals,
      pendingTwins,
      resolvePendingTwin,
      duplicates,
      resolveDuplicate,
      structural,
      confirmReversal,
      dismissReversal,
      toCategorise,
      newlySynced,
      isSyncReviewOpen,
      setSyncReviewOpen,
      markReviewed,
      markAccountReviewed,
      markAllReviewed,
      likelyCount: likelyTransfers.length + likelyBills.length,
      ignoredCount,
      clearIgnoredMatches,
      confirmTransfer: confirmMatch,
      dismissTransfer: dismissSuggestion,
      confirmBill: confirmBillMatch,
      dismissBill: dismissBillMatch,
      confirmMatches,
      dismissMatches,
      confirmLikely: () => {
        const undo = confirmMatches(likelyTransfers, likelyBills);
        const n = likelyTransfers.length + likelyBills.length;
        toast.success(`Approved ${n} ${n === 1 ? 'match' : 'matches'}`, { action: { label: 'Undo', onClick: undo } });
      },
      dismissAll: () => { dismissAllSuggestions(); dismissAllBillMatches(); },
      config,
      updateConfig,
      resetConfig,
    };
  }, [transfers, billMatches, reversals, pendingTwins, resolvePendingTwin, duplicates, resolveDuplicate, structural, confirmReversal, dismissReversal, toCategorise, newlySynced, isSyncReviewOpen, setSyncReviewOpen, markReviewed, markAccountReviewed, markAllReviewed, ignoredCount, clearIgnoredMatches, confirmMatch, dismissSuggestion, confirmBillMatch, dismissBillMatch, confirmMatches, dismissMatches, dismissAllSuggestions, dismissAllBillMatches, config, updateConfig, resetConfig]);

  return <ReviewContext.Provider value={value}>{children}</ReviewContext.Provider>;
};

export const useReview = () => {
  const context = useContext(ReviewContext);
  if (!context) throw new Error('useReview must be used within ReviewProvider');
  return context;
};
