import React, { useMemo, useState } from 'react';
import type { Currency } from '../../types';
import { parseLocalDate } from '../../utils';
import type { TimelineDayGroup } from '../../utils/dashboardPhase4Model';
import { Button } from '../ui/Actions';
import { Amount } from '../ui/Money';
import { EmptyState } from '../ui/States';
import { cn } from '../../lib/utils';

type TimelineScope = 'all' | 'past' | 'today' | 'future';

interface FinancialTimelineWidgetProps {
  days: TimelineDayGroup[];
  currency: Currency;
  eurToDisplay: (eur: number) => number;
  onOpenTransactions: () => void;
  onOpenPlanning: () => void;
  size?: 's' | 'm' | 'l';
}

const formatDayHeading = (date: string, bucket: TimelineDayGroup['bucket']) => {
  if (bucket === 'today') return 'Today';
  return parseLocalDate(date).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
};

const FinancialTimelineWidget: React.FC<FinancialTimelineWidgetProps> = ({
  days,
  currency,
  eurToDisplay,
  onOpenTransactions,
  onOpenPlanning,
  size = 'm',
}) => {
  const [scope, setScope] = useState<TimelineScope>('all');

  const visibleDays = useMemo(() => {
    const filtered = scope === 'all' ? days : days.filter(d => d.bucket === scope);
    return filtered.slice(0, size === 's' ? 4 : 8);
  }, [days, scope, size]);

  if (days.length === 0) {
    return (
      <EmptyState
        icon="rows"
        title="No timeline events"
        description="Recent and upcoming movements appear here."
        actionLabel="Transactions"
        onAction={onOpenTransactions}
        className="h-full py-4"
      />
    );
  }

  return (
    <div className="flex h-full flex-col gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 rounded-full bg-inset p-0.5">
          {([
            { id: 'all', label: 'All' },
            { id: 'past', label: 'Past' },
            { id: 'today', label: 'Today' },
            { id: 'future', label: 'Future' },
          ] as const).map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setScope(tab.id)}
              className={cn(
                'h-7 cursor-pointer rounded-full px-2.5 type-caption font-semibold transition-colors',
                scope === tab.id ? 'bg-pill text-on-pill' : 'text-muted hover:text-ink',
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <Button size="sm" variant="ghost" onPress={onOpenTransactions}>Ledger</Button>
          <Button size="sm" variant="ghost" onPress={onOpenPlanning}>Planning</Button>
        </div>
      </div>

      {visibleDays.length === 0 ? (
        <div className="flex flex-1 items-center justify-center type-caption text-muted">
          Nothing in this window
        </div>
      ) : (
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
          {visibleDays.map(day => (
            <div key={day.date} className="relative border-l border-line pl-3">
              <div className="mb-1 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className={cn(
                      'size-2 -translate-x-[17px] rounded-full',
                      day.bucket === 'today' ? 'bg-primary' : day.bucket === 'future' ? 'bg-amber' : 'bg-line-strong',
                    )}
                  />
                  <span className={cn(
                    '-ml-2 rounded-full px-2 py-0.5 type-caption font-bold',
                    day.bucket === 'today' ? 'bg-primary-soft text-ink' : 'text-muted',
                  )}>
                    {formatDayHeading(day.date, day.bucket)}
                  </span>
                </span>
                <span className="type-caption font-semibold text-muted tabular-nums">
                  <Amount value={eurToDisplay(day.net)} currency={currency} tone="flow" />
                </span>
              </div>

              <ul className="space-y-1">
                {day.entries.slice(0, 4).map(entry => (
                  <li key={entry.id} className="flex items-center justify-between gap-2 py-0.5">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span
                        aria-hidden="true"
                        className={cn(
                          'size-1.5 shrink-0 rounded-full',
                          entry.source === 'posted' ? 'bg-money-in' : entry.source === 'goal' ? 'bg-primary' : 'bg-amber',
                        )}
                      />
                      <span className="type-body truncate text-ink">{entry.title}</span>
                    </div>
                    <span className="type-figure-row shrink-0 text-ink">
                      <Amount value={eurToDisplay(entry.amount)} currency={currency} tone="flow" />
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default FinancialTimelineWidget;
