import React from 'react';
import type { Currency } from '../../types';
import type { CashFlowHorizonItem, ConfidenceLevel } from '../../utils/dashboardPhase4Model';
import Icon from '../ui/Icon';
import { Button } from '../ui/Actions';
import { Amount } from '../ui/Money';
import { cn } from '../../lib/utils';

const CONFIDENCE_DOT: Record<ConfidenceLevel, string> = {
  high: 'bg-money-in',
  medium: 'bg-amber',
  low: 'bg-money-out',
};

const CONFIDENCE_LABEL: Record<ConfidenceLevel, string> = {
  high: 'High confidence',
  medium: 'Medium confidence',
  low: 'Low confidence',
};

interface CashFlowSnapshotWidgetProps {
  horizons: CashFlowHorizonItem[];
  currency: Currency;
  eurToDisplay: (eur: number) => number;
  onOpenPlanning: () => void;
  size?: 's' | 'm' | 'l';
}

const CashFlowSnapshotWidget: React.FC<CashFlowSnapshotWidgetProps> = ({
  horizons,
  currency,
  eurToDisplay,
  onOpenPlanning,
  size = 'l',
}) => {
  const displayed = size === 's' ? horizons.slice(0, 2) : horizons;

  return (
    <div className="flex h-full flex-col justify-between gap-3">
      <div className={cn('grid gap-2.5', size === 's' ? 'grid-cols-2' : 'grid-cols-2 @lg:grid-cols-4')}>
        {displayed.map(item => {
          const isToday = item.id === 'today';
          return (
            <button
              key={item.id}
              type="button"
              onClick={onOpenPlanning}
              className={cn(
                'flex min-w-0 cursor-pointer flex-col justify-between gap-1.5 rounded-[var(--radius-lg)] p-3 text-left transition-colors',
                isToday ? 'bg-primary-soft/60 hover:bg-primary-soft' : 'bg-inset/70 hover:bg-inset',
              )}
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="type-caption font-bold text-muted">{item.label}</span>
                <span
                  title={CONFIDENCE_LABEL[item.confidence]}
                  aria-label={CONFIDENCE_LABEL[item.confidence]}
                  className="inline-flex items-center gap-1"
                >
                  <span className={cn('size-2 rounded-full', CONFIDENCE_DOT[item.confidence])} />
                </span>
              </div>

              <div className="type-figure-row truncate text-ink">
                <Amount value={eurToDisplay(item.balance)} currency={currency} />
              </div>

              <div className="flex items-center gap-1 type-caption text-muted">
                {isToday ? (
                  <span>Cash balance</span>
                ) : (
                  <>
                    <Icon
                      name={item.trend === 'up' ? 'trending_up' : item.trend === 'down' ? 'trending_down' : 'arrow_forward'}
                      size={13}
                      className={item.trend === 'up' ? 'text-money-in' : item.trend === 'down' ? 'text-money-out' : 'text-muted'}
                    />
                    <Amount value={eurToDisplay(item.delta)} currency={currency} tone="flow" />
                  </>
                )}
              </div>
            </button>
          );
        })}
      </div>

      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-3 type-caption text-muted">
          <span className="inline-flex items-center gap-1"><span className="size-1.5 rounded-full bg-money-in" />High</span>
          <span className="inline-flex items-center gap-1"><span className="size-1.5 rounded-full bg-amber" />Watch</span>
          <span className="inline-flex items-center gap-1"><span className="size-1.5 rounded-full bg-money-out" />Low</span>
        </div>
        <Button size="sm" variant="ghost" icon="chevron_right" onPress={onOpenPlanning}>
          Planning
        </Button>
      </div>
    </div>
  );
};

export default CashFlowSnapshotWidget;
