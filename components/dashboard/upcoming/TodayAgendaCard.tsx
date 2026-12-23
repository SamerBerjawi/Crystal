import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLocalDay } from '../../../hooks/useLocalDay';
import { useIsDark } from '../../../hooks/useIsDark';
import { useCategoryContext } from '../../../contexts/FinancialDataContext';
import type {
  BillPayment,
  Category,
  Currency,
  FinancialGoal,
  RecurringTransaction,
  RecurringTransactionOverride,
  Task,
} from '../../../types';
import { convertToMain, parseLocalDate, toLocalISOString } from '../../../utils';
import { LogoTile, MerchantLogo } from '../../EntityIcon';
import { Amount } from '../../ui/Money';
import Icon from '../../ui/Icon';
import { useWidgetBox } from '../../ui/WidgetGrid';
import { cn } from '../../../lib/utils';
import { LIGHT_APPLE_SURFACE } from '../overview/overviewTheme';

export interface TodayAgendaCardProps {
  tasks: Task[];
  recurringTransactions: RecurringTransaction[];
  bills: BillPayment[];
  goals: FinancialGoal[];
  overrides: RecurringTransactionOverride[];
  onTaskUpdate: (task: Task) => void;
  onProcessItem: (item: RecurringTransaction | BillPayment) => void;
  onInspect: () => void;
  currency?: Currency;
  toDisplay?: (eur: number) => number;
  size?: 's' | 'm' | 'l';
}

export type AgendaItem =
  | { type: 'task'; data: Task; date: Date; daysUntil: number; sortDate: number }
  | { type: 'recurring'; data: RecurringTransaction; date: Date; daysUntil: number; sortDate: number }
  | { type: 'bill'; data: BillPayment; date: Date; daysUntil: number; sortDate: number }
  | { type: 'goal'; data: FinancialGoal; date: Date; daysUntil: number; sortDate: number };

const LOOKAHEAD_DAYS = 14;

const findCategoryIcon = (name: string, categories: Category[]): string | undefined => {
  for (const category of categories) {
    if (category.name === name) return category.icon;
    const inner = category.subCategories ? findCategoryIcon(name, category.subCategories) : undefined;
    if (inner) return inner;
  }
  return undefined;
};

export function buildAgendaItems(
  todayStr: string,
  tasks: Task[],
  recurringTransactions: RecurringTransaction[],
  bills: BillPayment[],
  goals: FinancialGoal[],
  overrides: RecurringTransactionOverride[] = []
): AgendaItem[] {
  const items: AgendaItem[] = [];
  const todayDate = parseLocalDate(todayStr);

  const getDaysUntil = (dateStr: string) => {
    const d = parseLocalDate(dateStr);
    return Math.round((d.getTime() - todayDate.getTime()) / (1000 * 60 * 60 * 24));
  };

  if (Array.isArray(tasks)) {
    tasks.forEach(task => {
      if (task.status !== 'Done' && task.dueDate) {
        const days = getDaysUntil(task.dueDate);
        if (days <= LOOKAHEAD_DAYS && days >= -7) {
          const date = parseLocalDate(task.dueDate);
          items.push({ type: 'task', data: task, date, daysUntil: days, sortDate: date.getTime() });
        }
      }
    });
  }

  if (Array.isArray(bills)) {
    bills.forEach(bill => {
      if (bill.status === 'unpaid') {
        const days = getDaysUntil(bill.dueDate);
        if (days <= LOOKAHEAD_DAYS && days >= -7) {
          const date = parseLocalDate(bill.dueDate);
          items.push({ type: 'bill', data: bill, date, daysUntil: days, sortDate: date.getTime() });
        }
      }
    });
  }

  recurringTransactions.forEach(rt => {
    if (rt.type === 'income') return;
    if (rt.pausedAt) return;
    if (!rt.nextDueDate) return;

    let nextDue = parseLocalDate(rt.nextDueDate);
    const startDateLocal = parseLocalDate(rt.startDate);
    const endDateLocal = rt.endDate ? parseLocalDate(rt.endDate) : null;

    let iterations = 0;
    while (iterations < 366) {
      const dateStr = toLocalISOString(nextDue);
      const days = getDaysUntil(dateStr);
      if (days > LOOKAHEAD_DAYS) break;
      if (endDateLocal && nextDue > endDateLocal) break;

      const override = overrides.find(o => o.recurringTransactionId === rt.id && o.originalDate === dateStr);
      if (!override?.isSkipped) {
        const effectiveDateStr = override?.date || dateStr;
        const effectiveDays = getDaysUntil(effectiveDateStr);
        if (effectiveDays <= LOOKAHEAD_DAYS && effectiveDays >= -7) {
          const effectiveData = override
            ? { ...rt, amount: override.amount ?? rt.amount, description: override.description ?? rt.description }
            : rt;
          items.push({
            type: 'recurring',
            data: effectiveData,
            date: parseLocalDate(effectiveDateStr),
            daysUntil: effectiveDays,
            sortDate: parseLocalDate(effectiveDateStr).getTime(),
          });
          break;
        }
      }

      const interval = rt.frequencyInterval || 1;
      const d = new Date(nextDue);
      if (rt.frequency === 'monthly') {
        const targetDay = rt.dueDateOfMonth || startDateLocal.getDate();
        d.setMonth(d.getMonth() + interval);
        const daysInMonth = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
        d.setDate(Math.min(targetDay, daysInMonth));
      } else if (rt.frequency === 'biweekly') {
        d.setDate(d.getDate() + 14 * interval);
      } else if (rt.frequency === 'weekly') {
        d.setDate(d.getDate() + 7 * interval);
      } else if (rt.frequency === 'daily') {
        d.setDate(d.getDate() + interval);
      } else if (rt.frequency === 'yearly') {
        d.setFullYear(d.getFullYear() + interval);
      } else {
        break;
      }
      nextDue = d;
      iterations++;
    }
  });

  goals.forEach(goal => {
    if (goal.type === 'one-time' && goal.date && goal.currentAmount < goal.amount) {
      const days = getDaysUntil(goal.date);
      if (days <= LOOKAHEAD_DAYS) {
        const date = parseLocalDate(goal.date);
        items.push({ type: 'goal', data: goal, date, daysUntil: days, sortDate: date.getTime() });
      }
    }
  });

  return items.sort((a, b) => a.daysUntil - b.daysUntil || a.sortDate - b.sortDate);
}

type AgendaFilter = 'all' | 'bills' | 'tasks' | 'overdue';

const badgeLabel = (daysUntil: number) => {
  if (daysUntil < 0) return `${Math.abs(daysUntil)}d late`;
  if (daysUntil === 0) return 'Today';
  if (daysUntil === 1) return 'Tomorrow';
  return `In ${daysUntil}d`;
};

/** Redesigned Coming Up · Today & upcoming (Dynamic Island Departure Board). */
export const TodayAgendaCard: React.FC<TodayAgendaCardProps> = ({
  tasks,
  recurringTransactions,
  bills,
  goals,
  overrides = [],
  onTaskUpdate,
  onProcessItem,
  onInspect,
  currency,
  toDisplay,
}) => {
  const isDark = useIsDark();
  const box = useWidgetBox();
  const { expenseCategories } = useCategoryContext();
  const todayStr = useLocalDay();
  const [filter, setFilter] = useState<AgendaFilter>('all');
  const [pendingDoneIds, setPendingDoneIds] = useState<Set<string>>(() => new Set());
  const doneTimersRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    const timers = doneTimersRef.current;
    return () => {
      timers.forEach(id => window.clearTimeout(id));
      timers.clear();
    };
  }, []);

  const scheduleTaskDone = (task: Task) => {
    const prev = doneTimersRef.current.get(task.id);
    if (prev !== undefined) window.clearTimeout(prev);
    setPendingDoneIds(s => {
      const next = new Set(s);
      next.add(task.id);
      return next;
    });
    const timerId = window.setTimeout(() => {
      onTaskUpdate({ ...task, status: 'Done' });
      doneTimersRef.current.delete(task.id);
      setPendingDoneIds(s => {
        const next = new Set(s);
        next.delete(task.id);
        return next;
      });
    }, 3000);
    doneTimersRef.current.set(task.id, timerId);
  };

  const undoTaskDone = (taskId: string) => {
    const prev = doneTimersRef.current.get(taskId);
    if (prev !== undefined) {
      window.clearTimeout(prev);
      doneTimersRef.current.delete(taskId);
    }
    setPendingDoneIds(s => {
      const next = new Set(s);
      next.delete(taskId);
      return next;
    });
  };

  const isCompact = box.width > 0 && box.width < 460;

  const agendaItems = useMemo(
    () => buildAgendaItems(todayStr, tasks, recurringTransactions, bills, goals, overrides),
    [todayStr, tasks, recurringTransactions, bills, goals, overrides]
  );

  const overdueCount = useMemo(() => agendaItems.filter(i => i.daysUntil < 0).length, [agendaItems]);
  const billsCount = useMemo(() => agendaItems.filter(i => i.type === 'bill' || i.type === 'recurring').length, [agendaItems]);
  const tasksCount = useMemo(() => agendaItems.filter(i => i.type === 'task' || i.type === 'goal').length, [agendaItems]);

  const totals = useMemo(() => {
    let out = 0;
    let incoming = 0;
    for (const item of agendaItems) {
      if (item.type === 'task' || item.type === 'goal') continue;
      const data = item.data as BillPayment | RecurringTransaction;
      const eur = convertToMain(Math.abs(data.amount), (data as { currency?: Currency }).currency || 'EUR');
      const isIn = item.type === 'bill' ? (data as BillPayment).type === 'deposit' : (data as RecurringTransaction).type === 'income';
      const isOut = item.type === 'bill' ? (data as BillPayment).type === 'payment' : (data as RecurringTransaction).type === 'expense';
      if (isIn) incoming += eur;
      else if (isOut) out += eur;
    }
    return { out, incoming };
  }, [agendaItems]);

  const filteredItems = useMemo(() => {
    if (filter === 'bills') return agendaItems.filter(i => i.type === 'bill' || i.type === 'recurring');
    if (filter === 'tasks') return agendaItems.filter(i => i.type === 'task' || i.type === 'goal');
    if (filter === 'overdue') return agendaItems.filter(i => i.daysUntil < 0);
    return agendaItems;
  }, [agendaItems, filter]);

  const rowEstimate = 58;
  const availH = box.height > 0 ? Math.max(120, box.height - 130) : 280;
  const maxVisible = Math.max(3, Math.floor(availH / rowEstimate));
  const visible = filteredItems.slice(0, maxVisible);
  const hiddenCount = Math.max(0, filteredItems.length - visible.length);

  const categoryIcon = (name?: string) => (name ? findCategoryIcon(name, expenseCategories) : undefined);

  const surfaceStyle: React.CSSProperties = isDark
    ? {
        backgroundColor: '#09090B',
        border: '1px solid rgba(255,255,255,0.09)',
        boxShadow: '0 22px 44px -20px rgba(0,0,0,0.78), inset 0 1px 0 rgba(255,255,255,0.11)',
      }
    : LIGHT_APPLE_SURFACE;

  const badgeTone = (daysUntil: number) => {
    if (daysUntil < 0) return isDark ? 'bg-rose-500/22 text-rose-200 border border-rose-400/30' : 'bg-[#FFE4E6] text-[#BE123C]';
    if (daysUntil === 0) return isDark ? 'bg-emerald-400/22 text-emerald-200 border border-emerald-400/30' : 'bg-[#D1FAE5] text-[#047857]';
    if (daysUntil <= 2) return isDark ? 'bg-amber-400/20 text-amber-200 border border-amber-400/30' : 'bg-[#FEF3C7] text-[#B45309]';
    return isDark ? 'bg-white/[0.08] text-white/75' : 'bg-[#F3F4F6] text-[#474D57]';
  };

  if (agendaItems.length === 0) {
    return (
      <button
        type="button"
        onClick={onInspect}
        aria-label="Today and upcoming: all clear"
        className={cn(
          'group flex h-full w-full cursor-pointer items-center justify-between gap-4 rounded-[30px] p-6 text-left transition-transform duration-300 hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:transform-none focus-visible:outline-2 focus-visible:outline-offset-2',
          isDark ? 'di-dark text-white focus-visible:outline-sky-400' : 'di-light text-[#111315] focus-visible:outline-[#111315]'
        )}
        style={surfaceStyle}
      >
        <div className="flex min-w-0 items-center gap-3.5">
          <span
            className={cn(
              'flex size-10 shrink-0 items-center justify-center rounded-full',
              isDark ? 'bg-emerald-400/18 text-emerald-300' : 'bg-[#D1FAE5] text-[#047857]'
            )}
          >
            <Icon name="checkmark-circle-02" size={18} />
          </span>
          <div className="min-w-0">
            <div className={cn('text-[11px] font-bold uppercase tracking-[0.08em]', isDark ? 'text-white/60' : 'text-[#646A75]')}>
              Today &amp; upcoming
            </div>
            <p className="mt-0.5 truncate text-base font-extrabold tracking-tight">Nothing due in the next 14 days</p>
            <p className={cn('truncate text-xs', isDark ? 'text-white/60' : 'text-[#646A75]')}>
              Upcoming bills, recurring items, tasks, and goal deadlines appear here.
            </p>
          </div>
        </div>
        <span aria-hidden="true" className={cn('shrink-0 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none', isDark ? 'text-white/60' : 'text-[#8A909B]')}>
          <Icon name="ChevronRight" size={18} />
        </span>
      </button>
    );
  }

  return (
    <section
      aria-label={`Today and upcoming, ${agendaItems.length} items.`}
      className={cn(
        'group relative flex h-full w-full flex-col overflow-hidden rounded-[30px] p-5 text-left transition-transform duration-300 ease-out hover:-translate-y-0.5 active:scale-[0.995] motion-reduce:transition-none motion-reduce:transform-none sm:p-6',
        isDark ? 'di-dark text-white' : 'di-light text-[#111315]'
      )}
      style={surfaceStyle}
    >
      <button
        type="button"
        onClick={onInspect}
        aria-label={`Today and upcoming, ${agendaItems.length} items. Open agenda inspector.`}
        className={cn(
          'absolute inset-0 z-0 cursor-pointer rounded-[30px] focus-visible:outline-2 focus-visible:outline-offset-[-2px]',
          isDark ? 'focus-visible:outline-sky-400' : 'focus-visible:outline-[#111315]'
        )}
      />

      {/* Departure Board Header */}
      <div className="pointer-events-none relative z-10 mb-3.5 flex shrink-0 items-start justify-between gap-3">
        <div className="min-w-0">
          <div className={cn('text-[11px] font-bold uppercase tracking-[0.08em]', isDark ? 'text-white/60' : 'text-[#646A75]')}>
            Today &amp; upcoming
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <span className="text-base font-extrabold tracking-tight">
              Next 14 days · {agendaItems.length} {agendaItems.length === 1 ? 'item' : 'items'}
            </span>
            {overdueCount > 0 && (
              <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-bold', isDark ? 'bg-rose-500/22 text-rose-200' : 'bg-[#FFE4E6] text-[#BE123C]')}>
                {overdueCount} late
              </span>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {!isCompact && currency && toDisplay && (totals.out > 0 || totals.incoming > 0) && (
            <div className="flex items-center gap-1.5 text-[11px] font-bold tabular-nums">
              {totals.out > 0 && (
                <span className={cn('rounded-full px-2.5 py-1', isDark ? 'bg-white/[0.07] text-rose-300' : 'bg-[#F4F5F7] text-[#BE123C]')}>
                  Out <Amount value={toDisplay(totals.out)} currency={currency} />
                </span>
              )}
              {totals.incoming > 0 && (
                <span className={cn('rounded-full px-2.5 py-1', isDark ? 'bg-white/[0.07] text-emerald-300' : 'bg-[#F4F5F7] text-[#047857]')}>
                  In <Amount value={toDisplay(totals.incoming)} currency={currency} />
                </span>
              )}
            </div>
          )}
          <span
            aria-hidden="true"
            className={cn(
              'shrink-0 transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transition-none',
              isDark ? 'text-white/60 group-hover:text-white' : 'text-[#8A909B] group-hover:text-[#111315]'
            )}
          >
            <Icon name="ChevronRight" size={16} />
          </span>
        </div>
      </div>

      {/* Inline Filter Pills */}
      <div
        className={cn(
          'relative z-20 mb-3 inline-flex w-fit shrink-0 flex-wrap items-center gap-1 rounded-full border p-0.5 sm:gap-0.5',
          isDark ? 'border-white/10 bg-white/[0.05]' : 'border-black/[0.07] bg-black/[0.045]'
        )}
      >
        {([
          { id: 'all' as const, label: `All ${agendaItems.length}`, show: true },
          { id: 'bills' as const, label: `Bills ${billsCount}`, show: billsCount > 0 },
          { id: 'tasks' as const, label: `Tasks ${tasksCount}`, show: tasksCount > 0 },
          { id: 'overdue' as const, label: `Overdue ${overdueCount}`, show: overdueCount > 0 },
        ]).filter(o => o.show).map(opt => (
          <button
            key={opt.id}
            type="button"
            onClick={() => setFilter(opt.id)}
            className={cn(
              'cursor-pointer rounded-full px-3.5 py-2 text-[11px] font-bold transition-colors sm:px-3 sm:py-1',
              filter === opt.id
                ? isDark
                  ? 'bg-white text-[#111315]'
                  : 'bg-[#111315] text-white'
                : isDark
                  ? 'text-white/65 hover:text-white'
                  : 'text-[#575C66] hover:text-[#111315]'
            )}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {/* Clean Departure Rows */}
      {visible.length === 0 ? (
        <div className={cn('pointer-events-none relative z-10 flex flex-1 items-center justify-center rounded-[18px] p-6 text-xs', isDark ? 'bg-white/[0.04] text-white/60' : 'bg-[#F5F6F8] text-[#646A75]')}>
          Nothing in this filter.
        </div>
      ) : (
        <ul className={cn('no-scrollbar pointer-events-none relative z-10 flex min-h-0 flex-1 flex-col divide-y overflow-y-auto', isDark ? 'divide-white/[0.08]' : 'divide-black/[0.07]')}>
          {visible.map(item => {
            if (item.type === 'task') {
              const isPendingDone = pendingDoneIds.has(item.data.id);
              return (
                <li
                  key={`task-${item.data.id}`}
                  className={cn(
                    'flex items-center justify-between gap-3 py-2.5',
                    item.daysUntil < 0
                      ? isDark ? 'border-l-2 border-rose-400 pl-2.5' : 'border-l-2 border-[#E11D48] pl-2.5'
                      : item.daysUntil === 0
                        ? isDark ? 'border-l-2 border-emerald-400 pl-2.5' : 'border-l-2 border-[#059669] pl-2.5'
                        : ''
                  )}
                >
                  <div className={cn('flex min-w-0 items-center gap-3', isPendingDone && 'opacity-55')}>
                    <span className={cn('shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold tabular-nums whitespace-nowrap', badgeTone(item.daysUntil))}>
                      {isPendingDone ? 'Done' : badgeLabel(item.daysUntil)}
                    </span>
                    <LogoTile label={item.data.title} size={28} rounded="full" fallbackIcon="checkmark-circle-02" />
                    <div className="min-w-0">
                      <span className={cn('block truncate text-[13px] font-bold', isPendingDone && 'line-through')}>{item.data.title}</span>
                      <span className={cn('block truncate text-[11px]', isDark ? 'text-white/60' : 'text-[#646A75]')}>
                        {isPendingDone ? 'Marked done · auto-saves in 3s' : `Task · ${item.date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`}
                      </span>
                    </div>
                  </div>
                  {isPendingDone ? (
                    <button
                      type="button"
                      onClick={() => undoTaskDone(item.data.id)}
                      className={cn(
                        'pointer-events-auto relative z-20 shrink-0 cursor-pointer rounded-full px-3.5 py-2 text-[11px] font-bold transition-colors sm:px-3 sm:py-1',
                        isDark ? 'bg-amber-400/20 text-amber-200 hover:bg-amber-400/30' : 'bg-[#FEF3C7] text-[#92400E] hover:bg-[#FDE68A]'
                      )}
                    >
                      Undo
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => scheduleTaskDone(item.data)}
                      className={cn(
                        'pointer-events-auto relative z-20 shrink-0 cursor-pointer rounded-full px-3.5 py-2 text-[11px] font-bold transition-colors sm:px-3 sm:py-1',
                        isDark ? 'bg-white/10 text-white hover:bg-white/18' : 'bg-[#F3F4F6] text-[#111315] hover:bg-[#E5E7EB]'
                      )}
                    >
                      Done
                    </button>
                  )}
                </li>
              );
            }

            if (item.type === 'bill' || item.type === 'recurring') {
              const isBill = item.type === 'bill';
              const data = item.data as BillPayment | RecurringTransaction;
              const recurring = !isBill ? (data as RecurringTransaction) : null;
              const incoming = isBill ? (data as BillPayment).type === 'deposit' : recurring?.type === 'income';
              const itemCurr = (data as { currency?: Currency }).currency || 'EUR';
              return (
                <li
                  key={`${item.type}-${data.id}-${item.date.toISOString()}`}
                  className={cn(
                    'flex items-center justify-between gap-3 py-2.5',
                    item.daysUntil < 0
                      ? isDark ? 'border-l-2 border-rose-400 pl-2.5' : 'border-l-2 border-[#E11D48] pl-2.5'
                      : item.daysUntil === 0
                        ? isDark ? 'border-l-2 border-emerald-400 pl-2.5' : 'border-l-2 border-[#059669] pl-2.5'
                        : ''
                  )}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className={cn('shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold tabular-nums whitespace-nowrap', badgeTone(item.daysUntil))}>
                      {badgeLabel(item.daysUntil)}
                    </span>
                    <MerchantLogo
                      merchant={recurring?.merchant || data.description}
                      description={data.description}
                      size={28}
                      fallbackIcon={categoryIcon(recurring?.category) || (isBill ? 'invoice-03' : 'repeat')}
                    />
                    <div className="min-w-0">
                      <span className="block truncate text-[13px] font-bold">{data.description}</span>
                      <span className={cn('block truncate text-[11px]', isDark ? 'text-white/60' : 'text-[#646A75]')}>
                        {isBill ? 'Bill' : recurring?.category || 'Recurring'} · {item.date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
                      </span>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2.5">
                    <span className={cn('whitespace-nowrap text-[13px] font-extrabold tabular-nums', incoming ? (isDark ? 'text-emerald-300' : 'text-[#047857]') : isDark ? 'text-white' : 'text-[#111315]')}>
                      <Amount value={incoming ? Math.abs(data.amount) : -Math.abs(data.amount)} currency={itemCurr} tone="flow" />
                    </span>
                    <button
                      type="button"
                      onClick={() => onProcessItem(data)}
                      className={cn(
                        'pointer-events-auto relative z-20 cursor-pointer rounded-full px-3.5 py-2 text-[11px] font-bold transition-colors sm:px-3 sm:py-1',
                        isDark ? 'bg-white text-[#111315] hover:opacity-90' : 'bg-[#111315] text-white hover:opacity-90'
                      )}
                    >
                      {isBill ? 'Pay' : 'Post'}
                    </button>
                  </div>
                </li>
              );
            }

            return (
              <li key={`goal-${item.data.id}`} className="flex items-center justify-between gap-3 py-2.5">
                <div className="flex min-w-0 items-center gap-3">
                  <span className={cn('shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold tabular-nums whitespace-nowrap', badgeTone(item.daysUntil))}>
                    {badgeLabel(item.daysUntil)}
                  </span>
                  <LogoTile label={item.data.name} size={28} rounded="full" fallbackIcon="target-01" />
                  <div className="min-w-0">
                    <span className="block truncate text-[13px] font-bold">{item.data.name}</span>
                    <span className={cn('block truncate text-[11px]', isDark ? 'text-white/60' : 'text-[#646A75]')}>
                      Goal target · {item.date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
                    </span>
                  </div>
                </div>
                <span className={cn('shrink-0 text-[11px] font-bold tabular-nums', isDark ? 'text-sky-300' : 'text-[#0284C7]')}>
                  {currency && toDisplay ? (
                    <>
                      <Amount value={toDisplay(Math.max(0, item.data.amount - item.data.currentAmount))} currency={currency} /> left
                    </>
                  ) : (
                    'Target'
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {hiddenCount > 0 && (
        <div className={cn('pointer-events-none relative z-10 mt-2 flex shrink-0 items-center justify-between border-t pt-2 text-[11px] font-semibold', isDark ? 'border-white/[0.08] text-white/60' : 'border-black/[0.07] text-[#646A75]')}>
          <span>+{hiddenCount} more in Inspector</span>
          <span className={isDark ? 'text-white/80' : 'text-[#111315]'}>View all</span>
        </div>
      )}
    </section>
  );
};
