import GoalContributionDialog from '../components/GoalContributionDialog';
import { availableGoalReceipts, goalContributionLedger, reconcileGoalProgress } from '../utils/goalContributions';
import RecurringOverrideModal from '../components/RecurringOverrideModal';
import { withOverride } from '../utils/occurrenceOverrides';
import type { Occurrence } from '../utils/scheduleModel';
import { toast } from 'sonner';
import React, { useCallback, useMemo, useState } from 'react';
import { useLocalDate } from '../hooks/useLocalDay';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { FinancialGoal } from '../types';
import { convertToMain, getMainCurrency } from '../utils';
import { sortAccountsByType } from '../utils/accountsModel';
import { GoalEventDetailSheet } from '../components/EventDetailSheet';
import GoalCard, { progressAccentColor } from '../components/GoalCard';
import GoalOptimizerPanel from '../components/GoalOptimizerPanel';
import GoalScenarioModal from '../components/GoalScenarioModal';
import GoalTable from '../components/GoalTable';
import PageHeader, { type PageStat } from '../components/PageHeader';
import { AmountInput } from '../components/ui/Fields';
import { Button, IconButton } from '../components/ui/Actions';
import { Badge } from '../components/ui/Display';
import { Amount } from '../components/ui/Money';
import { ConfirmDialog, Dialog } from '../components/ui/Overlays';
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
import { iso, parseAmountInput } from '../utils/scheduleModel';
import {
  GOAL_PRIORITY_LABELS,
  accountCoverage,
  completionChanges,
  goalTree,
  isGoalDone,
  isVirtualReserveGoal,
  monthlyNeed,
  monthlyTargetGroups,
  moveGoal,
  reallocateGoalReserve,
  reconcileAccountReserves,
  releaseGoalReserve,
  summaryRings,
  type GoalNode,
} from '../utils/goalsModel';

const VIEWS = [{ id: 'cards', label: 'Cards' }, { id: 'table', label: 'Table' }];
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
  const { financialGoals, goalOrder, setGoalOrder, saveFinancialGoal, deleteFinancialGoal } = useGoalsContext();
  const { accounts } = useAccountsContext();
  const { preferences, setPreferences } = usePreferencesContext();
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
  const [deletingGoal, setDeletingGoal] = useState<FinancialGoal | null>(null);
  const [contributingGoalId, setContributingGoalId] = useState<string | null>(null);
  const contributingGoal = financialGoals.find(goal => goal.id === contributingGoalId);
  const [view, setView] = useState('cards');
  const [schedule, setSchedule] = useState<'account' | 'month'>('account');
  const [accountFilter, setAccountFilter] = useState(ALL);
  const [isReordering, setReordering] = useState(false);
  const [reallocatingFromId, setReallocatingFromId] = useState<string | null>(null);
  const [reallocatingToId, setReallocatingToId] = useState<string>('');
  const [reallocatingAmount, setReallocatingAmount] = useState<string>('');

  const today = useLocalDate();
  const sensors = useSensors(useSensor(PointerSensor), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const { expenseCategories } = useCategoryContext();

  const projectGoals = useCallback((overrides = recurringTransactionOverrides) => {
    const selected = defaultForecastAccounts(accounts);
    return forecastFromData(
      { accounts, transactions, recurring: recurringTransactions, overrides, categories: expenseCategories,
        invoices, bills: mergeWarrantTaxBills(billsAndPayments, warrants, selected, accounts), loanPaymentOverrides },
      selected, financialGoals, activeGoalIds, today, horizonEnd('1Y', today), convertToMain, NO_ASSUMPTIONS,
      { goalOrder, globalCushion: preferences?.safeToSpendCushion ?? 0, cushionPolicy: preferences?.goalReserveCushionPolicy },
    );
  }, [accounts, transactions, recurringTransactions, recurringTransactionOverrides, expenseCategories, invoices, billsAndPayments, warrants, loanPaymentOverrides, financialGoals, activeGoalIds, today, goalOrder, preferences?.safeToSpendCushion, preferences?.goalReserveCushionPolicy]);
  const goalProjection = useMemo(() => projectGoals(), [projectGoals]);
  const contributionLedger = useMemo(() => (contributingGoalId || financialGoals.some(goal => goal.bookedContributions?.length))
    ? goalContributionLedger(accounts, transactions, [...billsAndPayments, ...warrants.flatMap(warrant => warrant.taxPayments ?? [])], invoices, goalProjection.goalReceiptClaims)
    : null, [accounts, transactions, billsAndPayments, warrants, invoices, financialGoals, contributingGoalId, goalProjection]);
  const progress = useMemo(() => contributionLedger ? reconcileGoalProgress(financialGoals, contributionLedger, iso(today)) : null,
    [contributionLedger, financialGoals, today]);
  const displayGoals = useMemo(() => progress ? financialGoals.map(goal => goal.bookedContributions?.length
    ? { ...goal, currentAmount: progress.get(goal.id)!.total } : goal) : financialGoals, [progress, financialGoals]);
  const candidates = useMemo(() => contributingGoal && contributionLedger
    ? availableGoalReceipts(contributingGoal, financialGoals, contributionLedger, iso(today)) : [],
    [contributingGoal, financialGoals, contributionLedger, today]);
  const visibleGoals = useMemo(
    () => displayGoals.filter(goal => accountFilter === ALL || !goal.paymentAccountId || goal.paymentAccountId === accountFilter),
    [displayGoals, accountFilter]
  );
  const tree = useMemo(() => goalTree(visibleGoals, goalOrder || []), [visibleGoals, goalOrder]);
  const rings = useMemo(() => summaryRings(visibleGoals, convertToMain), [visibleGoals]);
  const savings = rings[0];
  const need = useMemo(() => monthlyNeed(visibleGoals, today, convertToMain), [visibleGoals, today]);
  const coverageWarnings = useMemo(() => {
    const todayBalances: Record<string, number> = {};
    for (const acc of accounts) todayBalances[acc.id] = convertToMain(acc.balance, acc.currency);
    return accountCoverage(visibleGoals, goalProjection.days, todayBalances, convertToMain);
  }, [visibleGoals, accounts, goalProjection.days]);
  const reserveSummary = useMemo(() => {
    const todayBalances: Record<string, number> = {};
    for (const acc of accounts) todayBalances[acc.id] = convertToMain(acc.balance, acc.currency);
    return reconcileAccountReserves({
      goals: displayGoals,
      activeGoalIds,
      accounts,
      todayBalances,
      convert: convertToMain,
      goalOrder,
      globalCushion: preferences.safeToSpendCushion ?? 0,
      cushionPolicy: preferences.goalReserveCushionPolicy ?? 'stack',
      transactions,
      todayStr: iso(today),
    });
  }, [accounts, displayGoals, activeGoalIds, goalOrder, preferences.safeToSpendCushion, preferences.goalReserveCushionPolicy, transactions, today]);

  const contributingExpenseCandidates = useMemo(() => {
    if (!contributingGoal) return [];
    const todayStr = iso(today);
    const linked = new Set(contributingGoal.expenseTransactionIds ?? []);
    return transactions
      .filter(tx => !linked.has(tx.id) && tx.type === 'expense' && tx.amount < 0 && !tx.transferId && !tx.isBalanceAdjustment && !tx.isMarketAdjustment && !tx.isSplitParent && !tx.isReversed && tx.date.slice(0, 10) <= todayStr && tx.currency === contributingGoal.currency)
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 20);
  }, [contributingGoal, transactions, today]);
  const contributingLinkedExpenses = useMemo(() => {
    if (!contributingGoal?.expenseTransactionIds?.length) return [];
    const wanted = new Set(contributingGoal.expenseTransactionIds);
    return transactions.filter(tx => wanted.has(tx.id));
  }, [contributingGoal, transactions]);
  const targets = useMemo(() => {
    const nameOf = (id?: string) => accounts.find(account => account.id === id)?.name ?? '';
    return monthlyTargetGroups(displayGoals, activeGoalIds, nameOf, today, convertToMain, schedule, 12, recurringTransactionOverrides, accountFilter === ALL ? undefined : accountFilter);
  }, [displayGoals, activeGoalIds, accounts, today, schedule, recurringTransactionOverrides, accountFilter]);

  const shares = useMemo(() => {
    const leaves = (node: GoalNode) => (node.goal.isBucket ? node.children : [node.goal]);
    return tree
      .map(node => ({ id: node.goal.id, name: node.goal.name, saved: leaves(node).filter(goal => !isGoalDone(goal) && goalCategoryOf(goal) === 'savings').reduce((sum, goal) => sum + convertToMain(goal.currentAmount, goal.currency), 0) }))
      .filter(share => share.saved > 0);
  }, [tree]);
  const ringData = useMemo(
    () =>
      goalViews(visibleGoals, convertToMain)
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
    [visibleGoals]
  );
  const sharesTotal = shares.reduce((sum, share) => sum + share.saved, 0);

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
    const disabled = isIncluded(goal);
    related.forEach(item => saveFinancialGoal({ ...item, disabled }));
    const ids = related.map(item => item.id);
    setActiveGoalIds(prev => (disabled ? prev.filter(id => !ids.includes(id)) : [...new Set([...prev, ...ids])]));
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

  const openForm = (goal?: FinancialGoal, parentId?: string) => {
    setEditingGoal(goal ? financialGoals.find(item => item.id === goal.id) ?? null : null);
    setParentForNew(parentId);
    setFormOpen(true);
  };

  const duplicate = (goal: FinancialGoal) => {
    const source = financialGoals.find(item => item.id === goal.id);
    if (!source) return;
    const { id: _id, bookedContributions: _links, ...rest } = source;
    saveFinancialGoal({ ...rest, name: `${goal.name} (Copy)` });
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
      <PageHeader title="Goals" stats={pageStats} actions={<Button icon="add-01" onPress={() => openForm()}>New goal</Button>} />

      {financialGoals.length === 0 ? (
        <EmptyState icon="target-01" title="No goals yet" description="Set a number and a date, and Crystal works out the monthly amount." actionLabel="New goal" onAction={() => openForm()} />
      ) : (
        <>
          <section aria-label="Goals summary" className="surface-card rounded-[var(--radius-xl)] p-6 max-md:p-5">
            <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3">
              {ringData.length > 0 && (
                <div className="mx-auto shrink-0 sm:mx-0" style={{ width: 250 }}>
                  <RingChart
                    data={ringData}
                    endAngle={Math.PI / 2}
                    size={250}
                    startAngle={-Math.PI}
                  >
                    <RingGrid />
                    {ringData.map((item, index) => (
                      <Ring index={index} key={item.label} />
                    ))}
                    <RingLabels colorByRing />
                    <RingCenter defaultLabel="Activity" />
                  </RingChart>
                </div>
              )}
              <div className="min-w-[180px] flex-1">
                <p className="type-label text-muted">Saved towards your goals</p>
                <p className="type-figure-hero text-ink"><Amount value={savings.saved} currency={getMainCurrency()} countUp /></p>
              </div>
              {rings.slice(1).filter(ring => ring.count > 0).map(ring => (
                <div key={ring.category}>
                  <p className="type-label text-muted">{ring.label} goals</p>
                  <p className="type-figure-lg text-ink"><Amount value={ring.saved} currency={getMainCurrency()} /> <span className="type-body text-muted">of <Amount value={ring.target} currency={getMainCurrency()} /></span></p>
                </div>
              ))}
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

          {(reserveSummary.byGoal.size > 0 || reserveSummary.cushionOverlap.globalCushion > 0 || displayGoals.some(g => isVirtualReserveGoal(g) && !g.completed)) && (
            <section aria-label="Sinking funds and virtual reserves" className="surface-card rounded-[var(--radius-xl)] border border-line p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="type-card-title text-ink font-semibold">Sinking funds &amp; virtual reserves</h2>
                  <p className="type-caption text-muted mt-0.5">
                    Virtual reserves reduce discretionary cash without moving actual bank balances.
                  </p>
                </div>
                <SegmentedControl
                  items={[
                    { id: 'stack', label: 'Stack with cushion' },
                    { id: 'overlap', label: 'Deduplicate emergency overlap' },
                  ]}
                  activeId={preferences.goalReserveCushionPolicy ?? 'stack'}
                  onChange={policy => setPreferences(prev => ({ ...prev, goalReserveCushionPolicy: policy as 'stack' | 'overlap' }))}
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-line/60 bg-inset/70 p-3.5">
                  <span className="type-caption block text-[11px] font-semibold uppercase tracking-wider text-muted">Allocated virtual reserves</span>
                  <span className="type-figure-lg mt-0.5 block text-ink"><Amount value={reserveSummary.totalAllocated} currency={getMainCurrency()} /></span>
                </div>
                <div className="rounded-xl border border-line/60 bg-inset/70 p-3.5">
                  <span className="type-caption block text-[11px] font-semibold uppercase tracking-wider text-muted">Discretionary cash after reserves</span>
                  <span className="type-figure-lg mt-0.5 block text-ink"><Amount value={reserveSummary.totalDiscretionary} currency={getMainCurrency()} /></span>
                </div>
                <div className="rounded-xl border border-line/60 bg-inset/70 p-3.5">
                  <span className="type-caption block text-[11px] font-semibold uppercase tracking-wider text-muted">Protected total (with cushion)</span>
                  <span className="type-figure-lg mt-0.5 block text-ink"><Amount value={reserveSummary.cushionOverlap.effectiveProtectedCash} currency={getMainCurrency()} /></span>
                  {reserveSummary.cushionOverlap.overlapAmount > 0.005 && (
                    <span className="type-caption text-muted">Avoided {reserveSummary.cushionOverlap.overlapAmount.toFixed(2)} emergency overlap</span>
                  )}
                </div>
              </div>

              {reserveSummary.underfundedGoals.length > 0 && (
                <div className="rounded-[var(--radius-md)] border border-amber/40 bg-amber-soft p-3">
                  <p className="type-label text-attention-text">Reserve over-allocation detected</p>
                  <p className="type-caption text-ink mt-1">
                    Competing reserves exceed account cash by <Amount value={reserveSummary.totalOverAllocated} currency={getMainCurrency()} />. Higher-priority goals stay funded first.
                  </p>
                </div>
              )}

              {reserveSummary.byGoal.size > 0 && (
                <ul className="divide-y divide-line">
                  {[...reserveSummary.byGoal.values()].map(alloc => {
                    const accName = accounts.find(a => a.id === alloc.accountId)?.name ?? 'Cash account';
                    const sourceGoal = financialGoals.find(g => g.id === alloc.goalId);
                    return (
                      <li key={alloc.goalId} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="type-body-strong text-ink">{alloc.goalName}</span>
                            <Badge tone="neutral">{GOAL_PRIORITY_LABELS[alloc.priority]}</Badge>
                            {alloc.shortfall > 0.005 && <Badge tone="attention">Short <Amount value={alloc.shortfall} currency={getMainCurrency()} /></Badge>}
                          </div>
                          <p className="type-caption text-muted">
                            Held virtually in {accName} · <Amount value={alloc.allocated} currency={getMainCurrency()} /> allocated
                          </p>
                        </div>
                        {sourceGoal && (
                          <div className="flex shrink-0 items-center gap-1.5">
                            <Button
                              size="sm"
                              variant="ghost"
                              onPress={() => {
                                saveFinancialGoal(releaseGoalReserve(sourceGoal));
                                toast.success(`Released reserve for ${sourceGoal.name}`);
                              }}
                            >
                              Release
                            </Button>
                            {financialGoals.filter(g => !g.isBucket && g.id !== sourceGoal.id).length > 0 && (
                              <Button
                                size="sm"
                                variant="secondary"
                                onPress={() => {
                                  const other = financialGoals.find(g => !g.isBucket && g.id !== sourceGoal.id);
                                  setReallocatingFromId(sourceGoal.id);
                                  setReallocatingToId(other?.id ?? '');
                                  setReallocatingAmount(String(sourceGoal.currentAmount ?? 0));
                                }}
                              >
                                Reallocate
                              </Button>
                            )}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          )}

          <div className="flex flex-wrap items-end justify-between gap-3">
            <Select className="w-56 max-sm:w-full" label="Show goals for" options={accountOptions} value={accountFilter} onChange={setAccountFilter} />
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="ghost" onPress={toggleAll}>{allIncluded ? 'Take all out of forecast' : 'Include all in forecast'}</Button>
              {view === 'cards' && <Button variant={isReordering ? 'primary' : 'secondary'} icon="arrow-up-down" onPress={() => setReordering(on => !on)}>{isReordering ? 'Done' : 'Reorder'}</Button>}
              <SegmentedControl items={VIEWS} activeId={view} onChange={setView} />
            </div>
          </div>

          {view === 'table' ? (
            <GoalTable goals={visibleGoals} accounts={accounts} today={today} onEdit={openForm} onShowForecast={showGoalForecast} onContribute={goal => setContributingGoalId(goal.id)} onDelete={setDeletingGoal} onToggleComplete={toggleComplete} />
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
                          priorityRank={index + 1}
                          reserveAllocation={reserveSummary.byGoal.get(node.goal.id)}
                          onToggleIncluded={toggleIncluded}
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
            <EmptyState icon="target-01" title="No goals for this account" description="Choose all accounts to see the rest." />
          )}

          <GoalOptimizerPanel
            goals={displayGoals}
            activeGoalIds={activeGoalIds}
            accounts={accounts}
            days={goalProjection.days}
            today={today}
            globalCushion={preferences.safeToSpendCushion ?? 0}
            reserveSummary={reserveSummary}
            goalOrder={goalOrder || []}
            convert={convertToMain}
            onApplyGoalChange={saveFinancialGoal}
          />

          <section aria-label="Monthly targets" className="surface-card rounded-[var(--radius-xl)] p-6 max-md:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-line/60">
              <div>
                <h2 className="type-card-title text-ink font-semibold">What your goals ask for</h2>
                <p className="type-caption text-muted mt-0.5">
                  12-month forward commitment schedule for goals included in your forecast.
                </p>
              </div>
              <div className="flex items-center gap-3">
                <SegmentedControl items={SCHEDULES} activeId={schedule} onChange={id => setSchedule(id as 'account' | 'month')} />
              </div>
            </div>

            {targets.length > 0 ? (
              <div className="mt-5 space-y-6">
                {/* Visual Summary Metric Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="rounded-xl bg-inset/70 border border-line/60 p-3.5">
                    <span className="type-caption block text-muted text-[11px] font-semibold uppercase tracking-wider">
                      12-Month Total Planned
                    </span>
                    <span className="type-figure-lg block text-ink mt-0.5">
                      <Amount
                        value={targets.reduce((sum, g) => sum + g.items.reduce((s, i) => s + i.savings + i.expense - i.income, 0), 0)}
                        currency={getMainCurrency()}
                      />
                    </span>
                  </div>
                  <div className="rounded-xl bg-inset/70 border border-line/60 p-3.5">
                    <span className="type-caption block text-muted text-[11px] font-semibold uppercase tracking-wider">
                      Monthly Average
                    </span>
                    <span className="type-figure-lg block text-ink mt-0.5">
                      <Amount
                        value={targets.reduce((sum, g) => sum + g.items.reduce((s, i) => s + i.savings + i.expense - i.income, 0), 0) / 12}
                        currency={getMainCurrency()}
                      />
                    </span>
                  </div>
                  <div className="rounded-xl bg-inset/70 border border-line/60 p-3.5">
                    <span className="type-caption block text-muted text-[11px] font-semibold uppercase tracking-wider">
                      {schedule === 'account' ? 'Contributing Accounts' : 'Scheduled Periods'}
                    </span>
                    <span className="type-figure-lg block text-ink mt-0.5">
                      {targets.length} {schedule === 'account' ? (targets.length === 1 ? 'account' : 'accounts') : 'months'}
                    </span>
                  </div>
                </div>

                {/* Original Clean 2-Column Schedule Breakdown */}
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
                                    <Amount value={item.savings} currency={getMainCurrency()} />
                                  </span>
                                </span>
                              )}
                              {item.expense > 0 && (
                                <span className="type-caption text-muted">
                                  Spending{' '}
                                  <span className="type-figure-row whitespace-nowrap text-ink">
                                    <Amount value={item.expense} currency={getMainCurrency()} />
                                  </span>
                                </span>
                              )}
                              {item.income > 0 && (
                                <span className="type-caption text-muted">
                                  Income{' '}
                                  <span className="type-figure-row whitespace-nowrap text-ink">
                                    <Amount value={item.income} currency={getMainCurrency()} />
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
              </div>
            ) : (
              <p className="type-body mt-3 text-muted">Nothing is due in the next twelve months.</p>
            )}
          </section>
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
          expenseCandidates={contributingExpenseCandidates}
          linkedExpenses={contributingLinkedExpenses}
          onSave={saveFinancialGoal}
          onClose={() => setContributingGoalId(null)}
        />
      )}

      {reallocatingFromId && (() => {
        const fromGoal = financialGoals.find(g => g.id === reallocatingFromId);
        const targetGoals = financialGoals.filter(g => !g.isBucket && g.id !== reallocatingFromId);
        if (!fromGoal || !targetGoals.length) return null;
        return (
          <Dialog
            isOpen
            onClose={() => setReallocatingFromId(null)}
            title={`Reallocate reserve from ${fromGoal.name}`}
            footer={
              <div className="flex justify-end gap-2">
                <Button variant="ghost" onPress={() => setReallocatingFromId(null)}>Cancel</Button>
                <Button onPress={() => {
                  const toGoal = financialGoals.find(g => g.id === reallocatingToId);
                  const amount = parseAmountInput(reallocatingAmount);
                  if (!toGoal || !(amount > 0)) { toast.error('Choose a target goal and positive amount.'); return; }
                  const moved = reallocateGoalReserve(fromGoal, toGoal, amount);
                  saveFinancialGoal(moved.from);
                  saveFinancialGoal(moved.to);
                  toast.success(`Moved ${moved.moved} from ${fromGoal.name} to ${toGoal.name} without altering bank balances.`);
                  setReallocatingFromId(null);
                }}>
                  Move reserve
                </Button>
              </div>
            }
          >
            <div className="space-y-4">
              <Select
                label="Destination goal"
                options={targetGoals.map(g => ({ id: g.id, label: g.name }))}
                value={reallocatingToId}
                onChange={setReallocatingToId}
              />
              <AmountInput label="Reserve amount to move" currency={fromGoal.currency} value={reallocatingAmount} onChange={setReallocatingAmount} />
            </div>
          </Dialog>
        );
      })()}
    </div>
  );
};

export default Goals;
