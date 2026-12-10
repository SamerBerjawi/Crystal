import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { toast } from 'sonner';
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

const HIGH_CONFIDENCE = 80;

interface ReviewContextValue {
  transfers: Suggestion[];
  billMatches: SyncedBillMatchSuggestion[];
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
  confirmTransfer: (suggestion: Suggestion) => void;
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

  const { suggestions, confirmMatch, dismissSuggestion, confirmSelectedMatches, dismissSelectedMatches, dismissAllSuggestions } =
    useTransactionMatcher(
      transactions,
      accounts,
      saveTransaction,
      config,
      ignoredTransferMatches,
      ids => setPreferences(prev => ({ ...prev, ignoredTransferMatches: ids }))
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

  const confirmMatches = useCallback((selectedTransfers: Suggestion[], bills: SyncedBillMatchSuggestion[]) => {
    const undoTransfers = selectedTransfers.length ? confirmSelectedMatches(selectedTransfers) : undefined;
    const undoBills = bills.length ? confirmSelectedBillMatches(bills) : undefined;
    return () => { undoTransfers?.(); undoBills?.(); };
  }, [confirmSelectedMatches, confirmSelectedBillMatches]);

  const dismissMatches = useCallback((selectedTransfers: Suggestion[], bills: SyncedBillMatchSuggestion[]) => {
    if (selectedTransfers.length) dismissSelectedMatches(selectedTransfers);
    if (bills.length) dismissSelectedBillMatches(bills);
  }, [dismissSelectedMatches, dismissSelectedBillMatches]);

  const ignoredCount = ignoredTransferMatches.length + ignoredBillMatches.length;

  const clearIgnoredMatches = useCallback(() => {
    setPreferences(prev => ({
      ...prev,
      ignoredTransferMatches: [],
      ignoredBillMatches: [],
    }));
  }, [setPreferences]);

  const value = useMemo<ReviewContextValue>(() => {
    const likelyTransfers = transfers.filter(item => item.matchScore >= HIGH_CONFIDENCE);
    // A payment that fits two planned items about equally is never approved in bulk (P2-03).
    const likelyBills = billMatches.filter(item => item.matchScore >= HIGH_CONFIDENCE && !item.alternatives?.length);
    return {
      transfers,
      billMatches,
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
  }, [transfers, billMatches, toCategorise, newlySynced, isSyncReviewOpen, setSyncReviewOpen, markReviewed, markAccountReviewed, markAllReviewed, ignoredCount, clearIgnoredMatches, confirmMatch, dismissSuggestion, confirmBillMatch, dismissBillMatch, confirmMatches, dismissMatches, dismissAllSuggestions, dismissAllBillMatches, config, updateConfig, resetConfig]);

  return <ReviewContext.Provider value={value}>{children}</ReviewContext.Provider>;
};

export const useReview = () => {
  const context = useContext(ReviewContext);
  if (!context) throw new Error('useReview must be used within ReviewProvider');
  return context;
};
