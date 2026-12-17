import { rememberDeletedRecurringReceipts, rememberReducedRecurringReceipts } from '../utils/recurringEvidence';
import { useCallback, useRef } from 'react';
import { toast } from 'sonner';
import { v4 as uuidv4 } from 'uuid';
import type {
  Account,
  AppPreferences,
  AssetClosureDetails,
  BillPayment,
  Budget,
  Category,
  EnableBankingConnection,
  FinancialData,
  FinancialGoal,
  ImportDataType,
  ImportExportHistoryItem,
  InvestmentTransaction,
  Invoice,
  LoanPaymentOverrides,
  Membership,
  Page,
  Prediction,
  LifeEvent,
  PriceHistoryEntry,
  RecurringTransaction,
  RecurringTransactionOverride,
  ScheduledPayment,
  Tag,
  Task,
  Transaction,
  UserStats,
  Warrant,
} from '../types';
import { convertCurrency, safeRound, toLocalDateTimeString, toLocalISOString } from '../utils';
import { applySavedRules, spareChangeFor } from '../utils/rules';
import { applyAssetLoanChoice, normalizeLoanAssetLinks } from '../utils/accountLinks';
import { upsertEntity, removeEntityById } from '../utils/collection';
import { withEditLocks } from '../utils/lockedFields';
import { importUndo, markImportEdit } from '../utils/importReview';
import { withRevision } from '../utils/transactionHistory';
import { transactionsAfterAccountDelete, unlinkFromAccounts, unlinkFromBanks, snapshotForDelete, restoreDeletedAccount, goalLinksTo, bankLinksTo, unlinkFromGoals } from '../utils/accountDeletion';
import { forgetDeleted, rememberDeleted } from '../utils/deletedSync';
import { linkIssuesIntroduced } from '../utils/transactionLinks';
import { applyBalanceChanges, applyTransactionChanges, expandDeletion, planTransactionChanges } from '../utils/transactionChanges';
import { collectCategorySubtreeNames, reassignDeletedCategoryAcrossEntities, renameCategoryAcrossEntities } from '../utils/categoryRefactor';
import { updateActivityStreak } from '../utils/challengesModel';
import { applyWarrantTaxBillUpdate, isOpenPaymentTermStatus, reconcileLinkedObligationsOnTxChange } from '../utils/forecastModel';
import { billLinkIds } from '../utils/scheduleModel';
import { planQuickBillPayment } from '../utils/manualMatch';

interface UseDomainCrudHandlersParams {
  accounts: Account[];
  setAccounts: React.Dispatch<React.SetStateAction<Account[]>>;
  transactions: Transaction[];
  setTransactions: React.Dispatch<React.SetStateAction<Transaction[]>>;
  investmentTransactions: InvestmentTransaction[];
  setInvestmentTransactions: React.Dispatch<React.SetStateAction<InvestmentTransaction[]>>;
  recurringTransactions: RecurringTransaction[];
  setRecurringTransactions: React.Dispatch<React.SetStateAction<RecurringTransaction[]>>;
  setRecurringTransactionOverrides: React.Dispatch<React.SetStateAction<RecurringTransactionOverride[]>>;
  loanPaymentOverrides: LoanPaymentOverrides;
  setLoanPaymentOverrides: React.Dispatch<React.SetStateAction<LoanPaymentOverrides>>;
  setFinancialGoals: React.Dispatch<React.SetStateAction<FinancialGoal[]>>;
  setGoalOrderState: React.Dispatch<React.SetStateAction<string[]>>;
  budgets: Budget[];
  setBudgets: React.Dispatch<React.SetStateAction<Budget[]>>;
  tasks: Task[];
  setTasks: React.Dispatch<React.SetStateAction<Task[]>>;
  warrants: Warrant[];
  setWarrants: React.Dispatch<React.SetStateAction<Warrant[]>>;
  setManualWarrantPrices: React.Dispatch<React.SetStateAction<Record<string, number | undefined>>>;
  setPriceHistory: React.Dispatch<React.SetStateAction<Record<string, PriceHistoryEntry[]>>>;
  setLastUpdated: React.Dispatch<React.SetStateAction<Date | null>>;
  assetPrices: Record<string, number | null>;
  setTags: React.Dispatch<React.SetStateAction<Tag[]>>;
  billsAndPayments: BillPayment[];
  setBillsAndPayments: React.Dispatch<React.SetStateAction<BillPayment[]>>;
  setMemberships: React.Dispatch<React.SetStateAction<Membership[]>>;
  setInvoices: React.Dispatch<React.SetStateAction<Invoice[]>>;
  setPredictions: React.Dispatch<React.SetStateAction<Prediction[]>>;
  setLifeEvents: React.Dispatch<React.SetStateAction<LifeEvent[]>>;
  incomeCategories: Category[];
  setIncomeCategories: React.Dispatch<React.SetStateAction<Category[]>>;
  expenseCategories: Category[];
  setExpenseCategories: React.Dispatch<React.SetStateAction<Category[]>>;
  preferences: AppPreferences;
  setPreferences: React.Dispatch<React.SetStateAction<AppPreferences>>;
  setEnableBankingConnections: React.Dispatch<React.SetStateAction<EnableBankingConnection[]>>;
  setImportExportHistory: React.Dispatch<React.SetStateAction<ImportExportHistoryItem[]>>;
  setUserStats: React.Dispatch<React.SetStateAction<UserStats>>;
  viewingAccountId: string | null;
  setViewingAccountId: React.Dispatch<React.SetStateAction<string | null>>;
  viewingHoldingSymbol: string | null;
  setViewingHoldingSymbol: React.Dispatch<React.SetStateAction<string | null>>;
  setCurrentPage: (page: Page, tab?: string | null) => void;
  transactionsViewFilters: React.MutableRefObject<{ accountId?: string | null; accountName?: string | null; tagId?: string | null }>;
  markSliceDirty: (slice?: keyof FinancialData) => void;
}

export function useDomainCrudHandlers({
  accounts,
  setAccounts,
  transactions,
  setTransactions,
  investmentTransactions,
  setInvestmentTransactions,
  recurringTransactions,
  setRecurringTransactions,
  setRecurringTransactionOverrides,
  loanPaymentOverrides,
  setLoanPaymentOverrides,
  setFinancialGoals,
  setGoalOrderState,
  budgets,
  setBudgets,
  tasks,
  setTasks,
  warrants,
  setWarrants,
  setManualWarrantPrices,
  setPriceHistory,
  setLastUpdated,
  assetPrices,
  setTags,
  billsAndPayments,
  setBillsAndPayments,
  setMemberships,
  setInvoices,
  setPredictions,
  setLifeEvents,
  incomeCategories,
  setIncomeCategories,
  expenseCategories,
  setExpenseCategories,
  preferences,
  setPreferences,
  setEnableBankingConnections,
  setImportExportHistory,
  setUserStats,
  viewingAccountId,
  setViewingAccountId,
  viewingHoldingSymbol,
  setViewingHoldingSymbol,
  setCurrentPage,
  transactionsViewFilters,
  markSliceDirty,
}: UseDomainCrudHandlersParams) {
  const transactionsRef = useRef(transactions);
  transactionsRef.current = transactions;

  const accountsRef = useRef(accounts);
  accountsRef.current = accounts;

  const recurringTransactionsRef = useRef(recurringTransactions);
  recurringTransactionsRef.current = recurringTransactions;

  const budgetsRef = useRef(budgets);
  budgetsRef.current = budgets;

  const tasksRef = useRef(tasks);
  tasksRef.current = tasks;

  const warrantsRef = useRef(warrants);
  warrantsRef.current = warrants;

  const investmentTransactionsRef = useRef(investmentTransactions);
  investmentTransactionsRef.current = investmentTransactions;

  const billsAndPaymentsRef = useRef(billsAndPayments);
  billsAndPaymentsRef.current = billsAndPayments;

  const incomeCategoriesRef = useRef(incomeCategories);
  incomeCategoriesRef.current = incomeCategories;

  const expenseCategoriesRef = useRef(expenseCategories);
  expenseCategoriesRef.current = expenseCategories;

  const preferencesRef = useRef(preferences);
  preferencesRef.current = preferences;

  const assetPricesRef = useRef(assetPrices);
  assetPricesRef.current = assetPrices;

  const viewingAccountIdRef = useRef(viewingAccountId);
  viewingAccountIdRef.current = viewingAccountId;

  const viewingHoldingSymbolRef = useRef(viewingHoldingSymbol);
  viewingHoldingSymbolRef.current = viewingHoldingSymbol;

  const handleSaveAccount = useCallback((accountData: Omit<Account, 'id'> & { id?: string }) => {
    const accountWithDefaults = { ...accountData, includeInAnalytics: accountData.includeInAnalytics ?? true } as Omit<Account, 'id'> & { id?: string };
    const finalAccountId = accountData.id || `acc-${uuidv4()}`;
    const savedAccount = { ...accountWithDefaults, id: finalAccountId } as Account;
    // Rows saved in the same step (an import that creates the account) must see it before React re-renders.
    if (!accountsRef.current.some(acc => acc.id === finalAccountId)) accountsRef.current = [...accountsRef.current, { ...savedAccount, status: 'open' }];

    setAccounts(prev => {
      const isNew = !prev.some(acc => acc.id === finalAccountId);
      if (isNew) savedAccount.status = 'open';

      let nextAccounts: Account[];
      if (isNew) {
        nextAccounts = [...prev, savedAccount];
      } else {
        nextAccounts = prev.map(acc => acc.id === finalAccountId ? savedAccount : acc);
      }

      if (savedAccount.isPrimary) {
        nextAccounts = nextAccounts.map(acc => {
          if (acc.type === savedAccount.type && acc.id !== savedAccount.id && acc.isPrimary) {
            return { ...acc, isPrimary: false };
          }
          return acc;
        });
      }

      if (savedAccount.type === 'Property' && 'linkedLoanId' in savedAccount) {
        nextAccounts = applyAssetLoanChoice(nextAccounts, savedAccount.id, savedAccount.linkedLoanId || undefined);
      }
      nextAccounts = normalizeLoanAssetLinks(nextAccounts);

      return nextAccounts;
    });
  }, [setAccounts]);

  // AT-406: closing records the day it took effect (today unless given); reopening clears it.
  const handleToggleAccountStatus = useCallback((accountId: string, closedOn?: string) => {
    setAccounts(prev => prev.map(acc => acc.id !== accountId ? acc : acc.status === 'closed'
      ? { ...acc, status: 'open', closureDetails: undefined, closedOn: undefined, archivedOn: undefined }
      : { ...acc, status: 'closed', closureDetails: undefined, closedOn: closedOn || toLocalISOString(new Date()) }));
  }, [setAccounts]);

  const handleCloseAsset = useCallback((accountId: string, details: AssetClosureDetails) => {
    const account = accountsRef.current.find(a => a.id === accountId);
    if (!account) return;

    let incomeTx: Transaction | undefined;
    if (details.closureType === 'Sold' && details.incomeAccountId) {
      incomeTx = {
        id: `tx-${uuidv4()}`,
        accountId: details.incomeAccountId,
        date: details.date,
        description: `Sale of ${account.name}`,
        amount: details.value,
        category: 'Other Income',
        type: 'income',
        currency: account.currency
      };

      setTransactions(txs => [incomeTx!, ...txs]);
    }

    setAccounts(prev => {
      return prev.map(acc => {
        if (acc.id === accountId) {
          return {
            ...acc,
            status: 'closed' as const,
            closureDetails: { ...details, valueBefore: acc.balance, ...(incomeTx ? { transactionId: incomeTx.id } : {}) },
            closedOn: details.date,
            balance: 0
          };
        }
        if (incomeTx && acc.id === details.incomeAccountId) {
          const convertedSaleProceeds = convertCurrency(
            details.value,
            account.currency,
            acc.currency,
            preferencesRef.current.conversionRates
          );
          return { ...acc, balance: safeRound(acc.balance + convertedSaleProceeds) };
        }
        return acc;
      });
    });

    setViewingAccountId(null);
    setCurrentPage('Accounts');
  }, [setCurrentPage, setAccounts, setTransactions, setViewingAccountId]);

  const handleRevertAccountClosure = useCallback((accountId: string) => {
    const account = accountsRef.current.find(a => a.id === accountId);
    if (!account || !account.closureDetails) return;

    const details = account.closureDetails;
    const transactionId = details.transactionId;

    if (transactionId) {
      setTransactions(txs => txs.filter(tx => tx.id !== transactionId));
    }

    setAccounts(prev => {
      return prev.map(acc => {
        if (acc.id === accountId) {
          return {
            ...acc,
            status: 'open' as const,
            closureDetails: undefined,
            closedOn: undefined,
            archivedOn: undefined,
            // AT-605: back to what it was worth before, not the sale price (older closures kept only the sale price).
            balance: details.valueBefore ?? details.value
          };
        }
        if (details.closureType === 'Sold' && details.incomeAccountId && acc.id === details.incomeAccountId) {
          const convertedSaleProceeds = convertCurrency(
            details.value,
            account.currency,
            acc.currency,
            preferencesRef.current.conversionRates
          );
          return { ...acc, balance: safeRound(acc.balance - convertedSaleProceeds) };
        }
        return acc;
      });
    });
  }, [setAccounts, setTransactions]);

  const handleDeleteAccount = useCallback((accountId: string) => {
    const accountToDelete = accountsRef.current.find(acc => acc.id === accountId);
    if (!accountToDelete) return;
    const impactedRecurringIds = new Set(recurringTransactionsRef.current.filter(rt => rt.accountId === accountId || rt.toAccountId === accountId).map(rt => rt.id));
    // AT-406 recovery: what this removes, for Undo. Goals and bank links are read inside their updaters (only setters reach here).
    const snapshot = snapshotForDelete(accountId, { accounts: accountsRef.current, transactions: transactionsRef.current, recurringTransactions: recurringTransactionsRef.current, billsAndPayments: billsAndPaymentsRef.current, financialGoals: [], connections: [] })!;
    // AT-406: every link is handled on purpose (utils/accountDeletion.ts); the dialog listed them before you confirmed.
    setAccounts(prev => unlinkFromAccounts(prev.filter(acc => acc.id !== accountId), accountId));
    setTransactions(prev => transactionsAfterAccountDelete(accountId, prev));
    setFinancialGoals(prev => { snapshot.goalLinks = goalLinksTo(prev, accountId); return unlinkFromGoals(prev, accountId); });
    setEnableBankingConnections(prev => { snapshot.bankLinks = bankLinksTo(prev, accountId); return unlinkFromBanks(prev, accountId); });
    // Only an account with a symbol owns investment rows and warrants (an empty symbol used to match unrelated rows).
    const symbol = accountToDelete.symbol;
    if (symbol) {
      snapshot.investmentTransactions = investmentTransactionsRef.current.filter(tx => tx.symbol === symbol);
      snapshot.warrants = warrantsRef.current.filter(w => w.isin === symbol);
      setInvestmentTransactions(prev => prev.filter(tx => tx.symbol !== symbol));
      setWarrants(prev => prev.filter(w => w.isin !== symbol));
      setManualWarrantPrices(prev => { snapshot.manualPrice = prev[symbol]; const { [symbol]: _, ...rest } = prev; return rest; });
    }
    setRecurringTransactions(prev => prev.filter(rt => rt.accountId !== accountId && rt.toAccountId !== accountId));
    if (impactedRecurringIds.size > 0) { setRecurringTransactionOverrides(prev => { snapshot.overrides = prev.filter(override => impactedRecurringIds.has(override.recurringTransactionId)); return prev.filter(override => !impactedRecurringIds.has(override.recurringTransactionId)); }); }
    setBillsAndPayments(prev => prev.filter(bill => bill.accountId !== accountId));
    if (viewingAccountIdRef.current === accountId) { setViewingAccountId(null); setCurrentPage('Accounts'); }
    if (viewingHoldingSymbolRef.current === accountToDelete.symbol) { setViewingHoldingSymbol(null); setCurrentPage('Investments'); }
    toast.success(`Deleted ${accountToDelete.name}`, {
      duration: 15000,
      action: {
        label: 'Undo',
        onClick: () => {
          const restore = restoreDeletedAccount(snapshot);
          setAccounts(restore.accounts);
          setTransactions(restore.transactions);
          setRecurringTransactions(restore.recurringTransactions);
          setRecurringTransactionOverrides(restore.overrides);
          setBillsAndPayments(restore.billsAndPayments);
          setFinancialGoals(restore.financialGoals);
          setEnableBankingConnections(restore.connections);
          if (symbol) {
            setInvestmentTransactions(restore.investmentTransactions);
            setWarrants(restore.warrants);
            if (snapshot.manualPrice !== undefined) setManualWarrantPrices(prev => (symbol in prev ? prev : { ...prev, [symbol]: snapshot.manualPrice! }));
          }
          toast.success(`${accountToDelete.name} is back`);
        },
      },
    });
  }, [setCurrentPage, setAccounts, setBillsAndPayments, setInvestmentTransactions, setManualWarrantPrices, setRecurringTransactionOverrides, setRecurringTransactions, setTransactions, setViewingAccountId, setViewingHoldingSymbol, setWarrants, setFinancialGoals, setEnableBankingConnections]);

  const handleSaveTransaction = useCallback((
    transactionDataArray: (Omit<Transaction, 'id'> & { id?: string })[],
    transactionIdsToDelete: string[] = [],
    options?: { autoSpareChange?: boolean; skipRules?: boolean; applyRules?: boolean; isNew?: boolean; fromSync?: boolean; resyncable?: boolean }
  ) => {
    const isNewRecord = (tx: { id?: string }) => !tx.id || options?.isNew;
    const finalTxArray = [...transactionDataArray];
    const currentPrefs = preferencesRef.current;
    const currentAccounts = accountsRef.current;

    if (!options?.skipRules) {
      finalTxArray.forEach((tx, index) => {
        if (isNewRecord(tx) || options?.applyRules) finalTxArray[index] = applySavedRules(tx, currentPrefs);
      });
    }

    if (options?.autoSpareChange) {
      finalTxArray.slice().forEach(tx => {
        if (!isNewRecord(tx)) return;
        if (tx.transferId?.startsWith('spare-')) return;
        if (tx.type !== 'expense' || tx.isPending) return;

        const linkedSpareChangeAccount = currentAccounts.find(a =>
          a.type === 'Investment' &&
          a.subType === 'Spare Change' &&
          a.linkedAccountId === tx.accountId
        );

        if (linkedSpareChangeAccount) {
          const spareAmount = spareChangeFor(tx.amount);

          if (spareAmount > 0) {
            const newTxId = tx.id || uuidv4();
            tx.id = newTxId;
            const spareTransferId = `spare-${newTxId}`;
            const sourceAcc = currentAccounts.find(a => a.id === tx.accountId);
            if (sourceAcc) {
              finalTxArray.push({
                accountId: tx.accountId,
                date: tx.date,
                description: `Spare change for ${tx.description || 'Synced Transaction'}`,
                merchant: 'Round Up',
                amount: -spareAmount,
                category: 'Transfer',
                type: 'expense',
                currency: sourceAcc.currency,
                transferId: spareTransferId,
              });
              finalTxArray.push({
                accountId: linkedSpareChangeAccount.id,
                date: tx.date,
                description: `Spare change from ${tx.description || 'Synced Transaction'}`,
                merchant: 'Round Up',
                amount: spareAmount,
                category: 'Transfer',
                type: 'income',
                currency: linkedSpareChangeAccount.currency,
                transferId: spareTransferId,
              });
            }
          }
        }
      });
    }

    if (!options?.fromSync && !options?.isNew) {
      const at = new Date().toISOString();
      finalTxArray.forEach((tx, index) => {
        if (!tx.id) return;
        const previous = transactionsRef.current.find(existing => existing.id === tx.id);
        finalTxArray[index] = withRevision(previous, markImportEdit(previous, withEditLocks(previous, tx)), at);
      });
    }

    if (!options?.fromSync) {
      const removed = transactionsRef.current.filter(tx => transactionIdsToDelete.includes(tx.id));
      if (removed.length > 0 && !options?.resyncable) setEnableBankingConnections(prev => rememberDeleted(prev, removed));
      if (!options?.isNew) {
        const restored = finalTxArray.filter(tx => tx.id && !transactionsRef.current.some(existing => existing.id === tx.id)) as Transaction[];
        if (restored.length > 0) setEnableBankingConnections(prev => forgetDeleted(prev, restored));
      }
    }

    if (transactionIdsToDelete.length) {
      const removedIds = new Set(transactionIdsToDelete);
      const deleted = transactionsRef.current.filter(tx => removedIds.has(tx.id));
      const today = toLocalISOString(new Date());
      setRecurringTransactions(previous => rememberDeletedRecurringReceipts(previous, deleted, today));
    }

    const changes = planTransactionChanges(transactionsRef.current, finalTxArray, transactionIdsToDelete, currentAccounts);
    if (changes.updated.some(tx => tx.recurringSourceId && tx.recurringOccurrenceDate)) {
      const prior = transactionsRef.current;
      const today = toLocalISOString(new Date());
      setRecurringTransactions(previous => rememberReducedRecurringReceipts(previous, prior, changes.updated, today));
    }
    const nextTransactions = applyTransactionChanges(transactionsRef.current, changes);
    // AT-102: refuse a change that would break a transfer, split or combined link. Problems that already existed don't block.
    const broken = linkIssuesIntroduced(transactionsRef.current, nextTransactions, currentAccounts);
    if (broken.length > 0) {
      toast.error('Not saved: this would break a linked transaction', { description: broken.map(issue => issue.detail).slice(0, 2).join('. ') });
      return false;
    }
    transactionsRef.current = nextTransactions;
    setTransactions(prev => applyTransactionChanges(prev, changes));
    if (Object.keys(changes.balanceChanges).length > 0) setAccounts(prev => applyBalanceChanges(prev, changes.balanceChanges));

    // Reconcile transaction-backed Bills and Warrant Tax Payments when linked transactions are edited or deleted (REVIEW-004).
    const linkedReconciled = reconcileLinkedObligationsOnTxChange(
      billsAndPaymentsRef.current,
      warrantsRef.current,
      nextTransactions,
      transactionIdsToDelete,
      currentAccounts, new Date(), loanPaymentOverrides,
    );
    if (linkedReconciled.billsChanged) {
      billsAndPaymentsRef.current = linkedReconciled.bills;
      setBillsAndPayments(linkedReconciled.bills);
    }
    if (linkedReconciled.warrantsChanged) {
      warrantsRef.current = linkedReconciled.warrants;
      setWarrants(linkedReconciled.warrants);
    }
    return true;
  }, [loanPaymentOverrides, setAccounts, setBillsAndPayments, setEnableBankingConnections, setRecurringTransactions, setTransactions, setWarrants]);

  const handleDeleteTransactions = useCallback((transactionIds: string[], options?: { resyncable?: boolean }) => {
    if (transactionIds.length === 0) return;
    // A split purchase takes its parts and a transfer both sides, as the Ledger does, so no page leaves half a link (AT-304).
    transactionIds = expandDeletion(transactionsRef.current, transactionIds);
    const deletedTxs = transactionsRef.current.filter(t => transactionIds.includes(t.id));
    if (handleSaveTransaction([], transactionIds, { resyncable: options?.resyncable }) === false) return;
    toast.success(
      deletedTxs.length === 1 
        ? `Deleted "${deletedTxs[0].description}"`
        : `Deleted ${deletedTxs.length} transactions`,
      {
        duration: 10000,
        action: {
          label: 'Undo',
          onClick: () => {
            handleSaveTransaction(deletedTxs);
            toast.info('Restored transaction(s)');
          }
        }
      }
    );
  }, [handleSaveTransaction]);

  const handleSaveInvestmentTransaction = useCallback((invTxData: Omit<InvestmentTransaction, 'id'> & { id?: string }, cashTxData?: Omit<Transaction, 'id'>, newAccount?: Omit<Account, 'id'>) => {
    const symbol = invTxData.symbol.toUpperCase();
    const type = invTxData.type?.toLowerCase();

    let currentHoldingQty = 0;
    investmentTransactionsRef.current.forEach(t => {
      if (t.symbol?.toUpperCase() === symbol && t.id !== invTxData.id) {
        const q = Number(t.quantity) || 0;
        if (t.type?.toLowerCase() === 'buy') {
          currentHoldingQty += q;
        } else if (t.type?.toLowerCase() === 'sell') {
          currentHoldingQty -= q;
        }
      }
    });
    warrantsRef.current.forEach(w => {
      if (w.isin?.toUpperCase() === symbol) {
        currentHoldingQty += Number(w.quantity) || 0;
      }
    });

    if (type === 'sell') {
      const sellQty = Number(invTxData.quantity) || 0;
      if (sellQty > currentHoldingQty) {
        toast.error(`Cannot process sale of ${sellQty} shares. You only hold ${currentHoldingQty} shares of ${symbol}.`);
        return;
      }
    }

    let nextTxList: InvestmentTransaction[];
    if (invTxData.id) {
      nextTxList = investmentTransactionsRef.current.map(t => t.id === invTxData.id ? { ...t, ...invTxData } as InvestmentTransaction : t);
      setInvestmentTransactions(nextTxList);
    } else {
      const newTx = { ...invTxData, id: `inv-txn-${uuidv4()}` } as InvestmentTransaction;
      nextTxList = [...investmentTransactionsRef.current, newTx];
      setInvestmentTransactions(nextTxList);
      if (cashTxData) handleSaveTransaction([cashTxData]);
    }

    let remainingQtyForSymbol = 0;
    nextTxList.forEach(t => {
      if (t.symbol?.toUpperCase() === symbol) {
        const q = Number(t.quantity) || 0;
        if (t.type?.toLowerCase() === 'buy') {
          remainingQtyForSymbol += q;
        } else if (t.type?.toLowerCase() === 'sell') {
          remainingQtyForSymbol -= q;
        }
      }
    });
    warrantsRef.current.forEach(w => {
      if (w.isin?.toUpperCase() === symbol) {
        remainingQtyForSymbol += Number(w.quantity) || 0;
      }
    });

    const price = assetPricesRef.current[symbol] ?? invTxData.price;
    const finalBalance = remainingQtyForSymbol * price;

    if (newAccount) {
      const accountWithBalance = { ...newAccount, balance: finalBalance };
      handleSaveAccount(accountWithBalance);
    }

    setAccounts(prevAccounts => prevAccounts.map(account => {
      if (account.symbol?.toUpperCase() === symbol && account.type === 'Investment') {
        return {
          ...account,
          balance: parseFloat(finalBalance.toFixed(account.currency === 'BTC' ? 8 : 2))
        };
      }
      return account;
    }));
  }, [handleSaveAccount, handleSaveTransaction, setAccounts, setInvestmentTransactions]);

  const handleDeleteInvestmentTransaction = useCallback((id: string) => {
    setInvestmentTransactions(prev => prev.filter(t => t.id !== id));
  }, [setInvestmentTransactions]);

  const handleSaveRecurringTransaction = useCallback((recurringData: Omit<RecurringTransaction, 'id'> & { id?: string }) => {
    setRecurringTransactions(prev => upsertEntity(prev, recurringData, () => `rec-${uuidv4()}`));
  }, [setRecurringTransactions]);

  const handleDeleteRecurringTransaction = useCallback((id: string) => {
    const item = recurringTransactionsRef.current.find(r => r.id === id);
    setRecurringTransactions(prev => removeEntityById(prev, id));
    if (item) {
      toast.success(`Removed subscription "${item.description || item.merchant}"`, {
        action: {
          label: 'Undo',
          onClick: () => {
            setRecurringTransactions(prev => [...prev, item]);
            toast.info('Restored subscription');
          }
        }
      });
    }
  }, [setRecurringTransactions]);

  const handleSaveLoanPaymentOverrides = useCallback((accountId: string, overrides: Record<number, Partial<ScheduledPayment>>) => {
    setLoanPaymentOverrides(prev => ({ ...prev, [accountId]: overrides }));
  }, [setLoanPaymentOverrides]);

  const handleSaveRecurringOverride = useCallback((override: RecurringTransactionOverride) => {
    setRecurringTransactionOverrides(prev => {
      const existingIndex = prev.findIndex(o => o.recurringTransactionId === override.recurringTransactionId && o.originalDate === override.originalDate);
      if (existingIndex > -1) { const newOverrides = [...prev]; newOverrides[existingIndex] = { ...newOverrides[existingIndex], ...override }; return newOverrides; }
      return [...prev, override];
    });
  }, [setRecurringTransactionOverrides]);

  const handleDeleteRecurringOverride = useCallback((recurringTransactionId: string, originalDate: string) => {
    setRecurringTransactionOverrides(prev => prev.filter(o => !(o.recurringTransactionId === recurringTransactionId && o.originalDate === originalDate)));
  }, [setRecurringTransactionOverrides]);

  const handleSaveFinancialGoal = useCallback((goalData: Omit<FinancialGoal, 'id'> & { id?: string }) => {
    setFinancialGoals(prev => upsertEntity(prev, goalData, () => `goal-${uuidv4()}`));
  }, [setFinancialGoals]);

  const handleDeleteFinancialGoal = useCallback((id: string) => {
    setFinancialGoals((prev) => {
      const goalToDelete = prev.find((g) => g.id === id);
      if (!goalToDelete) return prev;
      const idsToDelete = [id];
      if (goalToDelete.isBucket) { idsToDelete.push(...prev.filter((g) => g.parentId === id).map((g) => g.id)); }
      return prev.filter((g) => !idsToDelete.includes(g.id));
    });
  }, [setFinancialGoals]);

  const handleSetGoalOrder = useCallback((order: string[]) => {
    setGoalOrderState(order);
    markSliceDirty('goalOrder');
  }, [markSliceDirty, setGoalOrderState]);

  const handleSaveBudget = useCallback((budgetData: Omit<Budget, 'id'> & { id?: string }) => {
    setBudgets(prev => upsertEntity(prev, budgetData, () => `bud-${uuidv4()}`));
  }, [setBudgets]);

  const handleDeleteBudget = useCallback((id: string) => {
    const item = budgetsRef.current.find(b => b.id === id);
    setBudgets(prev => removeEntityById(prev, id));
    if (item) {
      toast.success(`Deleted budget for "${item.categoryName}"`, {
        action: {
          label: 'Undo',
          onClick: () => {
            setBudgets(prev => prev.some(b => b.id === item.id) ? prev : [...prev, item]);
            toast.info('Restored budget');
          }
        }
      });
    }
  }, [setBudgets]);

  const handleSaveTask = useCallback((taskData: Omit<Task, 'id'> & { id?: string }) => {
    setTasks(prev => upsertEntity(prev, taskData, () => `task-${uuidv4()}`));
  }, [setTasks]);

  const handleDeleteTask = useCallback((taskId: string) => {
    const item = tasksRef.current.find(t => t.id === taskId);
    setTasks(prev => removeEntityById(prev, taskId));
    if (item) {
      toast.success(`Deleted task "${item.title}"`, {
        action: {
          label: 'Undo',
          onClick: () => {
            setTasks(prev => [...prev, item]);
            toast.info('Restored task');
          }
        }
      });
    }
  }, [setTasks]);

  const handleSaveWarrant = useCallback((warrantData: Omit<Warrant, 'id'> & { id?: string }) => {
    if (warrantData.id) {
      setWarrants(prev => prev.map(w => w.id === warrantData.id ? { ...w, ...warrantData } as Warrant : w));
    } else {
      const warrantId = `warr-${uuidv4()}`;
      setWarrants(prev => [...prev, { ...warrantData, id: warrantId } as Warrant]);
      if (warrantData.isin && !accountsRef.current.some(acc => acc.type === 'Investment' && acc.symbol?.toUpperCase() === warrantData.isin.toUpperCase())) {
        handleSaveAccount({ name: warrantData.name || 'Warrant', type: 'Investment', subType: 'Warrant', symbol: warrantData.isin.toUpperCase(), balance: 0, currency: 'EUR' });
      }
    }

  }, [handleSaveAccount, setWarrants]);

  const handleDeleteWarrant = useCallback((warrantId: string) => {
    const warrantToDelete = warrantsRef.current.find(w => w.id === warrantId);
    setWarrants(prev => prev.filter(w => w.id !== warrantId));
    if (warrantToDelete) {
      setManualWarrantPrices(prev => { const updated = { ...prev }; delete updated[warrantToDelete.isin]; return updated; });
    }
  }, [setManualWarrantPrices, setWarrants]);

  const handleManualWarrantPrice = useCallback((isin: string, priceOrEntries: number | null | { date: string, price: number }[], date?: string) => {
    if (Array.isArray(priceOrEntries)) {
      setPriceHistory((prev: Record<string, PriceHistoryEntry[]>) => {
        const historyMap = new Map<string, PriceHistoryEntry>((prev[isin] || []).map((item: PriceHistoryEntry) => [item.date, item]));
        priceOrEntries.forEach((entry: { date: string, price: number }) => historyMap.set(entry.date, entry as PriceHistoryEntry));
        const newList = Array.from(historyMap.values()).sort((a: PriceHistoryEntry, b: PriceHistoryEntry) => new Date(a.date).getTime() - new Date(b.date).getTime());
        const latest = newList.length > 0 ? newList[newList.length - 1] : null;
        setManualWarrantPrices(cp => { const np = { ...cp }; if (latest) np[isin] = latest.price; else if (newList.length === 0) delete np[isin]; return np; });
        return { ...prev, [isin]: newList };
      });
      setLastUpdated(new Date());
      return;
    }
    setPriceHistory((prev: Record<string, PriceHistoryEntry[]>) => {
      let newList = prev[isin] ? [...prev[isin]] : [];
      const targetDate = date || toLocalISOString(new Date());
      if (priceOrEntries === null) {
        newList = newList.filter((item: PriceHistoryEntry) => item.date !== targetDate);
      } else {
        const index = newList.findIndex((item: PriceHistoryEntry) => item.date === targetDate);
        if (index > -1) newList[index] = { date: targetDate, price: priceOrEntries };
        else newList.push({ date: targetDate, price: priceOrEntries });
      }
      newList.sort((a: PriceHistoryEntry, b: PriceHistoryEntry) => new Date(a.date).getTime() - new Date(b.date).getTime());
      const latest = newList.length > 0 ? newList[newList.length - 1] : null;
      setManualWarrantPrices(cp => { const np = { ...cp }; if (latest) np[isin] = latest.price; else if (priceOrEntries === null && newList.length === 0) delete np[isin]; return np; });
      return { ...prev, [isin]: newList };
    });
    setLastUpdated(new Date());
  }, [setLastUpdated, setManualWarrantPrices, setPriceHistory]);

  const handleSaveTag = useCallback((tagData: Omit<Tag, 'id'> & { id?: string }) => {
    setTags(prev => upsertEntity(prev, tagData, () => `tag-${uuidv4()}`));
  }, [setTags]);

  const handleDeleteTag = useCallback((tagId: string) => {
    setTags(prev => prev.filter(t => t.id !== tagId));
    setTransactions(prev => prev.map(tx => tx.tagIds?.includes(tagId) ? { ...tx, tagIds: tx.tagIds.filter(id => id !== tagId) } : tx));
    if (transactionsViewFilters.current.tagId === tagId) transactionsViewFilters.current.tagId = null;
  }, [setTags, setTransactions, transactionsViewFilters]);

  const handleSaveBillPayment = useCallback((billData: Omit<BillPayment, 'id'> & { id?: string }) => {
    if (billData.id?.startsWith('warrant-tax-') && !billsAndPaymentsRef.current.some(b => b.id === billData.id)) {
      const billId = billData.id;
      const todayIso = toLocalISOString(new Date());
      setWarrants(prev => applyWarrantTaxBillUpdate(prev, { ...billData, id: billId }, todayIso));
      setBillsAndPayments(prev => prev.filter(b => b.id !== billId));
      return;
    }
    setBillsAndPayments(prev => upsertEntity(prev, billData, () => `bill-${uuidv4()}`));
  }, [setBillsAndPayments, setWarrants]);

  const handleDeleteBillPayment = useCallback((billId: string) => {
    if (billId.startsWith('warrant-tax-') && !billsAndPaymentsRef.current.some(b => b.id === billId)) {
      setWarrants(prev =>
        prev.map(w => {
          if (!billId.startsWith(`warrant-tax-${w.id}-`)) return w;
          const termId = billId.slice(`warrant-tax-${w.id}-`.length);
          return { ...w, taxPayments: (w.taxPayments || []).filter(tp => tp.id !== termId) };
        })
      );
      setBillsAndPayments(prev => prev.filter(b => b.id !== billId));
      return;
    }
    setBillsAndPayments(prev => removeEntityById(prev, billId));
  }, [setBillsAndPayments, setWarrants]);

  const handleMarkBillAsPaid = useCallback((billId: string, paymentAccountId: string, paymentDate: string) => {
    if (billId.startsWith('warrant-tax-') && !billsAndPaymentsRef.current.some(b => b.id === billId)) {
      const matchedWarrant = warrantsRef.current.find(w => billId.startsWith(`warrant-tax-${w.id}-`));
      if (!matchedWarrant) return false;
      const termId = billId.slice(`warrant-tax-${matchedWarrant.id}-`.length);
      const term = (matchedWarrant.taxPayments || []).find(tp => tp.id === termId);
      if (!term || !isOpenPaymentTermStatus(term.status)) return false;
      const remaining = term.status === 'partial'
        ? safeRound(Math.max(0, term.amount - (term.paidAmount ?? 0)), 2)
        : safeRound(Math.abs(term.amount), 2);
      if (remaining <= 0.005) return false;
      const txId = `txn-${uuidv4()}`;
      const paymentAccount = accountsRef.current.find(a => a.id === paymentAccountId);
      if (paymentAccount) {
        handleSaveTransaction([{
          id: txId,
          accountId: paymentAccountId,
          date: paymentDate,
          description: `${matchedWarrant.name || matchedWarrant.isin} tax instalment`,
          amount: -remaining,
          category: 'Taxes',
          type: 'expense',
          currency: paymentAccount.currency,
        }]);
      }
      setWarrants(prev => applyWarrantTaxBillUpdate(prev, {
        id: billId,
        description: `${matchedWarrant.name || matchedWarrant.isin} tax instalment`,
        amount: -term.amount,
        type: 'payment',
        currency: paymentAccount?.currency || 'EUR',
        dueDate: term.dueDate,
        status: 'paid',
        accountId: paymentAccountId,
        resolvedDate: paymentDate,
        linkedTransactionId: term.linkedTransactionId || (paymentAccount ? txId : undefined),
        linkedTransactionIds: paymentAccount && term.linkedTransactionId ? [...billLinkIds(term).slice(1), txId] : term.linkedTransactionIds,
      }, paymentDate));
      setBillsAndPayments(prev => prev.filter(b => b.id !== billId));
      return true;
    }

    const bill = billsAndPaymentsRef.current.find(b => b.id === billId);
    if (!bill) return false;
    const accounts = accountsRef.current;
    const plan = planQuickBillPayment(bill, accounts.find(a => a.id === paymentAccountId),
      transactionsRef.current, accounts, `txn-${uuidv4()}`, paymentDate);
    if (plan.ok === false) {
      toast.error(plan.error);
      return false;
    }
    handleSaveTransaction([plan.transaction]);
    const next = billsAndPaymentsRef.current.map(item => item.id === billId ? plan.bill : item);
    billsAndPaymentsRef.current = next;
    setBillsAndPayments(next);
    return true;
  }, [handleSaveTransaction, setBillsAndPayments, setWarrants]);

  const handleSaveMembership = useCallback((membershipData: Omit<Membership, 'id'> & { id?: string }) => {
    setMemberships(prev => upsertEntity(prev, membershipData, () => `mem-${uuidv4()}`));
  }, [setMemberships]);

  const handleDeleteMembership = useCallback((membershipId: string) => {
    setMemberships(prev => removeEntityById(prev, membershipId));
  }, [setMemberships]);

  const handleSaveInvoice = useCallback((invoiceData: Omit<Invoice, 'id'> & { id?: string }) => {
    setInvoices(prev => upsertEntity(prev, invoiceData, () => `inv-${uuidv4()}`));
  }, [setInvoices]);

  const handleDeleteInvoice = useCallback((id: string) => {
    setInvoices(prev => removeEntityById(prev, id));
  }, [setInvoices]);

  const handleSavePrediction = useCallback((predictionData: Omit<Prediction, 'id'> & { id?: string }) => {
    setPredictions(prev => upsertEntity(prev, predictionData, () => `pred-${uuidv4()}`));
  }, [setPredictions]);

  const handleSaveLifeEvent = useCallback((eventData: Omit<LifeEvent, 'id'> & { id?: string }) => {
    setLifeEvents(prev => upsertEntity(prev, eventData, () => `event-${uuidv4()}`));
  }, [setLifeEvents]);

  const handleDeleteLifeEvent = useCallback((id: string) => {
    setLifeEvents(prev => removeEntityById(prev, id));
  }, [setLifeEvents]);

  const handleDeletePrediction = useCallback((id: string) => {
    setPredictions(prev => removeEntityById(prev, id));
  }, [setPredictions]);

  const handleRenameCategory = useCallback((oldName: string, newName: string) => {
    const currentPrefs = preferencesRef.current;
    const updated = renameCategoryAcrossEntities(oldName, newName, {
      transactions: transactionsRef.current,
      recurringTransactions: recurringTransactionsRef.current,
      budgets: budgetsRef.current,
      merchantRules: currentPrefs.merchantRules,
      transactionRules: currentPrefs.transactionRules,
    });
    setTransactions(updated.transactions);
    setRecurringTransactions(updated.recurringTransactions);
    setBudgets(updated.budgets);
    if (updated.merchantRules !== currentPrefs.merchantRules || updated.transactionRules !== currentPrefs.transactionRules) {
      setPreferences(prev => ({
        ...prev,
        ...(updated.merchantRules ? { merchantRules: updated.merchantRules } : {}),
        ...(updated.transactionRules ? { transactionRules: updated.transactionRules } : {}),
      }));
    }
  }, [setBudgets, setPreferences, setRecurringTransactions, setTransactions]);

  const handleDeleteCategoryCascade = useCallback((deletedCategory: Category, fallbackName: string) => {
    const currentPrefs = preferencesRef.current;
    const updated = reassignDeletedCategoryAcrossEntities(deletedCategory, fallbackName, {
      transactions: transactionsRef.current,
      recurringTransactions: recurringTransactionsRef.current,
      budgets: budgetsRef.current,
      merchantRules: currentPrefs.merchantRules,
      transactionRules: currentPrefs.transactionRules,
    });
    setTransactions(updated.transactions);
    setRecurringTransactions(updated.recurringTransactions);
    setBudgets(updated.budgets);
    if (updated.merchantRules !== currentPrefs.merchantRules || updated.transactionRules !== currentPrefs.transactionRules) {
      setPreferences(prev => ({
        ...prev,
        ...(updated.merchantRules ? { merchantRules: updated.merchantRules } : {}),
        ...(updated.transactionRules ? { transactionRules: updated.transactionRules } : {}),
      }));
    }
  }, [setBudgets, setPreferences, setRecurringTransactions, setTransactions]);

  const handlePublishImport = useCallback(async (items: any[], dataType: ImportDataType, fileName: string, originalData: Record<string, any>[], errors: Record<number, Record<string, string>>, newAccountsArg?: Account[]) => {
    const importId = `imp-${uuidv4()}`;
    let refused = false;
    if (newAccountsArg && newAccountsArg.length > 0) {
      newAccountsArg.forEach(acc => {
        const netForAccount = dataType === 'transactions'
          ? items
              .filter(t => t.accountId === acc.id)
              .reduce((sum, t) => sum + (Number(t.amount) || 0), 0)
          : 0;
        handleSaveAccount({ ...acc, balance: safeRound((acc.balance || 0) + netForAccount, 2) });
      });
    }
    if (dataType === 'accounts') { items.forEach(acc => handleSaveAccount(acc)); }
    else if (dataType === 'transactions') {
      const existingNames = new Set<string>(['Uncategorized', 'Transfer']);
      [...incomeCategoriesRef.current, ...expenseCategoriesRef.current].forEach(cat => {
        collectCategorySubtreeNames(cat).forEach(name => existingNames.add(name));
      });
      const newIncomeCats: Category[] = [];
      const newExpenseCats: Category[] = [];
      items.forEach(t => {
        const catName = (t.category || '').trim();
        if (catName && !existingNames.has(catName)) {
          existingNames.add(catName);
          const newCat: Category = {
            id: `cat-${uuidv4()}`,
            name: catName,
            color: '#6366f1',
            icon: t.type === 'income' ? 'arrow-down-left-01' : 'receipt',
            classification: t.type === 'income' ? 'income' : 'expense',
            subCategories: [],
          };
          if (t.type === 'income') newIncomeCats.push(newCat);
          else newExpenseCats.push(newCat);
        }
      });
      if (newIncomeCats.length > 0) setIncomeCategories(prev => [...prev, ...newIncomeCats]);
      if (newExpenseCats.length > 0) setExpenseCategories(prev => [...prev, ...newExpenseCats]);

      const txsWithImportId = items.map(t => ({ ...t, importId }));
      if (handleSaveTransaction(txsWithImportId, [], { autoSpareChange: true }) === false) refused = true;
    }
    setUserStats(prev => updateActivityStreak(prev, toLocalISOString(new Date())));

    const details = refused
      ? `Not imported: the ${dataType} would have broken a linked transaction.`
      : `Imported ${items.length} ${dataType}${newAccountsArg?.length ? ` and created ${newAccountsArg.length} new accounts` : ''}.`;

    setImportExportHistory(prev => [{
      id: importId,
      type: 'import',
      dataType,
      fileName,
      date: toLocalDateTimeString(new Date()),
      status: refused || Object.keys(errors).length > 0 ? 'Failed' : 'Complete',
      itemCount: refused ? 0 : items.length,
      details,
      importedData: originalData,
      errors,
    }, ...prev]);
  }, [expenseCategories, handleSaveAccount, handleSaveTransaction, incomeCategories, setExpenseCategories, setImportExportHistory, setIncomeCategories, setUserStats]);

  const handleLogExport = useCallback((dataType: ImportDataType, format: 'csv' | 'json', itemCount: number) => {
    const exportId = `exp-${uuidv4()}`;
    setImportExportHistory(prev => [{
      id: exportId,
      type: 'export',
      dataType,
      fileName: `Export (${format.toUpperCase()})`,
      date: new Date().toISOString(),
      status: 'Complete',
      itemCount,
      details: `Exported ${itemCount} items as ${format.toUpperCase()}.`
    }, ...prev]);
  }, [setImportExportHistory]);

  const handleDeleteHistoryItem = useCallback((id: string) => {
    setImportExportHistory(prev => prev.filter(item => item.id !== id));
  }, [setImportExportHistory]);

  const handleDeleteImportedTransactions = useCallback((importId: string) => {
    const { remove, kept } = importUndo(importId, transactionsRef.current);
    if (remove.length > 0) handleDeleteTransactions(remove, { resyncable: true });
    if (kept > 0) toast.info(`${kept} ${kept === 1 ? 'transaction you edited was' : 'transactions you edited were'} kept`, { description: 'Delete them yourself if they should go too.' });
  }, [handleDeleteTransactions]);

  return {
    transactionsRef,
    handleSaveAccount,
    handleToggleAccountStatus,
    handleCloseAsset,
    handleRevertAccountClosure,
    handleDeleteAccount,
    handleSaveTransaction,
    handleDeleteTransactions,
    handleSaveInvestmentTransaction,
    handleDeleteInvestmentTransaction,
    handleSaveRecurringTransaction,
    handleDeleteRecurringTransaction,
    handleSaveLoanPaymentOverrides,
    handleSaveRecurringOverride,
    handleDeleteRecurringOverride,
    handleSaveFinancialGoal,
    handleDeleteFinancialGoal,
    handleSetGoalOrder,
    handleSaveBudget,
    handleDeleteBudget,
    handleSaveTask,
    handleDeleteTask,
    handleSaveWarrant,
    handleDeleteWarrant,
    handleManualWarrantPrice,
    handleSaveTag,
    handleDeleteTag,
    handleSaveBillPayment,
    handleDeleteBillPayment,
    handleMarkBillAsPaid,
    handleSaveMembership,
    handleDeleteMembership,
    handleSaveInvoice,
    handleDeleteInvoice,
    handleSavePrediction,
    handleSaveLifeEvent,
    handleDeleteLifeEvent,
    handleDeletePrediction,
    handleRenameCategory,
    handleDeleteCategoryCascade,
    handlePublishImport,
    handleLogExport,
    handleDeleteHistoryItem,
    handleDeleteImportedTransactions,
  };
}
