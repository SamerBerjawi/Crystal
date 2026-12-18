import React from 'react';
import { Button as AriaButton } from 'react-aria-components';
import type { FinancialHealthResult, HealthTone } from '../../utils/financialHealthModel';
import Icon from '../ui/Icon';
import { IconButton } from '../ui/Actions';
import { Badge } from '../ui/Display';
import { Popover } from '../ui/Overlays';
import { StatGauge } from '../ui/StatGauge';
import { cn } from '../../lib/utils';

const DOT_CLASS: Record<HealthTone, string> = {
  pine: 'bg-money-in',
  amber: 'bg-amber',
  loss: 'bg-money-out',
};

const BAR_CLASS: Record<HealthTone, string> = {
  pine: 'bg-money-in',
  amber: 'bg-amber',
  loss: 'bg-money-out',
};

const BADGE_TONE: Record<HealthTone, 'positive' | 'attention' | 'negative'> = {
  pine: 'positive',
  amber: 'attention',
  loss: 'negative',
};

interface FinancialHealthWidgetProps {
  health: FinancialHealthResult;
  size?: 's' | 'm' | 'l';
}

const FinancialHealthWidget: React.FC<FinancialHealthWidgetProps> = ({ health, size = 'l' }) => {
  const gaugeSize = size === 's' ? 104 : 132;

  return (
    <div className={cn('flex h-full gap-5', size === 's' ? 'flex-col items-center' : 'flex-col @md:flex-row @md:items-center')}>
      <div className="flex shrink-0 flex-col items-center gap-2">
        <div className="relative">
          <StatGauge
            fill={health.score}
            tone={health.tone}
            display={health.score}
            caption={health.status}
            size={gaugeSize}
            label="Financial health score"
          />
          <div className="absolute -top-1 -right-1">
            <Popover
              title="Score formula"
              placement="bottom start"
              trigger={<IconButton icon="info" label="How financial health score is calculated" iconSize={16} />}
            >
              <div className="w-64 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="type-label text-ink">Weighted score</span>
                  <Badge tone={BADGE_TONE[health.tone]}>{health.score} / 100</Badge>
                </div>
                <ul className="divide-y divide-line">
                  {health.pillars.map(p => (
                    <li key={p.id} className="flex items-center justify-between gap-2 py-1.5 type-caption">
                      <span className="truncate text-ink">{p.label}</span>
                      <span className="shrink-0 text-muted tabular-nums">
                        {Math.round(p.weight * 100)}% × {p.score}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </Popover>
          </div>
        </div>
      </div>

      <div className="grid min-w-0 flex-1 grid-cols-1 gap-1.5 @lg:grid-cols-2 @lg:gap-x-4">
        {health.pillars.map(pillar => (
          <Popover
            key={pillar.id}
            title={pillar.label}
            placement="bottom end"
            trigger={
              <AriaButton className="flex w-full cursor-pointer items-center gap-2.5 rounded-[var(--radius-md)] px-2 py-1.5 text-left transition-colors hover:bg-inset">
                <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', DOT_CLASS[pillar.tone])} />
                <div className="min-w-0 flex-1">
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <span className="type-caption truncate font-semibold text-ink">{pillar.label}</span>
                    <span className="type-caption shrink-0 text-muted tabular-nums">{pillar.reading}</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-inset">
                    <div
                      className={cn('h-full rounded-full transition-all', BAR_CLASS[pillar.tone])}
                      style={{ width: `${pillar.score}%` }}
                    />
                  </div>
                </div>
                <span className="type-caption w-7 shrink-0 text-right font-bold text-ink tabular-nums">
                  {pillar.score}
                </span>
                <Icon name="info" size={13} className="shrink-0 text-muted" />
              </AriaButton>
            }
          >
            <div className="w-64 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="type-body-strong text-ink">{pillar.label}</span>
                <Badge tone={BADGE_TONE[pillar.tone]}>{pillar.score} / 100</Badge>
              </div>
              <div className="rounded-[var(--radius-md)] bg-inset px-2.5 py-2">
                <span className="type-caption block text-muted">Formula</span>
                <span className="type-caption font-semibold text-ink">{pillar.formula}</span>
              </div>
              <dl className="divide-y divide-line">
                <div className="flex items-center justify-between py-1.5 type-caption">
                  <dt className="text-muted">Weight</dt>
                  <dd className="font-semibold text-ink tabular-nums">{Math.round(pillar.weight * 100)}%</dd>
                </div>
                {pillar.inputs.map(input => (
                  <div key={input.label} className="flex items-center justify-between py-1.5 type-caption">
                    <dt className="text-muted">{input.label}</dt>
                    <dd className="font-semibold text-ink tabular-nums">{input.value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </Popover>
        ))}
      </div>
    </div>
  );
};

export default FinancialHealthWidget;
