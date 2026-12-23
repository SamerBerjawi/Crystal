import React, { useState } from 'react';
import type { Currency } from '../../../types';
import type { InvestmentSnapshotResult } from '../../../utils/dashboardPhase5Model';
import { useIsDark } from '../../../hooks/useIsDark';
import { Amount } from '../../ui/Money';
import Icon from '../../ui/Icon';
import { useWidgetBox } from '../../ui/WidgetGrid';
import { cn } from '../../../lib/utils';
import { LIGHT_APPLE_SURFACE } from '../overview/overviewTheme';

export const ALLOCATION_TONES = [
  {
    dark: 'linear-gradient(135deg,#047857 0%,#065F46 100%)',
    solidDark: '#10B981',
    light: '#D1FAE5',
    lightInk: '#065F46',
    solidLight: '#059669',
  },
  {
    dark: 'linear-gradient(135deg,#1D4ED8 0%,#1E40AF 100%)',
    solidDark: '#3B82F6',
    light: '#DBEAFE',
    lightInk: '#1E40AF',
    solidLight: '#2563EB',
  },
  {
    dark: 'linear-gradient(135deg,#6D28D9 0%,#5B21B6 100%)',
    solidDark: '#8B5CF6',
    light: '#EDE9FE',
    lightInk: '#5B21B6',
    solidLight: '#7C3AED',
  },
  {
    dark: 'linear-gradient(135deg,#B45309 0%,#92400E 100%)',
    solidDark: '#F59E0B',
    light: '#FEF3C7',
    lightInk: '#92400E',
    solidLight: '#D97706',
  },
  {
    dark: 'linear-gradient(135deg,#BE123C 0%,#9F1239 100%)',
    solidDark: '#FB7185',
    light: '#FFE4E6',
    lightInk: '#9F1239',
    solidLight: '#E11D48',
  },
  {
    dark: 'linear-gradient(135deg,#C2410C 0%,#9A3412 100%)',
    solidDark: '#F97316',
    light: '#FFEDD5',
    lightInk: '#9A3412',
    solidLight: '#EA580C',
  },
] as const;

const formatSignedPct = (pct: number | null) => {
  if (pct === null) return null;
  const sign = pct > 0 ? '+' : '';
  return `${sign}${pct.toFixed(1)}%`;
};

export interface InvestmentSnapshotTreemapCardProps {
  snapshot: InvestmentSnapshotResult;
  currency: Currency;
  eurToDisplay: (eur: number) => number;
  onInspect: (sliceLabel?: string) => void;
  onOpenInvestments: () => void;
  size?: 's' | 'm' | 'l';
}

/** Redesigned Wealth #2 · Investment snapshot (Concept B · Allocation Treemap + Movers Strip). */
export const InvestmentSnapshotTreemapCard: React.FC<InvestmentSnapshotTreemapCardProps> = ({
  snapshot,
  currency,
  eurToDisplay,
  onInspect,
  onOpenInvestments,
}) => {
  const isDark = useIsDark();
  const box = useWidgetBox();
  const isCompact = box.width > 0 && box.width < 520;
  const [hoveredSlice, setHoveredSlice] = useState<string | null>(null);

  const surfaceStyle: React.CSSProperties = isDark
    ? {
        backgroundColor: '#09090B',
        border: '1px solid rgba(255,255,255,0.09)',
        boxShadow: '0 22px 44px -20px rgba(0,0,0,0.78), inset 0 1px 0 rgba(255,255,255,0.11)',
      }
    : LIGHT_APPLE_SURFACE;

  const mutedClass = isDark ? 'text-white/65' : 'text-[#575C66]';
  const subtleBg = isDark ? 'rgba(255,255,255,0.06)' : '#F5F6F8';
  const posSoft = isDark ? 'rgba(16,185,129,0.16)' : '#D1FAE5';
  const posText = isDark ? '#6EE7B7' : '#047857';
  const negSoft = isDark ? 'rgba(251,113,133,0.16)' : '#FFE4E6';
  const negText = isDark ? '#FDA4AF' : '#BE123C';

  const focusBtn = isDark
    ? 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/70'
    : 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111315]';

  if (snapshot.portfolioValue <= 0 && snapshot.holdingsCount === 0) {
    return (
      <section
        aria-label="Investment snapshot"
        className={cn(
          'group relative flex h-full w-full flex-col justify-between overflow-hidden rounded-[30px] p-5 sm:p-6',
          isDark ? 'di-dark text-white' : 'di-light text-[#111315]'
        )}
        style={surfaceStyle}
      >
        <button
          type="button"
          onClick={() => onInspect()}
          aria-label="Investment snapshot: no holdings yet. Open inspector."
          className={cn('absolute inset-0 z-0 cursor-pointer rounded-[30px]', focusBtn)}
        />
        <div className="pointer-events-none relative z-10 flex items-center justify-between gap-2">
          <span className={cn('text-[11px] font-bold uppercase tracking-[0.08em]', mutedClass)}>
            Investment snapshot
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
        <div className="relative z-10 my-auto py-4">
          <p className="text-base font-extrabold tracking-tight">No investments yet</p>
          <p className={cn('mt-1 text-xs', mutedClass)}>
            Add a holding to track portfolio value, allocation, and returns.
          </p>
          <button
            type="button"
            onClick={onOpenInvestments}
            className={cn(
              'mt-4 inline-flex cursor-pointer items-center gap-1.5 rounded-full px-4 py-2 text-xs font-bold transition-opacity hover:opacity-90',
              isDark ? 'bg-white text-[#09090B]' : 'bg-[#111315] text-white',
              focusBtn
            )}
          >
            Open Investments
            <Icon name="ChevronRight" size={14} />
          </button>
        </div>
      </section>
    );
  }

  const dailyPctText = formatSignedPct(snapshot.dailyChangePct);
  const monthlyPctText = formatSignedPct(snapshot.monthlyReturnPct);
  const holdingsWord = snapshot.holdingsCount === 1 ? 'holding' : 'holdings';
  const monthlyDiv = snapshot.dividendForecast12m > 0 ? snapshot.dividendForecast12m / 12 : 0;

  return (
    <section
      aria-label={`Investment snapshot: ${snapshot.holdingsCount} ${holdingsWord}`}
      className={cn(
        'group relative flex h-full w-full flex-col justify-between gap-4 overflow-hidden rounded-[30px] p-5 transition-transform duration-300 ease-out hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:transform-none sm:p-6',
        isDark ? 'di-dark text-white' : 'di-light text-[#111315]'
      )}
      style={surfaceStyle}
    >
      {/* Stretched inspect trigger behind interactive treemap buttons */}
      <button
        type="button"
        onClick={() => onInspect()}
        aria-label="Open Investment snapshot inspector"
        className={cn('absolute inset-0 z-0 cursor-pointer rounded-[30px]', focusBtn)}
      />

      {/* Top Hero Row */}
      <div className="pointer-events-none relative z-10 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className={cn('text-[11px] font-bold uppercase tracking-[0.08em]', mutedClass)}>
            Investment snapshot · {snapshot.holdingsCount} {holdingsWord}
          </div>
          <div className="mt-1 flex flex-wrap items-baseline gap-2 tabular-nums">
            <span className="text-3xl font-black leading-none tracking-[-0.04em] sm:text-4xl">
              <Amount value={eurToDisplay(snapshot.portfolioValue)} currency={currency} />
            </span>

            {snapshot.dailyChange !== null && (
              <span
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold"
                style={{
                  background: snapshot.dailyChange >= 0 ? posSoft : negSoft,
                  color: snapshot.dailyChange >= 0 ? posText : negText,
                }}
              >
                <span>1D</span>
                <span>{dailyPctText ?? <Amount value={eurToDisplay(snapshot.dailyChange)} currency={currency} tone="flow" />}</span>
              </span>
            )}

            {snapshot.monthlyReturn !== null && (
              <span
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold"
                style={{
                  background: snapshot.monthlyReturn >= 0 ? posSoft : negSoft,
                  color: snapshot.monthlyReturn >= 0 ? posText : negText,
                }}
              >
                <span>1M</span>
                <Amount value={eurToDisplay(snapshot.monthlyReturn)} currency={currency} tone="flow" />
                {monthlyPctText && <span>({monthlyPctText})</span>}
              </span>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2.5">
          {snapshot.dividendForecast12m > 0 && (
            <div
              className="hidden items-center gap-1 rounded-full px-3 py-1.5 text-[11px] font-bold tabular-nums sm:inline-flex"
              style={{ background: subtleBg }}
            >
              <span>
                Div <Amount value={eurToDisplay(snapshot.dividendForecast12m)} currency={currency} />/yr
              </span>
              {monthlyDiv > 0 && (
                <span className={cn('font-semibold', mutedClass)}>
                  · <Amount value={eurToDisplay(monthlyDiv)} currency={currency} />/mo
                </span>
              )}
            </div>
          )}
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
      </div>

      {/* Centerpiece Proportional Jewel-Tone Treemap */}
      {snapshot.allocation.length > 0 && (
        <div
          className={cn(
            'relative z-10 flex flex-1 gap-2',
            isCompact ? 'flex-col' : 'flex-col sm:min-h-[120px] sm:flex-row'
          )}
        >
          {snapshot.allocation.map((slice, idx) => {
            const tone = ALLOCATION_TONES[idx % ALLOCATION_TONES.length];
            const isDim = hoveredSlice !== null && hoveredSlice !== slice.label;
            return (
              <button
                key={slice.label}
                type="button"
                onMouseEnter={() => setHoveredSlice(slice.label)}
                onMouseLeave={() => setHoveredSlice(null)}
                onFocus={() => setHoveredSlice(slice.label)}
                onBlur={() => setHoveredSlice(null)}
                onClick={() => onInspect(slice.label)}
                aria-label={`${slice.label}: ${slice.pct}% of portfolio`}
                className={cn(
                  'flex min-h-[72px] min-w-0 cursor-pointer flex-col justify-between rounded-[20px] p-3.5 text-left tabular-nums transition-all duration-200 ease-out hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:transform-none',
                  focusBtn
                )}
                style={{
                  flex: isCompact ? undefined : `${Math.max(12, slice.pct)} 1 0%`,
                  background: isDark ? tone.dark : tone.light,
                  color: isDark ? '#FFFFFF' : tone.lightInk,
                  opacity: isDim ? 0.52 : 1,
                  boxShadow: isDark
                    ? 'inset 0 1px 0 rgba(255,255,255,0.22)'
                    : 'inset 0 1px 0 rgba(255,255,255,0.75)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-[11px] font-extrabold uppercase tracking-[0.04em]">
                    {slice.label}
                  </span>
                  <span className="shrink-0 text-[11px] font-bold">{slice.pct}%</span>
                </div>
                <div className="truncate text-base font-black leading-tight">
                  <Amount value={eurToDisplay(slice.value)} currency={currency} />
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Bottom Live Movers Strip */}
      <div
        className={cn(
          'pointer-events-none relative z-10 grid gap-2',
          isCompact ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-3'
        )}
      >
        <div
          className="flex items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5 text-xs tabular-nums"
          style={{ background: posSoft, color: posText }}
        >
          <span className="font-bold">▲ Best</span>
          <span className="truncate font-extrabold">
            {snapshot.bestPerformer
              ? `${snapshot.bestPerformer.symbol} ${snapshot.bestPerformer.returnPct >= 0 ? '+' : ''}${snapshot.bestPerformer.returnPct}%`
              : '—'}
          </span>
        </div>

        <div
          className="flex items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5 text-xs tabular-nums"
          style={{ background: negSoft, color: negText }}
        >
          <span className="font-bold">▼ Worst</span>
          <span className="truncate font-extrabold">
            {snapshot.worstPerformer
              ? `${snapshot.worstPerformer.symbol} ${snapshot.worstPerformer.returnPct >= 0 ? '+' : ''}${snapshot.worstPerformer.returnPct}%`
              : '—'}
          </span>
        </div>

        <div
          className="flex items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5 text-xs tabular-nums"
          style={{ background: subtleBg }}
        >
          <span className={cn('font-bold', mutedClass)}>Anchor</span>
          <span className="truncate font-extrabold">
            {snapshot.largestPosition
              ? `${snapshot.largestPosition.symbol} · ${snapshot.largestPosition.pct}%`
              : '—'}
          </span>
        </div>
      </div>
    </section>
  );
};

export default InvestmentSnapshotTreemapCard;
