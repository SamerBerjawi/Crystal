import React, { useMemo, useState } from 'react';
import type { Currency } from '../../types';
import { parseLocalDate } from '../../utils';
import type { UpcomingEventsSummary } from '../../utils/dashboardPhase4Model';
import Icon from '../ui/Icon';
import { Button } from '../ui/Actions';
import { Badge } from '../ui/Display';
import { Amount } from '../ui/Money';
import { EmptyState } from '../ui/States';
import { cn } from '../../lib/utils';

type FlowFilter = 'all' | 'in' | 'out';

interface UpcomingEventsWidgetProps {
  summary: UpcomingEventsSummary;
  currency: Currency;
  eurToDisplay: (eur: number) => number;
  onOpenSchedule: () => void;
  size?: 's' | 'm' | 'l';
}

const formatShortDate = (iso: string) =>
  parseLocalDate(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

const UpcomingEventsWidget: React.FC<UpcomingEventsWidgetProps> = ({
  summary,
  currency,
  eurToDisplay,
  onOpenSchedule,
  size = 'm',
}) => {
  const [filter, setFilter] = useState<FlowFilter>('all');
  const [groupFilter, setGroupFilter] = useState<string>('all');

  const baseList = filter === 'in' ? summary.incoming : filter === 'out' ? summary.outgoing : summary.all;
  const groups = useMemo(() => [...new Set(baseList.map(i => i.group))].slice(0, 4), [baseList]);
  const rows = useMemo(() => {
    const filtered = groupFilter === 'all' ? baseList : baseList.filter(i => i.group === groupFilter);
    return filtered.slice(0, size === 's' ? 4 : 8);
  }, [baseList, groupFilter, size]);

  if (summary.all.length === 0) {
    return (
      <EmptyState
        icon="calendar_check"
        title="No upcoming events"
        description="Next 30 days are clear."
        actionLabel="Schedule"
        onAction={onOpenSchedule}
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
            { id: 'in', label: `In (${summary.incoming.length})` },
            { id: 'out', label: `Out (${summary.outgoing.length})` },
          ] as const).map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => { setFilter(tab.id); setGroupFilter('all'); }}
              className={cn(
                'h-7 cursor-pointer rounded-full px-2.5 type-caption font-semibold transition-colors',
                filter === tab.id ? 'bg-pill text-on-pill' : 'text-muted hover:text-ink',
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <div className="type-caption font-semibold text-ink tabular-nums">
          <Amount value={eurToDisplay(summary.net)} currency={currency} tone="flow" />
        </div>
      </div>

      {groups.length > 1 && size !== 's' && (
        <div className="flex flex-wrap gap-1">
          <button
            type="button"
            onClick={() => setGroupFilter('all')}
            className={cn(
              'h-6 cursor-pointer rounded-full px-2 type-caption transition-colors',
              groupFilter === 'all' ? 'bg-primary-soft font-semibold text-ink' : 'bg-inset text-muted hover:text-ink',
            )}
          >
            All types
          </button>
          {groups.map(g => (
            <button
              key={g}
              type="button"
              onClick={() => setGroupFilter(g)}
              className={cn(
                'h-6 cursor-pointer rounded-full px-2 type-caption transition-colors',
                groupFilter === g ? 'bg-primary-soft font-semibold text-ink' : 'bg-inset text-muted hover:text-ink',
              )}
            >
              {g}
            </button>
          ))}
        </div>
      )}

      <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto">
        {rows.map(item => (
          <li key={item.id} className="flex items-center justify-between gap-2 py-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className={cn(
                'flex size-7 shrink-0 items-center justify-center rounded-full',
                item.direction === 'in' ? 'bg-money-in-soft text-money-in' : 'bg-inset text-muted',
              )}>
                <Icon name={item.direction === 'in' ? 'arrow_downward' : 'arrow_upward'} size={14} />
              </span>
              <div className="min-w-0">
                <p className="type-body-strong truncate text-ink">{item.description}</p>
                <div className="flex items-center gap-1.5 type-caption text-muted">
                  <span>{formatShortDate(item.date)}</span>
                  <span>·</span>
                  <span>{item.group}</span>
                  {item.overdue && <Badge tone="negative" className="h-4 px-1.5">Due</Badge>}
                </div>
              </div>
            </div>
            <span className="type-figure-row shrink-0 text-ink">
              <Amount value={eurToDisplay(item.amount)} currency={currency} tone="flow" />
            </span>
          </li>
        ))}
      </ul>

      <div className="flex justify-end pt-0.5">
        <Button size="sm" variant="ghost" icon="chevron_right" onPress={onOpenSchedule}>
          Schedule
        </Button>
      </div>
    </div>
  );
};

export default UpcomingEventsWidget;
