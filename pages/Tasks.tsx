import { useLocalDate } from '../hooks/useLocalDay';
import { useIsMobile } from '../hooks/useIsMobile';
import React, { useMemo, useState } from 'react';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { toast } from 'sonner';
import type { EnableBankingConnection, Page, RecurringWorkflowTemplateId, Task, TaskStatus } from '../types';
import PageHeader, { type PageStat } from '../components/PageHeader';
import TaskItem from '../components/TaskItem';
import TaskModal from '../components/TaskModal';
import TaskKanbanBoard from '../components/TaskKanbanBoard';
import TasksHeatmap from '../components/TasksHeatmap';
import { Button } from '../components/ui/Actions';
import { Badge } from '../components/ui/Display';
import { Switch } from '../components/ui/Fields';
import { Amount } from '../components/ui/Money';
import { ConfirmDialog } from '../components/ui/Overlays';
import { Select } from '../components/ui/Pickers';
import SegmentedControl from '../components/ui/SegmentedControl';
import { EmptyState } from '../components/ui/States';
import Icon from '../components/ui/Icon';
import {
  useAccountSelector,
  useInvoicesContext,
  usePreferencesContext,
  useTransactionSelector,
  useWarrantSelector,
} from '../contexts/DomainProviders';
import {
  useBudgetsContext,
  useCategoryContext,
  useGoalsContext,
  useScheduleContext,
} from '../contexts/FinancialDataContext';
import { useInsightsView } from '../contexts/InsightsViewContext';
import { getMainCurrency } from '../utils';
import {
  WORKFLOW_TEMPLATES,
  buildFollowUpTaskFromIssue,
  completeWorkflowCycle,
  detectFinancialActionIssues,
  partitionActionIssues,
  resolveWorkflowConfigs,
  type FinancialActionCategory,
  type FinancialActionIssue,
  type FinancialActionSeverity,
} from '../utils/financialActionCenter';
import { NO_ASSUMPTIONS, forecastFromData, forecastScopeAccounts, rangeEnd } from '../utils/forecastModel';
import { addDays, iso, makeConverter } from '../utils/scheduleModel';
import { placeTask, sortTasks, statusAfterTick, taskStats, taskDueSoon, type TaskSort } from '../utils/tasksModel';

interface TasksProps {
  tasks: Task[];
  saveTask: (task: Omit<Task, 'id'> & { id?: string }) => void;
  deleteTask: (id: string) => void;
  taskOrder: string[];
  setTaskOrder: React.Dispatch<React.SetStateAction<string[]>>;
  setCurrentPage?: (page: Page) => void;
  enableBankingConnections?: EnableBankingConnection[];
}

type Filter = 'all' | TaskStatus | 'dueSoon';
type IssueBucket = 'active' | 'snoozed' | 'dismissed';

const STATUSES: TaskStatus[] = ['To Do', 'In Progress', 'Done'];
const VIEWS = [{ id: 'board', label: 'Board' }, { id: 'list', label: 'List' }];
const FILTERS = [
  { id: 'all', label: 'All' },
  ...STATUSES.map(id => ({ id, label: id })),
  { id: 'dueSoon', label: 'Due in 7d' },
];
const SORTS = [{ id: 'priority', label: 'Priority' }, { id: 'due', label: 'Due date' }, { id: 'manual', label: 'Your order' }];

const SEVERITY_TONE: Record<FinancialActionSeverity, 'negative' | 'tomato' | 'attention' | 'neutral'> = {
  critical: 'negative',
  high: 'tomato',
  medium: 'attention',
  low: 'neutral',
};

const CATEGORY_LABELS: Record<FinancialActionCategory, string> = {
  shortage: 'Liquidity shortage',
  'missing-account': 'Missing account',
  'overdue-payment': 'Payment / bill',
  tax: 'Tax obligation',
  'loan-discrepancy': 'Debt contract',
  'estimate-overrun': 'Spending allowance',
  'budget-warning': 'Budget (info)',
  'goal-underfunding': 'Goal funding',
  subscription: 'Subscription',
  'stale-data': 'Sync / coverage',
};

const SortableTask: React.FC<{ task: Task; canDrag: boolean; row: (handle?: React.ReactNode) => React.ReactNode }> = ({ task, canDrag, row }) => {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: task.id, disabled: !canDrag });
  const handle = canDrag ? (
    <span {...attributes} {...listeners} aria-label={`Move ${task.title}`} className="flex size-11 shrink-0 cursor-grab touch-none items-center justify-center text-muted">
      ⠿
    </span>
  ) : undefined;
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.5 : 1 }}>
      {row(handle)}
    </li>
  );
};

/** Contextual Financial Action Center, recurring planning workflows, and manual task board (`P7-01`, `P7-02`). */
const Tasks: React.FC<TasksProps> = ({
  tasks,
  saveTask,
  deleteTask,
  taskOrder,
  setTaskOrder,
  setCurrentPage,
  enableBankingConnections = [],
}) => {
  const isPhone = useIsMobile();
  const [isFormOpen, setFormOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [sort, setSort] = useState<TaskSort>('priority');
  const [filter, setFilter] = useState<Filter>('all');
  const [view, setView] = useState('board');
  const [listQuickTitle, setListQuickTitle] = useState('');
  const [issueBucket, setIssueBucket] = useState<IssueBucket>('active');

  const accounts = useAccountSelector(a => a);
  const transactions = useTransactionSelector(t => t);
  const warrants = useWarrantSelector(w => w);
  const { expenseCategories } = useCategoryContext();
  const { budgets } = useBudgetsContext();
  const { financialGoals, goalOrder } = useGoalsContext();
  const {
    recurringTransactions,
    recurringTransactionOverrides,
    billsAndPayments,
    loanPaymentOverrides,
  } = useScheduleContext();
  const { invoices } = useInvoicesContext();
  const { activeGoalIds } = useInsightsView();
  const { preferences, setPreferences } = usePreferencesContext();

  const today = useLocalDate();
  const todayStr = iso(today);
  const mainCurrency = getMainCurrency();
  const convert = useMemo(() => makeConverter(mainCurrency, preferences.conversionRates), [mainCurrency, preferences.conversionRates]);

  const scopeAccounts = useMemo(() => forecastScopeAccounts(accounts), [accounts]);
  const forecastEndDate = useMemo(() => rangeEnd('90', today), [today]);
  const globalCushion = preferences.safeToSpendCushion ?? 0;
  const activeGoalSet = useMemo(() => new Set(activeGoalIds), [activeGoalIds]);

  const projection = useMemo(
    () => forecastFromData(
      {
        recurring: recurringTransactions,
        overrides: recurringTransactionOverrides,
        bills: billsAndPayments,
        invoices,
        categories: expenseCategories,
        accounts,
        transactions,
        loanPaymentOverrides,
      },
      scopeAccounts,
      financialGoals,
      activeGoalIds,
      today,
      forecastEndDate,
      convert,
      NO_ASSUMPTIONS,
      {
        goalOrder,
        globalCushion,
      },
    ),
    [
      recurringTransactions,
      recurringTransactionOverrides,
      billsAndPayments,
      invoices,
      expenseCategories,
      accounts,
      transactions,
      loanPaymentOverrides,
      scopeAccounts,
      financialGoals,
      activeGoalIds,
      today,
      forecastEndDate,
      convert,
      goalOrder,
      globalCushion,
    ],
  );

  const actionPrefs = useMemo(
    () => ({
      conversionRates: preferences.conversionRates,
      safeToSpendCushion: preferences.safeToSpendCushion,
      debtPlan: preferences.debtPlan,
    }),
    [preferences.conversionRates, preferences.safeToSpendCushion, preferences.debtPlan],
  );

  const detectedIssues = useMemo(
    () => detectFinancialActionIssues({
      accounts,
      transactions,
      recurringTransactions,
      recurringTransactionOverrides,
      billsAndPayments,
      invoices,
      warrants,
      budgets,
      financialGoals,
      activeGoalIds: activeGoalSet,
      expenseCategories,
      enableBankingConnections,
      loanPaymentOverrides,
      projection,
      preferences: actionPrefs,
      today,
    }),
    [
      accounts,
      transactions,
      recurringTransactions,
      recurringTransactionOverrides,
      billsAndPayments,
      invoices,
      warrants,
      budgets,
      financialGoals,
      activeGoalSet,
      expenseCategories,
      enableBankingConnections,
      loanPaymentOverrides,
      projection,
      actionPrefs,
      today,
    ],
  );

  const partitioned = useMemo(
    () => partitionActionIssues({
      issues: detectedIssues,
      dismissals: preferences.actionIssueDismissals,
      snoozes: preferences.actionIssueSnoozes,
      today,
    }),
    [detectedIssues, preferences.actionIssueDismissals, preferences.actionIssueSnoozes, today],
  );

  const shownIssues = partitioned[issueBucket];
  const criticalCount = partitioned.active.filter(i => i.severity === 'critical').length;
  const linkedIssueKeys = useMemo(() => new Set(tasks.map(t => t.sourceIssueKey).filter((k): k is string => !!k)), [tasks]);

  const workflows = useMemo(
    () => resolveWorkflowConfigs(preferences.recurringWorkflows, today),
    [preferences.recurringWorkflows, today],
  );
  const workflowHistory = preferences.workflowCompletionHistory ?? [];
  const showAmountsInAlerts = preferences.actionNotificationShowAmounts ?? false;

  const stats = useMemo(() => taskStats(tasks, today), [tasks, today]);
  const sorted = useMemo(() => sortTasks(tasks, sort, taskOrder), [tasks, sort, taskOrder]);

  const shown = useMemo(() => {
    if (filter === 'all') return sorted;
    if (filter === 'dueSoon') return sorted.filter(task => taskDueSoon(task, today));
    return sorted.filter(task => task.status === filter);
  }, [sorted, filter, today]);

  const sensors = useSensors(useSensor(PointerSensor), useSensor(KeyboardSensor, { coordinateGetter: undefined }));

  const openForm = (task?: Task) => {
    setEditingTask(task ?? null);
    setFormOpen(true);
  };

  const tick = (task: Task) => saveTask({ ...task, status: statusAfterTick(task) });
  const move = (task: Task, status: TaskStatus) => saveTask({ ...task, status });

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const allSortedIds = sorted.map(task => task.id);
    const reordered = placeTask(allSortedIds, String(active.id), String(over.id));
    setTaskOrder([...reordered, ...(taskOrder || []).filter(id => !allSortedIds.includes(id))]);
    if (sort !== 'manual') setSort('manual');
  };

  const handleCommitMove = (taskId: string, targetStatus: TaskStatus, newOrderedIds: string[]) => {
    const task = tasks.find(t => t.id === taskId);
    if (task && task.status !== targetStatus) {
      saveTask({ ...task, status: targetStatus });
    }
    const movedIds = new Set(newOrderedIds);
    const remaining = sorted.map(t => t.id).filter(id => !movedIds.has(id));
    const extras = (taskOrder || []).filter(id => !movedIds.has(id) && !remaining.includes(id));
    setTaskOrder([...newOrderedIds, ...remaining, ...extras]);
    if (sort !== 'manual') setSort('manual');
  };

  const handleQuickAdd = (title: string, status: TaskStatus = 'To Do') => {
    saveTask({
      title: title.trim(),
      status,
      priority: 'Medium',
    });
  };

  const dismissIssue = (issueKey: string) => {
    const previous = preferences.actionIssueDismissals?.[issueKey];
    setPreferences(prev => ({
      ...prev,
      actionIssueDismissals: { ...(prev.actionIssueDismissals ?? {}), [issueKey]: new Date().toISOString() },
    }));
    toast('Issue dismissed', {
      action: {
        label: 'Undo',
        onClick: () => setPreferences(prev => {
          const nextDismissals = { ...(prev.actionIssueDismissals ?? {}) };
          if (previous !== undefined) nextDismissals[issueKey] = previous;
          else delete nextDismissals[issueKey];
          return { ...prev, actionIssueDismissals: nextDismissals };
        }),
      },
    });
  };

  const snoozeIssue = (issueKey: string, days = 7) => {
    const previous = preferences.actionIssueSnoozes?.[issueKey];
    const wake = iso(addDays(today, days));
    setPreferences(prev => ({
      ...prev,
      actionIssueSnoozes: { ...(prev.actionIssueSnoozes ?? {}), [issueKey]: wake },
    }));
    toast(`Issue snoozed for ${days} days`, {
      action: {
        label: 'Undo',
        onClick: () => setPreferences(prev => {
          const nextSnoozes = { ...(prev.actionIssueSnoozes ?? {}) };
          if (previous !== undefined) nextSnoozes[issueKey] = previous;
          else delete nextSnoozes[issueKey];
          return { ...prev, actionIssueSnoozes: nextSnoozes };
        }),
      },
    });
  };

  const restoreIssue = (issueKey: string) => {
    setPreferences(prev => {
      const nextDismissals = { ...(prev.actionIssueDismissals ?? {}) };
      const nextSnoozes = { ...(prev.actionIssueSnoozes ?? {}) };
      delete nextDismissals[issueKey];
      delete nextSnoozes[issueKey];
      return {
        ...prev,
        actionIssueDismissals: nextDismissals,
        actionIssueSnoozes: nextSnoozes,
      };
    });
  };

  const createFollowUpTask = (issue: FinancialActionIssue) => {
    if (linkedIssueKeys.has(issue.issueKey)) {
      toast.info('A reminder task for this issue already exists.');
      return;
    }
    saveTask(buildFollowUpTaskFromIssue(issue));
    toast.success('Created reminder task (underlying financial record remains open until settled).');
  };

  const toggleWorkflow = (id: RecurringWorkflowTemplateId, enabled: boolean) => {
    const next = workflows.map(w => (w.id === id ? { ...w, enabled } : w));
    setPreferences(prev => ({ ...prev, recurringWorkflows: next }));
  };

  const handleCompleteWorkflow = (id: RecurringWorkflowTemplateId) => {
    const result = completeWorkflowCycle({
      workflows,
      history: workflowHistory,
      workflowId: id,
      today,
    });
    if (result.wasDuplicate) {
      toast.info('Already checked off for this period.');
      return;
    }
    setPreferences(prev => ({
      ...prev,
      recurringWorkflows: result.workflows,
      workflowCompletionHistory: result.history,
    }));
    toast.success('Workflow check-in recorded and advanced to next cycle.');
  };

  const row = (task: Task, handle?: React.ReactNode) => (
    <TaskItem task={task} today={today} onEdit={openForm} onTick={tick} onMove={move} onDelete={setDeletingId} reorder={handle} />
  );

  const pageStats: PageStat[] = [
    {
      label: 'Action issues',
      icon: 'alert-02',
      value: partitioned.active.length,
      ...(criticalCount ? { badge: `${criticalCount} critical`, badgeTone: 'tomato' as const } : {}),
    },
    { label: 'Open tasks', icon: 'task-01', value: stats.open, ...(stats.pendingHigh ? { badge: `${stats.pendingHigh} high`, badgeTone: 'tomato' as const } : {}) },
    { label: 'Due in 7 days', icon: 'clock-01', value: stats.dueSoon, ...(stats.overdue ? { badge: `${stats.overdue} overdue`, badgeTone: 'butter' as const } : {}) },
    { label: 'Completed', icon: 'checkmark-circle-02', value: stats.rate, format: 'percent' },
  ];

  return (
    <div className="space-y-6 pb-8 max-md:space-y-4">
      <PageHeader
        title={isPhone ? 'Tasks' : 'Financial Action Center & Tasks'}
        subtitle="Source-linked exceptions resolve when the underlying condition clears; manual tasks never settle obligations."
        stats={pageStats}
        actions={<Button icon="add-01" onPress={() => openForm()}>New task</Button>}
      />

      {/* P7-01: Financial Action Center */}
      <section aria-label="Financial Action Center" className="surface-card rounded-[var(--radius-xl)] p-5 max-md:p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="type-card-title text-ink">Financial Action Center</h2>
            <p className="type-caption text-muted">
              Prioritized by impact, deadline, and blocking risk. Completing a task never marks a bill, invoice, or loan paid; derived issues resolve only when the source clears.
            </p>
          </div>
          <SegmentedControl
            items={[
              { id: 'active', label: `Active (${partitioned.active.length})` },
              { id: 'snoozed', label: `Snoozed (${partitioned.snoozed.length})` },
              { id: 'dismissed', label: `Dismissed (${partitioned.dismissed.length})` },
            ]}
            activeId={issueBucket}
            onChange={id => setIssueBucket(id as IssueBucket)}
            scrollable
          />
        </div>

        {shownIssues.length === 0 ? (
          <div className="mt-4 rounded-[var(--radius-lg)] border border-line/70 bg-inset/30 px-4 py-6 text-center">
            <p className="type-body-strong text-ink">
              {issueBucket === 'active'
                ? 'No active financial exceptions'
                : issueBucket === 'snoozed'
                  ? 'No snoozed exceptions'
                  : 'No dismissed exceptions'}
            </p>
            <p className="type-caption mt-1 text-muted">
              {issueBucket === 'active'
                ? 'Cash floors, overdue items, tax obligations, allowances, and sync health look clean.'
                : 'You can restore snoozed or dismissed exceptions here at any time.'}
            </p>
          </div>
        ) : (
          <ul className="mt-4 divide-y divide-line">
            {shownIssues.map(issue => {
              const hasTask = linkedIssueKeys.has(issue.issueKey);
              const wakeDate = preferences.actionIssueSnoozes?.[issue.issueKey];
              return (
                <li key={issue.issueKey} className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={SEVERITY_TONE[issue.severity]}>{issue.severity.toUpperCase()}</Badge>
                      <Badge tone="neutral">{CATEGORY_LABELS[issue.category]}</Badge>
                      {issue.dueDate && (
                        <span className={`type-caption ${issue.dueDate < todayStr ? 'font-semibold text-money-out' : 'text-muted'}`}>
                          Due {issue.dueDate}
                        </span>
                      )}
                      {issue.impactAmount > 0 && (
                        <Amount value={issue.impactAmount} currency={issue.currency} className="type-caption font-semibold text-ink" />
                      )}
                      {hasTask && <Badge tone="positive">Task linked</Badge>}
                      {issueBucket === 'snoozed' && wakeDate && <Badge tone="attention">Until {wakeDate}</Badge>}
                    </div>
                    <p className="type-body-strong text-ink">{issue.title}</p>
                    <p className="type-caption text-muted">{issue.detail}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {setCurrentPage && (
                      <Button size="sm" variant="secondary" onPress={() => setCurrentPage(issue.targetPage)}>
                        {issue.actionLabel}
                      </Button>
                    )}
                    {issueBucket === 'active' ? (
                      <>
                        <Button
                          size="sm"
                          variant="ghost"
                          isDisabled={hasTask}
                          onPress={() => createFollowUpTask(issue)}
                        >
                          {hasTask ? 'Task created' : 'Create task'}
                        </Button>
                        <Button size="sm" variant="ghost" onPress={() => snoozeIssue(issue.issueKey, 7)}>
                          Snooze 7d
                        </Button>
                        <Button size="sm" variant="ghost" onPress={() => dismissIssue(issue.issueKey)}>
                          Dismiss
                        </Button>
                      </>
                    ) : (
                      <Button size="sm" variant="ghost" onPress={() => restoreIssue(issue.issueKey)}>
                        Restore
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* P7-02: Recurring planning workflows & shared notification privacy */}
      <section aria-label="Recurring planning workflows" className="surface-card rounded-[var(--radius-xl)] p-5 max-md:p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="type-card-title text-ink">Recurring planning workflows</h2>
            <p className="type-caption text-muted">
              Optional review cadences with idempotent completion history. Never auto-posts transactions or injects budgets into forecasts.
            </p>
          </div>
          <Switch
            isSelected={showAmountsInAlerts}
            onChange={checked => setPreferences(prev => ({ ...prev, actionNotificationShowAmounts: checked }))}
          >
            Show amounts in local alerts
          </Switch>
        </div>
        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
          {workflows.map(wf => {
            const tpl = WORKFLOW_TEMPLATES.find(t => t.id === wf.id);
            const completionsForWf = workflowHistory.filter(h => h.workflowId === wf.id);
            const lastCompleted = completionsForWf[0]?.completedDate;
            return (
              <div key={wf.id} className="flex flex-col justify-between gap-3 rounded-[var(--radius-lg)] border border-line bg-inset/30 p-3.5">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="type-body-strong text-ink">{wf.title}</span>
                    <div className="flex items-center gap-1.5">
                      <Badge tone="neutral">{wf.cadence}</Badge>
                      <Badge tone={wf.enabled ? 'positive' : 'neutral'}>{wf.enabled ? 'Active' : 'Paused'}</Badge>
                    </div>
                  </div>
                  {tpl && <p className="type-caption text-muted">{tpl.description}</p>}
                  <p className="type-caption text-muted">
                    Next check-in: <span className="font-medium text-ink">{wf.nextDueDate}</span>
                    {completionsForWf.length > 0 && ` · Completed ${completionsForWf.length}× (last ${lastCompleted})`}
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/70 pt-2">
                  <Switch
                    isSelected={wf.enabled}
                    onChange={enabled => toggleWorkflow(wf.id, enabled)}
                  >
                    Enabled
                  </Switch>
                  <div className="flex flex-wrap items-center gap-2">
                    {setCurrentPage && (
                      <Button size="sm" variant="ghost" onPress={() => setCurrentPage(wf.targetPage)}>
                        {tpl?.actionLabel ?? 'Open'}
                      </Button>
                    )}
                    <Button size="sm" variant="secondary" onPress={() => handleCompleteWorkflow(wf.id)}>
                      Complete check-in
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Manual Tasks Board & List */}
      {tasks.length === 0 ? (
        <EmptyState icon="task-01" title="No manual tasks yet" description="Keep financial to-dos, tax deadlines and reminders in one place." actionLabel="New task" onAction={() => openForm()} />
      ) : (
        <>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-wrap items-end gap-3">
              <SegmentedControl items={FILTERS} activeId={filter} onChange={id => setFilter(id as Filter)} scrollable />
              <Select className="w-44 max-sm:w-full" label="Sort by" options={SORTS} value={sort} onChange={id => setSort(id as TaskSort)} />
            </div>
            <SegmentedControl items={VIEWS} activeId={view} onChange={setView} />
          </div>

          {view === 'board' ? (
            <TaskKanbanBoard
              tasks={shown}
              today={today}
              onEdit={openForm}
              onTick={tick}
              onMove={move}
              onDelete={setDeletingId}
              onQuickAdd={handleQuickAdd}
              onCommitMove={handleCommitMove}
            />
          ) : (
            <section aria-label="Tasks" className="surface-card rounded-[var(--radius-xl)] p-5 max-md:p-4">
              <div className="mb-4 flex items-center gap-2 rounded-xl bg-inset p-2 border border-line/70 focus-within:border-primary">
                <Icon name="add-01" size={16} className="text-muted ml-1" />
                <input
                  type="text"
                  value={listQuickTitle}
                  onChange={e => setListQuickTitle(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && listQuickTitle.trim()) {
                      e.preventDefault();
                      handleQuickAdd(listQuickTitle.trim(), 'To Do');
                      setListQuickTitle('');
                    }
                  }}
                  placeholder="Add a task to your plate... (Press Enter to save)"
                  enterKeyHint="done"
                  className="type-body flex-1 bg-transparent px-1 text-sm text-ink placeholder:text-muted focus:outline-hidden max-md:min-h-11 max-md:text-base"
                />
                {listQuickTitle.trim() && (
                  <Button
                    size="sm"
                    onPress={() => {
                      handleQuickAdd(listQuickTitle.trim(), 'To Do');
                      setListQuickTitle('');
                    }}
                  >
                    Add task
                  </Button>
                )}
              </div>

              {shown.length === 0 ? (
                <p className="type-body text-muted py-6 text-center">Nothing here.</p>
              ) : (
                <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
                  <SortableContext items={shown.map(task => task.id)} strategy={verticalListSortingStrategy}>
                    <ul className="divide-y divide-line">
                      {shown.map(task => <SortableTask key={task.id} task={task} canDrag={true} row={handle => row(task, handle)} />)}
                    </ul>
                  </SortableContext>
                </DndContext>
              )}
            </section>
          )}

          <section aria-label="Tasks by date" className="surface-card rounded-[var(--radius-xl)] p-5 max-md:p-4">
            <h2 className="type-card-title text-ink">The year ahead</h2>
            <TasksHeatmap tasks={tasks} />
          </section>
        </>
      )}

      {isFormOpen && <TaskModal task={editingTask} onSave={data => { saveTask(data); setFormOpen(false); }} onClose={() => setFormOpen(false)} onDelete={setDeletingId} />}

      <ConfirmDialog
        isOpen={!!deletingId}
        onClose={() => setDeletingId(null)}
        onConfirm={() => { if (deletingId) deleteTask(deletingId); setDeletingId(null); setFormOpen(false); }}
        title="Delete this task?"
        message="You can't undo this."
        confirmLabel="Delete task"
        isDestructive
      />
    </div>
  );
};

export default Tasks;
