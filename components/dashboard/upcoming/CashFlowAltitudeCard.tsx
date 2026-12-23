import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { area as d3Area, curveMonotoneX, line as d3Line } from 'd3-shape';
import type { Currency } from '../../../types';
import type { CashFlowHorizonItem, ConfidenceLevel } from '../../../utils/dashboardPhase4Model';
import { currencySign, parseLocalDate } from '../../../utils';
import { useIsDark } from '../../../hooks/useIsDark';
import { Amount } from '../../ui/Money';
import Icon from '../../ui/Icon';
import { useWidgetBox } from '../../ui/WidgetGrid';
import { cn } from '../../../lib/utils';
import { LIGHT_APPLE_SURFACE } from '../overview/overviewTheme';

export interface CashFlowAltitudeCardProps {
  horizons: CashFlowHorizonItem[];
  currency: Currency;
  eurToDisplay: (eur: number) => number;
  onInspect: (horizonId?: string) => void;
  size?: 's' | 'm' | 'l';
}

const TONE_META: Record<
  'good' | 'neutral' | 'warn' | 'risk',
  { dotDark: string; dotLight: string; pillDark: string; pillLight: string }
> = {
  good: {
    dotDark: '#34D399',
    dotLight: '#059669',
    pillDark: 'bg-emerald-400/20 text-emerald-200 border border-emerald-400/30',
    pillLight: 'bg-[#D1FAE5] text-[#047857]',
  },
  neutral: {
    dotDark: '#38BDF8',
    dotLight: '#0284C7',
    pillDark: 'bg-sky-400/20 text-sky-200 border border-sky-400/30',
    pillLight: 'bg-[#E0F2FE] text-[#0369A1]',
  },
  warn: {
    dotDark: '#FBBF24',
    dotLight: '#D97706',
    pillDark: 'bg-amber-400/20 text-amber-200 border border-amber-400/30',
    pillLight: 'bg-[#FEF3C7] text-[#B45309]',
  },
  risk: {
    dotDark: '#FB7185',
    dotLight: '#E11D48',
    pillDark: 'bg-rose-500/24 text-rose-200 border border-rose-400/35',
    pillLight: 'bg-[#FFE4E6] text-[#BE123C]',
  },
};

const CONF_LABEL: Record<ConfidenceLevel, string> = {
  high: 'High confidence',
  medium: 'Watch',
  low: 'Low · Dip',
};

const toneForHorizon = (h: CashFlowHorizonItem, todayBal: number): 'good' | 'neutral' | 'warn' | 'risk' => {
  if (h.lowestInWindow < 0 || h.confidence === 'low') return 'risk';
  if (h.id === 'today') return 'neutral';
  if (h.delta < -0.01) {
    const dropRatio = todayBal > 0 ? Math.abs(h.delta) / todayBal : 1;
    return dropRatio > 0.08 ? 'risk' : 'warn';
  }
  if (h.confidence === 'medium') return 'warn';
  if (h.delta > 0.01) return 'good';
  return 'neutral';
};

const shortDate = (iso: string) => {
  const d = parseLocalDate(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
};

const fmtCompact = (val: number, currency: Currency) => {
  const sign = val < 0 ? '−' : '';
  const abs = Math.abs(val);
  const sym = currencySign(currency);
  if (abs >= 1_000_000) return `${sign}${sym}${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${sign}${sym}${(abs / 1_000).toFixed(1)}k`;
  return `${sign}${sym}${Math.round(abs)}`;
};

/** Locked Coming Up #1 · Cash flow snapshot (C3 · Sculpted Altitude Ridge). */
export const CashFlowAltitudeCard: React.FC<CashFlowAltitudeCardProps> = ({
  horizons,
  currency,
  eurToDisplay,
  onInspect,
}) => {
  const isDark = useIsDark();
  const uid = useId().replace(/:/g, '');
  const box = useWidgetBox();
  const isCompact = box.width > 0 && box.width < 460;
  const chartRef = useRef<HTMLDivElement | null>(null);
  const [chartSize, setChartSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  useEffect(() => {
    const el = chartRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(entries => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      const w = Math.max(1, Math.round(rect.width));
      const h = Math.max(1, Math.round(rect.height));
      setChartSize(prev => (prev.w === w && prev.h === h ? prev : { w, h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const defaultIdx = useMemo(() => {
    const flagged = horizons.findIndex(h => h.id !== 'today' && (h.confidence === 'low' || h.confidence === 'medium'));
    if (flagged >= 0) return flagged;
    return Math.min(1, Math.max(0, horizons.length - 1));
  }, [horizons]);

  const [selectedIdx, setSelectedIdx] = useState<number>(defaultIdx);
  const safeIdx = horizons.length > 0 ? Math.min(selectedIdx, horizons.length - 1) : 0;

  const surfaceStyle: React.CSSProperties = isDark
    ? {
        backgroundColor: '#09090B',
        border: '1px solid rgba(255,255,255,0.09)',
        boxShadow: '0 22px 44px -20px rgba(0,0,0,0.78), inset 0 1px 0 rgba(255,255,255,0.11)',
      }
    : LIGHT_APPLE_SURFACE;

  if (horizons.length === 0) {
    return (
      <button
        type="button"
        onClick={() => onInspect()}
        aria-label="Cash flow snapshot: no forecast data yet"
        className={cn(
          'group flex h-full w-full cursor-pointer items-center justify-between gap-4 rounded-[30px] p-6 text-left transition-transform duration-300 hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:transform-none focus-visible:outline-2 focus-visible:outline-offset-2',
          isDark ? 'di-dark text-white focus-visible:outline-emerald-400' : 'di-light text-[#111315] focus-visible:outline-[#111315]'
        )}
        style={surfaceStyle}
      >
        <div>
          <p className={cn('text-[11px] font-bold uppercase tracking-[0.08em]', isDark ? 'text-white/60' : 'text-[#646A75]')}>
            Cash flow outlook
          </p>
          <p className="mt-1 text-lg font-extrabold tracking-tight">No forecast yet</p>
          <p className={cn('mt-1 text-xs', isDark ? 'text-white/60' : 'text-[#646A75]')}>
            Add recurring income or bills to map your 30d, 90d, and 1Y altitude ridge.
          </p>
        </div>
        <span aria-hidden="true" className={cn('shrink-0 transition-transform group-hover:translate-x-0.5', isDark ? 'text-white/55' : 'text-[#8A909B]')}>
          <Icon name="ChevronRight" size={18} />
        </span>
      </button>
    );
  }

  const active = horizons[safeIdx];
  const todayBal = horizons[0]?.balance ?? 0;
  const activeToneKey = toneForHorizon(active, todayBal);
  const activeTone = TONE_META[activeToneKey];
  const displayBal = eurToDisplay(active.balance);
  const displayDelta = eurToDisplay(active.delta);
  const displayFloor = eurToDisplay(active.lowestInWindow);

  // True 1:1 pixel SVG ridge coordinates (stretches cleanly edge-to-edge on wide cards)
  const W = chartSize.w > 0 ? chartSize.w : box.width > 0 ? Math.max(260, box.width - 48) : 600;
  const H = chartSize.h > 0 ? chartSize.h : 166;
  const baseY = H - 28;
  const topY = 38;
  const botY = Math.max(topY + 24, baseY - 24);
  const count = horizons.length;
  const padX = count === 1 ? W / 2 : Math.min(82, Math.max(36, Math.round(W * 0.1)));
  const stepX = count > 1 ? (W - padX * 2) / (count - 1) : 0;

  const displayVals = horizons.map(h => eurToDisplay(h.balance));
  const showLowMarker = active.lowestInWindow < active.balance - 1;
  const minVal = Math.min(...displayVals, ...(showLowMarker ? [displayFloor] : []));
  const maxVal = Math.max(...displayVals);
  const span = Math.max(1, maxVal - minVal);
  const yOf = (val: number) => (span <= 1 ? (topY + botY) / 2 : botY - ((val - minVal) / span) * (botY - topY));
  const deltaPct = todayBal > 0 && active.id !== 'today' ? Math.round((active.delta / todayBal) * 100) : null;

  const coords: [number, number][] = horizons.map((_, i) => [padX + i * stepX, yOf(displayVals[i])]);
  const lineGen = d3Line<[number, number]>().x(d => d[0]).y(d => d[1]).curve(curveMonotoneX);
  const areaGen = d3Area<[number, number]>().x(d => d[0]).y0(baseY).y1(d => d[1]).curve(curveMonotoneX);
  const linePath = coords.length > 1 ? lineGen(coords) ?? '' : '';
  const areaPath = coords.length > 1 ? areaGen(coords) ?? '' : '';

  const colorFor = (h: CashFlowHorizonItem) => {
    const t = TONE_META[toneForHorizon(h, todayBal)];
    return isDark ? t.dotDark : t.dotLight;
  };
  const stopPct = (i: number) => (count <= 1 ? 50 : Math.round((i / (count - 1)) * 100));

  return (
    <section
      aria-label={`Cash flow outlook, ${active.label} selected.`}
      className={cn(
        'group relative flex h-full w-full flex-col justify-between overflow-hidden rounded-[30px] text-left transition-transform duration-300 ease-out hover:-translate-y-0.5 active:scale-[0.995] motion-reduce:transition-none motion-reduce:transform-none',
        isDark ? 'di-dark text-white' : 'di-light text-[#111315]',
        isCompact ? 'p-4' : 'px-6 py-5'
      )}
      style={surfaceStyle}
    >
      <button
        type="button"
        onClick={() => onInspect(active.id)}
        aria-label={`Cash flow outlook, ${active.label} selected. Open inspector.`}
        className={cn(
          'absolute inset-0 z-0 cursor-pointer rounded-[30px] focus-visible:outline-2 focus-visible:outline-offset-[-2px]',
          isDark ? 'focus-visible:outline-emerald-400' : 'focus-visible:outline-[#111315]'
        )}
      />

      {/* Header Row */}
      <div className="pointer-events-none relative z-10 flex w-full shrink-0 flex-nowrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className={cn('text-[11px] font-bold uppercase tracking-[0.08em]', isDark ? 'text-white/60' : 'text-[#646A75]')}>
              Cash flow snapshot · {active.label} ({shortDate(active.date)})
            </span>
            <span className={cn('inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-bold', isDark ? activeTone.pillDark : activeTone.pillLight)}>
              {CONF_LABEL[active.confidence]}
            </span>
          </div>
          <div className="mt-1.5 flex flex-wrap items-baseline gap-2.5">
            <span className="whitespace-nowrap tabular-nums text-[clamp(1.6rem,3vw,2.35rem)] font-extrabold leading-none tracking-tight">
              <Amount value={displayBal} currency={currency} />
            </span>
            {active.id !== 'today' ? (
              <span
                className={cn(
                  'whitespace-nowrap text-xs font-bold tabular-nums',
                  displayDelta >= 0 ? (isDark ? 'text-emerald-300' : 'text-[#047857]') : isDark ? 'text-rose-300' : 'text-[#BE123C]'
                )}
              >
                <Amount value={displayDelta} currency={currency} tone="flow" />
                {deltaPct !== null && (
                  <span className="ml-1 opacity-85">
                    ({deltaPct > 0 ? `+${deltaPct}` : deltaPct}%)
                  </span>
                )}{' '}
                <span className={cn('font-semibold', isDark ? 'text-white/60' : 'text-[#646A75]')}>vs today</span>
              </span>
            ) : (
              <span className={cn('text-xs font-semibold', isDark ? 'text-white/60' : 'text-[#646A75]')}>Projected starting cash</span>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2.5">
          {!isCompact ? (
            <span
              className={cn(
                'inline-flex items-center rounded-full px-3 py-1 text-[11px] font-bold tabular-nums',
                isDark ? 'bg-white/[0.08] text-white/82' : 'bg-[#F3F4F6] text-[#374151]'
              )}
            >
              Lowest in window <Amount value={displayFloor} currency={currency} className="ml-1" />
            </span>
          ) : (
            <span
              className={cn(
                'inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums',
                isDark ? 'bg-white/[0.08] text-white/80' : 'bg-[#F3F4F6] text-[#374151]'
              )}
            >
              Low <Amount value={displayFloor} currency={currency} className="ml-1" />
            </span>
          )}
          <span
            aria-hidden="true"
            className={cn(
              'transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transition-none',
              isDark ? 'text-white/60 group-hover:text-white' : 'text-[#8A909B] group-hover:text-[#111315]'
            )}
          >
            <Icon name="ChevronRight" size={16} />
          </span>
        </div>
      </div>

      {/* Sculpted Altitude Ridge SVG */}
      <div ref={chartRef} className="pointer-events-none relative z-10 mt-2 min-h-[146px] w-full flex-1">
        <svg viewBox={`0 0 ${W} ${H}`} className="block h-full w-full overflow-visible">
          <defs>
            <linearGradient id={`rstroke-${uid}`} x1="0" y1="0" x2="1" y2="0">
              {horizons.map((h, i) => (
                <stop key={h.id} offset={`${stopPct(i)}%`} stopColor={colorFor(h)} />
              ))}
            </linearGradient>
            <linearGradient id={`rarea-${uid}`} x1="0" y1="0" x2="1" y2="0">
              {horizons.map((h, i) => (
                <stop
                  key={h.id}
                  offset={`${stopPct(i)}%`}
                  stopColor={colorFor(h)}
                  stopOpacity={isDark ? '0.26' : '0.16'}
                />
              ))}
            </linearGradient>
          </defs>

          <line
            x1={28}
            y1={baseY}
            x2={W - 28}
            y2={baseY}
            stroke={isDark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.10)'}
            strokeWidth="1.2"
          />

          {areaPath && <path d={areaPath} fill={`url(#rarea-${uid})`} />}
          {linePath && <path d={linePath} fill="none" stroke={`url(#rstroke-${uid})`} strokeWidth="4" strokeLinecap="round" />}

          {horizons.map((h, i) => {
            const [cx, cy] = coords[i];
            const col = colorFor(h);
            const isSel = i === safeIdx;
            return (
              <g
                key={h.id}
                role="button"
                tabIndex={0}
                aria-label={`Select ${h.label} horizon`}
                aria-pressed={isSel}
                className="pointer-events-auto cursor-pointer outline-none focus-visible:outline-none [&:focus-visible_.node-focus]:opacity-100"
                onClick={() => setSelectedIdx(i)}
                onKeyDown={e => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedIdx(i);
                  }
                }}
              >
                <circle cx={cx} cy={cy} r={26} fill="transparent" />
                <circle
                  className="node-focus opacity-0"
                  cx={cx}
                  cy={cy}
                  r={18}
                  fill="none"
                  stroke={isDark ? '#FFFFFF' : '#111315'}
                  strokeWidth={2}
                />
                <line
                  x1={cx}
                  y1={cy}
                  x2={cx}
                  y2={baseY}
                  stroke={isSel ? col : isDark ? 'rgba(255,255,255,0.22)' : 'rgba(15,23,42,0.16)'}
                  strokeWidth={isSel ? 2.4 : 1.4}
                  strokeDasharray={isSel ? undefined : '3 3'}
                />
                <circle cx={cx} cy={baseY} r={isSel ? 4.5 : 3} fill={col} />
                {isSel && showLowMarker && (
                  <g aria-hidden="true">
                    <circle
                      cx={cx}
                      cy={yOf(displayFloor)}
                      r={4.5}
                      fill={isDark ? '#09090B' : '#FFFFFF'}
                      stroke={isDark ? '#FB7185' : '#E11D48'}
                      strokeWidth={2}
                    />
                  </g>
                )}
                {isSel && <circle cx={cx} cy={cy} r={14} fill={col} opacity={isDark ? 0.25 : 0.18} />}
                <circle
                  cx={cx}
                  cy={cy}
                  r={isSel ? 8.5 : 6}
                  fill={col}
                  stroke={isDark ? '#09090B' : '#FFFFFF'}
                  strokeWidth={2.6}
                />
                {(() => {
                  const lbl = fmtCompact(displayVals[i], currency);
                  const w = Math.max(46, lbl.length * 7 + 12);
                  const yLbl = cy - 22;
                  return (
                    <>
                      <rect
                        x={cx - w / 2}
                        y={yLbl - 10}
                        width={w}
                        height={18}
                        rx={9}
                        fill={isDark ? '#09090B' : '#FFFFFF'}
                        fillOpacity={isDark ? 0.9 : 0.92}
                      />
                      <text
                        x={cx}
                        y={yLbl + 3}
                        textAnchor="middle"
                        fill={isSel ? (isDark ? '#FFFFFF' : '#111315') : isDark ? 'rgba(255,255,255,0.68)' : '#475569'}
                        fontSize="11.5"
                        fontWeight="800"
                      >
                        {lbl}
                      </text>
                    </>
                  );
                })()}
                <text
                  x={cx}
                  y={baseY + 18}
                  textAnchor="middle"
                  fill={isSel ? (isDark ? '#FFFFFF' : '#111315') : isDark ? 'rgba(255,255,255,0.65)' : '#575C66'}
                  fontSize="11"
                  fontWeight="800"
                  letterSpacing="0.06em"
                >
                  {h.label.toUpperCase()}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </section>
  );
};
