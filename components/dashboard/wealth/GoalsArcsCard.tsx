import React, { useMemo, useState } from 'react';
import type { Currency, FinancialGoal } from '../../../types';
import { goalViews } from '../../../utils/budgetModel';
import { useIsDark } from '../../../hooks/useIsDark';
import { Amount } from '../../ui/Money';
import Icon from '../../ui/Icon';
import { useWidgetBox } from '../../ui/WidgetGrid';
import { cn } from '../../../lib/utils';
import { LIGHT_APPLE_SURFACE } from '../overview/overviewTheme';

export const GOAL_RING_COLORS_DARK = ['#10B981', '#3B82F6', '#8B5CF6', '#F59E0B', '#FB7185'] as const;
export const GOAL_RING_COLORS_LIGHT = ['#059669', '#2563EB', '#7C3AED', '#D97706', '#E11D48'] as const;

export interface GoalsArcsCardProps {
  goals: FinancialGoal[];
  currency: Currency;
  toDisplay: (amount: number, from: Currency) => number;
  onInspect: (goalId?: string) => void;
  onOpenGoals: () => void;
  size?: 's' | 'm' | 'l';
}

function polarToXY(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function arcPath(cx: number, cy: number, r: number, startDeg: number, endDeg: number): string {
  const safeEnd = Math.max(startDeg + 1, endDeg);
  const s = polarToXY(cx, cy, r, startDeg);
  const e = polarToXY(cx, cy, r, safeEnd);
  const large = Math.abs(safeEnd - startDeg) > 180 ? 1 : 0;
  return `M ${s.x.toFixed(1)} ${s.y.toFixed(1)} A ${r} ${r} 0 ${large} 1 ${e.x.toFixed(1)} ${e.y.toFixed(1)}`;
}

/** Redesigned Wealth #6 · Goals (Concept C · Concentric Goal Arcs). */
export const GoalsArcsCard: React.FC<GoalsArcsCardProps> = ({
  goals,
  currency,
  toDisplay,
  onInspect,
  onOpenGoals,
}) => {
  const isDark = useIsDark();
  const box = useWidgetBox();
  const isNarrow = box.width > 0 && box.width < 340;
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const { activeGoals, completedCount, totalSaved, totalTarget, overallPct } = useMemo(() => {
    const views = goalViews(goals, toDisplay);
    const active = views
      .filter(g => !g.done && g.target > 0)
      .sort((a, b) => b.pct - a.pct);
    const completed = views.filter(g => g.done).length;
    const saved = active.reduce((sum, g) => sum + g.saved, 0);
    const target = active.reduce((sum, g) => sum + g.target, 0);
    const pct = target > 0 ? Math.min(100, Math.round((saved / target) * 100)) : 0;
    return {
      activeGoals: active,
      completedCount: completed,
      totalSaved: saved,
      totalTarget: target,
      overallPct: pct,
    };
  }, [goals, toDisplay]);

  const surfaceStyle: React.CSSProperties = isDark
    ? {
        backgroundColor: '#09090B',
        border: '1px solid rgba(255,255,255,0.09)',
        boxShadow: '0 22px 44px -20px rgba(0,0,0,0.78), inset 0 1px 0 rgba(255,255,255,0.11)',
      }
    : LIGHT_APPLE_SURFACE;

  const mutedClass = isDark ? 'text-white/65' : 'text-[#575C66]';
  const subtleBg = isDark ? 'rgba(255,255,255,0.05)' : '#F5F6F8';
  const hoverBg = isDark ? 'rgba(255,255,255,0.10)' : '#ECEEF2';
  const trackColor = isDark ? 'rgba(255,255,255,0.09)' : 'rgba(17,19,21,0.08)';
  const palette = isDark ? GOAL_RING_COLORS_DARK : GOAL_RING_COLORS_LIGHT;

  const focusBtn = isDark
    ? 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/70'
    : 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111315]';

  if (activeGoals.length === 0) {
    return (
      <section
        aria-label="Goals"
        className={cn(
          'group relative flex h-full w-full flex-col justify-between overflow-hidden rounded-[30px] p-5 sm:p-6',
          isDark ? 'di-dark text-white' : 'di-light text-[#111315]'
        )}
        style={surfaceStyle}
      >
        <button
          type="button"
          onClick={() => onInspect()}
          aria-label="Goals: open inspector"
          className={cn('absolute inset-0 z-0 cursor-pointer rounded-[30px]', focusBtn)}
        />
        <div className="pointer-events-none relative z-10 flex items-center justify-between gap-2">
          <span className={cn('text-[11px] font-bold uppercase tracking-[0.08em]', mutedClass)}>
            Goals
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
          <p className="text-base font-extrabold tracking-tight">
            {completedCount > 0
              ? `All ${completedCount} ${completedCount === 1 ? 'goal' : 'goals'} completed`
              : 'No active goals yet'}
          </p>
          <p className={cn('mt-1 text-xs', mutedClass)}>
            {completedCount > 0
              ? 'Great work — set your next milestone to track progress here.'
              : 'Set a savings goal and its progress fills an arc here.'}
          </p>
          <button
            type="button"
            onClick={onOpenGoals}
            className={cn(
              'mt-4 inline-flex cursor-pointer items-center gap-1.5 rounded-full px-4 py-2 text-xs font-bold transition-opacity hover:opacity-90',
              isDark ? 'bg-white text-[#09090B]' : 'bg-[#111315] text-white',
              focusBtn
            )}
          >
            Open Goals
            <Icon name="ChevronRight" size={14} />
          </button>
        </div>
      </section>
    );
  }

  const arcGoals = activeGoals.slice(0, 4);
  const hiddenCount = Math.max(0, activeGoals.length - arcGoals.length);
  const radii = arcGoals.length >= 4 ? [68, 54, 40, 26] : [68, 52, 36];
  const strokeW = arcGoals.length >= 4 ? 10 : 11;
  const hoveredGoal = hoveredId ? arcGoals.find(g => g.id === hoveredId) ?? null : null;
  const totalRemaining = Math.max(0, totalTarget - totalSaved);

  const svgSize = 164;
  const cx = svgSize / 2;
  const cy = svgSize / 2;

  return (
    <section
      aria-label={`Goals: ${overallPct}% funded across ${activeGoals.length} active ${activeGoals.length === 1 ? 'goal' : 'goals'}`}
      className={cn(
        'group relative flex h-full w-full flex-col justify-between gap-3 overflow-hidden rounded-[30px] p-5 transition-transform duration-300 ease-out hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:transform-none sm:p-6',
        isDark ? 'di-dark text-white' : 'di-light text-[#111315]'
      )}
      style={surfaceStyle}
    >
      {/* Stretched inspect trigger behind interactive rows */}
      <button
        type="button"
        onClick={() => onInspect()}
        aria-label={`Open Goals inspector (${overallPct}% funded)`}
        className={cn('absolute inset-0 z-0 cursor-pointer rounded-[30px]', focusBtn)}
      />

      {/* Header */}
      <div className="pointer-events-none relative z-10 flex items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className={cn('text-[11px] font-bold uppercase tracking-[0.08em]', mutedClass)}>
            Goals progress
          </span>
          {completedCount > 0 && (
            <span
              className="rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums"
              style={{
                background: isDark ? 'rgba(16,185,129,0.16)' : '#D1FAE5',
                color: isDark ? '#6EE7B7' : '#047857',
              }}
            >
              {completedCount} done
            </span>
          )}
        </div>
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

      {/* Concentric Arcs + Legend */}
      <div
        className={cn(
          'relative z-10 flex flex-1 items-center gap-4',
          isNarrow ? 'flex-col justify-center' : 'flex-row'
        )}
      >
        <div className="relative shrink-0" style={{ width: svgSize, height: svgSize }}>
          <svg
            width={svgSize}
            height={svgSize}
            viewBox={`0 0 ${svgSize} ${svgSize}`}
            aria-hidden="true"
          >
            {arcGoals.map((g, i) => {
              const r = radii[i] ?? 26;
              const col = palette[i % palette.length];
              const pct = Math.max(0, Math.min(100, g.pct));
              const fillEnd = -135 + (pct / 100) * 270;
              const isDim = hoveredId !== null && hoveredId !== g.id;
              return (
                <g
                  key={g.id}
                  onMouseEnter={() => setHoveredId(g.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  className="cursor-pointer transition-opacity duration-200 motion-reduce:transition-none"
                  style={{ opacity: isDim ? 0.32 : 1 }}
                >
                  <path
                    d={arcPath(cx, cy, r, -135, 135)}
                    fill="none"
                    stroke={trackColor}
                    strokeWidth={strokeW}
                    strokeLinecap="round"
                  />
                  {pct > 0 && (
                    <path
                      d={arcPath(cx, cy, r, -135, fillEnd)}
                      fill="none"
                      stroke={col}
                      strokeWidth={strokeW}
                      strokeLinecap="round"
                    />
                  )}
                </g>
              );
            })}
          </svg>

          {/* Centered HTML overlay (handles <Amount /> privacy & currency cleanly) */}
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-7 text-center">
            <span className="text-base font-black leading-none tabular-nums">
              {hoveredGoal ? Math.round(hoveredGoal.pct) : overallPct}%
            </span>
            <span className={cn('mt-1 max-w-full truncate text-[11px] font-semibold tabular-nums', mutedClass)}>
              {hoveredGoal ? (
                hoveredGoal.name
              ) : (
                <Amount value={totalSaved} currency={currency} />
              )}
            </span>
          </div>
        </div>

        {/* Interactive Legend Rail */}
        <div className={cn('min-w-0 flex-1 space-y-2', isNarrow && 'w-full')}>
          {arcGoals.map((g, i) => {
            const col = palette[i % palette.length];
            const pct = Math.min(100, Math.round(g.pct));
            const isHi = hoveredId === g.id;
            return (
              <button
                key={g.id}
                type="button"
                onMouseEnter={() => setHoveredId(g.id)}
                onMouseLeave={() => setHoveredId(null)}
                onFocus={() => setHoveredId(g.id)}
                onBlur={() => setHoveredId(null)}
                onClick={() => onInspect(g.id)}
                className={cn(
                  'flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs tabular-nums transition-colors motion-reduce:transition-none',
                  focusBtn
                )}
                style={{ background: isHi ? hoverBg : subtleBg }}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="size-2 shrink-0 rounded-full"
                    style={{ background: col }}
                  />
                  <span className="truncate font-bold">{g.name}</span>
                </span>
                <span className="shrink-0 font-extrabold">{pct}%</span>
              </button>
            );
          })}

          {hiddenCount > 0 && (
            <div className={cn('pointer-events-none text-right text-[11px] font-semibold', mutedClass)}>
              +{hiddenCount} more in Inspector
            </div>
          )}
        </div>
      </div>

      {/* Footer Strip */}
      <div className={cn('pointer-events-none relative z-10 flex items-center justify-between gap-2 text-[11px] font-semibold tabular-nums', mutedClass)}>
        <span>
          <Amount value={totalSaved} currency={currency} /> saved
        </span>
        <span>
          <Amount value={totalRemaining} currency={currency} /> left
        </span>
      </div>
    </section>
  );
};

export default GoalsArcsCard;
