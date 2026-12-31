import GoalContributionDialog from '../components/GoalContributionDialog';
import { availableGoalReceipts, goalContributionLedger, reconcileGoalProgress } from '../utils/goalContributions';
import RecurringOverrideModal from '../components/RecurringOverrideModal';
import { withOverride } from '../utils/occurrenceOverrides';
import type { Occurrence } from '../utils/scheduleModel';
import { toast } from 'sonner';
import React, { useCallback, useMemo, useState } from 'react';
import { useLocalDate } from '../hooks/useLocalDay';
import { useIsMobile } from '../hooks/useIsMobile';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { FinancialGoal } from '../types';
import { formatCurrency, getMainCurrency, round2, safeAdd, safeSubtract } from '../utils';
import { optimizeGoalFunding } from '../utils/goalOptimizer';
import { sortAccountsByType } from '../utils/accountsModel';
import { GoalEventDetailSheet } from '../components/EventDetailSheet';
import GoalCard, { progressAccentColor } from '../components/GoalCard';
import GoalOptimizerPanel from '../components/GoalOptimizerPanel';
import GoalScenarioModal from '../components/GoalScenarioModal';
import GoalTable from '../components/GoalTable';
import GoalTimeline from '../components/GoalTimeline';
import PageHeader, { type PageStat } from '../components/PageHeader';
import { Button, IconButton } from '../components/ui/Actions';
import { Badge } from '../components/ui/Display';
import { Amount } from '../components/ui/Money';
import { ConfirmDialog } from '../components/ui/Overlays';
import { Select, type PickerOption } from '../components/ui/Pickers';
import SegmentedControl from '../components/ui/SegmentedControl';
import { EmptyState } from '../components/ui/States';
import { useInsightsView } from '../contexts/InsightsViewContext';
import { useInvoicesContext, useAccountsContext, usePreferencesContext, useTransactionsContext, useWarrantsContext } from '../contexts/DomainProviders';
import { useCategoryContext, useGoalsContext, useScheduleContext } from '../contexts/FinancialDataContext';
import { AccountLogo, accountIcon } from '../components/AccountCard';
import { LogoTile } from '../components/EntityIcon';
import { buildEffectiveMerchantLogoOverrides, getAccountBrandfetchUrl, getMerchantLogoUrl } from '../utils/brandfetch';
import { goalViews } from '../utils/budgetModel';
import { RingChart, Ring, RingCenter, RingGrid, RingLabels } from '../src/components/charts';
import { defaultForecastAccounts, forecastFromData, goalCategoryOf, horizonEnd, mergeWarrantTaxBills, nextGoalEvent, NO_ASSUMPTIONS, projectionImpact, type ForecastEvent } from '../utils/forecastModel';
import { iso, makeConverter } from '../utils/scheduleModel';
import {
  accountCoverage,
  completionChanges,
  goalTree,
  isGoalDone,
  monthlyNeed,
  monthlyTargetGroups,
  moveGoal,
  summaryRings,
  type GoalNode,
} from '../utils/goalsModel';

const VIEWS = [{ id: 'cards', label: 'Cards' }, { id: 'table', label: 'Table' }];
const PAGE_TABS = [
  { id: 'overview', label: 'Goals' },
  { id: 'timeline', label: 'Timeline' },
  { id: 'plan', label: 'Plan & optimize' },
];
const STATUS_FILTERS = [
  { id: 'active', label: 'Active' },
  { id: 'reached', label: 'Reached' },
  { id: 'paused', label: 'Paused' },
  { id: 'all', label: 'All' },
];
const SCHEDULES = [{ id: 'account', label: 'By account' }, { id: 'month', label: 'By month' }];
const DOTS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)'];
const ALL = 'all';
const SHARE_COLOURS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)'];

const Sortable: React.FC<{ id: string; children: (handle: React.ReactNode) => React.ReactNode; extra: React.ReactNode; isOn: boolean }> = ({ id, children, extra, isOn }) => {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id, disabled: !isOn });
  const handle = isOn ? (
    <span className="flex shrink-0 items-center">
      {extra}
      <span {...attributes} {...listeners} aria-label="Drag to reorder" className="flex size-11 cursor-grab touch-none items-center justify-center text-muted">⠿</span>
    </span>
  ) : null;
  return <div ref={setNodeRef} className="min-w-0" style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.5 : 1 }}>{children(handle)}</div>;
};

/** Goals, on a page of their own (D-017, D-042). Progress comes from each goal's own saved amount (D-094). */
const Goals: React.FC = () => {
  const isPhone = useIsMobile();
  const { financialGoals, goalOrder, setGoalOrder, saveFinancialGoal, deleteFinancialGoal } = useGoalsContext();
  const { accounts } = useAccountsContext();
  const { preferences } = usePreferencesContext();
  const { transactions } = useTransactionsContext();
  const { warrants } = useWarrantsContext();
  const { invoices } = useInvoicesContext();
  const { billsAndPayments, recurringTransactions, recurringTransactionOverrides, loanPaymentOverrides, saveRecurringOverride, deleteRecurringOverride } = useScheduleContext();
  const [overrideItem, setOverrideItem] = useState<Occurrence | null>(null);
  const [detailEvent, setDetailEvent] = useState<ForecastEvent | null>(null);
  const logoOverrides = useMemo(
    () => buildEffectiveMerchantLogoOverrides(preferences?.merchantLogoOverrides, preferences?.merchantRules),
    [preferences?.merchantLogoOverrides, preferences?.merchantRules],
  );
  const { activeGoalIds, setActiveGoalIds } = useInsightsView();

  const [editingGoal, setEditingGoal] = useState<FinancialGoal | null>(() => {
    const sourceId = new URLSearchParams(window.location.search).get('goal');
    return financialGoals.find(goal => goal.id === sourceId) ?? null;
  });
  const [isFormOpen, setFormOpen] = useState(!!editingGoal);
  const [parentForNew, setParentForNew] = useState<string | undefined>();
  const [dateForNew, setDateForNew] = useState<string | undefined>();
  const [accountForNew, setAccountForNew] = useState<string | undefined>();
  const [deletingGoal, setDeletingGoal] = useState<FinancialGoal | null>(null);
  const [contributingGoalId, setContributingGoalId] = useState<string | null>(null);
  const contributingGoal = financialGoals.find(goal => goal.id === contributingGoalId);
  const [view, setView] = useState('cards');
  const [pageTab, setPageTab] = useState<'overview' | 'timeline' | 'plan'>('overview');
  const [timelineMonths, setTimelineMonths] = useState<12 | 18 | 24>(12);
  const [statusFilter, setStatusFilter] = useState<'active' | 'reached' | 'paused' | 'all'>('active');
  const effectiveView = isPhone ? 'cards' : view;
  const [schedule, setSchedule] = useState<'account' | 'month'>('account');
  const [accountFilter, setAccountFilter] = useState(ALL);
  const [isReordering, setReordering] = useState(false);

  const today = useLocalDate();
  const mainCurrency = getMainCurrency();
  const convert = useMemo(() => makeConverter(mainCurrency, preferences?.conversionRates), [mainCurrency, preferences?.conversionRates]);
  const sensors = useSensors(useSensor(PointerSensor), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const { expenseCategories } = useCategoryContext();

  const projectGoals = useCallback((overrides = recurringTransactionOverrides, goalIds: string[] = activeGoalIds) => {
    const selected = defaultForecastAccounts(accounts);
    return forecastFromData(
      { accounts, transactions, recurring: recurringTransactions, overrides, categories: expenseCategories,
        invoices, bills: mergeWarrantTaxBills(billsAndPayments, warrants, selected, accounts), loanPaymentOverrides },
      selected, financialGoals, goalIds, today, horizonEnd('1Y', today), convert, NO_ASSUMPTIONS,
      { goalOrder, globalCushion: preferences?.safeToSpendCushion ?? 0 },
    );
  }, [accounts, transactions, recurringTransactions, recurringTransactionOverrides, expenseCategories, invoices, billsAndPayments, warrants, loanPaymentOverrides, financialGoals, activeGoalIds, today, convert, goalOrder, preferences?.safeToSpendCushion]);
  const goalProjection = useMemo(
    () => (financialGoals.length > 0 ? projectGoals() : null),
    [financialGoals.length, projectGoals],
  );
  // Goal-free baseline timeline so the optimizer never double-counts active goals.
  const goalFreeProjection = useMemo(
    () => (financialGoals.length > 0 ? projectGoals(recurringTransactionOverrides, []) : null),
    [financialGoals.length, projectGoals, recurringTransactionOverrides],
  );
  // Extended projection solely for the Timeline tab when the user picks 18m or 24m.
  const timelineProjection = useMemo(() => {
    if (pageTab !== 'timeline' || financialGoals.length === 0) return goalProjection;
    if (timelineMonths <= 12) return goalProjection;
    const selected = defaultForecastAccounts(accounts);
    const extendedEnd = new Date(today.getFullYear(), today.getMonth() + timelineMonths, 0);
    return forecastFromData(
      { accounts, transactions, recurring: recurringTransactions, overrides: recurringTransactionOverrides, categories: expenseCategories,
        invoices, bills: mergeWarrantTaxBills(billsAndPayments, warrants, selected, accounts), loanPaymentOverrides },
      selected, financialGoals, activeGoalIds, today, extendedEnd, convert, NO_ASSUMPTIONS,
      { goalOrder, globalCushion: preferences?.safeToSpendCushion ?? 0 },
    );
  }, [pageTab, timelineMonths, goalProjection, financialGoals, accounts, transactions, recurringTransactions, recurringTransactionOverrides, expenseCategories, invoices, billsAndPayments, warrants, loanPaymentOverrides, activeGoalIds, today, convert, goalOrder, preferences?.safeToSpendCushion]);
  const contributionLedger = useMemo(() => (contributingGoalId || financialGoals.some(goal => goal.bookedContributions?.length))
    ? goalContributionLedger(accounts, transactions, [...billsAndPayments, ...warrants.flatMap(warrant => warrant.taxPayments ?? [])], invoices, goalProjection?.goalReceiptClaims)
    : null, [accounts, transactions, billsAndPayments, warrants, invoices, financialGoals, contributingGoalId, goalProjection]);
  const progress = useMemo(() => contributionLedger ? reconcileGoalProgress(financialGoals, contributionLedger, iso(today)) : null,
    [contributionLedger, financialGoals, today]);
  const displayGoals = useMemo(() => progress ? financialGoals.map(goal => goal.bookedContributions?.length
    ? { ...goal, currentAmount: progress.get(goal.id)!.total } : goal) : financialGoals, [progress, financialGoals]);
  const candidates = useMemo(() => contributingGoal && contributionLedger
    ? availableGoalReceipts(contributingGoal, financialGoals, contributionLedger, iso(today)) : [],
    [contributingGoal, financialGoals, contributionLedger, today]);
  const visibleGoals = useMemo(
    () => displayGoals.filter(goal => {
      const matchesAccount = (
        accountFilter === ALL
        || (!goal.paymentAccountId && !goal.destinationAccountId)
        || goal.paymentAccountId === accountFilter
        || goal.destinationAccountId === accountFilter
      );
      if (!matchesAccount) return false;
      if (statusFilter === 'all') return true;
      const done = isGoalDone(goal);
      if (statusFilter === 'reached') return done;
      if (statusFilter === 'paused') return !!goal.disabled && !done;
      return !done && !goal.disabled;
    }),
    [displayGoals, accountFilter, statusFilter]
  );
  const tree = useMemo(() => goalTree(visibleGoals, goalOrder || []), [visibleGoals, goalOrder]);
  const rings = useMemo(() => summaryRings(visibleGoals, convert), [visibleGoals, convert]);
  const optimizerPreview = useMemo(
    () => (goalFreeProjection && displayGoals.length > 0
      ? optimizeGoalFunding({
          goals: displayGoals,
          activeGoalIds,
          accounts,
          days: goalFreeProjection.days,
          today,
          globalCushion: preferences?.safeToSpendCushion ?? 0,
          convert,
          goalOrder: goalOrder || [],
          strategy: 'constant',
          sortOrder: 'priority',
        })
      : null),
    [goalFreeProjection, displayGoals, activeGoalIds, accounts, today, preferences?.safeToSpendCushion, convert, goalOrder],
  );
  const optimizerItemsById = useMemo(() => {
    const map = new Map<string, NonNullable<typeof optimizerPreview>['items'][number]>();
    if (!optimizerPreview) return map;
    for (const item of optimizerPreview.items) map.set(item.goalId, item);
    return map;
  }, [optimizerPreview]);
  const feasibilityNotes = useMemo(() => {
    const map = new Map<string, string>();
    if (!optimizerPreview) return map;
    for (const item of optimizerPreview.items) {
      if (!item.feasible && item.shortfall !== undefined) {
        const suffix = item.fundingKind === 'overdue'
          ? ' (overdue)'
          : item.fundingKind === 'lump-sum'
            ? ' due soon'
            : '';
        map.set(item.goalId, `Short ${formatCurrency(item.shortfall, mainCurrency)} on ${item.accountName}${suffix}`);
      }
    }
    return map;
  }, [optimizerPreview, mainCurrency]);
  const savings = rings[0];
  const need = useMemo(() => monthlyNeed(visibleGoals, today, convert), [visibleGoals, today, convert]);
  const coverageWarnings = useMemo(() => {
    if (!goalProjection) return [];
    const todayBalances: Record<string, number> = {};
    for (const acc of accounts) todayBalances[acc.id] = convert(acc.balance, acc.currency);
    return accountCoverage(visibleGoals, goalProjection.days, todayBalances, convert);
  }, [visibleGoals, accounts, goalProjection, convert]);
  const targets = useMemo(() => {
    const nameOf = (id?: string) => accounts.find(account => account.id === id)?.name ?? '';
    return monthlyTargetGroups(displayGoals, activeGoalIds, nameOf, today, convert, schedule, 12, recurringTransactionOverrides, accountFilter === ALL ? undefined : accountFilter);
  }, [displayGoals, activeGoalIds, accounts, today, convert, schedule, recurringTransactionOverrides, accountFilter]);
  const targetsTotal = useMemo(
    () => round2(targets.reduce(
      (sum, g) => safeAdd(sum, g.items.reduce(
        (s, i) => safeAdd(s, safeSubtract(safeAdd(i.savings, i.expense), i.income)),
        0,
      )),
      0,
    )),
    [targets],
  );

  const shares = useMemo(() => {
    const leaves = (node: GoalNode) => (node.goal.isBucket ? node.children : [node.goal]);
    return tree
      .map(node => ({ id: node.goal.id, name: node.goal.name, saved: leaves(node).filter(goal => !isGoalDone(goal) && goalCategoryOf(goal) === 'savings').reduce((sum, goal) => safeAdd(sum, convert(goal.currentAmount, goal.currency)), 0) }))
      .filter(share => share.saved > 0);
  }, [tree, convert]);
  const ringData = useMemo(
    () =>
      goalViews(visibleGoals, convert)
        .filter(goal => !goal.done && goal.target > 0)
        .slice(0, 5)
        .map(goal => {
          const pct = goal.target > 0 ? (goal.saved / goal.target) * 100 : 0;
          return {
            label: goal.name,
            value: goal.saved,
            maxValue: goal.target,
            color: progressAccentColor(pct),
          };
        }),
    [visibleGoals, convert]
  );
  const sharesTotal = useMemo(() => round2(shares.reduce((sum, share) => safeAdd(sum, share.saved), 0)), [shares]);

  const accountOptions = useMemo<PickerOption[]>(() => {
    const used = new Set(financialGoals.map(goal => goal.paymentAccountId).filter(Boolean));
    return [
      { id: ALL, label: 'All accounts', visual: <LogoTile label="All" size={24} fallbackIcon="account_balance" /> },
      ...sortAccountsByType(accounts.filter(account => used.has(account.id))).map(account => {
        const logoUrl = account.imageUrl
          || getAccountBrandfetchUrl(account, preferences?.brandfetchClientId, logoOverrides)
          || (account.financialInstitution ? getMerchantLogoUrl(account.financialInstitution, preferences?.brandfetchClientId, logoOverrides) : null);
        return {
          id: account.id,
          label: account.name,
          group: account.status === 'closed' ? 'Closed' : account.type,
          visual: <LogoTile url={logoUrl} label={account.name} size={24} fallbackIcon={accountIcon(account)} />,
        };
      }),
    ];
  }, [accounts, financialGoals, preferences?.brandfetchClientId, logoOverrides]);

  const isIncluded = (goal: FinancialGoal) => !goal.disabled && activeGoalIds.includes(goal.id);
  const allIncluded = visibleGoals.length > 0 && visibleGoals.every(goal => activeGoalIds.includes(goal.id));

  const toggleIncluded = (goal: FinancialGoal) => {
    const related = financialGoals.filter(item => item.id === goal.id || (goal.isBucket && item.parentId === goal.id));
    const ids = related.map(item => item.id);
    const removing = activeGoalIds.includes(goal.id);
    setActiveGoalIds(prev => (removing ? prev.filter(id => !ids.includes(id)) : [...new Set([...prev, ...ids])]));
  };

  const togglePaused = (goal: FinancialGoal) => {
    const related = financialGoals.filter(item => item.id === goal.id || (goal.isBucket && item.parentId === goal.id));
    const nextDisabled = !goal.disabled;
    related.forEach(item => saveFinancialGoal({ ...item, disabled: nextDisabled }));
    const ids = related.map(item => item.id);
    setActiveGoalIds(prev => (nextDisabled ? prev.filter(id => !ids.includes(id)) : [...new Set([...prev, ...ids])]));
  };

  const toggleAll = () => {
    const ids = visibleGoals.map(goal => goal.id);
    setActiveGoalIds(prev => (allIncluded ? prev.filter(id => !ids.includes(id)) : [...new Set([...prev, ...ids])]));
  };

  const toggleComplete = (goal: FinancialGoal) => {
    completionChanges(goal, displayGoals).forEach(change => {
      const source = financialGoals.find(item => item.id === change.id);
      if (source) saveFinancialGoal({ ...source, completed: change.completed });
    });
  };

  const showGoalForecast = (goal: FinancialGoal) => {
    const projection = projectGoals();
    const event = nextGoalEvent(projection.overdueGoals ?? [], goal.id) ?? nextGoalEvent(projection.events, goal.id)
      ?? nextGoalEvent(projection.excludedGoals ?? [], goal.id);
    if (event) setDetailEvent(event);
    else toast.info('No movement for this goal in the default forecast accounts over the next year.');
  };

  const openForm = (goal?: FinancialGoal, parentId?: string, initialDate?: string, initialAccountId?: string) => {
    setEditingGoal(goal ? financialGoals.find(item => item.id === goal.id) ?? null : null);
    setParentForNew(parentId);
    setDateForNew(initialDate);
    setAccountForNew(initialAccountId);
    setFormOpen(true);
  };

  const duplicate = (goal: FinancialGoal) => {
    const source = financialGoals.find(item => item.id === goal.id);
    if (!source) return;
    const { id: _id, bookedContributions: _links, ...rest } = source;
    saveFinancialGoal({ ...rest, name: `${goal.name} (Copy)`, completed: false, currentAmount: 0, disabled: false });
  };

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const ids = tree.map(node => node.goal.id);
    const moved = arrayMove(ids, ids.indexOf(String(active.id)), ids.indexOf(String(over.id)));
    setGoalOrder([...moved, ...(goalOrder || []).filter(id => !ids.includes(id))]);
  };

  const pageStats: PageStat[] = [
    { label: 'Saved so far', icon: 'coins-01', value: savings.saved, format: 'money' },
    { label: 'Still to save', icon: 'target-01', value: Math.max(0, savings.target - savings.saved), format: 'money' },
    { label: 'Needed a month', icon: 'calendar-03', value: need, format: 'money' },
  ];

  const deletingItems = deletingGoal?.isBucket ? financialGoals.filter(goal => goal.parentId === deletingGoal.id).length : 0;

  return (
    <div className="space-y-6 pb-8 max-md:space-y-4">
      <PageHeader title="Goals" stats={isPhone && financialGoals.length > 0 ? [] : pageStats} actions={<Button icon="add-01" onPress={() => openForm()}>New goal</Button>} />

      {financialGoals.length === 0 ? (
        <EmptyState icon="target-01" title="No goals yet" description="Set a number and a date, and Crystal works out the monthly amount." actionLabel="New goal" onAction={() => openForm()} />
      ) : (
        <>
          <section aria-label="Goals summary" className="surface-card rounded-[var(--radius-xl)] p-6 max-md:p-5">
            <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3">
              {ringData.length > 0 && (
                <div className="mx-auto shrink-0 sm:mx-0" style={{ width: isPhone ? 210 : 250 }}>
                  <RingChart
                    data={ringData}
                    endAngle={isPhone ? Math.PI : Math.PI / 2}
                    size={isPhone ? 210 : 250}
                    startAngle={-Math.PI}
                    enterStaggerScale={isPhone ? 0 : 1}
                    enterTransition={isPhone ? { duration: 0 } : undefined}
                  >
                    <RingGrid />
                    {ringData.map((item, index) => (
                      <Ring index={index} key={item.label} />
                    ))}
                    {!isPhone && <RingLabels colorByRing />}
                    <RingCenter defaultLabel="Goals" />
                  </RingChart>
                </div>
              )}
              <div className="min-w-[180px] flex-1">
                <p className="type-label text-muted">Saved towards your goals</p>
                <p className="type-figure-hero text-ink"><Amount value={savings.saved} currency={getMainCurrency()} countUp={!isPhone} /></p>
                {savings.count > 0 && (
                  <p className="type-caption mt-0.5 text-muted">
                    {savings.count} active {savings.count === 1 ? 'goal' : 'goals'} · <Amount value={Math.max(0, savings.target - savings.saved)} currency={getMainCurrency()} /> remaining
                  </p>
                )}
              </div>
              {rings.slice(1).filter(ring => ring.count > 0).map(ring => {
                const verb = ring.category === 'expense' ? 'Spent' : 'Earned';
                const remaining = Math.max(0, ring.target - ring.saved);
                return (
                  <div key={ring.category}>
                    <p className="type-label text-muted">{ring.label} goals</p>
                    <p className="type-figure-lg text-ink"><Amount value={ring.saved} currency={getMainCurrency()} /> <span className="type-body text-muted">of <Amount value={ring.target} currency={getMainCurrency()} /></span></p>
                    <p className="type-caption mt-0.5 text-muted">
                      {verb} · {ring.count} active {ring.count === 1 ? 'goal' : 'goals'} · <Amount value={remaining} currency={getMainCurrency()} /> left
                    </p>
                  </div>
                );
              })}
            </div>
            {shares.length > 0 && (
              <>
                <div role="img" aria-label="Share of savings by goal" className="mt-4 flex h-3 gap-0.5 overflow-hidden rounded-full">
                  {shares.map((share, index) => <div key={share.id} style={{ width: `${(share.saved / sharesTotal) * 100}%`, backgroundColor: SHARE_COLOURS[index % SHARE_COLOURS.length] }} />)}
                </div>
                <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1">
                  {shares.map((share, index) => (
                    <li key={share.id} className="type-caption flex items-center gap-1.5 text-muted">
                      <span aria-hidden="true" className="size-2 rounded-full" style={{ backgroundColor: SHARE_COLOURS[index % SHARE_COLOURS.length] }} />
                      {share.name} <span className="font-bold text-ink"><Amount value={share.saved} currency={getMainCurrency()} /></span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>

          {coverageWarnings.length > 0 && (
            <section aria-label="Account coverage warnings" className="surface-card rounded-[var(--radius-xl)] border border-amber/40 bg-amber-soft p-4">
              <p className="type-label text-attention-text">Account coverage</p>
              <ul className="mt-1.5 space-y-1">
                {coverageWarnings.map(warning => {
                  const accountName = accounts.find(a => a.id === warning.accountId)?.name || 'Linked account';
                  return (
                    <li key={warning.accountId} className="type-body text-ink">
                      Savings goals on <span className="font-semibold">{accountName}</span> total <Amount value={warning.goalsTotal} currency={getMainCurrency()} />, which exceeds its projected balance of <Amount value={warning.projected} currency={getMainCurrency()} />{warning.byDate ? ` by ${warning.byDate}` : ''}.
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3 max-sm:w-full">
              <SegmentedControl items={PAGE_TABS} activeId={pageTab} onChange={id => setPageTab(id as 'overview' | 'timeline' | 'plan')} scrollable />
              {pageTab !== 'plan' && (
                <SegmentedControl items={STATUS_FILTERS} activeId={statusFilter} onChange={id => setStatusFilter(id as 'active' | 'reached' | 'paused' | 'all')} scrollable />
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Select className="w-52 max-sm:w-full" label="Show goals for" variant="chip" options={accountOptions} value={accountFilter} onChange={setAccountFilter} />
              {pageTab === 'overview' && (
                <>
                  <Button variant="ghost" onPress={toggleAll}>{allIncluded ? 'Take all out of forecast' : 'Include all in forecast'}</Button>
                  {effectiveView === 'cards' && <Button variant={isReordering ? 'primary' : 'secondary'} icon="arrow-up-down" onPress={() => setReordering(on => !on)}>{isReordering ? 'Done' : 'Reorder'}</Button>}
                  {!isPhone && <SegmentedControl items={VIEWS} activeId={view} onChange={setView} />}
                </>
              )}
            </div>
          </div>

          {pageTab === 'overview' ? (
            effectiveView === 'table' ? (
              <GoalTable goals={visibleGoals} accounts={accounts} today={today} convert={convert} onEdit={openForm} onShowForecast={showGoalForecast} onContribute={goal => setContributingGoalId(goal.id)} onDelete={setDeletingGoal} onToggleComplete={toggleComplete} />
            ) : tree.length > 0 ? (
              <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
                <SortableContext items={tree.map(node => node.goal.id)} strategy={rectSortingStrategy}>
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                    {tree.map((node, index) => (
                      <Sortable
                        key={node.goal.id}
                        id={node.goal.id}
                        isOn={isReordering}
                        extra={
                          <>
                            <IconButton icon="arrow-up-02" label={`Move ${node.goal.name} up`} isDisabled={index === 0} onPress={() => setGoalOrder(moveGoal(tree, node.goal.id, -1))} />
                            <IconButton icon="arrow-down-02" label={`Move ${node.goal.name} down`} isDisabled={index === tree.length - 1} onPress={() => setGoalOrder(moveGoal(tree, node.goal.id, 1))} />
                          </>
                        }
                      >
                        {handle => (
                          <GoalCard
                            goal={node.goal}
                            items={node.children}
                            isIncluded={isIncluded(node.goal)}
                            today={today}
                            convert={convert}
                            feasibilityNote={feasibilityNotes.get(node.goal.id)}
                            priorityRank={index + 1}
                            showPriorityRank={isReordering}
                            onToggleIncluded={toggleIncluded}
                            onTogglePaused={togglePaused}
                            onToggleComplete={toggleComplete}
                            onEdit={openForm}
                            onShowForecast={showGoalForecast}
                            onContribute={goal => setContributingGoalId(goal.id)}
                            onDuplicate={duplicate}
                            onDelete={setDeletingGoal}
                            onAddItem={id => openForm(undefined, id)}
                            reorder={handle}
                          />
                        )}
                      </Sortable>
                    ))}
                  </div>
                </SortableContext>
              </DndContext>
            ) : (
              <EmptyState icon="target-01" title={statusFilter === 'all' ? 'No goals for this account' : `No ${statusFilter} goals`} description="Adjust the status or account filter to see your other goals." />
            )
          ) : pageTab === 'timeline' ? (
            <GoalTimeline
              goals={visibleGoals}
              allGoals={displayGoals}
              accounts={accounts}
              days={timelineProjection?.days ?? []}
              today={today}
              globalCushion={preferences?.safeToSpendCushion ?? 0}
              convert={convert}
              horizonMonths={timelineMonths}
              onHorizonChange={setTimelineMonths}
              shortfallNotes={feasibilityNotes}
              optimizerItems={optimizerItemsById}
              onEditGoal={openForm}
              onAddGoal={(date, accountId) => openForm(undefined, undefined, date, accountId)}
              onMoveGoal={(goal, updates) => {
                const source = financialGoals.find(g => g.id === goal.id);
                if (!source) return;
                const nextGoal: FinancialGoal = {
                  ...source,
                  ...('date' in updates ? { date: updates.date } : {}),
                  ...('endDate' in updates ? { endDate: updates.endDate } : {}),
                  ...('paymentAccountId' in updates ? { paymentAccountId: updates.paymentAccountId } : {}),
                };
                saveFinancialGoal(nextGoal);
                const movedDate = updates.date ?? updates.endDate;
                const accName = 'paymentAccountId' in updates
                  ? (accounts.find(a => a.id === updates.paymentAccountId)?.name ?? 'Unassigned')
                  : undefined;
                const label = movedDate
                  ? `Moved ${source.name} to ${new Date(`${movedDate}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}${accName ? ` (${accName})` : ''}`
                  : `Moved ${source.name} to ${accName}`;
                toast.success(label, {
                  action: { label: 'Undo', onClick: () => saveFinancialGoal(source) },
                });
              }}
            />
          ) : (
            <div className="space-y-6">
              <GoalOptimizerPanel
                goals={displayGoals}
                activeGoalIds={activeGoalIds}
                accounts={accounts}
                days={goalFreeProjection?.days ?? []}
                today={today}
                globalCushion={preferences.safeToSpendCushion ?? 0}
                goalOrder={goalOrder || []}
                convert={convert}
                onApplyGoalChange={saveFinancialGoal}
              />

              <section aria-label="Monthly targets" className="surface-card rounded-[var(--radius-xl)] p-6 max-md:p-5">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-line/60">
                  <div>
                    <h2 className="type-card-title text-ink font-semibold">12-month target schedule</h2>
                    <p className="type-caption text-muted mt-0.5">
                      Forward commitments for goals included in your forecast ({targets.length} {schedule === 'account' ? (targets.length === 1 ? 'account' : 'accounts') : 'months'}, <Amount value={targetsTotal} currency={mainCurrency} /> total).
                    </p>
                  </div>
                  <SegmentedControl items={SCHEDULES} activeId={schedule} onChange={id => setSchedule(id as 'account' | 'month')} />
                </div>

                {targets.length > 0 ? (
                  <div className="mt-4 md:columns-2 md:gap-x-8">
                    {targets.map((group, index) => {
                      const acc = accounts.find(a => a.name === group.label || a.id === group.key);
                      return (
                        <section key={group.key} aria-label={group.label} className="mb-6 min-w-0 break-inside-avoid">
                          <h3 className="type-body-strong flex items-center gap-2 text-ink">
                            {schedule === 'account' && acc ? (
                              <AccountLogo account={acc} size={20} />
                            ) : (
                              schedule === 'account' && (
                                <span
                                  aria-hidden="true"
                                  className="size-2 shrink-0 rounded-full"
                                  style={{ backgroundColor: DOTS[index % DOTS.length] }}
                                />
                              )
                            )}
                            <span className="truncate">{group.label}</span>
                          </h3>
                          <ul className="mt-1 divide-y divide-line border-l-2 border-line pl-3">
                            {group.items.map(item => (
                              <li
                                key={item.key}
                                className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2"
                              >
                                <span className="type-body min-w-0 truncate text-muted">{item.label}</span>
                                <span className="flex flex-wrap justify-end gap-x-4">
                                  {item.savings > 0 && (
                                    <span className="type-caption text-muted">
                                      Saving{' '}
                                      <span className="type-figure-row whitespace-nowrap text-ink">
                                        <Amount value={item.savings} currency={mainCurrency} />
                                      </span>
                                    </span>
                                  )}
                                  {item.expense > 0 && (
                                    <span className="type-caption text-muted">
                                      Spending{' '}
                                      <span className="type-figure-row whitespace-nowrap text-ink">
                                        <Amount value={item.expense} currency={mainCurrency} />
                                      </span>
                                    </span>
                                  )}
                                  {item.income > 0 && (
                                    <span className="type-caption text-muted">
                                      Income{' '}
                                      <span className="type-figure-row whitespace-nowrap text-ink">
                                        <Amount value={item.income} currency={mainCurrency} />
                                      </span>
                                    </span>
                                  )}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </section>
                      );
                    })}
                  </div>
                ) : (
                  <p className="type-body mt-3 text-muted">Nothing is due in the next twelve months.</p>
                )}
              </section>
            </div>
          )}
        </>
      )}

      {detailEvent && (
        <GoalEventDetailSheet
          event={detailEvent}
          accountName={id => accounts.find(account => account.id === id)?.name}
          onClose={() => setDetailEvent(null)}
          onAdjust={occurrence => { setDetailEvent(null); setOverrideItem(occurrence); }}
          onEditGoal={() => {
            const goal = financialGoals.find(item => item.id === detailEvent.goalId);
            setDetailEvent(null);
            if (goal) openForm(goal);
          }}
        />
      )}

      {overrideItem && (
        <RecurringOverrideModal occurrence={overrideItem} accounts={accounts}
          recurringTransactionOverrides={recurringTransactionOverrides}
          onClose={() => setOverrideItem(null)} onSave={saveRecurringOverride} onDelete={deleteRecurringOverride}
          preview={draft => projectionImpact(projectGoals(), projectGoals(withOverride(
            recurringTransactionOverrides, overrideItem.sourceId, overrideItem.originalDate, draft,
          )))}
        />
      )}

      {isFormOpen && (
        <GoalScenarioModal
          onClose={() => setFormOpen(false)}
          onSave={saveFinancialGoal}
          goalToEdit={editingGoal}
          financialGoals={financialGoals}
          parentId={parentForNew}
          initialDate={dateForNew}
          initialAccountId={accountForNew}
          accounts={accounts}
          bills={billsAndPayments}
          recurringTransactions={recurringTransactions}
          invoices={invoices}
        />
      )}

      <ConfirmDialog
        isOpen={!!deletingGoal}
        onClose={() => setDeletingGoal(null)}
        onConfirm={() => {
          if (deletingGoal) deleteFinancialGoal(deletingGoal.id);
          setDeletingGoal(null);
        }}
        title={`Delete ${deletingGoal?.name ?? 'this goal'}?`}
        message={deletingItems ? `This also deletes the ${deletingItems} ${deletingItems === 1 ? 'item' : 'items'} inside it.` : "You can't undo this."}
        confirmLabel="Delete goal"
        isDestructive
      />

      {contributingGoal && progress?.has(contributingGoal.id) && (
        <GoalContributionDialog
          key={contributingGoal.id}
          goal={contributingGoal}
          progress={progress.get(contributingGoal.id)!}
          candidates={candidates}
          onSave={saveFinancialGoal}
          onClose={() => setContributingGoalId(null)}
        />
      )}
    </div>
  );
};

export default Goals;
