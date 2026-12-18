import React from 'react';
import type { Page } from '../../types';
import type { OpportunityConfidence, OpportunityItem } from '../../utils/opportunitiesModel';
import Icon from '../ui/Icon';
import { Button, IconButton } from '../ui/Actions';
import { Badge } from '../ui/Display';
import { Popover } from '../ui/Overlays';
import { EmptyState } from '../ui/States';
import { cn } from '../../lib/utils';

const CONFIDENCE_DOT: Record<OpportunityConfidence, string> = {
  high: 'bg-money-in',
  medium: 'bg-amber',
  low: 'bg-muted',
};

interface OpportunitiesWidgetProps {
  items: OpportunityItem[];
  onNavigate: (page: Page) => void;
  size?: 's' | 'm' | 'l';
}

const OpportunitiesWidget: React.FC<OpportunitiesWidgetProps> = ({
  items,
  onNavigate,
  size = 'l',
}) => {
  if (items.length === 0) {
    return (
      <EmptyState
        icon="lightbulb"
        title="No opportunities right now"
        description="Cash, debt, and subscription recommendations appear here."
        className="h-full py-4"
      />
    );
  }

  const displayed = items.slice(0, size === 's' ? 2 : 4);

  return (
    <div className="grid h-full grid-cols-1 gap-2.5 @md:grid-cols-2">
      {displayed.map(item => (
        <div
          key={item.id}
          className="flex min-w-0 items-center justify-between gap-2.5 rounded-[var(--radius-lg)] bg-inset/70 p-3"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary">
              <Icon name={item.icon} size={17} />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="type-body-strong truncate text-ink">{item.title}</span>
                <span
                  title={`${item.confidence} confidence`}
                  aria-label={`${item.confidence} confidence`}
                  className={cn('size-1.5 shrink-0 rounded-full', CONFIDENCE_DOT[item.confidence])}
                />
              </div>
              <div className="mt-1 flex items-center gap-1.5">
                <Badge tone={item.category === 'emergency' || item.category === 'rebalance' ? 'attention' : 'positive'}>
                  {item.impactLabel}
                </Badge>
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <Popover
              title={item.title}
              placement="bottom end"
              trigger={<IconButton icon="info" label={`Why ${item.title}`} iconSize={15} />}
            >
              <div className="w-64 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="type-body-strong text-ink">{item.impactLabel}</span>
                  <Badge tone="neutral">{item.confidence} confidence</Badge>
                </div>
                <p className="type-caption text-muted">{item.why}</p>
              </div>
            </Popover>
            <Button size="sm" variant="soft" onPress={() => onNavigate(item.page)}>
              {item.actionLabel}
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
};

export default OpportunitiesWidget;
