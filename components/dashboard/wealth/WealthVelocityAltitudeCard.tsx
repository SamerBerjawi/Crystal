import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { area as d3Area, curveMonotoneX, line as d3Line } from 'd3-shape';
import type { Currency, Transaction } from '../../../types';
import { convertToMain, currencySign, getMainCurrency, parseLocalDate, safeRound } from '../../../utils';
import { isCorrection } from '../../../utils/balanceEngine';
import { useIsDark } from '../../../hooks/useIsDark';
import { Amount } from '../../ui/Money';
import Icon from '../../ui/Icon';
import { cn } from '../../../lib/utils';
import { LIGHT_APPLE_SURFACE } from '../overview/overviewTheme';

export interface VelocityMonthPoint {
  key: string;
  date: Date;
  short: string;
  long: string;
  delta: number;
  avg: number;
}

export function computeWealthVelocitySeries(
  transactions: readonly Transaction[],
  toDisplay: (eur: number) => number,
  referenceDate = new Date()
): VelocityMonthPoint[] {
  const raw: { key: string; date: Date; short: string; long: string; delta: number }[] = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(referenceDate.getFullYear(), referenceDate.getMonth() - i, 1);
    const start = new Date(d.getFullYear(), d.getMonth(), 1);
    const end = new Date(d.getFullYear(), d.getMonth() + 1, 0, 23, 59, 59);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const short = d.toLocaleDateString('en-GB', { month: 'short' });
    const long = d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
    const delta = transactions
      .filter(
        t =>
          !t.transferId &&
          !t.isSplitParent &&
          !t.isCombinedParent &&
          !isCorrection(t) &&
          parseLocalDate(t.date) >= start &&
          parseLocalDate(t.date) <= end
      )
      .reduce((sum, t) => sum + toDisplay(convertToMain(t.amount, t.currency)), 0);
    raw.push({ key, date: d, short, long, delta: safeRound(delta, 2) });
  }

  return raw.map((item, idx, arr) => {
    const window = arr.slice(Math.max(0, idx - 2), idx + 1);
    const avg = safeRound(window.reduce((sum, w) => sum + w.delta, 0) / window.length, 2);
    return { ...item, avg };
  });
}

export interface WealthVelocityAltitudeCardProps {
  transactions: Transaction[];
  currency?: Currency;
  toDisplay?: (eur: number) => number;
  onInspect: (monthKey?: string) => void;
  size?: 's' | 'm' | 'l';
}

/** Redesigned Wealth #7 · Wealth velocity (Concept C · Altitude Velocity Curve). */
export const WealthVelocityAltitudeCard: React.FC<WealthVelocityAltitudeCardProps> = ({
  transactions,
  currency = getMainCurrency(),
  toDisplay = val => val,
  onInspect,
}) => {
  const isDark = useIsDark();
  const gradId = useId().replace(/:/g, '');
  const chartBoxRef = useRef<HTMLDivElement>(null);
  const [boxSize, setBoxSize] = useState({ width: 360, height: 148 });
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);

  useEffect(() => {
    const el = chartBoxRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(entries => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        setBoxSize({ width: Math.round(rect.width), height: Math.round(rect.height) });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const points = useMemo(
    () => computeWealthVelocitySeries(transactions, toDisplay),
    [transactions, toDisplay]
  );

  const lastIdx = Math.max(0, points.length - 1);
  const activeIdx = selectedIdx !== null ? Math.min(lastIdx, Math.max(0, selectedIdx)) : lastIdx;
  const active = points[activeIdx];
  const latest = points[lastIdx];

  const positiveCount = useMemo(() => points.filter(p => p.delta >= 0).length, [points]);
  const annualizedPace = latest ? safeRound(latest.avg * 12, 2) : 0;
  const isLatestPositive = (latest?.delta ?? 0) >= 0;

  const surfaceStyle: React.CSSProperties = isDark
    ? {
        backgroundColor: '#09090B',
        border: '1px solid rgba(255,255,255,0.09)',
        boxShadow: '0 22px 44px -20px rgba(0,0,0,0.78), inset 0 1px 0 rgba(255,255,255,0.11)',
      }
    : LIGHT_APPLE_SURFACE;

  const mutedClass = isDark ? 'text-white/65' : 'text-[#575C66]';
  const pineColor = isDark ? '#10B981' : '#059669';
  const pineText = isDark ? '#6EE7B7' : '#047857';
  const lossColor = isDark ? '#FB7185' : '#E11D48';
  const lossText = isDark ? '#FDA4AF' : '#BE123C';
  const amberColor = isDark ? '#F59E0B' : '#D97706';
  const lineStroke = isLatestPositive ? pineColor : lossColor;
  const zeroLabel = `${currencySign(currency)}0`;

  const focusBtn = isDark
    ? 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/70'
    : 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111315]';

  // True 1:1 ResizeObserver geometry
  const W = Math.max(200, boxSize.width);
  const H = Math.max(110, boxSize.height);
  const padL = 26;
  const padR = 16;
  const padT = 14;
  const padB = 24;
  const plotW = Math.max(40, W - padL - padR);
  const plotH = Math.max(40, H - padT - padB);

  const values = points.flatMap(p => [p.delta, p.avg, 0]);
  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const span = Math.max(1, rawMax - rawMin);
  const padVal = span * 0.14;
  const minV = rawMin < 0 ? rawMin - padVal : 0;
  const maxV = rawMax > 0 ? rawMax + padVal : 1;

  const xOf = (i: number) =>
    points.length > 1 ? padL + (i / (points.length - 1)) * plotW : padL + plotW / 2;
  const yOf = (v: number) => padT + ((maxV - v) / Math.max(1, maxV - minV)) * plotH;
  const yZero = yOf(0);

  const linePath = useMemo(() => {
    const gen = d3Line<VelocityMonthPoint>()
      .x((_, i) => xOf(i))
      .y(d => yOf(d.delta))
      .curve(curveMonotoneX);
    return gen(points) ?? '';
  }, [points, W, H, minV, maxV]);

  const avgPath = useMemo(() => {
    const gen = d3Line<VelocityMonthPoint>()
      .x((_, i) => xOf(i))
      .y(d => yOf(d.avg))
      .curve(curveMonotoneX);
    return gen(points) ?? '';
  }, [points, W, H, minV, maxV]);

  const areaPath = useMemo(() => {
    const gen = d3Area<VelocityMonthPoint>()
      .x((_, i) => xOf(i))
      .y0(() => yZero)
      .y1(d => yOf(d.delta))
      .curve(curveMonotoneX);
    return gen(points) ?? '';
  }, [points, W, H, minV, maxV, yZero]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (points.length === 0) return;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setSelectedIdx(Math.max(0, activeIdx - 1));
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      setSelectedIdx(Math.min(lastIdx, activeIdx + 1));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setSelectedIdx(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setSelectedIdx(lastIdx);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onInspect(active?.key);
    }
  };

  return (
    <section
      aria-label="Wealth velocity"
      className={cn(
        'group relative flex h-full w-full flex-col justify-between gap-3 overflow-hidden rounded-[30px] p-5 transition-transform duration-300 ease-out hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:transform-none sm:p-6',
        isDark ? 'di-dark text-white' : 'di-light text-[#111315]'
      )}
      style={surfaceStyle}
    >
      {/* Stretched inspect trigger behind interactive chart */}
      <button
        type="button"
        onClick={() => onInspect(active?.key)}
        aria-label="Open Wealth velocity inspector"
        className={cn('absolute inset-0 z-0 cursor-pointer rounded-[30px]', focusBtn)}
      />

      {/* Header */}
      <div className="pointer-events-none relative z-10 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className={cn('text-[11px] font-bold uppercase tracking-[0.08em]', mutedClass)}>
            Wealth velocity · {active?.short ?? '—'}
          </div>
          <div className="mt-1 flex flex-wrap items-baseline gap-2 tabular-nums">
            <span
              className="text-3xl font-black leading-none tracking-[-0.03em]"
              style={{ color: (active?.delta ?? 0) >= 0 ? pineText : lossText }}
            >
              <Amount value={active?.delta ?? 0} currency={currency} tone="flow" />
            </span>
            <span className={cn('text-xs font-semibold', mutedClass)}>
              avg <Amount value={active?.avg ?? 0} currency={currency} />
            </span>
          </div>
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

      {/* 1:1 Monotone Altitude Velocity Curve */}
      <div
        ref={chartBoxRef}
        role="slider"
        tabIndex={0}
        aria-label="Inspect monthly wealth velocity"
        aria-valuemin={0}
        aria-valuemax={lastIdx}
        aria-valuenow={activeIdx}
        aria-valuetext={active ? `${active.long}` : undefined}
        onKeyDown={handleKeyDown}
        onMouseLeave={() => setSelectedIdx(null)}
        className={cn('relative z-10 min-h-[120px] w-full flex-1 rounded-2xl', focusBtn)}
      >
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="block h-full w-full overflow-visible">
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={lineStroke} stopOpacity={isDark ? 0.34 : 0.24} />
              <stop offset="100%" stopColor={lineStroke} stopOpacity={0} />
            </linearGradient>
          </defs>

          {/* Dashed zero baseline */}
          <line
            x1={padL}
            x2={W - padR}
            y1={yZero}
            y2={yZero}
            stroke={isDark ? 'rgba(255,255,255,0.22)' : 'rgba(17,19,21,0.2)'}
            strokeWidth={1}
            strokeDasharray="3 3"
          />
          <text
            x={0}
            y={yZero + 4}
            fontSize={11}
            fontWeight={600}
            fill={isDark ? 'rgba(255,255,255,0.55)' : '#646A75'}
          >
            {zeroLabel}
          </text>

          {/* Area & curves */}
          {areaPath && <path d={areaPath} fill={`url(#${gradId})`} />}
          {avgPath && (
            <path
              d={avgPath}
              fill="none"
              stroke={amberColor}
              strokeWidth={1.75}
              strokeDasharray="4 4"
              strokeLinecap="round"
            />
          )}
          {linePath && (
            <path
              d={linePath}
              fill="none"
              stroke={lineStroke}
              strokeWidth={2.5}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {/* Month nodes + hit columns */}
          {points.map((p, i) => {
            const cx = xOf(i);
            const cy = yOf(p.delta);
            const isSel = i === activeIdx;
            const isLast = i === lastIdx;
            const dotCol = p.delta >= 0 ? pineColor : lossColor;
            return (
              <g
                key={p.key}
                className="cursor-pointer"
                onMouseEnter={() => setSelectedIdx(i)}
                onClick={e => {
                  e.stopPropagation();
                  onInspect(p.key);
                }}
              >
                <rect
                  x={cx - plotW / Math.max(2, points.length) / 2}
                  y={0}
                  width={plotW / Math.max(1, points.length)}
                  height={H}
                  fill="transparent"
                />
                {isLast && (
                  <circle
                    cx={cx}
                    cy={cy}
                    r={10}
                    fill={dotCol}
                    opacity={0.22}
                    className="motion-safe:animate-pulse"
                  />
                )}
                <circle
                  cx={cx}
                  cy={cy}
                  r={isSel ? 5.5 : 3.5}
                  fill={dotCol}
                  stroke={isDark ? '#09090B' : '#FFFFFF'}
                  strokeWidth={2}
                />
                <text
                  x={cx}
                  y={H - 5}
                  textAnchor="middle"
                  fontSize={11}
                  fontWeight={isSel ? 800 : 600}
                  fill={
                    isSel
                      ? isDark
                        ? '#FFFFFF'
                        : '#111315'
                      : isDark
                        ? 'rgba(255,255,255,0.6)'
                        : '#575C66'
                  }
                >
                  {p.short}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Footer Strip */}
      <div
        className={cn(
          'pointer-events-none relative z-10 flex items-center justify-between gap-2 border-t pt-2.5 text-[11px] font-semibold tabular-nums',
          isDark ? 'border-white/[0.08]' : 'border-black/[0.08]',
          mutedClass
        )}
      >
        <span className="inline-flex items-center gap-2">
          <span
            aria-hidden="true"
            className="w-3 border-t-2 border-dashed"
            style={{ borderColor: amberColor }}
          />
          {positiveCount} of {points.length} months positive
        </span>
        <span className={cn('font-extrabold', isDark ? 'text-white' : 'text-[#111315]')}>
          <Amount value={annualizedPace} currency={currency} tone="flow" />/yr
        </span>
      </div>
    </section>
  );
};

export default WealthVelocityAltitudeCard;
