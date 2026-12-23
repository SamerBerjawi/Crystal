import React, { useEffect, useState } from 'react';
import type { Currency, Duration, FinancialGoal, Page, Transaction } from '../../../types';
import type { FinancialHealthResult, HealthPillarId, HealthTone } from '../../../utils/financialHealthModel';
import type { InvestmentSnapshotResult } from '../../../utils/dashboardPhase5Model';
import { parseLocalDate, safeRound } from '../../../utils';
import { goalViews } from '../../../utils/budgetModel';
import { findHighestLeveragePillar, PILLAR_NUDGES, PILLAR_SHORT_LABELS } from './FinancialHealthBentoCard';
import { ALLOCATION_TONES } from './InvestmentSnapshotTreemapCard';
import type { KeyRatiosData } from './KeyRatiosVitalsCard';
import NetWorthBridgeWidget from '../../NetWorthBridgeWidget';
import {
  ORBITAL_ASSET_COLORS_DARK,
  ORBITAL_DEBT_COLORS_DARK,
  type AssetGroupEntry,
} from './AssetAllocationOrbitalCard';
import { GOAL_RING_COLORS_DARK } from './GoalsArcsCard';
import { computeWealthVelocitySeries } from './WealthVelocityAltitudeCard';
import { Amount } from '../../ui/Money';
import { Badge } from '../../ui/Display';
import Icon from '../../ui/Icon';
import { cn } from '../../../lib/utils';

const PILLAR_PAGES: Record<HealthPillarId, { page: Page; label: string }> = {
  liquidity: { page: 'Accounts', label: 'Accounts' },
  savingsRate: { page: 'Transactions', label: 'Transactions' },
  cashFlowStability: { page: 'Forecasting', label: 'Forecasting' },
  debtHealth: { page: 'Debt Payoff', label: 'Debt Payoff' },
  investmentHealth: { page: 'Investments', label: 'Investments' },
  goalProgress: { page: 'Goals', label: 'Goals' },
  forecastConfidence: { page: 'Forecasting', label: 'Forecasting' },
};

const BAR_COLORS: Record<HealthTone, string> = {
  pine: '#10B981',
  amber: '#F59E0B',
  loss: '#FB7185',
};

const BADGE_TONE: Record<HealthTone, 'positive' | 'attention' | 'negative'> = {
  pine: 'positive',
  amber: 'attention',
  loss: 'negative',
};

export interface FinancialHealthInspectorProps {
  health: FinancialHealthResult;
  initialPillarId?: string;
  onNavigate: (page: Page) => void;
}

/** Right-sidebar Inspector for Wealth #1 · Financial health. */
export const FinancialHealthInspector: React.FC<FinancialHealthInspectorProps> = ({
  health,
  initialPillarId,
  onNavigate,
}) => {
  const highestLeverage = findHighestLeveragePillar(health.pillars);
  const defaultExpanded = (initialPillarId as HealthPillarId | undefined) ?? highestLeverage?.pillar.id ?? null;
  const [expandedId, setExpandedId] = useState<HealthPillarId | null>(defaultExpanded);

  useEffect(() => {
    if (initialPillarId) {
      setExpandedId(initialPillarId as HealthPillarId);
    }
  }, [initialPillarId]);

  if (health.pillars.length === 0) {
    return (
      <p className="rounded-[18px] border border-line bg-inset/40 p-4 text-xs text-muted">
        Add accounts and transactions to calculate your 7-pillar financial health score.
      </p>
    );
  }

  const allStrong = health.pillars.every(p => p.score >= 75);

  return (
    <div className="space-y-5">
      {/* 1. Score Hero + Weighted Contribution Bar */}
      <div className="space-y-4 rounded-[22px] border border-line bg-inset/50 p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-muted">Overall score</span>
            <div className="mt-1 flex items-baseline gap-1.5 tabular-nums">
              <span className="text-4xl font-extrabold tracking-tight text-ink">{health.score}</span>
              <span className="text-sm font-semibold text-muted">/ 100</span>
            </div>
          </div>
          <Badge tone={BADGE_TONE[health.tone]}>{health.status}</Badge>
        </div>

        {/* Weighted 20/20/15/15/10/10/10% Contribution Strip */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-[11px] font-semibold text-muted">
            <span>Weight share by pillar</span>
            <span className="tabular-nums">100%</span>
          </div>
          <div className="flex h-3 w-full gap-0.5 overflow-hidden rounded-full bg-inset">
            {health.pillars.map(p => (
              <button
                key={p.id}
                type="button"
                title={`${p.label}: ${Math.round(p.weight * 100)}% weight, score ${p.score}`}
                onClick={() => setExpandedId(p.id)}
                className="h-full cursor-pointer transition-opacity hover:opacity-80"
                style={{
                  width: `${p.weight * 100}%`,
                  backgroundColor: BAR_COLORS[p.tone],
                  opacity: expandedId && expandedId !== p.id ? 0.45 : 1,
                }}
              />
            ))}
          </div>
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted">
            {health.pillars.map(p => (
              <span key={p.id} className="inline-flex items-center gap-1 tabular-nums">
                <span
                  aria-hidden="true"
                  className="size-1.5 rounded-full"
                  style={{ backgroundColor: BAR_COLORS[p.tone] }}
                />
                {PILLAR_SHORT_LABELS[p.id]} {Math.round(p.weight * 100)}%
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* 2. Highest-Leverage Move */}
      {highestLeverage && (
        <div className="space-y-3 rounded-[20px] border border-line bg-surface p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-muted">
              {allStrong ? 'Maintaining momentum' : 'Highest-leverage move'}
            </span>
            {!allStrong && (
              <Badge tone={BADGE_TONE[highestLeverage.pillar.tone]}>
                +{highestLeverage.upsidePts.toFixed(1)} pts max
              </Badge>
            )}
          </div>
          <div>
            <div className="text-sm font-extrabold text-ink">
              {allStrong ? 'Every pillar is in the Strong zone' : `${PILLAR_NUDGES[highestLeverage.pillar.id]} (${highestLeverage.pillar.label})`}
            </div>
            <p className="mt-1 text-xs text-muted">
              {allStrong
                ? 'All 7 pillars score 75 or above. Review individual readings below to keep your lead.'
                : `${highestLeverage.pillar.label} currently sits at ${highestLeverage.pillar.score}/100 (${highestLeverage.pillar.reading}) with a ${Math.round(highestLeverage.pillar.weight * 100)}% weight — the largest point gap to 100.`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate(PILLAR_PAGES[highestLeverage.pillar.id].page)}
            className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-full bg-ink px-4 py-2 text-xs font-bold text-surface transition-opacity hover:opacity-90"
          >
            Go to {PILLAR_PAGES[highestLeverage.pillar.id].label}
            <Icon name="ChevronRight" size={14} />
          </button>
        </div>
      )}

      {/* 3. Expandable 7-Pillar Ledger */}
      <div className="space-y-2">
        <h3 className="text-xs font-bold uppercase tracking-wider text-muted">All 7 pillars</h3>
        <div className="divide-y divide-line overflow-hidden rounded-[20px] border border-line">
          {health.pillars.map(p => {
            const isOpen = expandedId === p.id;
            const target = PILLAR_PAGES[p.id];
            return (
              <div key={p.id} className="bg-surface">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setExpandedId(isOpen ? null : p.id)}
                  className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-inset/60"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      aria-hidden="true"
                      className="size-2 shrink-0 rounded-full"
                      style={{ backgroundColor: BAR_COLORS[p.tone] }}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-bold text-ink">{p.label}</span>
                        <span className="shrink-0 text-[11px] font-medium text-muted tabular-nums">
                          {Math.round(p.weight * 100)}%
                        </span>
                      </div>
                      <span className="block truncate text-[11px] text-muted tabular-nums">{p.reading}</span>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="text-xs font-extrabold text-ink tabular-nums">{p.score} / 100</span>
                    <Icon
                      name="ChevronRight"
                      size={14}
                      className={cn('text-muted transition-transform duration-200', isOpen && 'rotate-90')}
                    />
                  </div>
                </button>

                {isOpen && (
                  <div className="space-y-3 border-t border-line bg-inset/35 px-4 py-3.5 text-xs">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-inset">
                      <div
                        className="h-full rounded-full"
                        style={{ width: `${Math.max(3, p.score)}%`, backgroundColor: BAR_COLORS[p.tone] }}
                      />
                    </div>
                    <div className="rounded-xl bg-surface px-3 py-2 border border-line">
                      <span className="block text-[11px] font-semibold text-muted">Formula</span>
                      <span className="mt-0.5 block text-xs font-semibold text-ink">{p.formula}</span>
                    </div>
                    <dl className="divide-y divide-line rounded-xl border border-line bg-surface px-3">
                      {p.inputs.map(input => (
                        <div key={input.label} className="flex items-center justify-between gap-2 py-2 text-[11px]">
                          <dt className="text-muted">{input.label}</dt>
                          <dd className="font-bold text-ink tabular-nums">{input.value}</dd>
                        </div>
                      ))}
                    </dl>
                    <button
                      type="button"
                      onClick={() => onNavigate(target.page)}
                      className="inline-flex cursor-pointer items-center gap-1 text-xs font-bold text-ink hover:opacity-75"
                    >
                      Go to {target.label}
                      <Icon name="ChevronRight" size={13} />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export interface InvestmentSnapshotInspectorProps {
  snapshot: InvestmentSnapshotResult;
  currency: Currency;
  eurToDisplay: (eur: number) => number;
  initialSliceLabel?: string;
  onOpenInvestments: () => void;
}

const formatSignedPct = (pct: number | null) => {
  if (pct === null) return null;
  const sign = pct > 0 ? '+' : '';
  return `${sign}${pct.toFixed(1)}%`;
};

/** Right-sidebar Inspector for Wealth #2 · Investment snapshot. */
export const InvestmentSnapshotInspector: React.FC<InvestmentSnapshotInspectorProps> = ({
  snapshot,
  currency,
  eurToDisplay,
  initialSliceLabel,
  onOpenInvestments,
}) => {
  if (snapshot.portfolioValue <= 0 && snapshot.holdingsCount === 0) {
    return (
      <div className="space-y-4 rounded-[18px] border border-line bg-inset/40 p-4 text-xs text-muted">
        <p>Add an investment holding to track portfolio value, allocation, movers, and dividend forecasts.</p>
        <button
          type="button"
          onClick={onOpenInvestments}
          className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-full bg-ink px-4 py-2.5 text-xs font-bold text-surface transition-opacity hover:opacity-90"
        >
          Open Investments
          <Icon name="ChevronRight" size={14} />
        </button>
      </div>
    );
  }

  const dailyPctText = formatSignedPct(snapshot.dailyChangePct);
  const monthlyPctText = formatSignedPct(snapshot.monthlyReturnPct);
  const monthlyDividend = safeRound(snapshot.dividendForecast12m / 12, 2);
  const isConcentrated = (snapshot.largestPosition?.pct ?? 0) >= 30;

  return (
    <div className="space-y-5">
      {/* 1. Portfolio Hero */}
      <div className="space-y-3 rounded-[22px] border border-line bg-inset/50 p-5">
        <div className="flex items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-wider text-muted">
          <span>Portfolio value</span>
          <span className="tabular-nums">
            {snapshot.holdingsCount} {snapshot.holdingsCount === 1 ? 'holding' : 'holdings'}
          </span>
        </div>
        <div className="text-4xl font-extrabold tracking-tight text-ink tabular-nums">
          <Amount value={eurToDisplay(snapshot.portfolioValue)} currency={currency} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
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

      {/* 2. Asset Allocation */}
      {snapshot.allocation.length > 0 && (
        <div className="space-y-2.5">
          <h3 className="text-xs font-bold uppercase tracking-wider text-muted">Asset allocation</h3>
          <ul className="space-y-2">
            {snapshot.allocation.map((slice, idx) => {
              const tone = ALLOCATION_TONES[idx % ALLOCATION_TONES.length];
              const isHighlighted = initialSliceLabel === slice.label;
              return (
                <li
                  key={slice.label}
                  className={cn(
                    'rounded-[16px] border p-3 transition-colors',
                    isHighlighted ? 'border-ink/40 bg-inset/70' : 'border-line bg-surface'
                  )}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        aria-hidden="true"
                        className="size-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: tone.solidDark }}
                      />
                      <span className="truncate font-bold text-ink">{slice.label}</span>
                      <span className="shrink-0 text-[11px] font-semibold text-muted tabular-nums">
                        {slice.pct}%
                      </span>
                    </span>
                    <span className="shrink-0 font-bold text-ink tabular-nums">
                      <Amount value={eurToDisplay(slice.value)} currency={currency} />
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-inset">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${Math.max(4, slice.pct)}%`, backgroundColor: tone.solidDark }}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* 3. Top Holdings */}
      {snapshot.topHoldings && snapshot.topHoldings.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-muted">Top holdings</h3>
          <ul className="divide-y divide-line overflow-hidden rounded-[20px] border border-line bg-surface">
            {snapshot.topHoldings.map(holding => {
              const share =
                snapshot.portfolioValue > 0
                  ? safeRound((holding.currentValue / snapshot.portfolioValue) * 100, 1)
                  : 0;
              return (
                <li key={holding.symbol} className="flex items-center justify-between gap-3 px-4 py-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-extrabold text-ink">{holding.symbol}</div>
                    <div className="truncate text-[11px] text-muted">{holding.name}</div>
                  </div>
                  <div className="shrink-0 text-right tabular-nums">
                    <div className="font-bold text-ink">
                      <Amount value={eurToDisplay(holding.currentValue)} currency={currency} />
                    </div>
                    <div className="text-[11px] text-muted">{share}%</div>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* 4. Movers & Passive Income */}
      <div className="space-y-2.5">
        <h3 className="text-xs font-bold uppercase tracking-wider text-muted">Movers &amp; income</h3>
        <div className="grid grid-cols-2 gap-2.5">
          <div className="rounded-[18px] border border-line bg-surface p-3.5">
            <span className="block text-[11px] font-semibold text-muted">Best performer</span>
            <span className="mt-1 block truncate text-sm font-extrabold text-money-in tabular-nums">
              {snapshot.bestPerformer
                ? `${snapshot.bestPerformer.symbol} ${snapshot.bestPerformer.returnPct >= 0 ? '+' : ''}${snapshot.bestPerformer.returnPct}%`
                : '—'}
            </span>
          </div>
          <div className="rounded-[18px] border border-line bg-surface p-3.5">
            <span className="block text-[11px] font-semibold text-muted">Worst performer</span>
            <span className="mt-1 block truncate text-sm font-extrabold text-money-out tabular-nums">
              {snapshot.worstPerformer
                ? `${snapshot.worstPerformer.symbol} ${snapshot.worstPerformer.returnPct >= 0 ? '+' : ''}${snapshot.worstPerformer.returnPct}%`
                : '—'}
            </span>
          </div>
        </div>

        <div className="rounded-[18px] border border-line bg-surface p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-muted">Largest position</span>
            {isConcentrated && <Badge tone="attention">Concentrated</Badge>}
          </div>
          <div className="mt-1 flex items-baseline justify-between gap-2 tabular-nums">
            <span className="truncate text-sm font-extrabold text-ink">
              {snapshot.largestPosition
                ? `${snapshot.largestPosition.symbol} · ${snapshot.largestPosition.pct}%`
                : '—'}
            </span>
            {snapshot.largestPosition && (
              <span className="shrink-0 text-xs font-bold text-muted">
                <Amount value={eurToDisplay(snapshot.largestPosition.value)} currency={currency} />
              </span>
            )}
          </div>
        </div>

        <div className="rounded-[18px] border border-line bg-surface p-3.5">
          <span className="block text-[11px] font-semibold text-muted">12-month dividend forecast</span>
          <div className="mt-1 flex items-baseline justify-between gap-2 tabular-nums">
            <span className="text-lg font-extrabold text-ink">
              <Amount value={eurToDisplay(snapshot.dividendForecast12m)} currency={currency} />
            </span>
            <span className="text-xs font-semibold text-muted">
              <Amount value={eurToDisplay(monthlyDividend)} currency={currency} /> / mo
            </span>
          </div>
        </div>
      </div>

      {/* 5. CTA */}
      <button
        type="button"
        onClick={onOpenInvestments}
        className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-full bg-ink px-4 py-2.5 text-xs font-bold text-surface transition-opacity hover:opacity-90"
      >
        Open Investments
        <Icon name="ChevronRight" size={14} />
      </button>
    </div>
  );
};

export interface KeyRatiosInspectorProps {
  data: KeyRatiosData;
  currency: Currency;
  eurToDisplay: (eur: number) => number;
  initialRatioId?: string;
  onNavigate: (page: Page) => void;
}

/** Right-sidebar Inspector for Wealth #3 · Key ratios. */
export const KeyRatiosInspector: React.FC<KeyRatiosInspectorProps> = ({
  data,
  currency,
  eurToDisplay,
  initialRatioId,
  onNavigate,
}) => {
  const netTone: HealthTone = data.netFlow >= 0 ? 'pine' : 'loss';
  const netStatus = data.netFlow >= 0 ? 'Surplus' : 'Deficit';

  const cards = [
    {
      id: 'liquidity',
      title: 'Liquidity runway',
      value: `${data.liquidityMonths.toFixed(1)} months`,
      tone: data.runwayTone,
      status: data.runwayStatus,
      thresholds: '< 3m Low · 3–6m Building · ≥ 6m Healthy',
      rows: [
        { label: 'Liquid cash', value: <Amount value={eurToDisplay(data.cashAvailable)} currency={currency} /> },
        { label: 'Target buffer', value: '6.0 months' },
      ],
      page: 'Accounts' as Page,
      pageLabel: 'Accounts',
    },
    {
      id: 'savings',
      title: 'Savings rate',
      value: `${data.savingsRate.toFixed(1)}%`,
      tone: data.savingTone,
      status: data.savingStatus,
      thresholds: '< 0% Overspending · 0–10% Thin · ≥ 10% On track',
      rows: [
        { label: 'Income', value: <Amount value={eurToDisplay(data.income)} currency={currency} /> },
        { label: 'Expenses', value: <Amount value={eurToDisplay(data.expenses)} currency={currency} /> },
      ],
      page: 'Transactions' as Page,
      pageLabel: 'Transactions',
    },
    {
      id: 'debt',
      title: 'Debt ratio',
      value: `${data.debtRatio.toFixed(1)}%`,
      tone: data.owingTone,
      status: data.owingStatus,
      thresholds: 'Inverted: ≤ 35% Low · 35–60% Watch · > 60% High',
      rows: [
        { label: 'Total debt', value: <Amount value={eurToDisplay(Math.abs(data.totalDebt))} currency={currency} /> },
        { label: 'Total assets', value: <Amount value={eurToDisplay(data.totalAssets)} currency={currency} /> },
      ],
      page: 'Debt Payoff' as Page,
      pageLabel: 'Debt Payoff',
    },
    {
      id: 'netflow',
      title: 'Net cash flow',
      value: <Amount value={eurToDisplay(data.netFlow)} currency={currency} tone="flow" />,
      tone: netTone,
      status: netStatus,
      thresholds: 'Surplus when income exceeds spending for the period',
      rows: [
        { label: 'Money in', value: <Amount value={eurToDisplay(data.income)} currency={currency} /> },
        { label: 'Money out', value: <Amount value={eurToDisplay(data.expenses)} currency={currency} /> },
      ],
      page: 'Forecasting' as Page,
      pageLabel: 'Forecasting',
    },
  ];

  const healthyCount = cards.filter(c => c.tone === 'pine').length;
  const watchCount = cards.length - healthyCount;

  return (
    <div className="space-y-5">
      {/* Status Summary Banner */}
      <div className="flex items-center justify-between gap-3 rounded-[22px] border border-line bg-inset/50 p-5">
        <div>
          <span className="block text-[11px] font-bold uppercase tracking-wider text-muted">Ratio status</span>
          <span className="mt-1 block text-2xl font-extrabold tracking-tight text-ink tabular-nums">
            {healthyCount} / {cards.length} healthy
          </span>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <Badge tone="positive">{healthyCount} Healthy</Badge>
          {watchCount > 0 && <Badge tone="attention">{watchCount} Watch</Badge>}
        </div>
      </div>

      {/* 4 Benchmark Cards */}
      <div className="space-y-3">
        {cards.map(card => {
          const isHighlighted = initialRatioId === card.id;
          return (
            <div
              key={card.id}
              className={cn(
                'space-y-3 rounded-[20px] border p-4 transition-colors',
                isHighlighted ? 'border-ink/40 bg-inset/60' : 'border-line bg-surface'
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="block text-xs font-bold text-muted">{card.title}</span>
                  <span className="mt-0.5 block text-2xl font-extrabold tracking-tight text-ink tabular-nums">
                    {card.value}
                  </span>
                </div>
                <Badge tone={BADGE_TONE[card.tone]}>{card.status}</Badge>
              </div>

              <div className="rounded-xl border border-line bg-inset/40 px-3 py-2 text-[11px] font-medium text-muted">
                {card.thresholds}
              </div>

              <dl className="divide-y divide-line rounded-xl border border-line bg-surface px-3">
                {card.rows.map(row => (
                  <div key={row.label} className="flex items-center justify-between gap-2 py-2 text-[11px]">
                    <dt className="text-muted">{row.label}</dt>
                    <dd className="font-bold text-ink tabular-nums">{row.value}</dd>
                  </div>
                ))}
              </dl>

              <button
                type="button"
                onClick={() => onNavigate(card.page)}
                className="inline-flex cursor-pointer items-center gap-1 text-xs font-bold text-ink hover:opacity-75"
              >
                Go to {card.pageLabel}
                <Icon name="ChevronRight" size={13} />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export interface NetWorthBridgeInspectorProps {
  duration: Duration;
  accountIds: string[];
  onNavigate: (page: Page) => void;
}

/** Right-sidebar Inspector for Wealth #4 · Net worth bridge. */
export const NetWorthBridgeInspector: React.FC<NetWorthBridgeInspectorProps> = ({
  duration,
  accountIds,
  onNavigate,
}) => (
  <div className="space-y-5">
    <div className="rounded-[22px] border border-line bg-inset/30 p-4">
      <NetWorthBridgeWidget duration={duration} accountIds={accountIds} />
    </div>

    <div className="grid grid-cols-2 gap-2.5">
      <button
        type="button"
        onClick={() => onNavigate('Reports')}
        className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-full bg-ink px-4 py-2.5 text-xs font-bold text-surface transition-opacity hover:opacity-90"
      >
        Open Reports
        <Icon name="ChevronRight" size={14} />
      </button>
      <button
        type="button"
        onClick={() => onNavigate('Transactions')}
        className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-full border border-line bg-surface px-4 py-2.5 text-xs font-bold text-ink transition-colors hover:bg-inset"
      >
        Transactions
        <Icon name="ChevronRight" size={14} />
      </button>
    </div>
  </div>
);

export interface AssetAllocationInspectorProps {
  assetGroups: Record<string, AssetGroupEntry>;
  liabilityGroups: Record<string, AssetGroupEntry>;
  totalAssets: number;
  totalDebt: number;
  currency: Currency;
  toDisplay: (eur: number) => number;
  initialTab?: string;
  onNavigate: (page: Page) => void;
}

/** Right-sidebar Inspector for Wealth #5 · Asset allocation. */
export const AssetAllocationInspector: React.FC<AssetAllocationInspectorProps> = ({
  assetGroups,
  liabilityGroups,
  totalAssets,
  totalDebt,
  currency,
  toDisplay,
  initialTab,
  onNavigate,
}) => {
  const absDebt = Math.abs(totalDebt);
  const netWorth = totalAssets - absDebt;
  const equityPct = totalAssets > 0 ? Math.max(0, Math.min(100, safeRound((netWorth / totalAssets) * 100, 1))) : 0;
  const debtPct = Math.max(0, Math.min(100, safeRound(100 - equityPct, 1)));

  const assets = Object.entries(assetGroups)
    .filter(([, g]) => Math.abs(g.value) > 0)
    .sort((a, b) => Math.abs(b[1].value) - Math.abs(a[1].value));
  const debts = Object.entries(liabilityGroups)
    .filter(([, g]) => Math.abs(g.value) > 0)
    .sort((a, b) => Math.abs(b[1].value) - Math.abs(a[1].value));

  return (
    <div className="space-y-5">
      {/* 1. Balance-Sheet Hero */}
      <div className="space-y-3 rounded-[22px] border border-line bg-inset/50 p-5">
        <span className="block text-[11px] font-bold uppercase tracking-wider text-muted">Net worth</span>
        <div className="text-4xl font-extrabold tracking-tight text-ink tabular-nums">
          <Amount value={toDisplay(netWorth)} currency={currency} />
        </div>
        <div className="space-y-1.5">
          <div className="flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-inset">
            <div className="h-full rounded-l-full bg-money-in" style={{ width: `${equityPct}%` }} />
            <div className="h-full flex-1 rounded-r-full bg-money-out" />
          </div>
          <div className="flex justify-between text-[11px] font-semibold text-muted tabular-nums">
            <span>Equity {equityPct}%</span>
            <span>Debt {debtPct}%</span>
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-3 border-t border-line pt-3 text-xs">
          <div>
            <dt className="text-muted">Total assets</dt>
            <dd className="mt-0.5 text-sm font-bold text-ink tabular-nums">
              <Amount value={toDisplay(totalAssets)} currency={currency} />
            </dd>
          </div>
          <div>
            <dt className="text-muted">Total debts</dt>
            <dd className="mt-0.5 text-sm font-bold text-money-out tabular-nums">
              −<Amount value={toDisplay(absDebt)} currency={currency} />
            </dd>
          </div>
        </dl>
      </div>

      {/* 2. Assets by group */}
      <div className={cn('space-y-2.5', initialTab === 'assets' && 'rounded-[20px] ring-1 ring-ink/15 p-1 -m-1')}>
        <h3 className="text-xs font-bold uppercase tracking-wider text-muted">Assets by group</h3>
        {assets.length === 0 ? (
          <p className="rounded-[18px] border border-line bg-inset/40 p-4 text-xs text-muted">No assets recorded yet.</p>
        ) : (
          <ul className="space-y-2">
            {assets.map(([name, group], idx) => {
              const pct = totalAssets > 0 ? safeRound((Math.abs(group.value) / totalAssets) * 100, 1) : 0;
              const col = ORBITAL_ASSET_COLORS_DARK[idx % ORBITAL_ASSET_COLORS_DARK.length];
              return (
                <li key={name} className="rounded-[16px] border border-line bg-surface p-3">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="flex min-w-0 items-center gap-2">
                      <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: col }} />
                      <Icon name={group.icon} size={14} className="shrink-0 text-muted" />
                      <span className="truncate font-bold text-ink">{name}</span>
                      <span className="shrink-0 text-[11px] font-semibold text-muted tabular-nums">{pct}%</span>
                    </span>
                    <span className="shrink-0 font-bold text-ink tabular-nums">
                      <Amount value={toDisplay(Math.abs(group.value))} currency={currency} />
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-inset">
                    <div className="h-full rounded-full" style={{ width: `${Math.max(4, pct)}%`, backgroundColor: col }} />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* 3. Debts by group */}
      <div className={cn('space-y-2.5', initialTab === 'debts' && 'rounded-[20px] ring-1 ring-ink/15 p-1 -m-1')}>
        <h3 className="text-xs font-bold uppercase tracking-wider text-muted">Debts by group</h3>
        {debts.length === 0 ? (
          <p className="rounded-[18px] border border-line bg-inset/40 p-4 text-xs text-muted">No debts recorded.</p>
        ) : (
          <ul className="space-y-2">
            {debts.map(([name, group], idx) => {
              const pct = absDebt > 0 ? safeRound((Math.abs(group.value) / absDebt) * 100, 1) : 0;
              const col = ORBITAL_DEBT_COLORS_DARK[idx % ORBITAL_DEBT_COLORS_DARK.length];
              return (
                <li key={name} className="rounded-[16px] border border-line bg-surface p-3">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="flex min-w-0 items-center gap-2">
                      <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: col }} />
                      <Icon name={group.icon} size={14} className="shrink-0 text-muted" />
                      <span className="truncate font-bold text-ink">{name}</span>
                      <span className="shrink-0 text-[11px] font-semibold text-muted tabular-nums">{pct}%</span>
                    </span>
                    <span className="shrink-0 font-bold text-money-out tabular-nums">
                      −<Amount value={toDisplay(Math.abs(group.value))} currency={currency} />
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-inset">
                    <div className="h-full rounded-full" style={{ width: `${Math.max(4, pct)}%`, backgroundColor: col }} />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* 4. CTAs */}
      <div className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => onNavigate('Accounts')}
          className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-full bg-ink px-4 py-2.5 text-xs font-bold text-surface transition-opacity hover:opacity-90"
        >
          Accounts
          <Icon name="ChevronRight" size={14} />
        </button>
        <button
          type="button"
          onClick={() => onNavigate('Debt Payoff')}
          className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-full border border-line bg-surface px-4 py-2.5 text-xs font-bold text-ink transition-colors hover:bg-inset"
        >
          Debt Payoff
          <Icon name="ChevronRight" size={14} />
        </button>
      </div>
    </div>
  );
};

export interface GoalsInspectorProps {
  goals: FinancialGoal[];
  currency: Currency;
  toDisplay: (amount: number, from: Currency) => number;
  initialGoalId?: string;
  onOpenGoals: () => void;
}

function monthsUntil(dueIso: string): number {
  const due = parseLocalDate(dueIso);
  const now = new Date();
  const diffMonths = (due.getFullYear() - now.getFullYear()) * 12 + (due.getMonth() - now.getMonth());
  return Math.max(0, diffMonths);
}

/** Right-sidebar Inspector for Wealth #6 · Goals. */
export const GoalsInspector: React.FC<GoalsInspectorProps> = ({
  goals,
  currency,
  toDisplay,
  initialGoalId,
  onOpenGoals,
}) => {
  const views = goalViews(goals, toDisplay);
  const active = views.filter(g => !g.done && g.target > 0).sort((a, b) => b.pct - a.pct);
  const completed = views.filter(g => g.done);
  const totalSaved = active.reduce((sum, g) => sum + g.saved, 0);
  const totalTarget = active.reduce((sum, g) => sum + g.target, 0);
  const overallPct = totalTarget > 0 ? Math.min(100, Math.round((totalSaved / totalTarget) * 100)) : 0;

  return (
    <div className="space-y-5">
      {/* 1. Aggregate Hero */}
      <div className="space-y-3 rounded-[22px] border border-line bg-inset/50 p-5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-muted">Combined progress</span>
          <div className="flex items-center gap-1.5">
            <Badge tone="neutral">{active.length} active</Badge>
            {completed.length > 0 && <Badge tone="positive">{completed.length} done</Badge>}
          </div>
        </div>
        <div className="flex items-baseline justify-between gap-2 tabular-nums">
          <span className="text-3xl font-extrabold tracking-tight text-ink">
            <Amount value={totalSaved} currency={currency} />
          </span>
          <span className="text-sm font-bold text-muted">{overallPct}%</span>
        </div>
        <div className="h-2.5 w-full overflow-hidden rounded-full bg-inset">
          <div
            className="h-full rounded-full bg-money-in transition-all duration-300"
            style={{ width: `${Math.max(active.length > 0 ? 4 : 0, overallPct)}%` }}
          />
        </div>
        <div className="flex justify-between text-[11px] font-semibold text-muted tabular-nums">
          <span>Target <Amount value={totalTarget} currency={currency} className="text-ink" /></span>
          <span>Remaining <Amount value={Math.max(0, totalTarget - totalSaved)} currency={currency} className="text-ink" /></span>
        </div>
      </div>

      {/* 2. Active Goals Ledger */}
      <div className="space-y-2.5">
        <h3 className="text-xs font-bold uppercase tracking-wider text-muted">Active goals</h3>
        {active.length === 0 ? (
          <p className="rounded-[18px] border border-line bg-inset/40 p-4 text-xs text-muted">
            No active goals yet. Create one to start tracking progress.
          </p>
        ) : (
          <ul className="space-y-2.5">
            {active.map((g, idx) => {
              const col = GOAL_RING_COLORS_DARK[idx % GOAL_RING_COLORS_DARK.length];
              const pct = Math.min(100, Math.round(g.pct));
              const remaining = Math.max(0, g.target - g.saved);
              const monthsLeft = g.due ? monthsUntil(g.due) : 0;
              const monthlyPace = monthsLeft > 0 ? safeRound(remaining / monthsLeft, 2) : null;
              const isHighlighted = initialGoalId === g.id;

              return (
                <li
                  key={g.id}
                  className={cn(
                    'space-y-2.5 rounded-[18px] border p-4 transition-colors',
                    isHighlighted ? 'border-ink/40 bg-inset/60' : 'border-line bg-surface'
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        aria-hidden="true"
                        className="size-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: col }}
                      />
                      <span className="truncate text-sm font-extrabold text-ink">{g.name}</span>
                    </span>
                    <Badge tone={pct >= 75 ? 'positive' : 'neutral'}>{pct}%</Badge>
                  </div>

                  <div className="h-2 w-full overflow-hidden rounded-full bg-inset">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${Math.max(4, pct)}%`, backgroundColor: col }}
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted tabular-nums">
                    <span>
                      <Amount value={g.saved} currency={currency} className="font-bold text-ink" /> of{' '}
                      <Amount value={g.target} currency={currency} />
                    </span>
                    <span>
                      <Amount value={remaining} currency={currency} className="font-bold text-ink" /> left
                    </span>
                  </div>

                  {(g.due || monthlyPace !== null) && (
                    <div className="flex items-center justify-between border-t border-line pt-2 text-[11px] text-muted tabular-nums">
                      <span>
                        {g.due
                          ? `Due ${parseLocalDate(g.due).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}`
                          : 'No deadline'}
                      </span>
                      {monthlyPace !== null && (
                        <span>
                          Pace: <Amount value={monthlyPace} currency={currency} className="font-bold text-ink" /> / mo
                        </span>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* 3. Completed Goals */}
      {completed.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-muted">Completed</h3>
          <ul className="divide-y divide-line overflow-hidden rounded-[18px] border border-line bg-surface">
            {completed.map(g => (
              <li key={g.id} className="flex items-center justify-between gap-2 px-4 py-2.5 text-xs">
                <span className="truncate font-bold text-ink">{g.name}</span>
                <span className="shrink-0 font-bold text-money-in tabular-nums">
                  <Amount value={g.target} currency={currency} />
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* 4. CTA */}
      <button
        type="button"
        onClick={onOpenGoals}
        className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-full bg-ink px-4 py-2.5 text-xs font-bold text-surface transition-opacity hover:opacity-90"
      >
        Open Goals
        <Icon name="ChevronRight" size={14} />
      </button>
    </div>
  );
};

export interface WealthVelocityInspectorProps {
  transactions: Transaction[];
  currency: Currency;
  toDisplay: (eur: number) => number;
  initialMonthKey?: string;
  onNavigate: (page: Page) => void;
}

/** Right-sidebar Inspector for Wealth #7 · Wealth velocity. */
export const WealthVelocityInspector: React.FC<WealthVelocityInspectorProps> = ({
  transactions,
  currency,
  toDisplay,
  initialMonthKey,
  onNavigate,
}) => {
  const points = computeWealthVelocitySeries(transactions, toDisplay);
  const latest = points[points.length - 1];
  const positiveCount = points.filter(p => p.delta >= 0).length;
  const annualizedPace = latest ? safeRound(latest.avg * 12, 2) : 0;

  const best = points.reduce((a, b) => (b.delta > a.delta ? b : a), points[0]);
  const worst = points.reduce((a, b) => (b.delta < a.delta ? b : a), points[0]);
  const reversed = [...points].reverse();

  return (
    <div className="space-y-5">
      {/* 1. Velocity Hero */}
      <div className="space-y-3 rounded-[22px] border border-line bg-inset/50 p-5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-muted">
            {latest?.long ?? 'This month'}
          </span>
          <Badge tone={positiveCount >= 4 ? 'positive' : 'attention'}>
            {positiveCount}/{points.length} positive
          </Badge>
        </div>
        <div className="text-4xl font-extrabold tracking-tight text-ink tabular-nums">
          <Amount value={latest?.delta ?? 0} currency={currency} tone="flow" />
        </div>
        <dl className="grid grid-cols-2 gap-3 border-t border-line pt-3 text-xs">
          <div>
            <dt className="text-muted">3-month avg</dt>
            <dd className="mt-0.5 text-sm font-bold text-ink tabular-nums">
              <Amount value={latest?.avg ?? 0} currency={currency} tone="flow" />
            </dd>
          </div>
          <div>
            <dt className="text-muted">Annualized pace</dt>
            <dd className="mt-0.5 text-sm font-bold text-ink tabular-nums">
              <Amount value={annualizedPace} currency={currency} tone="flow" />/yr
            </dd>
          </div>
        </dl>
      </div>

      {/* 2. Best & Worst Months */}
      {best && worst && (
        <div className="grid grid-cols-2 gap-2.5">
          <div className="rounded-[18px] border border-line bg-surface p-3.5">
            <span className="block text-[11px] font-semibold text-muted">Best month ({best.short})</span>
            <span className="mt-1 block text-base font-extrabold text-money-in tabular-nums">
              <Amount value={best.delta} currency={currency} tone="flow" />
            </span>
          </div>
          <div className="rounded-[18px] border border-line bg-surface p-3.5">
            <span className="block text-[11px] font-semibold text-muted">Slowest ({worst.short})</span>
            <span
              className={cn(
                'mt-1 block text-base font-extrabold tabular-nums',
                worst.delta >= 0 ? 'text-ink' : 'text-money-out'
              )}
            >
              <Amount value={worst.delta} currency={currency} tone="flow" />
            </span>
          </div>
        </div>
      )}

      {/* 3. Full 6-Month Ledger */}
      <div className="space-y-2">
        <h3 className="text-xs font-bold uppercase tracking-wider text-muted">6-month pace ledger</h3>
        <ul className="divide-y divide-line overflow-hidden rounded-[20px] border border-line bg-surface">
          {reversed.map(p => {
            const diff = safeRound(p.delta - p.avg, 2);
            const isHighlighted = initialMonthKey === p.key;
            return (
              <li
                key={p.key}
                className={cn(
                  'flex items-center justify-between gap-3 px-4 py-3 text-xs transition-colors',
                  isHighlighted && 'bg-inset/70'
                )}
              >
                <div className="min-w-0">
                  <div className="font-bold text-ink">{p.long}</div>
                  <div className="text-[11px] text-muted tabular-nums">
                    3m avg <Amount value={p.avg} currency={currency} />
                  </div>
                </div>
                <div className="shrink-0 text-right tabular-nums">
                  <div
                    className={cn(
                      'font-extrabold',
                      p.delta >= 0 ? 'text-money-in' : 'text-money-out'
                    )}
                  >
                    <Amount value={p.delta} currency={currency} tone="flow" />
                  </div>
                  <div className="text-[11px] text-muted">
                    {diff >= 0 ? '▲' : '▼'} <Amount value={diff} currency={currency} tone="flow" />
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </div>

      {/* 4. CTAs */}
      <div className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => onNavigate('Transactions')}
          className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-full bg-ink px-4 py-2.5 text-xs font-bold text-surface transition-opacity hover:opacity-90"
        >
          Transactions
          <Icon name="ChevronRight" size={14} />
        </button>
        <button
          type="button"
          onClick={() => onNavigate('Forecasting')}
          className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-full border border-line bg-surface px-4 py-2.5 text-xs font-bold text-ink transition-colors hover:bg-inset"
        >
          Forecasting
          <Icon name="ChevronRight" size={14} />
        </button>
      </div>
    </div>
  );
};
