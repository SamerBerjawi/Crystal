import { useLocalDay } from '../hooks/useLocalDay';
import { actualAnalyticsTransactions, economicLoanTransactions } from '../utils/balanceEngine';
import React, { useMemo, useState, useCallback, useEffect, Suspense } from 'react';
import { Page, User, Transaction, Account, Category, CategorySpending, Widget, WidgetConfig, DashboardCustomTemplate, DisplayTransaction, FinancialGoal, RecurringTransaction, BillPayment, RecurringTransactionOverride, LoanPaymentOverrides, Task, ForecastDuration, Currency, LifeEvent, InvestmentTransaction, PriceHistoryEntry, WatchlistItemKind } from '../types';
import PageHeader from '../components/PageHeader';
import { liveSeries } from '../utils/scheduleModel';
import { formatCurrency, convertCurrency, convertToMain, generateSyntheticLoanPayments, generateSyntheticCreditCardPayments, parseLocalDate, generateSyntheticPropertyTransactions, toLocalISOString, calculateAccountTotals, safeRound, getMainCurrency } from '../utils';
import AddTransactionModal from '../components/AddTransactionModal';
import { DURATION_OPTIONS } from '../constants';
import TransactionDetailModal from '../components/TransactionDetailModal';
import { type HorizonNext30 } from '../components/CashHorizonWidget';
import AddWidgetModal, { type WidgetGalleryItem } from '../components/AddWidgetModal';
import PendingMatchesModal from '../components/PendingMatchesModal';
import { useReview } from '../contexts/ReviewContext';
import { useInvoicesContext, useAccountsContext, usePreferencesContext, useTransactionsContext, usePreferencesSelector, useWarrantsContext } from '../contexts/DomainProviders';
import { useBudgetsContext, useCategoryContext, useGoalsContext, useScheduleContext, useTagsContext } from '../contexts/FinancialDataContext';
import { useInsightsView } from '../contexts/InsightsViewContext';
import { useIsMobile } from '../hooks/useIsMobile';
import { EmptyState, Skeleton } from '../components/ui/States';
import PullToRefresh from '../components/PullToRefresh';
import { Button, IconButton } from '../components/ui/Actions';
import { Switch } from '../components/ui/Fields';
import Icon from '../components/ui/Icon';
import { Amount, PrivacyContext, useFirstVisit } from '../components/ui/Money';
import { BottomSheet } from '../components/ui/Overlays';
import LifeEventsDialog from '../components/LifeEventsDialog';
import WidgetGrid, { WidgetBody, type WidgetGridItem, type WidgetLayoutItem } from '../components/ui/WidgetGrid';
import { useBillNotifications } from '../hooks/useBillNotifications';
import { computeSafeToSpend } from '../utils/safeToSpend';
import { mergeWarrantTaxBills } from '../utils/forecastModel';
import { isUncategorised } from '../utils/overviewSummary';
import { buildPriorityItems, type PriorityItem, type QuickActionId } from '../utils/priorityCenter';
import { computeFinancialHealth, type FinancialHealthResult } from '../utils/financialHealthModel';
import type { KeyRatiosData } from '../components/dashboard/wealth/KeyRatiosVitalsCard';
import {
  buildCalendarPreview,
  buildFinancialTimeline,
  buildUpcomingEvents,
  computeCashFlowSnapshot,
} from '../utils/dashboardPhase4Model';
import {
  computeGoalsOverview,
  computeInvestmentSnapshot,
  computeSpendingActivity,
  type GoalsOverviewResult,
  type InvestmentSnapshotResult,
  type SpendingActivityResult,
} from '../utils/dashboardPhase5Model';
import { generateOpportunities } from '../utils/opportunitiesModel';
import {
  DEFAULT_WATCHLIST_ITEMS,
  buildWatchlistPickerOptions,
  resolveWatchlistEntries,
} from '../utils/watchlistModel';
import { fetchAssistantSettings } from '../utils/assistantApi';
import { OVERVIEW_TABS, OVERVIEW_WIDGETS, applyTemplateLayouts, createCustomTemplate, isOverviewTab, layoutNeeds, overviewTabKey, resolveTabLayout, restoreTabDefaultLayout, sortPinnedFirst, toConfig, type DashboardTemplate } from '../utils/overviewLayout';
import { setUrlTab, useUrlTab } from '../hooks/useUrlTab';
import { generateInsights, visibleInsights } from '../utils/insightsModel';
import WidgetErrorBoundary from '../components/WidgetErrorBoundary';
import {
  EnrichedTransaction,
  buildAssetAllocationData,
  buildInitialPostedModalData,
  buildRecentDashboardTransactions,
  computeAdvancedNextDueDate,
  computeCreditCardStatements,
  computeDashboardForecast,
  computeDashboardSparklines,
  computeDayTrends,
  computeGlobalAssetAndLiabilityGroups,
  computeKeyRatioGauges,
  computeLiquidityAndSavingsRate,
  computeMonthDeltas,
  computeMonthFlow,
  computeNetWorthSeries,
  computeOutflowsByCategory,
  computePeriodAggregate,
  computePeriodChanges,
  computePeriodFlowBuckets,
  filterTransactionsForCategory,
  mapHistoricalDurationToForecast,
} from '../utils/dashboardModel';
import { countsIn } from '../utils/accountScope';
import { DashboardFilterToolbar, DashboardSummarySection, buildDashboardWidgets } from '../components/dashboard/DashboardWidgets';
import { OverviewInspectors, type OverviewInspectorKind } from '../components/dashboard/overview/OverviewInspectors';

interface DashboardProps {
  user: User;
  incomeCategories: Category[];
  expenseCategories: Category[];
  financialGoals: FinancialGoal[];
  recurringTransactions: RecurringTransaction[];
  recurringTransactionOverrides: RecurringTransactionOverride[];
  loanPaymentOverrides: LoanPaymentOverrides;
  tasks: Task[];
  saveTask: (task: Omit<Task, 'id'> & { id?: string }) => void;
  setCurrentPage: (page: Page, tab?: string | null) => void;
  onOpenAccount: (id: string) => void;
  onSyncBanks?: () => void | Promise<void>;
  isSyncingBanks?: boolean;
  onOpenAssistant?: (prompt?: string) => void;
  investmentTransactions?: InvestmentTransaction[];
  assetPrices?: Record<string, number | null>;
  priceHistory?: Record<string, PriceHistoryEntry[]>;
}

const EMPTY_IDS: string[] = [];
const EMPTY_EVENTS: LifeEvent[] = [];
const EMPTY_CUSTOM_TEMPLATES: DashboardCustomTemplate[] = [];
const EMPTY_HEALTH: FinancialHealthResult = { score: 0, status: 'Attention', tone: 'loss', pillars: [] };
const EMPTY_INV_TXS: InvestmentTransaction[] = [];
const EMPTY_PRICES: Record<string, number | null> = {};
const EMPTY_PRICE_HISTORY: Record<string, PriceHistoryEntry[]> = {};
const EMPTY_INV_SNAPSHOT: InvestmentSnapshotResult = {
  portfolioValue: 0,
  dailyChange: null,
  dailyChangePct: null,
  monthlyReturn: null,
  monthlyReturnPct: null,
  allocation: [],
  dividendForecast12m: 0,
  largestPosition: null,
  bestPerformer: null,
  worstPerformer: null,
  holdingsCount: 0,
};
const EMPTY_SPENDING_ACTIVITY: SpendingActivityResult = {
  heatmapDays: [],
  dailyTrend: [],
  avgDaily: 0,
  total30d: 0,
  largestPurchases: [],
  categoryChanges: [],
  topMerchants: [],
};
const EMPTY_GOALS_OVERVIEW: GoalsOverviewResult = {
  totalSaved: 0,
  totalTarget: 0,
  overallPct: 0,
  activeCount: 0,
  completedCount: 0,
  items: [],
};

const Dashboard: React.FC<DashboardProps> = ({ user, tasks, saveTask, onSyncBanks, setCurrentPage, onOpenAccount, onOpenAssistant, investmentTransactions = EMPTY_INV_TXS, assetPrices = EMPTY_PRICES, priceHistory = EMPTY_PRICE_HISTORY }) => {
  const { activeGoalIds, dashboardAccountIds: selectedAccountIds, setDashboardAccountIds: setSelectedAccountIds, dashboardDuration: duration, setDashboardDuration: setDuration } = useInsightsView();
  const { accounts } = useAccountsContext();
  const { warrants } = useWarrantsContext();
  const { transactions, saveTransaction, deleteTransactions } = useTransactionsContext();
  const { incomeCategories, expenseCategories } = useCategoryContext();
  const { financialGoals, goalOrder, lifeEvents, saveLifeEvent, deleteLifeEvent } = useGoalsContext();
  const { invoices } = useInvoicesContext();
  const { recurringTransactions: everySeries, recurringTransactionOverrides, loanPaymentOverrides, billsAndPayments, saveRecurringTransaction, saveBillPayment } = useScheduleContext();
  const { tags } = useTagsContext();
  const { budgets } = useBudgetsContext();
  const { preferences, setPreferences } = usePreferencesContext();
  const preferredCurrency = usePreferencesSelector(p => (p.currency || 'EUR') as Currency);
  const conversionRates = usePreferencesSelector(p => p.conversionRates);
  const showBalanceAdjustments = usePreferencesSelector(p => p.showBalanceAdjustments ?? true);

  const [showForecast, setShowForecast] = useState(true);
  const [showGoals, setShowGoals] = useState(true);
  const [showLifeEvents, setShowLifeEvents] = useState(true);
  const [isLifeEventsOpen, setLifeEventsOpen] = useState(false);
  const [forecastDuration, setForecastDuration] = useState<ForecastDuration>(preferences.defaultForecastPeriod || '1Y');
  const isPrivate = React.useContext(PrivacyContext);
  const isFirstVisit = useFirstVisit('overview');
  const isMobile = useIsMobile();

  const urlTab = useUrlTab();
  const activeTab = isOverviewTab(urlTab) ? urlTab : 'summary';
  const activeView = OVERVIEW_TABS.find(view => view.id === activeTab)!;
  const layout = useMemo(() => resolveTabLayout(preferences, isMobile, activeTab), [preferences.dashboardLayouts, preferences.dashboardHiddenWidgets, isMobile, activeTab]);
  const layoutKey = overviewTabKey(activeTab, isMobile);
  const activeWidgetIds = useMemo(() => new Set(layout.map(w => w.id)), [layout]);

  useEffect(() => {
    setForecastDuration(mapHistoricalDurationToForecast(duration));
  }, [duration]);

  const referenceDay = useLocalDay();
  const [isTransactionModalOpen, setTransactionModalOpen] = useState(false);
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null);
  const [itemToPost, setItemToPost] = useState<{ item: RecurringTransaction | BillPayment } | null>(null);
  const [initialQuickType, setInitialQuickType] = useState<'expense' | 'transfer' | null>(null);
  const [aiReady, setAiReady] = useState(false);

  useEffect(() => {
    if (user?.email === 'demo@crystal.finance') return;
    let cancelled = false;
    fetchAssistantSettings()
      .then(s => {
        if (cancelled) return;
        const connected = s.provider === 'custom' ? !!s.baseUrl : s.builtin.reachable;
        setAiReady(connected && Boolean(s.model));
      })
      .catch(() => { /* AI optional: stay in shortcut mode */ });
    return () => { cancelled = true; };
  }, [user?.email]);

  const [isDetailModalOpen, setDetailModalOpen] = useState(false);
  const [modalTransactions, setModalTransactions] = useState<Transaction[]>([]);
  const [modalTitle, setModalTitle] = useState('');

  const [isAddWidgetModalOpen, setIsAddWidgetModalOpen] = useState(false);
  const [isEditMode, setIsEditMode] = useState(false);
  const [isPhoneEditOpen, setPhoneEditOpen] = useState(false);
  const [isMatchesModalOpen, setMatchesModalOpen] = useState(false);
  const [matchesModalFilter, setMatchesModalFilter] = useState<'all' | 'transfer' | 'bill'>('all');
  const [inspector, setInspector] = useState<{ kind: OverviewInspectorKind; cardId?: string } | null>(null);
  const handleInspect = useCallback((kind: OverviewInspectorKind, cardId?: string) => {
    setInspector({ kind, cardId });
  }, []);

  const review = useReview();
  const allCategories = useMemo(() => [...incomeCategories, ...expenseCategories], [incomeCategories, expenseCategories]);
  const selectedAccounts = useMemo(() => accounts.filter(a => selectedAccountIds.includes(a.id)), [accounts, selectedAccountIds]);
  const accountLookup = useMemo(() => new Map(accounts.map(acc => [acc.id, acc])), [accounts]);
  const analyticsAccounts = useMemo(() => accounts.filter(acc => countsIn(acc, 'netWorth')), [accounts]);
  const analyticsSelectedAccounts = useMemo(() => selectedAccounts.filter(acc => countsIn(acc, 'netWorth')), [selectedAccounts]);
  const analyticsSelectedAccountIds = useMemo(() => analyticsSelectedAccounts.map(acc => acc.id), [analyticsSelectedAccounts]);
  const booked = useMemo(() => actualAnalyticsTransactions(transactions, referenceDay), [transactions, referenceDay]);
  const inAnalytics = useCallback((tx: Transaction) =>
    !tx.isSplitParent && !tx.isCombinedParent && !tx.isMarketAdjustment &&
    (showBalanceAdjustments || !tx.isBalanceAdjustment) && (() => { const account = accountLookup.get(tx.accountId); return account ? countsIn(account, 'reports') : true; })(),
  [accountLookup, showBalanceAdjustments]);
  const analyticsTransactions = useMemo(() => booked.filter(inAnalytics), [booked, inAnalytics]);
  const economicTransactions = useMemo(() => economicLoanTransactions(booked, accounts).filter(inAnalytics), [booked, accounts, inAnalytics]);

  const transferLookup = useMemo(() => {
    const lookup = new Map<string, Transaction[]>();
    transactions.forEach(tx => {
      if (!tx.transferId) return;
      const group = lookup.get(tx.transferId) || [];
      group.push(tx);
      lookup.set(tx.transferId, group);
    });
    return lookup;
  }, [transactions]);

  const recurringTransactions = useMemo(() => liveSeries(everySeries), [everySeries]);
  const monthFlow = useMemo(() => computeMonthFlow(economicTransactions), [economicTransactions]);
  const monthDeltas = useMemo(() => computeMonthDeltas(economicTransactions, monthFlow), [economicTransactions, monthFlow]);
  const dayTrends = useMemo(() => computeDayTrends(economicTransactions), [economicTransactions]);

  const { allRecurringItems } = useMemo(() => ({
    allRecurringItems: [
      ...recurringTransactions,
      ...generateSyntheticLoanPayments(analyticsAccounts, transactions, loanPaymentOverrides),
      ...generateSyntheticCreditCardPayments(analyticsAccounts, transactions),
      ...generateSyntheticPropertyTransactions(analyticsAccounts),
    ],
  }), [analyticsAccounts, transactions, loanPaymentOverrides, recurringTransactions]);

  const needsForecast = (activeWidgetIds.has('goalsRings') && financialGoals.some(goal => goal.bookedContributions?.length))
    || activeTab === 'upcoming'
    || Array.from(activeWidgetIds).some(id => id === 'netWorthOverTime' ? showForecast : Boolean(OVERVIEW_WIDGETS[id]?.deps?.includes('forecast')));
  const { forecastChartData, lowestBalanceForecasts, next30Raw, goalProgress, forecastDays, forecastEvents } = useMemo(
    () => {
      if (!needsForecast) {
        return { goalProgress: financialGoals, forecastChartData: [], lowestBalanceForecasts: [], next30Raw: { days: [], expectedIn: 0, goingOut: 0, lowest: null, coverage: undefined }, forecastDays: [], forecastEvents: [] };
      }
      return computeDashboardForecast({ accounts, selectedAccounts, transactions, loanPaymentOverrides, recurringTransactions, financialGoals, activeGoalIds, billsAndPayments, invoices, warrants, recurringTransactionOverrides, forecastDuration, conversionRates });
    },
    [needsForecast, accounts, selectedAccounts, transactions, loanPaymentOverrides, recurringTransactions, financialGoals, activeGoalIds, billsAndPayments, invoices, warrants, recurringTransactionOverrides, forecastDuration, conversionRates]
  );

  const handleOpenTransactionModal = useCallback((tx?: Transaction, quickType?: 'expense' | 'transfer') => {
    setEditingTransaction(tx || null);
    setItemToPost(null);
    setInitialQuickType(quickType ?? null);
    setTransactionModalOpen(true);
  }, []);

  const handleCloseTransactionModal = useCallback(() => {
    setEditingTransaction(null);
    setItemToPost(null);
    setInitialQuickType(null);
    setTransactionModalOpen(false);
  }, []);

  const handleProcessItem = useCallback((item: RecurringTransaction | BillPayment) => {
    setItemToPost({ item });
    setTransactionModalOpen(true);
  }, []);

  const handleSavePostedTransaction = useCallback((transactionsToSave: (Omit<Transaction, 'id'> & { id?: string })[], idsToDelete: string[]) => {
    const isRecurring = itemToPost && 'frequency' in itemToPost.item;
    const rt = isRecurring ? (itemToPost.item as RecurringTransaction) : null;
    saveTransaction(rt && !rt.isSynthetic ? transactionsToSave.map(tx => ({ ...tx, recurringSourceId: rt.id })) : transactionsToSave, idsToDelete);

    if (itemToPost) {
      const original = itemToPost.item;
      if ('frequency' in original) {
        const recurringItem = original as RecurringTransaction;
        if (!recurringItem.isSynthetic) {
          saveRecurringTransaction({ ...recurringItem, nextDueDate: computeAdvancedNextDueDate(recurringItem, transactionsToSave[0].date) });
        }
      } else {
        const bill = original as BillPayment;
        const postedTransaction = transactionsToSave[0];
        saveBillPayment({ ...bill, status: 'paid', accountId: postedTransaction.accountId, dueDate: postedTransaction.date });
      }
    }
    handleCloseTransactionModal();
  }, [itemToPost, saveTransaction, saveRecurringTransaction, saveBillPayment, handleCloseTransactionModal]);

  const initialModalData = useMemo(() => buildInitialPostedModalData(itemToPost?.item), [itemToPost]);

  const handleTransactionClick = useCallback((clickedTx: DisplayTransaction) => {
    if (clickedTx.isTransfer && clickedTx.transferId) {
      setModalTransactions(transferLookup.get(clickedTx.transferId) || []);
      setModalTitle('Transfer Details');
    } else {
      const originalTx = transactions.find(t => t.id === clickedTx.id);
      if (originalTx) {
        setModalTransactions([originalTx]);
        setModalTitle('Transaction Details');
      }
    }
    setDetailModalOpen(true);
  }, [transactions, transferLookup]);

  const handleEditTransaction = useCallback((tx: Transaction) => {
    setDetailModalOpen(false);
    handleOpenTransactionModal(transactions.find(original => original.id === tx.id) ?? tx);
  }, [handleOpenTransactionModal, transactions]);

  const handleDeleteTransactions = useCallback((ids: string[]) => {
    setDetailModalOpen(false);
    deleteTransactions(ids);
  }, [deleteTransactions]);

  const handleQuickCategorize = useCallback((tx: DisplayTransaction, categoryName: string) => {
    const original = transactions.find(t => t.id === tx.id);
    if (!original) return;
    saveTransaction([{ ...original, category: categoryName }], []);
  }, [transactions, saveTransaction]);

  const { filteredTransactions, income, expenses } = useMemo(() => {
    return computePeriodAggregate({ duration, analyticsTransactions: economicTransactions, analyticsSelectedAccountIds, transferLookup, excludeTransfersFromAnalytics: preferences.excludeTransfersFromAnalytics });
  }, [analyticsSelectedAccountIds, economicTransactions, conversionRates, duration, preferences.excludeTransfersFromAnalytics, preferredCurrency, transferLookup]);

  const enrichedTransactions: EnrichedTransaction[] = useMemo(
    () => filteredTransactions.map(tx => ({ ...tx, convertedAmount: convertToMain(tx.amount, tx.currency), parsedDate: parseLocalDate(tx.date) })),
    [filteredTransactions]
  );

  const { incomeChange, expenseChange } = useMemo(
    () => computePeriodChanges({ duration, analyticsTransactions: economicTransactions, analyticsSelectedAccountIds, income, expenses, transferLookup, excludeTransfersFromAnalytics: preferences.excludeTransfersFromAnalytics }),
    [duration, economicTransactions, analyticsSelectedAccountIds, income, expenses, transferLookup, preferences.excludeTransfersFromAnalytics]
  );

  const outflowsByCategory: CategorySpending[] = useMemo(
    () => {
      if (activeTab !== 'spending' && !layoutNeeds(activeWidgetIds, 'categoryOutflows')) return [];
      return computeOutflowsByCategory({ enrichedTransactions, analyticsSelectedAccountIds, expenseCategories, transferLookup, excludeTransfersFromAnalytics: preferences.excludeTransfersFromAnalytics, accountLookup });
    },
    [activeTab, activeWidgetIds, enrichedTransactions, analyticsSelectedAccountIds, expenseCategories, transferLookup, preferences.excludeTransfersFromAnalytics, accountLookup]
  );

  const handleCategoryClick = useCallback((categoryName: string) => {
    setModalTransactions(filterTransactionsForCategory({ categoryName, filteredTransactions, analyticsSelectedAccountIds, expenseCategories, transferLookup, accountLookup }));
    setModalTitle(`Transactions for ${categoryName}`);
    setDetailModalOpen(true);
  }, [filteredTransactions, analyticsSelectedAccountIds, expenseCategories, transferLookup, accountLookup]);

  const calendarTransactions = useMemo(() => {
    if (activeTab !== 'spending' && !layoutNeeds(activeWidgetIds, 'calendar')) return [];
    return analyticsTransactions.filter(tx => analyticsSelectedAccountIds.includes(tx.accountId));
  }, [activeTab, activeWidgetIds, analyticsTransactions, analyticsSelectedAccountIds]);

  const handleCalendarDay = useCallback((date: string) => {
    setModalTransactions(calendarTransactions.filter(tx => tx.date === date && tx.type === 'expense' && !tx.transferId));
    setModalTitle(`Spending on ${parseLocalDate(date).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}`);
    setDetailModalOpen(true);
  }, [calendarTransactions]);

  const accountMap = useMemo(() => accounts.reduce((map, acc) => { map[acc.id] = acc.name; return map; }, {} as Record<string, string>), [accounts]);

  const recentTransactions = useMemo(
    () => buildRecentDashboardTransactions({ analyticsTransactions, analyticsSelectedAccountIds, accountMap, transferLookup, accounts }),
    [analyticsTransactions, analyticsSelectedAccountIds, accountMap, transferLookup, accounts]
  );

  const { incomeSparkline, expenseSparkline } = useMemo(() => computeDashboardSparklines(enrichedTransactions, duration, transactions), [enrichedTransactions, duration, transactions]);
  const eurToDisplay = useCallback((eur: number) => convertCurrency(eur, getMainCurrency(), preferredCurrency, conversionRates), [preferredCurrency, conversionRates]);

  const next30 = useMemo<HorizonNext30>(() => ({
    coverage: next30Raw.coverage,
    days: next30Raw.days.map(day => ({ date: day.date, total: eurToDisplay(day.total) })),
    expectedIn: eurToDisplay(next30Raw.expectedIn),
    goingOut: eurToDisplay(next30Raw.goingOut),
    lowest: next30Raw.lowest ? { value: eurToDisplay(next30Raw.lowest.value), date: next30Raw.lowest.date } : null,
    buffer: eurToDisplay(preferences.safeToSpendCushion ?? 0),
  }), [next30Raw, eurToDisplay, preferences.safeToSpendCushion]);

  const periodFlowBuckets = useMemo(() => computePeriodFlowBuckets({ enrichedTransactions, duration, transactions, eurToDisplay }), [enrichedTransactions, duration, transactions, eurToDisplay]);
  const { totalAssets, totalDebt, netWorth } = useMemo(() => calculateAccountTotals(analyticsSelectedAccounts || [], transactions, loanPaymentOverrides), [analyticsSelectedAccounts, transactions, loanPaymentOverrides]);

  const { globalTotalAssets, globalTotalDebt, globalAssetBreakdown, globalDebtBreakdown, assetGroups, liabilityGroups } = useMemo(
    () => computeGlobalAssetAndLiabilityGroups(analyticsAccounts, transactions, loanPaymentOverrides),
    [analyticsAccounts, transactions, loanPaymentOverrides]
  );

  const assetAllocationData = useMemo(() => {
    if (activeTab !== 'wealth' && !layoutNeeds(activeWidgetIds, 'assetAllocation')) return [];
    return buildAssetAllocationData(assetGroups);
  }, [activeTab, activeWidgetIds, assetGroups]);

  const netWorthData = useMemo(
    () => computeNetWorthSeries({ duration, transactions, analyticsTransactions, analyticsSelectedAccountIds, netWorth, forecastChartData, showForecast }),
    [duration, transactions, analyticsTransactions, analyticsSelectedAccountIds, netWorth, forecastChartData, showForecast]
  );

  const netWorthTrendColor = useMemo(() => {
    const historyPoints = netWorthData.filter(d => d.value !== undefined);
    if (historyPoints.length < 2) return 'var(--chart-1)';
    return historyPoints[historyPoints.length - 1].value! >= historyPoints[0].value! ? 'var(--money-in)' : 'var(--money-out)';
  }, [netWorthData]);

  const configuredCreditCards = useMemo(() => {
    if (activeTab !== 'upcoming' && !layoutNeeds(activeWidgetIds, 'creditCards')) return [];
    return accounts.filter(acc => {
      if (acc.type !== 'Credit Card' || !acc.statementStartDate || !acc.paymentDate) return false;
      return selectedAccountIds.includes(acc.id) || Boolean(acc.settlementAccountId && selectedAccountIds.includes(acc.settlementAccountId));
    });
  }, [activeTab, activeWidgetIds, accounts, selectedAccountIds]);

  const creditCardStatements = useMemo(() => {
    if (configuredCreditCards.length === 0) return [];
    return computeCreditCardStatements(configuredCreditCards, transactions);
  }, [configuredCreditCards, transactions]);

  const handleBudgetClick = useCallback(() => {
    if (typeof window === 'undefined') return;
    window.history.pushState(null, '', '/budget');
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, []);

  const { liquidityRatio, savingsRate } = useMemo(() => {
    if (activeTab !== 'wealth' && activeTab !== 'upcoming' && !layoutNeeds(activeWidgetIds, 'ratios')) return { liquidityRatio: 0, savingsRate: 0 };
    return computeLiquidityAndSavingsRate(analyticsAccounts, analyticsTransactions, duration);
  }, [activeTab, activeWidgetIds, analyticsAccounts, analyticsTransactions, duration]);
  const displayToEur = useCallback((val: number) => convertCurrency(val, preferredCurrency, getMainCurrency(), conversionRates), [preferredCurrency, conversionRates]);
  const toPreferred = useCallback((amount: number, from: Currency) => convertCurrency(amount, from, preferredCurrency, conversionRates), [preferredCurrency, conversionRates]);
  const setCushion = useCallback((amount: number) => setPreferences(prev => ({ ...prev, safeToSpendCushion: amount })), [setPreferences]);

  const safeToSpend = useMemo(() => computeSafeToSpend({
    accounts,
    transactions,
    recurringItems: allRecurringItems,
    bills: mergeWarrantTaxBills(billsAndPayments, warrants, accounts, accounts),
    overrides: recurringTransactionOverrides,
    cushion: preferences.safeToSpendCushion ?? 0,
    invoices,
    categories: expenseCategories,
    conversionRates,
  }), [accounts, transactions, allRecurringItems, billsAndPayments, warrants, recurringTransactionOverrides, preferences.safeToSpendCushion, invoices, expenseCategories, conversionRates]);

  const keyRatios = useMemo(() => {
    const { debtRatio, runway, saving, owing } = computeKeyRatioGauges(analyticsAccounts, analyticsTransactions, liquidityRatio, savingsRate);
    return [
      { label: 'Liquidity', value: `${liquidityRatio.toFixed(1)} months`, context: 'Months of runway at average spend', gauge: { fill: (liquidityRatio / 12) * 100, display: liquidityRatio.toFixed(1), ...runway } },
      { label: 'Savings rate', value: `${savingsRate.toFixed(0)}%`, context: 'Of income this period', gauge: { fill: (savingsRate / 40) * 100, display: `${savingsRate.toFixed(0)}%`, ...saving } },
      { label: 'Debt ratio', value: `${debtRatio.toFixed(1)}%`, context: 'Debts against assets', gauge: { fill: (debtRatio / 100) * 100, display: `${debtRatio.toFixed(0)}%`, ...owing } },
      { label: 'Net flow', value: <Amount value={eurToDisplay(safeRound(income - expenses, 2))} currency={preferredCurrency} tone="flow" />, context: 'Income less spending this period' },
    ];
  }, [analyticsAccounts, analyticsTransactions, liquidityRatio, savingsRate, income, expenses, eurToDisplay, preferredCurrency]);

  const dismissedInsights = useMemo(() => preferences.dismissedInsights ?? EMPTY_IDS, [preferences.dismissedInsights]);
  const dismissInsight = useCallback((id: string) => {
    setPreferences(prev => ({ ...prev, dismissedInsights: Array.from(new Set([...(prev.dismissedInsights ?? []), id])) }));
  }, [setPreferences]);

  const activeInsights = useMemo(() => {
    const threeMonthsTile = lowestBalanceForecasts.find(tile => tile.period === 'Next 3 Months') ?? lowestBalanceForecasts[0];
    const lowestBalance = threeMonthsTile ? { date: threeMonthsTile.date, total: eurToDisplay(threeMonthsTile.lowestBalance) } : undefined;
    const all = generateInsights({ today: new Date(), accounts: analyticsAccounts, transactions: analyticsTransactions, categories: expenseCategories, recurring: everySeries, lowestBalance, convert: toPreferred, format: amount => formatCurrency(amount, preferredCurrency) });
    return visibleInsights(all, dismissedInsights);
  }, [lowestBalanceForecasts, eurToDisplay, analyticsAccounts, analyticsTransactions, expenseCategories, everySeries, toPreferred, preferredCurrency, dismissedInsights]);

  const { cashAvailable, investmentsTotal } = useMemo(() => {
    const cash = calculateAccountTotals(analyticsSelectedAccounts.filter(acc => acc.type === 'Checking' || acc.type === 'Savings'), transactions, loanPaymentOverrides).totalAssets;
    const inv = calculateAccountTotals(analyticsSelectedAccounts.filter(acc => acc.type === 'Investment'), transactions, loanPaymentOverrides).totalAssets;
    return { cashAvailable: cash, investmentsTotal: inv };
  }, [analyticsSelectedAccounts, transactions, loanPaymentOverrides]);

  const keyRatiosData: KeyRatiosData = useMemo(() => {
    const { debtRatio, runway, saving, owing } = computeKeyRatioGauges(analyticsAccounts, analyticsTransactions, liquidityRatio, savingsRate);
    return {
      liquidityMonths: liquidityRatio,
      runwayTone: runway.tone,
      runwayStatus: runway.status,
      savingsRate,
      savingTone: saving.tone,
      savingStatus: saving.status,
      debtRatio,
      owingTone: owing.tone,
      owingStatus: owing.status,
      income,
      expenses,
      netFlow: safeRound(income - expenses, 2),
      totalAssets,
      totalDebt,
      cashAvailable,
    };
  }, [analyticsAccounts, analyticsTransactions, liquidityRatio, savingsRate, income, expenses, totalAssets, totalDebt, cashAvailable]);

  const netWorthChange = useMemo(() => {
    const history = netWorthData.filter(point => point.value !== undefined);
    return history.length < 2 ? null : safeRound(netWorth - history[0].value!, 2);
  }, [netWorthData, netWorth]);

  const periodLabel = (DURATION_OPTIONS.find(option => option.value === duration)?.label ?? 'this period').toLowerCase();

  const isSummaryTab = activeTab === 'summary';
  const toCategorise = useMemo(() => {
    if (!isSummaryTab) return 0;
    return analyticsTransactions.filter(tx => isUncategorised(tx) && analyticsSelectedAccountIds.includes(tx.accountId)).length;
  }, [isSummaryTab, analyticsTransactions, analyticsSelectedAccountIds]);

  const needsHealth = activeTab === 'wealth' || activeWidgetIds.has('financialHealth');
  const financialHealth = useMemo(() => {
    if (!needsHealth) return EMPTY_HEALTH;
    const ninetyDaysTile = lowestBalanceForecasts.find(tile => tile.period === 'Next 3 Months') ?? lowestBalanceForecasts[0];
    return computeFinancialHealth({
      accounts: analyticsAccounts,
      transactions: analyticsTransactions,
      financialGoals: goalProgress,
      loanPaymentOverrides,
      liquidityRatio,
      savingsRate,
      lowestForecastBalance: ninetyDaysTile ? { date: ninetyDaysTile.date, total: ninetyDaysTile.lowestBalance } : null,
      cushion: preferences.safeToSpendCushion ?? 0,
      formatMoney: eur => formatCurrency(eurToDisplay(eur), preferredCurrency),
      isPrivate,
    });
  }, [needsHealth, lowestBalanceForecasts, analyticsAccounts, analyticsTransactions, goalProgress, loanPaymentOverrides, liquidityRatio, savingsRate, preferences.safeToSpendCushion, eurToDisplay, preferredCurrency, isPrivate]);

  const cashFlowHorizons = useMemo(() => {
    if (!activeWidgetIds.has('cashFlowSnapshot')) return [];
    return computeCashFlowSnapshot(forecastDays, referenceDay, preferences.safeToSpendCushion ?? 0);
  }, [activeWidgetIds, forecastDays, referenceDay, preferences.safeToSpendCushion]);

  const upcomingEventsSummary = useMemo(() => {
    if (!activeWidgetIds.has('upcomingEvents')) return { incoming: [], outgoing: [], all: [], totalIn: 0, totalOut: 0, net: 0 };
    return buildUpcomingEvents(forecastEvents, referenceDay, 30);
  }, [activeWidgetIds, forecastEvents, referenceDay]);

  const timelineDays = useMemo(() => {
    if (!activeWidgetIds.has('financialTimeline')) return [];
    return buildFinancialTimeline(analyticsTransactions, forecastEvents, referenceDay);
  }, [activeWidgetIds, analyticsTransactions, forecastEvents, referenceDay]);

  const calendarPreview = useMemo(() => {
    if (!activeWidgetIds.has('calendarPreview')) {
      const ref = parseLocalDate(referenceDay);
      return { year: ref.getFullYear(), month: ref.getMonth(), monthLabel: '', leadingEmptyDays: 0, days: [] };
    }
    return buildCalendarPreview(analyticsTransactions, forecastEvents, parseLocalDate(referenceDay));
  }, [activeWidgetIds, analyticsTransactions, forecastEvents, referenceDay]);

  const investmentSnapshot = useMemo(() => {
    if (!activeWidgetIds.has('investmentSnapshot') && !activeWidgetIds.has('opportunities') && !activeWidgetIds.has('watchlist')) {
      return EMPTY_INV_SNAPSHOT;
    }
    return computeInvestmentSnapshot({
      accounts,
      transactions,
      investmentTransactions,
      warrants,
      prices: assetPrices,
      priceHistory,
      currencyOf: symbol => preferences.investmentPriceConfigs?.[symbol]?.currency ?? 'EUR',
      toEur: (amount, currency) => convertToMain(amount, currency, conversionRates),
      todayIso: referenceDay,
    });
  }, [activeWidgetIds, accounts, transactions, investmentTransactions, warrants, assetPrices, priceHistory, preferences.investmentPriceConfigs, conversionRates, referenceDay]);

  const spendingActivity = useMemo(() => {
    if (!activeWidgetIds.has('spendingActivity')) return EMPTY_SPENDING_ACTIVITY;
    const scoped = analyticsTransactions.filter(tx => analyticsSelectedAccountIds.includes(tx.accountId));
    return computeSpendingActivity(scoped, parseLocalDate(referenceDay));
  }, [activeWidgetIds, analyticsTransactions, analyticsSelectedAccountIds, referenceDay]);

  const goalsOverview = useMemo(() => {
    if (!activeWidgetIds.has('goalsOverview') && !activeWidgetIds.has('watchlist')) return EMPTY_GOALS_OVERVIEW;
    return computeGoalsOverview(goalProgress, (amount, currency) => convertToMain(amount, currency, conversionRates), parseLocalDate(referenceDay));
  }, [activeWidgetIds, goalProgress, conversionRates, referenceDay]);

  const opportunities = useMemo(() => {
    if (!activeWidgetIds.has('opportunities')) return [];
    return generateOpportunities({
      accounts: analyticsAccounts,
      transactions: analyticsTransactions,
      recurringTransactions: everySeries,
      liquidityRatio,
      cushion: preferences.safeToSpendCushion ?? 0,
      investmentSnapshot,
      formatMoney: eur => formatCurrency(eurToDisplay(eur), preferredCurrency),
      isPrivate,
      referenceDate: parseLocalDate(referenceDay),
    });
  }, [activeWidgetIds, analyticsAccounts, analyticsTransactions, everySeries, liquidityRatio, preferences.safeToSpendCushion, investmentSnapshot, eurToDisplay, preferredCurrency, isPrivate, referenceDay]);

  const watchlistItems = preferences.dashboardWatchlist ?? DEFAULT_WATCHLIST_ITEMS;
  const { watchlistEntries, watchlistOptions } = useMemo(() => {
    if (!activeWidgetIds.has('watchlist')) return { watchlistEntries: [], watchlistOptions: [] };
    const data = {
      accounts: analyticsAccounts,
      transactions,
      loanPaymentOverrides,
      holdings: investmentSnapshot.topHoldings,
      outflowsByCategory,
      goalsOverview,
      netWorthEur: netWorth,
      safeToSpendEur: safeToSpend.amount,
      savingsRate,
      liquidityRatio,
    };
    return {
      watchlistEntries: resolveWatchlistEntries(watchlistItems, data),
      watchlistOptions: buildWatchlistPickerOptions(data),
    };
  }, [activeWidgetIds, watchlistItems, analyticsAccounts, transactions, loanPaymentOverrides, investmentSnapshot.topHoldings, outflowsByCategory, goalsOverview, netWorth, safeToSpend.amount, savingsRate, liquidityRatio]);

  const addWatchlistItem = useCallback((kind: WatchlistItemKind, refId: string) => {
    setPreferences(prev => {
      const current = prev.dashboardWatchlist ?? DEFAULT_WATCHLIST_ITEMS;
      if (current.some(item => item.kind === kind && item.refId === refId)) return prev;
      const id = `wl-${kind}-${refId}-${Date.now().toString(36)}`;
      return { ...prev, dashboardWatchlist: [...current, { id, kind, refId }] };
    });
  }, [setPreferences]);

  const removeWatchlistItem = useCallback((id: string) => {
    setPreferences(prev => ({
      ...prev,
      dashboardWatchlist: (prev.dashboardWatchlist ?? DEFAULT_WATCHLIST_ITEMS).filter(item => item.id !== id),
    }));
  }, [setPreferences]);

  const moveWatchlistItem = useCallback((id: string, step: number) => {
    setPreferences(prev => {
      const current = [...(prev.dashboardWatchlist ?? DEFAULT_WATCHLIST_ITEMS)];
      const idx = current.findIndex(item => item.id === id);
      const target = idx + step;
      if (idx < 0 || target < 0 || target >= current.length) return prev;
      current.splice(target, 0, current.splice(idx, 1)[0]);
      return { ...prev, dashboardWatchlist: current };
    });
  }, [setPreferences]);

  const pinDefaultWatchlist = useCallback(() => {
    setPreferences(prev => ({ ...prev, dashboardWatchlist: [...DEFAULT_WATCHLIST_ITEMS] }));
  }, [setPreferences]);

  const allWidgets: Widget[] = useMemo(() => {
    return buildDashboardWidgets({
      income, expenses, incomeChange, expenseChange, periodFlowBuckets, preferredCurrency, eurToDisplay, displayToEur, toPreferred, safeToSpend, setCushion, accounts, transactions, conversionRates, onOpenAccount, setCurrentPage, keyRatios, keyRatiosData, assetAllocationData, assetGroups, liabilityGroups, globalTotalAssets, globalTotalDebt, globalAssetBreakdown, globalDebtBreakdown, tasks, allRecurringItems, billsAndPayments, financialGoals: goalProgress, recurringTransactionOverrides, saveTask, handleProcessItem, next30, lowestBalanceForecasts, creditCardStatements, analyticsTransactions, analyticsSelectedAccountIds, expenseCategories, incomeCategories, allCategories, handleCategoryClick, calendarTransactions, handleCalendarDay, netWorthData, netWorthTrendColor, showForecast, showGoals, lifeEvents: showLifeEvents ? lifeEvents : EMPTY_EVENTS, selectedAccountIds, budgets, duration, forecastDuration, setForecastDuration, safetyBuffer: eurToDisplay(preferences.safeToSpendCushion ?? 0), handleBudgetClick, recentTransactions, handleTransactionClick, filteredTransactions, activeInsights, dismissInsight, aiReady, onOpenAssistant,
      netWorth, cashAvailable, totalAssets, totalDebt, investmentsTotal, savingsRate, netWorthChange, periodLabel, incomeDeltaBadge: incomeChange, expenseDeltaBadge: expenseChange, savingsDeltaBadge: monthDeltas.saved.badge, financialHealth,
      cashFlowHorizons, upcomingEventsSummary, timelineDays, calendarPreview,
      investmentSnapshot, spendingActivity, goalsOverview,
      opportunities, watchlistEntries, watchlistOptions,
      onAddWatchlist: addWatchlistItem,
      onRemoveWatchlist: removeWatchlistItem,
      onMoveWatchlist: moveWatchlistItem,
      onPinDefaultWatchlist: pinDefaultWatchlist,
      onInspect: handleInspect,
      toCategoriseCount: toCategorise,
    });
  }, [next30, calendarTransactions, handleCalendarDay, conversionRates, periodFlowBuckets, activeInsights, dismissInsight, aiReady, onOpenAssistant, safeToSpend, eurToDisplay, displayToEur, toPreferred, isFirstVisit, setCushion, selectedAccounts, onOpenAccount, setCurrentPage, keyRatios, keyRatiosData, assetAllocationData, assetGroups, liabilityGroups, netWorth, cashAvailable, investmentsTotal, savingsRate, netWorthChange, periodLabel, monthDeltas.saved.badge, financialHealth, cashFlowHorizons, upcomingEventsSummary, timelineDays, calendarPreview, investmentSnapshot, spendingActivity, goalsOverview, opportunities, watchlistEntries, watchlistOptions, addWatchlistItem, removeWatchlistItem, moveWatchlistItem, pinDefaultWatchlist, income, expenses, incomeChange, expenseChange, incomeSparkline, expenseSparkline, tasks, allRecurringItems, billsAndPayments, goalProgress, recurringTransactionOverrides, saveTask, handleProcessItem, lowestBalanceForecasts, preferredCurrency, creditCardStatements, netWorthData, netWorthTrendColor, showForecast, showGoals, showLifeEvents, lifeEvents, selectedAccountIds, analyticsSelectedAccountIds, outflowsByCategory, handleCategoryClick, totalAssets, totalDebt, recentTransactions, allCategories, handleTransactionClick, globalTotalAssets, globalAssetBreakdown, globalTotalDebt, globalDebtBreakdown, budgets, transactions, expenseCategories, accounts, duration, forecastDuration, setForecastDuration, preferences.safeToSpendCushion, handleBudgetClick, filteredTransactions, incomeCategories, analyticsTransactions, handleInspect, toCategorise]);

  const saveLayout = useCallback((next: WidgetConfig[]) => {
    setPreferences(prev => ({ ...prev, dashboardLayouts: { ...(prev.dashboardLayouts || {}), [layoutKey]: sortPinnedFirst(next) } }));
  }, [layoutKey, setPreferences]);

  const removeWidget = useCallback((widgetId: string) => saveLayout(layout.filter(widget => widget.id !== widgetId)), [layout, saveLayout]);

  const togglePinWidget = useCallback((widgetId: string) => {
    saveLayout(layout.map(widget => (widget.id === widgetId ? { ...widget, pinned: !widget.pinned } : widget)));
  }, [layout, saveLayout]);

  const toggleCollapseWidget = useCallback((widgetId: string) => {
    saveLayout(layout.map(widget => (widget.id === widgetId ? { ...widget, collapsed: !widget.collapsed } : widget)));
  }, [layout, saveLayout]);

  const restoreDefaults = useCallback(() => {
    saveLayout(restoreTabDefaultLayout(activeTab));
  }, [activeTab, saveLayout]);

  const applyTemplate = useCallback((template: DashboardTemplate | DashboardCustomTemplate) => {
    setPreferences(prev => ({
      ...prev,
      dashboardLayouts: applyTemplateLayouts(prev.dashboardLayouts, template, isMobile),
      dashboardActiveTemplateId: template.id,
    }));
  }, [isMobile, setPreferences]);

  const saveCustomTemplate = useCallback((name: string) => {
    const created = createCustomTemplate(name, preferences, isMobile);
    setPreferences(prev => ({
      ...prev,
      dashboardCustomTemplates: [...(prev.dashboardCustomTemplates ?? []), created],
      dashboardActiveTemplateId: created.id,
    }));
  }, [isMobile, preferences, setPreferences]);

  const deleteCustomTemplate = useCallback((id: string) => {
    setPreferences(prev => ({
      ...prev,
      dashboardCustomTemplates: (prev.dashboardCustomTemplates ?? []).filter(t => t.id !== id),
      dashboardActiveTemplateId: prev.dashboardActiveTemplateId === id ? undefined : prev.dashboardActiveTemplateId,
    }));
  }, [setPreferences]);

  const addWidget = (widgetId: string) => {
    const meta = OVERVIEW_WIDGETS[widgetId];
    if (!meta || activeWidgetIds.has(widgetId)) {
      setIsAddWidgetModalOpen(false);
      return;
    }
    saveLayout([...layout, toConfig(widgetId, meta.span, layout.length)]);
    setIsAddWidgetModalOpen(false);
  };

  const moveWidget = (widgetId: string, step: number) => {
    const index = layout.findIndex(widget => widget.id === widgetId);
    const target = index + step;
    if (index < 0 || target < 0 || target >= layout.length) return;
    const next = [...layout];
    next.splice(target, 0, next.splice(index, 1)[0]);
    saveLayout(next);
  };

  const galleryWidgets = useMemo<WidgetGalleryItem[]>(() => {
    const shown = new Set(layout.map(widget => widget.id));
    return allWidgets.flatMap(widget => {
      const meta = OVERVIEW_WIDGETS[widget.id];
      if (!meta) return [];
      return [{
        id: widget.id,
        name: meta.title,
        description: meta.purpose,
        icon: meta.icon,
        tab: meta.tab,
        span: meta.span,
        rows: meta.rows,
        isAdded: shown.has(widget.id),
      }];
    });
  }, [layout, allWidgets]);

  const dedupedTransferSuggestions = useMemo(() => {
    if (!isSummaryTab) return [];
    return selectedAccountIds.length === 0 ? review.transfers : review.transfers.filter(s => selectedAccountIds.includes(s.expenseTx.accountId) || selectedAccountIds.includes(s.incomeTx.accountId));
  }, [isSummaryTab, review.transfers, selectedAccountIds]);

  const dedupedBillSuggestions = useMemo(() => {
    if (!isSummaryTab) return [];
    return selectedAccountIds.length === 0 ? review.billMatches : review.billMatches.filter(s => selectedAccountIds.includes(s.transaction.accountId));
  }, [isSummaryTab, review.billMatches, selectedAccountIds]);

  const totalPendingMatchesCount = dedupedTransferSuggestions.length + dedupedBillSuggestions.length;
  const { notificationCount: billsDue } = useBillNotifications({ recurringTransactions, billsAndPayments, dismissedIds: usePreferencesSelector(p => p.dismissedBillNotifications) ?? EMPTY_IDS });

  const tasksDue = useMemo(() => {
    if (!isSummaryTab) return 0;
    const today = referenceDay;
    return Array.isArray(tasks) ? tasks.filter(task => task.status !== 'Done' && !!task.dueDate && task.dueDate <= today).length : 0;
  }, [isSummaryTab, tasks, referenceDay]);

  const incomeYesterday = useMemo(() => {
    if (!isSummaryTab) return 0;
    const day = new Date();
    day.setDate(day.getDate() - 1);
    const yesterday = toLocalISOString(day);
    return safeRound(analyticsTransactions.filter(tx => tx.date === yesterday && tx.type === 'income' && !tx.transferId && analyticsSelectedAccountIds.includes(tx.accountId)).reduce((sum, tx) => sum + convertToMain(tx.amount, tx.currency), 0), 2);
  }, [isSummaryTab, analyticsTransactions, analyticsSelectedAccountIds]);

  const openReview = useCallback(() => {
    setCurrentPage('Transactions');
    setUrlTab('review');
  }, [setCurrentPage]);

  const [matchesPreviewLikely, setMatchesPreviewLikely] = useState(false);
  const openMatches = useCallback((filter: 'all' | 'transfer' | 'bill' = 'all') => {
    setMatchesModalFilter(filter);
    setMatchesPreviewLikely(false);
    setMatchesModalOpen(true);
  }, []);
  // Quick "Approve likely" shows the same preview as the modal before anything is applied (P2-03).
  const previewLikelyMatches = useCallback(() => {
    setMatchesModalFilter('all');
    setMatchesPreviewLikely(true);
    setMatchesModalOpen(true);
  }, []);

  const heroParts = useMemo(() => {
    if (!isSummaryTab) return [];
    return [
      { label: 'Cash', value: eurToDisplay(cashAvailable) },
      { label: 'Investments', value: eurToDisplay(investmentsTotal) },
      { label: 'Property and other', value: eurToDisplay(Math.max(0, totalAssets - cashAvailable - investmentsTotal)) },
    ];
  }, [isSummaryTab, cashAvailable, investmentsTotal, totalAssets, eurToDisplay]);

  const priorityItems = useMemo(() => {
    if (!isSummaryTab) return [];
    const threeMonthsTile = lowestBalanceForecasts.find(tile => tile.period === 'Next 3 Months') ?? lowestBalanceForecasts[0];
    const lowestBalance = threeMonthsTile
      ? { date: threeMonthsTile.date, total: eurToDisplay(threeMonthsTile.lowestBalance) }
      : null;
    const nwChangeDisplay = netWorthChange !== null
      ? formatCurrency(eurToDisplay(netWorthChange), preferredCurrency)
      : null;
    return buildPriorityItems({
      lowestBalance,
      todayIso: toLocalISOString(new Date()),
      billsDue,
      pendingMatches: totalPendingMatchesCount,
      toCategorise,
      tasksDue,
      incomeYesterdayDisplay: incomeYesterday > 0 ? formatCurrency(eurToDisplay(incomeYesterday), preferredCurrency) : null,
      netWorthChangeDisplay: nwChangeDisplay,
      isNetWorthUp: netWorthChange !== null && netWorthChange > 0,
      topInsight: activeInsights[0] ?? null,
      isPrivate,
      formatAmount: amount => formatCurrency(amount, preferredCurrency),
    });
  }, [isSummaryTab, lowestBalanceForecasts, eurToDisplay, netWorthChange, preferredCurrency, billsDue, totalPendingMatchesCount, toCategorise, tasksDue, incomeYesterday, activeInsights, isPrivate]);

  const handleSelectPriority = useCallback((item: PriorityItem) => {
    switch (item.target) {
      case 'forecast':
        setCurrentPage('Forecasting');
        break;
      case 'bills':
        setCurrentPage('Schedule & Bills');
        break;
      case 'matches':
        openMatches('all');
        break;
      case 'review':
        openReview();
        break;
      case 'tasks':
        setCurrentPage('Tasks');
        break;
      case 'income':
        setCurrentPage('Transactions');
        break;
      case 'accounts':
        setCurrentPage('Accounts');
        break;
      case 'insight':
        if (item.page) setCurrentPage(item.page);
        else setUrlTab('upcoming');
        break;
    }
  }, [openMatches, openReview, setCurrentPage]);

  const handleQuickAction = useCallback((id: QuickActionId) => {
    switch (id) {
      case 'add-tx':
        handleOpenTransactionModal(undefined, 'expense');
        break;
      case 'transfer':
        handleOpenTransactionModal(undefined, 'transfer');
        break;
      case 'import':
        setCurrentPage('Data Management');
        break;
      case 'goals':
        setCurrentPage('Goals');
        break;
      case 'investments':
        setCurrentPage('Investments');
        break;
      case 'planning':
        setCurrentPage('Forecasting');
        break;
      case 'reports':
        setCurrentPage('Reports');
        break;
      case 'schedule':
        setCurrentPage('Schedule & Bills');
        break;
    }
  }, [handleOpenTransactionModal, setCurrentPage]);

  const handleQuickActionIdsChange = useCallback((ids: string[]) => {
    setPreferences(prev => ({ ...prev, dashboardQuickActionIds: ids }));
  }, [setPreferences]);

  const showQuickActions = preferences.dashboardShowQuickActions ?? true;
  const setShowQuickActions = useCallback((show: boolean) => {
    setPreferences(prev => ({ ...prev, dashboardShowQuickActions: show }));
  }, [setPreferences]);

  const gridItems = useMemo<WidgetGridItem[]>(() => layout.flatMap(entry => {
    const widget = allWidgets.find(item => item.id === entry.id);
    const meta = OVERVIEW_WIDGETS[entry.id];
    if (!widget || !meta || (entry.id === 'creditCardStatements' && creditCardStatements.length === 0)) return [];
    const Component = widget.component;
    return [{
      id: entry.id,
      title: meta.title,
      defaultSpan: meta.span,
      rows: entry.h ?? meta.rows,
      headless: meta.headless,
      render: size => (
        <WidgetErrorBoundary widgetTitle={meta.title}>
          <Suspense fallback={<Skeleton variant="card" />}>
            <Component {...widget.props} size={size} />
          </Suspense>
        </WidgetErrorBoundary>
      ),
    }];
  }), [layout, allWidgets, creditCardStatements.length]);

  const gridLayout = useMemo<WidgetLayoutItem[]>(() => layout.map(entry => ({
    id: entry.id,
    span: entry.w,
    rows: entry.h ?? OVERVIEW_WIDGETS[entry.id]?.rows ?? 3,
    pinned: entry.pinned,
    collapsed: entry.collapsed,
  })), [layout]);

  const handleGridChange = useCallback((next: WidgetLayoutItem[]) => {
    const existingById = new Map(layout.map(item => [item.id, item]));
    saveLayout(next.map((entry, index) => {
      const prev = existingById.get(entry.id);
      return toConfig(entry.id, entry.span, index, entry.rows, {
        pinned: entry.pinned ?? prev?.pinned,
        collapsed: entry.collapsed ?? prev?.collapsed,
      });
    }));
  }, [layout, saveLayout]);

  const customTemplates = preferences.dashboardCustomTemplates ?? EMPTY_CUSTOM_TEMPLATES;

  const page = (
    <div className="space-y-6 max-md:space-y-4">
      {isMobile ? (
        activeTab !== 'summary' ? (
          <div className="space-y-0.5">
            <h1 className="text-[1.875rem] font-extrabold leading-[2.2rem] tracking-[-0.02em] text-ink">{activeView.label}</h1>
            <p className="type-body text-muted">{activeView.blurb}.</p>
          </div>
        ) : null
      ) : (
        <>
          <PageHeader
            title="Overview"
            stats={[
              { label: 'Money in this month', icon: 'arrow_downward', value: eurToDisplay(monthFlow.income), format: 'money', currency: preferredCurrency, trend: dayTrends.income, badge: monthDeltas.income.badge, badgeTitle: `Money in, ${monthDeltas.since}`, badgeTone: monthDeltas.income.tone },
              { label: 'Money out this month', icon: 'arrow_upward', value: eurToDisplay(monthFlow.spending), format: 'money', currency: preferredCurrency, trend: dayTrends.spending, badge: monthDeltas.spending.badge, badgeTitle: `Money out, ${monthDeltas.since}`, badgeTone: monthDeltas.spending.tone },
              { label: 'Saved this month', icon: 'savings', value: monthFlow.income > 0 ? ((monthFlow.income - monthFlow.spending) / monthFlow.income) * 100 : 0, format: 'percent', badge: monthDeltas.saved.badge, badgeTitle: `Share saved, ${monthDeltas.since}`, badgeTone: monthDeltas.saved.tone },
            ]}
            className="!mb-0"
          />
          {activeTab !== 'summary' && <p className="type-sentence !mt-1 text-muted md:!mt-2">{activeView.blurb}.</p>}
        </>
      )}
      {activeTab === 'summary' && (
        <DashboardSummarySection
          isMobile={isMobile}
          monthInDisplay={eurToDisplay(monthFlow.income)}
          monthOutDisplay={eurToDisplay(monthFlow.spending)}
          monthSavedPct={monthFlow.income > 0 ? ((monthFlow.income - monthFlow.spending) / monthFlow.income) * 100 : 0}
          firstName={user.firstName}
          priorityItems={priorityItems}
          aiReady={aiReady}
          onOpenAssistant={onOpenAssistant}
          onSelectPriority={handleSelectPriority}
          showQuickActions={showQuickActions && !isMobile}
          isEditMode={isEditMode}
          onHideQuickActions={() => setShowQuickActions(false)}
          quickActionIds={preferences.dashboardQuickActionIds}
          onQuickActionIdsChange={handleQuickActionIdsChange}
          onQuickAction={handleQuickAction}
          isFirstVisit={isFirstVisit}
          setCurrentPage={setCurrentPage}
          openMatches={openMatches}
          openReview={openReview}
          totalPendingMatchesCount={totalPendingMatchesCount}
          transferCount={dedupedTransferSuggestions.length}
          billCount={dedupedBillSuggestions.length}
          likelyCount={review.likelyCount}
          dismissAllMatches={review.dismissAll}
          confirmLikelyMatches={previewLikelyMatches}
          netWorthDisplay={eurToDisplay(netWorth)}
          netWorthChangeDisplay={netWorthChange === null ? null : eurToDisplay(netWorthChange)}
          periodLabel={periodLabel}
          heroParts={heroParts}
          debtsDisplay={eurToDisplay(Math.abs(totalDebt))}
          preferredCurrency={preferredCurrency}
          toCategorise={toCategorise}
          billsDue={billsDue}
          tasksDue={tasksDue}
          onInspect={handleInspect}
        />
      )}

      <DashboardFilterToolbar
        isMobile={isMobile}
        accounts={accounts}
        selectedAccountIds={selectedAccountIds}
        setSelectedAccountIds={setSelectedAccountIds}
        duration={duration}
        setDuration={setDuration}
        forecastDuration={forecastDuration}
        setForecastDuration={setForecastDuration}
        showForecast={showForecast}
        setShowForecast={setShowForecast}
        showGoals={showGoals}
        setShowGoals={setShowGoals}
        showLifeEvents={showLifeEvents}
        setShowLifeEvents={setShowLifeEvents}
        onManageLifeEvents={() => setLifeEventsOpen(true)}
        isEditMode={isEditMode}
        setIsEditMode={setIsEditMode}
        setIsAddWidgetModalOpen={setIsAddWidgetModalOpen}
        setPhoneEditOpen={setPhoneEditOpen}
        activeTabLabel={activeView.label}
        activeTemplateId={preferences.dashboardActiveTemplateId}
        customTemplates={customTemplates}
        onApplyTemplate={applyTemplate}
        onSaveCustomTemplate={saveCustomTemplate}
        onDeleteCustomTemplate={deleteCustomTemplate}
        onRestoreDefaults={restoreDefaults}
        showQuickActions={showQuickActions}
        onToggleQuickActions={setShowQuickActions}
      />

      {gridItems.length === 0 ? (
        <EmptyState
          icon="dashboard-square-add"
          title={`Nothing on ${activeView.label} yet`}
          description={`${activeView.blurb}. Add a widget to build this view.`}
          actionLabel="Add a widget"
          onAction={() => setIsAddWidgetModalOpen(true)}
          className="py-16"
        />
      ) : isMobile ? (
        <div className="space-y-4">
          {gridItems.map(item => {
            const entry = layout.find(w => w.id === item.id);
            const collapsed = Boolean(entry?.collapsed);
            const pinned = Boolean(entry?.pinned);
            const meta = OVERVIEW_WIDGETS[item.id];
            const height = collapsed ? undefined : meta.phoneHeight;
            if (meta.headless && !collapsed) {
              return (
                <section key={item.id} aria-label={item.title} className="overflow-hidden rounded-[30px] [&:has([data-empty-card])]:!h-auto" style={height ? { height } : undefined}>
                  <WidgetBody size="m" className="w-full [&:has([data-empty-card])]:!h-auto">{item.render('m')}</WidgetBody>
                </section>
              );
            }
            return (
              <section key={item.id} aria-label={item.title} className="flex flex-col overflow-hidden rounded-[var(--radius-xl)] surface-card p-5" style={{ height }}>
                <div className={`flex shrink-0 items-center gap-2 ${collapsed ? '' : 'mb-3'}`}>
                  <h2 className="type-card-title min-w-0 flex-1 truncate text-ink">{item.title}</h2>
                  {pinned && (
                    <span aria-label="Pinned" className="inline-flex shrink-0 items-center text-primary">
                      <Icon name="pin" size={14} />
                    </span>
                  )}
                  <IconButton
                    icon={collapsed ? 'chevron_down' : 'chevron_up'}
                    label={collapsed ? `Expand ${item.title}` : `Collapse ${item.title}`}
                    onPress={() => toggleCollapseWidget(item.id)}
                  />
                </div>
                {!collapsed && <WidgetBody size="m" className="min-h-0 flex-1">{item.render('m')}</WidgetBody>}
              </section>
            );
          })}
        </div>
      ) : (
        <WidgetGrid
          key={activeTab}
          className={isFirstVisit ? 'crystal-stagger-grid' : undefined}
          items={gridItems}
          layout={gridLayout}
          onLayoutChange={handleGridChange}
          isEditing={isEditMode}
          onRemove={removeWidget}
          onTogglePin={togglePinWidget}
          onToggleCollapse={toggleCollapseWidget}
        />
      )}
    </div>
  );

  return (
    <div className="relative">
      {isTransactionModalOpen && (
        <AddTransactionModal
          onClose={handleCloseTransactionModal}
          onSave={(data, toDelete) => handleSavePostedTransaction(data, toDelete)}
          accounts={accounts}
          incomeCategories={incomeCategories}
          expenseCategories={expenseCategories}
          transactionToEdit={editingTransaction}
          transactions={transactions}
          tags={tags}
          userProfile={user}
          initialType={initialQuickType ?? initialModalData.initialType}
          initialFromAccountId={initialModalData.initialFromAccountId}
          initialToAccountId={initialModalData.initialToAccountId}
          initialCategory={initialModalData.initialCategory}
          initialDetails={initialModalData.initialDetails}
        />
      )}
      <TransactionDetailModal
        isOpen={isDetailModalOpen}
        onClose={() => setDetailModalOpen(false)}
        title={modalTitle}
        transactions={modalTransactions}
        accounts={accounts}
        tags={tags}
        onEdit={handleEditTransaction}
        onDelete={handleDeleteTransactions}
      />
      <AddWidgetModal
        isOpen={isAddWidgetModalOpen}
        onClose={() => setIsAddWidgetModalOpen(false)}
        widgets={galleryWidgets}
        activeTab={activeTab}
        viewLabel={activeView.label}
        onAddWidget={addWidget}
      />

      {isMobile && onSyncBanks ? <PullToRefresh onRefresh={async () => { await onSyncBanks(); }}>{page}</PullToRefresh> : page}

      <BottomSheet
        isOpen={isPhoneEditOpen}
        onClose={() => setPhoneEditOpen(false)}
        title={`Customise ${activeView.label}`}
        footer={
          <div className="flex flex-col gap-2">
            <Button block size="lg" variant="secondary" icon="add" onPress={() => setIsAddWidgetModalOpen(true)} isDisabled={galleryWidgets.every(w => w.isAdded)}>Add a widget</Button>
            <Button block size="md" variant="ghost" icon="restore" onPress={() => { restoreDefaults(); setPhoneEditOpen(false); }}>Restore defaults</Button>
          </div>
        }
      >
        <div className="mb-3 border-b border-line pb-3">
          <Switch isSelected={showQuickActions} onChange={setShowQuickActions}>
            Show quick actions
          </Switch>
        </div>
        <ul className="divide-y divide-line">
          {layout.map((entry, index) => (
            <li key={entry.id} className="flex min-h-14 items-center gap-1">
              <span className="type-body-strong min-w-0 flex-1 truncate text-ink">{OVERVIEW_WIDGETS[entry.id].title}</span>
              <IconButton icon="pin" label={entry.pinned ? `Unpin ${OVERVIEW_WIDGETS[entry.id].title}` : `Pin ${OVERVIEW_WIDGETS[entry.id].title}`} onPress={() => togglePinWidget(entry.id)} className={entry.pinned ? 'bg-primary-soft text-primary' : undefined} />
              <IconButton icon={entry.collapsed ? 'chevron_down' : 'chevron_up'} label={entry.collapsed ? `Expand ${OVERVIEW_WIDGETS[entry.id].title}` : `Collapse ${OVERVIEW_WIDGETS[entry.id].title}`} onPress={() => toggleCollapseWidget(entry.id)} />
              <IconButton icon="arrow_upward" label={`Move ${OVERVIEW_WIDGETS[entry.id].title} up`} isDisabled={index === 0} onPress={() => moveWidget(entry.id, -1)} />
              <IconButton icon="arrow_downward" label={`Move ${OVERVIEW_WIDGETS[entry.id].title} down`} isDisabled={index === layout.length - 1} onPress={() => moveWidget(entry.id, 1)} />
              <IconButton icon="visibility_off" label={`Hide ${OVERVIEW_WIDGETS[entry.id].title}`} onPress={() => removeWidget(entry.id)} />
            </li>
          ))}
        </ul>
      </BottomSheet>

      <LifeEventsDialog isOpen={isLifeEventsOpen} onClose={() => setLifeEventsOpen(false)} events={lifeEvents} onSave={saveLifeEvent} onDelete={deleteLifeEvent} today={toLocalISOString(new Date())} />

      <PendingMatchesModal isOpen={isMatchesModalOpen} onClose={() => setMatchesModalOpen(false)} initialFilter={matchesModalFilter} previewLikely={matchesPreviewLikely} onOpenFullQueue={openReview} />

      <OverviewInspectors
        active={inspector}
        onClose={() => setInspector(null)}
        currency={preferredCurrency}
        accounts={accounts}
        transactions={transactions}
        recentTransactions={recentTransactions}
        conversionRates={conversionRates}
        toDisplay={toPreferred}
        eurToDisplay={eurToDisplay}
        displayToEur={displayToEur}
        onOpenAccount={onOpenAccount}
        setCurrentPage={setCurrentPage}
        onAddTransaction={() => handleOpenTransactionModal()}
        onTransactionClick={handleTransactionClick}
        onQuickCategorize={handleQuickCategorize}
        expenseCategories={expenseCategories}
        analyticsSelectedAccountIds={analyticsSelectedAccountIds}
        onCategoryClick={handleCategoryClick}
        periodFlow={{
          income: eurToDisplay(income),
          expenses: eurToDisplay(expenses),
          incomeChange,
          expenseChange,
          buckets: periodFlowBuckets,
        }}
        calendarTransactions={calendarTransactions}
        onCalendarDay={handleCalendarDay}
        budgets={budgets}
        onBudgetClick={handleBudgetClick}
        filteredTransactions={filteredTransactions}
        incomeCategories={incomeCategories}
        financialHealth={financialHealth}
        investmentSnapshot={investmentSnapshot}
        keyRatiosData={keyRatiosData}
        assetAllocation={{
          assetGroups,
          liabilityGroups,
          totalAssets: globalTotalAssets,
          totalDebt: globalTotalDebt,
        }}
        netWorthDisplay={eurToDisplay(netWorth)}
        netWorthChangeDisplay={netWorthChange === null ? null : eurToDisplay(netWorthChange)}
        periodLabel={periodLabel}
        heroParts={heroParts}
        debtsDisplay={eurToDisplay(Math.abs(totalDebt))}
        needsYouItems={[
          { id: 'categorise', label: 'To categorise', count: toCategorise, onOpen: openReview },
          { id: 'transfers', label: 'Transfers to match', count: dedupedTransferSuggestions.length, onOpen: () => openMatches('transfer') },
          { id: 'bill-matches', label: 'Bills to match', count: dedupedBillSuggestions.length, onOpen: () => openMatches('bill') },
          { id: 'bills', label: 'Bills due soon', count: billsDue, onOpen: () => setCurrentPage('Schedule & Bills') },
          { id: 'tasks', label: 'Tasks due', count: tasksDue, onOpen: () => setCurrentPage('Tasks') },
        ]}
        likelyCount={review.likelyCount}
        onConfirmLikely={previewLikelyMatches}
        safeToSpend={safeToSpend}
        onCushionChange={setCushion}
        netWorthData={netWorthData}
        goals={financialGoals}
        duration={duration}
        setDuration={setDuration}
        forecastDuration={forecastDuration}
        setForecastDuration={setForecastDuration}
        showForecast={showForecast}
        setShowForecast={setShowForecast}
        showGoals={showGoals}
        setShowGoals={setShowGoals}
        showLifeEvents={showLifeEvents}
        setShowLifeEvents={setShowLifeEvents}
        onManageLifeEvents={() => setLifeEventsOpen(true)}
        snapshot={{
          netWorth: eurToDisplay(netWorth),
          cashAvailable: eurToDisplay(cashAvailable),
          assets: eurToDisplay(totalAssets),
          liabilities: eurToDisplay(Math.abs(totalDebt)),
          investments: eurToDisplay(investmentsTotal),
          monthlyIncome: eurToDisplay(income),
          monthlyExpenses: eurToDisplay(expenses),
          savingsRate,
          netWorthDelta: netWorthChange !== null ? eurToDisplay(netWorthChange) : null,
          periodLabel,
          incomeDeltaBadge: incomeChange,
          expenseDeltaBadge: expenseChange,
          savingsDeltaBadge: monthDeltas.saved.badge,
        }}
        opportunities={opportunities}
        timelineDays={timelineDays}
        watchlist={{
          entries: watchlistEntries,
          options: watchlistOptions,
          onAdd: addWatchlistItem,
          onRemove: removeWatchlistItem,
          onMove: moveWatchlistItem,
          onPinDefaults: pinDefaultWatchlist,
        }}
        cashFlowHorizons={cashFlowHorizons}
        next30={next30}
        lowestBalanceForecasts={lowestBalanceForecasts}
        activeInsights={activeInsights}
        onDismissInsight={dismissInsight}
        creditCardStatements={creditCardStatements}
        agendaTasks={tasks}
        agendaRecurring={allRecurringItems}
        agendaBills={billsAndPayments}
        agendaOverrides={recurringTransactionOverrides}
        onAgendaTaskUpdate={saveTask}
        onAgendaProcessItem={handleProcessItem}
      />
    </div>
  );
};

export default React.memo(Dashboard);
