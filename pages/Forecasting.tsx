import { useSeriesOverrideReview } from '../hooks/useSeriesOverrideReview';
import React, { useEffect, useMemo, useState } from 'react';
import { useLocalDate } from '../hooks/useLocalDay';
import { toast } from 'sonner';
import type { BillPayment, FinancialGoal, RecurringTransaction } from '../types';
import { formatCurrency, parseLocalDate, round2, getMainCurrency } from '../utils';
import { sortAccountsByType } from '../utils/accountsModel';
import { buildDailyBalanceDeltas } from '../utils/balanceEngine';
import EditRecurrenceModal from '../components/EditRecurrenceModal';
import ForecastDayPanel from '../components/ForecastDayPanel';
import TransactionDetailModal from '../components/TransactionDetailModal';
import ForecastHorizonChart, { type ChartLine } from '../components/ForecastHorizonChart';
import ForecastList from '../components/ForecastList';
import GoalScenarioModal from '../components/GoalScenarioModal';
import PageHeader, { type PageStat } from '../components/PageHeader';
import EventDetailSheet, { GoalEventDetailSheet } from '../components/EventDetailSheet';
import RecurringOverrideModal from '../components/RecurringOverrideModal';
import RecurringTransactionModal from '../components/RecurringTransactionModal';
import SpendingAllowanceModal from '../components/SpendingAllowanceModal';
import SpendingAllowancePanel from '../components/SpendingAllowancePanel';
import { applyOccurrenceAction, withOverride } from '../utils/occurrenceOverrides';
import { isSpendingAllowance } from '../utils/spendingAllowances';
import { forecastAllowanceCoverage } from '../utils/spendingIntelligence';
import { Button, IconButton } from '../components/ui/Actions';
import { AmountInput, Switch } from '../components/ui/Fields';
import Icon from '../components/ui/Icon';
import { Badge } from '../components/ui/Display';
import { Amount } from '../components/ui/Money';
import { ConfirmDialog, Popover } from '../components/ui/Overlays';
import { MultiSelect } from '../components/ui/Pickers';
import SegmentedControl from '../components/ui/SegmentedControl';
import { EmptyState } from '../components/ui/States';
import { useInsightsView } from '../contexts/InsightsViewContext';
import { useInvoicesContext, useAccountsContext, usePreferencesContext, useTransactionsContext, useWarrantsContext } from '../contexts/DomainProviders';
import { useBudgetsContext, useCategoryContext, useGoalsContext, useScheduleContext, useTagsContext } from '../contexts/FinancialDataContext';
import { useIsMobile } from '../hooks/useIsMobile';
import { useLocalStorage } from '../hooks/useLocalStorage';
import { cn } from '../lib/utils';
import AccountLiquidityPanel from '../components/AccountLiquidityPanel';
import ForecastWaterfall from '../components/ForecastWaterfall';
import AnnualPlannerPanel from '../components/AnnualPlannerPanel';
import ScenarioStudioPanel from '../components/ScenarioStudioPanel';
import { ForecastSnapshotsPanel } from '../components/ForecastSnapshotsPanel';
import type { AnnualDraftIntention } from '../utils/annualPlanner';
import { computeAccountLiquidity } from '../utils/forecastLiquidity';
import { appendForecastSnapshot, createForecastSnapshot, shouldCaptureAutoSnapshot } from '../utils/forecastSnapshots';
import { computeScenarioBaselineRevision, evaluateScenarioProjection } from '../utils/scenarioStudio';
import {
  aggregateForecastBuckets, assumptionsForMode, buildForecastWaterfall, CHART_GRANULARITIES, computeCommandDiagnostics, FORECAST_MODE_DETAILS, FORECAST_MODES,
  type ChartGranularity, type ForecastMode,
} from '../utils/forecastCommandModel';
import {
  accountingBridge, blockedContractualMoves, forecastScopeAccounts, projectionImpact, FORECAST_RANGES, NO_ASSUMPTIONS, mergeWarrantTaxBills, WEEKLY_AFTER_DAYS, biggestAhead, bufferSuggestions, drivers, isDerivedBill, forecastBubbles, forecastRateGaps, hasUnassignedForecastMovements, isForecastCashAccount, forecastFromData, hasAssumptions, horizonSummary, lowestPoints, nextIncomeAfter, previewSeriesEdit, recurrenceScopeCounts, rangeEnd, rangeFromDuration, transferSuggestions,
  type Assumptions, type BufferSuggestion, type Bubble, type ForecastEvent, type ForecastRange, type TransferSuggestion,
} from '../utils/forecastModel';
import { addDays, iso, makeConverter, moveFuture, moveSeries, parseAmountInput, type Occurrence } from '../utils/scheduleModel';

const SUBVIEWS = [
  { id: 'overview', label: 'Overview' },
  { id: 'liquidity', label: 'Liquidity & health' },
  { id: 'annual', label: 'Annual plan' },
  { id: 'scenarios', label: 'Scenarios' },
  { id: 'accuracy', label: 'Snapshots & accuracy' },
];
const VIEWS = [{ id: 'chart', label: 'Chart' }, { id: 'list', label: 'List' }];
const LEGEND = [
  { label: 'Money in', shape: 'rounded-full', colour: 'var(--money-in)' },
  { label: 'Money out', shape: 'rounded-full', colour: 'var(--ink)' },
  { label: 'Fixed: loans, cards, goals', shape: 'rounded-[3px]', colour: 'var(--chart-1)' },
  { label: 'Estimated / conditional', shape: 'rounded-full', colour: 'var(--chart-4)' },
];
const LINE_COLOURS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)'];
const BUFFER_STEP = 100;

const shortDay = (date: string) => parseLocalDate(date).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

type Pending = { event: ForecastEvent; toDate: string };

/** Talvo's cash horizon (D-010): when money comes and goes, and what to move to stay above your buffer. */
const Forecasting: React.FC = () => {
  const { accounts } = useAccountsContext();
  const { transactions } = useTransactionsContext();
  const { tags } = useTagsContext();
  const { warrants } = useWarrantsContext();
  const { financialGoals, goalOrder, saveFinancialGoal } = useGoalsContext();
  const { incomeCategories, expenseCategories } = useCategoryContext();
  const { budgets } = useBudgetsContext();
  const { activeGoalIds, setActiveGoalIds } = useInsightsView();
  const { preferences, setPreferences } = usePreferencesContext();
  const convert = useMemo(() => makeConverter(getMainCurrency(), preferences.conversionRates),
    [preferences.currency, preferences.conversionRates]);
  const {
    recurringTransactions, recurringTransactionOverrides, billsAndPayments, forecastScenarios, loanPaymentOverrides,
    saveRecurringTransaction, deleteRecurringTransaction, saveRecurringOverride, deleteRecurringOverride, saveBillPayment, deleteBillPayment, saveForecastScenario, deleteForecastScenario,
  } = useScheduleContext();
  const isPhone = useIsMobile();

  const [accountScope, setSelectedAccountIds] = useState<string[]>();
  const [range, setRange] = useState<ForecastRange>(rangeFromDuration(preferences.defaultForecastPeriod));
  const [subview, setSubview] = useLocalStorage<'overview' | 'liquidity' | 'annual' | 'scenarios' | 'accuracy'>('crystal-forecast-subview', 'overview');
  const [forecastMode, setForecastMode] = useLocalStorage<ForecastMode>('crystal-forecast-mode', 'expected');
  const [activeScenarioId, setActiveScenarioId] = useLocalStorage<string | null>('crystal-forecast-active-scenario', null);
  const [granularity, setGranularity] = useLocalStorage<ChartGranularity>('crystal-forecast-granularity', 'daily');
  const [showCashOnly, setShowCashOnly] = useLocalStorage<boolean>('crystal-forecast-cash-only', false);
  const [compareBaseline, setCompareBaseline] = useLocalStorage<boolean>('crystal-forecast-compare-baseline', false);
  const [draftIntentions, setDraftIntentions] = useLocalStorage<AnnualDraftIntention[]>('crystal-annual-draft-intentions', []);
  const [view, setView] = useState('chart');
  const [showGoals, setShowGoals] = useLocalStorage<boolean>('crystal-forecast-show-goals', true);
  const [splitAccounts, setSplitAccounts] = useLocalStorage<boolean>('crystal-forecast-split-accounts', false);
  const [showHistory, setShowHistory] = useLocalStorage<boolean>('crystal-forecast-show-history', false);
  const [panel, setPanel] = useState<{ date: string; events: ForecastEvent[]; title?: string } | null>(null);
  const [pendingMove, setPendingMove] = useState<Pending | null>(null);
  const [confirming, setConfirming] = useState<BufferSuggestion | null>(null);
  const [dismissed, setDismissed] = useLocalStorage<string[]>('crystal-forecast-dismissed', []);
  const [editChoice, setEditChoice] = useState<ForecastEvent | null>(null);
  const [overrideItem, setOverrideItem] = useState<Occurrence | null>(null);
  const [detailEvent, setDetailEvent] = useState<ForecastEvent | null>(null);
  const ledgerIds = detailEvent?.ledgerTransactionIds;
  const ledgerDetails = ledgerIds ? transactions.filter(tx => ledgerIds.includes(tx.id)) : [];
  const transactionDates = useMemo(() => new Map(transactions.map(tx => [tx.id, tx.date])), [transactions]);
  const [editingRecurring, setEditingRecurring] = useState<(Omit<RecurringTransaction, 'id'> & { id?: string }) | null>(null);
  const [pendingEndedRecurring, setPendingEndedRecurring] = useState<RecurringTransaction | null>(null);
  const [editingBill, setEditingBill] = useState<(Omit<BillPayment, 'id'> & { id?: string }) | null>(null);
  const [formMode, setFormMode] = useState<'recurring' | 'one-time' | null>(null);
  const [formDate, setFormDate] = useState<string | undefined>();
  const [editingGoal, setEditingGoal] = useState<FinancialGoal | null>(null);
  const [customAssumptions, setCustomAssumptions] = useState<Assumptions>(NO_ASSUMPTIONS);
  const [showAllowances, setShowAllowances] = useState(false);
  const [editingAllowance, setEditingAllowance] = useState<RecurringTransaction | null>(null);
  const [allowanceModalOpen, setAllowanceModalOpen] = useState(false);

  const safeMode: ForecastMode = forecastMode === 'committed' || forecastMode === 'expected' || forecastMode === 'conservative' || forecastMode === 'custom'
    ? forecastMode
    : 'expected';
  const safeSubview: 'overview' | 'liquidity' | 'annual' | 'scenarios' | 'accuracy' =
    subview === 'liquidity' || subview === 'annual' || subview === 'scenarios' || subview === 'accuracy' ? subview : 'overview';
  const activeScenario = useMemo(
    () => (activeScenarioId ? forecastScenarios.find(s => s.id === activeScenarioId) ?? null : null),
    [activeScenarioId, forecastScenarios],
  );
  const safeGranularity: ChartGranularity = granularity === 'weekly' || granularity === 'monthly' ? granularity : 'daily';

  const assumptions = useMemo(
    () => assumptionsForMode(safeMode, customAssumptions),
    [safeMode, customAssumptions],
  );
  const selectForecastMode = (next: ForecastMode) => {
    setForecastMode(next);
    if (next === 'custom' && !hasAssumptions(customAssumptions)) {
      setCustomAssumptions(assumptionsForMode(safeMode, customAssumptions));
    }
  };
  const updateCustomAssumptions = (updater: (prev: Assumptions) => Assumptions) => {
    setCustomAssumptions(prev => updater(safeMode === 'custom' ? prev : assumptions));
    if (safeMode !== 'custom') setForecastMode('custom');
  };

  useEffect(() => setRange(rangeFromDuration(preferences.defaultForecastPeriod)), [preferences.defaultForecastPeriod]);

  const today = useLocalDate();
  const cushion = preferences.safeToSpendCushion ?? 0;
  const setCushion = (amount: number) => setPreferences(prev => ({ ...prev, safeToSpendCushion: Math.max(0, round2(amount)) }));

  const selectedAccounts = useMemo(() => forecastScopeAccounts(accounts, accountScope), [accounts, accountScope]);
  const selectedAccountIds = useMemo(() => selectedAccounts.map(account => account.id), [selectedAccounts]);
  const end = useMemo(() => rangeEnd(range, today), [range, today]);

  const { invoices } = useInvoicesContext();
  const allBills = useMemo<BillPayment[]>(
    () => mergeWarrantTaxBills(billsAndPayments, warrants, selectedAccounts, accounts),
    [billsAndPayments, warrants, selectedAccounts, accounts]
  );

  const baselineProjection = useMemo(() => {
    return forecastFromData(
      { recurring: recurringTransactions, overrides: recurringTransactionOverrides, bills: allBills, invoices, categories: expenseCategories, accounts, transactions, loanPaymentOverrides },
      selectedAccounts, financialGoals, activeGoalIds, today, end, convert, NO_ASSUMPTIONS,
      { goalOrder, globalCushion: cushion, cushionPolicy: preferences.goalReserveCushionPolicy },
    );
  }, [recurringTransactions, recurringTransactionOverrides, allBills, invoices, expenseCategories, accounts, transactions, loanPaymentOverrides, today, end, selectedAccounts, financialGoals, activeGoalIds, convert, goalOrder, cushion, preferences.goalReserveCushionPolicy]);

  const projection = useMemo(() => {
    if (activeScenario) {
      return evaluateScenarioProjection({
        data: { recurring: recurringTransactions, overrides: recurringTransactionOverrides, bills: allBills, invoices, categories: expenseCategories, accounts, transactions, loanPaymentOverrides },
        selectedAccounts, goals: financialGoals, activeGoalIds, today, end, convert, scenario: activeScenario,
        goalOrder, globalCushion: cushion, cushionPolicy: preferences.goalReserveCushionPolicy,
      });
    }
    if (safeMode === 'expected' && !hasAssumptions(assumptions)) return baselineProjection;
    return forecastFromData(
      { recurring: recurringTransactions, overrides: recurringTransactionOverrides, bills: allBills, invoices, categories: expenseCategories, accounts, transactions, loanPaymentOverrides },
      selectedAccounts, financialGoals, activeGoalIds, today, end, convert, assumptions,
      { goalOrder, globalCushion: cushion, cushionPolicy: preferences.goalReserveCushionPolicy },
    );
  }, [activeScenario, safeMode, assumptions, baselineProjection, recurringTransactions, recurringTransactionOverrides, allBills, invoices, expenseCategories, accounts, transactions, loanPaymentOverrides, today, end, selectedAccounts, financialGoals, activeGoalIds, convert, goalOrder, cushion, preferences.goalReserveCushionPolicy]);

  const summary = useMemo(() => horizonSummary(projection, cushion), [projection, cushion]);
  const baselineRevision = useMemo(
    () =>
      computeScenarioBaselineRevision({
        accounts,
        recurringTransactions,
        recurringTransactionOverrides,
        billsAndPayments: allBills,
        financialGoals,
        activeGoalIds,
        rates: preferences.conversionRates,
      }),
    [accounts, recurringTransactions, recurringTransactionOverrides, allBills, financialGoals, activeGoalIds, preferences.conversionRates],
  );

  // Bounded in-app scheduled snapshot capture always records canonical baseline on current scope (P7-03)
  useEffect(() => {
    const cfg = preferences.forecastSnapshotConfig;
    const existing = preferences.forecastSnapshots ?? [];
    if (!shouldCaptureAutoSnapshot(cfg, existing, today)) return;
    if (selectedAccounts.length === 0) return;
    const snap = createForecastSnapshot({
      projection: baselineProjection,
      scopeAccounts: selectedAccounts,
      recurringTransactions,
      scenarioId: 'baseline',
      scenarioName: 'Baseline',
      modeLabel: FORECAST_MODE_DETAILS.expected.label,
      assumptions: NO_ASSUMPTIONS,
      baselineRevision,
      conversionRates: preferences.conversionRates,
      today,
      targetEndDate: end,
      sourceType: 'scheduled',
    });
    const next = appendForecastSnapshot(existing, snap, cfg?.maxRetained ?? 24);
    setPreferences(prev => ({
      ...prev,
      forecastSnapshots: next,
      forecastSnapshotConfig: {
        cadence: cfg?.cadence ?? 'off',
        maxRetained: cfg?.maxRetained ?? 24,
        lastAutoSnapshotDate: iso(today),
      },
    }));
  }, [preferences.forecastSnapshotConfig, preferences.forecastSnapshots, preferences.conversionRates, today, selectedAccounts, baselineProjection, recurringTransactions, baselineRevision, end, setPreferences]);
  const bridge = useMemo(() => accountingBridge(projection, selectedAccounts, undefined, convert), [projection, selectedAccounts, convert]);
  const waterfall = useMemo(() => buildForecastWaterfall(projection, selectedAccounts, bridge), [projection, selectedAccounts, bridge]);
  const liquidity = useMemo(
    () => computeAccountLiquidity({ projection, accounts: selectedAccounts, convert, globalCushion: cushion, rates: preferences.conversionRates }),
    [projection, selectedAccounts, convert, cushion, preferences.conversionRates],
  );
  const commandDiag = useMemo(
    () => computeCommandDiagnostics(projection, baselineProjection, liquidity),
    [projection, baselineProjection, liquidity],
  );
  const peakInTransit = useMemo(() => round2(Math.max(0, ...projection.days.map(day => day.inTransit ?? 0))), [projection.days]);
  const isWeekly = projection.days.length > WEEKLY_AFTER_DAYS;
  const bubbles = useMemo(() => forecastBubbles(projection.events, isWeekly, today), [projection.events, isWeekly, today]);
  const movers = useMemo(() => drivers(projection.events, 5), [projection.events]);
  const biggest = useMemo(() => biggestAhead(projection.events, 6), [projection.events]);
  const lows = useMemo(() => lowestPoints(projection.days, today), [projection.days, today]);
  const missingForecastRates = forecastRateGaps(projection, selectedAccounts, preferences.conversionRates);
  const hasMissingRates = missingForecastRates.length > 0;
  const hasMissingAccounts = !!projection.missingCommitmentAccountIds?.length;
  const hasUnassigned = hasUnassignedForecastMovements(projection);
  const hasNonCashAccounts = selectedAccounts.some(account => !isForecastCashAccount(account));
  const hasIncompleteCoverage = hasMissingRates || hasMissingAccounts || hasUnassigned || hasNonCashAccounts;
  const allSuggestions = useMemo(() => hasIncompleteCoverage ? [] : bufferSuggestions(projection, cushion, 12), [projection, cushion, hasIncompleteCoverage]);
  const suggestions = useMemo(() => allSuggestions.filter(item => !dismissed.includes(item.id)).slice(0, 4), [allSuggestions, dismissed]);
  const blockedContracts = useMemo(() => hasIncompleteCoverage ? [] : blockedContractualMoves(projection, cushion), [projection, cushion, hasIncompleteCoverage]);
  const allTransferFixes = useMemo(() => hasIncompleteCoverage ? [] : transferSuggestions(projection, selectedAccounts, 3, { globalCushion: cushion }), [projection, selectedAccounts, hasIncompleteCoverage, cushion]);
  const transferFixes = useMemo(() => allTransferFixes.filter(item => !dismissed.includes(item.id)), [allTransferFixes, dismissed]);
  const dismissedCount = (allSuggestions.length - allSuggestions.filter(item => !dismissed.includes(item.id)).length)
    + (allTransferFixes.length - transferFixes.length);

  const markers = useMemo(() => (showGoals ? projection.events
    .filter(event => event.goalOccurrence?.sourceId.endsWith(':target'))
    .map(event => ({ date: event.date, label: event.description })) : []), [showGoals, projection.events]);

  const chartDays = useMemo(() => {
    if (!showHistory || projection.days.length === 0) return projection.days;
    const todayDay = projection.days[0];
    const txByDateAndAccount = buildDailyBalanceDeltas(selectedAccounts, transactions, todayDay.date, convert);

    const runningByAccount: Record<string, number> = { ...projection.startByAccount };
    const historyDays: typeof projection.days = [];
    const cursor = new Date(today.getFullYear(), today.getMonth(), today.getDate());

    for (let step = 1; step <= 30; step += 1) {
      const dateAtCursor = iso(cursor);
      const deltasOnCursor = txByDateAndAccount.get(dateAtCursor);
      if (deltasOnCursor) {
        for (const [acctId, delta] of deltasOnCursor.entries()) {
          runningByAccount[acctId] = round2((runningByAccount[acctId] ?? 0) - delta);
        }
      }
      cursor.setDate(cursor.getDate() - 1);
      const prevIso = iso(cursor);
      const byAccountSnap = { ...runningByAccount };
      const total = round2(Object.values(byAccountSnap).reduce((s, v) => s + v, 0));
      historyDays.unshift({
        date: prevIso,
        total,
        byAccount: byAccountSnap,
        net: 0,
        events: [],
      });
    }
    return [...historyDays, ...projection.days];
  }, [showHistory, projection.days, projection.startByAccount, selectedAccounts, transactions, today, convert]);

  const accountLines = useMemo<ChartLine[] | undefined>(() => {
    if (!splitAccounts || selectedAccounts.length < 2) return undefined;
    return selectedAccounts.map((account, index) => ({
      id: account.id,
      name: account.name,
      colour: LINE_COLOURS[index % LINE_COLOURS.length],
      values: chartDays.map(day => day.byAccount[account.id] ?? 0),
    }));
  }, [splitAccounts, selectedAccounts, chartDays]);

  const hasComparisonOverlay = !!activeScenario || safeMode !== 'expected';

  const chartBuckets = useMemo(() => {
    if (safeGranularity === 'daily') return undefined;
    return aggregateForecastBuckets(
      chartDays,
      safeGranularity,
      cushion,
      compareBaseline && hasComparisonOverlay ? baselineProjection.days : undefined,
      chartDays[0] ? round2((chartDays[0].cash ?? chartDays[0].total) - chartDays[0].net) : projection.start,
    );
  }, [safeGranularity, chartDays, cushion, compareBaseline, hasComparisonOverlay, baselineProjection.days, projection.start]);

  const dailyBaselineLine = useMemo(() => {
    if (!compareBaseline || !hasComparisonOverlay || safeGranularity !== 'daily' || chartDays.length === 0) return undefined;
    const baseByDate = new Map(baselineProjection.days.map(d => [d.date, showCashOnly ? (d.cash ?? d.total) : d.total]));
    return {
      label: 'Expected baseline',
      values: chartDays.map(d => baseByDate.get(d.date) ?? (showCashOnly ? (d.cash ?? d.total) : d.total)),
    };
  }, [compareBaseline, hasComparisonOverlay, safeGranularity, chartDays, baselineProjection.days, showCashOnly]);

  const accountName = (id?: string) => accounts.find(account => account.id === id)?.name;
  const { saveSeriesEdit, reviewDialog } = useSeriesOverrideReview(iso(today), accountName);
  const dayOf = (date: string) => projection.days.find(day => day.date === date);

  const openDay = (date: string) => setPanel({ date, events: dayOf(date)?.events ?? [] });
  const openBubble = (bubble: Bubble) => {
    const dates = new Set(bubble.events.map(event => event.date));
    setPanel({ date: bubble.date, events: bubble.events, title: dates.size > 1 ? `Week of ${shortDay(bubble.date)}` : undefined });
  };

  const requestMove = (event: ForecastEvent, toDate: string) => {
    setPanel(null);
    if (event.kind === 'bill' && event.occurrence?.bill) {
      const previous = event.occurrence.bill;
      saveBillPayment({ ...previous, dueDate: toDate });
      toast.success(`${event.description} moved to ${shortDay(toDate)}`, { action: { label: 'Undo', onClick: () => saveBillPayment(previous) } });
      return;
    }
    setPendingMove({ event, toDate });
  };

  const seriesOf = (event: ForecastEvent) => event.occurrence?.series;

  const goalName = (item: BufferSuggestion) => financialGoals.find(goal => goal.id === item.goalId)?.name ?? item.event.description;
  const suggestionTitle = (item: BufferSuggestion) => (item.action === 'pause-goal' ? `Pause ${goalName(item)}` : `Move ${item.event.description} to ${shortDay(item.toDate!)}`);

  const dismissId = (id: string) => {
    setDismissed(prev => [...prev, id]);
    toast('Suggestion dismissed', { action: { label: 'Undo', onClick: () => setDismissed(prev => prev.filter(item => item !== id)) } });
  };

  const dismissSuggestion = (item: BufferSuggestion) => dismissId(item.id);

  const applyTransferSuggestion = (item: TransferSuggestion) => {
    const id = `bill-transfer-${Date.now()}`;
    const toName = accountName(item.toAccountId) ?? 'account';
    const fromName = accountName(item.fromAccountId) ?? 'account';
    saveBillPayment({
      id,
      description: `Transfer from ${fromName} to ${toName}`,
      amount: -item.amount,
      type: 'transfer',
      currency: getMainCurrency() as BillPayment['currency'],
      dueDate: item.byDate,
      status: 'unpaid',
      accountId: item.fromAccountId,
      toAccountId: item.toAccountId,
    });
    toast.success(`Planned transfer to ${toName} on ${shortDay(item.byDate)}`, {
      action: { label: 'Undo', onClick: () => deleteBillPayment(id) },
    });
  };

  const skipEvent = (event: ForecastEvent) => {
    setPanel(null);
    if (event.kind === 'bill' && event.occurrence?.bill) {
      const previous = event.occurrence.bill;
      saveBillPayment({ ...previous, status: 'expired', resolvedDate: iso(today) });
      toast.success(isDerivedBill(event) ? `${event.description} marked as expired` : `${event.description} skipped`, {
        action: { label: 'Undo', onClick: () => saveBillPayment(previous) },
      });
      return;
    }
    const occurrence = event.occurrence;
    if (occurrence?.source === 'recurring') {
      const existing = recurringTransactionOverrides.find(item => item.recurringTransactionId === occurrence.sourceId && item.originalDate === occurrence.originalDate);
      saveRecurringOverride({ ...existing, recurringTransactionId: occurrence.sourceId, originalDate: occurrence.originalDate, isSkipped: true });
      toast.success(`${event.description} skipped`, {
        action: { label: 'Undo', onClick: () => (existing ? saveRecurringOverride(existing) : deleteRecurringOverride(occurrence.sourceId, occurrence.originalDate)) },
      });
    }
  };

  const withholdEvent = (event: ForecastEvent) => {
    setPanel(null);
    if (event.kind === 'bill' && event.occurrence?.bill) {
      const previous = event.occurrence.bill;
      saveBillPayment({ ...previous, status: 'withheld', resolvedDate: iso(today) });
      toast.success(`${event.description} marked as withheld from income`, {
        action: { label: 'Undo', onClick: () => saveBillPayment(previous) },
      });
    }
  };

  const applySuggestion = (item: BufferSuggestion) => {
    if (item.action === 'move') {
      requestMove(item.event, item.toDate!);
      return;
    }
    const goalId = item.goalId!;
    setActiveGoalIds(prev => prev.filter(id => id !== goalId));
    toast.success(`${goalName(item)} is out of the forecast`, { action: { label: 'Undo', onClick: () => setActiveGoalIds(prev => (prev.includes(goalId) ? prev : [...prev, goalId])) } });
  };

  /** Recurring payments already ask which payments to move, so that is their confirmation. */
  const startSuggestion = (item: BufferSuggestion) => {
    if (item.action === 'move' && item.event.kind === 'recurring') applySuggestion(item);
    else setConfirming(item);
  };

  // What each move choice does to this forecast, before any is picked (P2-02).
  const moveImpacts = useMemo(() => {
    const occurrence = pendingMove?.event.occurrence;
    const series = occurrence?.series;
    if (!pendingMove || !occurrence || !series) return undefined;
    const { toDate } = pendingMove;
    const run = (recurring: RecurringTransaction[], overrides = recurringTransactionOverrides) => projectionImpact(projection, forecastFromData(
      { recurring, overrides, bills: allBills, invoices, categories: expenseCategories, accounts, transactions, loanPaymentOverrides },
      selectedAccounts, financialGoals, activeGoalIds, today, end, convert, assumptions,
    ));
    const others = recurringTransactions.filter(rt => rt.id !== series.id);
    const existing = recurringTransactionOverrides.find(item => item.recurringTransactionId === occurrence.sourceId && item.originalDate === occurrence.originalDate);
    const { ended, started } = moveFuture(series, occurrence.originalDate, toDate);
    return {
      single: run(recurringTransactions, withOverride(recurringTransactionOverrides, occurrence.sourceId, occurrence.originalDate, { ...existing, recurringTransactionId: occurrence.sourceId, originalDate: occurrence.originalDate, date: toDate })),
      future: run([...others, ended, { ...started, id: `${series.id}-preview` } as RecurringTransaction]),
      series: run([...others, moveSeries(series, occurrence.originalDate, toDate)]),
    };
  }, [pendingMove]); // eslint-disable-line react-hooks/exhaustive-deps

  const moveJustThis = () => {
    if (!pendingMove) return;
    const { event, toDate } = pendingMove;
    const occurrence = event.occurrence!;
    const existing = recurringTransactionOverrides.find(item => item.recurringTransactionId === occurrence.sourceId && item.originalDate === occurrence.originalDate);
    saveRecurringOverride({ ...existing, recurringTransactionId: occurrence.sourceId, originalDate: occurrence.originalDate, date: toDate });
    toast.success(`${event.description} moved to ${shortDay(toDate)}`, {
      action: { label: 'Undo', onClick: () => (existing ? saveRecurringOverride(existing) : deleteRecurringOverride(occurrence.sourceId, occurrence.originalDate)) },
    });
    setPendingMove(null);
  };

  const moveThisAndLater = () => {
    if (!pendingMove) return;
    const { event, toDate } = pendingMove;
    const series = seriesOf(event);
    if (series) {
      const { ended, started } = moveFuture(series, event.occurrence!.originalDate, toDate);
      saveSeriesEdit(started, ended, () => toast.success(`${event.description} moved from ${shortDay(toDate)} on`));
    }
    setPendingMove(null);
  };

  const moveWholeSeries = () => {
    if (!pendingMove) return;
    const { event, toDate } = pendingMove;
    const series = seriesOf(event);
    if (series) {
      if (saveSeriesEdit(moveSeries(series, event.occurrence!.originalDate, toDate))) {
        toast.success(`${event.description} series moved`, {
          action: { label: 'Undo', onClick: () => saveRecurringTransaction({ ...series, dueDateOfMonth: series.dueDateOfMonth }) },
        });
      }
    }
    setPendingMove(null);
  };

  const editEvent = (event: ForecastEvent) => {
    setPanel(null);
    if (event.kind === 'goal') {
      setEditingGoal(financialGoals.find(goal => goal.id === event.goalId) ?? null);
    } else if (event.kind === 'bill' && event.occurrence?.bill) {
      setEditingBill(event.occurrence.bill);
      setFormMode('one-time');
    } else if (event.occurrence?.isOverride || event.occurrence?.isReadOnly) {
      // Derived loan, card and property payments only get a forecast-only adjustment: the account keeps the schedule.
      setOverrideItem(event.occurrence);
    } else if (seriesOf(event)) {
      setEditChoice(event);
    }
  };


  const editThisOne = () => {
    if (editChoice?.occurrence) setOverrideItem(editChoice.occurrence);
    setEditChoice(null);
  };

  const editSeries = () => {
    if (editChoice) {
      const target = seriesOf(editChoice) ?? null;
      if (target && isSpendingAllowance(target)) {
        setEditingAllowance(target);
        setAllowanceModalOpen(true);
      } else {
        setEditingRecurring(target);
        setFormMode('recurring');
      }
    }
    setEditChoice(null);
  };

  const toggleAllowanceExclusion = (series: RecurringTransaction, txId: string) => {
    const current = series.spendingAllowance?.excludedTransactionIds ?? [];
    const exists = current.includes(txId);
    const nextIds = exists ? current.filter(id => id !== txId) : [...current, txId];
    saveRecurringTransaction({
      ...series,
      spendingAllowance: {
        ...(series.spendingAllowance ?? { kind: 'allowance', mode: 'manual' }),
        excludedTransactionIds: nextIds.length ? nextIds : undefined,
      },
    });
    toast.success(exists ? 'Transaction included in allowance' : 'Transaction excluded from allowance');
  };

  const closeAllowancePeriod = (o: Occurrence) => {
    const existing = recurringTransactionOverrides.find(item => item.recurringTransactionId === o.sourceId && item.originalDate === o.originalDate);
    const source = o.sourceValues ?? { amount: o.originalAmount ?? o.amount, date: o.date, accountId: o.accountId };
    const result = applyOccurrenceAction(existing, { sourceId: o.sourceId, originalDate: o.originalDate, source }, { type: 'close' }, new Date(), existing?.revision ?? 0);
    if (result.ok === false) { toast.error(result.conflict); return; }
    if (result.override) saveRecurringOverride(result.override);
    else deleteRecurringOverride(o.sourceId, o.originalDate);
    toast.success('Allowance period closed');
  };

  const batchReconcileAllowance = (o: Occurrence, nextAmount: number, reason: string) => {
    const existing = recurringTransactionOverrides.find(item => item.recurringTransactionId === o.sourceId && item.originalDate === o.originalDate);
    const source = o.sourceValues ?? { amount: o.originalAmount ?? o.amount, date: o.date, accountId: o.accountId };
    const result = applyOccurrenceAction(existing, { sourceId: o.sourceId, originalDate: o.originalDate, source }, { type: 'edit', amount: nextAmount, reason }, new Date(), existing?.revision ?? 0);
    if (result.ok === false) { toast.error(result.conflict); return; }
    if (result.override) saveRecurringOverride(result.override);
    else deleteRecurringOverride(o.sourceId, o.originalDate);
    toast.success('Manual batch reconciliation saved');
  };

  const editFuture = () => {
    const series = editChoice && seriesOf(editChoice);
    if (editChoice && series) {
      const start = editChoice.occurrence!.originalDate;
      const { ended, started } = moveFuture(series, start, start);
      setPendingEndedRecurring(ended);
      setEditingRecurring({ ...started, id: '' } as RecurringTransaction);
      setFormMode('recurring');
    }
    setEditChoice(null);
  };

  const pageStats: PageStat[] = [
    { label: 'Balance today', icon: 'wallet-02', value: summary.today, format: 'money' },
    { label: 'Lowest point', icon: 'chart-evaluation', value: summary.lowest?.value ?? 0, format: 'money' },
    { label: 'End of forecast', icon: 'target-01', value: summary.end, format: 'money' },
  ];

  const hasAccounts = selectedAccounts.length > 0;
  const showChart = isPhone || view === 'chart';
  const showList = isPhone || view === 'list';
  const dipsBelow = summary.below.count > 0;
  const intradayRisk = summary.possibleIntradayLow;
  const hasIntradayRisk = intradayRisk !== null && intradayRisk.value < cushion;
  const hasBufferRisk = hasIncompleteCoverage || dipsBelow || transferFixes.length > 0 || hasIntradayRisk;
  const allowanceCoverage = useMemo(
    () => forecastAllowanceCoverage(recurringTransactions, transactions, accounts),
    [recurringTransactions, transactions, accounts],
  );

  const biggestCard = biggest.length > 0 && (
  <section aria-label="Biggest ahead" className="surface-card rounded-[var(--radius-xl)] p-5">
    <h2 className="type-card-title text-ink">Biggest ahead</h2>
    <p className="type-caption text-muted">Open one to change its date.</p>
    <ul className="mt-2 grid gap-x-8 md:grid-cols-2 [&>li]:border-b [&>li]:border-line">
      {biggest.map(event => (
        <li key={event.key}>
          <button type="button" onClick={() => setPanel({ date: event.date, events: [event] })} className="flex min-h-12 w-full cursor-pointer items-center gap-3 py-1 text-left">
            <span className="type-caption w-12 shrink-0 text-muted">{shortDay(event.date)}</span>
            <span className="type-body min-w-0 flex-1 truncate text-ink">{event.description}</span>
            <span className="type-figure-row shrink-0"><Amount value={event.amount} currency={getMainCurrency()} tone="flow" /></span>
          </button>
        </li>
      ))}
    </ul>
  </section>
);
  const lowCard = lows.length > 0 && (
    <section aria-label="Low points" className="surface-card rounded-[var(--radius-xl)] p-5 max-md:p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="type-card-title text-ink">Low points</h2>
          <p className="type-caption text-muted">Projected cash minimums across time horizons</p>
        </div>
        {dipsBelow && (
          <Badge tone="attention" icon="alert-02">
            {summary.below.count} {summary.below.count === 1 ? 'dip' : 'dips'}
          </Badge>
        )}
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {lows.map(low => {
          const isDeficit = low.value < 0;
          const isBelowCushion = !isDeficit && low.value < cushion;
          const bufferDiff = round2(low.value - cushion);

          return (
            <button
              key={low.label}
              type="button"
              onClick={() => openDay(low.date)}
              className="group flex flex-col justify-between rounded-[var(--radius-lg)] border border-line bg-inset/50 p-3.5 text-left transition-all hover:border-line-strong hover:bg-inset hover:shadow-xs cursor-pointer"
            >
              <div className="flex w-full items-center justify-between gap-2">
                <span className="type-caption font-semibold uppercase tracking-wider text-muted">{low.label}</span>
                {isDeficit ? (
                  <Badge tone="tomato">Deficit</Badge>
                ) : isBelowCushion ? (
                  <Badge tone="attention">Below buffer</Badge>
                ) : (
                  <Icon name="arrow-right-01" size={14} className="text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
                )}
              </div>
              <div className="mt-3">
                <span className={cn('type-figure-lg block', isDeficit ? 'font-bold text-money-out' : 'text-ink')}>
                  <Amount value={low.value} currency={getMainCurrency()} />
                </span>
                <p className="type-caption mt-1 flex flex-wrap items-center gap-1.5 text-muted">
                  <Icon name="calendar-03" size={13} />
                  <span>{shortDay(low.date)}</span>
                  {cushion > 0 && (
                    <>
                      <span>·</span>
                      <span className={isDeficit || isBelowCushion ? 'font-medium text-attention-text' : 'text-muted'}>
                        {bufferDiff >= 0
                          ? `+${formatCurrency(bufferDiff, getMainCurrency())}`
                          : `${formatCurrency(bufferDiff, getMainCurrency())}`}
                      </span>
                    </>
                  )}
                </p>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );

  const PRESET_ASSUMPTIONS = [
    { label: 'High inflation', values: { incomeChange: 0, inflation: 5, marketReturn: 0 } },
    { label: 'Growth', values: { incomeChange: 5, inflation: 2, marketReturn: 7 } },
    { label: 'Downturn', values: { incomeChange: -10, inflation: 4, marketReturn: -5 } },
  ];

  const assumptionControls = (
    <div className="w-72 max-w-full space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="type-body-strong text-ink">What-if stress overlay</span>
        {(safeMode === 'custom' || hasAssumptions(assumptions)) && (
          <Button variant="ghost" size="sm" onPress={() => { setCustomAssumptions(NO_ASSUMPTIONS); setForecastMode('expected'); }}>Reset to Expected</Button>
        )}
      </div>
      <p className="type-caption text-muted">Test how income changes, inflation, allowance shifts, or market returns affect your horizon without touching your ledger.</p>

      <div className="flex flex-wrap gap-1.5">
        {PRESET_ASSUMPTIONS.map(preset => {
          const isActive =
            safeMode === 'custom' &&
            assumptions.incomeChange === preset.values.incomeChange &&
            assumptions.inflation === preset.values.inflation &&
            assumptions.marketReturn === preset.values.marketReturn && !assumptions.excludeConditionalIncome;
          return (
            <button
              key={preset.label}
              type="button"
              onClick={() => updateCustomAssumptions(() => preset.values)}
              className={cn(
                'cursor-pointer rounded-full px-2.5 py-1 type-caption font-medium transition-colors',
                isActive
                  ? 'bg-pill text-on-pill'
                  : 'bg-inset text-muted hover:bg-line/40 hover:text-ink'
              )}
            >
              {preset.label}
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-3 gap-2">
        <label className="block">
          <span className="type-caption text-muted">Income</span>
          <div className="relative mt-1 flex items-center">
            <input
              type="number"
              step="1"
              value={assumptions.incomeChange}
              onChange={e => updateCustomAssumptions(prev => ({ ...prev, incomeChange: Number(e.target.value) || 0 }))}
              className="h-9 w-full rounded-[var(--radius-md)] border border-line-strong bg-inset px-2.5 pr-6 text-sm text-ink tabular-nums transition-colors focus:border-pill focus:outline-hidden"
            />
            <span className="pointer-events-none absolute right-2 type-caption text-muted">%</span>
          </div>
        </label>
        <label className="block">
          <span className="type-caption text-muted">Inflation</span>
          <div className="relative mt-1 flex items-center">
            <input
              type="number"
              step="0.5"
              value={assumptions.inflation}
              onChange={e => updateCustomAssumptions(prev => ({ ...prev, inflation: Number(e.target.value) || 0 }))}
              className="h-9 w-full rounded-[var(--radius-md)] border border-line-strong bg-inset px-2.5 pr-6 text-sm text-ink tabular-nums transition-colors focus:border-pill focus:outline-hidden"
            />
            <span className="pointer-events-none absolute right-2 type-caption text-muted">%</span>
          </div>
        </label>
        <label className="block">
          <span className="type-caption text-muted">Market</span>
          <div className="relative mt-1 flex items-center">
            <input
              type="number"
              step="0.5"
              value={assumptions.marketReturn}
              onChange={e => updateCustomAssumptions(prev => ({ ...prev, marketReturn: Number(e.target.value) || 0 }))}
              className="h-9 w-full rounded-[var(--radius-md)] border border-line-strong bg-inset px-2.5 pr-6 text-sm text-ink tabular-nums transition-colors focus:border-pill focus:outline-hidden"
            />
            <span className="pointer-events-none absolute right-2 type-caption text-muted">%</span>
          </div>
        </label>
      </div>
      <label className="block">
        <span className="type-caption text-muted">Spending allowance stress (%)</span>
        <div className="relative mt-1 flex items-center">
          <input
            type="number"
            step="5"
            value={assumptions.allowanceChange ?? 0}
            onChange={e => updateCustomAssumptions(prev => ({ ...prev, allowanceChange: Number(e.target.value) || 0 }))}
            className="h-9 w-full rounded-[var(--radius-md)] border border-line-strong bg-inset px-2.5 pr-6 text-sm text-ink tabular-nums transition-colors focus:border-pill focus:outline-hidden"
          />
          <span className="pointer-events-none absolute right-2 type-caption text-muted">%</span>
        </div>
      </label>
      <Switch isSelected={!!assumptions.excludeSpendingAllowances}
        onChange={excludeSpendingAllowances => updateCustomAssumptions(prev => ({ ...prev, excludeSpendingAllowances }))}>
        Exclude spending allowances
      </Switch>
      <Switch isSelected={!!assumptions.excludeConditionalIncome}
        onChange={excludeConditionalIncome => updateCustomAssumptions(prev => ({ ...prev, excludeConditionalIncome }))}>
        Exclude conditional income
      </Switch>
      <Switch isSelected={!!assumptions.creditedInterestOnly}
        onChange={creditedInterestOnly => updateCustomAssumptions(prev => ({ ...prev, creditedInterestOnly }))}>
        Credited interest only
      </Switch>
      <p className="type-caption text-muted">Omit daily savings APY accrual until interest is actually credited.</p>
    </div>
  );

  const openAccounts = accounts.filter(account => account.status !== 'closed');
  const primaryAccountIds = openAccounts.filter(account => account.isPrimary).map(account => account.id);
  const cashAccountIds = openAccounts.filter(isForecastCashAccount).map(account => account.id);
  const sameSelection = (ids: string[]) => ids.length === selectedAccountIds.length && ids.every(id => selectedAccountIds.includes(id));

  return (
    <div className="space-y-6 pb-8 max-md:space-y-4">
      <PageHeader
        title="Forecast"
        stats={pageStats}
        actions={
          <>
            <Button variant="secondary" icon="wallet-02" onPress={() => setShowAllowances(prev => !prev)}>
              {showAllowances ? 'Hide allowances' : 'Spending allowances'}
            </Button>
            <Button icon="add-01" onPress={() => { setEditingBill(null); setEditingRecurring(null); setPendingEndedRecurring(null); setFormDate(undefined); setFormMode('one-time'); }}>Plan item</Button>
          </>
        }
      />

      {showAllowances && (
        <SpendingAllowancePanel
          accounts={accounts}
          transactions={transactions}
          expenseCategories={expenseCategories}
          recurringTransactions={recurringTransactions}
          recurringTransactionOverrides={recurringTransactionOverrides}
          billsAndPayments={allBills}
          invoices={invoices}
          loanPaymentOverrides={loanPaymentOverrides}
          onSaveSeries={saveRecurringTransaction}
          onDeleteSeries={deleteRecurringTransaction}
          onSaveOverride={saveRecurringOverride}
          onDeleteOverride={deleteRecurringOverride}
        />
      )}

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-2 max-sm:w-full">
          <MultiSelect
            className="w-64 max-sm:w-full"
            label="Accounts"
            options={sortAccountsByType(openAccounts).map(account => ({
              id: account.id,
              label: account.name,
              description: account.type,
              group: account.type,
            }))}
            value={selectedAccountIds}
            onChange={setSelectedAccountIds}
            placeholder="Choose accounts"
          />
          {(primaryAccountIds.length > 0 || cashAccountIds.length > 0) && (
            <div className="flex flex-wrap gap-1.5 pb-1" role="group" aria-label="Account scope presets">
              {primaryAccountIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedAccountIds(primaryAccountIds)}
                  className={cn(
                    'type-caption cursor-pointer rounded-full px-2.5 py-1 font-medium transition-colors',
                    sameSelection(primaryAccountIds) ? 'bg-pill text-on-pill' : 'bg-inset text-muted hover:bg-line/40 hover:text-ink'
                  )}
                >
                  Primary
                </button>
              )}
              {cashAccountIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedAccountIds(cashAccountIds)}
                  className={cn(
                    'type-caption cursor-pointer rounded-full px-2.5 py-1 font-medium transition-colors',
                    sameSelection(cashAccountIds) ? 'bg-pill text-on-pill' : 'bg-inset text-muted hover:bg-line/40 hover:text-ink'
                  )}
                >
                  All cash
                </button>
              )}
            </div>
          )}
        </div>
        <div className="flex max-w-full flex-wrap items-center gap-2">
          <SegmentedControl items={SUBVIEWS} activeId={safeSubview} onChange={id => setSubview(id as 'overview' | 'liquidity' | 'annual' | 'scenarios' | 'accuracy')} scrollable />
          {!isPhone && safeSubview === 'overview' && <SegmentedControl items={VIEWS} activeId={view} onChange={setView} />}
          {safeSubview !== 'annual' && (
            <SegmentedControl items={FORECAST_RANGES} activeId={range} onChange={id => setRange(id as ForecastRange)} scrollable />
          )}
        </div>
      </div>

      {/* Mode & Policy Command Bar (P5-01) */}
      <section aria-label="Forecast mode and policy" className="surface-card rounded-[var(--radius-xl)] px-5 py-3.5 max-md:px-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <SegmentedControl
              items={FORECAST_MODES}
              activeId={safeMode}
              onChange={id => selectForecastMode(id as ForecastMode)}
              scrollable
            />
            <span className="type-caption text-muted">{FORECAST_MODE_DETAILS[safeMode].shortPolicy}</span>
            {activeScenario && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-primary-soft px-2.5 py-1 type-caption font-medium text-primary">
                Scenario: {activeScenario.name} (v{activeScenario.version})
                <button type="button" onClick={() => setActiveScenarioId(null)} className="cursor-pointer underline">Clear</button>
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone="positive">Budgets do not affect forecast</Badge>
            {commandDiag.excludedConditionalCount > 0 && (
              <Badge tone="attention">
                {commandDiag.excludedConditionalCount} uncertain inflow ({formatCurrency(commandDiag.excludedConditionalTotal, getMainCurrency())}) excluded
              </Badge>
            )}
            {commandDiag.includedConditionalCount > 0 && (
              <Badge tone="neutral">
                {commandDiag.includedConditionalCount} conditional ({formatCurrency(commandDiag.includedConditionalTotal, getMainCurrency())})
              </Badge>
            )}
            {(commandDiag.reserveBreachAccounts.length > 0 || commandDiag.unallocatedReserveShortfall > 0) && (
              <Badge tone="attention">
                {commandDiag.reserveBreachAccounts.length > 0
                  ? `${commandDiag.reserveBreachAccounts.length} reserve breach${commandDiag.reserveBreachAccounts.length === 1 ? '' : 'es'}`
                  : `Reserve shortfall ${formatCurrency(commandDiag.unallocatedReserveShortfall, getMainCurrency())}`}
              </Badge>
            )}
            {commandDiag.unassignedCount > 0 && (
              <Badge tone="attention">
                {commandDiag.unassignedCount} unassigned ({formatCurrency(commandDiag.unassignedNet, getMainCurrency())})
              </Badge>
            )}
            {commandDiag.overriddenCount > 0 && (
              <Badge tone="blue">{commandDiag.overriddenCount} manual override{commandDiag.overriddenCount === 1 ? '' : 's'}</Badge>
            )}
          </div>
        </div>
      </section>

      {!!projection.pendingLedger?.length && (
        <details className="surface-card mb-4 rounded-[var(--radius-xl)] px-5 py-3">
          <summary className="type-body-strong cursor-pointer text-ink">
            Pending bank transactions ({projection.pendingLedger.length})
          </summary>
          <p className="type-caption mt-2 text-muted">Authorizations are shown separately from cash and upcoming commitments.</p>
          <ul className="mt-2 max-h-64 divide-y divide-line overflow-y-auto">
            {projection.pendingLedger.map(tx => (
              <li key={tx.id} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <p className="type-body-strong break-words text-ink">{tx.merchant || tx.description}</p>
                  <p className="type-caption text-muted">{shortDay(tx.date.slice(0, 10))} · {accountName(tx.accountId)}</p>
                </div>
                <Amount value={tx.amount} currency={tx.currency} />
              </li>
            ))}
          </ul>
        </details>
      )}

      {!hasAccounts ? (
        <EmptyState icon="bank" title="Choose an account" description="The forecast follows the accounts you pick." />
      ) : safeSubview === 'liquidity' ? (
        <AccountLiquidityPanel
          projection={projection}
          accounts={selectedAccounts}
          recurringTransactions={recurringTransactions}
          overrides={recurringTransactionOverrides}
          allowanceCoverage={allowanceCoverage}
          globalCushion={cushion}
          rates={preferences.conversionRates}
          convert={convert}
          today={today}
        />
      ) : safeSubview === 'annual' ? (
        <AnnualPlannerPanel
          accounts={accounts}
          selectedAccounts={selectedAccounts}
          recurringTransactions={recurringTransactions}
          recurringTransactionOverrides={recurringTransactionOverrides}
          billsAndPayments={allBills}
          invoices={invoices}
          expenseCategories={expenseCategories}
          transactions={transactions}
          loanPaymentOverrides={loanPaymentOverrides}
          financialGoals={financialGoals}
          activeGoalIds={activeGoalIds}
          budgets={budgets}
          tripSettings={preferences.trips}
          goalOrder={goalOrder}
          globalCushion={cushion}
          cushionPolicy={preferences.goalReserveCushionPolicy}
          assumptions={assumptions}
          modeLabel={FORECAST_MODE_DETAILS[safeMode].label}
          convert={convert}
          today={today}
          draftIntentions={draftIntentions}
          onChangeDraftIntentions={setDraftIntentions}
          onPromoteDraftToPlanned={draft => {
            const targetDate = `${draft.startMonth}-15`;
            if (draft.cadence === 'one-time') {
              setEditingRecurring(null);
              setEditingBill({
                description: draft.name,
                amount: draft.amount,
                type: draft.amount >= 0 ? 'deposit' : 'payment',
                currency: getMainCurrency() as BillPayment['currency'],
                dueDate: targetDate,
                status: 'unpaid',
                accountId: selectedAccounts[0]?.id,
              });
              setFormDate(targetDate);
              setFormMode('one-time');
            } else {
              setEditingBill(null);
              setEditingRecurring({
                description: draft.name,
                amount: Math.abs(draft.amount),
                type: draft.amount >= 0 ? 'income' : 'expense',
                currency: getMainCurrency() as RecurringTransaction['currency'],
                category: '',
                accountId: selectedAccounts[0]?.id ?? accounts[0]?.id ?? '',
                frequency: 'monthly',
                startDate: targetDate,
                nextDueDate: targetDate,
                dueDateOfMonth: 15,
                weekendAdjustment: 'on',
              });
              setFormDate(targetDate);
              setFormMode('recurring');
            }
          }}
          onPlanTripPayment={(tripId, tripName, defaultDate) => {
            setEditingRecurring(null);
            setEditingBill({
              description: `${tripName} trip expense`,
              amount: -100,
              type: 'payment',
              currency: getMainCurrency() as BillPayment['currency'],
              dueDate: defaultDate,
              status: 'unpaid',
              tripId,
              accountId: selectedAccounts[0]?.id,
            });
            setFormDate(defaultDate);
            setFormMode('one-time');
          }}
        />
      ) : safeSubview === 'accuracy' ? (
        <ForecastSnapshotsPanel
          projection={projection}
          accounts={accounts}
          scopeAccounts={selectedAccounts}
          transactions={transactions}
          recurringTransactions={recurringTransactions}
          overrides={recurringTransactionOverrides}
          expenseCategories={expenseCategories}
          scenarioId={activeScenario?.id ?? 'baseline'}
          scenarioName={activeScenario?.name ?? 'Baseline'}
          isScenarioOverlay={Boolean(activeScenario)}
          modeLabel={FORECAST_MODE_DETAILS[safeMode].label}
          assumptions={assumptions}
          baselineRevision={baselineRevision}
          conversionRates={preferences.conversionRates}
          today={today}
          targetEndDate={end}
          snapshots={preferences.forecastSnapshots ?? []}
          config={preferences.forecastSnapshotConfig}
          onUpdateSnapshots={(nextSnapshots, nextCfg) =>
            setPreferences(prev => ({
              ...prev,
              forecastSnapshots: nextSnapshots,
              ...(nextCfg ? { forecastSnapshotConfig: nextCfg } : {}),
            }))
          }
        />
      ) : safeSubview === 'scenarios' ? (
        <ScenarioStudioPanel
          accounts={accounts}
          selectedAccounts={selectedAccounts}
          recurringTransactions={recurringTransactions}
          recurringTransactionOverrides={recurringTransactionOverrides}
          billsAndPayments={allBills}
          invoices={invoices}
          expenseCategories={expenseCategories}
          transactions={transactions}
          loanPaymentOverrides={loanPaymentOverrides}
          financialGoals={financialGoals}
          activeGoalIds={activeGoalIds}
          goalOrder={goalOrder}
          globalCushion={cushion}
          cushionPolicy={preferences.goalReserveCushionPolicy}
          rates={preferences.conversionRates}
          convert={convert}
          today={today}
          end={end}
          scenarios={forecastScenarios}
          activeScenarioId={activeScenarioId}
          onSelectActiveScenario={setActiveScenarioId}
          onSaveScenario={saveForecastScenario}
          onDeleteScenario={deleteForecastScenario}
          onApplyScenarioResult={res => {
            res.newRecurring.forEach(item => saveRecurringTransaction(item));
            res.updatedRecurring.forEach(item => saveRecurringTransaction(item));
            res.newBills.forEach(item => saveBillPayment(item));
            res.updatedBills.forEach(item => saveBillPayment(item));
            setActiveGoalIds(res.nextActiveGoalIds);
            setActiveScenarioId(null);
            toast.success(`Applied ${res.newRecurring.length + res.updatedRecurring.length + res.newBills.length + res.updatedBills.length} scenario change(s) to baseline commitments`);
          }}
        />
      ) : (
        <div className="grid gap-6 max-md:gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
          <div className="min-w-0 space-y-6 max-md:space-y-4">
            {showChart && (
              <section aria-label="Cash horizon" className="surface-card rounded-[var(--radius-xl)] p-5 max-md:p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                  <div className="min-w-0">
                    <h2 className="type-card-title text-ink">Cash horizon</h2>
                    <p className="type-caption text-muted">
                      {safeGranularity !== 'daily'
                        ? 'Intra-period minimum markers highlight real dips masked by bucket closing balances.'
                        : isPhone ? 'Select a row below to change a date.' : isWeekly ? 'Bubbles are grouped by week on this range. Choose 90 days or fewer to drag them.' : 'Drag a bill to another day. Loans, cards and goals are fixed.'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <SegmentedControl
                      items={CHART_GRANULARITIES}
                      activeId={safeGranularity}
                      onChange={id => setGranularity(id as ChartGranularity)}
                    />
                    <Switch isSelected={showHistory} onChange={setShowHistory}>Past 30d</Switch>
                    <Switch isSelected={showGoals} onChange={setShowGoals}>Goals</Switch>
                    {bridge.valuation !== 0 && <Switch isSelected={showCashOnly} onChange={setShowCashOnly}>Cash only</Switch>}
                    {hasComparisonOverlay && <Switch isSelected={compareBaseline} onChange={setCompareBaseline}>Compare Expected</Switch>}
                    {selectedAccounts.length > 1 && <Switch isSelected={splitAccounts} onChange={setSplitAccounts}>By account</Switch>}
                    <Popover
                      title="What-if stress overlay"
                      placement="bottom end"
                      trigger={
                        <Button size="sm" variant={safeMode === 'custom' || hasAssumptions(assumptions) ? 'primary' : 'secondary'}>
                          {safeMode === 'custom' ? 'Custom · On' : 'What-if'}
                        </Button>
                      }
                    >
                      {assumptionControls}
                    </Popover>
                  </div>
                </div>
                <ForecastHorizonChart
                  days={chartDays}
                  today={projection.days[0]?.date}
                  bubbles={bubbles}
                  cushion={cushion}
                  lowest={summary.lowest}
                  plotHeight={isPhone ? undefined : 300}
                  revealKey={`${range}-${selectedAccountIds.join()}-${splitAccounts}-${showHistory}-${safeMode}`}
                  showBubbles={!isPhone}
                  markers={markers}
                  lines={accountLines}
                  granularity={safeGranularity}
                  buckets={chartBuckets}
                  showCashOnly={showCashOnly}
                  baselineLine={dailyBaselineLine}
                  onOpen={openBubble}
                  onOpenDay={openDay}
                  onMove={(bubble, toDate) => requestMove(bubble.events[0], toDate)}
                />
                <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
                  {!isPhone && LEGEND.map(item => (
                    <li key={item.label} className="type-caption flex items-center gap-1.5 text-muted">
                      <span aria-hidden="true" className={cn('size-2.5', item.shape)} style={{ backgroundColor: item.colour }} />{item.label}
                    </li>
                  ))}
                  <li className="type-caption flex items-center gap-1.5 text-muted"><span aria-hidden="true" className="h-3 w-0 border-l-2 border-solid border-ink" />Today</li>
                  {markers.length > 0 && <li className="type-caption flex items-center gap-1.5 text-muted"><span aria-hidden="true" className="h-3 w-0 border-l-2 border-dashed border-[var(--chart-4)]" />Goal</li>}
                  {safeGranularity !== 'daily' && (
                    <li className="type-caption flex items-center gap-1.5 text-muted"><span aria-hidden="true" className="size-2.5 rounded-full bg-attention-text" />Intra-period low</li>
                  )}
                  {compareBaseline && hasComparisonOverlay && (
                    <li className="type-caption flex items-center gap-1.5 text-muted"><span aria-hidden="true" className="w-3 border-t-2 border-dashed border-muted" />Expected baseline</li>
                  )}
                  {!isPhone && safeGranularity === 'daily' && <li className="type-caption flex items-center gap-1.5 text-muted"><span aria-hidden="true" className="h-3 w-0 border-l-2 border-dotted border-muted" />Dotted line: expected transaction</li>}
                  {accountLines?.map(line => (
                    <li key={line.id} className="type-caption flex items-center gap-1.5 text-muted">
                      <span aria-hidden="true" className="h-0.5 w-3 rounded-full" style={{ backgroundColor: line.colour }} />{line.name}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {showChart && (
              <>
                <ForecastWaterfall waterfall={waterfall} hasMissingRates={hasMissingRates} />
                {biggestCard}
                {lowCard}
              </>
            )}
            {showList && (
              <>
                {lowCard}
                <ForecastList days={projection.days} cushion={cushion} accountName={accountName} onOpen={event => setPanel({ date: event.date, events: [event] })} onMove={requestMove} />
              </>
            )}
          </div>

          <aside className="min-w-0 space-y-4">
            <section aria-label="Buffer & health" className="surface-card rounded-[var(--radius-xl)] p-5">
              <div className="flex items-start gap-3">
                <span className={cn('flex size-10 shrink-0 items-center justify-center rounded-[var(--radius-md)]', hasBufferRisk ? 'bg-amber-soft text-attention-text' : 'bg-primary-soft text-primary')}>
                  <Icon name={hasBufferRisk ? 'alert-02' : 'checkmark-circle-02'} size={20} />
                </span>
                <div className="min-w-0 flex-1">
                  {hasIncompleteCoverage ? (
                    <>
                      <h2 className="type-body-strong text-ink">Forecast coverage is incomplete</h2>
                      {hasMissingRates && <p className="type-caption mt-0.5 text-muted">Add exchange rates for {missingForecastRates.join(', ')} to assess your cash buffer.</p>}
                      {hasMissingAccounts && <p className="type-caption mt-0.5 text-muted">Some planned movements reference unavailable accounts. Review their funding accounts in Commitments.</p>}
                      {hasUnassigned && <p className="type-caption mt-0.5 text-muted">Some planned movements need a funding account. Review them in Commitments.</p>}
                      {hasNonCashAccounts && <p className="type-caption mt-0.5 text-muted">This selection includes balances outside cash accounts. Choose All cash to assess your buffer.</p>}
                    </>
                  ) : dipsBelow ? (
                    <>
                      <h2 className="type-body-strong text-ink">Under your buffer for {summary.below.count} {summary.below.count === 1 ? 'day' : 'days'}</h2>
                      <p className="type-caption mt-0.5 text-muted">From {shortDay(summary.below.first!)}. The lowest point is {summary.lowest && <span className="whitespace-nowrap font-medium text-ink"><Amount value={summary.lowest.value} currency={getMainCurrency()} /></span>}.</p>
                    </>
                  ) : transferFixes.length > 0 ? (
                    <>
                      <h2 className="type-body-strong text-ink">An account dips below zero</h2>
                      <p className="type-caption mt-0.5 text-muted">Your combined total stays above buffer, but one account needs a transfer.</p>
                    </>
                  ) : (
                    <>
                      <h2 className="type-body-strong text-ink">Closing cash stays above your buffer</h2>
                      {summary.lowest && <p className="type-caption mt-0.5 text-muted">Lowest point <span className="whitespace-nowrap font-medium text-ink"><Amount value={summary.lowest.value} currency={getMainCurrency()} /></span> on {shortDay(summary.lowest.date)}. </p>}
                    </>
                  )}
                </div>
              </div>

              {!hasIncompleteCoverage && hasIntradayRisk && (
                <p className="type-caption mt-3 text-attention-text">
                  If payments go out before income arrives on {shortDay(intradayRisk.date)}, combined cash could reach <Amount value={intradayRisk.value} currency={getMainCurrency()} />.
                </p>
              )}
              {allowanceCoverage.status !== 'covered' && (
                <div className="mt-3 flex items-start justify-between gap-2 rounded-[var(--radius-md)] bg-inset px-3 py-2.5">
                  <p className="type-caption text-muted">
                    {allowanceCoverage.status === 'no-allowances'
                      ? `No spending allowances are configured (${allowanceCoverage.historicalCategoryCount} variable spending ${allowanceCoverage.historicalCategoryCount === 1 ? 'category' : 'categories'} in history stay excluded until added).`
                      : 'No spending allowances or variable spending history recorded yet.'}
                  </p>
                  <Button size="sm" variant="secondary" onPress={() => setShowAllowances(true)}>
                    Add allowance
                  </Button>
                </div>
              )}
              <div className="mt-4 border-t border-line pt-3">
                <div className="flex items-end gap-1">
                  <IconButton icon="minus-sign" label="Lower the buffer" isDisabled={cushion <= 0} onPress={() => setCushion(cushion - BUFFER_STEP)} />
                  <AmountInput key={cushion} className="min-w-0 flex-1" label="Cash buffer" currency={getMainCurrency()} defaultValue={cushion ? String(cushion) : ''} onBlur={e => { const v = parseAmountInput((e.target as HTMLInputElement).value); setCushion(Number.isFinite(v) ? v : 0); }} />
                  <IconButton icon="add-01" label="Raise the buffer" onPress={() => setCushion(cushion + BUFFER_STEP)} />
                </div>
                <p className="type-caption mt-1 text-muted">The least you want to keep. Safe to spend uses the same number.</p>
              </div>

              {(transferFixes.length > 0 || (dipsBelow && suggestions.length > 0)) && (
                <div className="-mx-5 mt-4 border-t border-line">
                  <ul aria-label="Ways to stay above your buffer" className="divide-y divide-line">
                    {transferFixes.map(item => (
                      <li key={item.id} className="px-5 py-3 transition-colors hover:bg-inset/30">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <p className="type-body-strong text-ink">
                              Transfer <Amount value={item.amount} currency={getMainCurrency()} /> to {accountName(item.toAccountId) ?? 'account'}
                            </p>
                            <p className="type-caption mt-0.5 text-muted">
                              From {accountName(item.fromAccountId) ?? 'account'} by {shortDay(item.byDate)} to avoid a{' '}
                              <span className="whitespace-nowrap font-semibold text-ink"><Amount value={item.lowestBalance} currency={getMainCurrency()} /></span> dip.
                              {item.partialRelief && item.shortfallRemaining && (
                                <> Partial relief — <Amount value={item.shortfallRemaining} currency={getMainCurrency()} /> remains uncovered without breaching donor reserves.</>
                              )}
                            </p>
                          </div>
                          <Badge className="shrink-0" tone={item.partialRelief ? 'attention' : 'blue'}>{item.partialRelief ? 'Partial transfer' : 'Transfer'}</Badge>
                        </div>
                        <div className="mt-2.5 flex items-center gap-2">
                          <Button size="sm" variant="primary" onPress={() => applyTransferSuggestion(item)}>Plan transfer</Button>
                          <Button size="sm" variant="ghost" onPress={() => dismissId(item.id)}>Dismiss</Button>
                        </div>
                      </li>
                    ))}
                    {dipsBelow && suggestions.map(item => (
                      <li key={item.id} className="px-5 py-3 transition-colors hover:bg-inset/30">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <p className="type-body-strong text-ink">{suggestionTitle(item)}</p>
                            <p className="type-caption mt-0.5 text-muted">
                              {item.action === 'pause-goal'
                                ? <>Keeps <span className="whitespace-nowrap font-semibold text-ink"><Amount value={item.frees} currency={getMainCurrency()} /></span> from going to it before {shortDay(summary.below.first!)}.</>
                                : <><span className="whitespace-nowrap font-semibold text-ink"><Amount value={item.frees} currency={getMainCurrency()} /></span> now due {shortDay(item.event.date)}, after your next income instead.</>}
                            </p>
                          </div>
                          <Badge className="shrink-0" tone="neutral">{item.action === 'pause-goal' ? 'Goal' : item.event.kind === 'bill' ? 'One-time' : 'Recurring'}</Badge>
                        </div>
                        <div className="mt-2.5 flex items-center gap-2">
                          <Button size="sm" variant="primary" onPress={() => startSuggestion(item)}>Apply</Button>
                          <Button size="sm" variant="ghost" onPress={() => dismissSuggestion(item)}>Dismiss</Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {dismissedCount > 0 && (dipsBelow || allTransferFixes.length > 0) && (
                <div className="mt-3 border-t border-line pt-3">
                  <Button size="sm" variant="ghost" onPress={() => setDismissed([])}>Show {dismissedCount} dismissed</Button>
                </div>
              )}

              {dipsBelow && blockedContracts.length > 0 && (
                <p className="type-caption mt-3 border-t border-line pt-2.5 text-muted">
                  Contractual or fixed-date obligation(s) ({blockedContracts.slice(0, 2).map(b => b.description).join(', ')}) cannot be deferred automatically.
                </p>
              )}
            </section>

            <section aria-label="What moves the line" className="surface-card rounded-[var(--radius-xl)] p-5">
              <h2 className="type-card-title text-ink">What moves the line</h2>
              <p className="type-caption text-muted">Today to {shortDay(iso(end))}</p>
              <dl className="mt-3 space-y-1.5">
                <div className="flex justify-between gap-3"><dt className="type-body text-muted">Today</dt><dd className="type-figure-row text-ink"><Amount value={summary.today} currency={getMainCurrency()} /></dd></div>
                <div className="flex justify-between gap-3"><dt className="type-body text-muted">Expected in</dt><dd className="type-figure-row"><Amount value={summary.expectedIn} currency={getMainCurrency()} tone="flow" /></dd></div>
                <div className="flex justify-between gap-3"><dt className="type-body text-muted">Going out</dt><dd className="type-figure-row text-ink"><Amount value={summary.goingOut} currency={getMainCurrency()} /></dd></div>
                <div className="flex justify-between gap-3 border-t border-line pt-1.5"><dt className="type-body-strong text-ink">On {shortDay(iso(end))}</dt><dd className="type-figure-row text-ink"><Amount value={summary.end} currency={getMainCurrency()} /></dd></div>
                {summary.lowest && <div className="flex justify-between gap-3"><dt className="type-body text-muted">Lowest, {shortDay(summary.lowest.date)}</dt><dd className="type-figure-row text-ink"><Amount value={summary.lowest.value} currency={getMainCurrency()} /></dd></div>}
                <div className="flex justify-between gap-3"><dt className="type-body text-muted">Days under buffer</dt><dd className="type-figure-row text-ink">{summary.below.count}</dd></div>
              </dl>
              {movers.length > 0 && (
                <ul className="mt-3 space-y-1 border-t border-line pt-3">
                  {movers.map(mover => (
                    <li key={mover.key} className="flex justify-between gap-3">
                      <span className="type-body min-w-0 truncate text-ink">{mover.label}{mover.count > 1 ? ` × ${mover.count}` : ''}</span>
                      <span className="type-figure-row shrink-0"><Amount value={mover.total} currency={getMainCurrency()} tone="flow" /></span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section aria-label="Cash and valuation bridge" className="surface-card rounded-[var(--radius-xl)] p-5">
              <h2 className="type-card-title text-ink">Cash &amp; valuation bridge</h2>
              <p className="type-caption text-muted">Separates liquid cash from accrued yield, market growth, and non-cash credit.</p>
              <dl className="mt-3 space-y-1.5">
                <div className="flex justify-between gap-3"><dt className="type-body text-muted">Opening cash</dt><dd className="type-figure-row text-ink"><Amount value={bridge.openingTotal} currency={getMainCurrency()} /></dd></div>
                <div className="flex justify-between gap-3"><dt className="type-body text-muted">Net cash flow</dt><dd className="type-figure-row"><Amount value={bridge.netCash} currency={getMainCurrency()} tone="flow" /></dd></div>
                {bridge.creditedInterest > 0 && (
                  <div className="flex justify-between gap-3"><dt className="type-caption text-muted">Includes credited interest</dt><dd className="type-figure-row text-muted"><Amount value={bridge.creditedInterest} currency={getMainCurrency()} /></dd></div>
                )}
                {bridge.transferFees > 0 && (
                  <div className="flex justify-between gap-3"><dt className="type-caption text-muted">Transfer fees</dt><dd className="type-figure-row text-money-out"><Amount value={-bridge.transferFees} currency={getMainCurrency()} tone="flow" /></dd></div>
                )}
                <div className="flex justify-between gap-3 border-t border-line pt-1.5"><dt className="type-body-strong text-ink">Closing cash</dt><dd className="type-figure-row text-ink"><Amount value={bridge.closingCash} currency={getMainCurrency()} /></dd></div>
                {bridge.reservedCash > 0 && (
                  <>
                    <div className="flex justify-between gap-3"><dt className="type-caption text-muted">Reserved cash</dt><dd className="type-figure-row text-attention-text"><Amount value={bridge.reservedCash} currency={getMainCurrency()} /></dd></div>
                    <div className="flex justify-between gap-3"><dt className="type-body text-muted">Discretionary cash</dt><dd className="type-figure-row text-ink"><Amount value={bridge.discretionaryCash} currency={getMainCurrency()} /></dd></div>
                  </>
                )}
                {(bridge.accruedInterest !== 0 || bridge.marketValuation !== 0) && (
                  <>
                    {bridge.accruedInterest !== 0 && (
                      <div className="flex justify-between gap-3"><dt className="type-body text-muted">Accrued APY interest</dt><dd className="type-figure-row text-ink"><Amount value={bridge.accruedInterest} currency={getMainCurrency()} tone="flow" /></dd></div>
                    )}
                    {bridge.marketValuation !== 0 && (
                      <div className="flex justify-between gap-3"><dt className="type-body text-muted">Market valuation</dt><dd className="type-figure-row text-ink"><Amount value={bridge.marketValuation} currency={getMainCurrency()} tone="flow" /></dd></div>
                    )}
                    <div className="flex justify-between gap-3 border-t border-line pt-1.5"><dt className="type-body-strong text-ink">Closing total</dt><dd className="type-figure-row text-ink"><Amount value={bridge.closingTotal} currency={getMainCurrency()} /></dd></div>
                  </>
                )}
                {(peakInTransit > 0 || bridge.inTransitStart > 0 || bridge.inTransitEnd > 0) && (
                  <div className="flex justify-between gap-3"><dt className="type-caption text-muted">Funds in transit (peak)</dt><dd className="type-figure-row text-attention-text"><Amount value={peakInTransit} currency={getMainCurrency()} /></dd></div>
                )}
                {bridge.unassigned !== 0 && (
                  <div className="flex justify-between gap-3"><dt className="type-caption text-attention-text">Unassigned exposure</dt><dd className="type-figure-row text-attention-text"><Amount value={bridge.unassigned} currency={getMainCurrency()} tone="flow" /></dd></div>
                )}
                {bridge.availableCredit > 0 && (
                  <div className="flex justify-between gap-3 border-t border-line pt-1.5"><dt className="type-caption text-muted">Available credit (not cash)</dt><dd className="type-figure-row text-muted"><Amount value={bridge.availableCredit} currency={getMainCurrency()} /></dd></div>
                )}
              </dl>
            </section>
            {!showChart && biggestCard}
          </aside>
        </div>
      )}

      {panel && (() => {
        const nextIncome = nextIncomeAfter(projection.events, panel.date);
        return (
          <ForecastDayPanel
            date={panel.date}
            events={panel.events}
            title={panel.title}
            balance={dayOf(panel.date)?.total}
            nextIncomeDate={nextIncome ? iso(addDays(parseLocalDate(nextIncome.date), 1)) : undefined}
            onClose={() => setPanel(null)}
            onEdit={editEvent}
            onMove={requestMove}
            onSkip={skipEvent}
            onWithhold={withholdEvent}
            onDetails={event => { setPanel(null); setDetailEvent(event); }}
            onAdd={() => {
              setFormDate(panel.date);
              setPanel(null);
              setEditingRecurring(null);
              setFormMode('recurring');
            }}
          />
        );
      })()}

      {ledgerDetails.length > 0 && (
        <TransactionDetailModal
          isOpen
          title="Booked transactions"
          transactions={ledgerDetails}
          accounts={accounts}
          tags={tags}
          onClose={() => setDetailEvent(null)}
        />
      )}

      {!!projection.overdueGoals?.length && (
        <section aria-label="Overdue goals" className="surface-card rounded-[var(--radius-xl)] p-4">
          <h2 className="type-card-title text-ink">Overdue goals</h2>
          {projection.overdueGoals.map(event => (
            <Button key={event.key} variant="ghost" onPress={() => setDetailEvent(event)}>{event.description}</Button>
          ))}
        </section>
      )}

      {!!projection.excludedGoals?.some(event => event.goalOccurrence?.override) && (
        <section aria-label="Excluded goals" className="surface-card rounded-[var(--radius-xl)] p-4">
          <h2 className="type-card-title text-ink">Excluded goal occurrences</h2>
          {projection.excludedGoals.filter(event => event.goalOccurrence?.override).map(event => (
            <Button key={event.key} variant="ghost" onPress={() => setDetailEvent(event)}>{event.description}</Button>
          ))}
        </section>
      )}

      {detailEvent?.kind === 'goal' && (
        <GoalEventDetailSheet
          event={detailEvent}
          accountName={accountName}
          onClose={() => setDetailEvent(null)}
          onEditGoal={() => { editEvent(detailEvent); setDetailEvent(null); }}
          onAdjust={occurrence => { setDetailEvent(null); setOverrideItem(occurrence); }}
        />
      )}

      {detailEvent?.occurrence && (
        <EventDetailSheet
          occurrence={detailEvent.occurrence}
          accountName={accountName}
          transactionDate={id => transactionDates.get(id)}
          balanceAfter={detailEvent.balanceAfter}
          fx={detailEvent.fx}
          transactions={transactions}
          onClose={() => setDetailEvent(null)}
          onAdjust={o => { setDetailEvent(null); setOverrideItem(o); }}
          onEditSource={() => { const event = detailEvent; setDetailEvent(null); editEvent(event); }}
          onToggleAllowanceExclusion={toggleAllowanceExclusion}
          onCloseAllowancePeriod={o => { setDetailEvent(null); closeAllowancePeriod(o); }}
          onBatchReconcileAllowance={(o, nextAmount, reason) => { setDetailEvent(null); batchReconcileAllowance(o, nextAmount, reason); }}
        />
      )}

      {confirming && (
        <ConfirmDialog
          isOpen
          onClose={() => setConfirming(null)}
          onConfirm={() => applySuggestion(confirming)}
          title={`${suggestionTitle(confirming)}?`}
          message={confirming.action === 'pause-goal'
            ? `Its saving stops counting in the forecast until you put it back. Your goal itself isn't changed. You can undo this.`
            : `It moves from ${shortDay(confirming.event.date)} to ${shortDay(confirming.toDate!)}. You can undo this.`}
          confirmLabel={confirming.action === 'pause-goal' ? 'Pause it' : 'Move it'}
        />
      )}

      {pendingMove && (
        <EditRecurrenceModal
          isOpen
          title={`Move ${pendingMove.event.description}?`}
          message={`To ${shortDay(pendingMove.toDate)}. Which payments should move?`}
          onClose={() => setPendingMove(null)}
          onEditSingle={moveJustThis}
          onEditFuture={moveThisAndLater}
          onEditSeries={moveWholeSeries}
          impacts={moveImpacts}
        />
      )}

      {editChoice?.occurrence && (
        <EditRecurrenceModal isOpen onClose={() => setEditChoice(null)} onEditSingle={editThisOne}
          onEditFuture={editFuture} onEditSeries={editSeries}
          counts={recurrenceScopeCounts(projection.events, editChoice.occurrence)}
        />
      )}

      {overrideItem && (
        <RecurringOverrideModal
          occurrence={overrideItem}
          accounts={accounts}
          recurringTransactionOverrides={recurringTransactionOverrides}
          onClose={() => setOverrideItem(null)}
          onSave={saveRecurringOverride}
          onDelete={deleteRecurringOverride}
          preview={draft => projectionImpact(projection, forecastFromData(
            { recurring: recurringTransactions, overrides: withOverride(recurringTransactionOverrides, overrideItem.sourceId, overrideItem.originalDate, draft), bills: allBills, invoices, categories: expenseCategories, accounts, transactions, loanPaymentOverrides },
            selectedAccounts, financialGoals, activeGoalIds, today, end, convert, assumptions,
          ))}
        />
      )}

      {reviewDialog}

      {formMode && (
        <RecurringTransactionModal
          isOpen
          onClose={() => { setFormMode(null); setEditingRecurring(null); setPendingEndedRecurring(null); setEditingBill(null); }}
          onSave={data => {
            saveSeriesEdit(data, pendingEndedRecurring);
            setFormMode(null);
            setEditingRecurring(null);
            setPendingEndedRecurring(null);
          }}
          onSaveBill={data => { saveBillPayment(data); setFormMode(null); setEditingBill(null); setPendingEndedRecurring(null); }}
          accounts={accounts}
          incomeCategories={incomeCategories}
          expenseCategories={expenseCategories}
          recurringTransactionToEdit={editingRecurring}
          billToEdit={editingBill}
          initialMode={formMode}
          initialDate={formDate}
          previewSeries={editingRecurring && selectedAccounts.length ? draft => previewSeriesEdit(
            recurringTransactions, draft, pendingEndedRecurring, projection, recurring => forecastFromData(
              { recurring, overrides: recurringTransactionOverrides, bills: allBills, invoices, categories: expenseCategories, accounts, transactions, loanPaymentOverrides },
              selectedAccounts, financialGoals, activeGoalIds, today, end, convert, assumptions,
            ),
          ) : undefined}
        />
      )}

      {allowanceModalOpen && (
        <SpendingAllowanceModal
          onClose={() => { setAllowanceModalOpen(false); setEditingAllowance(null); }}
          onSave={saveRecurringTransaction}
          accounts={accounts}
          expenseCategories={expenseCategories}
          overrides={recurringTransactionOverrides}
          allowanceToEdit={editingAllowance}
        />
      )}

      {editingGoal && (
        <GoalScenarioModal
          onClose={() => setEditingGoal(null)}
          onSave={saveFinancialGoal}
          goalToEdit={editingGoal}
          financialGoals={financialGoals}
          accounts={accounts}
        />
      )}
    </div>
  );
};

export default Forecasting;
