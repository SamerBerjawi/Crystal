import React, { useMemo, useState } from 'react';
import { toast } from 'sonner';
import type { Account, FinancialGoal } from '../types';
import { getMainCurrency, parseLocalDate } from '../utils';
import type { ForecastDay } from '../utils/forecastModel';
import { GOAL_PRIORITY_LABELS, type ReserveReconciliationResult } from '../utils/goalReserves';
import { optimizeGoalFunding, type GoalScenarioAdjustment, type OptimizerStrategy } from '../utils/goalOptimizer';
import { Button } from './ui/Actions';
import { Badge } from './ui/Display';
import { Amount } from './ui/Money';
import SegmentedControl from './ui/SegmentedControl';

interface Props {
  goals: FinancialGoal[];
  activeGoalIds: string[];
  accounts: Account[];
  days: ForecastDay[];
  today: Date;
  globalCushion: number;
  reserveSummary: ReserveReconciliationResult;
  goalOrder: string[];
  convert: (amount: number, currency: string) => number;
  onApplyGoalChange: (goal: FinancialGoal) => void;
}

const STRATEGIES = [
  { id: 'constant', label: 'Constant pace' },
  { id: 'flexible', label: 'Flexible' },
  { id: 'priority', label: 'Priority-first' },
];

const shortDay = (date?: string) =>
  date ? parseLocalDate(date).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

export const GoalOptimizerPanel: React.FC<Props> = ({
  goals,
  activeGoalIds,
  accounts,
  days,
  today,
  globalCushion,
  reserveSummary,
  goalOrder,
  convert,
  onApplyGoalChange,
}) => {
  const [strategy, setStrategy] = useState<OptimizerStrategy>('constant');
  const [excludedIds, setExcludedIds] = useState<string[]>([]);
  const [adjustments, setAdjustments] = useState<Record<string, GoalScenarioAdjustment>>({});

  const result = useMemo(
    () =>
      optimizeGoalFunding({
        goals,
        activeGoalIds,
        accounts,
        days,
        today,
        globalCushion,
        reserveSummary,
        convert,
        goalOrder,
        strategy,
        excludedGoalIds: excludedIds,
        adjustments,
      }),
    [goals, activeGoalIds, accounts, days, today, globalCushion, reserveSummary, convert, goalOrder, strategy, excludedIds, adjustments],
  );

  if (result.items.length === 0 && excludedIds.length === 0) return null;

  const mainCurrency = getMainCurrency();
  const hasOverlay = excludedIds.length > 0 || Object.keys(adjustments).length > 0;

  return (
    <section aria-label="Funding optimizer" className="surface-card rounded-[var(--radius-xl)] border border-line p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="type-card-title text-ink font-semibold">Funding optimizer</h2>
            <Badge tone={result.feasible ? 'positive' : 'attention'}>
              {result.feasible ? 'Feasible on projected cash' : `${result.infeasibleCount} ${result.infeasibleCount === 1 ? 'goal' : 'goals'} strained`}
            </Badge>
            {hasOverlay && <Badge tone="blue">Scenario overlay active</Badge>}
          </div>
          <p className="type-caption text-muted mt-0.5">
            Simulated from dated forecast balances and cash cushion — nothing changes saved goals until you click Apply.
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
              }}
            >
              Reset overlay
            </Button>
          )}
          <SegmentedControl
            items={STRATEGIES}
            activeId={strategy}
            onChange={id => setStrategy(id as OptimizerStrategy)}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-line/60 bg-inset/70 p-3.5">
          <span className="type-caption block text-[11px] font-semibold uppercase tracking-wider text-muted">Proposed monthly funding</span>
          <span className="type-figure-lg mt-0.5 block text-ink"><Amount value={result.totalFundingMonthly} currency={mainCurrency} /></span>
        </div>
        <div className="rounded-xl border border-line/60 bg-inset/70 p-3.5">
          <span className="type-caption block text-[11px] font-semibold uppercase tracking-wider text-muted">Planned goal expenditure</span>
          <span className="type-figure-lg mt-0.5 block text-ink"><Amount value={result.totalScheduledExpenditure} currency={mainCurrency} /></span>
        </div>
        <div className="rounded-xl border border-line/60 bg-inset/70 p-3.5">
          <span className="type-caption block text-[11px] font-semibold uppercase tracking-wider text-muted">Tightest checkpoint</span>
          <span className="type-body-strong mt-1 block text-ink">
            {result.bottleneckDate
              ? `${accounts.find(a => a.id === result.bottleneckAccountId)?.name ?? 'Cash'} on ${shortDay(result.bottleneckDate)}`
              : 'No liquidity breach'}
          </span>
        </div>
      </div>

      <ul className="divide-y divide-line">
        {result.items.map(item => {
          const sourceGoal = goals.find(g => g.id === item.goalId);
          return (
            <li key={item.goalId} className="py-3 space-y-2">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="type-body-strong text-ink">{item.goalName}</span>
                    <Badge tone="neutral">{GOAL_PRIORITY_LABELS[item.priority]}</Badge>
                    <Badge tone={item.feasible ? 'positive' : 'attention'}>
                      {item.feasible ? 'Feasible' : 'Shortfall'}
                    </Badge>
                  </div>
                  <p className="type-caption text-muted mt-0.5">
                    {item.accountName}
                    {item.deadline ? ` · due ${shortDay(item.deadline)}` : ''}
                    {item.projectedAccountMin !== undefined && (
                      <> · lowest projected <Amount value={item.projectedAccountMin} currency={mainCurrency} /></>
                    )}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="type-figure-row text-ink">
                    <Amount value={item.proposedMonthly} currency={mainCurrency} />/mo
                  </span>
                  {sourceGoal && Math.abs(item.proposedNativeMonthly - (sourceGoal.monthlyContribution ?? 0)) > 0.05 && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onPress={() => {
                        onApplyGoalChange({ ...sourceGoal, monthlyContribution: item.proposedNativeMonthly, frequency: 'monthly' });
                        toast.success(`Updated ${sourceGoal.name} contribution to ${item.proposedNativeMonthly}/mo`);
                      }}
                    >
                      Apply pace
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
              </div>

              <p className="type-caption text-ink">{item.reason}</p>

              {!item.feasible && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {item.tradeoffs.delayDate && sourceGoal && sourceGoal.type === 'one-time' && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onPress={() => setAdjustments(prev => ({ ...prev, [item.goalId]: { ...prev[item.goalId], date: item.tradeoffs.delayDate } }))}
                    >
                      Simulate delay to {shortDay(item.tradeoffs.delayDate)}
                    </Button>
                  )}
                  {item.tradeoffs.reducedTarget !== undefined && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onPress={() => setAdjustments(prev => ({ ...prev, [item.goalId]: { ...prev[item.goalId], amount: item.tradeoffs.reducedTarget } }))}
                    >
                      Simulate target {Math.round(item.tradeoffs.reducedTarget)}
                    </Button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {excludedIds.length > 0 && (
        <p className="type-caption text-muted">
          {excludedIds.length} paused in scenario overlay.{' '}
          <button type="button" className="underline text-ink" onClick={() => setExcludedIds([])}>
            Restore paused
          </button>
        </p>
      )}
    </section>
  );
};

export default GoalOptimizerPanel;
