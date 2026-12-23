import React, { useContext, useId, useMemo, useState } from 'react';
import { area as d3Area, curveMonotoneX, line as d3Line } from 'd3-shape';
import type { Currency, FinancialGoal } from '../../../types';
import { getMainCurrency, parseLocalDate } from '../../../utils';
import { useIsDark } from '../../../hooks/useIsDark';
import { Amount, PrivacyContext } from '../../ui/Money';
import Icon from '../../ui/Icon';
import { useWidgetBox } from '../../ui/WidgetGrid';
import { cn } from '../../../lib/utils';
import { LIGHT_APPLE_SURFACE } from './overviewTheme';

export interface NetWorthSeriesPoint {
  name: string;
  value?: number;
  actual?: number;
  forecast?: number;
}

export interface NetWorthHorizonCardProps {
  data: NetWorthSeriesPoint[];
  currency?: Currency;
  showForecast?: boolean;
  showGoals?: boolean;
  goals?: FinancialGoal[];
  onInspect: () => void;
  size?: 's' | 'm' | 'l';
}

interface ParsedPoint {
  name: string;
  date: Date;
  val: number;
  isProjected: boolean;
}

const shortDate = (d: Date) =>
  Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

/** Convex 3-tap corner softening: gently rounds cliff corners with zero overshoot while keeping plateaus crisp. */
function softenSeries(vals: number[], pinnedIndices: Set<number>, passes = 1): number[] {
  let curr = vals.slice();
  const n = curr.length;
  if (n < 3) return curr;
  for (let p = 0; p < passes; p++) {
    const next = curr.slice();
    for (let i = 1; i < n - 1; i++) {
      if (pinnedIndices.has(i)) continue;
      next[i] = 0.15 * curr[i - 1] + 0.7 * curr[i] + 0.15 * curr[i + 1];
    }
    curr = next;
  }
  return curr;
}

const DARK_NEUTRAL_SURFACE: React.CSSProperties = {
  backgroundColor: '#0E0E10',
  backgroundImage:
    'radial-gradient(ellipse 85% 60% at 62% 16%, rgba(255,255,255,0.05) 0%, rgba(160,160,168,0.03) 44%, #0B0B0D 84%)',
  boxShadow: '0 22px 44px -20px rgba(0,0,0,0.74), inset 0 1px 0 rgba(255,255,255,0.11)',
};

/** Locked Widget #2 · Net worth over time (Neutral Obsidian in dark, L2 Pure Apple Studio in light). */
export const NetWorthHorizonCard: React.FC<NetWorthHorizonCardProps> = ({
  data,
  currency = getMainCurrency(),
  showForecast = true,
  showGoals = true,
  goals = [],
  onInspect,
  size = 'm',
}) => {
  const isDark = useIsDark();
  const uid = useId().replace(/:/g, '');
  const box = useWidgetBox();
  const isPrivate = useContext(PrivacyContext);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const isCompact = box.width > 0 ? box.width < 320 : size === 's';
  const isWide = box.width > 0 ? box.width >= 680 : size === 'l';
  const surfaceStyle = isDark ? DARK_NEUTRAL_SURFACE : LIGHT_APPLE_SURFACE;

  const { points, todayIdx, lowIdx, lowVal, yMin, yMax, goalMarks } = useMemo(() => {
    const raw: ParsedPoint[] = [];
    let lastActual = -1;
    for (const pt of data) {
      const actualVal = pt.actual !== undefined ? pt.actual : pt.value;
      const isProj = actualVal === undefined && pt.forecast !== undefined;
      const val = actualVal !== undefined ? actualVal : pt.forecast;
      if (val === undefined || Number.isNaN(val)) continue;
      if (!showForecast && isProj && lastActual >= 0) continue;
      if (!isProj) lastActual = raw.length;
      raw.push({ name: pt.name, date: parseLocalDate(pt.name), val, isProjected: isProj });
    }
    if (raw.length === 0) {
      return { points: [], todayIdx: 0, lowIdx: 0, lowVal: 0, yMin: 0, yMax: 100, goalMarks: [] };
    }
    const tIdx = lastActual >= 0 ? lastActual : raw.length - 1;
    let lIdx = tIdx;
    let lVal = raw[tIdx].val;
    for (let i = tIdx; i < raw.length; i++) {
      if (raw[i].val < lVal) {
        lVal = raw[i].val;
        lIdx = i;
      }
    }
    const allVals = raw.map(p => p.val);
    const minAll = Math.min(...allVals);
    const maxAll = Math.max(...allVals);
    const span = Math.max(1, maxAll - minAll);
    const pad = Math.max(span * 0.14, Math.abs(maxAll) * 0.03, 50);

    const startMs = raw[0].date.getTime();
    const endMs = raw[raw.length - 1].date.getTime();
    const matchedGoals: { idx: number; label: string; date: string }[] = [];
    if (showGoals && goals.length > 0 && endMs > startMs) {
      const seenIdx = new Set<number>();
      for (const g of goals) {
        if (!g.date) continue;
        const gMs = parseLocalDate(g.date).getTime();
        if (Number.isNaN(gMs) || gMs < startMs || gMs > endMs) continue;
        let closest = 0;
        let bestDiff = Infinity;
        for (let i = 0; i < raw.length; i++) {
          const diff = Math.abs(raw[i].date.getTime() - gMs);
          if (diff < bestDiff) {
            bestDiff = diff;
            closest = i;
          }
        }
        if (seenIdx.has(closest)) continue;
        seenIdx.add(closest);
        matchedGoals.push({ idx: closest, label: g.name, date: g.date });
      }
    }

    return {
      points: raw,
      todayIdx: tIdx,
      lowIdx: lIdx,
      lowVal: lVal,
      yMin: minAll - pad,
      yMax: maxAll + pad,
      goalMarks: matchedGoals,
    };
  }, [data, showForecast, showGoals, goals]);

  if (points.length === 0) {
    return (
      <button
        type="button"
        onClick={onInspect}
        aria-label="Net worth over time: no balance history yet"
        className={cn(
          'group flex h-full w-full cursor-pointer flex-col justify-between rounded-[30px] p-6 text-left transition-transform duration-300 hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400',
          isDark ? 'di-dark text-white' : 'di-light text-[#0F172A]'
        )}
        style={surfaceStyle}
      >
        <div className="flex w-full items-center justify-between">
          <span
            className={cn(
              'rounded-full px-3 py-1 text-xs font-semibold',
              isDark ? 'bg-white/12 text-white/85' : 'bg-black/[0.06] text-[#474D57]'
            )}
          >
            Net worth
          </span>
          <span
            aria-hidden="true"
            className={cn('transition-transform group-hover:translate-x-0.5', isDark ? 'text-white/65' : 'text-[#8A909B]')}
          >
            <Icon name="ChevronRight" size={16} />
          </span>
        </div>
        <div className="my-2 space-y-1">
          <p className="text-lg font-bold tracking-tight">No balance history yet</p>
          <p className={cn('max-w-[30ch] text-xs', isDark ? 'text-white/60' : 'text-[#64748B]')}>
            Add an account balance to plot your trajectory and floor.
          </p>
        </div>
        <span
          className={cn(
            'self-start rounded-full px-4 py-1.5 text-xs font-bold',
            isDark ? 'bg-white text-[#0E0E10]' : 'bg-[#111315] text-white'
          )}
        >
          Open details ›
        </span>
      </button>
    );
  }

  const todayPt = points[todayIdx];
  const endPt = points[points.length - 1];
  const activePt = hoverIdx !== null && points[hoverIdx] ? points[hoverIdx] : null;
  const delta = endPt.val - todayPt.val;
  const hasForecast = points.length - 1 > todayIdx;
  const bridgeDelta = hasForecast ? delta : endPt.val - points[0].val;
  const bridgeUp = bridgeDelta >= 0;

  const activeGoal =
    activePt && hoverIdx !== null
      ? goalMarks.find(g => Math.abs(g.idx - hoverIdx) <= Math.max(0, Math.round(points.length * 0.015)))
      : undefined;

  const W = 600;
  const H = 160;
  const padTop = 16;
  const padBot = isWide ? 30 : 16;
  const rangeY = Math.max(1, yMax - yMin);
  const xPct = (idx: number) => (points.length <= 1 ? 50 : (idx / (points.length - 1)) * 100);
  const yPct = (val: number) => ((padTop + (1 - (val - yMin) / rangeY) * (H - padTop - padBot)) / H) * 100;
  const xOf = (idx: number) => (xPct(idx) / 100) * W;
  const yOf = (val: number) => (yPct(val) / 100) * H;

  const actualSlice = points.slice(0, todayIdx + 1);
  const projSlice = hasForecast ? points.slice(todayIdx) : [];

  const actPinned = new Set<number>([0, Math.max(0, actualSlice.length - 1)]);
  const projPinned = new Set<number>([0, Math.max(0, projSlice.length - 1)]);
  if (lowIdx >= todayIdx) projPinned.add(lowIdx - todayIdx);
  for (const g of goalMarks) {
    if (g.idx <= todayIdx) actPinned.add(g.idx);
    if (g.idx >= todayIdx) projPinned.add(g.idx - todayIdx);
  }

  const softActVals = softenSeries(actualSlice.map(p => p.val), actPinned, 1);
  const softProjVals = softenSeries(projSlice.map(p => p.val), projPinned, 1);
  const softYVal = (idx: number) => {
    if (idx <= todayIdx) return softActVals[idx] ?? points[idx].val;
    return softProjVals[idx - todayIdx] ?? points[idx].val;
  };

  const lineGen = d3Line<[number, number]>()
    .x(d => d[0])
    .y(d => d[1])
    .curve(curveMonotoneX);
  const areaGen = d3Area<[number, number]>()
    .x(d => d[0])
    .y0(H)
    .y1(d => d[1])
    .curve(curveMonotoneX);

  const actualCoords: [number, number][] = actualSlice.map((_, i) => [xOf(i), yOf(softActVals[i])]);
  const projCoords: [number, number][] = projSlice.map((_, i) => [xOf(todayIdx + i), yOf(softProjVals[i])]);

  const actLine = actualCoords.length > 1 ? lineGen(actualCoords) ?? '' : '';
  const projLine = projCoords.length > 1 ? lineGen(projCoords) ?? '' : '';
  const actArea = actualCoords.length > 1 ? areaGen(actualCoords) ?? '' : '';
  const projArea = projCoords.length > 1 ? areaGen(projCoords) ?? '' : '';

  const floorY = yOf(lowVal);
  const floorYPct = yPct(lowVal);
  const lowXPct = xPct(lowIdx);
  const todayXPct = xPct(todayIdx);
  const floorLabelSide = lowXPct > 60 ? 'left-3.5' : 'right-3.5';

  const actStroke = isDark ? '#F59E6C' : '#EA580C';
  const projStroke = isDark ? '#60A5FA' : '#2563EB';
  const floorStroke = isDark ? '#FB7185' : '#F43F5E';
  const todayDashStroke = isDark ? 'rgba(255,255,255,0.4)' : 'rgba(15,23,42,0.28)';

  const handleMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const rel = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const idx = Math.round(rel * (points.length - 1));
    if (idx !== hoverIdx) setHoverIdx(idx);
  };

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onInspect}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onInspect();
        }
      }}
      aria-label="Net worth over time. Open trajectory inspector."
      className={cn(
        'group flex h-full w-full cursor-pointer flex-col justify-between overflow-hidden rounded-[30px] text-left transition-transform duration-300 ease-out hover:-translate-y-0.5 active:scale-[0.994] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400',
        isDark ? 'di-dark text-white' : 'di-light text-[#0F172A]'
      )}
      style={surfaceStyle}
    >
      {/* Dual-Epoch From → Bridge → To Header */}
      <div className={cn('w-full shrink-0', isCompact ? 'px-4 pt-4 pb-2' : 'px-5 pt-5 pb-2')}>
        {isCompact ? (
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className={cn('text-[10px] font-bold uppercase tracking-wider', isDark ? 'text-white/60' : 'text-[#64748B]')}>
                {activePt ? shortDate(activePt.date) : 'Now → End'}
              </div>
              <div className="mt-1 flex items-center gap-1.5 tabular-nums text-lg font-bold leading-none">
                <Amount value={activePt ? activePt.val : todayPt.val} currency={currency} />
                {hasForecast && !activePt && (
                  <>
                    <span className={cn('font-normal', isDark ? 'text-white/40' : 'text-[#94A3B8]')}>→</span>
                    <Amount value={endPt.val} currency={currency} className={isDark ? 'text-sky-400' : 'text-[#0284C7]'} />
                  </>
                )}
              </div>
            </div>
            <span aria-hidden="true" className={isDark ? 'text-white/65' : 'text-[#8A909B]'}><Icon name="ChevronRight" size={16} /></span>
          </div>
        ) : (
          <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-2 sm:flex-nowrap">
            <div className="min-w-0 shrink-0">
              <div className={cn('text-[11px] font-bold uppercase tracking-wider', isDark ? 'text-white/60' : 'text-[#64748B]')}>
                {activePt
                  ? `${activePt.isProjected ? 'Est' : 'Actual'} · ${shortDate(activePt.date)}`
                  : `Today · ${shortDate(todayPt.date)}`}
              </div>
              <div className={cn('mt-1 whitespace-nowrap tabular-nums text-[clamp(1.35rem,2.4vw,1.875rem)] font-bold leading-none tracking-tight', isDark ? 'text-white' : 'text-[#0F172A]')}>
                <Amount value={activePt ? activePt.val : todayPt.val} currency={currency} />
              </div>
            </div>

            <div className="order-3 flex w-full items-center gap-2 sm:order-none sm:w-auto sm:min-w-0 sm:flex-1 sm:flex-col sm:justify-end sm:px-1 sm:pb-1.5">
              <span
                className={cn(
                  'shrink-0 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-bold tabular-nums',
                  activeGoal
                    ? isDark
                      ? 'border border-amber-300/45 bg-amber-400/22 text-amber-200'
                      : 'border border-amber-400/50 bg-[#FEF3C7] text-[#92400E]'
                    : bridgeUp
                      ? isDark
                        ? 'bg-emerald-400/20 text-emerald-200'
                        : 'bg-[#D1FAE5] text-[#047857]'
                      : isDark
                        ? 'bg-rose-500/22 text-rose-200'
                        : 'bg-[#FFE4E6] text-[#BE123C]'
                )}
              >
                {activeGoal ? (
                  `⚑ ${activeGoal.label}`
                ) : (
                  <span className="inline-flex items-center gap-1">
                    <Icon name={bridgeUp ? 'arrow_upward' : 'arrow_downward'} size={12} />
                    <Amount value={Math.abs(bridgeDelta)} currency={currency} />
                  </span>
                )}
              </span>
              <div className={cn('h-px flex-1 sm:mt-2 sm:w-full sm:flex-none', isDark ? 'bg-white/18' : 'bg-[#E2E8F0]')} aria-hidden="true" />
            </div>

            <div className="shrink-0 text-right">
              <div className={cn('flex items-center justify-end gap-1 text-[11px] font-bold uppercase tracking-wider', isDark ? 'text-white/60' : 'text-[#64748B]')}>
                <span>{hasForecast ? `${shortDate(endPt.date)} · Est` : shortDate(points[0].date)}</span>
                <span aria-hidden="true" className={cn('transition-transform group-hover:translate-x-0.5', isDark ? 'group-hover:text-white' : 'text-[#8A909B] group-hover:text-[#0F172A]')}>
                  <Icon name="ChevronRight" size={15} />
                </span>
              </div>
              <div className={cn('mt-1 whitespace-nowrap tabular-nums text-[clamp(1.35rem,2.4vw,1.875rem)] font-bold leading-none tracking-tight', isDark ? 'text-sky-400' : 'text-[#0284C7]')}>
                <Amount value={hasForecast ? endPt.val : points[0].val} currency={currency} />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 100% Wall-to-Wall Full-Bleed Curve & Danger-Floor Band */}
      <div
        className="relative min-h-[120px] w-full flex-1"
        onMouseMove={handleMove}
        onMouseLeave={() => setHoverIdx(null)}
      >
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="absolute inset-0 block h-full w-full"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id={`af-${uid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={actStroke} stopOpacity={isDark ? '0.32' : '0.18'} />
              <stop offset="100%" stopColor={actStroke} stopOpacity="0.02" />
            </linearGradient>
            <linearGradient id={`pf-${uid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={projStroke} stopOpacity={isDark ? '0.2' : '0.14'} />
              <stop offset="100%" stopColor={projStroke} stopOpacity="0.01" />
            </linearGradient>
            <linearGradient id={`fl-${uid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={floorStroke} stopOpacity={isDark ? '0.26' : '0.13'} />
              <stop offset="100%" stopColor={floorStroke} stopOpacity={isDark ? '0.06' : '0.03'} />
            </linearGradient>
          </defs>
          <rect x="0" y={floorY} width={W} height={Math.max(0, H - floorY)} fill={`url(#fl-${uid})`} />
          <line x1="0" y1={floorY} x2={W} y2={floorY} stroke={floorStroke} strokeWidth="1.3" strokeDasharray="4 4" opacity={isDark ? '0.82' : '0.78'} vectorEffect="non-scaling-stroke" />
          {actArea && <path d={actArea} fill={`url(#af-${uid})`} />}
          {projArea && <path d={projArea} fill={`url(#pf-${uid})`} />}
          {hasForecast && (
            <line x1={xOf(todayIdx)} y1="0" x2={xOf(todayIdx)} y2={H} stroke={todayDashStroke} strokeWidth="1.2" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
          )}
          {actLine && <path d={actLine} fill="none" stroke={actStroke} strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />}
          {projLine && <path d={projLine} fill="none" stroke={projStroke} strokeWidth="2.2" strokeDasharray="5 4" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />}
        </svg>

        {/* Crisp HTML overlays (never stretched or clipped!) */}
        <div
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute z-10 size-2.5 rounded-full border-2 ring-2',
            isDark
              ? 'border-[#0E0E10] bg-rose-400 ring-rose-400/40 shadow-[0_0_10px_#FB7185]'
              : 'border-white bg-rose-500 ring-rose-500/25'
          )}
          style={{ left: `${Math.min(97.5, Math.max(2.5, lowXPct))}%`, top: `${floorYPct}%`, transform: 'translate(-50%, -50%)' }}
        />
        <div
          className={cn(
            'pointer-events-none absolute z-10 rounded-full border px-2.5 py-0.5 text-[11px] font-bold tabular-nums whitespace-nowrap',
            isDark
              ? 'border-rose-400/45 bg-[#18080C]/85 text-rose-200'
              : 'border-rose-300 bg-[#FFF1F2]/95 text-[#BE123C]',
            floorLabelSide
          )}
          style={
            floorYPct > 64
              ? { bottom: `calc(${Math.min(86, Math.max(12, 100 - floorYPct))}% + 8px)` }
              : { top: `calc(${Math.min(78, Math.max(12, floorYPct))}% + 8px)` }
          }
        >
          {isCompact ? (
            <Amount value={lowVal} currency={currency} />
          ) : (
            <>
              Floor <Amount value={lowVal} currency={currency} />
              {!isPrivate && <span className="opacity-80"> · {shortDate(points[lowIdx].date)}</span>}
            </>
          )}
        </div>

        {!isCompact && hasForecast && (
          <div
            aria-hidden="true"
            className={cn(
              'pointer-events-none absolute top-1.5 rounded-full px-2 py-0.5 text-[10px] font-bold',
              isDark ? 'bg-white text-[#0E0E10]' : 'bg-[#0F172A] text-white shadow-xs'
            )}
            style={{ left: `${Math.min(84, todayXPct)}%`, transform: 'translateX(6px)' }}
          >
            Today
          </div>
        )}

        {goalMarks.map(g => {
          const isHot = activeGoal?.idx === g.idx;
          return (
            <div
              key={`${g.label}-${g.date}`}
              aria-hidden="true"
              className={cn(
                'pointer-events-none absolute z-20 size-2.5 rounded-[2px] border-[1.5px] transition-transform duration-150',
                isDark ? 'border-[#0E0E10] bg-amber-300' : 'border-white bg-amber-500',
                isHot && 'scale-150 shadow-[0_0_12px_rgba(252,211,77,0.85)]'
              )}
              style={{
                left: `${Math.min(97.8, Math.max(2.2, xPct(g.idx)))}%`,
                top: `${yPct(points[g.idx].val)}%`,
                transform: 'translate(-50%, -50%) rotate(45deg)',
              }}
            />
          );
        })}

        {activePt && hoverIdx !== null && (
          <>
            <div
              aria-hidden="true"
              className={cn('pointer-events-none absolute bottom-0 top-0 w-[1.5px] -translate-x-1/2', isDark ? 'bg-white/60' : 'bg-[#0F172A]/45')}
              style={{ left: `${xPct(hoverIdx)}%` }}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 bg-white shadow-[0_0_12px_rgba(0,0,0,0.22)]"
              style={{
                left: `${Math.min(98, Math.max(2, xPct(hoverIdx)))}%`,
                top: `${yPct(softYVal(hoverIdx))}%`,
                borderColor: activePt.isProjected ? projStroke : actStroke,
              }}
            />
          </>
        )}

        {isWide && (
          <div className={cn('pointer-events-none absolute inset-x-5 bottom-2.5 flex items-center justify-between text-[11px] font-semibold', isDark ? 'text-white/55' : 'text-[#64748B]')}>
            <span>{shortDate(points[0].date)}</span>
            <span>{shortDate(endPt.date)}</span>
          </div>
        )}
      </div>
    </div>
  );
};
