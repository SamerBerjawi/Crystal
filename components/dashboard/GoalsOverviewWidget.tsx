import React from 'react';
import type { Currency } from '../../types';
import type { GoalsOverviewResult } from '../../utils/dashboardPhase5Model';
import { Button } from '../ui/Actions';
import { Badge } from '../ui/Display';
import { Amount } from '../ui/Money';
import { EmptyState } from '../ui/States';
import { cn } from '../../lib/utils';

interface GoalsOverviewWidgetProps {
  overview: GoalsOverviewResult;
  currency: Currency;
  eurToDisplay: (eur: number) => number;
  onOpenGoals: () => void;
  size?: 's' | 'm' | 'l';
}

const GoalsOverviewWidget: React.FC<GoalsOverviewWidgetProps> = ({
  overview,
  currency,
  eurToDisplay,
  onOpenGoals,
  size = 'l',
}) => {
  if (overview.items.length === 0) {
    return (
      <EmptyState
        icon="target"
        title="No goals yet"
        description="Create a goal to track milestones and ETA."
        actionLabel="Goals"
        onAction={onOpenGoals}
        className="h-full py-4"
      />
    );
  }

  const displayed = overview.items.slice(0, size === 's' ? 2 : 4);

  return (
    <div className="flex h-full flex-col justify-between gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="type-figure-row text-ink">
            <Amount value={eurToDisplay(overview.totalSaved)} currency={currency} />
            <span className="type-caption mx-1 text-muted">/</span>
            <span className="type-body text-muted">
              <Amount value={eurToDisplay(overview.totalTarget)} currency={currency} />
            </span>
          </div>
          <Badge tone="positive">{overview.overallPct}%</Badge>
        </div>

        <Button size="sm" variant="ghost" icon="chevron_right" onPress={onOpenGoals}>
          Goals
        </Button>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-2.5 @md:grid-cols-2">
        {displayed.map(goal => (
          <button
            key={goal.id}
            type="button"
            onClick={onOpenGoals}
            className="flex min-w-0 cursor-pointer flex-col justify-between gap-2 rounded-[var(--radius-lg)] bg-inset/70 p-3 text-left transition-colors hover:bg-inset"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <Badge tone={goal.done ? 'positive' : 'neutral'} className="h-5 px-2">{goal.tag}</Badge>
                <span className="type-body-strong truncate text-ink">{goal.name}</span>
              </div>
              <span className="type-caption shrink-0 font-bold text-ink tabular-nums">{goal.pct}%</span>
            </div>

            <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface">
              <div
                className={cn('h-full rounded-full transition-all', goal.done ? 'bg-money-in' : 'bg-primary')}
                style={{ width: `${Math.min(100, goal.pct)}%` }}
              />
            </div>

            <div className="flex items-center justify-between gap-2 type-caption text-muted">
              <span className="truncate">
                {goal.done ? (
                  'Reached'
                ) : (
                  <>Next: <strong className="text-ink">{goal.nextMilestonePct}%</strong></>
                )}
              </span>
              {goal.etaLabel && (
                <span className="shrink-0 font-semibold text-ink">{goal.etaLabel}</span>
              )}
            </div>
          </button>
        ))}
      </div>
    </div>
  );
};

export default GoalsOverviewWidget;
