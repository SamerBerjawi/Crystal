import React, { useMemo, useRef, useState } from 'react';
import type { Account, FinancialGoal } from '../types';
import { currencySign, formatCurrency, getMainCurrency, parseLocalDate, round2, safeAdd } from '../utils';
import { sortAccountsByType } from '../utils/accountsModel';
import { goalCategoryOf, type ForecastDay } from '../utils/forecastModel';
import type { GoalOptimizationItem } from '../utils/goalOptimizer';
import { isGoalDone } from '../utils/goalsModel';
import type { Converter } from '../utils/scheduleModel';
import { cn } from '../lib/utils';
import { AccountLogo } from './AccountCard';
import { Button, IconButton } from './ui/Actions';
import { Badge } from './ui/Display';
import { Switch } from './ui/Fields';
import Icon from './ui/Icon';
import { Amount } from './ui/Money';
import { Popover } from './ui/Overlays';
import SegmentedControl from './ui/SegmentedControl';

type HorizonMonths = 12 | 18 | 24;

const HORIZONS = [
  { id: '12', label: '12m' },
  { id: '18', label: '18m' },
  { id: '24', label: '24m' },
];

type AccentKey = 'teal' | 'blue' | 'primary' | 'amber' | 'rose' | 'money-in';

const ACCENT_STYLES: Record<AccentKey, { card: string; bar: string; track: string; dot: string; stripe: string }> = {
  teal: {
    card: 'bg-teal-soft border-teal/30 hover:border-teal/65',
    bar: 'bg-teal',
    track: 'bg-teal/20',
    dot: 'bg-teal',
    stripe: 'bg-teal',
  },
  blue: {
    card: 'bg-blue-soft border-blue/30 hover:border-blue/65',
    bar: 'bg-blue',
    track: 'bg-blue/20',
    dot: 'bg-blue',
    stripe: 'bg-blue',
  },
  primary: {
    card: 'bg-primary-soft border-primary/30 hover:border-primary/65',
    bar: 'bg-primary',
    track: 'bg-primary/20',
    dot: 'bg-primary',
    stripe: 'bg-primary',
  },
  amber: {
    card: 'bg-amber-soft border-amber/40 hover:border-amber/75',
    bar: 'bg-amber',
    track: 'bg-amber/25',
    dot: 'bg-amber',
    stripe: 'bg-amber',
  },
  rose: {
    card: 'bg-rose-soft border-rose/35 hover:border-rose/65',
    bar: 'bg-rose',
    track: 'bg-rose/20',
    dot: 'bg-rose',
    stripe: 'bg-rose',
  },
  'money-in': {
    card: 'bg-money-in-soft border-money-in/30 hover:border-money-in/65',
    bar: 'bg-money-in',
    track: 'bg-money-in/20',
    dot: 'bg-money-in',
    stripe: 'bg-money-in',
  },
};

interface MonthCol {
  key: string; // YYYY-MM
  year: number;
  month: number;
  label: string; // Jan, Feb, ...
  isCurrent: boolean;
}

interface YearSpan {
  year: number;
  startIdx: number;
  span: number;
}

interface GoalTimelineProps {
  goals: FinancialGoal[];
  /** Full goal list used to resolve parent bucket names even when filtered. */
  allGoals: FinancialGoal[];
  accounts: Account[];
  days: ForecastDay[];
  today: Date;
  globalCushion: number;
  convert: Converter;
  horizonMonths: HorizonMonths;
  onHorizonChange: (months: HorizonMonths) => void;
  /** Optional shortfall note map keyed by goalId (from optimizer). */
  shortfallNotes?: Map<string, string>;
  /** Optional full optimizer items keyed by goalId for exact trade-offs & earliest affordable dates. */
  optimizerItems?: Map<string, GoalOptimizationItem>;
  onEditGoal: (goal: FinancialGoal) => void;
  /** Called when a goal tile is dropped on another month/account or shifted via quick buttons. */
  onMoveGoal?: (goal: FinancialGoal, updates: { date?: string; endDate?: string; paymentAccountId?: string | undefined }) => void;
  /** Called when the user clicks a month cell (or its + button) to create a goal there. */
  onAddGoal?: (date: string, accountId?: string) => void;
}

const shiftDateToMonth = (dateStr: string, targetYear: number, targetMonthZeroIndexed: number): string => {
  const originalDay = parseLocalDate(dateStr).getDate();
  const maxDay = new Date(targetYear, targetMonthZeroIndexed + 1, 0).getDate();
  const clampedDay = Math.min(originalDay, maxDay);
  return `${targetYear}-${String(targetMonthZeroIndexed + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
};

const shiftDateByMonths = (dateStr: string, deltaMonths: number): string => {
  const parsed = parseLocalDate(dateStr);
  const target = new Date(parsed.getFullYear(), parsed.getMonth() + deltaMonths, 1);
  return shiftDateToMonth(dateStr, target.getFullYear(), target.getMonth());
};

/** Exact rounded euros under 10k so tight balances (-€280 vs €5,600) never lose precision. */
const exactCompactMoney = (value: number, currency: ReturnType<typeof getMainCurrency>) => {
  const sign = currencySign(currency);
  const abs = Math.abs(value);
  const body = abs >= 10000
    ? `${(abs / 1000).toFixed(1).replace(/\.0$/, '')}k`
    : Math.round(abs).toLocaleString();
  return value < 0 ? `−${sign}${body}` : `${sign}${body}`;
};

const shortDay = (date: string) =>
  parseLocalDate(date).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

const fullDay = (date: string) =>
  parseLocalDate(date).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

const monthKeyOf = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;

const GoalTimeline: React.FC<GoalTimelineProps> = ({
  goals,
  allGoals,
  accounts,
  days,
  today,
  globalCushion,
  convert,
  horizonMonths,
  onHorizonChange,
  shortfallNotes,
  optimizerItems,
  onEditGoal,
  onMoveGoal,
  onAddGoal,
}) => {
  const mainCurrency = getMainCurrency();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [showEmptyLanes, setShowEmptyLanes] = useState(false);
  const [focusedBucketId, setFocusedBucketId] = useState<string>('all');
  const [hoveredGoal, setHoveredGoal] = useState<{ id: string; accId: string; startKey: string; endKey: string } | null>(null);
  const [draggingGoal, setDraggingGoal] = useState<{ goal: FinancialGoal; date: string; accId: string; monthKey: string } | null>(null);
  const [dropCellKey, setDropCellKey] = useState<string | null>(null);

  const currentMonthKey = monthKeyOf(today);
  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

  const months = useMemo<MonthCol[]>(() => {
    const cols: MonthCol[] = [];
    for (let i = 0; i < horizonMonths; i += 1) {
      const d = new Date(today.getFullYear(), today.getMonth() + i, 1);
      const key = monthKeyOf(d);
      cols.push({
        key,
        year: d.getFullYear(),
        month: d.getMonth(),
        label: d.toLocaleDateString(undefined, { month: 'short' }),
        isCurrent: key === currentMonthKey,
      });
    }
    return cols;
  }, [today, horizonMonths, currentMonthKey]);

  const yearSpans = useMemo<YearSpan[]>(() => {
    const spans: YearSpan[] = [];
    months.forEach((m, idx) => {
      const last = spans[spans.length - 1];
      if (last && last.year === m.year) last.span += 1;
      else spans.push({ year: m.year, startIdx: idx, span: 1 });
    });
    return spans;
  }, [months]);

  const bucketById = useMemo(() => {
    const map = new Map<string, FinancialGoal>();
    for (const g of allGoals) if (g.isBucket) map.set(g.id, g);
    return map;
  }, [allGoals]);

  // Color strictly by actual goal status / category so every tile matches the legend.
  const accentForGoal = (goal: FinancialGoal): AccentKey => {
    if (isGoalDone(goal)) return 'money-in';
    if (shortfallNotes?.has(goal.id)) return 'amber';
    const cat = goalCategoryOf(goal);
    if (cat === 'income') return 'money-in';
    if (cat === 'expense') return 'blue';
    return 'teal';
  };

  // Precompute lowest projected balance per account per YYYY-MM.
  const monthlyLows = useMemo(() => {
    const map = new Map<string, Map<string, number>>();
    for (const d of days) {
      const mk = d.date.slice(0, 7);
      let accMap = map.get(mk);
      if (!accMap) {
        accMap = new Map<string, number>();
        map.set(mk, accMap);
      }
      for (const [accId, bal] of Object.entries(d.byAccount)) {
        const prev = accMap.get(accId);
        if (prev === undefined || bal < prev) accMap.set(accId, round2(bal));
      }
    }
    return map;
  }, [days]);

  // Place every visible non-bucket goal (and dated childless buckets) onto `(accountId, monthKey)`.
  const { placed, ongoing, beyondHorizonCount, visibleBucketIds, firstShortfallMonthIdx } = useMemo(() => {
    const parentIdsWithChildren = new Set(goals.map(g => g.parentId).filter((id): id is string => !!id));
    const leafGoals = goals.filter(g => !g.isBucket || !parentIdsWithChildren.has(g.id));

    const firstKey = months[0]?.key ?? currentMonthKey;
    const lastKey = months[months.length - 1]?.key ?? currentMonthKey;

    const placedMap = new Map<string, { goal: FinancialGoal; date?: string; isOverdue: boolean }[]>();
    const ongoingList: FinancialGoal[] = [];
    const bucketIds = new Set<string>();
    let beyond = 0;
    let firstShortIdx = -1;

    for (const g of leafGoals) {
      if (g.parentId && bucketById.has(g.parentId)) bucketIds.add(g.parentId);
      const targetDate = g.type === 'one-time' ? g.date : g.endDate;
      if (!targetDate) {
        ongoingList.push(g);
        continue;
      }
      const mk = targetDate.slice(0, 7);
      if (mk > lastKey) {
        beyond += 1;
        continue;
      }
      const bucketMonth = mk < firstKey ? firstKey : mk;
      const isOverdue = !isGoalDone(g) && targetDate < todayStr;
      const accId = g.paymentAccountId || g.destinationAccountId || 'unassigned';
      const cellKey = `${accId}|${bucketMonth}`;
      const existing = placedMap.get(cellKey) ?? [];
      existing.push({ goal: g, date: targetDate, isOverdue });
      placedMap.set(cellKey, existing);

      if (!isGoalDone(g) && shortfallNotes?.has(g.id)) {
        const idx = months.findIndex(m => m.key === bucketMonth);
        if (idx >= 0 && (firstShortIdx === -1 || idx < firstShortIdx)) firstShortIdx = idx;
      }
    }

    for (const list of placedMap.values()) {
      list.sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''));
    }

    return {
      placed: placedMap,
      ongoing: ongoingList,
      beyondHorizonCount: beyond,
      visibleBucketIds: [...bucketIds].sort((a, b) => (bucketById.get(a)?.name ?? '').localeCompare(bucketById.get(b)?.name ?? '')),
      firstShortfallMonthIdx: firstShortIdx,
    };
  }, [goals, months, currentMonthKey, todayStr, bucketById, shortfallNotes]);

  const activeAccountIds = useMemo(() => {
    const ids = new Set<string>();
    for (const key of placed.keys()) ids.add(key.split('|')[0]);
    for (const g of ongoing) ids.add(g.paymentAccountId || g.destinationAccountId || 'unassigned');
    return ids;
  }, [placed, ongoing]);

  const lanes = useMemo(() => {
    const open = sortAccountsByType(accounts.filter(a => a.status !== 'closed'));
    const chosen = showEmptyLanes ? open : open.filter(a => activeAccountIds.has(a.id));
    const list: ({ kind: 'account'; account: Account } | { kind: 'unassigned' })[] =
      chosen.map(account => ({ kind: 'account', account }));
    if (activeAccountIds.has('unassigned')) list.push({ kind: 'unassigned' });
    return list;
  }, [accounts, showEmptyLanes, activeAccountIds]);

  const monthColWidth = 152;
  const totalGridWidth = months.length * monthColWidth;
  const nextYearIdx = months.findIndex(m => m.year > today.getFullYear() && m.month === 0);

  const scrollToMonthIdx = (idx: number) => {
    if (!scrollRef.current || idx < 0) return;
    scrollRef.current.scrollTo({ left: Math.max(0, idx * monthColWidth - 16), behavior: 'smooth' });
  };

  const scrollByMonths = (delta: number) => {
    if (!scrollRef.current) return;
    scrollRef.current.scrollBy({ left: delta * monthColWidth, behavior: 'smooth' });
  };

  const activeBucketFilter = focusedBucketId !== 'all' && visibleBucketIds.includes(focusedBucketId)
    ? focusedBucketId
    : 'all';

  return (
    <section aria-label="Goals timeline" className="surface-card rounded-[var(--radius-xl)] p-5 max-md:p-4 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="type-card-title text-ink font-semibold">Goals timeline</h2>
          <p className="type-caption text-muted mt-0.5">
            Every goal and sub-goal mapped against its account and month, with monthly totals and lowest projected balance.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1">
            <IconButton icon="arrow-left-01" label="Scroll timeline left" onPress={() => scrollByMonths(-2)} />
            <Button size="sm" variant="ghost" onPress={() => scrollToMonthIdx(0)}>Today</Button>
            {firstShortfallMonthIdx >= 0 && (
              <Button size="sm" variant="ghost" onPress={() => scrollToMonthIdx(firstShortfallMonthIdx)}>
                Next shortfall
              </Button>
            )}
            {nextYearIdx > 0 && (
              <Button size="sm" variant="ghost" onPress={() => scrollToMonthIdx(nextYearIdx)}>
                {months[nextYearIdx].year}
              </Button>
            )}
            <IconButton icon="arrow-right-01" label="Scroll timeline right" onPress={() => scrollByMonths(2)} />
          </div>
          <Switch isSelected={showEmptyLanes} onChange={setShowEmptyLanes}>
            Empty accounts
          </Switch>
          <SegmentedControl
            items={HORIZONS}
            activeId={String(horizonMonths)}
            onChange={id => onHorizonChange(Number(id) as HorizonMonths)}
          />
        </div>
      </div>

      {/* Bucket highlight strip + legend */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ul className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-muted" aria-label="Timeline legend">
          <li className="type-caption flex items-center gap-1.5"><span className="size-2.5 rounded-full bg-teal" />Saving</li>
          <li className="type-caption flex items-center gap-1.5"><span className="size-2.5 rounded-full bg-blue" />Spending</li>
          <li className="type-caption flex items-center gap-1.5"><span className="size-2.5 rounded-full bg-money-in" />Reached / income</li>
          <li className="type-caption flex items-center gap-1.5"><span className="size-2.5 rounded-full bg-amber" />Shortfall</li>
          <li className="type-caption flex items-center gap-1.5">
            <span className="text-[11px] font-medium text-attention-text">Low</span> below buffer
          </li>
        </ul>

        {beyondHorizonCount > 0 ? (
          <span className="type-caption text-muted">
            +{beyondHorizonCount} {beyondHorizonCount === 1 ? 'goal' : 'goals'} beyond {horizonMonths}m
          </span>
        ) : onMoveGoal || onAddGoal ? (
          <span className="type-caption text-muted">
            {[onAddGoal ? 'Click any month to add' : '', onMoveGoal ? 'drag to reschedule' : ''].filter(Boolean).join(' · ')}
          </span>
        ) : null}
      </div>

      {visibleBucketIds.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Highlight bucket">
          <span className="type-caption mr-1 text-muted">Highlight:</span>
          <button
            type="button"
            onClick={() => setFocusedBucketId('all')}
            className={cn(
              'type-caption cursor-pointer rounded-full border px-2.5 py-1 font-medium transition-colors',
              activeBucketFilter === 'all' ? 'border-pill bg-pill text-on-pill' : 'border-line bg-inset text-muted hover:text-ink',
            )}
          >
            All
          </button>
          {visibleBucketIds.map(id => (
            <button
              key={id}
              type="button"
              onClick={() => setFocusedBucketId(prev => (prev === id ? 'all' : id))}
              className={cn(
                'type-caption cursor-pointer rounded-full border px-2.5 py-1 font-medium transition-colors',
                activeBucketFilter === id ? 'border-pill bg-pill text-on-pill' : 'border-line bg-inset text-muted hover:text-ink',
              )}
            >
              {bucketById.get(id)?.name ?? 'Group'}
            </button>
          ))}
        </div>
      )}

      {lanes.length === 0 ? (
        <p className="type-body py-8 text-center text-muted">
          No dated goals in the next {horizonMonths} months. Turn on &ldquo;Empty accounts&rdquo; or extend the horizon to see more.
        </p>
      ) : (
        <div ref={scrollRef} className="overflow-x-auto pb-2">
          <div className="min-w-max">
            {lanes.map((lane, laneIdx) => {
              const isAccount = lane.kind === 'account';
              const acc = isAccount ? lane.account : null;
              const accId = acc ? acc.id : 'unassigned';

              return (
                <div
                  key={accId}
                  className={cn(
                    'flex min-h-[118px] items-stretch border-b border-line',
                    laneIdx % 2 === 1 && 'bg-inset/15',
                  )}
                >
                  {/* Opaque sticky left account bar with crisp edge shadow so scrolling text never bleeds through */}
                  <div className="sticky left-0 z-20 flex w-44 shrink-0 items-center gap-2.5 border-r border-line-strong bg-solid px-3 py-3 shadow-[4px_0_12px_-6px_rgba(0,0,0,0.28)] max-sm:w-32">
                    {acc ? (
                      <>
                        <span className="shrink-0 max-sm:hidden">
                          <AccountLogo account={acc} size={28} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="type-body-strong truncate text-ink">{acc.name}</p>
                          <p className="type-caption truncate text-muted">{acc.type}</p>
                          <p className="type-caption mt-0.5 truncate tabular-nums text-muted">
                            <Amount value={convert(acc.balance, acc.currency)} currency={mainCurrency} />
                          </p>
                        </div>
                      </>
                    ) : (
                      <div className="min-w-0 flex-1">
                        <p className="type-body-strong truncate text-ink">Unassigned</p>
                        <p className="type-caption truncate text-muted">No account</p>
                      </div>
                    )}
                  </div>

                  {/* Month Cells for this Account Lane */}
                  <div
                    className="grid shrink-0"
                    style={{ width: totalGridWidth, gridTemplateColumns: `repeat(${months.length}, ${monthColWidth}px)` }}
                  >
                    {months.map(col => {
                      const cellKey = `${accId}|${col.key}`;
                      const items = placed.get(cellKey) ?? [];
                      const cellTotal = items.length >= 2
                        ? round2(items.reduce((sum, entry) => safeAdd(sum, convert(entry.goal.amount, entry.goal.currency)), 0))
                        : 0;
                      const low = isAccount ? monthlyLows.get(col.key)?.get(accId) : undefined;
                      const lowIsNeg = low !== undefined && low < 0;
                      const lowIsBelowCushion = low !== undefined && !lowIsNeg && low < globalCushion;
                      const isDropTarget = dropCellKey === cellKey && !!draggingGoal && (draggingGoal.monthKey !== col.key || draggingGoal.accId !== accId);
                      const isInHoveredRunway = !!hoveredGoal
                        && hoveredGoal.accId === accId
                        && col.key >= hoveredGoal.startKey
                        && col.key <= hoveredGoal.endKey;
                      const defaultAddDate = col.isCurrent ? todayStr : `${col.key}-01`;
                      const targetAccountId = isAccount ? accId : undefined;
                      const cellLabel = acc ? `${acc.name} in ${col.label} ${col.year}` : `${col.label} ${col.year}`;

                      return (
                        <div
                          key={col.key}
                          onClick={onAddGoal ? e => {
                            if (e.target !== e.currentTarget) return;
                            onAddGoal(defaultAddDate, targetAccountId);
                          } : undefined}
                          onDragOver={onMoveGoal && draggingGoal ? e => {
                            e.preventDefault();
                            e.dataTransfer.dropEffect = 'move';
                            if (dropCellKey !== cellKey) setDropCellKey(cellKey);
                          } : undefined}
                          onDragLeave={onMoveGoal ? () => {
                            setDropCellKey(prev => (prev === cellKey ? null : prev));
                          } : undefined}
                          onDrop={onMoveGoal && draggingGoal ? e => {
                            e.preventDefault();
                            const dragged = draggingGoal;
                            setDraggingGoal(null);
                            setDropCellKey(null);
                            if (dragged.monthKey === col.key && dragged.accId === accId) return;
                            const updates: { date?: string; endDate?: string; paymentAccountId?: string | undefined } = {};
                            if (dragged.monthKey !== col.key) {
                              const nextDate = shiftDateToMonth(dragged.date, col.year, col.month);
                              if (dragged.goal.type === 'one-time') updates.date = nextDate;
                              else updates.endDate = nextDate;
                            }
                            if (dragged.accId !== accId) {
                              updates.paymentAccountId = accId === 'unassigned' ? undefined : accId;
                            }
                            onMoveGoal(dragged.goal, updates);
                          } : undefined}
                          className={cn(
                            'group/cell relative flex min-w-0 flex-col gap-1.5 border-r border-line/50 p-2 transition-colors',
                            col.isCurrent && 'bg-primary-soft/15',
                            isInHoveredRunway && 'bg-primary-soft/20',
                            onAddGoal && 'cursor-pointer hover:bg-inset/35',
                            isDropTarget && 'bg-primary-soft/35 ring-2 ring-inset ring-primary/60',
                          )}
                        >
                          {/* Subtle dashed runway indicator while hovering a future funded goal */}
                          {isInHoveredRunway && (
                            <span
                              aria-hidden="true"
                              className="pointer-events-none h-0.5 w-full rounded-full border-t border-dashed border-primary/70"
                            />
                          )}

                          {items.map(({ goal, date, isOverdue }) => {
                            const accent = accentForGoal(goal);
                            const styles = ACCENT_STYLES[accent];
                            const target = round2(convert(goal.amount, goal.currency));
                            const saved = round2(convert(Math.min(goal.currentAmount ?? 0, goal.amount), goal.currency));
                            const remaining = round2(Math.max(0, target - saved));
                            const pct = target > 0 ? Math.min(100, Math.max(0, (saved / target) * 100)) : 0;
                            const hasProgress = pct > 0.5;
                            const done = isGoalDone(goal);
                            const shortfall = shortfallNotes?.get(goal.id);
                            const optItem = optimizerItems?.get(goal.id);
                            const parentName = goal.parentId ? bucketById.get(goal.parentId)?.name : undefined;
                            const canDrag = !!onMoveGoal && !!date && !goal.isBucket;
                            const isBeingDragged = draggingGoal?.goal.id === goal.id;
                            const isDimmed = activeBucketFilter !== 'all' && goal.parentId !== activeBucketFilter;
                            const monthlyContrib = goal.monthlyContribution && goal.monthlyContribution > 0
                              ? round2(convert(goal.monthlyContribution, goal.currency))
                              : 0;
                            const runwayStartKey = goal.startDate ? goal.startDate.slice(0, 7) : currentMonthKey;

                            return (
                              <div
                                key={goal.id}
                                draggable={canDrag}
                                onDragStart={canDrag ? e => {
                                  e.dataTransfer.effectAllowed = 'move';
                                  e.dataTransfer.setData('text/plain', goal.id);
                                  setDraggingGoal({ goal, date: date!, accId, monthKey: col.key });
                                } : undefined}
                                onDragEnd={canDrag ? () => {
                                  setDraggingGoal(null);
                                  setDropCellKey(null);
                                } : undefined}
                                onMouseEnter={() => {
                                  if (col.key > currentMonthKey || monthlyContrib > 0) {
                                    setHoveredGoal({
                                      id: goal.id,
                                      accId,
                                      startKey: runwayStartKey > currentMonthKey ? runwayStartKey : currentMonthKey,
                                      endKey: col.key,
                                    });
                                  }
                                }}
                                onMouseLeave={() => setHoveredGoal(prev => (prev?.id === goal.id ? null : prev))}
                                className={cn(
                                  'group/tile relative flex w-full flex-col overflow-hidden rounded-[var(--radius-md)] border text-left transition-all hover:shadow-sm',
                                  styles.card,
                                  canDrag && 'cursor-grab active:cursor-grabbing',
                                  isBeingDragged && 'opacity-45',
                                  isDimmed && 'opacity-25 hover:opacity-85',
                                  shortfall && !done && 'ring-1 ring-amber/80',
                                  isOverdue && !done && 'ring-1 ring-money-out/70',
                                )}
                              >
                                <span aria-hidden="true" className={cn('absolute inset-y-0 left-0 w-1', styles.stripe)} />
                                <div className="py-1.5 pl-2.5 pr-1.5">
                                  <div className="flex items-start justify-between gap-1">
                                    <button
                                      type="button"
                                      onClick={() => onEditGoal(goal)}
                                      className="min-w-0 flex-1 cursor-pointer text-left"
                                    >
                                      {parentName && (
                                        <p className="truncate text-[10px] font-medium leading-tight text-muted">
                                          ↳ {parentName}
                                        </p>
                                      )}
                                      <span className={cn('line-clamp-1 text-[11.5px] font-bold leading-snug text-ink', done && 'line-through opacity-80')}>
                                        {goal.name}
                                      </span>
                                    </button>

                                    <div className="flex shrink-0 items-center gap-0.5">
                                      {done ? (
                                        <Icon name="checkmark-circle-02" size={12} className="mt-0.5 text-money-in" />
                                      ) : isOverdue ? (
                                        <Icon name="alert-02" size={12} className="mt-0.5 text-money-out" />
                                      ) : shortfall ? (
                                        <Icon name="alert-02" size={12} className="mt-0.5 text-attention-text" />
                                      ) : null}

                                      {/* Quick actions popover for exact details, optimizer move, and mobile/keyboard ±1m */}
                                      <Popover
                                        title={goal.name}
                                        placement="bottom end"
                                        trigger={
                                          <button
                                            type="button"
                                            aria-label={`Quick actions for ${goal.name}`}
                                            onClick={e => e.stopPropagation()}
                                            className="flex size-5 cursor-pointer items-center justify-center rounded-full text-muted opacity-0 transition-opacity hover:bg-ink/10 hover:text-ink focus-visible:opacity-100 group-hover/tile:opacity-100 max-md:opacity-100"
                                          >
                                            <Icon name="more-horizontal" size={13} />
                                          </button>
                                        }
                                      >
                                        <div className="w-64 space-y-3">
                                          <dl className="grid grid-cols-2 gap-2 text-xs">
                                            <div>
                                              <dt className="text-muted">Target</dt>
                                              <dd className="font-semibold text-ink"><Amount value={target} currency={mainCurrency} /></dd>
                                            </div>
                                            <div>
                                              <dt className="text-muted">Remaining</dt>
                                              <dd className="font-semibold text-ink"><Amount value={remaining} currency={mainCurrency} /></dd>
                                            </div>
                                            <div>
                                              <dt className="text-muted">Saved</dt>
                                              <dd className="font-semibold text-ink"><Amount value={saved} currency={mainCurrency} /> ({Math.round(pct)}%)</dd>
                                            </div>
                                            <div>
                                              <dt className="text-muted">Due</dt>
                                              <dd className="font-semibold text-ink">{date ? fullDay(date) : 'Ongoing'}</dd>
                                            </div>
                                          </dl>

                                          {shortfall && !done && (
                                            <p className="type-caption rounded-[var(--radius-sm)] bg-amber-soft px-2.5 py-1.5 text-attention-text">
                                              {shortfall}
                                            </p>
                                          )}

                                          {optItem?.transferHint && !done && (
                                            <p className="type-caption text-primary">
                                              {optItem.transferHint.coversFull
                                                ? `Cover shortfall from ${optItem.transferHint.fromAccountName} (${formatCurrency(optItem.transferHint.available, mainCurrency)} spare).`
                                                : `${optItem.transferHint.fromAccountName} has ${formatCurrency(optItem.transferHint.available, mainCurrency)} spare.`}
                                            </p>
                                          )}

                                          {onMoveGoal && date && !goal.isBucket && (
                                            <div className="flex flex-wrap gap-1.5">
                                              <Button
                                                size="sm"
                                                variant="secondary"
                                                onPress={() => {
                                                  const nextDate = shiftDateByMonths(date, -1);
                                                  onMoveGoal(goal, goal.type === 'one-time' ? { date: nextDate } : { endDate: nextDate });
                                                }}
                                              >
                                                −1 month
                                              </Button>
                                              <Button
                                                size="sm"
                                                variant="secondary"
                                                onPress={() => {
                                                  const nextDate = shiftDateByMonths(date, 1);
                                                  onMoveGoal(goal, goal.type === 'one-time' ? { date: nextDate } : { endDate: nextDate });
                                                }}
                                              >
                                                +1 month
                                              </Button>
                                              {optItem?.tradeoffs.delayDate && goal.type === 'one-time' && (
                                                <Button
                                                  size="sm"
                                                  variant="primary"
                                                  onPress={() => onMoveGoal(goal, { date: optItem.tradeoffs.delayDate })}
                                                >
                                                  Move to {shortDay(optItem.tradeoffs.delayDate)}
                                                </Button>
                                              )}
                                            </div>
                                          )}

                                          <Button className="w-full" size="sm" variant="ghost" onPress={() => onEditGoal(goal)}>
                                            Edit goal
                                          </Button>
                                        </div>
                                      </Popover>
                                    </div>
                                  </div>

                                  <button
                                    type="button"
                                    onClick={() => onEditGoal(goal)}
                                    className="mt-0.5 flex w-full cursor-pointer items-baseline justify-between gap-1.5 text-left"
                                  >
                                    <span className={cn('text-[10px] font-medium', isOverdue ? 'text-money-out' : 'text-muted')}>
                                      {isOverdue ? 'Overdue' : (date ? shortDay(date) : '')}
                                    </span>
                                    <span className="text-[11px] font-semibold tabular-nums text-ink privacy-blur">
                                      {exactCompactMoney(target, mainCurrency)}
                                    </span>
                                  </button>

                                  {monthlyContrib > 0 && !done && (
                                    <p className="mt-0.5 text-[9.5px] font-medium text-muted tabular-nums">
                                      Saving {exactCompactMoney(monthlyContrib, mainCurrency)}/mo
                                    </p>
                                  )}

                                  {hasProgress && (
                                    <div className="mt-1.5 flex items-center gap-1.5">
                                      <div className={cn('h-1.5 flex-1 overflow-hidden rounded-full', styles.track)}>
                                        <div
                                          className={cn('h-full rounded-full transition-all duration-300', styles.bar)}
                                          style={{ width: `${pct}%` }}
                                        />
                                      </div>
                                      <span className="text-[9.5px] font-semibold tabular-nums text-muted">
                                        {Math.round(pct)}%
                                      </span>
                                    </div>
                                  )}
                                </div>
                              </div>
                            );
                          })}

                          {/* Subtle hover affordance to add a goal directly into this month/account */}
                          {onAddGoal && (
                            <button
                              type="button"
                              aria-label={`Add goal to ${cellLabel}`}
                              onClick={e => {
                                e.stopPropagation();
                                onAddGoal(defaultAddDate, targetAccountId);
                              }}
                              className="mt-auto flex items-center justify-center gap-1 rounded-[var(--radius-sm)] border border-dashed border-line py-1 text-[10px] font-medium text-muted opacity-0 transition-opacity hover:border-primary/60 hover:bg-primary-soft/40 hover:text-primary focus-visible:opacity-100 group-hover/cell:opacity-100"
                            >
                              <Icon name="add-01" size={11} />
                              <span>Add</span>
                            </button>
                          )}

                          {/* Cell total (when 2+ goals stack) + Lowest projected balance */}
                          <div className={cn('space-y-0.5 border-t border-line/35 pt-1 text-[10px] tabular-nums', !onAddGoal && 'mt-auto')}>
                            {items.length >= 2 && (
                              <div className="flex items-center justify-between gap-1">
                                <span className="text-muted">Total</span>
                                <span className="font-semibold text-ink privacy-blur">
                                  {exactCompactMoney(cellTotal, mainCurrency)}
                                </span>
                              </div>
                            )}
                            <div className="flex items-center justify-between gap-1">
                              {low !== undefined ? (
                                <>
                                  <span className="text-muted">Low</span>
                                  <span
                                    className={cn(
                                      'font-semibold privacy-blur',
                                      lowIsNeg ? 'text-money-out' : lowIsBelowCushion ? 'text-attention-text' : 'text-muted',
                                    )}
                                    title={`Lowest projected balance in ${col.label} ${col.year}: ${formatCurrency(low, mainCurrency)}`}
                                  >
                                    {exactCompactMoney(low, mainCurrency)}
                                  </span>
                                </>
                              ) : (
                                <span className="text-muted/40">—</span>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}

            {/* Bottom Timeline Arrow Axis — aligned with the exact same opaque sticky left spacer */}
            <div className="flex">
              <div className="sticky left-0 z-20 h-[68px] w-44 shrink-0 border-r border-line-strong bg-solid shadow-[4px_0_12px_-6px_rgba(0,0,0,0.28)] max-sm:w-32" aria-hidden="true" />
              <div style={{ width: totalGridWidth }} className="h-[68px] shrink-0 pt-3">
                <div className="relative flex items-center px-1">
                  <div className="h-0.5 w-full rounded-full bg-primary/65" />
                  <span
                    aria-hidden="true"
                    className="ml-[-6px] size-0 shrink-0 border-y-[5px] border-l-[8px] border-y-transparent border-l-primary/65"
                  />
                </div>
                <div
                  className="mt-2 grid"
                  style={{ gridTemplateColumns: `repeat(${months.length}, ${monthColWidth}px)` }}
                >
                  {months.map(col => (
                    <div key={col.key} className="flex items-center justify-center gap-1">
                      {col.isCurrent && <span className="size-1.5 rounded-full bg-primary" aria-hidden="true" />}
                      <span className={cn('text-[12px] font-semibold', col.isCurrent ? 'text-primary' : 'text-ink')}>
                        {col.label}
                      </span>
                    </div>
                  ))}
                </div>
                <div
                  className="mt-1 grid"
                  style={{ gridTemplateColumns: `repeat(${months.length}, ${monthColWidth}px)` }}
                >
                  {yearSpans.map(ys => (
                    <div
                      key={ys.year}
                      style={{ gridColumn: `${ys.startIdx + 1} / span ${ys.span}` }}
                      className="flex items-center border-t border-line/60 pt-1 pl-2"
                    >
                      <span className="text-[11px] font-medium tracking-wide text-muted">{ys.year}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Ongoing goals with no target date */}
      {ongoing.length > 0 && (
        <div className="border-t border-line pt-3">
          <p className="type-label mb-2 text-muted">Ongoing (no target date)</p>
          <div className="flex flex-wrap gap-2">
            {ongoing.map(goal => {
              const target = round2(convert(goal.amount, goal.currency));
              const saved = round2(convert(Math.min(goal.currentAmount ?? 0, goal.amount), goal.currency));
              const pct = target > 0 ? Math.min(100, (saved / target) * 100) : 0;
              const accName = accounts.find(a => a.id === (goal.paymentAccountId || goal.destinationAccountId))?.name;
              const accent = accentForGoal(goal);
              const styles = ACCENT_STYLES[accent];
              return (
                <button
                  key={goal.id}
                  type="button"
                  onClick={() => onEditGoal(goal)}
                  className={cn(
                    'flex cursor-pointer items-center gap-2.5 rounded-full border px-3 py-1.5 text-left transition-all hover:shadow-sm',
                    styles.card,
                  )}
                >
                  <span className={cn('size-2 shrink-0 rounded-full', styles.dot)} />
                  <span className="text-[12px] font-semibold text-ink">{goal.name}</span>
                  {accName && <Badge tone="neutral">{accName}</Badge>}
                  <span className="text-[11px] font-medium tabular-nums text-muted privacy-blur">
                    {pct > 0 ? `${Math.round(pct)}% · ` : ''}{exactCompactMoney(target, mainCurrency)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
};

export default GoalTimeline;
