import React, { useContext, useId, useMemo, useState } from 'react';
import { area as d3Area, curveMonotoneX, line as d3Line } from 'd3-shape';
import type { Currency, FinancialGoal } from '../../../types';
import { getMainCurrency, parseLocalDate } from '../../../utils';
import { Amount, PrivacyContext } from '../../ui/Money';
import Icon from '../../ui/Icon';
import { useWidgetBox } from '../../ui/WidgetGrid';
import { cn } from '../../../lib/utils';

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

/** Locked Widget #2 · Net worth over time (DH1 · Midnight Sapphire Aurora — Dual-Epoch Danger Horizon). */
export const NetWorthHorizonCard: React.FC<NetWorthHorizonCardProps> = ({
  data,
  currency = getMainCurrency(),
  showForecast = true,
  showGoals = true,
  goals = [],
  onInspect,
  size = 'm',
}) => {
  const uid = useId().replace(/:/g, '');
  const box = useWidgetBox();
  const isPrivate = useContext(PrivacyContext);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const isCompact = box.width > 0 ? box.width < 320 : size === 's';
  const isWide = box.width > 0 ? box.width >= 680 : size === 'l';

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
        className="di-dark group flex h-full w-full cursor-pointer flex-col justify-between rounded-[30px] p-6 text-left text-white transition-transform duration-300 hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
        style={{
          backgroundColor: '#070B14',
          backgroundImage:
            'radial-gradient(ellipse 92% 68% at 62% 24%, rgba(56,189,248,0.24) 0%, rgba(15,40,80,0.5) 45%, #070B14 82%)',
          boxShadow: '0 22px 44px -20px rgba(0,0,0,0.72), inset 0 1px 0 rgba(125,211,252,0.2)',
        }}
      >
        <div className="flex w-full items-center justify-between">
          <span className="rounded-full bg-white/12 px-3 py-1 text-xs font-semibold text-white/85">Net worth</span>
          <span aria-hidden="true" className="text-white/65 transition-transform group-hover:translate-x-0.5"><Icon name="ChevronRight" size={16} /></span>
        </div>
        <div className="my-2 space-y-1">
          <p className="text-lg font-bold tracking-tight">No balance history yet</p>
          <p className="max-w-[30ch] text-xs text-blue-100/70">Add an account balance to plot your trajectory and floor.</p>
        </div>
        <span className="self-start rounded-full bg-white px-4 py-1.5 text-xs font-bold text-[#070B14]">Open details ›</span>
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
      className="di-dark group flex h-full w-full cursor-pointer flex-col justify-between overflow-hidden rounded-[30px] text-left text-white transition-transform duration-300 ease-out hover:-translate-y-0.5 active:scale-[0.994] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
      style={{
        backgroundColor: '#070B14',
        backgroundImage:
          'radial-gradient(ellipse 92% 68% at 62% 24%, rgba(56,189,248,0.24) 0%, rgba(15,40,80,0.5) 45%, #070B14 82%)',
        boxShadow: '0 22px 44px -20px rgba(0,0,0,0.74), inset 0 1px 0 rgba(125,211,252,0.2)',
      }}
    >
      {/* Dual-Epoch From → Bridge → To Header */}
      <div className={cn('w-full shrink-0', isCompact ? 'px-4 pt-4 pb-2' : 'px-5 pt-5 pb-2')}>
        {isCompact ? (
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[10px] font-bold uppercase tracking-wider text-blue-100/68">
                {activePt ? shortDate(activePt.date) : 'Now → End'}
              </div>
              <div className="mt-1 flex items-center gap-1.5 tabular-nums text-lg font-bold leading-none">
                <Amount value={activePt ? activePt.val : todayPt.val} currency={currency} />
                {hasForecast && !activePt && (
                  <>
                    <span className="text-white/40 font-normal">→</span>
                    <Amount value={endPt.val} currency={currency} className="text-sky-400" />
                  </>
                )}
              </div>
            </div>
            <span aria-hidden="true" className="text-white/65"><Icon name="ChevronRight" size={16} /></span>
          </div>
        ) : (
          <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-2 sm:flex-nowrap">
            <div className="min-w-0 shrink-0">
              <div className="text-[11px] font-bold uppercase tracking-wider text-blue-100/68">
                {activePt
                  ? `${activePt.isProjected ? 'Est' : 'Actual'} · ${shortDate(activePt.date)}`
                  : `Today · ${shortDate(todayPt.date)}`}
              </div>
              <div className="mt-1 whitespace-nowrap tabular-nums text-[clamp(1.35rem,2.4vw,1.875rem)] font-bold leading-none tracking-tight text-white">
                <Amount value={activePt ? activePt.val : todayPt.val} currency={currency} />
              </div>
            </div>

            <div className="order-3 flex w-full items-center gap-2 sm:order-none sm:w-auto sm:min-w-0 sm:flex-1 sm:flex-col sm:justify-end sm:px-1 sm:pb-1.5">
              <span
                className={cn(
                  'shrink-0 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-bold tabular-nums',
                  activeGoal
                    ? 'border border-amber-300/45 bg-amber-400/22 text-amber-200'
                    : bridgeUp
                      ? 'bg-emerald-400/20 text-emerald-200'
                      : 'bg-rose-500/22 text-rose-200'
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
              <div className="h-px flex-1 bg-white/18 sm:mt-2 sm:w-full sm:flex-none" aria-hidden="true" />
            </div>

            <div className="shrink-0 text-right">
              <div className="flex items-center justify-end gap-1 text-[11px] font-bold uppercase tracking-wider text-blue-100/68">
                <span>{hasForecast ? `${shortDate(endPt.date)} · Est` : shortDate(points[0].date)}</span>
                <span aria-hidden="true" className="transition-transform group-hover:translate-x-0.5">
                  <Icon name="ChevronRight" size={15} />
                </span>
              </div>
              <div className="mt-1 whitespace-nowrap tabular-nums text-[clamp(1.35rem,2.4vw,1.875rem)] font-bold leading-none tracking-tight text-sky-400">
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
              <stop offset="0%" stopColor="#F59E6C" stopOpacity="0.34" />
              <stop offset="100%" stopColor="#F59E6C" stopOpacity="0.02" />
            </linearGradient>
            <linearGradient id={`pf-${uid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#38BDF8" stopOpacity="0.01" />
            </linearGradient>
            <linearGradient id={`fl-${uid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#FB7185" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#FB7185" stopOpacity="0.06" />
            </linearGradient>
          </defs>
          <rect x="0" y={floorY} width={W} height={Math.max(0, H - floorY)} fill={`url(#fl-${uid})`} />
          <line x1="0" y1={floorY} x2={W} y2={floorY} stroke="#FB7185" strokeWidth="1.3" strokeDasharray="4 4" opacity="0.82" vectorEffect="non-scaling-stroke" />
          {actArea && <path d={actArea} fill={`url(#af-${uid})`} />}
          {projArea && <path d={projArea} fill={`url(#pf-${uid})`} />}
          {hasForecast && (
            <line x1={xOf(todayIdx)} y1="0" x2={xOf(todayIdx)} y2={H} stroke="rgba(255,255,255,0.4)" strokeWidth="1.2" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
          )}
          {actLine && <path d={actLine} fill="none" stroke="#F59E6C" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />}
          {projLine && <path d={projLine} fill="none" stroke="#60A5FA" strokeWidth="2.2" strokeDasharray="5 4" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />}
        </svg>

        {/* Crisp HTML overlays (never stretched or clipped!) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute z-10 size-2.5 rounded-full border-2 border-[#090C12] bg-rose-400 ring-2 ring-rose-400/40 shadow-[0_0_10px_#FB7185]"
          style={{ left: `${Math.min(97.5, Math.max(2.5, lowXPct))}%`, top: `${floorYPct}%`, transform: 'translate(-50%, -50%)' }}
        />
        <div
          className={cn(
            'pointer-events-none absolute z-10 rounded-full border border-rose-400/45 bg-[#18080C]/85 px-2.5 py-0.5 text-[11px] font-bold text-rose-200 tabular-nums whitespace-nowrap',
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
            className="pointer-events-none absolute top-1.5 rounded-full bg-white px-2 py-0.5 text-[10px] font-bold text-[#0A0D12]"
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
                'pointer-events-none absolute z-20 size-2.5 rounded-[2px] border-[1.5px] border-[#090C12] bg-amber-300 transition-transform duration-150',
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
              className="pointer-events-none absolute bottom-0 top-0 w-[1.5px] -translate-x-1/2 bg-white/60"
              style={{ left: `${xPct(hoverIdx)}%` }}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 bg-white shadow-[0_0_12px_rgba(255,255,255,0.6)]"
              style={{
                left: `${Math.min(98, Math.max(2, xPct(hoverIdx)))}%`,
                top: `${yPct(softYVal(hoverIdx))}%`,
                borderColor: activePt.isProjected ? '#60A5FA' : '#F59E6C',
              }}
            />
          </>
        )}

        {isWide && (
          <div className="pointer-events-none absolute inset-x-5 bottom-2.5 flex items-center justify-between text-[11px] font-semibold text-blue-100/65">
            <span>{shortDate(points[0].date)}</span>
            <span>{shortDate(endPt.date)}</span>
          </div>
        )}
      </div>
    </div>
  );
};
