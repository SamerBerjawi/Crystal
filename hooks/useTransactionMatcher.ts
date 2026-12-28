import { useState, useMemo, useCallback } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { Transaction, Account, Currency } from '../types';
import { MatcherConfig, DEFAULT_MATCHER_CONFIG } from './useMatcherConfig';
import {
  buildTransferPairUpdates,
  findTransferSuggestions,
  type TransferSuggestion,
} from '../utils/transferMatcher';
import { restoreOf } from '../utils/manualMatch';

export type Suggestion = TransferSuggestion;

export const useTransactionMatcher = (
  transactions: Transaction[],
  accounts: Account[],
  saveTransaction: (transactionsToSave: (Omit<Transaction, 'id'> & { id?: string })[], idsToDelete?: string[]) => void,
  config: MatcherConfig = DEFAULT_MATCHER_CONFIG,
  externalIgnoredIds?: string[],
  saveIgnoredIds?: (ids: string[]) => void,
  convert?: (amount: number, currency: Currency) => number,
) => {
  const [localIgnoredIds, setLocalIgnoredIds] = useState<string[]>([]);
  const ignoredSuggestionIds = externalIgnoredIds ?? localIgnoredIds;
  const appendIgnoredIds = useCallback((ids: string[]) => {
    const next = Array.from(new Set([...ignoredSuggestionIds, ...ids]));
    if (saveIgnoredIds) {
      saveIgnoredIds(next);
    } else {
      setLocalIgnoredIds(next);
    }
  }, [ignoredSuggestionIds, saveIgnoredIds]);

  const suggestions = useMemo(
    () => findTransferSuggestions(transactions, config, ignoredSuggestionIds, new Date(), { accounts, convert }),
    [transactions, config, ignoredSuggestionIds, accounts, convert],
  );

  // Confirmed pairs already carry `transferId` on both legs, so do NOT add them to `ignoredTransferMatches`—
  // that way unlinking a transfer later lets it be matched again and avoids unbounded preference growth.
  const confirmSelectedMatches = useCallback((selectedList: Suggestion[]) => {
    const transactionsToUpdate: (Omit<Transaction, 'id'> & { id: string })[] = [];

    selectedList.forEach(suggestion => {
      const updates = buildTransferPairUpdates(
        suggestion.expenseTx,
        suggestion.incomeTx,
        accounts,
        `xfer-${uuidv4()}`,
      );
      transactionsToUpdate.push(...updates);
    });

    if (transactionsToUpdate.length > 0) {
      saveTransaction(transactionsToUpdate);
    }

    return () => {
      const originals = new Map(selectedList.flatMap(item => [item.expenseTx, item.incomeTx]).map(tx => [tx.id, tx]));
      if (transactionsToUpdate.length > 0) {
        saveTransaction(transactionsToUpdate.map(tx => restoreOf(originals.get(tx.id) ?? (tx as Transaction), tx as Transaction)));
      }
    };
  }, [accounts, saveTransaction]);

  const confirmMatch = useCallback((suggestion: Suggestion) => confirmSelectedMatches([suggestion]), [confirmSelectedMatches]);

  const dismissSuggestion = useCallback((suggestion: Suggestion) => {
    appendIgnoredIds([suggestion.id]);
  }, [appendIgnoredIds]);

  const dismissSelectedMatches = useCallback((selectedList: Suggestion[]) => {
    appendIgnoredIds(selectedList.map(s => s.id));
  }, [appendIgnoredIds]);

  const confirmAllMatches = useCallback(() => confirmSelectedMatches(suggestions), [confirmSelectedMatches, suggestions]);

  const dismissAllSuggestions = useCallback(() => {
    dismissSelectedMatches(suggestions);
  }, [dismissSelectedMatches, suggestions]);

  return {
    suggestions,
    confirmMatch,
    dismissSuggestion,
    confirmSelectedMatches,
    dismissSelectedMatches,
    confirmAllMatches,
    dismissAllSuggestions,
  };
};
