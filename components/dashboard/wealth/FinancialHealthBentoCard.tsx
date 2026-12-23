import React, { useMemo, useState } from 'react';
import type { FinancialHealthResult, HealthPillar, HealthPillarId, HealthTone } from '../../../utils/financialHealthModel';
import { safeRound } from '../../../utils';
import { useIsDark } from '../../../hooks/useIsDark';
import Icon from '../../ui/Icon';
import { useWidgetBox } from '../../ui/WidgetGrid';
import { cn } from '../../../lib/utils';
import { LIGHT_APPLE_SURFACE } from '../overview/overviewTheme';

export const PILLAR_SHORT_LABELS: Record<HealthPillarId, string> = {
  liquidity: 'Liquidity',
  savingsRate: 'Savings',
  cashFlowStability: 'Cash flow',
  debtHealth: 'Debt',
  investmentHealth: 'Invest',
  goalProgress: 'Goals',
  forecastConfidence: 'Forecast',
};

export const PILLAR_NUDGES: Record<HealthPillarId, string> = {
  liquidity: 'Build cash buffer',
  savingsRate: 'Boost savings rate',
  cashFlowStability: 'Smooth monthly flow',
  debtHealth: 'Lower debt share',
  investmentHealth: 'Grow investments',
  goalProgress: 'Fund active goals',
  forecastConfidence: 'Protect cash buffer',
};

export interface HighestLeverageResult {
  pillar: HealthPillar;
  upsidePts: number;
}

export function findHighestLeveragePillar(pillars: readonly HealthPillar[]): HighestLeverageResult | null {
  if (pillars.length === 0) return null;
  let best = pillars[0];
  let bestGap = best.weight * (100 - best.score);
  for (let i = 1; i < pillars.length; i++) {
    const gap = pillars[i].weight * (100 - pillars[i].score);
    if (gap > bestGap) {
      best = pillars[i];
      bestGap = gap;
    }
  }
  return { pillar: best, upsidePts: safeRound(bestGap, 1) };
}

const TONE_DARK: Record<HealthTone, { solid: string; glow: string; soft: string; text: string; track: string }> = {
  pine: {
    solid: '#10B981',
    glow: 'rgba(16,185,129,0.42)',
    soft: 'rgba(16,185,129,0.16)',
    text: '#6EE7B7',
    track: 'rgba(255,255,255,0.09)',
  },
  amber: {
    solid: '#F59E0B',
    glow: 'rgba(245,158,11,0.42)',
    soft: 'rgba(245,158,11,0.16)',
    text: '#FCD34D',
    track: 'rgba(255,255,255,0.09)',
  },
  loss: {
    solid: '#FB7185',
    glow: 'rgba(251,113,133,0.45)',
    soft: 'rgba(251,113,133,0.16)',
    text: '#FDA4AF',
    track: 'rgba(255,255,255,0.09)',
  },
};

const TONE_LIGHT: Record<HealthTone, { solid: string; glow: string; soft: string; text: string; track: string }> = {
  pine: {
    solid: '#059669',
    glow: 'rgba(5,150,105,0.18)',
    soft: '#D1FAE5',
    text: '#047857',
    track: 'rgba(17,19,21,0.08)',
  },
  amber: {
    solid: '#D97706',
    glow: 'rgba(217,119,6,0.18)',
    soft: '#FEF3C7',
    text: '#B45309',
    track: 'rgba(17,19,21,0.08)',
  },
  loss: {
    solid: '#E11D48',
    glow: 'rgba(225,29,72,0.18)',
    soft: '#FFE4E6',
    text: '#BE123C',
    track: 'rgba(17,19,21,0.08)',
  },
};

const HERO_LIGHT_BG: Record<HealthTone, string> = {
  pine: 'linear-gradient(155deg, #ECFDF5 0%, #F5F6F8 80%)',
  amber: 'linear-gradient(155deg, #FFFBEB 0%, #F5F6F8 80%)',
  loss: 'linear-gradient(155deg, #FFF1F2 0%, #F5F6F8 80%)',
};

export interface FinancialHealthBentoCardProps {
  health: FinancialHealthResult;
  onInspect: (pillarId?: HealthPillarId) => void;
  size?: 's' | 'm' | 'l';
}

/** Redesigned Wealth #1 · Financial health (Concept D · Bento Vitals Matrix). */
export const FinancialHealthBentoCard: React.FC<FinancialHealthBentoCardProps> = ({
  health,
  onInspect,
}) => {
  const isDark = useIsDark();
  const box = useWidgetBox();
  const isStacked = box.width > 0 && box.width < 560;

  const highestLeverage = useMemo(() => findHighestLeveragePillar(health.pillars), [health.pillars]);
  const [activeId, setActiveId] = useState<HealthPillarId | null>(null);

  const palette = isDark ? TONE_DARK : TONE_LIGHT;
  const overallTone = palette[health.tone];
  const allStrong = health.pillars.length > 0 && health.pillars.every(p => p.score >= 75);

  const activePillar =
    health.pillars.find(p => p.id === activeId) ?? highestLeverage?.pillar ?? health.pillars[0] ?? null;

  const surfaceStyle: React.CSSProperties = isDark
    ? {
        backgroundColor: '#09090B',
        border: '1px solid rgba(255,255,255,0.09)',
        boxShadow: '0 22px 44px -20px rgba(0,0,0,0.78), inset 0 1px 0 rgba(255,255,255,0.11)',
      }
    : LIGHT_APPLE_SURFACE;

  const mutedClass = isDark ? 'text-white/65' : 'text-[#575C66]';
  const tileBg = isDark ? 'rgba(255,255,255,0.05)' : '#F5F6F8';
  const tileActiveBg = isDark ? 'rgba(255,255,255,0.10)' : '#ECEEF2';
  const clampedScore = Math.max(0, Math.min(100, health.score));
  const pointsToStrong = Math.max(0, 75 - health.score);

  const focusBtn = isDark
    ? 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/70'
    : 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111315]';

  if (health.pillars.length === 0) {
    return (
      <section
        aria-label="Financial health"
        className={cn(
          'group relative flex h-full w-full flex-col justify-between overflow-hidden rounded-[30px] p-5 sm:p-6',
          isDark ? 'di-dark text-white' : 'di-light text-[#111315]'
        )}
        style={surfaceStyle}
      >
        <button
          type="button"
          onClick={() => onInspect()}
          aria-label="Financial health: no data yet. Open inspector."
          className={cn('absolute inset-0 z-0 cursor-pointer rounded-[30px]', focusBtn)}
        />
        <div className="pointer-events-none relative z-10 flex items-center justify-between gap-2">
          <span className={cn('text-[11px] font-bold uppercase tracking-[0.08em]', mutedClass)}>
            Financial health
          </span>
          <span
            aria-hidden="true"
            className={cn(
              'shrink-0 transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transition-none',
              isDark ? 'text-white/60 group-hover:text-white' : 'text-[#646A75] group-hover:text-[#111315]'
            )}
          >
            <Icon name="ChevronRight" size={16} />
          </span>
        </div>
        <div className="pointer-events-none relative z-10 my-auto py-4">
          <p className="text-base font-extrabold tracking-tight">No health score yet</p>
          <p className={cn('mt-1 text-xs', mutedClass)}>
            Add accounts and transactions to score all 7 financial pillars.
          </p>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label={`Financial health score ${health.score} out of 100, ${health.status}`}
      className={cn(
        'group relative flex h-full w-full overflow-hidden rounded-[30px] p-4 transition-transform duration-300 ease-out hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:transform-none sm:p-5',
        isStacked ? 'flex-col gap-3.5' : 'flex-col gap-4 md:flex-row md:items-stretch',
        isDark ? 'di-dark text-white' : 'di-light text-[#111315]'
      )}
      style={surfaceStyle}
    >
      {/* Stretched inspect trigger (keeps interactive pillar tiles accessible without nested buttons) */}
      <button
        type="button"
        onClick={() => onInspect()}
        aria-label={`Open Financial health inspector (${health.score} out of 100, ${health.status})`}
        className={cn('absolute inset-0 z-0 cursor-pointer rounded-[30px]', focusBtn)}
      />

      {/* Left Score Hero Pod */}
      <div
        className={cn(
          'pointer-events-none relative z-10 flex flex-col justify-between gap-4 overflow-hidden rounded-[22px] p-4 sm:p-5',
          !isStacked && 'md:w-[228px] md:shrink-0'
        )}
        style={{
          background: isDark
            ? `radial-gradient(circle at 20% 20%, ${overallTone.soft} 0%, rgba(255,255,255,0.04) 72%)`
            : HERO_LIGHT_BG[health.tone],
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <span className={cn('text-[11px] font-bold uppercase tracking-[0.08em]', mutedClass)}>
            Financial health
          </span>
          <span
            aria-hidden="true"
            className={cn(
              'shrink-0 transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transition-none',
              isStacked ? 'inline-flex' : 'inline-flex md:hidden',
              isDark ? 'text-white/60 group-hover:text-white' : 'text-[#646A75] group-hover:text-[#111315]'
            )}
          >
            <Icon name="ChevronRight" size={16} />
          </span>
        </div>

        <div>
          <div className="flex items-baseline gap-1.5 tabular-nums">
            <span className="text-5xl font-black leading-none tracking-[-0.04em]">{health.score}</span>
            <span className={cn('text-sm font-semibold', mutedClass)}>/100</span>
          </div>
          <div
            className="mt-2.5 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold tabular-nums"
            style={{ background: overallTone.soft, color: overallTone.text }}
          >
            <span
              aria-hidden="true"
              className="size-2 shrink-0 rounded-full"
              style={{ background: overallTone.solid }}
            />
            {health.status} · {health.score < 75 ? `+${pointsToStrong} to Strong` : 'Top tier'}
          </div>
        </div>

        {/* 3-Zone Score Scale */}
        <div className="space-y-1.5">
          <div className="relative flex h-2.5 w-full gap-0.5 overflow-visible rounded-full">
            <div className="h-full w-1/2 rounded-l-full" style={{ background: palette.loss.solid, opacity: 0.45 }} />
            <div className="h-full w-1/4" style={{ background: palette.amber.solid, opacity: 0.65 }} />
            <div className="h-full w-1/4 rounded-r-full" style={{ background: palette.pine.solid, opacity: 0.45 }} />
            <span
              aria-hidden="true"
              className="absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow"
              style={{ left: `${clampedScore}%`, background: overallTone.solid }}
            />
          </div>
          <div className={cn('flex justify-between text-[11px] font-semibold tabular-nums', mutedClass)}>
            <span>0</span>
            <span>50</span>
            <span>75</span>
            <span>100</span>
          </div>
        </div>
      </div>

      {/* Right 2×4 Bento Vitals Grid */}
      <div className="relative z-10 flex min-w-0 flex-1 flex-col gap-2.5">
        <div
          className={cn(
            'pointer-events-none flex items-center justify-between gap-2 px-0.5',
            isStacked ? 'hidden' : 'hidden md:flex'
          )}
        >
          <span className={cn('truncate text-xs font-semibold', mutedClass)}>
            {activePillar ? (
              <>
                {activePillar.id === highestLeverage?.pillar.id && activeId === null
                  ? 'Biggest drag: '
                  : `${activePillar.label}: `}
                <strong className={isDark ? 'text-white' : 'text-[#111315]'}>
                  {activePillar.id === highestLeverage?.pillar.id && activeId === null
                    ? `${activePillar.label} (${activePillar.score})`
                    : `${activePillar.reading} · ${Math.round(activePillar.weight * 100)}% weight`}
                </strong>
              </>
            ) : (
              '7 weighted pillars'
            )}
          </span>
          <span
            aria-hidden="true"
            className={cn(
              'shrink-0 transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transition-none',
              isDark ? 'text-white/60 group-hover:text-white' : 'text-[#646A75] group-hover:text-[#111315]'
            )}
          >
            <Icon name="ChevronRight" size={16} />
          </span>
        </div>

        <div
          className={cn(
            'grid flex-1 gap-2.5',
            isStacked ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-4'
          )}
        >
          {health.pillars.map(p => {
            const pt = palette[p.tone];
            const isSel = activePillar?.id === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onMouseEnter={() => setActiveId(p.id)}
                onMouseLeave={() => setActiveId(null)}
                onFocus={() => setActiveId(p.id)}
                onBlur={() => setActiveId(null)}
                onClick={() => onInspect(p.id)}
                aria-label={`${p.label}: ${p.reading}, score ${p.score} out of 100`}
                className={cn(
                  'relative flex cursor-pointer flex-col justify-between overflow-hidden rounded-[18px] p-3 text-left transition-transform duration-200 ease-out hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:transform-none',
                  focusBtn
                )}
                style={{
                  background: isSel ? tileActiveBg : tileBg,
                  boxShadow: isSel ? `inset 0 0 0 1.5px ${pt.solid}` : undefined,
                }}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span
                    aria-hidden="true"
                    className="size-2 shrink-0 rounded-full"
                    style={{
                      background: pt.solid,
                      boxShadow: isDark ? `0 0 8px ${pt.glow}` : undefined,
                    }}
                  />
                  <span className="text-[11px] font-bold tabular-nums" style={{ color: pt.text }}>
                    {p.score}
                  </span>
                </div>
                <div className="my-1.5 min-w-0">
                  <div className="truncate text-[15px] font-extrabold leading-tight tabular-nums">
                    {p.reading}
                  </div>
                  <div className={cn('mt-0.5 truncate text-[11px] font-semibold', mutedClass)}>
                    {PILLAR_SHORT_LABELS[p.id]}
                  </div>
                </div>
                <div className="h-1 w-full overflow-hidden rounded-full" style={{ background: pt.track }}>
                  <div
                    className="h-full rounded-full transition-all duration-300 motion-reduce:transition-none"
                    style={{ width: `${Math.max(4, p.score)}%`, background: pt.solid }}
                  />
                </div>
              </button>
            );
          })}

          {/* 8th Tile: Next Move Action Pod */}
          {highestLeverage && (
            <button
              type="button"
              onMouseEnter={() => setActiveId(highestLeverage.pillar.id)}
              onMouseLeave={() => setActiveId(null)}
              onFocus={() => setActiveId(highestLeverage.pillar.id)}
              onBlur={() => setActiveId(null)}
              onClick={() => onInspect(highestLeverage.pillar.id)}
              className={cn(
                'flex cursor-pointer flex-col justify-between rounded-[18px] p-3 text-left transition-transform duration-200 ease-out hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:transform-none',
                focusBtn
              )}
              style={{
                background: allStrong ? palette.pine.soft : palette[highestLeverage.pillar.tone].soft,
              }}
            >
              <div
                className="text-[11px] font-bold uppercase tracking-[0.06em]"
                style={{ color: allStrong ? palette.pine.text : palette[highestLeverage.pillar.tone].text }}
              >
                {allStrong ? 'All strong' : 'Next move'}
              </div>
              <div className="my-1.5 min-w-0">
                <div className="truncate text-sm font-extrabold leading-snug">
                  {allStrong ? 'Keep steady pace' : PILLAR_NUDGES[highestLeverage.pillar.id]}
                </div>
                <div
                  className={cn(
                    'mt-0.5 truncate text-[11px] font-medium tabular-nums',
                    isDark ? 'text-white/80' : 'text-[#3F444D]'
                  )}
                >
                  {allStrong
                    ? 'Every pillar ≥ 75'
                    : `+${highestLeverage.upsidePts.toFixed(1)} pt upside`}
                </div>
              </div>
              <div
                className="text-[11px] font-bold"
                style={{ color: allStrong ? palette.pine.text : palette[highestLeverage.pillar.tone].text }}
              >
                Open Inspector ›
              </div>
            </button>
          )}
        </div>
      </div>
    </section>
  );
};

export default FinancialHealthBentoCard;
