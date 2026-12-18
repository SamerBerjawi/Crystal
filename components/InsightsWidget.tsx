import React from 'react';
import type { Page } from '../types';
import type { Insight, InsightKind } from '../utils/insightsModel';
import { IconButton } from './ui/Actions';
import { Badge } from './ui/Display';
import { Popover } from './ui/Overlays';
import { EmptyState } from './ui/States';
import { fitRows, useWidgetBox } from './ui/WidgetGrid';

const KIND_META: Record<InsightKind, { label: string; icon: string }> = {
  cashFlow: { label: 'Cash flow', icon: 'warning' },
  idleCash: { label: 'Idle cash', icon: 'wallet' },
  spendingAnomaly: { label: 'Spending', icon: 'trending_up' },
  savingsRate: { label: 'Savings rate', icon: 'savings' },
  subscriptions: { label: 'Subscriptions', icon: 'repeat' },
  recordMonth: { label: 'Record', icon: 'target' },
  incomeIncrease: { label: 'Income', icon: 'arrow_downward' },
  largePurchase: { label: 'Large spend', icon: 'shopping_bag' },
};

export interface InsightsWidgetProps {
  insights: Insight[];
  onDismiss: (id: string) => void;
  onNavigate?: (page: Page) => void;
}

const InsightsWidget: React.FC<InsightsWidgetProps> = ({ insights, onDismiss, onNavigate }) => {
  const box = useWidgetBox();
  const fit = fitRows(box, 58, 5);
  const count = box.height === 0 || fit >= insights.length - 1 ? insights.length : Math.max(1, fit - 1);
  const hidden = insights.length - count;

  if (insights.length === 0) {
    return (
      <EmptyState
        icon="lightbulb"
        title="All quiet"
        description="Cash alerts and anomalies appear here."
        className="h-full py-4"
      />
    );
  }

  return (
    <div className="flex h-full flex-col">
      <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto">
        {insights.slice(0, count).map(insight => {
          const meta = KIND_META[insight.kind];
          return (
            <li key={insight.id} className="flex items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <Badge tone={insight.tone} icon={meta.icon} className="shrink-0">{meta.label}</Badge>
                <span className="type-body-strong truncate text-ink">{insight.title}</span>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                {insight.metric && (
                  <span className="rounded-full bg-inset px-2 py-0.5 type-caption font-bold text-ink tabular-nums">
                    {insight.metric}
                  </span>
                )}
                <Popover
                  title={meta.label}
                  placement="bottom end"
                  trigger={<IconButton icon="info" label={`Details for ${insight.title}`} iconSize={15} />}
                >
                  <div className="w-60 space-y-2">
                    <p className="type-body-strong text-ink">{insight.title}</p>
                    <p className="type-caption text-muted">{insight.body}</p>
                  </div>
                </Popover>
                {insight.page && onNavigate && (
                  <IconButton
                    icon="arrow_forward"
                    label={`Open ${insight.page}`}
                    iconSize={15}
                    onPress={() => onNavigate(insight.page!)}
                  />
                )}
                <IconButton
                  icon="close"
                  label={`Dismiss ${insight.title}`}
                  iconSize={15}
                  onPress={() => onDismiss(insight.id)}
                />
              </div>
            </li>
          );
        })}
      </ul>
      {hidden > 0 && <p className="type-caption mt-2 shrink-0 text-muted">+{hidden} more</p>}
    </div>
  );
};

export default InsightsWidget;
