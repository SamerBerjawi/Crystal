import { goalOccurrenceSource } from '../utils/goalSchedule';
import CalendarFeedDialog from '../components/CalendarFeedDialog';
import { calendarFeedDates } from '../utils/calendarFeed';
import { changeInvoiceTermPayment, invoiceOccurrenceId, invoicePaymentIds, invoiceTermPaymentIds } from '../utils/invoicesModel';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { useLocalDate } from '../hooks/useLocalDay';
import { toast } from 'sonner';
import { useSeriesOverrideReview } from '../hooks/useSeriesOverrideReview';
import type { BillPayment, RecurringTransaction, Transaction } from '../types';
import { parseLocalDate, getMainCurrency, round2, safeAdd } from '../utils';
import AddTransactionModal from '../components/AddTransactionModal';
import { CalendarMonth, CalendarWeek, FlowTotal, weekOf } from '../components/CalendarMonth';
import DayBars from '../components/DayBars';
import EditRecurrenceModal from '../components/EditRecurrenceModal';
import OccurrenceRow, { SOURCE_LABEL, type OccurrenceActions } from '../components/OccurrenceRow';
import PageHeader, { type PageStat } from '../components/PageHeader';
import RecurringOverrideModal from '../components/RecurringOverrideModal';
import EventDetailSheet, { GoalEventDetailSheet } from '../components/EventDetailSheet';
import { explicitBillLinks, linkBillPayment, linkSeriesPayment, paymentCandidates, unlinkBillPayment } from '../utils/manualMatch';
import ForecastChangesList from '../components/ForecastChangesList';
import { applyOccurrenceAction, withOverride } from '../utils/occurrenceOverrides';
import RecurringTransactionModal from '../components/RecurringTransactionModal';
import { Button, IconButton } from '../components/ui/Actions';
import { Badge, DayGroup } from '../components/ui/Display';
import { TextInput, Switch } from '../components/ui/Fields';
import Icon from '../components/ui/Icon';
import { Menu } from '../components/ui/Menu';
import { Amount } from '../components/ui/Money';
import { ConfirmDialog, Popover } from '../components/ui/Overlays';
import SegmentedControl from '../components/ui/SegmentedControl';
import { EmptyState } from '../components/ui/States';
import { MerchantLogo } from '../components/EntityIcon';
import { AccountLogo } from '../components/AccountCard';
import { cn } from '../lib/utils';
import { useInsightsView } from '../contexts/InsightsViewContext';
import { useInvoicesContext, useAccountsContext, usePreferencesSelector, useTransactionsContext, useWarrantsContext } from '../contexts/DomainProviders';
import { useCategoryContext, useGoalsContext, useScheduleContext, useTagsContext } from '../contexts/FinancialDataContext';
import { useIsMobile } from '../hooks/useIsMobile';
import { actualsByDay, actualsOnDay, archivedWarrantTaxBills, billStatusToPaymentTermStatus, forecastScopeAccounts, forecastFromData, goalEventDays, isArchivedPaymentTermStatus, mergeWarrantTaxBills, previewSeriesEdit, projectedCashDays, projectedDay, projectionImpact, recurrenceScopeCounts, type ForecastEvent } from '../utils/forecastModel';
import {
  addDays, billLinkIds, buildCommitmentsRegister, buildOccurrences, coversOccurrence, cadenceLabel, inStatusLayer, type StatusLayer, emptyFilters, filterOccurrences, groupUpcoming, iso, moveFuture, monthGrid, nextDueAfterPosting, oldUnpaidBills, OVERDUE_DAYS, overdueInWindow,
  makeConverter, postDetails, searchArchivedBills, seriesGroups, summarize, syntheticSeries, undatedBillCommitments, visibleCommitmentRows, type Flow, type Occurrence, type OccurrenceSource, type SeriesRow,
} from '../utils/scheduleModel';
import { pauseService, resumeService } from '../utils/subscriptionsModel';
import { MultiSelect, Select } from '../components/ui/Pickers';
import { suggestIncomePatterns } from '../utils/incomePatterns';
import { sortAccountsByType } from '../utils/accountsModel';

type Tab = 'calendar' | 'upcoming' | 'scheduled' | 'review';
type OverdueFilter = 'all' | 'recurring' | 'one-time';

const TABS = [
  { id: 'calendar', label: 'Calendar' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'scheduled', label: 'Scheduled' },
  { id: 'review', label: 'Review & archive' },
];
const FLOWS = [{ id: 'all', label: 'All' }, { id: 'in', label: 'In' }, { id: 'out', label: 'Out' }, { id: 'move', label: 'Transfers' }];
const SOURCE_OPTIONS = [
  { id: 'all', label: 'All sources' },
  { id: 'recurring', label: 'Recurring' },
  { id: 'bill', label: 'One-time & Tax' },
  { id: 'loan', label: 'Loans' },
  { id: 'card', label: 'Cards' },
  { id: 'property', label: 'Property' },
];
const OVERDUE_FILTERS = [{ id: 'all', label: 'All' }, { id: 'recurring', label: 'Recurring' }, { id: 'one-time', label: 'One-time' }];
const SCHEDULED_STATUS_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'Active' },
  { id: 'paused', label: 'Paused' },
  { id: 'ended', label: 'Ended' },
];
const HORIZON_DAYS = 365;
const COMMITMENT_ROWS = 25;
const CALENDAR_VIEWS = [{ id: 'month', label: 'Month' }, { id: 'week', label: 'Week' }];
const STATUS_LAYERS: { id: StatusLayer; label: string }[] = [
  { id: 'all', label: 'Everything' },
  { id: 'open', label: 'Still to pay' },
  { id: 'overdue', label: 'Overdue' },
  { id: 'paid', label: 'Paid' },
  { id: 'skipped', label: 'Skipped or left out' },
];

const isSafeHttpUrl = (url?: string) => !!url && /^https?:\/\//i.test(url.trim());
const longDay = (date: string) => parseLocalDate(date).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
const shortDay = (date: string) => parseLocalDate(date).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

type Confirm = { title: string; message: string; label: string; isDestructive?: boolean; onConfirm: () => void };

/** What's planned, day by day (D-007, D-033, D-043). */
const SchedulePage: React.FC = () => {
  const { accounts } = useAccountsContext();
  const { transactions, saveTransaction } = useTransactionsContext();
  const { warrants } = useWarrantsContext();
  const { incomeCategories, expenseCategories } = useCategoryContext();
  const { tags } = useTagsContext();
  const { financialGoals } = useGoalsContext();
  const { activeGoalIds } = useInsightsView();
  const {
    recurringTransactions, saveRecurringTransaction, deleteRecurringTransaction, billsAndPayments, saveBillPayment, deleteBillPayment,
    recurringTransactionOverrides, saveRecurringOverride, deleteRecurringOverride, loanPaymentOverrides,
  } = useScheduleContext();
  const isPhone = useIsMobile();

  const today = useLocalDate();
  const todayStr = iso(today);
  const [tab, setTab] = useState<Tab>('calendar');
  const [showCalendarFeed, setShowCalendarFeed] = useState(false);
  const [month, setMonth] = useState({ year: today.getFullYear(), month: today.getMonth() });
  const [selected, setSelected] = useState(todayStr);
  const [search, setSearch] = useState('');
  const [archiveSearch, setArchiveSearch] = useState('');
  const [commitmentSearch, setCommitmentSearch] = useState('');
  const [commitmentLimits, setCommitmentLimits] = useState<Record<string, number>>({});
  const [flow, setFlow] = useState('all');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [showSkipped, setShowSkipped] = useState(false);
  const [overdueFilter, setOverdueFilter] = useState<OverdueFilter>('all');
  const [scheduledFilter, setScheduledFilter] = useState<'all' | 'active' | 'paused' | 'ended'>('all');
  const [formMode, setFormMode] = useState<'recurring' | 'one-time' | null>(null);
  const [formDate, setFormDate] = useState<string | undefined>();
  const [editingSeries, setEditingSeries] = useState<RecurringTransaction | null>(null);
  const [pendingEndedSeries, setPendingEndedSeries] = useState<RecurringTransaction | null>(null);
  const [editingBill, setEditingBill] = useState<BillPayment | null>(null);
  const [editChoice, setEditChoice] = useState<Occurrence | null>(null);
  const [overrideItem, setOverrideItem] = useState<Occurrence | null>(null);
  const [posting, setPosting] = useState<Occurrence | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);

  const accountNameById = useMemo(() => new Map(accounts.map(account => [account.id, account.name])), [accounts]);
  const accountName = useCallback((id?: string) => (id ? accountNameById.get(id) : undefined), [accountNameById]);
  const transactionDates = useMemo(() => new Map(transactions.map(tx => [tx.id, tx.date])), [transactions]);
  const transactionDate = (id: string) => transactionDates.get(id);
  const [statusLayer, setStatusLayer] = useState<StatusLayer>('all');

  const rangeEnd = useMemo(() => {
    const monthEnd = new Date(month.year, month.month + 2, 7);
    const horizon = addDays(today, HORIZON_DAYS);
    return monthEnd > horizon ? monthEnd : horizon;
  }, [month, today]);
  const rangeStart = useMemo(() => {
    const monthStart = new Date(month.year, month.month - 1, 20);
    return monthStart < today ? monthStart : today;
  }, [month, today]);

  const { invoices, saveInvoice } = useInvoicesContext();
  const reportingCurrency = usePreferencesSelector(p => p.currency);
  const conversionRates = usePreferencesSelector(p => p.conversionRates);
  const convert = useMemo(() => makeConverter(getMainCurrency(), conversionRates), [reportingCurrency, conversionRates]);
  const latestInvoices = useRef(invoices);
  latestInvoices.current = invoices;
  const allBills = useMemo<BillPayment[]>(
    () => mergeWarrantTaxBills(billsAndPayments, warrants, [], accounts),
    [billsAndPayments, warrants, accounts],
  );

  const occurrences = useMemo(() => buildOccurrences({
    recurring: recurringTransactions, overrides: recurringTransactionOverrides, bills: allBills, invoices, categories: expenseCategories, accounts, transactions, loanPaymentOverrides,
    from: rangeStart, to: rangeEnd, today, overdueDays: OVERDUE_DAYS,
  }), [recurringTransactions, recurringTransactionOverrides, allBills, invoices, expenseCategories, accounts, transactions, loanPaymentOverrides, rangeStart, rangeEnd, today]);

  const commitments = useMemo(() => tab === 'review' ? buildCommitmentsRegister({
    recurring: recurringTransactions, overrides: recurringTransactionOverrides, bills: allBills, accounts,
    transactions, invoices, loanPaymentOverrides, today, to: rangeEnd,
  }) : [], [tab, recurringTransactions, recurringTransactionOverrides, allBills, invoices, accounts, transactions, loanPaymentOverrides, today, rangeEnd]);

  const undatedCommitments = useMemo(() => tab === 'review'
    ? undatedBillCommitments(allBills, recurringTransactionOverrides) : [],
  [tab, allBills, recurringTransactionOverrides]);

  const visibleCommitments = useMemo(() => tab === 'review' ? commitments.map(group => ({
    ...group,
    ...visibleCommitmentRows(group.items, commitmentSearch, accountName, commitmentLimits[group.id] ?? COMMITMENT_ROWS),
  })) : [], [tab, commitments, commitmentSearch, accountName, commitmentLimits]);
  const visibleUndated = useMemo(() => {
    if (tab !== 'review') return [];
    const ids = new Set(searchArchivedBills(undatedCommitments.map(row => row.bill), commitmentSearch, accountName).map(bill => bill.id));
    return undatedCommitments.filter(row => ids.has(row.bill.id));
  }, [tab, undatedCommitments, commitmentSearch, accountName]);

  const incomePatterns = useMemo(() => tab === 'review' ? suggestIncomePatterns(
    transactions, recurringTransactions, todayStr, invoices,
  ) : [], [tab, transactions, recurringTransactions, todayStr, invoices]);

  const summary = useMemo(() => summarize(occurrences, today, convert, 30, OVERDUE_DAYS), [occurrences, today, convert]);
  // The status layer and search filter only change what the calendar shows; matching and balances use every occurrence.
  const shownOccurrences = useMemo(() => {
    const query = search.trim().toLowerCase();
    return occurrences.filter(o => {
      if (!inStatusLayer(o, statusLayer)) return false;
      if (sourceFilter !== 'all' && o.source !== sourceFilter) return false;
      if (!query) return true;
      const hay = [o.description, o.series?.merchant, o.category, accountName(o.accountId), accountName(o.toAccountId)]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(query);
    });
  }, [occurrences, statusLayer, sourceFilter, search, accounts]);
  const grid = useMemo(() => monthGrid(month.year, month.month, shownOccurrences, convert), [month, shownOccurrences, convert]);
  const synthSeries = useMemo(
    () => syntheticSeries(accounts, transactions, loanPaymentOverrides),
    [accounts, transactions, loanPaymentOverrides],
  );
  const series = useMemo(
    () => seriesGroups(recurringTransactions, synthSeries, accounts, today, convert),
    [recurringTransactions, synthSeries, accounts, today, convert],
  );

  // Every source an override can point at, for the archive's "Changed in the forecast" list.
  const sourceNames = useMemo(() => {
    const map = new Map<string, { name: string; currency: BillPayment['currency'] }>();
    if (tab !== 'review') return map;
    for (const rt of [...recurringTransactions, ...synthSeries]) map.set(rt.id, { name: rt.merchant || rt.description, currency: rt.currency });
    for (const b of allBills) map.set(b.id, { name: b.merchant || b.description, currency: b.currency });
    for (const goal of financialGoals) {
      map.set(goalOccurrenceSource(goal.id, 'contribution'), { name: goal.name, currency: goal.currency });
      map.set(goalOccurrenceSource(goal.id, 'target'), { name: goal.name, currency: goal.currency });
    }
    for (const invoice of invoices) {
      const root = invoiceOccurrenceId(invoice.id);
      map.set(root, { name: invoice.number, currency: invoice.currency });
      map.set(`${root}:balance`, { name: `${invoice.number} · Unscheduled balance`, currency: invoice.currency });
      for (const term of invoice.paymentTerms ?? []) {
        map.set(invoiceOccurrenceId(invoice.id, term.id), { name: `${invoice.number} · ${term.label}`, currency: invoice.currency });
      }
    }
    return map;
  }, [tab, recurringTransactions, synthSeries, allBills, invoices, financialGoals]);

  const restoreOverride = (o: typeof recurringTransactionOverrides[number]) => {
    const result = applyOccurrenceAction(o, { sourceId: o.recurringTransactionId, originalDate: o.originalDate, source: o.source ?? { amount: 0, date: o.originalDate } }, { type: 'reset', fields: ['skip', 'suppress', 'resolve'] }, new Date(), o.revision ?? 0);
    if (result.ok === false) { toast.error(result.conflict); return; }
    if (result.override) saveRecurringOverride(result.override);
    else deleteRecurringOverride(o.recurringTransactionId, o.originalDate);
    toast.success('Back in the forecast', { action: { label: 'Undo', onClick: () => saveRecurringOverride(o) } });
  };

  // Forecast's own engine and default account scope, so Calendar's balances, goals and booked future rows match it (P2-01).
  const [accountScope, setScopeIds] = useState<string[]>();
  const forecastAccounts = useMemo(() => forecastScopeAccounts(accounts, accountScope), [accounts, accountScope]);
  const scopeIds = useMemo(() => forecastAccounts.map(account => account.id), [forecastAccounts]);
  const projection = useMemo(() => forecastFromData(
    { recurring: recurringTransactions, overrides: recurringTransactionOverrides, bills: allBills, invoices, categories: expenseCategories, accounts, transactions, loanPaymentOverrides },
    forecastAccounts, financialGoals, activeGoalIds, today, rangeEnd, convert,
  ), [recurringTransactions, recurringTransactionOverrides, allBills, invoices, expenseCategories, accounts, transactions, loanPaymentOverrides, forecastAccounts, financialGoals, activeGoalIds, today, rangeEnd, convert]);
  const yearDays = useMemo(() => forecastAccounts.length ? projectedCashDays(projection, HORIZON_DAYS) : [], [projection, forecastAccounts]);
  const dailyBalances = useMemo(() => {
    if (!forecastAccounts.length) return undefined;
    const map = new Map<string, number>();
    for (const d of projection.days) map.set(d.date, d.cash ?? d.total);
    return map;
  }, [projection.days, forecastAccounts.length]);
  const goalDays = useMemo(() => goalEventDays(projection), [projection]);
  const selectedProjection = useMemo(() => projectedDay(projection, selected), [projection, selected]);
  const [showActuals, setShowActuals] = useState(true);
  // Past and current days only: future-dated booked rows are already in the projection's `extra`.
  const selectedActuals = useMemo(
    () => (showActuals && selected <= todayStr ? actualsOnDay(transactions, new Set(scopeIds), selected) : null),
    [showActuals, selected, todayStr, transactions, scopeIds],
  );

  const groups = useMemo(() => {
    const filters = {
      ...emptyFilters(),
      flows: flow === 'all' ? [] : [flow as Flow],
      sources: sourceFilter === 'all' ? [] : [sourceFilter as OccurrenceSource],
      showSkipped,
    };
    const shown = filterOccurrences(occurrences, filters, search, accountName);
    return groupUpcoming(shown, today, convert).map(group => {
      if (group.id !== 'overdue' || overdueFilter === 'all') return group;
      return { ...group, items: group.items.filter(item => (overdueFilter === 'recurring' ? item.source === 'recurring' : item.source === 'bill')) };
    });
  }, [occurrences, flow, sourceFilter, showSkipped, search, overdueFilter, today, convert]);

  const selectedDay = useMemo(() => {
    const inGrid = grid.find(day => day.date === selected);
    if (inGrid) return inGrid;
    return monthGrid(parseLocalDate(selected).getFullYear(), parseLocalDate(selected).getMonth(), shownOccurrences, convert).find(day => day.date === selected)!;
  }, [grid, selected, shownOccurrences, convert]);
  const week = useMemo(() => {
    const date = parseLocalDate(selected);
    const pool = monthGrid(date.getFullYear(), date.getMonth(), shownOccurrences, convert);
    return weekOf(selected, pool);
  }, [selected, shownOccurrences, convert]);
  const [calendarView, setCalendarView] = useState<'month' | 'week'>('month');
  // Booked and pending counts on past days of the shown days (P2-01); future-dated rows are projection events.
  const countActuals = (days: { date: string }[]) => {
    if (!showActuals || !days.length) return undefined;
    const last = days[days.length - 1].date;
    const counts = new Map<string, { booked: number; pending: number }>();
    for (const [date, day] of actualsByDay(transactions, new Set(scopeIds), days[0].date, last < todayStr ? last : todayStr)) counts.set(date, { booked: day.booked.length, pending: day.pending.length });
    return counts;
  };
  const gridActuals = useMemo(() => countActuals(grid), [showActuals, grid, todayStr, transactions, scopeIds]);
  const weekActuals = useMemo(() => countActuals(week), [showActuals, week, todayStr, transactions, scopeIds]);
  const overdue = useMemo(() => overdueInWindow(occurrences, today, OVERDUE_DAYS), [occurrences, today]);
  const overdueTotal = useMemo(() => overdue.reduce((sum, item) => sum + convert(item.amount, item.currency), 0), [overdue, convert]);

  const expiredBills = useMemo(() => {
    const savedArchived = allBills.filter(bill => isArchivedPaymentTermStatus(billStatusToPaymentTermStatus(bill.status)));
    return [...savedArchived, ...archivedWarrantTaxBills(warrants, accounts)].sort((a, b) => (a.dueDate > b.dueDate ? -1 : 1));
  }, [allBills, warrants, accounts]);
  const visibleArchivedBills = tab === 'review' ? searchArchivedBills(expiredBills, archiveSearch, accountName) : [];
  const oldBills = useMemo(() => oldUnpaidBills(allBills, today), [allBills, today]);

  const openForm = (mode: 'recurring' | 'one-time', date?: string) => {
    setEditingSeries(null);
    setEditingBill(null);
    setFormDate(date);
    setFormMode(mode);
  };

  const skip = (o: Occurrence, isSkipped: boolean) => {
    const existing = recurringTransactionOverrides.find(item => item.recurringTransactionId === o.sourceId && item.originalDate === o.originalDate);
    saveRecurringOverride({ ...existing, recurringTransactionId: o.sourceId, originalDate: o.originalDate, isSkipped });
    toast.success(isSkipped ? 'Skipped this one' : 'Back in the plan', { action: { label: 'Undo', onClick: () => saveRecurringOverride({ ...existing, recurringTransactionId: o.sourceId, originalDate: o.originalDate, isSkipped: !isSkipped }) } });
  };

  const moveOccurrence = (o: Occurrence, toDate: string) => {
    if (o.source === 'bill' && o.bill) {
      const previous = o.bill;
      saveBillPayment({ ...previous, dueDate: toDate });
      toast.success(`${o.description} moved to ${shortDay(toDate)}`, { action: { label: 'Undo', onClick: () => saveBillPayment(previous) } });
      return;
    }
    if (o.source === 'recurring') {
      const existing = recurringTransactionOverrides.find(item => item.recurringTransactionId === o.sourceId && item.originalDate === o.originalDate);
      saveRecurringOverride({ ...existing, recurringTransactionId: o.sourceId, originalDate: o.originalDate, date: toDate });
      toast.success(`${o.description} moved to ${shortDay(toDate)}`, {
        action: { label: 'Undo', onClick: () => (existing ? saveRecurringOverride(existing) : deleteRecurringOverride(o.sourceId, o.originalDate)) },
      });
    }
  };

  const bulkMoveOverdueToday = (items: Occurrence[]) => {
    const previousBills: BillPayment[] = [];
    const previousOverrides: { o: Occurrence; existing?: typeof recurringTransactionOverrides[number] }[] = [];
    for (const o of items) {
      if (o.source === 'bill' && o.bill) {
        previousBills.push(o.bill);
        saveBillPayment({ ...o.bill, dueDate: todayStr });
      } else if (o.source === 'recurring') {
        const existing = recurringTransactionOverrides.find(item => item.recurringTransactionId === o.sourceId && item.originalDate === o.originalDate);
        previousOverrides.push({ o, existing });
        saveRecurringOverride({ ...existing, recurringTransactionId: o.sourceId, originalDate: o.originalDate, date: todayStr });
      }
    }
    toast.success(`Moved ${previousBills.length + previousOverrides.length} overdue items to today`, {
      action: {
        label: 'Undo',
        onClick: () => {
          previousBills.forEach(bill => saveBillPayment(bill));
          previousOverrides.forEach(({ o, existing }) => (existing ? saveRecurringOverride(existing) : deleteRecurringOverride(o.sourceId, o.originalDate)));
        },
      },
    });
  };

  const bulkSkipOverdue = (items: Occurrence[]) => {
    const previousBills: BillPayment[] = [];
    const previousOverrides: { o: Occurrence; existing?: typeof recurringTransactionOverrides[number] }[] = [];
    for (const o of items) {
      if (o.source === 'bill' && o.bill) {
        previousBills.push(o.bill);
        saveBillPayment({ ...o.bill, status: 'expired', resolvedDate: todayStr });
      } else if (o.source === 'recurring') {
        const existing = recurringTransactionOverrides.find(item => item.recurringTransactionId === o.sourceId && item.originalDate === o.originalDate);
        previousOverrides.push({ o, existing });
        saveRecurringOverride({ ...existing, recurringTransactionId: o.sourceId, originalDate: o.originalDate, isSkipped: true });
      }
    }
    toast.success(`Skipped ${previousBills.length + previousOverrides.length} overdue items`, {
      action: {
        label: 'Undo',
        onClick: () => {
          previousBills.forEach(bill => saveBillPayment(bill));
          previousOverrides.forEach(({ o, existing }) => (existing ? saveRecurringOverride(existing) : deleteRecurringOverride(o.sourceId, o.originalDate)));
        },
      },
    });
  };

  const { saveSeriesEdit, reviewDialog } = useSeriesOverrideReview(iso(today), accountName);
  const [detailItem, setDetailItem] = useState<Occurrence | null>(null);
  const [goalDetail, setGoalDetail] = useState<ForecastEvent | null>(null);
  const actions: OccurrenceActions = {
    onOpen: setDetailItem,
    onPost: setPosting,
    onSkip: skip,
    onAdjust: setOverrideItem,
    onEdit: o => {
      if (o.bill) {
        setEditingBill(o.bill);
        setFormMode('one-time');
      } else if (o.isOverride) {
        setOverrideItem(o);
      } else {
        setEditChoice(o);
      }
    },
    onEndSeries: o => {
      const rt = recurringTransactions.find(item => item.id === o.sourceId);
      if (!rt) return;
      const endDate = iso(addDays(parseLocalDate(o.originalDate), -1));
      setConfirm({ title: 'End this series?', message: `It stops repeating after ${shortDay(endDate)}.`, label: 'End series', onConfirm: () => saveRecurringTransaction({ ...rt, endDate }) });
    },
    onExpire: o => {
      if (o.bill) {
        const previous = o.bill;
        saveBillPayment({ ...previous, status: 'expired', resolvedDate: todayStr });
        toast.success(`${o.description} moved to the archive`, {
          action: { label: 'Undo', onClick: () => saveBillPayment(previous) },
        });
      } else if (o.source === 'recurring') {
        const existing = recurringTransactionOverrides.find(
          item => item.recurringTransactionId === o.sourceId && item.originalDate === o.originalDate
        );
        saveRecurringOverride({ ...existing, recurringTransactionId: o.sourceId, originalDate: o.originalDate, isSkipped: true });
        toast.success(`${o.description} marked as expired`, {
          action: {
            label: 'Undo',
            onClick: () => (existing ? saveRecurringOverride(existing) : deleteRecurringOverride(o.sourceId, o.originalDate)),
          },
        });
      }
    },
    onWithhold: o => {
      if (!o.bill) return;
      const previous = o.bill;
      saveBillPayment({ ...previous, status: 'withheld', resolvedDate: todayStr });
      toast.success(`${o.description} marked as withheld from income`, {
        action: { label: 'Undo', onClick: () => saveBillPayment(previous) },
      });
    },
    onDelete: o => setConfirm({
      title: o.source === 'recurring' ? 'Delete this series?' : 'Delete this item?',
      message: o.source === 'recurring' ? 'This removes every future date.' : "You can't undo this.",
      label: 'Delete',
      isDestructive: true,
      onConfirm: () => (o.source === 'recurring' ? deleteRecurringTransaction(o.sourceId) : deleteBillPayment(o.sourceId)),
    }),
  };

  // Manual match and unlink (P2-03): stored bills keep links on the bill; a recurring payment marks the transaction.
  // Warrant tax terms use the bill adapter; card and loan payments have dedicated allocation engines.
  const detailProjectionEvent = detailItem && projection.events.find(event => event.key === detailItem.key);
  const detailBill = detailItem?.source === 'bill' ? allBills.find(b => b.id === detailItem.sourceId) : undefined;
  const detailSeries = detailItem?.source === 'recurring' && !detailItem.isReadOnly ? detailItem.series : undefined;
  const matchedInvoice = detailItem?.invoiceId ? invoices.find(invoice => invoice.id === detailItem.invoiceId) : undefined;
  const invoiceTerm = matchedInvoice?.paymentTerms?.find(term => term.id === detailItem?.invoiceTermId);
  const invoiceClaims = () => invoices.flatMap(invoicePaymentIds);
  const invoiceTermPayments = detailItem && matchedInvoice && invoiceTerm ? (() => {
    const change = (txId: string, action: 'match' | 'unlink') => {
      const updated = changeInvoiceTermPayment(matchedInvoice, invoiceTerm.id, txId, action);
      if (updated === matchedInvoice) return;
      saveInvoice(updated);
      setDetailItem(null);
      const savedTerm = updated.paymentTerms?.find(term => term.id === invoiceTerm.id);
      toast.success(action === 'match' ? 'Payment matched to installment' : 'Payment unlinked from installment', {
        action: { label: 'Undo', onClick: () => {
          const latest = latestInvoices.current.find(invoice => invoice.id === matchedInvoice.id);
          const currentTerm = latest?.paymentTerms?.find(term => term.id === invoiceTerm.id);
          const receiptClaimed = action === 'unlink' && latestInvoices.current.some(invoice => invoicePaymentIds(invoice).includes(txId));
          if (!latest || !currentTerm || receiptClaimed || JSON.stringify(currentTerm) !== JSON.stringify(savedTerm)) {
            toast.error('The installment changed. Review its current payment links.');
            return;
          }
          saveInvoice({ ...latest, paymentTerms: latest.paymentTerms?.map(term => term.id === invoiceTerm.id ? invoiceTerm : term) });
        } },
      });
    };
    return {
      linked: invoiceTermPaymentIds(invoiceTerm).map(id => transactions.find(tx => tx.id === id)).filter((tx): tx is Transaction => !!tx),
      candidates: paymentCandidates(detailItem, transactions, allBills, today, 5, invoiceClaims()),
      onMatch: (txId: string) => change(txId, 'match'),
      onUnmatch: (txId: string) => change(txId, 'unlink'),
    };
  })() : undefined;
  const detailPayments = detailItem && (detailBill || detailSeries) ? (() => {
    const candidates = paymentCandidates(detailItem, transactions, allBills, today, 5, invoiceClaims());
    if (detailSeries) {
      if (!occurrences.some(item => item.key === detailItem.key)) return undefined;
      const series = detailSeries;
      return {
        linked: [],
        candidates,
        onMatch: (txId: string) => {
          const tx = transactions.find(item => item.id === txId);
          if (!tx) return;
          saveTransaction([linkSeriesPayment(tx, detailItem)], []);
          // Only a payment that covers it moves the series on; a part payment leaves the rest open.
          if (coversOccurrence(detailItem, tx.amount)) saveRecurringTransaction({ ...series, nextDueDate: nextDueAfterPosting(detailItem, occurrences) });
          setDetailItem(null);
          // Saves merge, so the cleared link is sent as undefined.
          toast.success(`Payment matched to ${series.description}`, { action: { label: 'Undo', onClick: () => {
            saveTransaction([{ ...tx, recurringSourceId: undefined, recurringOccurrenceDate: undefined }], []);
            saveRecurringTransaction(series);
          } } });
        },
        onUnmatch: () => undefined,
      };
    }
    const bill = detailBill!;
    const changeLink = (next: BillPayment, message: string) => {
      saveBillPayment(next);
      setDetailItem(null);
      toast.success(message, { action: { label: 'Undo', onClick: () => saveBillPayment(explicitBillLinks(bill)) } });
    };
    return {
      linked: billLinkIds(bill).map(id => transactions.find(tx => tx.id === id)).filter((tx): tx is Transaction => !!tx),
      candidates,
      onMatch: (txId: string) => changeLink(linkBillPayment(bill, txId, transactions, accounts, today), `Payment matched to ${bill.description}`),
      onUnmatch: (txId: string) => changeLink(unlinkBillPayment(bill, txId, transactions, accounts, today), `Payment unlinked from ${bill.description}`),
    };
  })() : undefined;

  const handleSavePosted = (toSave: (Omit<Transaction, 'id'> & { id?: string })[], toDelete: string[]) => {
    if (!posting) return;
    const withIds = toSave.map(tx => ({ ...tx, id: tx.id || `txn-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` }));
    saveTransaction(posting.series ? withIds.map(tx => ({ ...tx, recurringSourceId: posting.sourceId, recurringOccurrenceDate: posting.originalDate })) : withIds, toDelete);
    if (posting.series) {
      // A part payment stays linked to this occurrence and leaves the rest open, instead of skipping to the next date.
      if (withIds[0] && coversOccurrence(posting, withIds[0].amount)) saveRecurringTransaction({ ...posting.series, nextDueDate: nextDueAfterPosting(posting, occurrences) });
    } else if (posting.bill && withIds[0]) {
      const primary = withIds[0];
      // A part-paid bill keeps its earlier payments: this one is added, not swapped in (P2-03).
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
    setPosting(null);
  };

  const editFuture = () => {
    if (!editChoice?.series) return;
    const { ended, started } = moveFuture(editChoice.series, editChoice.originalDate, editChoice.originalDate);
    setPendingEndedSeries(ended);
    setEditingSeries({ ...started, id: '' } as RecurringTransaction);
    setFormMode('recurring');
    setEditChoice(null);
  };

  const pageStats: PageStat[] = [
    { label: 'Going out, next 30 days', icon: 'arrow-up-right-01', value: summary.out, format: 'money', ...(summary.overdueCount ? { badge: `${summary.overdueCount} overdue`, badgeTone: 'butter' as const } : {}) },
    { label: 'Coming in, next 30 days', icon: 'arrow-down-left-01', value: summary.in, format: 'money' },
    { label: 'Net', icon: 'balance-scale', value: summary.net, format: 'money' },
  ];

  const pauseSeries = (rt: RecurringTransaction) => {
    saveRecurringTransaction(pauseService(rt, today));
    toast.success(`${rt.merchant || rt.description} paused`, {
      action: { label: 'Undo', onClick: () => saveRecurringTransaction({ ...rt, pausedAt: undefined }) },
    });
  };

  const resumeSeries = (rt: RecurringTransaction) => {
    saveSeriesEdit(resumeService(rt, today), null, () => toast.success(`${rt.merchant || rt.description} is back on`));
  };

  const seriesMenu = (row: SeriesRow) => [
    { id: 'edit', label: 'Edit', icon: 'pencil-edit-02', onAction: () => {
      setEditingSeries(row.series);
      setFormMode('recurring');
    } },
    row.series.pausedAt
      ? { id: 'resume', label: 'Resume', icon: 'play', onAction: () => resumeSeries(row.series) }
      : { id: 'pause', label: 'Pause', icon: 'pause', onAction: () => pauseSeries(row.series) },
    { id: 'delete', label: 'Delete', icon: 'delete-02', isDestructive: true, startsGroup: true, onAction: () => setConfirm({ title: `Delete ${row.series.description}?`, message: 'This removes every future date.', label: 'Delete', isDestructive: true, onConfirm: () => deleteRecurringTransaction(row.series.id) }) },
  ];

  const postAs = (bill: BillPayment): Occurrence => ({
    key: bill.id, source: 'bill', sourceId: bill.id, originalDate: bill.dueDate, date: bill.dueDate, amount: Math.abs(bill.amount), currency: bill.currency,
    flow: bill.type === 'deposit' ? 'in' : bill.type === 'transfer' ? 'move' : 'out', type: bill.type, description: bill.description, accountId: bill.accountId, toAccountId: bill.toAccountId, status: 'overdue', isOverride: false, isReadOnly: false, bill,
  });

  const dayPanel = (
    <section aria-label={longDay(selected)} className="surface-card min-w-0 rounded-[var(--radius-xl)] p-5">
      {selected === todayStr && <p className="type-label text-primary">Today</p>}
      <h2 className="type-card-title text-ink">{longDay(selected)}</h2>
      {selectedDay && (
        <div>
          {forecastAccounts.length > 0 && (
            <p className="type-caption text-muted">Scheduled across all accounts</p>
          )}
          <FlowTotal day={selectedDay} />
        </div>
      )}
      {selectedProjection && forecastAccounts.length > 0 && (
        <dl className="mt-2 grid grid-cols-2 gap-2 rounded-[var(--radius-md)] bg-inset p-3" aria-label={`Cash in ${forecastAccounts.length} selected ${forecastAccounts.length === 1 ? 'account' : 'accounts'}`}>
          <div><dt className="type-caption text-muted">Opening cash</dt><dd className="type-body-strong text-ink"><Amount value={selectedProjection.opening} currency={getMainCurrency()} /></dd></div>
          <div><dt className="type-caption text-muted">Closing cash</dt><dd className={cn('type-body-strong', selectedProjection.closing < 0 ? 'text-money-out' : 'text-ink')}><Amount value={selectedProjection.closing} currency={getMainCurrency()} /></dd></div>
          <div><dt className="type-caption text-muted">Cash in</dt><dd className="type-body text-ink"><Amount value={selectedProjection.in} currency={getMainCurrency()} /></dd></div>
          <div><dt className="type-caption text-muted">Cash out</dt><dd className="type-body text-ink"><Amount value={selectedProjection.out} currency={getMainCurrency()} /></dd></div>
          {selectedProjection.moved > 0 && <div className="col-span-2"><dt className="type-caption text-muted">Moved between these accounts</dt><dd className="type-body text-ink"><Amount value={selectedProjection.moved} currency={getMainCurrency()} /></dd></div>}
        </dl>
      )}
      {selectedDay?.items.length ? (
        <ul className="mt-2 divide-y divide-line">
          {selectedDay.items.map(item => <OccurrenceRow key={item.key} occurrence={item} accountName={accountName} transactionDate={transactionDate} isCompact {...actions} />)}
        </ul>
      ) : (
        <p className="type-body mt-2 text-muted">Nothing planned.</p>
      )}
      {selectedProjection?.extra.length ? (
        <ul className="mt-2 divide-y divide-line">
          {selectedProjection.extra.map(event => (
            <li key={event.key} className="type-body flex items-center justify-between gap-2 py-2 text-ink">
              <span className="flex min-w-0 items-center gap-2"><Badge tone="neutral">{event.kind === 'goal' ? 'Goal' : 'Booked'}</Badge>
                {event.kind === 'goal' ? <button type="button" className="min-w-0 cursor-pointer truncate text-left hover:underline" onClick={() => setGoalDetail(event)}>{event.description}</button> : <span className="truncate">{event.description}</span>}</span>
              <Amount value={event.native.amount} currency={event.native.currency} />
            </li>
          ))}
        </ul>
      ) : null}
      {selected === todayStr && !!projection.overdueGoals?.length && (
        <div className="mt-4 border-t border-line pt-3">
          <h3 className="type-label text-ink">Overdue goals</h3>
          {projection.overdueGoals.map(event => (
            <Button key={event.key} variant="ghost" onPress={() => setGoalDetail(event)}>{event.description}</Button>
          ))}
        </div>
      )}
      {selectedActuals && (selectedActuals.booked.length > 0 || selectedActuals.pending.length > 0) && (
        <div className="mt-3 border-t border-line pt-3">
          <h3 className="type-label text-ink">In the ledger</h3>
          <ul className="divide-y divide-line">
            {[...selectedActuals.booked.map(tx => ({ tx, isPending: false })), ...selectedActuals.pending.map(tx => ({ tx, isPending: true }))].map(({ tx, isPending }) => (
              <li key={tx.id} className="type-body flex items-center justify-between gap-2 py-2 text-ink">
                <span className="flex min-w-0 items-center gap-2">
                  <Badge tone={isPending ? 'attention' : 'neutral'}>{isPending ? 'Pending' : 'Booked'}</Badge>
                  <span className="truncate">{tx.merchant || tx.description}</span>
                </span>
                <Amount value={tx.amount} currency={tx.currency} />
              </li>
            ))}
          </ul>
        </div>
      )}
      <Button className="mt-3 w-full" variant="secondary" icon="add-01" onPress={() => openForm('recurring', selected)}>Add to this day</Button>
    </section>
  );

  return (
    <div className="space-y-6 pb-8 max-md:space-y-4">
      <PageHeader
        title="Calendar"
        stats={pageStats}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Menu
              title="Add"
              trigger={<Button icon="add-01">Add</Button>}
              items={[
                { id: 'recurring', label: 'Recurring item', icon: 'repeat-one-01', onAction: () => openForm('recurring') },
                { id: 'one-time', label: 'One-time bill', icon: 'receipt', onAction: () => openForm('one-time') },
              ]}
            />
          </div>
        }
      />

      {overdue.length > 0 && (
        <section
          aria-label="Overdue bills"
          className="surface-card rounded-[var(--radius-xl)] border border-amber/40 bg-amber-soft p-4 transition-all"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-amber/25 text-attention-text">
                <Icon name="alert-02" size={20} />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="type-body-strong text-ink">
                    {overdue.length} {overdue.length === 1 ? 'bill is' : 'bills are'} overdue
                  </h3>
                  <Badge tone="attention">Action needed</Badge>
                </div>
                <p className="type-caption text-muted">
                  Totaling <span className="font-semibold text-ink"><Amount value={overdueTotal} currency={getMainCurrency()} /></span> requiring settlement or rescheduling.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                onPress={() => {
                  setTab('upcoming');
                  setOverdueFilter('all');
                }}
              >
                Review in Upcoming
              </Button>
              <Button
                variant="primary"
                size="sm"
                onPress={() => {
                  if (overdue[0]) setPosting(overdue[0]);
                }}
              >
                Pay next bill
              </Button>
            </div>
          </div>
        </section>
      )}

      <SegmentedControl items={isPhone ? TABS.map(t => (t.id === 'calendar' ? { ...t, label: 'Week' } : t)) : TABS} activeId={tab} onChange={id => setTab(id as Tab)} scrollable />

      {tab === 'calendar' && (
        <>
          {isPhone ? (
            <div className="flex items-center justify-between gap-2">
              <Popover
                title="Calendar filters"
                trigger={
                  <button
                    type="button"
                    className="inline-flex h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-line-strong bg-surface px-3.5 text-[0.8125rem] font-bold text-ink"
                  >
                    <Icon name="filter_list" size={18} />
                    <span>Filter</span>
                    {([Boolean(search.trim()), statusLayer !== 'all', sourceFilter !== 'all'].filter(Boolean).length > 0) && (
                      <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-pill px-1.5 text-[11px] font-bold text-on-pill">
                        {[Boolean(search.trim()), statusLayer !== 'all', sourceFilter !== 'all'].filter(Boolean).length}
                      </span>
                    )}
                  </button>
                }
              >
                <div className="space-y-4">
                  <TextInput label="Find" placeholder="Item, category, account" value={search} onChange={setSearch} />
                  <Select label="Show" options={STATUS_LAYERS} value={statusLayer} onChange={id => setStatusLayer(id as StatusLayer)} />
                  <Select label="Source" options={SOURCE_OPTIONS} value={sourceFilter} onChange={setSourceFilter} />
                  <MultiSelect
                    label="Balances for"
                    help="Opening and closing cash use these accounts. Every scheduled item still shows."
                    options={sortAccountsByType(accounts.filter(account => account.status !== 'closed')).map(account => ({ id: account.id, label: account.name, description: account.type, group: account.type }))}
                    value={scopeIds}
                    onChange={setScopeIds}
                    placeholder="Choose accounts"
                  />
                  <Switch isSelected={showActuals} onChange={setShowActuals}>Booked and pending</Switch>
                </div>
              </Popover>
              <Button size="sm" variant="secondary" icon="calendar-03" onPress={() => setShowCalendarFeed(true)}>Feed</Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <TextInput className="w-64 max-sm:w-full" label="Find" placeholder="Item, category, account" value={search} onChange={setSearch} />
              <div className="flex flex-wrap items-center gap-2 pt-6 max-sm:pt-0">
                <Popover
                  title="Filters & feed"
                  placement="bottom end"
                  trigger={
                    <Button variant="secondary" icon="filter_list">
                      Filters &amp; feed
                      {([statusLayer !== 'all', sourceFilter !== 'all'].filter(Boolean).length > 0) && (
                        <Badge tone="neutral">{[statusLayer !== 'all', sourceFilter !== 'all'].filter(Boolean).length}</Badge>
                      )}
                    </Button>
                  }
                >
                  <div className="w-72 space-y-4">
                    <Select label="Show" options={STATUS_LAYERS} value={statusLayer} onChange={id => setStatusLayer(id as StatusLayer)} />
                    <Select label="Source" options={SOURCE_OPTIONS} value={sourceFilter} onChange={setSourceFilter} />
                    <MultiSelect
                      label="Balances for"
                      help="Opening and closing cash use these accounts. Every scheduled item still shows."
                      options={sortAccountsByType(accounts.filter(account => account.status !== 'closed')).map(account => ({ id: account.id, label: account.name, description: account.type, group: account.type }))}
                      value={scopeIds}
                      onChange={setScopeIds}
                      placeholder="Choose accounts"
                    />
                    <Switch isSelected={showActuals} onChange={setShowActuals}>Booked and pending</Switch>
                    <Button className="w-full" variant="secondary" icon="calendar-03" onPress={() => setShowCalendarFeed(true)}>Private calendar feed</Button>
                  </div>
                </Popover>
                <SegmentedControl items={CALENDAR_VIEWS} activeId={calendarView} onChange={id => setCalendarView(id as 'month' | 'week')} />
              </div>
            </div>
          )}
          {isPhone ? (
            <>
              <CalendarWeek
                days={week}
                today={todayStr}
                selected={selected}
                onSelect={setSelected}
                onWeek={offset => setSelected(iso(addDays(parseLocalDate(selected), offset)))}
              />
              {dayPanel}
            </>
          ) : (
            <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
              <div className="min-w-0 space-y-3">
                {calendarView === 'month' ? (
                  <CalendarMonth
                    label={new Date(month.year, month.month, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
                    days={grid}
                    today={todayStr}
                    selected={selected}
                    goals={goalDays}
                    dailyBalances={dailyBalances}
                    actuals={gridActuals}
                    onSelect={setSelected}
                    onMove={moveOccurrence}
                    onMonth={offset => setMonth(current => {
                      const next = new Date(current.year, current.month + offset, 1);
                      return { year: next.getFullYear(), month: next.getMonth() };
                    })}
                    onToday={() => { setMonth({ year: today.getFullYear(), month: today.getMonth() }); setSelected(todayStr); }}
                  />
                ) : (
                  <CalendarMonth
                    unit="week"
                    label={`Week of ${parseLocalDate(week[0]?.date ?? selected).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}`}
                    days={week}
                    today={todayStr}
                    selected={selected}
                    goals={goalDays}
                    dailyBalances={dailyBalances}
                    actuals={weekActuals}
                    onSelect={setSelected}
                    onMove={moveOccurrence}
                    onMonth={offset => {
                      const next = addDays(parseLocalDate(selected), offset * 7);
                      setSelected(iso(next));
                      setMonth({ year: next.getFullYear(), month: next.getMonth() });
                    }}
                    onToday={() => { setMonth({ year: today.getFullYear(), month: today.getMonth() }); setSelected(todayStr); }}
                  />
                )}
              </div>
              <div className="self-start">{dayPanel}</div>
            </div>
          )}
          {yearDays.length > 0 && <DayBars days={yearDays.slice(0, 30)} yearDays={yearDays} onSelect={date => { setSelected(date); const d = parseLocalDate(date); setMonth({ year: d.getFullYear(), month: d.getMonth() }); }} />}
        </>
      )}

      {tab === 'upcoming' && (
        <section aria-label="Upcoming" className="surface-card rounded-[var(--radius-xl)] p-5 max-md:p-4">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-wrap items-end gap-3 max-sm:w-full">
              <TextInput className="w-64 max-sm:w-full" label="Search" value={search} onChange={setSearch} placeholder="Search payee or memo..." />
              <Select className="w-44 max-sm:w-full" label="Source" options={SOURCE_OPTIONS} value={sourceFilter} onChange={setSourceFilter} />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Switch isSelected={showSkipped} onChange={setShowSkipped}>Show skipped</Switch>
              <SegmentedControl items={FLOWS} activeId={flow} onChange={setFlow} />
            </div>
          </div>
          {groups.length === 0 ? (
            <EmptyState
              icon="calendar-03"
              title="Nothing matches your filters"
              description="Try adjusting your search query, source, or flow filters."
            />
          ) : (
            <div className="space-y-4">
              {groups.map(group => (
                <DayGroup
                  key={group.id}
                  label={
                    <span className="flex items-center gap-2">
                      <span className={group.id === 'overdue' ? 'text-attention-text font-bold' : ''}>{group.label}</span>
                      <span
                        className={cn(
                          'type-caption rounded-full px-2 py-0.5',
                          group.id === 'overdue'
                            ? 'bg-amber/25 text-attention-text font-bold border border-amber/40'
                            : 'bg-inset text-muted'
                        )}
                      >
                        {group.items.length}
                      </span>
                    </span>
                  }
                  total={<Amount value={group.net} currency={getMainCurrency()} tone="flow" />}
                >
                  {group.id === 'overdue' && (
                    <div className="my-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone="attention" icon="alert-02" className="bg-amber/25 text-attention-text border border-amber/40 font-bold">
                          Overdue payments
                        </Badge>
                        <Button size="sm" variant="secondary" onPress={() => bulkMoveOverdueToday(group.items)}>Move all to today</Button>
                        <Button size="sm" variant="ghost" onPress={() => bulkSkipOverdue(group.items)}>Skip all</Button>
                      </div>
                      <SegmentedControl items={OVERDUE_FILTERS} activeId={overdueFilter} onChange={id => setOverdueFilter(id as OverdueFilter)} />
                    </div>
                  )}
                  <ul className="divide-y divide-line">
                    {group.items.map(item => (
                      <OccurrenceRow
                        key={item.key}
                        occurrence={item}
                        accountName={accountName}
                        transactionDate={transactionDate}
                        showDate
                        {...actions}
                      />
                    ))}
                  </ul>
                </DayGroup>
              ))}
            </div>
          )}
        </section>
      )}

      {tab === 'scheduled' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SegmentedControl
              items={SCHEDULED_STATUS_FILTERS}
              activeId={scheduledFilter}
              onChange={id => setScheduledFilter(id as typeof scheduledFilter)}
            />
            <Button icon="add-01" size="sm" onPress={() => openForm('recurring')}>Add recurring</Button>
          </div>
          {series.map(group => {
            const filteredRows = group.rows.filter(row => {
              if (scheduledFilter === 'all') return true;
              const isPaused = !!row.series.pausedAt;
              const isEnded = !!row.ended;
              if (scheduledFilter === 'paused') return isPaused;
              if (scheduledFilter === 'ended') return isEnded;
              if (scheduledFilter === 'active') return !isPaused && !isEnded;
              return true;
            });
            if (filteredRows.length === 0) return null;

            return (
              <section key={group.id} aria-label={group.label} className="surface-card rounded-[var(--radius-xl)] p-5 max-md:p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-line pb-3">
                  <div className="flex items-center gap-2">
                    <h2 className="type-card-title text-ink">{group.label}</h2>
                    <Badge tone="neutral">{filteredRows.length}</Badge>
                  </div>
                  <p className="type-caption text-muted">
                    {group.monthlyIn > 0 && <><Amount value={group.monthlyIn} currency={getMainCurrency()} /> a month in </>}
                    {group.monthlyOut > 0 && <><Amount value={group.monthlyOut} currency={getMainCurrency()} /> a month out</>}
                  </p>
                </div>
                <ul className="mt-2 divide-y divide-line">
                  {filteredRows.map(row => {
                    const isPaused = !!row.series.pausedAt;
                    const isEnded = !!row.ended;
                    const name = row.series.merchant || row.series.description;
                    const linkedAccount = accounts.find(a => a.id === row.series.accountId);

                    return (
                      <li key={row.series.id} className="group -mx-2 flex min-h-16 flex-wrap items-center gap-3 rounded-[var(--radius-md)] px-2 py-2.5 transition-colors hover:bg-inset/30">
                        <MerchantLogo name={name} size={40} className="shrink-0" />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="type-body-strong truncate text-ink">{name}</span>
                            <Badge tone="neutral">{row.source === 'recurring' ? cadenceLabel(row.series) : SOURCE_LABEL[row.source]}</Badge>
                            {row.series.autopay && <Badge tone="positive">Autopay</Badge>}
                            {isPaused && <Badge tone="attention">Paused</Badge>}
                            {isEnded && <Badge tone="neutral">Ended</Badge>}
                          </div>
                          <p className="type-caption mt-0.5 flex flex-wrap items-center gap-1.5 text-muted">
                            {row.next && <span>Next due {shortDay(row.next)}</span>}
                            {row.next && linkedAccount && <span>·</span>}
                            {linkedAccount && (
                              <span className="inline-flex items-center gap-1">
                                <AccountLogo account={linkedAccount} size={14} />
                                <span>{linkedAccount.name}</span>
                              </span>
                            )}
                            {isSafeHttpUrl(row.series.paymentUrl) && (
                              <>
                                <span>·</span>
                                <a
                                  href={row.series.paymentUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-0.5 font-medium text-primary hover:underline"
                                >
                                  <span>Pay online</span>
                                  <Icon name="link-01" size={12} />
                                </a>
                              </>
                            )}
                          </p>
                        </div>
                        <div className="text-right">
                          <span className="type-figure-row block text-ink">
                            <Amount value={row.monthly} currency={row.series.currency} />
                            <span className="type-caption text-muted"> /mo</span>
                          </span>
                          <span className="type-caption block text-muted">
                            ~<Amount value={row.monthly * 12} currency={row.series.currency} /> /yr
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {row.source === 'recurring' ? (
                            <>
                              {isPaused ? (
                                <Button variant="ghost" size="sm" icon="play" onPress={() => resumeSeries(row.series)}>
                                  Resume
                                </Button>
                              ) : (
                                <Button variant="ghost" size="sm" icon="pause" onPress={() => pauseSeries(row.series)}>
                                  Pause
                                </Button>
                              )}
                              <Menu
                                title={row.series.description}
                                trigger={<IconButton icon="more-horizontal" label={`Actions for ${row.series.description}`} tooltipPlacement="left" />}
                                items={seriesMenu(row)}
                              />
                            </>
                          ) : (
                            <span className="type-caption text-muted">Auto</span>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
          {series.length === 0 && (
            <EmptyState
              icon="repeat-one-01"
              title="Nothing scheduled"
              description="Add a recurring payment, and it shows on every date."
              actionLabel="Add a recurring item"
              onAction={() => openForm('recurring')}
            />
          )}
        </div>
      )}

      {tab === 'review' && (
        <section aria-label="Commitments register" className="surface-card space-y-5 rounded-[var(--radius-xl)] p-5 max-md:p-4">
          <div>
            <h2 className="type-card-title text-ink">Commitments register</h2>
            <p className="type-caption text-muted">Older items stay available for review outside the cash forecast. Each recurring series shows its oldest unresolved item in that group.</p>
          </div>
          {(commitments.some(group => group.items.length > 0) || undatedCommitments.length > 0) && (
            <TextInput className="max-w-md" label="Search commitments" value={commitmentSearch} onChange={value => {
              setCommitmentSearch(value);
              setCommitmentLimits({});
            }} />
          )}
          {visibleCommitments.every(group => !group.rows.length) && !visibleUndated.length && (
            <EmptyState icon="calendar-03"
              title={commitmentSearch.trim() ? 'No matching commitments' : 'No open commitments'}
              description={commitmentSearch.trim() ? 'Try another name, account or date.' : 'Open bills and scheduled payments appear here.'}
            />
          )}
          {visibleUndated.length > 0 && (
            <div>
              <h3 className="type-body-strong text-ink">No expected date</h3>
              <p className="type-caption text-muted">Recorded amounts without a usable date.</p>
              <ul className="divide-y divide-line">
                {visibleUndated.slice(0, commitmentLimits.undated ?? COMMITMENT_ROWS).map(({ bill, amount, occurrence }) => (
                  <li key={bill.id} className="flex items-center justify-between gap-2 py-2">
                    <div className="min-w-0">
                      <p className="type-body-strong text-ink">{bill.description}</p>
                      <p className="type-caption text-muted">{accountName(occurrence.accountId) ?? 'No account assigned'}</p>
                    </div>
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <Amount value={-amount} currency={bill.currency} />
                      <Button variant="ghost" size="sm" onPress={() => setOverrideItem(occurrence)}>Adjust in forecast</Button>
                    </div>
                  </li>
                ))}
              </ul>
              {visibleUndated.length > (commitmentLimits.undated ?? COMMITMENT_ROWS) && (
                <Button variant="secondary" size="sm" onPress={() => setCommitmentLimits(current => ({
                  ...current, undated: (current.undated ?? COMMITMENT_ROWS) + COMMITMENT_ROWS,
                }))}>Show more undated commitments</Button>
              )}
            </div>
          )}
          {visibleCommitments.filter(group => group.rows.length > 0).map(group => (
            <div key={group.id}>
              <h3 className="type-body-strong text-ink">{group.label}</h3>
              <ul className="divide-y divide-line">
                {group.rows.map(({ occurrence, ageDays, exposureOnly }) => (
                  <li key={occurrence.key} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
                    <div className="min-w-0">
                      <Button variant="ghost" size="sm" onPress={() => setDetailItem(occurrence)}>{occurrence.description}</Button>
                      <p className="type-caption text-muted">
                        {occurrence.invoiceId ? 'Issued invoice' : SOURCE_LABEL[occurrence.source]}
                        {occurrence.date ? ` · Expected ${shortDay(occurrence.date)}` : (occurrence.override?.date || occurrence.sourceValues?.date) ? ' · Receiving account needed' : ' · No expected date'}
                        {ageDays > 0 && ` · ${ageDays} ${ageDays === 1 ? 'day' : 'days'} past expected`}
                        {exposureOnly && ' · Review only'}
                        {occurrence.bill?.currencyUnverified && ' · Unverified currency'}
                      </p>
                    </div>
                    <Amount value={occurrence.flow === 'out' ? -occurrence.amount : occurrence.amount} currency={occurrence.currency} />
                  </li>
                ))}
              </ul>
              {group.remaining > 0 && (
                <Button variant="secondary" size="sm" onPress={() => setCommitmentLimits(current => ({
                  ...current, [group.id]: (current[group.id] ?? COMMITMENT_ROWS) + COMMITMENT_ROWS,
                }))}>Show more ({group.remaining} remaining)</Button>
              )}
            </div>
          ))}
        </section>
      )}

      {tab === 'review' && incomePatterns.length > 0 && (
        <section aria-label="Possible recurring income" className="surface-card space-y-3 rounded-[var(--radius-xl)] p-5 max-md:p-4">
          <div>
            <h2 className="type-card-title text-ink">Possible recurring income</h2>
            <p className="type-caption text-muted">Detected from your last three booked payments. Add any you want included in your calendar and forecast.</p>
          </div>
          <ul className="divide-y divide-line">
            {incomePatterns.map(pattern => (
              <li key={pattern.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
                <details className="min-w-0 flex-1">
                  <summary className="min-h-11 cursor-pointer py-2 type-body-strong text-ink">
                    {pattern.description} · {accountName(pattern.accountId)} · {{ weekly: 'Weekly', biweekly: 'Every two weeks', monthly: 'Monthly' }[pattern.cadence]}
                    {' · '}<Amount value={pattern.amountLow} currency={pattern.currency} />
                    {pattern.amountHigh !== pattern.amountLow && <>–<Amount value={pattern.amountHigh} currency={pattern.currency} /></>}
                  </summary>
                  <ul className="pb-2 pl-4">
                    {pattern.payments.map(payment => (
                      <li key={payment.id} className="flex items-center justify-between gap-2 py-1 type-caption text-muted">
                        {shortDay(payment.date.slice(0, 10))} · {payment.description}
                        <Amount value={payment.amount} currency={payment.currency} />
                      </li>
                    ))}
                  </ul>
                </details>
                <Button
                  size="sm"
                  variant="secondary"
                  icon="add-01"
                  onPress={() => {
                    const last = pattern.payments[0];
                    const nextDate = last ? iso(addDays(parseLocalDate(last.date.slice(0, 10)), pattern.cadence === 'weekly' ? 7 : pattern.cadence === 'biweekly' ? 14 : 30)) : todayStr;
                    setEditingBill(null);
                    setEditingSeries({
                      id: '',
                      description: pattern.description,
                      amount: round2(pattern.amountLow),
                      type: 'income',
                      currency: pattern.currency as RecurringTransaction['currency'],
                      category: last?.category || '',
                      accountId: pattern.accountId,
                      frequency: pattern.cadence,
                      startDate: nextDate,
                      nextDueDate: nextDate,
                      dueDateOfMonth: parseLocalDate(nextDate).getDate(),
                      weekendAdjustment: 'on',
                    });
                    setFormDate(nextDate);
                    setFormMode('recurring');
                  }}
                >
                  Add recurring income
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {tab === 'review' && (
        <ForecastChangesList
          overrides={recurringTransactionOverrides}
          sourceOf={id => sourceNames.get(id)}
          onRestore={restoreOverride}
          onForget={o => deleteRecurringOverride(o.recurringTransactionId, o.originalDate)}
        />
      )}

      {tab === 'review' && (
        <section aria-label="Archive" className="surface-card rounded-[var(--radius-xl)] p-5 max-md:p-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="type-card-title text-ink">Expired & Archived Bills</h2>
                <Badge tone="neutral">{expiredBills.length}</Badge>
              </div>
              <p className="type-caption text-muted">Past one-time bills and completed schedules preserved for your history.</p>
            </div>
            {oldBills.length > 0 && (
              <Button
                variant="secondary"
                icon="archive-01"
                onPress={() => {
                  const previousBills = [...oldBills];
                  previousBills.forEach(bill => saveBillPayment({ ...bill, status: 'expired', resolvedDate: todayStr }));
                  toast.success(`${previousBills.length} old ${previousBills.length === 1 ? 'bill' : 'bills'} archived`, {
                    action: { label: 'Undo', onClick: () => previousBills.forEach(bill => saveBillPayment(bill)) },
                  });
                }}
              >
                Archive {oldBills.length} unpaid past {oldBills.length === 1 ? 'bill' : 'bills'}
              </Button>
            )}
          </div>
          {expiredBills.length > 0 && (
            <TextInput className="mt-4 max-w-md" label="Search archived bills" value={archiveSearch} onChange={setArchiveSearch} />
          )}
          {visibleArchivedBills.length === 0 ? (
            <EmptyState
              icon="archive-01"
              title={expiredBills.length ? 'No matching archived bills' : 'Archive is clear'}
              description={expiredBills.length ? 'Try another name, account, date or status.' : 'One-time bills that expire or get archived will be kept here for reference.'}
            />
          ) : (
            <ul className="mt-3 divide-y divide-line">
              {visibleArchivedBills.map(bill => (
                <li key={bill.id} className="group -mx-2 flex min-h-14 flex-wrap items-center gap-3 rounded-[var(--radius-md)] px-2 py-2.5 transition-colors hover:bg-inset/30">
                  <MerchantLogo name={bill.description} size={36} className="shrink-0" />
                  <div className="min-w-0 flex-[1_1_10rem]">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="type-body-strong truncate text-ink">{bill.description}</p>
                      <Badge tone="neutral">{bill.status === 'withheld' ? 'Withheld' : bill.status === 'cancelled' ? 'Cancelled' : bill.status === 'waived' ? 'Waived' : 'Archived'}</Badge>
                      {bill.currencyUnverified && <Badge tone="attention">Unverified currency</Badge>}
                    </div>
                    {(() => {
                      const billAccount = accounts.find(a => a.id === bill.accountId);
                      return (
                        <p className="type-caption mt-0.5 flex flex-wrap items-center gap-1.5 text-muted">
                          <span>Due {shortDay(bill.dueDate)}</span>
                          {billAccount && (
                            <>
                              <span>·</span>
                              <span className="inline-flex items-center gap-1">
                                <AccountLogo account={billAccount} size={14} />
                                <span>{billAccount.name}</span>
                              </span>
                            </>
                          )}
                        </p>
                      );
                    })()}
                  </div>
                  <span className="type-figure-row shrink-0 text-ink">
                    <Amount value={bill.amount} currency={bill.currency} />
                  </span>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      variant="secondary"
                      size="sm"
                      icon="refresh"
                      onPress={() => {
                        saveBillPayment({ ...bill, status: 'unpaid', resolvedDate: undefined });
                        toast.success(`${bill.description} restored to active plan`);
                      }}
                    >
                      Restore
                    </Button>
                    <Menu
                      title={bill.description}
                      trigger={<IconButton icon="more-horizontal" label={`Actions for ${bill.description}`} tooltipPlacement="left" />}
                      items={[
                        { id: 'paid', label: 'Mark as paid', icon: 'checkmark-circle-02', onAction: () => setPosting(postAs(bill)) },
                        { id: 'delete', label: 'Delete', icon: 'delete-02', isDestructive: true, startsGroup: true, onAction: () => { deleteBillPayment(bill.id); toast.success(`${bill.description} deleted`); } },
                      ]}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {formMode && (
        <RecurringTransactionModal
          onClose={() => { setFormMode(null); setEditingSeries(null); setPendingEndedSeries(null); setEditingBill(null); }}
          onSave={data => saveSeriesEdit(data, pendingEndedSeries)}
          onSaveBill={data => {
            saveBillPayment(data);
            setPendingEndedSeries(null);
          }}
          accounts={accounts}
          incomeCategories={incomeCategories}
          expenseCategories={expenseCategories}
          recurringTransactionToEdit={editingSeries}
          billToEdit={editingBill}
          initialMode={formMode}
          initialDate={formDate}
          previewSeries={editingSeries && forecastAccounts.length ? draft => previewSeriesEdit(
            recurringTransactions, draft, pendingEndedSeries, projection, recurring => forecastFromData(
              { recurring, overrides: recurringTransactionOverrides, bills: allBills, invoices, categories: expenseCategories, accounts, transactions, loanPaymentOverrides },
              forecastAccounts, financialGoals, activeGoalIds, today, rangeEnd, convert,
            ),
          ) : undefined}
        />
      )}

      {editChoice && (
        <EditRecurrenceModal
          isOpen
          onClose={() => setEditChoice(null)}
          onEditSingle={() => { setOverrideItem(editChoice); setEditChoice(null); }}
          onEditFuture={editFuture}
          counts={recurrenceScopeCounts(projection.events, editChoice)}
          onEditSeries={() => {
            setEditingSeries(editChoice.series ?? null);
            setFormMode('recurring');
            setEditChoice(null);
          }}
        />
      )}

      {showCalendarFeed && <CalendarFeedDialog
        dates={calendarFeedDates(projection.events, todayStr, iso(addDays(today, HORIZON_DAYS - 1)))}
        accountNames={forecastAccounts.map(account => account.name)}
        onClose={() => setShowCalendarFeed(false)}
      />}

      {reviewDialog}

      {goalDetail && <GoalEventDetailSheet event={goalDetail} accountName={accountName} onClose={() => setGoalDetail(null)} onAdjust={occurrence => { setGoalDetail(null); setOverrideItem(occurrence); }} />}

      {detailItem && (
        <EventDetailSheet
          occurrence={detailItem}
          accountName={accountName}
          transactionDate={transactionDate}
          balanceAfter={detailProjectionEvent?.balanceAfter}
          fx={detailProjectionEvent?.fx}
          onClose={() => setDetailItem(null)}
          onAdjust={o => { setDetailItem(null); setOverrideItem(o); }}
          onEditSource={o => {
            setDetailItem(null);
            actions.onEdit(o);
          }}
          onPost={occurrences.some(item => item.key === detailItem.key) ? o => { setDetailItem(null); setPosting(o); } : undefined}
          payments={invoiceTermPayments ?? detailPayments}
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
            forecastAccounts, financialGoals, activeGoalIds, today, rangeEnd, convert,
          ))}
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

      <ConfirmDialog
        isOpen={!!confirm}
        onClose={() => setConfirm(null)}
        onConfirm={() => { confirm?.onConfirm(); setConfirm(null); }}
        title={confirm?.title ?? ''}
        message={confirm?.message}
        confirmLabel={confirm?.label ?? 'Confirm'}
        isDestructive={confirm?.isDestructive}
      />
    </div>
  );
};

export default React.memo(SchedulePage);
