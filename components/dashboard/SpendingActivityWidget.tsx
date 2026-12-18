import React, { useState } from 'react';
import type { Currency } from '../../types';
import { parseLocalDate } from '../../utils';
import type { SpendingActivityResult } from '../../utils/dashboardPhase5Model';
import { Button } from '../ui/Actions';
import { Badge } from '../ui/Display';
import { Amount } from '../ui/Money';
import { EmptyState } from '../ui/States';
import { cn } from '../../lib/utils';

type SpendingTab = 'activity' | 'largest' | 'categories' | 'merchants';

const HEAT_LEVEL_CLASS: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: 'bg-inset',
  1: 'bg-primary-soft',
  2: 'bg-amber-soft',
  3: 'bg-amber',
  4: 'bg-money-out',
};

interface SpendingActivityWidgetProps {
  activity: SpendingActivityResult;
  currency: Currency;
  eurToDisplay: (eur: number) => number;
  onOpenReports: () => void;
  size?: 's' | 'm' | 'l';
}

const formatShortDate = (iso: string) =>
  parseLocalDate(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

const SpendingActivityWidget: React.FC<SpendingActivityWidgetProps> = ({
  activity,
  currency,
  eurToDisplay,
  onOpenReports,
}) => {
  const [tab, setTab] = useState<SpendingTab>('activity');

  if (activity.total30d <= 0) {
    return (
      <EmptyState
        icon="bar_chart"
        title="No spending activity"
        description="Recent purchases and trends appear here."
        actionLabel="Reports"
        onAction={onOpenReports}
        className="h-full py-4"
      />
    );
  }

  const maxDaily = Math.max(1, ...activity.dailyTrend.map(d => d.amount));
  const maxCat = Math.max(1, ...activity.categoryChanges.map(c => c.current));

  return (
    <div className="flex h-full flex-col justify-between gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 rounded-full bg-inset p-0.5">
          {([
            { id: 'activity', label: 'Activity' },
            { id: 'largest', label: 'Largest' },
            { id: 'categories', label: 'Categories' },
            { id: 'merchants', label: 'Merchants' },
          ] as const).map(item => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={cn(
                'h-7 cursor-pointer rounded-full px-2.5 type-caption font-semibold transition-colors',
                tab === item.id ? 'bg-pill text-on-pill' : 'text-muted hover:text-ink',
              )}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 type-caption text-muted">
          <span>30d <strong className="text-ink"><Amount value={eurToDisplay(activity.total30d)} currency={currency} /></strong></span>
          <span>·</span>
          <span><strong className="text-ink"><Amount value={eurToDisplay(activity.avgDaily)} currency={currency} /></strong>/d</span>
        </div>
      </div>

      {tab === 'activity' && (
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 @md:grid-cols-2">
          <div className="flex flex-col justify-between rounded-[var(--radius-lg)] bg-inset/60 p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="type-caption font-semibold text-muted">28d heatmap</span>
              <div className="flex items-center gap-1" aria-hidden="true">
                {([0, 1, 2, 3, 4] as const).map(lvl => (
                  <span key={lvl} className={cn('size-2 rounded-xs', HEAT_LEVEL_CLASS[lvl])} />
                ))}
              </div>
            </div>
            <div className="grid grid-cols-7 gap-1.5">
              {activity.heatmapDays.map(day => (
                <div
                  key={day.date}
                  title={`${formatShortDate(day.date)}: ${Math.round(eurToDisplay(day.amount))}`}
                  className={cn(
                    'flex h-6 items-center justify-center rounded-[var(--radius-sm)] type-caption tabular-nums',
                    HEAT_LEVEL_CLASS[day.level],
                    day.level >= 4 ? 'text-on-danger font-bold' : day.level > 0 ? 'text-ink font-semibold' : 'text-muted',
                  )}
                >
                  {day.dayOfMonth}
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-col justify-between rounded-[var(--radius-lg)] bg-inset/60 p-3">
            <span className="type-caption font-semibold text-muted">14d daily pace</span>
            <div className="mt-2 flex h-24 items-end gap-1">
              {activity.dailyTrend.map(bar => {
                const heightPct = bar.amount > 0 ? Math.max(10, Math.round((bar.amount / maxDaily) * 100)) : 4;
                return (
                  <div key={bar.date} className="flex flex-1 flex-col items-center gap-1">
                    <div className="flex w-full flex-1 items-end">
                      <span
                        className={cn('w-full rounded-t-xs', bar.amount > 0 ? 'bg-primary' : 'bg-line')}
                        style={{ height: `${heightPct}%` }}
                        title={`${formatShortDate(bar.date)}`}
                      />
                    </div>
                    <span className="type-caption text-muted">{bar.label}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {tab === 'largest' && (
        <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto">
          {activity.largestPurchases.map(item => (
            <li key={item.id} className="flex items-center justify-between gap-2 py-2">
              <div className="min-w-0">
                <p className="type-body-strong truncate text-ink">{item.merchant}</p>
                <p className="type-caption truncate text-muted">{item.category} · {formatShortDate(item.date)}</p>
              </div>
              <span className="type-figure-row shrink-0 text-ink">
                <Amount value={eurToDisplay(-item.amount)} currency={currency} tone="loss" />
              </span>
            </li>
          ))}
        </ul>
      )}

      {tab === 'categories' && (
        <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto">
          {activity.categoryChanges.map(cat => (
            <li key={cat.category} className="space-y-1">
              <div className="flex items-center justify-between gap-2 type-caption">
                <span className="truncate font-semibold text-ink">{cat.category}</span>
                <div className="flex shrink-0 items-center gap-1.5">
                  {cat.deltaPct !== null && (
                    <Badge tone={cat.deltaPct > 10 ? 'negative' : cat.deltaPct < -10 ? 'positive' : 'neutral'} className="h-5 px-2">
                      {cat.deltaPct > 0 ? `+${cat.deltaPct}%` : `${cat.deltaPct}%`}
                    </Badge>
                  )}
                  <span className="font-bold text-ink tabular-nums">
                    <Amount value={eurToDisplay(cat.current)} currency={currency} />
                  </span>
                </div>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-inset">
                <div
                  className="h-full rounded-full bg-primary"
                  style={{ width: `${Math.max(4, Math.round((cat.current / maxCat) * 100))}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}

      {tab === 'merchants' && (
        <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto">
          {activity.topMerchants.map(m => (
            <li key={m.merchant} className="flex items-center justify-between gap-2 py-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className="type-body-strong truncate text-ink">{m.merchant}</span>
                <Badge tone="neutral" className="h-5 px-2">{m.count}×</Badge>
              </div>
              <span className="type-figure-row shrink-0 text-ink">
                <Amount value={eurToDisplay(m.total)} currency={currency} />
              </span>
            </li>
          ))}
        </ul>
      )}

      <div className="flex justify-end">
        <Button size="sm" variant="ghost" icon="chevron_right" onPress={onOpenReports}>
          Reports
        </Button>
      </div>
    </div>
  );
};

export default SpendingActivityWidget;
