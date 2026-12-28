import { useSeriesOverrideReview } from '../hooks/useSeriesOverrideReview';
import React, { useEffect, useMemo, useState } from 'react';
import { useLocalDate } from '../hooks/useLocalDay';
import { toast } from 'sonner';
import type { BillPayment, FinancialGoal, Page, RecurringTransaction, Transaction } from '../types';
import { formatCurrency, parseLocalDate, round2, safeAdd, safeSubtract, getMainCurrency } from '../utils';
import { sortAccountsByType } from '../utils/accountsModel';
import { buildDailyBalanceDeltas } from '../utils/balanceEngine';
import EditRecurrenceModal from '../components/EditRecurrenceModal';
import AddTransactionModal from '../components/AddTransactionModal';
import ForecastDayPanel from '../components/ForecastDayPanel';
import TransactionDetailModal from '../components/TransactionDetailModal';
import ForecastHorizonChart, { type ChartLine } from '../components/ForecastHorizonChart';
import ForecastList from '../components/ForecastList';
import GoalScenarioModal from '../components/GoalScenarioModal';
import PageHeader, { type PageStat } from '../components/PageHeader';
import EventDetailSheet, { GoalEventDetailSheet } from '../components/EventDetailSheet';
import RecurringOverrideModal from '../components/RecurringOverrideModal';
import RecurringTransactionModal from '../components/RecurringTransactionModal';
import { withOverride } from '../utils/occurrenceOverrides';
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
import ForecastWaterfall from '../components/ForecastWaterfall';
import { MerchantLogo } from '../components/EntityIcon';
import AnnualPlannerPanel from '../components/AnnualPlannerPanel';
import type { AnnualDraftIntention } from '../utils/annualPlanner';
import {
  aggregateForecastBuckets, buildForecastWaterfall, CHART_GRANULARITIES,
  type ChartGranularity,
} from '../utils/forecastCommandModel';
import {
  accountingBridge, blockedContractualMoves, forecastScopeAccounts, projectionImpact, FORECAST_RANGES, NO_ASSUMPTIONS, mergeWarrantTaxBills, WEEKLY_AFTER_DAYS, biggestAhead, bufferSuggestions, drivers, isDerivedBill, forecastBubbles, forecastRateGaps, hasUnassignedForecastMovements, isForecastCashAccount, forecastFromData, horizonSummary, lowestPoints, nextIncomeAfter, previewSeriesEdit, recurrenceScopeCounts, rangeEnd, rangeFromDuration,
  type BufferSuggestion, type Bubble, type Driver, type EventKind, type ForecastEvent, type ForecastRange,
} from '../utils/forecastModel';
import {
  addDays, billLinkIds, coversOccurrence, iso, makeConverter, moveFuture, moveSeries, nextDueAfterPosting, parseAmountInput, postDetails, type Occurrence,
} from '../utils/scheduleModel';

const SUBVIEWS = [
  { id: 'overview', label: 'Overview' },
  { id: 'annual', label: 'Annual plan' },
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

const EVENT_KIND_LABEL: Record<EventKind, string> = {
  recurring: 'Recurring',
  bill: 'Bill',
  loan: 'Loan',
  card: 'Card',
  property: 'Property',
  goal: 'Goal',
  ledger: 'Booked',
};

type Pending = { event: ForecastEvent; toDate: string };

interface ForecastingProps {
  setCurrentPage?: (page: Page) => void;
}

/** Talvo's cash horizon (D-010): when money comes and goes, and what to move to stay above your buffer. */
const Forecasting: React.FC<ForecastingProps> = ({ setCurrentPage }) => {
  const { accounts } = useAccountsContext();
  const { transactions, saveTransaction } = useTransactionsContext();
  const { tags } = useTagsContext();
  const { warrants } = useWarrantsContext();
  const { financialGoals, goalOrder, saveFinancialGoal } = useGoalsContext();
  const { incomeCategories, expenseCategories } = useCategoryContext();
  const { budgets } = useBudgetsContext();
  const { activeGoalIds, setActiveGoalIds } = useInsightsView();
  const { preferences, setPreferences } = usePreferencesContext();
  const mainCurrency = getMainCurrency();
  const convert = useMemo(() => makeConverter(mainCurrency, preferences.conversionRates),
    [mainCurrency, preferences.conversionRates]);
  const {
    recurringTransactions, recurringTransactionOverrides, billsAndPayments, loanPaymentOverrides,
    saveRecurringTransaction, saveRecurringOverride, deleteRecurringOverride, saveBillPayment,
  } = useScheduleContext();
  const isPhone = useIsMobile();

  const [accountScope, setSelectedAccountIds] = useState<string[]>();
  const [range, setRange] = useState<ForecastRange>(rangeFromDuration(preferences.defaultForecastPeriod));
  const [subview, setSubview] = useLocalStorage<'overview' | 'annual'>('crystal-forecast-subview', 'overview');
  const [granularity, setGranularity] = useLocalStorage<ChartGranularity>('crystal-forecast-granularity', 'daily');
  const [showCashOnly, setShowCashOnly] = useLocalStorage<boolean>('crystal-forecast-cash-only', false);
  const [draftIntentions, setDraftIntentions] = useLocalStorage<AnnualDraftIntention[]>('crystal-annual-draft-intentions', []);
  const [view, setView] = useState('chart');
  const [showGoals, setShowGoals] = useLocalStorage<boolean>('crystal-forecast-show-goals', true);
  const [splitAccounts, setSplitAccounts] = useLocalStorage<boolean>('crystal-forecast-split-accounts', false);
  const [showHistory, setShowHistory] = useLocalStorage<boolean>('crystal-forecast-show-history', false);
  const [moversTab, setMoversTab] = useState<'series' | 'items'>('series');
  const [excludeConditional, setExcludeConditional] = useState(false);
  const [incomeStress, setIncomeStress] = useState<number>(0);
  const [allowanceStress, setAllowanceStress] = useState<number>(0);
  const [posting, setPosting] = useState<Occurrence | null>(null);
  const [panel, setPanel] = useState<{ date: string; events: ForecastEvent[]; title?: string } | null>(null);
  const [pendingMove, setPendingMove] = useState<Pending | null>(null);
  const [confirming, setConfirming] = useState<BufferSuggestion | null>(null);
  const [dismissed, setDismissed] = useLocalStorage<string[]>('crystal-forecast-dismissed', []);
  const [editChoice, setEditChoice] = useState<ForecastEvent | null>(null);
  const [overrideItem, setOverrideItem] = useState<Occurrence | null>(null);
  const [detailEvent, setDetailEvent] = useState<ForecastEvent | null>(null);
  const ledgerIds = detailEvent?.ledgerTransactionIds;
  const ledgerDetails = useMemo(
    () => (ledgerIds ? transactions.filter(tx => ledgerIds.includes(tx.id)) : []),
    [ledgerIds, transactions],
  );
  const transactionDates = useMemo(() => new Map(transactions.map(tx => [tx.id, tx.date])), [transactions]);
  const [editingRecurring, setEditingRecurring] = useState<(Omit<RecurringTransaction, 'id'> & { id?: string }) | null>(null);
  const [pendingEndedRecurring, setPendingEndedRecurring] = useState<RecurringTransaction | null>(null);
  const [editingBill, setEditingBill] = useState<(Omit<BillPayment, 'id'> & { id?: string }) | null>(null);
  const [formMode, setFormMode] = useState<'recurring' | 'one-time' | null>(null);
  const [formDate, setFormDate] = useState<string | undefined>();
  const [editingGoal, setEditingGoal] = useState<FinancialGoal | null>(null);

  const safeSubview: 'overview' | 'annual' = subview === 'annual' ? 'annual' : 'overview';
  const safeGranularity: ChartGranularity = granularity === 'weekly' || granularity === 'monthly' ? granularity : 'daily';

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

  const scenarioAssumptions = useMemo(
    () => ({
      ...NO_ASSUMPTIONS,
      incomeChange: incomeStress,
      excludeConditionalIncome: excludeConditional,
      allowanceChange: allowanceStress,
    }),
    [incomeStress, excludeConditional, allowanceStress],
  );
  const hasScenario = excludeConditional || incomeStress !== 0 || allowanceStress !== 0;

  const baselineProjection = useMemo(() => {
    if (!hasScenario) return null;
    return forecastFromData(
      { recurring: recurringTransactions, overrides: recurringTransactionOverrides, bills: allBills, invoices, categories: expenseCategories, accounts, transactions, loanPaymentOverrides },
      selectedAccounts, financialGoals, activeGoalIds, today, end, convert, NO_ASSUMPTIONS,
      { goalOrder, globalCushion: cushion },
    );
  }, [hasScenario, recurringTransactions, recurringTransactionOverrides, allBills, invoices, expenseCategories, accounts, transactions, loanPaymentOverrides, today, end, selectedAccounts, financialGoals, activeGoalIds, convert, goalOrder, cushion]);

  const projection = useMemo(() => {
    return forecastFromData(
      { recurring: recurringTransactions, overrides: recurringTransactionOverrides, bills: allBills, invoices, categories: expenseCategories, accounts, transactions, loanPaymentOverrides },
      selectedAccounts, financialGoals, activeGoalIds, today, end, convert, scenarioAssumptions,
      { goalOrder, globalCushion: cushion },
    );
  }, [recurringTransactions, recurringTransactionOverrides, allBills, invoices, expenseCategories, accounts, transactions, loanPaymentOverrides, today, end, selectedAccounts, financialGoals, activeGoalIds, convert, scenarioAssumptions, goalOrder, cushion]);

  const summary = useMemo(() => horizonSummary(projection, cushion), [projection, cushion]);
  const bridge = useMemo(() => accountingBridge(projection, selectedAccounts, undefined, convert), [projection, selectedAccounts, convert]);
  const waterfall = useMemo(() => buildForecastWaterfall(projection, selectedAccounts, bridge), [projection, selectedAccounts, bridge]);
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
  const undismissedSuggestions = useMemo(() => allSuggestions.filter(item => !dismissed.includes(item.id)), [allSuggestions, dismissed]);
  const suggestions = useMemo(() => undismissedSuggestions.slice(0, 4), [undismissedSuggestions]);
  const blockedContracts = useMemo(() => hasIncompleteCoverage ? [] : blockedContractualMoves(projection, cushion), [projection, cushion, hasIncompleteCoverage]);
  const dismissedCount = allSuggestions.length - undismissedSuggestions.length;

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
          runningByAccount[acctId] = round2(safeSubtract(runningByAccount[acctId] ?? 0, delta));
        }
      }
      cursor.setDate(cursor.getDate() - 1);
      const prevIso = iso(cursor);
      const byAccountSnap = { ...runningByAccount };
      const total = round2(Object.values(byAccountSnap).reduce((s, v) => safeAdd(s, v), 0));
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

  const chartBuckets = useMemo(() => {
    if (safeGranularity === 'daily') return undefined;
    return aggregateForecastBuckets(
      chartDays,
      safeGranularity,
      cushion,
      undefined,
      chartDays[0] ? round2(safeSubtract(chartDays[0].cash ?? chartDays[0].total, chartDays[0].net)) : projection.start,
    );
  }, [safeGranularity, chartDays, cushion, projection.start]);

  const accountName = (id?: string) => accounts.find(account => account.id === id)?.name;
  const { saveSeriesEdit, reviewDialog } = useSeriesOverrideReview(iso(today), accountName);
  const dayOf = (date: string) => projection.days.find(day => day.date === date);

  const baselineLine = useMemo(() => {
    if (!baselineProjection || !hasScenario) return undefined;
    const byDate = new Map(baselineProjection.days.map(d => [d.date, showCashOnly ? (d.cash ?? d.total) : d.total]));
    return {
      label: 'Baseline',
      values: chartDays.map(d => byDate.get(d.date) ?? (showCashOnly ? (d.cash ?? d.total) : d.total)),
    };
  }, [baselineProjection, hasScenario, chartDays, showCashOnly]);

  const handleSavePosted = (toSave: (Omit<Transaction, 'id'> & { id?: string })[], toDelete: string[]) => {
    if (!posting) return;
    const withIds = toSave.map(tx => ({ ...tx, id: tx.id || `txn-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` }));
    saveTransaction(posting.series ? withIds.map(tx => ({ ...tx, recurringSourceId: posting.sourceId, recurringOccurrenceDate: posting.originalDate })) : withIds, toDelete);
    if (posting.series) {
      if (withIds[0] && coversOccurrence(posting, withIds[0].amount)) {
        const siblings = projection.events.map(e => e.occurrence).filter((o): o is Occurrence => !!o);
        saveRecurringTransaction({ ...posting.series, nextDueDate: nextDueAfterPosting(posting, siblings) });
      }
    } else if (posting.bill && withIds[0]) {
      const primary = withIds[0];
      const earlier = posting.bill.status === 'partial' ? billLinkIds(posting.bill) : [];
      const postedAmt = round2(safeAdd(Math.abs(primary.amount), earlier.length ? posting.bill.paidAmount ?? 0 : 0));
      const billFullAmt = Math.abs(posting.bill.amount);
      const isPartial = postedAmt > 0.005 && postedAmt < billFullAmt - 0.01;
      const links = [...earlier, primary.id];
      const { linkedTransactionIds: _previous, ...bill } = posting.bill;
      saveBillPayment({
        ...bill,
        status: isPartial ? 'partial' : 'paid',
        paidAmount: isPartial ? postedAmt : undefined,
        accountId: primary.accountId,
        dueDate: earlier.length ? posting.bill.dueDate : primary.date,
        resolvedDate: isPartial ? undefined : primary.date,
        linkedTransactionId: links[0],
        ...(links.length > 1 ? { linkedTransactionIds: links.slice(1) } : {}),
      });
    }
    toast.success(`${posting.description} recorded`);
    setPosting(null);
  };
  const openMover = (mover: Driver) => {
    if (mover.key === 'other') {
      const topKeys = new Set(movers.filter(item => item.key !== 'other').map(item => item.key));
      const events = projection.events.filter(event => Math.abs(event.amount) >= 0.005 && !topKeys.has(event.seriesKey));
      if (events.length) setPanel({ date: events[0].date, events, title: 'Other movements' });
      return;
    }
    const events = projection.events.filter(event => event.seriesKey === mover.key);
    if (events.length) setPanel({ date: events[0].date, events, title: mover.label });
  };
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
      selectedAccounts, financialGoals, activeGoalIds, today, end, convert, NO_ASSUMPTIONS,
    ));
    const others = recurringTransactions.filter(rt => rt.id !== series.id);
    const existing = recurringTransactionOverrides.find(item => item.recurringTransactionId === occurrence.sourceId && item.originalDate === occurrence.originalDate);
    const { ended, started } = moveFuture(series, occurrence.originalDate, toDate);
    return {
      single: run(recurringTransactions, withOverride(recurringTransactionOverrides, occurrence.sourceId, occurrence.originalDate, { ...existing, recurringTransactionId: occurrence.sourceId, originalDate: occurrence.originalDate, date: toDate })),
      future: run([...others, ended, { ...started, id: `${series.id}-preview` } as RecurringTransaction]),
      series: run([...others, moveSeries(series, occurrence.originalDate, toDate)]),
    };
  }, [pendingMove, projection, recurringTransactions, recurringTransactionOverrides, allBills, invoices, expenseCategories, accounts, transactions, loanPaymentOverrides, selectedAccounts, financialGoals, activeGoalIds, today, end, convert]);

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
      setEditingRecurring(seriesOf(editChoice) ?? null);
      setFormMode('recurring');
    }
    setEditChoice(null);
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
  const hasBufferRisk = hasIncompleteCoverage || dipsBelow || hasIntradayRisk;

  const biggestCard = biggest.length > 0 && (
    <section aria-label="Biggest ahead" className="surface-card rounded-[var(--radius-xl)] p-5 max-md:p-4">
      <h2 className="type-card-title text-ink">Biggest ahead</h2>
      <p className="type-caption text-muted">Select an item to reschedule or inspect.</p>
      <ul className="mt-3 grid gap-x-8 border-t border-line md:grid-cols-2">
        {biggest.map(event => {
          const acct = accountName(event.accountId);
          return (
            <li key={event.key} className="border-b border-line">
              <button
                type="button"
                onClick={() => setPanel({ date: event.date, events: [event] })}
                className="flex min-h-14 w-full cursor-pointer items-center gap-3 py-2 text-left transition-colors hover:bg-inset/40"
              >
                <MerchantLogo
                  merchant={event.occurrence?.merchant || event.description}
                  description={event.description}
                  size={34}
                  isTransfer={event.occurrence?.type === 'transfer'}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="type-body-strong truncate text-ink">{event.description}</span>
                    <Badge tone="neutral" className="shrink-0">{EVENT_KIND_LABEL[event.kind]}</Badge>
                  </div>
                  <p className="type-caption mt-0.5 truncate text-muted">
                    {shortDay(event.date)}{acct ? ` · ${acct}` : ''}
                  </p>
                </div>
                <span className="type-figure-row shrink-0"><Amount value={event.amount} currency={getMainCurrency()} tone="flow" /></span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );

  const globalLowValue = lows.length > 0 ? Math.min(...lows.map(low => low.value)) : null;
  const globalLowIdx = globalLowValue !== null ? lows.findIndex(low => low.value === globalLowValue) : -1;

  const openDay = (date: string) => setPanel({ date, events: dayOf(date)?.events ?? [] });
  const lowCard = lows.length > 0 && (
    <div aria-label="Low points" className="flex flex-wrap items-center gap-2 pt-3 border-t border-line">
      <span className="type-caption font-semibold uppercase tracking-wider text-muted mr-1">Lows</span>
      {lows.map((low, index) => {
        const isDeficit = low.value < 0;
        const isBelowCushion = !isDeficit && low.value < cushion;
        const isGlobalMin = index === globalLowIdx;
        const matchesEarlier = lows.slice(0, index).some(prev => prev.date === low.date && prev.value === low.value);
        if (matchesEarlier) return null;
        return (
          <button
            key={low.label}
            type="button"
            onClick={() => openDay(low.date)}
            className={cn(
              'inline-flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-xs transition-colors',
              isGlobalMin && (isDeficit || isBelowCushion)
                ? 'border-money-out/50 bg-money-out/10 text-money-out font-semibold'
                : isBelowCushion
                  ? 'border-attention-text/45 bg-amber-soft/75 text-attention-text font-medium'
                  : 'border-line bg-inset/60 text-ink hover:border-line-strong hover:bg-inset',
            )}
          >
            <span className="text-muted">{low.label}</span>
            <span className="font-semibold tabular-nums"><Amount value={low.value} currency={getMainCurrency()} /></span>
            <span className="text-muted">({shortDay(low.date)})</span>
          </button>
        );
      })}
    </div>
  );

  const maxMoverAbs = Math.max(1, ...movers.map(m => Math.abs(m.total)));
  const topMoversCard = (
    <section aria-label="Drivers" className="surface-card flex flex-col rounded-[var(--radius-xl)] p-5 max-md:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="type-card-title text-ink">{moversTab === 'series' ? 'Top movers' : 'Biggest ahead'}</h2>
          <p className="type-caption text-muted">
            {moversTab === 'series' ? `Largest series through ${shortDay(iso(end))}` : 'Select an item to reschedule or inspect'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <SegmentedControl
            items={[{ id: 'series', label: 'By series' }, { id: 'items', label: 'Single items' }]}
            activeId={moversTab}
            onChange={id => setMoversTab(id as 'series' | 'items')}
          />
        </div>
      </div>

      {moversTab === 'series' ? (
        movers.length === 0 ? (
          <p className="type-caption mt-4 text-muted">No scheduled movements in this period.</p>
        ) : (
          <ul className="mt-4 flex-1 space-y-3">
            {movers.map(mover => {
              const pct = Math.max(3, Math.round((Math.abs(mover.total) / maxMoverAbs) * 100));
              const isPositive = mover.total > 0;
              const isFixed = mover.kind === 'loan' || mover.kind === 'card' || mover.kind === 'property' || mover.kind === 'goal';
              const barColor = isPositive ? 'bg-money-in' : isFixed ? 'bg-[var(--chart-1)]' : 'bg-money-out/85';
              return (
                <li key={mover.key}>
                  <button
                    type="button"
                    onClick={() => openMover(mover)}
                    className="group block w-full cursor-pointer rounded-[var(--radius-md)] p-1 -m-1 text-left transition-colors hover:bg-inset/40"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <MerchantLogo
                          merchant={mover.key === 'other' ? undefined : mover.label}
                          description={mover.label}
                          size={24}
                          fallbackIcon={mover.key === 'other' ? 'more-horizontal' : undefined}
                        />
                        <span className="type-body-strong truncate text-ink group-hover:text-primary">{mover.label}</span>
                        {mover.count > 1 && (
                          <span className="type-caption shrink-0 rounded-[var(--radius-sm)] border border-line bg-inset/60 px-1.5 py-0.5 tabular-nums text-muted">
                            ×{mover.count}
                          </span>
                        )}
                      </div>
                      <span className="type-figure-row shrink-0">
                        <Amount value={mover.total} currency={getMainCurrency()} tone="flow" />
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-inset">
                      <div className={cn('h-full rounded-full transition-all duration-300', barColor)} style={{ width: `${pct}%` }} />
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )
      ) : biggest.length === 0 ? (
        <p className="type-caption mt-4 text-muted">No upcoming items in this period.</p>
      ) : (
        <ul className="mt-3 divide-y divide-line">
          {biggest.map(event => {
            const acct = accountName(event.accountId);
            return (
              <li key={event.key}>
                <button
                  type="button"
                  onClick={() => setPanel({ date: event.date, events: [event] })}
                  className="flex min-h-13 w-full cursor-pointer items-center gap-3 py-2 text-left transition-colors hover:bg-inset/40"
                >
                  <MerchantLogo
                    merchant={event.occurrence?.merchant || event.description}
                    description={event.description}
                    size={30}
                    isTransfer={event.occurrence?.type === 'transfer'}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="type-body-strong truncate text-ink">{event.description}</span>
                      <Badge tone="neutral" className="shrink-0">{EVENT_KIND_LABEL[event.kind]}</Badge>
                    </div>
                    <p className="type-caption mt-0.5 truncate text-muted">
                      {shortDay(event.date)}{acct ? ` · ${acct}` : ''}
                    </p>
                  </div>
                  <span className="type-figure-row shrink-0"><Amount value={event.amount} currency={getMainCurrency()} tone="flow" /></span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );

  const displayControls = (
    <div className="w-60 max-w-full space-y-3">
      <p className="type-caption text-muted">Customize what is drawn on the cash horizon chart.</p>
      <div className="space-y-2.5">
        <Switch isSelected={showHistory} onChange={setShowHistory}>Past 30 days</Switch>
        <Switch isSelected={showGoals} onChange={setShowGoals}>Goal markers</Switch>
        {bridge.valuation !== 0 && <Switch isSelected={showCashOnly} onChange={setShowCashOnly}>Cash only</Switch>}
        {selectedAccounts.length > 1 && <Switch isSelected={splitAccounts} onChange={setSplitAccounts}>Split by account</Switch>}
      </div>
    </div>
  );

  const openAccounts = accounts.filter(account => account.status !== 'closed');
  const primaryAccountIds = openAccounts.filter(account => account.isPrimary).map(account => account.id);
  const cashAccountIds = openAccounts.filter(isForecastCashAccount).map(account => account.id);
  const sameSelection = (ids: string[]) => ids.length === selectedAccountIds.length && ids.every(id => selectedAccountIds.includes(id));

  return (
    <div className="space-y-6 pb-8 max-md:space-y-4">
      {isPhone ? (
        <>
          <div className="flex items-center justify-between gap-3">
            <h1 className="text-[1.875rem] font-extrabold leading-[2.2rem] tracking-[-0.02em] text-ink">Forecast</h1>
            <Button size="sm" icon="add-01" onPress={() => { setEditingBill(null); setEditingRecurring(null); setPendingEndedRecurring(null); setFormDate(undefined); setFormMode('one-time'); }}>Plan</Button>
          </div>
          <dl className="grid grid-cols-3 divide-x divide-line rounded-[22px] surface-card px-1 py-2.5">
            <div className="min-w-0 px-2 text-center">
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted">Today</dt>
              <dd className="mt-0.5 truncate text-[0.875rem] font-extrabold tabular-nums text-ink [&_.amount-fraction]:hidden">
                <Amount value={summary.today} currency={getMainCurrency()} />
              </dd>
            </div>
            <div className="min-w-0 px-2 text-center">
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted">Lowest</dt>
              <dd className={cn(
                'mt-0.5 truncate text-[0.875rem] font-extrabold tabular-nums [&_.amount-fraction]:hidden',
                (summary.lowest?.value ?? 0) < cushion && '[&_.amount-integer]:text-money-out [&_.amount-symbol]:text-money-out text-money-out'
              )}>
                <Amount value={summary.lowest?.value ?? 0} currency={getMainCurrency()} />
              </dd>
            </div>
            <div className="min-w-0 px-2 text-center">
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted">End</dt>
              <dd className="mt-0.5 truncate text-[0.875rem] font-extrabold tabular-nums text-ink [&_.amount-fraction]:hidden">
                <Amount value={summary.end} currency={getMainCurrency()} />
              </dd>
            </div>
          </dl>
          <div className="flex items-center gap-2">
            <Popover
              title="Accounts"
              trigger={
                <button
                  type="button"
                  className="inline-flex h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-line-strong bg-surface px-3.5 text-[0.8125rem] font-bold text-ink"
                >
                  <Icon name="bank" size={16} className="text-muted" />
                  <span>
                    {sameSelection(primaryAccountIds) ? 'Primary' : sameSelection(cashAccountIds) ? 'All cash' : `${selectedAccounts.length} accounts`}
                  </span>
                  <Icon name="chevron_down" size={16} className="text-muted" />
                </button>
              }
            >
              <div className="space-y-4">
                <MultiSelect
                  className="w-full"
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
                  <div className="flex flex-wrap gap-2" role="group" aria-label="Account scope presets">
                    {primaryAccountIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setSelectedAccountIds(primaryAccountIds)}
                        className={cn(
                          'type-caption cursor-pointer rounded-full px-3.5 font-medium transition-colors max-md:min-h-11',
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
                          'type-caption cursor-pointer rounded-full px-3.5 font-medium transition-colors max-md:min-h-11',
                          sameSelection(cashAccountIds) ? 'bg-pill text-on-pill' : 'bg-inset text-muted hover:bg-line/40 hover:text-ink'
                        )}
                      >
                        All cash
                      </button>
                    )}
                  </div>
                )}
              </div>
            </Popover>
            <div className="min-w-0 flex-1">
              <SegmentedControl items={SUBVIEWS} activeId={safeSubview} onChange={id => setSubview(id as 'overview' | 'annual')} scrollable />
            </div>
          </div>
          {safeSubview !== 'annual' && (
            <SegmentedControl items={FORECAST_RANGES} activeId={range} onChange={id => setRange(id as ForecastRange)} scrollable />
          )}
        </>
      ) : (
        <>
          <PageHeader
            title="Forecast"
            stats={pageStats}
            actions={
              <Button icon="add-01" onPress={() => { setEditingBill(null); setEditingRecurring(null); setPendingEndedRecurring(null); setFormDate(undefined); setFormMode('one-time'); }}>Plan item</Button>
            }
          />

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
              <SegmentedControl items={SUBVIEWS} activeId={safeSubview} onChange={id => setSubview(id as 'overview' | 'annual')} scrollable />
              {safeSubview === 'overview' && <SegmentedControl items={VIEWS} activeId={view} onChange={setView} />}
              {safeSubview !== 'annual' && (
                <SegmentedControl items={FORECAST_RANGES} activeId={range} onChange={id => setRange(id as ForecastRange)} scrollable />
              )}
            </div>
          </div>
        </>
      )}

      {!hasAccounts ? (
        <EmptyState icon="bank" title="Choose an account" description="The forecast follows the accounts you pick." />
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
          assumptions={scenarioAssumptions}
          modeLabel={hasScenario ? 'Scenario' : 'Expected'}
          convert={convert}
          today={today}
          draftIntentions={draftIntentions}
          onChangeDraftIntentions={setDraftIntentions}
          onOpenBudget={setCurrentPage ? () => setCurrentPage('Budget') : undefined}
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
      ) : (
        <div className="space-y-6 max-md:space-y-4">
          {showChart && (
            <div className="grid gap-6 max-md:gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
              <section aria-label="Cash horizon" className="surface-card min-w-0 rounded-[var(--radius-xl)] p-5 max-md:p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                  <div className="min-w-0">
                    <h2 className="type-card-title text-ink">Cash horizon</h2>
                    <p className="type-caption text-muted">
                      {safeGranularity !== 'daily'
                        ? 'Intra-period minimum markers highlight real dips masked by bucket closing balances.'
                        : isPhone ? 'Select a row below to change a date.' : isWeekly ? 'Bubbles are grouped by week on this range. Choose 90 days or fewer to drag them.' : 'Drag a bill to another day. Loans, cards and goals are fixed.'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {!!projection.pendingLedger?.length && (
                      <Popover
                        title="Pending bank transactions"
                        placement="bottom end"
                        trigger={<Button size="sm" variant="ghost">{projection.pendingLedger.length} pending</Button>}
                      >
                        <div className="w-80 max-w-full space-y-2">
                          <p className="type-caption text-muted">Authorizations are tracked separately from projected cash.</p>
                          <ul className="max-h-60 divide-y divide-line overflow-y-auto">
                            {projection.pendingLedger.map(tx => (
                              <li key={tx.id} className="flex items-center justify-between gap-3 py-2">
                                <div className="min-w-0">
                                  <p className="type-body-strong truncate text-ink">{tx.merchant || tx.description}</p>
                                  <p className="type-caption text-muted">{shortDay(tx.date.slice(0, 10))} · {accountName(tx.accountId)}</p>
                                </div>
                                <Amount value={tx.amount} currency={tx.currency} />
                              </li>
                            ))}
                          </ul>
                        </div>
                      </Popover>
                    )}
                    {!!projection.overdueGoals?.length && (
                      <Popover
                        title="Overdue goals"
                        placement="bottom end"
                        trigger={<Button size="sm" variant="ghost">{projection.overdueGoals.length} overdue {projection.overdueGoals.length === 1 ? 'goal' : 'goals'}</Button>}
                      >
                        <div className="flex w-72 flex-col gap-1.5">
                          {projection.overdueGoals.map(event => (
                            <Button key={event.key} size="sm" variant="secondary" onPress={() => setDetailEvent(event)}>{event.description}</Button>
                          ))}
                        </div>
                      </Popover>
                    )}
                    <Popover
                      title="What-if scenarios"
                      placement="bottom end"
                      trigger={
                        <Button size="sm" variant={hasScenario ? 'primary' : 'secondary'} icon="sparkles">
                          {hasScenario ? 'Scenario on' : 'Scenarios'}
                        </Button>
                      }
                    >
                      <div className="w-64 max-w-full space-y-3">
                        <p className="type-caption text-muted">Compare a stressed forecast against your baseline.</p>
                        <Switch isSelected={excludeConditional} onChange={setExcludeConditional}>Exclude conditional income</Switch>
                        <div className="space-y-1.5">
                          <p className="type-caption font-medium text-ink">Income stress</p>
                          <SegmentedControl
                            items={[{ id: '-10', label: '-10%' }, { id: '0', label: '0%' }, { id: '10', label: '+10%' }]}
                            activeId={String(incomeStress)}
                            onChange={id => setIncomeStress(Number(id))}
                          />
                        </div>
                        <div className="space-y-1.5">
                          <p className="type-caption font-medium text-ink">Allowance stress</p>
                          <SegmentedControl
                            items={[{ id: '0', label: '0%' }, { id: '10', label: '+10%' }, { id: '20', label: '+20%' }]}
                            activeId={String(allowanceStress)}
                            onChange={id => setAllowanceStress(Number(id))}
                          />
                        </div>
                        {hasScenario && (
                          <Button size="sm" variant="ghost" onPress={() => { setExcludeConditional(false); setIncomeStress(0); setAllowanceStress(0); }}>
                            Reset scenario
                          </Button>
                        )}
                      </div>
                    </Popover>
                    <SegmentedControl
                      items={CHART_GRANULARITIES}
                      activeId={safeGranularity}
                      onChange={id => setGranularity(id as ChartGranularity)}
                    />
                    <Popover
                      title="Display options"
                      placement="bottom end"
                      trigger={
                        <Button size="sm" variant="secondary" icon="sliders-horizontal">
                          Display
                        </Button>
                      }
                    >
                      {displayControls}
                    </Popover>
                  </div>
                </div>
                <ForecastHorizonChart
                  days={chartDays}
                  today={projection.days[0]?.date}
                  bubbles={bubbles}
                  cushion={cushion}
                  lowest={summary.lowest}
                  plotHeight={isPhone ? 210 : 300}
                  revealKey={`${range}-${selectedAccountIds.join()}-${splitAccounts}-${showHistory}`}
                  showBubbles={!isPhone}
                  markers={markers}
                  lines={accountLines}
                  granularity={safeGranularity}
                  buckets={chartBuckets}
                  showCashOnly={showCashOnly}
                  baselineLine={baselineLine}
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
                  {!isPhone && safeGranularity === 'daily' && <li className="type-caption flex items-center gap-1.5 text-muted"><span aria-hidden="true" className="h-3 w-0 border-l-2 border-dotted border-muted" />Dotted line: expected transaction</li>}
                  {accountLines?.map(line => (
                    <li key={line.id} className="type-caption flex items-center gap-1.5 text-muted">
                      <span aria-hidden="true" className="h-0.5 w-3 rounded-full" style={{ backgroundColor: line.colour }} />{line.name}
                    </li>
                  ))}
                </ul>
                {lowCard}
              </section>

              <aside className="min-w-0">
                <section aria-label="Buffer & health" className="surface-card flex h-full flex-col rounded-[var(--radius-xl)] p-5">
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
                          <p className="type-caption mt-0.5 text-muted">From {shortDay(summary.below.first!)}. Lowest point is {summary.lowest && <span className="whitespace-nowrap font-semibold text-money-out"><Amount value={summary.lowest.value} currency={getMainCurrency()} /></span>}.</p>
                        </>
                      ) : (
                        <>
                          <h2 className="type-body-strong text-ink">Closing cash stays above your buffer</h2>
                          {summary.lowest && <p className="type-caption mt-0.5 text-muted">Lowest point <span className="whitespace-nowrap font-medium text-ink"><Amount value={summary.lowest.value} currency={getMainCurrency()} /></span> on {shortDay(summary.lowest.date)}.</p>}
                        </>
                      )}
                    </div>
                  </div>

                  {!hasIncompleteCoverage && hasIntradayRisk && (
                    <p className="type-caption mt-3 text-attention-text">
                      If payments go out before income arrives on {shortDay(intradayRisk.date)}, combined cash could reach <Amount value={intradayRisk.value} currency={getMainCurrency()} />.
                    </p>
                  )}

                  <div className="mt-4 border-t border-line pt-3">
                    <div className="flex items-end gap-1">
                      <IconButton icon="minus-sign" label="Lower the buffer" isDisabled={cushion <= 0} onPress={() => setCushion(cushion - BUFFER_STEP)} />
                      <AmountInput
                        key={cushion}
                        className="min-w-0 flex-1"
                        label="Cash buffer"
                        currency={getMainCurrency()}
                        defaultValue={cushion ? String(cushion) : ''}
                        onBlur={e => { const v = parseAmountInput((e.target as HTMLInputElement).value); setCushion(Number.isFinite(v) ? v : 0); }}
                        onKeyDown={e => {
                          if (e.key === 'Enter') {
                            const v = parseAmountInput((e.currentTarget as HTMLInputElement).value);
                            setCushion(Number.isFinite(v) ? v : 0);
                            (e.currentTarget as HTMLInputElement).blur();
                          }
                        }}
                      />
                      <IconButton icon="add-01" label="Raise the buffer" onPress={() => setCushion(cushion + BUFFER_STEP)} />
                    </div>
                    <p className="type-caption mt-1 text-muted">The least you want to keep. Safe to spend uses the same number.</p>
                  </div>

                  {dipsBelow && suggestions.length > 0 && (
                    <div className="-mx-5 mt-4 border-t border-line">
                      <ul aria-label="Ways to stay above your buffer" className="divide-y divide-line">
                        {suggestions.map(item => (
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

                  {dismissedCount > 0 && dipsBelow && (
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
              </aside>
            </div>
          )}

          {showChart && (
            <div className="grid gap-6 max-md:gap-4 lg:grid-cols-2">
              <ForecastWaterfall
                waterfall={waterfall}
                bridge={bridge}
                peakInTransit={peakInTransit}
                hasMissingRates={hasMissingRates}
              />
              {topMoversCard}
            </div>
          )}

          {showList && (
            <>
              <ForecastList days={projection.days} cushion={cushion} accountName={accountName} onOpen={event => setPanel({ date: event.date, events: [event] })} onMove={requestMove} />
              {!showChart && biggestCard}
            </>
          )}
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
            onPost={event => {
              if (!event.occurrence) return;
              setPanel(null);
              setPosting(event.occurrence);
            }}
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
          onClose={() => setDetailEvent(null)}
          onAdjust={o => { setDetailEvent(null); setOverrideItem(o); }}
          onEditSource={() => { const event = detailEvent; setDetailEvent(null); editEvent(event); }}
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
            selectedAccounts, financialGoals, activeGoalIds, today, end, convert, NO_ASSUMPTIONS,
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
              selectedAccounts, financialGoals, activeGoalIds, today, end, convert, NO_ASSUMPTIONS,
            ),
          ) : undefined}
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

      {posting && (
        <AddTransactionModal
          onClose={() => setPosting(null)}
          onSave={handleSavePosted}
          accounts={accounts}
          incomeCategories={incomeCategories}
          expenseCategories={expenseCategories}
          tags={tags}
          transactions={transactions}
          {...postDetails(posting)}
        />
      )}
    </div>
  );
};

export default Forecasting;
