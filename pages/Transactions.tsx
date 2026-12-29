import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import { toast } from 'sonner';
import { Transaction, Account, DisplayTransaction, RecurringTransaction, MerchantRule, User } from '../types';
import { parseLocalDate, getMainCurrency, missingRates } from '../utils';
import AddTransactionModal from '../components/AddTransactionModal';
import TransactionDetailModal from '../components/TransactionDetailModal';
import BulkCategorizeModal from '../components/BulkCategorizeModal';
import BulkEditTransactionsModal from '../components/BulkEditTransactionsModal';
import RecurringTransactionModal from '../components/RecurringTransactionModal';
import SplitTransactionModal from '../components/SplitTransactionModal';
import CombineTransactionsModal from '../components/CombineTransactionsModal';
import { useAccountsContext, usePreferencesContext, usePreferencesSelector, useTransactionsContext } from '../contexts/DomainProviders';
import { useCategoryContext, useScheduleContext, useTagsContext } from '../contexts/FinancialDataContext';
import { useReview } from '../contexts/ReviewContext';
import { useDebounce } from '../hooks/useDebounce';
import { buildEffectiveMerchantLogoOverrides, getAccountBrandfetchUrl, getMerchantLogoUrl, isCashAccount, normalizeMerchantKey } from '../utils/brandfetch';
import PageHeader from '../components/PageHeader';
import { Button as AriaButton } from 'react-aria-components';
import Icon from '../components/ui/Icon';
import { Button, HoldButton, IconButton, SelectionBar } from '../components/ui/Actions';
import { Badge, CountPill, ShowMore } from '../components/ui/Display';
import { Checkbox, controlStyles, TextInput } from '../components/ui/Fields';
import { Menu, type MenuAction } from '../components/ui/Menu';
import { Amount } from '../components/ui/Money';
import { Dialog, Popover } from '../components/ui/Overlays';
import { Select } from '../components/ui/Pickers';
import { EmptyState } from '../components/ui/States';
import SegmentedControl from '../components/ui/SegmentedControl';
import LedgerTable, { type LedgerSort, type TableCellFilter } from '../components/LedgerTable';
import ReviewQueue from '../components/ReviewQueue';
import TransactionScatter, { type ScatterBrush } from '../components/TransactionScatter';
import { useIsMobile } from '../hooks/useIsMobile';
import { useLocalStorage } from '../hooks/useLocalStorage';
import { setUrlTab, useUrlTab } from '../hooks/useUrlTab';
import { cn } from '../lib/utils';
import type { SortDescriptor } from 'react-aria-components';
import { formatTransactionLocation } from '../utils/locationFormat';
import {
  buildCategoryColorMap,
  buildDisplayItemsWithSubs,
  buildDisplayTransactions,
  buildLedgerTableRenderItems,
  computeLedgerSummaryTotals,
  filterAndSortScatterTransactions,
  indexDisplayTransactions,
  sortLedgerTransactions,
} from '../utils/transactionsLedgerModel';
import { useTransactionLedgerActions } from '../hooks/useTransactionLedgerActions';
import { deletionImpact } from '../utils/transactionChanges';
import { asOfAccountBalance, collectSplitParentIds, hasLedgerBalance } from '../utils/balanceEngine';
import { useTransactionFilterOptions } from '../hooks/useTransactionFilterOptions';
import { OPTIONAL_LEDGER_COLUMNS, saveLedgerView, viewFiltersFor, type LedgerView, type LedgerViewFilters } from '../utils/ledgerViews';

interface TransactionsProps {
  user?: User;
  initialAccountFilter?: string | null;
  initialTagFilter?: string | null;
  onClearInitialFilters?: () => void;
  onSyncBanks?: () => void;
  isSyncingBanks?: boolean;
}

export type TableRenderItem =
  | {
    isGroupHeader: true;
    id: string;
    date: string;
    formattedDate: string;
    count: number;
    totalEur: number;
    groupTxIds: string[];
  }
  | {
    isGroupHeader: false;
    id: string;
    tx: DisplayTransaction;
  };

const EMPTY_OBJECT = {};

const LEDGER_BATCH = 50;
const LEDGER_SORTS = [
  { id: 'date-desc', label: 'Newest first' },
  { id: 'date-asc', label: 'Oldest first' },
  { id: 'amount-desc', label: 'Largest first' },
  { id: 'amount-asc', label: 'Smallest first' },
  { id: 'merchant-asc', label: 'Merchant, A to Z' },
  { id: 'merchant-desc', label: 'Merchant, Z to A' },
  { id: 'category-asc', label: 'Category, A to Z' },
  { id: 'category-desc', label: 'Category, Z to A' },
];

function descriptorToLedgerSortToken(sd: SortDescriptor): string {
  if (sd.column === 'date') return sd.direction === 'ascending' ? 'date-asc' : 'date-desc';
  if (sd.column === 'amount') return sd.direction === 'ascending' ? 'amount-asc' : 'amount-desc';
  if (sd.column === 'description') return sd.direction === 'ascending' ? 'merchant-asc' : 'merchant-desc';
  if (sd.column === 'category') return sd.direction === 'ascending' ? 'category-asc' : 'category-desc';
  return 'date-desc';
}

function ledgerSortTokenToDescriptor(token: string): SortDescriptor {
  switch (token) {
    case 'date-asc': return { column: 'date', direction: 'ascending' };
    case 'amount-desc': return { column: 'amount', direction: 'descending' };
    case 'amount-asc': return { column: 'amount', direction: 'ascending' };
    case 'merchant-asc': return { column: 'description', direction: 'ascending' };
    case 'merchant-desc': return { column: 'description', direction: 'descending' };
    case 'category-asc': return { column: 'category', direction: 'ascending' };
    case 'category-desc': return { column: 'category', direction: 'descending' };
    case 'date-desc': default: return { column: 'date', direction: 'descending' };
  }
}

const LedgerView: React.FC<TransactionsProps> = ({ user, initialAccountFilter, initialTagFilter, onClearInitialFilters }) => {
  const review = useReview();
  const { transactions, saveTransaction, deleteTransactions } = useTransactionsContext();
  const { accounts } = useAccountsContext();
  const { incomeCategories, expenseCategories } = useCategoryContext();
  const { tags } = useTagsContext();
  const { saveRecurringTransaction } = useScheduleContext();
  const brandfetchClientId = usePreferencesSelector(p => (p.brandfetchClientId || '').trim());
  const merchantLogoOverrides = usePreferencesSelector(p => p.merchantLogoOverrides || EMPTY_OBJECT);
  const merchantRules = usePreferencesSelector(p => p.merchantRules || EMPTY_OBJECT) as Record<string, MerchantRule>;
  const showBalanceAdjustments = usePreferencesSelector(p => p.showBalanceAdjustments ?? true);
  const dateFormat = usePreferencesSelector(p => p.dateFormat);
  const appliedInitialFiltersRef = useRef<{ account: string | null; tag: string | null } | null>(null);

  const [searchTerm, setSearchTerm] = useState('');
  const debouncedSearchTerm = useDebounce(searchTerm, 300);
  const [sortDescriptor, setSortDescriptor] = useState<SortDescriptor>({
    column: 'date',
    direction: 'descending',
  });
  const sortBy = useMemo(() => descriptorToLedgerSortToken(sortDescriptor), [sortDescriptor]);
  const [typeFilter, setTypeFilter] = useState<'all' | 'income' | 'expense' | 'transfer'>('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [minAmount, setMinAmount] = useState('');
  const [maxAmount, setMaxAmount] = useState('');
  const [merchantFilter, setMerchantFilter] = useState('');

  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>([]);
  const [selectedCategoryNames, setSelectedCategoryNames] = useState<string[]>([]);
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);
  const [selectedLocations, setSelectedLocations] = useState<string[]>([]);
  const [isSelecting, setSelecting] = useState(false);

  useEffect(() => {
    const nextAccount = initialAccountFilter ?? null;
    const nextTag = initialTagFilter ?? null;
    if (!nextAccount && !nextTag) return;

    const lastApplied = appliedInitialFiltersRef.current;
    if (!lastApplied || lastApplied.account !== nextAccount || lastApplied.tag !== nextTag) {
      if (nextAccount) {
        // An id first (ACC-11, stable across renames); a name from an older link still works.
        const account = accounts.find(a => a.id === nextAccount) ?? accounts.find(a => a.name === nextAccount);
        if (account) setSelectedAccountIds([account.id]);
      }
      if (nextTag) {
        setSelectedTagIds([nextTag]);
      }
      appliedInitialFiltersRef.current = { account: nextAccount, tag: nextTag };
      onClearInitialFilters?.();
    }
  }, [accounts, initialAccountFilter, initialTagFilter, onClearInitialFilters]);

  const activeFilterCount = useMemo(() => (
    (selectedAccountIds.length > 0 ? 1 : 0) +
    (selectedCategoryNames.length > 0 ? 1 : 0) +
    (selectedTagIds.length > 0 ? 1 : 0) +
    (selectedLocations.length > 0 ? 1 : 0) +
    (typeFilter !== 'all' ? 1 : 0) +
    (startDate || endDate ? 1 : 0) +
    (minAmount || maxAmount ? 1 : 0) +
    (merchantFilter ? 1 : 0)
  ), [
    selectedAccountIds.length,
    selectedCategoryNames.length,
    selectedTagIds.length,
    selectedLocations.length,
    typeFilter,
    startDate,
    endDate,
    minAmount,
    maxAmount,
    merchantFilter,
  ]);

  const [isTransactionModalOpen, setTransactionModalOpen] = useState(false);
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null);
  const [isOverviewModalOpen, setIsOverviewModalOpen] = useState(false);
  const [overviewTransactions, setOverviewTransactions] = useState<Transaction[]>([]);
  const [duplicateData, setDuplicateData] = useState<any>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isCategorizeModalOpen, setIsCategorizeModalOpen] = useState(false);
  const [isBulkEditModalOpen, setBulkEditModalOpen] = useState(false);
  const [isSplitModalOpen, setIsSplitModalOpen] = useState(false);
  const [transactionToSplit, setTransactionToSplit] = useState<Transaction | null>(null);
  const [isCombineModalOpen, setIsCombineModalOpen] = useState(false);
  const [transactionsToCombine, setTransactionsToCombine] = useState<Transaction[]>([]);
  const [expandedParentIds, setExpandedParentIds] = useState<Set<string>>(new Set());
  const [isDeleteConfirmOpen, setIsDeleteConfirmOpen] = useState(false);
  const [isRecurringModalOpen, setIsRecurringModalOpen] = useState(false);
  const [transactionToMakeRecurring, setTransactionToMakeRecurring] = useState<(Omit<RecurringTransaction, 'id'> & { id?: string }) | null>(null);
  const isMobile = useIsMobile();
  const [density, setDensity] = useLocalStorage<'default' | 'high'>('crystal_ledger_density', 'default');

  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === 'k') {
        event.preventDefault();
        searchInputRef.current?.focus();
        return;
      }
      // AT-301: J and K move between rows, X selects the focused one; Enter opens it (it's a button).
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"], [role="listbox"]')) return;
      const rows = [...document.querySelectorAll<HTMLElement>('[data-ledger-row]')];
      if (rows.length === 0) return;
      const at = rows.findIndex(row => row === document.activeElement);
      if (event.key === 'j' || event.key === 'k') {
        event.preventDefault();
        const next = at < 0 ? 0 : Math.min(rows.length - 1, Math.max(0, at + (event.key === 'j' ? 1 : -1)));
        rows[next].focus();
        rows[next].scrollIntoView({ block: 'nearest' });
      } else if (event.key === 'x' && at >= 0) {
        event.preventDefault();
        const id = rows[at].dataset.ledgerRow!;
        setSelectedIds(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const allCategories = useMemo(() => [...incomeCategories, ...expenseCategories], [incomeCategories, expenseCategories]);
  const accountMap = useMemo(() => accounts.reduce((map, acc) => { map[acc.id] = acc; return map; }, {} as Record<string, Account>), [accounts]);
  const accountMapByName = useMemo(() => accounts.reduce((map, acc) => { map[acc.name] = acc; return map; }, {} as Record<string, Account>), [accounts]);

  const { transactionById, transactionsByTransferId, childrenByParentId } = useMemo(() => {
    const byId = new Map<string, Transaction>();
    const byTransferId = new Map<string, Transaction[]>();
    const byParentId = new Map<string, Transaction[]>();
    for (const tx of transactions) {
      byId.set(tx.id, tx);
      if (tx.transferId) {
        const list = byTransferId.get(tx.transferId);
        if (list) list.push(tx);
        else byTransferId.set(tx.transferId, [tx]);
      }
      if (tx.parentTransactionId) {
        const children = byParentId.get(tx.parentTransactionId);
        if (children) children.push(tx);
        else byParentId.set(tx.parentTransactionId, [tx]);
      }
    }
    return { transactionById: byId, transactionsByTransferId: byTransferId, childrenByParentId: byParentId };
  }, [transactions]);

  const parentCategoryByName = useMemo(() => {
    const map = new Map<string, string>();
    for (const parent of allCategories) {
      map.set(parent.name, parent.name);
      for (const sub of parent.subCategories ?? []) {
        map.set(sub.name, parent.name);
      }
    }
    return map;
  }, [allCategories]);

  const effectiveMerchantLogoOverrides = useMemo(
    () => buildEffectiveMerchantLogoOverrides(merchantLogoOverrides, merchantRules),
    [merchantLogoOverrides, merchantRules],
  );

  // Compute logo URLs lazily for the currently paginated rows only (moved below paginatedItems).

  const displayTransactions = useMemo(
    () => buildDisplayTransactions(transactions, accountMap, accounts),
    [transactions, accountMap, accounts],
  );

  const indexedTransactions = useMemo(
    () => indexDisplayTransactions(displayTransactions),
    [displayTransactions],
  );

  const scatterTransactions = useMemo(
    () => filterAndSortScatterTransactions({
      indexedTransactions,
      debouncedSearchTerm,
      merchantFilter,
      minAmount,
      maxAmount,
      selectedAccountIds,
      accountMapByName,
      typeFilter,
      startDate,
      endDate,
      selectedTagIds,
      selectedCategoryNames,
      parentCategoryByName,
      selectedLocations,
      user,
      showBalanceAdjustments,
    }),
    [
      debouncedSearchTerm, typeFilter, startDate, endDate, indexedTransactions,
      selectedAccountIds, selectedCategoryNames, selectedTagIds, selectedLocations,
      minAmount, maxAmount, parentCategoryByName, accountMapByName, merchantFilter,
      showBalanceAdjustments, user,
    ],
  );

  const [brush, setBrush] = useState<ScatterBrush | null>(null);
  const filteredTransactions = useMemo(
    () => (brush ? scatterTransactions.filter(tx => tx.date.slice(0, 10) >= brush.from && tx.date.slice(0, 10) <= brush.to) : scatterTransactions),
    [scatterTransactions, brush],
  );

  // Prune selections hidden by active filters so bulk actions only affect visible rows.
  useEffect(() => {
    setSelectedIds(prev => {
      if (prev.size === 0) return prev;
      const visible = new Set(filteredTransactions.map(tx => tx.id));
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (visible.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [filteredTransactions]);

  const categoryColors = useMemo(() => buildCategoryColorMap(allCategories), [allCategories]);

  const toggleExpandParent = useCallback((parentId: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setExpandedParentIds(prev => {
      const next = new Set(prev);
      if (next.has(parentId)) next.delete(parentId);
      else next.add(parentId);
      return next;
    });
  }, []);

  const unconvertedCurrencies = useMemo(() => missingRates(filteredTransactions.map(tx => tx.currency)), [filteredTransactions]);
  const { totalIncome, totalExpense, netFlow, topCategories, pending: pendingTotal, future: futureTotal, corrections: correctionsTotal } = useMemo(
    () => computeLedgerSummaryTotals(filteredTransactions),
    [filteredTransactions],
  );

  const resolveTransferDisplay = useCallback((tx: DisplayTransaction) => {
    if (!tx.isTransfer) {
      return { amount: tx.amount, currency: tx.currency };
    }
    const expenseAmount = tx.transferExpenseAmount ?? Math.abs(tx.amount);
    const expenseCurrency = tx.transferExpenseCurrency ?? tx.currency;
    const incomeAmount = tx.transferIncomeAmount ?? expenseAmount;
    const incomeCurrency = tx.transferIncomeCurrency ?? expenseCurrency;

    const fromAccId = tx.fromAccountId || accountMapByName[tx.fromAccountName || '']?.id;
    const toAccId = tx.toAccountId || accountMapByName[tx.toAccountName || '']?.id;
    const fromSelected = fromAccId ? selectedAccountIds.includes(fromAccId) : false;
    const toSelected = toAccId ? selectedAccountIds.includes(toAccId) : false;

    if (selectedAccountIds.length > 0) {
      if (fromSelected && !toSelected) {
        return { amount: -Math.abs(expenseAmount), currency: expenseCurrency };
      }
      if (!fromSelected && toSelected) {
        return { amount: Math.abs(incomeAmount), currency: incomeCurrency };
      }
    }

    return { amount: Math.abs(expenseAmount), currency: expenseCurrency };
  }, [accountMapByName, selectedAccountIds]);

  const {
    selectedTransactions,
    canCombine,
    canMatchTransfer,
    canSplit,
    canUnsplit,
    canUncombine,
    handleOpenCategorizeModal,
    handleOpenCombineModal,
    handleMatchAsTransfer,
    handleOpenSplitModal,
    handleSaveSplits,
    handleSaveCombine,
    handleUnsplit,
    handleUncombine,
    handleSaveBulkCategory,
    handleSaveBulkEdits,
    handleOpenDeleteModal,
    handleConfirmBulkDelete,
    selectionDeletionIds,
    handleOpenAddModal,
    handleCloseModal,
    handleDuplicate,
    handleOpenOverview,
    handleMakeRecurring,
    handleExport,
    menuFor,
  } = useTransactionLedgerActions({
    accounts,
    transactions,
    displayTransactions,
    filteredTransactions,
    allCategories,
    tags,
    selectedIds,
    setSelectedIds,
    transactionById,
    transactionsByTransferId,
    childrenByParentId,
    saveTransaction,
    deleteTransactions,
    resolveTransferDisplay,
    setExpandedParentIds,
    setIsSplitModalOpen,
    setTransactionToSplit,
    setIsCombineModalOpen,
    setTransactionsToCombine,
    setIsCategorizeModalOpen,
    setBulkEditModalOpen,
    setIsDeleteConfirmOpen,
    setEditingTransaction,
    setDuplicateData,
    setTransactionModalOpen,
    setOverviewTransactions,
    setIsOverviewModalOpen,
    setTransactionToMakeRecurring,
    setIsRecurringModalOpen,
  });

  const clearFilters = () => {
    setSearchTerm('');
    setSelectedAccountIds([]);
    setSelectedCategoryNames([]);
    setSelectedTagIds([]);
    setSelectedLocations([]);
    setTypeFilter('all');
    setStartDate('');
    setEndDate('');
    setMinAmount('');
    setMaxAmount('');
    setSortDescriptor({ column: 'date', direction: 'descending' });
    setMerchantFilter('');
  };

  const handleAccountToggle = useCallback((id: string) => {
    setSelectedAccountIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  }, []);

  const handleCategoryToggle = useCallback((name: string) => {
    setSelectedCategoryNames(prev => (prev.includes(name) ? prev.filter(x => x !== name) : [...prev, name]));
  }, []);

  const handleLocationToggle = useCallback((city: string) => {
    setSelectedLocations(prev => (prev.includes(city) ? prev.filter(c => c !== city) : [...prev, city]));
  }, []);

  const [visibleCount, setVisibleCount] = useState(LEDGER_BATCH);
  const loadMoreSentinelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setVisibleCount(LEDGER_BATCH);
  }, [debouncedSearchTerm, typeFilter, startDate, endDate, minAmount, maxAmount, merchantFilter, selectedAccountIds, selectedCategoryNames, selectedTagIds, selectedLocations]);

  const sortedTransactions = useMemo(
    () => sortLedgerTransactions(filteredTransactions, sortDescriptor, accountMap, accountMapByName, user),
    [filteredTransactions, sortDescriptor, accountMap, accountMapByName, user],
  );

  const isFilterActive = Boolean(debouncedSearchTerm || merchantFilter || minAmount || maxAmount || selectedLocations.length > 0);
  const displayItemsWithSubs = useMemo(
    () => buildDisplayItemsWithSubs(sortedTransactions, expandedParentIds, isFilterActive),
    [sortedTransactions, expandedParentIds, isFilterActive],
  );

  const paginatedItems = useMemo(() => displayItemsWithSubs.slice(0, visibleCount), [displayItemsWithSubs, visibleCount]);

  const merchantLogoUrls = useMemo(() => {
    return paginatedItems.reduce((acc, tx) => {
      const rawName = (tx.merchant && tx.merchant.toLowerCase() !== 'internal transfer' ? tx.merchant : '')
        || tx.toAccountName
        || tx.fromAccountName
        || tx.merchant
        || tx.description
        || '';
      const cleanName = rawName.replace(/^Transfer\s+(to|from)\s+/i, '').trim();
      const key = normalizeMerchantKey(cleanName);
      if (!key || acc[key]) return acc;
      const url = getMerchantLogoUrl(cleanName, brandfetchClientId, effectiveMerchantLogoOverrides, { fallback: 'lettermark', type: 'icon', width: 96, height: 96 });
      if (url) acc[key] = url;
      return acc;
    }, {} as Record<string, string>);
  }, [brandfetchClientId, effectiveMerchantLogoOverrides, paginatedItems]);

  useEffect(() => {
    const sentinel = loadMoreSentinelRef.current;
    if (!sentinel || visibleCount >= displayItemsWithSubs.length || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      entries => {
        if (entries[0]?.isIntersecting) {
          setVisibleCount(count => Math.min(displayItemsWithSubs.length, count + LEDGER_BATCH));
        }
      },
      { rootMargin: '320px 0px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [visibleCount, displayItemsWithSubs.length]);

  const tableRenderItems = useMemo(
    () => buildLedgerTableRenderItems(paginatedItems, selectedAccountIds, resolveTransferDisplay, dateFormat),
    [paginatedItems, selectedAccountIds, resolveTransferDisplay, dateFormat],
  );

  const handleHeaderSort = useCallback((column: string) => {
    setSortDescriptor(prev => {
      const isSameCol = prev.column === column;
      if (column === 'amount') {
        if (!isSameCol) return { column: 'amount', direction: 'descending' };
        if (prev.direction === 'descending') return { column: 'amount', direction: 'ascending' };
        return { column: 'date', direction: 'descending' };
      }
      if (!isSameCol) return { column, direction: 'ascending' };
      if (prev.direction === 'ascending') return { column, direction: 'descending' };
      return { column: 'date', direction: 'descending' };
    });
  }, []);

  const handleSortBySelect = useCallback((newSortBy: string) => {
    setSortDescriptor(ledgerSortTokenToDescriptor(newSortBy));
  }, []);

  const toggleOne = (id: string) => setSelectedIds(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });

  const toggleGroup = (ids: string[]) => setSelectedIds(prev => {
    const next = new Set(prev);
    const isAll = ids.every(id => prev.has(id));
    ids.forEach(id => { if (isAll) next.delete(id); else next.add(id); });
    return next;
  });

  const accountOf = useCallback((tx: DisplayTransaction) => {
    if (tx.isTransfer) {
      const fromAcc = (tx.fromAccountId ? accountMap[tx.fromAccountId] : undefined) || (tx.fromAccountName ? accountMapByName[tx.fromAccountName] : undefined);
      const toAcc = (tx.toAccountId ? accountMap[tx.toAccountId] : undefined) || (tx.toAccountName ? accountMapByName[tx.toAccountName] : undefined);
      const fromName = fromAcc?.name || tx.fromAccountName || 'Unknown';
      const toName = toAcc?.name || tx.toAccountName || '?';
      const logoUrl = fromAcc?.imageUrl
        || (fromAcc ? getAccountBrandfetchUrl(fromAcc, brandfetchClientId, effectiveMerchantLogoOverrides) : null)
        || (fromAcc?.financialInstitution ? getMerchantLogoUrl(fromAcc.financialInstitution, brandfetchClientId, effectiveMerchantLogoOverrides) : null);
      return {
        name: `${fromName} → ${toName}`,
        detail: tx.transferLabel ? tx.transferLabel : fromAcc?.type ? `Transfer • ${fromAcc.type}` : 'Transfer',
        logoUrl: logoUrl ?? null,
        isTransfer: true,
        account: fromAcc || toAcc,
      };
    }

    const account = accountMap[tx.accountId] || accountMapByName[tx.accountName || ''];
    const isCash = isCashAccount(account);
    const logoUrl = !isCash ? (account?.imageUrl
      || (account ? getAccountBrandfetchUrl(account, brandfetchClientId, effectiveMerchantLogoOverrides) : null)
      || (account?.financialInstitution ? getMerchantLogoUrl(account.financialInstitution, brandfetchClientId, effectiveMerchantLogoOverrides) : null)) : null;

    return {
      name: account?.name || tx.accountName || 'Unknown',
      detail: account ? (account.last4 ? `•••• ${account.last4}` : account.type) : undefined,
      logoUrl: logoUrl ?? null,
      isTransfer: false,
      account,
    };
  }, [accountMap, accountMapByName, brandfetchClientId, effectiveMerchantLogoOverrides]);

  const filtersFor = useCallback((tx: DisplayTransaction): TableCellFilter[] => {
    const filters: TableCellFilter[] = [];
    if (tx.isTransfer) {
      const fromAcc = (tx.fromAccountId ? accountMap[tx.fromAccountId] : undefined) || (tx.fromAccountName ? accountMapByName[tx.fromAccountName] : undefined);
      if (fromAcc || tx.fromAccountName) {
        const accId = fromAcc?.id || tx.fromAccountName!;
        const isActive = fromAcc ? selectedAccountIds.includes(fromAcc.id) : false;
        filters.push({ kind: 'account', value: accId, label: fromAcc?.name || tx.fromAccountName!, icon: 'bank', isActive });
      }
      const toAcc = (tx.toAccountId ? accountMap[tx.toAccountId] : undefined) || (tx.toAccountName ? accountMapByName[tx.toAccountName] : undefined);
      if ((toAcc || tx.toAccountName) && toAcc?.id !== fromAcc?.id) {
        const accId = toAcc?.id || tx.toAccountName!;
        const isActive = toAcc ? selectedAccountIds.includes(toAcc.id) : false;
        filters.push({ kind: 'account', value: accId, label: toAcc?.name || tx.toAccountName!, icon: 'bank', isActive });
      }
    } else {
      const acc = accountMap[tx.accountId] || accountMapByName[tx.accountName || ''];
      const accName = acc?.name || tx.accountName;
      if (accName) {
        const accId = acc?.id || accName;
        const isActive = acc ? selectedAccountIds.includes(acc.id) : false;
        filters.push({ kind: 'account', value: accId, label: accName, icon: 'bank', isActive });
      }
    }

    if (!tx.isTransfer && tx.category && !/^uncategori[sz]ed$/i.test(tx.category)) {
      const isActive = selectedCategoryNames.includes(tx.category);
      filters.push({ kind: 'category', value: tx.category, label: tx.category, icon: 'pie-chart-01', isActive });
    }

    if (tx.merchant && tx.merchant.trim()) {
      const isActive = merchantFilter.trim().toLowerCase() === tx.merchant.trim().toLowerCase();
      filters.push({ kind: 'merchant', value: tx.merchant.trim(), label: tx.merchant.trim(), icon: 'store-01', isActive });
    }

    const loc = formatTransactionLocation(tx, user);
    if (loc.hasLocation && loc.city) {
      const isActive = selectedLocations.includes(loc.city);
      filters.push({ kind: 'location', value: loc.city, label: loc.city, icon: 'location-01', isActive });
    }

    return filters;
  }, [accountMap, accountMapByName, merchantFilter, selectedAccountIds, selectedCategoryNames, selectedLocations, user]);

  const handleFilterTo = useCallback((filter: TableCellFilter) => {
    switch (filter.kind) {
      case 'account':
        handleAccountToggle(filter.value);
        break;
      case 'category':
        handleCategoryToggle(filter.value);
        break;
      case 'merchant':
        setMerchantFilter(prev => (prev.trim().toLowerCase() === filter.value.toLowerCase() ? '' : filter.value));
        break;
      case 'location':
        handleLocationToggle(filter.value);
        break;
    }
  }, [handleAccountToggle, handleCategoryToggle, handleLocationToggle]);

  const locationOf = (tx: DisplayTransaction) => {
    const location = formatTransactionLocation(tx, user);
    return location.hasLocation && location.city ? `${location.flag} ${location.city}` : null;
  };

  const logoOf = (tx: DisplayTransaction) => {
    const rawName = (tx.merchant && tx.merchant.toLowerCase() !== 'internal transfer' ? tx.merchant : '')
      || tx.toAccountName
      || tx.fromAccountName
      || tx.merchant
      || tx.description
      || '';
    const cleanName = rawName.replace(/^Transfer\s+(to|from)\s+/i, '').trim();
    const key = normalizeMerchantKey(cleanName);
    if (key && merchantLogoUrls[key]) return merchantLogoUrls[key];
    if (key) {
      const directUrl = getMerchantLogoUrl(cleanName, brandfetchClientId, effectiveMerchantLogoOverrides, { fallback: 'lettermark', type: 'icon', width: 96, height: 96 });
      if (directUrl) return directUrl;
    }
    if (tx.isTransfer) {
      const fromAcc = tx.fromAccountName ? accountMapByName[tx.fromAccountName] : undefined;
      const toAcc = tx.toAccountName ? accountMapByName[tx.toAccountName] : undefined;
      const targetAcc = tx.type === 'expense' ? (toAcc || fromAcc) : (fromAcc || toAcc);
      const logoUrl = targetAcc?.imageUrl
        || (targetAcc ? getAccountBrandfetchUrl(targetAcc, brandfetchClientId, effectiveMerchantLogoOverrides) : null)
        || (targetAcc?.financialInstitution ? getMerchantLogoUrl(targetAcc.financialInstitution, brandfetchClientId, effectiveMerchantLogoOverrides) : null);
      if (logoUrl) return logoUrl;
    }
    return null;
  };

  const money = (value: number, tone: 'flow' | 'plain' = 'plain') => <Amount value={value} currency={getMainCurrency()} tone={tone} />;

  const { columnFilters, filterSections } = useTransactionFilterOptions({
    accounts,
    transactions,
    expenseCategories,
    incomeCategories,
    tags,
    user,
    brandfetchClientId,
    effectiveMerchantLogoOverrides,
    searchTerm,
    setSearchTerm,
    merchantFilter,
    setMerchantFilter,
    selectedAccountIds,
    setSelectedAccountIds,
    selectedCategoryNames,
    setSelectedCategoryNames,
    selectedLocations,
    setSelectedLocations,
    selectedTagIds,
    setSelectedTagIds,
    typeFilter,
    setTypeFilter,
    minAmount,
    setMinAmount,
    maxAmount,
    setMaxAmount,
    startDate,
    setStartDate,
    endDate,
    setEndDate,
  });

  const search = (
    <div className="relative min-w-0 flex-1 md:max-w-xs">
      <Icon name="search" size={20} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
      <input
        ref={searchInputRef}
        type="search"
        inputMode="search"
        enterKeyHint="search"
        aria-label="Search transactions"
        placeholder="Search"
        value={searchTerm}
        onChange={e => setSearchTerm(e.target.value)}
        className={cn(controlStyles, 'h-10 pl-10 pr-3 text-[.9375rem] max-md:h-12 max-md:text-base [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden')}
      />
    </div>
  );

  const filterChip = (label: string, count: number) => (
    <AriaButton className={cn('inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-[.8125rem] font-bold text-ink pointer-coarse:h-11 max-md:h-11', count ? 'border-primary bg-primary-soft' : 'border-line-strong bg-surface hover:bg-inset')}>
      {label}
      {count > 0 && <CountPill count={count} />}
    </AriaButton>
  );

  // AT-301: saved views (preferences, every device) and hidden columns (this device, like density).
  const { setPreferences } = usePreferencesContext();
  const ledgerViews = usePreferencesSelector(p => p.ledgerViews) ?? [];
  const [isViewsOpen, setViewsOpen] = useState(false);
  const [viewName, setViewName] = useState('');
  const [hiddenColumnList, setHiddenColumnList] = useLocalStorage<string[]>('crystal_ledger_hidden_columns', []);
  const hiddenColumns = useMemo(() => new Set(hiddenColumnList), [hiddenColumnList]);
  const currentFilters: LedgerViewFilters = {
    search: searchTerm, type: typeFilter, startDate, endDate, minAmount, maxAmount, merchant: merchantFilter,
    accountIds: selectedAccountIds, categoryNames: selectedCategoryNames, tagIds: selectedTagIds, locations: selectedLocations,
  };
  const applyView = (view: LedgerView) => {
    const f = viewFiltersFor(view, { accountIds: accounts.map(a => a.id), tagIds: tags.map(t => t.id) });
    setSearchTerm(f.search); setTypeFilter(f.type); setStartDate(f.startDate); setEndDate(f.endDate);
    setMinAmount(f.minAmount); setMaxAmount(f.maxAmount); setMerchantFilter(f.merchant);
    setSelectedAccountIds(f.accountIds); setSelectedCategoryNames(f.categoryNames); setSelectedTagIds(f.tagIds); setSelectedLocations(f.locations);
  };
  const saveView = () => {
    if (!viewName.trim()) return;
    setPreferences(prev => ({ ...prev, ledgerViews: saveLedgerView(prev.ledgerViews, viewName, currentFilters, `view-${Date.now().toString(36)}`) }));
    setViewName('');
  };
  const removeView = (id: string) => setPreferences(prev => ({ ...prev, ledgerViews: (prev.ledgerViews ?? []).filter(view => view.id !== id) }));
  const viewsMenu = (
    <Menu
      title="Views"
      trigger={filterChip('Views', 0)}
      items={[
        ...ledgerViews.map(view => ({ id: view.id, label: view.name, icon: 'filter', onAction: () => applyView(view) })),
        { id: 'manage', label: 'Save or remove views…', icon: 'add-01', startsGroup: ledgerViews.length > 0, onAction: () => setViewsOpen(true) },
      ]}
    />
  );
  const columnsPicker = (
    <Popover title="Columns" trigger={filterChip('Columns', hiddenColumns.size)}>
      <div className="space-y-2">
        {OPTIONAL_LEDGER_COLUMNS.map(column => (
          <Checkbox key={column.id} isSelected={!hiddenColumns.has(column.id)} onChange={on => setHiddenColumnList(on ? hiddenColumnList.filter(id => id !== column.id) : [...hiddenColumnList, column.id])}>
            {column.label}
          </Checkbox>
        ))}
      </div>
    </Popover>
  );


  const selectionMore: MenuAction[] = [
    { id: 'match-transfer', label: 'Match as transfer', icon: 'arrow-data-transfer-horizontal', isDisabled: !canMatchTransfer, onAction: handleMatchAsTransfer },
    { id: 'combine', label: 'Combine', icon: 'git-merge', isDisabled: !canCombine, onAction: handleOpenCombineModal },
    { id: 'split', label: 'Split', icon: 'split', isDisabled: !canSplit, onAction: handleOpenSplitModal },
    { id: 'unsplit', label: 'Unsplit', icon: 'git-merge', isDisabled: !canUnsplit, onAction: () => handleUnsplit() },
    { id: 'uncombine', label: 'Uncombine', icon: 'split', isDisabled: !canUncombine, onAction: () => handleUncombine() },
    { id: 'recurring', label: 'Make recurring', icon: 'repeat-one-01', isDisabled: selectedIds.size !== 1, onAction: () => handleMakeRecurring() },
    ...(isMobile ? [{ id: 'delete', label: 'Delete', icon: 'delete-02', isDestructive: true, startsGroup: true, onAction: handleOpenDeleteModal }] : []),
  ];
  // AT-307: with one cash, card or loan account shown, each day ends with that account's balance. It comes from every
  // transaction on the account, so search and other filters never change it.
  const singleAccount = selectedAccountIds.length === 1 ? accountMap[selectedAccountIds[0]] : undefined;
  const splitParentIds = useMemo(() => collectSplitParentIds(transactions), [transactions]);
  const closingBalanceOf = useMemo(() => {
    if (!singleAccount || !hasLedgerBalance(singleAccount)) return undefined;
    const cache = new Map<string, number>();
    return (date: string) => {
      if (!cache.has(date)) cache.set(date, asOfAccountBalance(singleAccount, transactions, date.slice(0, 10), undefined, splitParentIds));
      return { amount: cache.get(date)!, currency: singleAccount.currency };
    };
  }, [singleAccount, transactions, splitParentIds]);

  // AT-303: what the delete would do to each balance, from the same plan the save uses.
  const deleteImpact = useMemo(
    () => isDeleteConfirmOpen ? deletionImpact(transactions, selectionDeletionIds(), accounts) : undefined,
    [isDeleteConfirmOpen, transactions, selectionDeletionIds, accounts],
  );
  const deleteLabel = `Delete ${selectedIds.size} ${selectedIds.size === 1 ? 'transaction' : 'transactions'}`;
  const clearSelection = () => { setSelectedIds(new Set()); setSelecting(false); };

  const summary = (
    <aside aria-label="This view at a glance" className="flex flex-col justify-between space-y-4 rounded-[var(--radius-xl)] surface-card p-5 h-full">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="type-card-title text-ink">{brush ? 'Picked days' : 'This view'}</h2>
          {brush && (
            <button type="button" onClick={() => setBrush(null)} className="type-caption inline-flex items-center gap-1.5 rounded-full bg-amber-soft px-2.5 py-1 text-ink hover:bg-inset focus-visible:outline-2 focus-visible:outline-[var(--focus)]" aria-label="Clear the picked days">
              {brush.from === brush.to ? parseLocalDate(brush.from).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : `${parseLocalDate(brush.from).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} – ${parseLocalDate(brush.to).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`}
              <Icon name="close" size={12} />
            </button>
          )}
        </div>
        <dl className="space-y-2">
          <div className="flex justify-between gap-3"><dt className="type-body text-muted">Transactions</dt><dd className="type-figure-row text-ink">{filteredTransactions.length.toLocaleString()}</dd></div>
          <div className="flex justify-between gap-3"><dt className="type-body text-muted">Income</dt><dd className="type-figure-row text-ink">{money(totalIncome, 'flow')}</dd></div>
          <div className="flex justify-between gap-3"><dt className="type-body text-muted">Spending</dt><dd className="type-figure-row text-ink">{money(-Math.abs(totalExpense))}</dd></div>
          <div className="flex justify-between gap-3 border-t border-line pt-2"><dt className="type-body-strong text-ink">Net</dt><dd className="type-figure-row text-ink">{money(netFlow, 'flow')}</dd></div>
          {pendingTotal !== 0 && <div className="flex justify-between gap-3"><dt className="type-body text-muted">Pending, not booked yet</dt><dd className="type-figure-row text-muted">{money(pendingTotal, 'flow')}</dd></div>}
          {futureTotal !== 0 && <div className="flex justify-between gap-3"><dt className="type-body text-muted">Dated ahead</dt><dd className="type-figure-row text-muted">{money(futureTotal, 'flow')}</dd></div>}
          {unconvertedCurrencies.length > 0 && <p className="type-caption text-muted">Not in these totals: {unconvertedCurrencies.join(', ')} amounts, no exchange rate.</p>}
          {correctionsTotal !== 0 && <div className="flex justify-between gap-3"><dt className="type-body text-muted">Balance corrections</dt><dd className="type-figure-row text-muted">{money(correctionsTotal, 'flow')}</dd></div>}
        </dl>
      </div>
      {topCategories.length > 0 && (
        <div className="border-t border-line pt-3">
          <h3 className="type-label mb-1.5 text-muted">Most spent on</h3>
          <ul className="space-y-1">
            {topCategories.map(([name, value]) => (
              <li key={name} className="type-body flex justify-between gap-3 text-ink">
                <span className="min-w-0 truncate">{name}</span>
                <span className="type-figure-row shrink-0">{money(value)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </aside>
  );

  return (
    <div className="space-y-4">
      {(() => {
        const strongTransfers = review.transfers.filter(item => item.matchScore >= 85);
        if (strongTransfers.length === 0) return null;
        const top = strongTransfers[0];
        const fromName = accountMap[top.expenseTx.accountId]?.name || 'Account';
        const toName = accountMap[top.incomeTx.accountId]?.name || 'Account';
        return (
          <div
            role="status"
            aria-label="Possible transfer matches"
            className="surface-card flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-lg)] border border-primary/25 bg-primary-soft/45 px-4 py-2.5"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <Icon name="arrow-data-transfer-horizontal" size={18} className="shrink-0 text-primary" />
              <p className="type-body min-w-0 truncate text-ink">
                <strong className="font-semibold">
                  {strongTransfers.length === 1 ? 'Possible transfer:' : `${strongTransfers.length} possible transfers:`}
                </strong>{' '}
                {fromName} → {toName} (<Amount value={Math.abs(top.expenseTx.amount)} currency={top.expenseTx.currency} />)
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <Button
                size="sm"
                variant="primary"
                onPress={() => {
                  const undo = review.confirmTransfer(top);
                  toast.success(`Merged ${fromName} → ${toName} as transfer`, { action: { label: 'Undo', onClick: undo } });
                }}
              >
                Merge
              </Button>
              <Button size="sm" variant="ghost" onPress={() => review.dismissTransfer(top)}>
                Dismiss
              </Button>
              {strongTransfers.length > 1 && (
                <Button size="sm" variant="secondary" onPress={() => setUrlTab('review')}>
                  Review all
                </Button>
              )}
            </div>
          </div>
        );
      })()}
      {isTransactionModalOpen && (
        <AddTransactionModal
          onClose={handleCloseModal}
          onSave={(toSave, toDelete) => { saveTransaction(toSave, toDelete); handleCloseModal(); }}
          accounts={accounts}
          incomeCategories={incomeCategories}
          expenseCategories={expenseCategories}
          transactionToEdit={editingTransaction}
          transactions={transactions}
          tags={tags}
          userProfile={user}
          {...duplicateData}
        />
      )}
      <TransactionDetailModal
        isOpen={isOverviewModalOpen}
        onClose={() => setIsOverviewModalOpen(false)}
        transactions={overviewTransactions}
        accounts={accounts}
        tags={tags}
        onEdit={tx => { setIsOverviewModalOpen(false); setEditingTransaction(tx); setTransactionModalOpen(true); }}
        onDelete={ids => {
          setIsOverviewModalOpen(false);
          const allIds = new Set(ids);
          ids.forEach(id => {
            (childrenByParentId.get(id) ?? []).forEach(child => allIds.add(child.id));
          });
          deleteTransactions(Array.from(allIds));
        }}
        onDuplicate={tx => {
          setIsOverviewModalOpen(false);
          handleDuplicate(tx as unknown as DisplayTransaction);
        }}
        onMakeRecurring={tx => {
          setIsOverviewModalOpen(false);
          handleMakeRecurring(tx as unknown as DisplayTransaction);
        }}
        onSplit={tx => {
          setIsOverviewModalOpen(false);
          setTransactionToSplit(tx);
          setIsSplitModalOpen(true);
        }}
        onRecategorize={(tx, cat) => {
          saveTransaction([{ ...tx, category: cat }], []);
        }}
        onRemoveLocation={tx => {
          saveTransaction([{
            ...tx,
            latitude: undefined,
            longitude: undefined,
            address: undefined,
            placeName: undefined,
            locationLabel: undefined,
            city: undefined,
            country: undefined,
          }], []);
        }}
      />
      {isRecurringModalOpen && saveRecurringTransaction && (
        <RecurringTransactionModal
          onClose={() => setIsRecurringModalOpen(false)}
          onSave={data => { saveRecurringTransaction(data); setIsRecurringModalOpen(false); setSelectedIds(new Set()); }}
          accounts={accounts}
          incomeCategories={incomeCategories}
          expenseCategories={expenseCategories}
          recurringTransactionToEdit={transactionToMakeRecurring}
        />
      )}
      {isCategorizeModalOpen && <BulkCategorizeModal onClose={() => setIsCategorizeModalOpen(false)} onSave={handleSaveBulkCategory} incomeCategories={incomeCategories} expenseCategories={expenseCategories} />}
      {isSplitModalOpen && transactionToSplit && <SplitTransactionModal onClose={() => { setIsSplitModalOpen(false); setTransactionToSplit(null); }} onSave={handleSaveSplits} transaction={transactionToSplit} incomeCategories={incomeCategories} expenseCategories={expenseCategories} />}
      {isCombineModalOpen && <CombineTransactionsModal onClose={() => { setIsCombineModalOpen(false); setTransactionsToCombine([]); }} onSave={handleSaveCombine} transactionsToCombine={transactionsToCombine} incomeCategories={incomeCategories} expenseCategories={expenseCategories} accounts={accounts} />}
      {isBulkEditModalOpen && <BulkEditTransactionsModal onClose={() => setBulkEditModalOpen(false)} onSave={handleSaveBulkEdits} transactionsToEdit={selectedTransactions} allTransactions={transactions} accounts={accounts} incomeCategories={incomeCategories} expenseCategories={expenseCategories} tags={tags} />}
      <Dialog isOpen={isViewsOpen} onClose={() => setViewsOpen(false)} title="Views" description="A view keeps the Ledger's filters under a name, on all your devices.">
        <form className="space-y-3" onSubmit={e => { e.preventDefault(); saveView(); }}>
          <TextInput label="Save the current filters as" placeholder="For example: Groceries this year" value={viewName} onChange={setViewName} />
          <Button type="submit" isDisabled={!viewName.trim()}>Save view</Button>
        </form>
        {ledgerViews.length > 0 && (
          <ul className="mt-5 divide-y divide-line">
            {ledgerViews.map(view => (
              <li key={view.id} className="flex items-center justify-between gap-3 py-2">
                <span className="type-body truncate text-ink">{view.name}</span>
                <Button variant="ghost" size="sm" onPress={() => removeView(view.id)}>Remove</Button>
              </li>
            ))}
          </ul>
        )}
      </Dialog>
      <Dialog isOpen={isDeleteConfirmOpen} onClose={() => setIsDeleteConfirmOpen(false)} title={`${deleteLabel}?`} description="You can undo this right after.">
        {deleteImpact && (
          <div className="mb-4 space-y-2">
            {deleteImpact.ids.length > selectedIds.size && (
              <p className="type-caption text-muted">This removes {deleteImpact.ids.length} entries: the other side of each transfer and the parts of each split go too.</p>
            )}
            {Object.keys(deleteImpact.balanceChanges).length > 0 && (
              <>
                <p className="type-label text-ink">Balance change</p>
                <ul className="divide-y divide-line">
                  {Object.entries(deleteImpact.balanceChanges).map(([accountId, change]) => (
                    <li key={accountId} className="flex items-center justify-between gap-3 py-1.5">
                      <span className="type-body truncate text-ink">{accountMap[accountId]?.name ?? 'Account'}</span>
                      <Amount value={change} currency={accountMap[accountId]?.currency ?? 'EUR'} tone="flow" className="type-figure-row" />
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
        <HoldButton block label={deleteLabel} onConfirm={handleConfirmBulkDelete} />
      </Dialog>

      {isMobile ? (
        <>
          <div className="flex items-center justify-between gap-3">
            <h1 className="text-[1.875rem] font-extrabold leading-[2.2rem] tracking-[-0.02em] text-ink">Activity</h1>
            {isSelecting
              ? <Button variant="ghost" onPress={clearSelection}>Done</Button>
              : <Button variant="ghost" onPress={() => setSelecting(true)}>Select</Button>}
          </div>
          <div className="flex items-center gap-2">
            {search}
            {viewsMenu}
            <Popover title="Filters" trigger={filterChip('Filter', activeFilterCount)}>
              <div className="space-y-5">
                {filterSections.map(section => (
                  <section key={section.id}>
                    {section.id !== 'type' && section.id !== 'merchant' && <h3 className="type-label mb-1.5 text-ink">{section.label}</h3>}
                    {section.content}
                  </section>
                ))}
                <Select label="Sort by" options={LEDGER_SORTS} value={sortBy} onChange={handleSortBySelect} />
                {activeFilterCount > 0 && <Button variant="ghost" block onPress={clearFilters}>Clear filters</Button>}
              </div>
            </Popover>
          </div>
          <div className="inline-flex max-w-full flex-wrap items-center gap-x-2 gap-y-0.5 rounded-full bg-inset px-3 py-1.5 text-[0.75rem] font-semibold tabular-nums text-muted">
            <span className="text-ink">{filteredTransactions.length} shown</span>
            <span aria-hidden="true">·</span>
            <span>In {money(totalIncome, 'flow')}</span>
            <span aria-hidden="true">·</span>
            <span>Out {money(-Math.abs(totalExpense))}</span>
          </div>
        </>
      ) : (
        <>
          <PageHeader
            title="Transactions"
            stats={[
              { label: 'Transactions shown', icon: 'logs', value: filteredTransactions.length },
              { label: 'Money in', icon: 'arrow-down-left-01', value: totalIncome, format: 'money' },
              { label: 'Money out', icon: 'arrow-up-right-01', value: totalExpense, format: 'money' },
            ]}
            actions={
              <>
                <Menu
                  title="Export"
                  trigger={<Button variant="secondary" icon="download-04">Export</Button>}
                  items={[
                    { id: 'visible', label: `Rows shown (${filteredTransactions.length})`, icon: 'filter', onAction: () => handleExport(filteredTransactions, 'visible') },
                    ...(selectedIds.size > 0 ? [{ id: 'selected', label: `Selected rows (${selectedIds.size})`, icon: 'tick-02', onAction: () => handleExport(displayTransactions.filter(tx => selectedIds.has(tx.id)), 'selected') }] : []),
                    { id: 'all', label: `All transactions (${displayTransactions.length})`, icon: 'download-04', onAction: () => handleExport(displayTransactions, 'all') },
                  ]}
                />
                <Button icon="add-01" onPress={handleOpenAddModal}>Add transaction</Button>
              </>
            }
          />
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_280px] xl:grid-cols-[minmax(0,1fr)_300px]">
            <TransactionScatter transactions={scatterTransactions} onOpen={handleOpenOverview} categoryColors={categoryColors} brush={brush} onBrushChange={setBrush} hasDateFilter={!!(startDate || endDate)} />
            {summary}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {search}
            {filterSections.map(section => (
              <Popover key={section.id} title={section.label} trigger={filterChip(section.label, section.count)}>
                {section.content}
              </Popover>
            ))}
            {activeFilterCount > 0 && <Button variant="ghost" size="sm" onPress={clearFilters}>Clear</Button>}
            {viewsMenu}
            <div className="ml-auto flex items-center gap-2">
              {columnsPicker}
              <SegmentedControl items={[{ id: 'default', label: 'Comfortable' }, { id: 'high', label: 'Compact' }]} activeId={density} onChange={id => setDensity(id as typeof density)} />
            </div>
          </div>
        </>
      )}

      <div className="w-full min-w-0 space-y-3">
        {review.newlySynced.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-xl)] border border-line bg-blue-soft px-4 py-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <Badge tone="blue" icon="bank">{review.newlySynced.length} new</Badge>
              <p className="type-body text-ink">
                <span className="font-semibold">{review.newlySynced.length}</span> newly synced {review.newlySynced.length === 1 ? 'transaction' : 'transactions'} waiting for review
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="ghost" onPress={review.markAllReviewed}>
                Mark all reviewed
              </Button>
              <Button size="sm" variant="secondary" icon="arrow-right-01" onPress={() => review.setSyncReviewOpen(true)}>
                Review newly synced
              </Button>
            </div>
          </div>
        )}
        {tableRenderItems.length > 0 ? (
          <LedgerTable
            items={tableRenderItems}
            isPhone={isMobile}
            isCompact={density === 'high'}
            selectedIds={selectedIds}
            isSelecting={isSelecting || selectedIds.size > 0}
            sort={sortDescriptor as LedgerSort}
            onSort={handleHeaderSort}
            onToggle={toggleOne}
            onToggleGroup={toggleGroup}
            onOpen={handleOpenOverview}
            onCategorise={tx => { setSelectedIds(new Set([tx.id])); setIsCategorizeModalOpen(true); }}
            onExpand={id => toggleExpandParent(id)}
            onStartSelecting={id => { setSelecting(true); toggleOne(id); }}
            amountOf={resolveTransferDisplay}
            accountOf={accountOf}
            locationOf={locationOf}
            logoOf={logoOf}
            menuFor={menuFor}
            filtersFor={filtersFor}
            onFilterTo={handleFilterTo}
            columnFilters={columnFilters}
            categories={allCategories}
            tags={tags}
            closingBalanceOf={closingBalanceOf}
            hiddenColumns={hiddenColumns}
          />
        ) : (
          <EmptyState
            icon="search-01"
            title={transactions.length ? 'Nothing matches' : 'No transactions yet'}
            description={transactions.length ? 'Try fewer filters.' : 'Add one, or connect a bank in Settings.'}
            actionLabel={transactions.length ? 'Clear filters' : 'Add transaction'}
            onAction={transactions.length ? clearFilters : handleOpenAddModal}
          />
        )}
        <div ref={loadMoreSentinelRef} aria-hidden="true" className="h-px w-full" />
        <ShowMore remaining={displayItemsWithSubs.length - visibleCount} onPress={() => setVisibleCount(count => count + LEDGER_BATCH)} />
      </div>

      {selectedIds.size > 0 && !isCategorizeModalOpen && (
        <SelectionBar count={selectedIds.size} onClear={clearSelection}>
          {canMatchTransfer && (
            <Button size="sm" variant="ghost" onPress={handleMatchAsTransfer}>Match as transfer</Button>
          )}
          <Button size="sm" variant="ghost" onPress={handleOpenCategorizeModal}>Categorise</Button>
          <Button size="sm" variant="ghost" onPress={() => setBulkEditModalOpen(true)}>Edit</Button>
          <Menu title="More actions" placement="top" trigger={<IconButton icon="more-horizontal" label="More actions" />} items={selectionMore} />
          {!isMobile && <Button size="sm" variant="ghost" icon="delete" onPress={handleOpenDeleteModal}>Delete</Button>}
        </SelectionBar>
      )}
    </div>
  );
};

const Transactions: React.FC<TransactionsProps> = props => {
  const urlTab = useUrlTab();

  if (urlTab === 'review') {
    return <ReviewQueue />;
  }

  return <LedgerView {...props} />;
};

export default Transactions;
