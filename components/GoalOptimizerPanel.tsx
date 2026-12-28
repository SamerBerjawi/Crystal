import React, { useMemo, useState } from 'react';
import { toast } from 'sonner';
import type { Account, FinancialGoal } from '../types';
import { formatCurrency, getMainCurrency, parseLocalDate, round2, safeDivide, safeMultiply } from '../utils';
import type { ForecastDay } from '../utils/forecastModel';
import {
  optimizeGoalFunding,
  type GoalOptimizationItem,
  type GoalScenarioAdjustment,
  type OptimizerOrder,
  type OptimizerStrategy,
} from '../utils/goalOptimizer';
import { cn } from '../lib/utils';
import { Button, IconButton } from './ui/Actions';
import { Badge } from './ui/Display';
import Icon from './ui/Icon';
import { Amount } from './ui/Money';
import SegmentedControl from './ui/SegmentedControl';

interface Props {
  goals: FinancialGoal[];
  activeGoalIds: string[];
  accounts: Account[];
  days: ForecastDay[];
  today: Date;
  globalCushion: number;
  goalOrder: string[];
  convert: (amount: number, currency: string) => number;
  onApplyGoalChange: (goal: FinancialGoal) => void;
}

type RowFilter = 'strained' | 'feasible' | 'all';

const STRATEGIES = [
  { id: 'constant', label: 'Constant' },
  { id: 'flexible', label: 'Flexible' },
];

const SORT_ORDERS = [
  { id: 'priority', label: 'By priority' },
  { id: 'deadline', label: 'By deadline' },
];

const shortDay = (date?: string) =>
  date ? parseLocalDate(date).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '—';

const fullDay = (date?: string) =>
  date ? parseLocalDate(date).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

const monthlyToFrequencyAmount = (monthly: number, frequency: FinancialGoal['frequency'] = 'monthly'): number => {
  switch (frequency) {
    case 'daily': return round2(safeDivide(safeMultiply(monthly, 12), 365));
    case 'weekly': return round2(safeDivide(safeMultiply(monthly, 12), 52));
    case 'biweekly': return round2(safeDivide(safeMultiply(monthly, 12), 26));
    case 'yearly': return round2(safeMultiply(monthly, 12));
    default: return round2(monthly);
  }
};

const frequencySuffix = (frequency: FinancialGoal['frequency'] = 'monthly'): string => {
  switch (frequency) {
    case 'daily': return '/day';
    case 'weekly': return '/wk';
    case 'biweekly': return '/2wk';
    case 'yearly': return '/yr';
    default: return '/mo';
  }
};

const formatReason = (item: GoalOptimizationItem, currency: string): string => {
  if (item.feasible) {
    if (item.fundingKind === 'overdue') {
      return `Overdue — ${item.accountName} has enough cash to settle ${formatCurrency(item.remainingFunding, currency)} now.`;
    }
    if (item.fundingKind === 'lump-sum') {
      return `Due in ${item.daysUntilDeadline ?? 0}d — covered by projected cash on ${item.accountName}.`;
    }
    if (item.fundingKind === 'ongoing' && item.proposedMonthly === 0) {
      return 'Ongoing goal with no monthly contribution set.';
    }
    return item.projectedAccountMin !== undefined
      ? `Fits projected cash on ${item.accountName} (lowest ${formatCurrency(item.projectedAccountMin, currency)}).`
      : `Fits projected cash on ${item.accountName}.`;
  }
  if (item.shortfall !== undefined) {
    const by = item.tightestDate ? ` on ${fullDay(item.tightestDate)}` : item.deadline ? ` by ${fullDay(item.deadline)}` : '';
    const min = item.projectedAccountMin !== undefined ? ` Lowest before this goal: ${formatCurrency(item.projectedAccountMin, currency)}.` : '';
    return item.fundingKind === 'overdue'
      ? `Overdue — short by ${formatCurrency(item.shortfall, currency)} on ${item.accountName} above your cash buffer.${min}`
      : `Short by ${formatCurrency(item.shortfall, currency)} on ${item.accountName}${by}.${min}`;
  }
  return item.reason;
};

const kindBadge = (item: GoalOptimizationItem): { label: string; tone: 'negative' | 'attention' | 'neutral' } | null => {
  if (item.fundingKind === 'overdue') return { label: 'Overdue', tone: 'negative' };
  if (item.fundingKind === 'lump-sum' && item.daysUntilDeadline !== undefined) {
    return { label: item.daysUntilDeadline === 0 ? 'Due today' : `Due in ${item.daysUntilDeadline}d`, tone: item.feasible ? 'neutral' : 'attention' };
  }
  if (item.fundingKind === 'ongoing') return { label: 'Ongoing', tone: 'neutral' };
  return null;
};

export const GoalOptimizerPanel: React.FC<Props> = ({
  goals,
  activeGoalIds,
  accounts,
  days,
  today,
  globalCushion,
  goalOrder,
  convert,
  onApplyGoalChange,
}) => {
  const [strategy, setStrategy] = useState<OptimizerStrategy>('constant');
  const [sortOrder, setSortOrder] = useState<OptimizerOrder>('priority');
  const [filter, setFilter] = useState<RowFilter>('strained');
  const [excludedIds, setExcludedIds] = useState<string[]>([]);
  const [adjustments, setAdjustments] = useState<Record<string, GoalScenarioAdjustment>>({});
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const result = useMemo(
    () =>
      optimizeGoalFunding({
        goals,
        activeGoalIds,
        accounts,
        days,
        today,
        globalCushion,
        convert,
        goalOrder,
        strategy,
        sortOrder,
        excludedGoalIds: excludedIds,
        adjustments,
      }),
    [goals, activeGoalIds, accounts, days, today, globalCushion, convert, goalOrder, strategy, sortOrder, excludedIds, adjustments],
  );

  if (result.items.length === 0 && excludedIds.length === 0) return null;

  const mainCurrency = getMainCurrency();
  const hasOverlay = excludedIds.length > 0 || Object.keys(adjustments).length > 0;
  const activeFilter: RowFilter = filter === 'strained' && result.infeasibleCount === 0 ? 'all' : filter;
  const visibleItems = result.items.filter(item => {
    if (activeFilter === 'strained') return !item.feasible;
    if (activeFilter === 'feasible') return item.feasible;
    return true;
  });

  const filters = [
    ...(result.infeasibleCount > 0 ? [{ id: 'strained', label: `Needs attention (${result.infeasibleCount})` }] : []),
    { id: 'feasible', label: `On track (${result.feasibleCount})` },
    { id: 'all', label: `All (${result.items.length})` },
  ];

  const bottleneckName = result.bottleneckAccountId
    ? accounts.find(a => a.id === result.bottleneckAccountId)?.name ?? 'Cash'
    : undefined;

  return (
    <section aria-label="Funding optimizer" className="surface-card rounded-[var(--radius-xl)] border border-line p-5 max-md:p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="type-card-title text-ink font-semibold">Funding optimizer</h2>
            <Badge tone={result.feasible ? 'positive' : 'attention'}>
              {result.feasible ? 'All feasible' : `${result.infeasibleCount} strained`}
            </Badge>
            {hasOverlay && <Badge tone="blue">Scenario active</Badge>}
          </div>
          <p className="type-caption text-muted mt-0.5">
            Simulated from a goal-free cash baseline — pausing or adjusting a goal immediately frees cash for the rest.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hasOverlay && (
            <Button
              size="sm"
              variant="ghost"
              onPress={() => {
                setExcludedIds([]);
                setAdjustments({});
                setExpandedId(null);
              }}
            >
              Reset
            </Button>
          )}
          <SegmentedControl
            items={SORT_ORDERS}
            activeId={sortOrder}
            onChange={id => setSortOrder(id as OptimizerOrder)}
          />
          <SegmentedControl
            items={STRATEGIES}
            activeId={strategy}
            onChange={id => setStrategy(id as OptimizerStrategy)}
          />
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 border-y border-line py-3 sm:grid-cols-4">
        <div>
          <dt className="type-caption text-muted">Monthly saving</dt>
          <dd className="type-figure-lg text-ink"><Amount value={result.totalFundingMonthly} currency={mainCurrency} /></dd>
        </div>
        <div>
          <dt className="type-caption text-muted">Due in 30 days</dt>
          <dd className="type-figure-lg text-ink"><Amount value={result.totalDueSoon} currency={mainCurrency} /></dd>
        </div>
        <div>
          <dt className="type-caption text-muted">Planned spend</dt>
          <dd className="type-figure-lg text-ink"><Amount value={result.totalScheduledExpenditure} currency={mainCurrency} /></dd>
        </div>
        <div>
          <dt className="type-caption text-muted">Tightest date</dt>
          <dd className="type-body-strong mt-0.5 text-ink">
            {result.bottleneckDate ? `${bottleneckName} · ${fullDay(result.bottleneckDate)}` : 'No shortfall'}
          </dd>
        </div>
      </dl>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedControl
          items={filters}
          activeId={activeFilter}
          onChange={id => setFilter(id as RowFilter)}
          scrollable
        />
        {excludedIds.length > 0 && (
          <Button size="sm" variant="ghost" onPress={() => setExcludedIds([])}>
            Restore {excludedIds.length} paused
          </Button>
        )}
      </div>

      {visibleItems.length === 0 ? (
        <p className="type-body py-6 text-center text-muted">No goals in this view.</p>
      ) : (
        <ul className="divide-y divide-line border-t border-line">
          {visibleItems.map(item => {
            const sourceGoal = goals.find(g => g.id === item.goalId);
            const freq = sourceGoal?.frequency ?? 'monthly';
            const nextAmount = monthlyToFrequencyAmount(item.proposedNativeMonthly, freq);
            const isRecurringPace = item.fundingKind === 'scheduled' || item.fundingKind === 'ongoing';
            const hasPaceChange = isRecurringPace && !!sourceGoal && nextAmount > 0 && Math.abs(nextAmount - (sourceGoal.monthlyContribution ?? 0)) > 0.05;
            const isExpanded = expandedId === item.goalId;
            const tag = kindBadge(item);

            return (
              <li key={item.goalId} className="py-2">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    onClick={() => setExpandedId(isExpanded ? null : item.goalId)}
                    className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-3 rounded-[var(--radius-md)] py-1.5 text-left transition-colors hover:bg-inset/40"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="type-body-strong truncate text-ink">{item.goalName}</span>
                        {tag && <Badge tone={tag.tone}>{tag.label}</Badge>}
                        {!item.feasible && item.shortfall !== undefined && (
                          <span className="type-caption shrink-0 font-semibold tabular-nums text-attention-text">
                            −{formatCurrency(item.shortfall, mainCurrency)} short
                          </span>
                        )}
                      </div>
                      <p className="type-caption truncate text-muted">
                        {item.accountName}
                        {item.deadline ? ` · ${shortDay(item.deadline)}` : ''}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-3">
                      <span className="type-figure-row tabular-nums text-ink">
                        {isRecurringPace ? (
                          <>
                            <Amount value={item.proposedMonthly} currency={mainCurrency} />
                            <span className="type-caption font-normal text-muted">/mo</span>
                          </>
                        ) : (
                          <>
                            <Amount value={item.remainingFunding} currency={mainCurrency} />
                            <span className="type-caption font-normal text-muted"> due</span>
                          </>
                        )}
                      </span>
                      <Icon
                        name="arrow-down-01"
                        size={16}
                        className={cn('text-muted transition-transform', isExpanded && 'rotate-180')}
                      />
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center gap-1">
                    {hasPaceChange && sourceGoal && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onPress={() => {
                          onApplyGoalChange({ ...sourceGoal, monthlyContribution: nextAmount, frequency: freq });
                          toast.success(`Updated ${sourceGoal.name} to ${formatCurrency(nextAmount, sourceGoal.currency)}${frequencySuffix(freq)}`);
                        }}
                      >
                        Apply
                      </Button>
                    )}
                    <IconButton
                      icon="pause"
                      label={`Pause ${item.goalName} in scenario`}
                      onPress={() => setExcludedIds(prev => [...prev, item.goalId])}
                    />
                  </div>
                </div>

                {isExpanded && (
                  <div className="mt-2 ml-1 rounded-[var(--radius-lg)] bg-inset/60 px-3.5 py-3 space-y-2.5">
                    <p className="type-caption text-ink">{formatReason(item, mainCurrency)}</p>
                    {!item.feasible && item.transferHint && (
                      <p className="type-caption flex items-center gap-1.5 text-primary">
                        <Icon name="arrow-data-transfer-horizontal" size={14} className="shrink-0" />
                        <span>
                          {item.transferHint.coversFull
                            ? `Cover full shortfall from ${item.transferHint.fromAccountName} (${formatCurrency(item.transferHint.available, mainCurrency)} spare above buffer).`
                            : `${item.transferHint.fromAccountName} has ${formatCurrency(item.transferHint.available, mainCurrency)} spare above buffer to help cover this.`}
                        </span>
                      </p>
                    )}
                    {!item.feasible && (
                      <div className="flex flex-wrap items-center gap-2">
                        {item.tradeoffs.delayDate && sourceGoal && sourceGoal.type === 'one-time' ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            onPress={() => setAdjustments(prev => ({ ...prev, [item.goalId]: { ...prev[item.goalId], date: item.tradeoffs.delayDate } }))}
                          >
                            Test delay to {fullDay(item.tradeoffs.delayDate)}
                          </Button>
                        ) : !item.tradeoffs.delayDate && item.fundingKind !== 'ongoing' && (
                          <span className="type-caption text-muted">Not affordable within the 12-month forecast.</span>
                        )}
                        {item.tradeoffs.reducedTarget !== undefined && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onPress={() => setAdjustments(prev => ({ ...prev, [item.goalId]: { ...prev[item.goalId], amount: item.tradeoffs.reducedTarget } }))}
                          >
                            Test target {formatCurrency(Math.round(item.tradeoffs.reducedTarget), sourceGoal?.currency ?? mainCurrency)}
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          onPress={() => setExcludedIds(prev => [...prev, item.goalId])}
                        >
                          Pause in scenario
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};

export default GoalOptimizerPanel;
