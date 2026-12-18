import React from 'react';
import type { Currency } from '../../types';
import type { InvestmentSnapshotResult } from '../../utils/dashboardPhase5Model';
import { Button } from '../ui/Actions';
import { Badge } from '../ui/Display';
import { Amount } from '../ui/Money';
import { EmptyState } from '../ui/States';

interface InvestmentSnapshotWidgetProps {
  snapshot: InvestmentSnapshotResult;
  currency: Currency;
  eurToDisplay: (eur: number) => number;
  onOpenInvestments: () => void;
  size?: 's' | 'm' | 'l';
}

const formatSignedPct = (pct: number | null) => {
  if (pct === null) return null;
  const sign = pct > 0 ? '+' : '';
  return `${sign}${pct.toFixed(1)}%`;
};

const InvestmentSnapshotWidget: React.FC<InvestmentSnapshotWidgetProps> = ({
  snapshot,
  currency,
  eurToDisplay,
  onOpenInvestments,
  size = 'l',
}) => {
  if (snapshot.portfolioValue <= 0 && snapshot.holdingsCount === 0) {
    return (
      <EmptyState
        icon="show_chart"
        title="No investments yet"
        description="Add a holding to track portfolio value and returns."
        actionLabel="Investments"
        onAction={onOpenInvestments}
        className="h-full py-4"
      />
    );
  }

  const dailyPctText = formatSignedPct(snapshot.dailyChangePct);
  const monthlyPctText = formatSignedPct(snapshot.monthlyReturnPct);

  return (
    <div className="flex h-full flex-col justify-between gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="type-figure-lg text-ink">
            <Amount value={eurToDisplay(snapshot.portfolioValue)} currency={currency} />
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {snapshot.dailyChange !== null && (
              <Badge tone={snapshot.dailyChange >= 0 ? 'positive' : 'negative'}>
                <span>1D</span>
                <Amount value={eurToDisplay(snapshot.dailyChange)} currency={currency} tone="flow" />
                {dailyPctText && <span className="tabular-nums">({dailyPctText})</span>}
              </Badge>
            )}
            {snapshot.monthlyReturn !== null && (
              <Badge tone={snapshot.monthlyReturn >= 0 ? 'positive' : 'negative'}>
                <span>1M</span>
                <Amount value={eurToDisplay(snapshot.monthlyReturn)} currency={currency} tone="flow" />
                {monthlyPctText && <span className="tabular-nums">({monthlyPctText})</span>}
              </Badge>
            )}
          </div>
        </div>

        <Button size="sm" variant="ghost" icon="chevron_right" onPress={onOpenInvestments}>
          Investments
        </Button>
      </div>

      {snapshot.allocation.length > 0 && (
        <div className="space-y-1.5">
          <div aria-hidden="true" className="flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-inset">
            {snapshot.allocation.map(slice => (
              <span
                key={slice.label}
                style={{ width: `${Math.max(4, slice.pct)}%`, backgroundColor: slice.color }}
                className="h-full"
                title={`${slice.label}: ${slice.pct}%`}
              />
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {snapshot.allocation.map(slice => (
              <span key={slice.label} className="inline-flex items-center gap-1.5 type-caption text-muted">
                <span aria-hidden="true" className="size-2 rounded-full" style={{ backgroundColor: slice.color }} />
                <span className="font-semibold text-ink">{slice.label}</span>
                <span className="tabular-nums">{slice.pct}%</span>
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 gap-2 @md:grid-cols-4">
        <div className="rounded-[var(--radius-md)] bg-inset/70 p-2.5">
          <span className="type-caption block text-muted">Dividend / yr</span>
          <span className="type-body-strong mt-0.5 block text-ink">
            <Amount value={eurToDisplay(snapshot.dividendForecast12m)} currency={currency} />
          </span>
        </div>

        <div className="rounded-[var(--radius-md)] bg-inset/70 p-2.5">
          <span className="type-caption block text-muted">Largest</span>
          <span className="type-body-strong mt-0.5 block truncate text-ink">
            {snapshot.largestPosition ? `${snapshot.largestPosition.symbol} · ${snapshot.largestPosition.pct}%` : '—'}
          </span>
        </div>

        {size !== 's' && (
          <>
            <div className="rounded-[var(--radius-md)] bg-money-in-soft/60 p-2.5">
              <span className="type-caption block text-muted">Best</span>
              <span className="type-body-strong mt-0.5 block truncate text-ink tabular-nums">
                {snapshot.bestPerformer
                  ? `${snapshot.bestPerformer.symbol} ${snapshot.bestPerformer.returnPct >= 0 ? '+' : ''}${snapshot.bestPerformer.returnPct}%`
                  : '—'}
              </span>
            </div>

            <div className="rounded-[var(--radius-md)] bg-money-out-soft/60 p-2.5">
              <span className="type-caption block text-muted">Worst</span>
              <span className="type-body-strong mt-0.5 block truncate text-ink tabular-nums">
                {snapshot.worstPerformer
                  ? `${snapshot.worstPerformer.symbol} ${snapshot.worstPerformer.returnPct >= 0 ? '+' : ''}${snapshot.worstPerformer.returnPct}%`
                  : '—'}
              </span>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default InvestmentSnapshotWidget;
