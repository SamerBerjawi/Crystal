import React, { useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { area as d3Area, curveMonotoneX, line as d3Line } from 'd3-shape';
import type { Currency, FinancialGoal, ForecastDuration } from '../../../types';
import { currencySign, getMainCurrency, parseLocalDate } from '../../../utils';
import { useIsDark } from '../../../hooks/useIsDark';
import { Amount, PrivacyContext } from '../../ui/Money';
import Icon from '../../ui/Icon';
import { useWidgetBox } from '../../ui/WidgetGrid';
import { cn } from '../../../lib/utils';
import { LIGHT_APPLE_SURFACE } from './overviewTheme';
import { haptics } from '../../../utils/haptics';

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
  forecastDuration?: ForecastDuration;
  onChangeForecastDuration?: (d: ForecastDuration) => void;
  safetyBuffer?: number;
  onInspect: () => void;
  size?: 's' | 'm' | 'l';
}

interface ParsedPoint {
  name: string;
  date: Date;
  val: number;
  isProjected: boolean;
}

interface GoalGroup {
  idx: number;
  goals: { label: string; date: string }[];
}

type FloorSeverity = 'risk' | 'warn' | 'calm';

const HORIZON_OPTIONS: { id: ForecastDuration; label: string }[] = [
  { id: '3M', label: '3M' },
  { id: '6M', label: '6M' },
  { id: '1Y', label: '1Y' },
];

const shortDate = (d: Date) =>
  Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

const shortMonth = (d: Date) =>
  Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { month: 'short' });

const fmtAxisCompact = (val: number, currency: Currency) => {
  const sign = val < 0 ? '−' : '';
  const abs = Math.abs(val);
  const sym = currencySign(currency);
  if (abs >= 1_000_000) return `${sign}${sym}${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${sign}${sym}${abs >= 10_000 ? Math.round(abs / 1_000) : (abs / 1_000).toFixed(1)}k`;
  return `${sign}${sym}${Math.round(abs)}`;
};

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
  backgroundColor: '#09090B',
  border: '1px solid rgba(255,255,255,0.09)',
  boxShadow: '0 22px 44px -20px rgba(0,0,0,0.78), inset 0 1px 0 rgba(255,255,255,0.11)',
};

const FLOOR_THEME: Record<
  FloorSeverity,
  {
    label: string;
    strokeDark: string;
    strokeLight: string;
    dotDark: string;
    dotLight: string;
    badgeDark: string;
    badgeLight: string;
    bandOpacityDark: string;
    bandOpacityLight: string;
  }
> = {
  risk: {
    label: 'Floor',
    strokeDark: '#FB7185',
    strokeLight: '#E11D48',
    dotDark: 'border-[#09090B] bg-rose-400 ring-rose-400/40 shadow-[0_0_10px_#FB7185]',
    dotLight: 'border-white bg-rose-600 ring-rose-500/25',
    badgeDark: 'border-rose-400/45 bg-[#18080C]/90 text-rose-200',
    badgeLight: 'border-rose-300 bg-[#FFF1F2]/95 text-[#BE123C]',
    bandOpacityDark: '0.24',
    bandOpacityLight: '0.12',
  },
  warn: {
    label: 'Dip',
    strokeDark: '#FBBF24',
    strokeLight: '#B45309',
    dotDark: 'border-[#09090B] bg-amber-300 ring-amber-400/35 shadow-[0_0_10px_rgba(251,191,36,0.6)]',
    dotLight: 'border-white bg-amber-600 ring-amber-500/25',
    badgeDark: 'border-amber-400/40 bg-[#1A1205]/90 text-amber-200',
    badgeLight: 'border-amber-300 bg-[#FFFBEB]/95 text-[#92400E]',
    bandOpacityDark: '0.18',
    bandOpacityLight: '0.10',
  },
  calm: {
    label: 'Low',
    strokeDark: '#94A3B8',
    strokeLight: '#64748B',
    dotDark: 'border-[#09090B] bg-slate-300 ring-white/25',
    dotLight: 'border-white bg-slate-500 ring-slate-400/25',
    badgeDark: 'border-white/20 bg-[#121418]/90 text-white/85',
    badgeLight: 'border-black/12 bg-white/95 text-[#475569]',
    bandOpacityDark: '0.11',
    bandOpacityLight: '0.06',
  },
};

/** Locked Widget #2 · Net worth over time (Neutral Obsidian in dark, L2 Pure Apple Studio in light). */
export const NetWorthHorizonCard: React.FC<NetWorthHorizonCardProps> = ({
  data,
  currency = getMainCurrency(),
  showForecast = true,
  showGoals = true,
  goals = [],
  forecastDuration,
  onChangeForecastDuration,
  safetyBuffer = 0,
  onInspect,
  size = 'm',
}) => {
  const isDark = useIsDark();
  const uid = useId().replace(/:/g, '');
  const box = useWidgetBox();
  const isPrivate = useContext(PrivacyContext);
  const chartRef = useRef<HTMLDivElement | null>(null);
  const scrubRef = useRef({ startX: 0, didScrub: false });
  const lastTouchIdxRef = useRef<number | null>(null);
  const [chartSize, setChartSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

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

  const isCompact = box.width > 0 ? box.width < 340 : size === 's';
  const isWide = box.width > 0 ? box.width >= 680 : size === 'l';
  const surfaceStyle = isDark ? DARK_NEUTRAL_SURFACE : LIGHT_APPLE_SURFACE;

  const { points, todayIdx, lowIdx, lowVal, yMin, yMax, goalGroups } = useMemo(() => {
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
      return { points: [], todayIdx: 0, lowIdx: 0, lowVal: 0, yMin: 0, yMax: 100, goalGroups: [] as GoalGroup[] };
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
    const pad = Math.max(span * 0.16, Math.abs(maxAll) * 0.03, 50);

    const startMs = raw[0].date.getTime();
    const endMs = raw[raw.length - 1].date.getTime();
    const buckets = new Map<number, GoalGroup>();
    if (showGoals && goals.length > 0 && endMs > startMs) {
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
        const existing = buckets.get(closest);
        if (existing) {
          existing.goals.push({ label: g.name, date: g.date });
        } else {
          buckets.set(closest, { idx: closest, goals: [{ label: g.name, date: g.date }] });
        }
      }
    }

    const sortedGroups = Array.from(buckets.values()).sort((a, b) => a.idx - b.idx);
    return {
      points: raw,
      todayIdx: tIdx,
      lowIdx: lIdx,
      lowVal: lVal,
      yMin: minAll - pad,
      yMax: maxAll + pad,
      goalGroups: sortedGroups,
    };
  }, [data, showForecast, showGoals, goals]);

  if (points.length === 0) {
    return (
      <button
        type="button"
        onClick={onInspect}
        aria-label="Net worth over time: no balance history yet"
        className={cn(
          'group flex h-full w-full cursor-pointer flex-col justify-between rounded-[30px] p-6 text-left transition-transform duration-300 hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:transform-none focus-visible:outline-2 focus-visible:outline-offset-2',
          isDark ? 'di-dark text-white focus-visible:outline-sky-400' : 'di-light text-[#0F172A] focus-visible:outline-[#111315]'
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
            className={cn('transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none', isDark ? 'text-white/65' : 'text-[#8A909B]')}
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
            isDark ? 'bg-white text-[#09090B]' : 'bg-[#111315] text-white'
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
  const hasForecast = points.length - 1 > todayIdx;

  // Dynamic delta: when scrubbing, show delta relative to Today; at rest, show period delta
  const bridgeDelta = activePt
    ? activePt.val - todayPt.val
    : hasForecast
      ? endPt.val - todayPt.val
      : endPt.val - points[0].val;
  const bridgeUp = bridgeDelta >= 0;

  // Group colliding goals & find active/next goal group
  const proximity = Math.max(1, Math.round(points.length * 0.018));
  const activeGoalGroup =
    activePt && hoverIdx !== null
      ? goalGroups.find(g => Math.abs(g.idx - hoverIdx) <= proximity)
      : undefined;
  const nextGoalGroup = goalGroups.find(g => g.idx >= todayIdx) ?? null;

  // State-aware floor severity (no more crying wolf in red when healthy)
  const dropRatio = todayPt.val > 0 ? (todayPt.val - lowVal) / todayPt.val : 0;
  const floorSeverity: FloorSeverity =
    lowVal < 0 || (safetyBuffer > 0 && lowVal < safetyBuffer) || dropRatio >= 0.2
      ? 'risk'
      : dropRatio >= 0.08
        ? 'warn'
        : 'calm';
  const floorTheme = FLOOR_THEME[floorSeverity];

  // True 1:1 pixel SVG coordinate space (eliminates stretched dashes/dots)
  const W = chartSize.w > 0 ? chartSize.w : box.width > 0 ? Math.max(240, box.width) : 600;
  const H = chartSize.h > 0 ? chartSize.h : box.height > 0 ? Math.max(120, box.height - 86) : 170;
  const padTop = 22;
  const padBot = isCompact ? 18 : 28;
  const rangeY = Math.max(1, yMax - yMin);
  const xPct = (idx: number) => (points.length <= 1 ? 50 : (idx / (points.length - 1)) * 100);
  const yPct = (val: number) => ((padTop + (1 - (val - yMin) / rangeY) * Math.max(1, H - padTop - padBot)) / H) * 100;
  const xOf = (idx: number) => (xPct(idx) / 100) * W;
  const yOf = (val: number) => (yPct(val) / 100) * H;

  const actualSlice = points.slice(0, todayIdx + 1);
  const projSlice = hasForecast ? points.slice(todayIdx) : [];

  const actPinned = new Set<number>([0, Math.max(0, actualSlice.length - 1)]);
  const projPinned = new Set<number>([0, Math.max(0, projSlice.length - 1)]);
  if (lowIdx >= todayIdx) projPinned.add(lowIdx - todayIdx);
  for (const g of goalGroups) {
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
  const todayYPct = yPct(softYVal(todayIdx));
  const floorLabelSide = lowXPct > 58 ? 'left-3.5' : 'right-3.5';

  // Quiet Y-axis reference hairlines: Today baseline + €0 (if in view) or upper peak line
  const refZeroInRange = yMin <= 0 && yMax >= 0 && Math.abs(todayPt.val) > rangeY * 0.14;
  const maxVal = Math.max(...points.map(p => p.val));
  const secondaryRefVal = refZeroInRange ? 0 : maxVal;
  const todayRefY = yOf(todayPt.val);
  const secondaryRefY = yOf(secondaryRefVal);
  const showSecondaryRef = Math.abs(secondaryRefY - todayRefY) >= 28;

  // Quiet bottom month boundary ticks (deduplicated & collision-guarded by pixel gap)
  const monthTicks: { idx: number; label: string; x: number }[] = [];
  if (!isCompact && points.length >= 4) {
    const minGapPx = 52;
    let prevMonth = -1;
    let lastX = -999;
    for (let i = 0; i < points.length; i++) {
      const d = points[i].date;
      if (Number.isNaN(d.getTime())) continue;
      const m = d.getMonth() + d.getFullYear() * 12;
      if (m === prevMonth) continue;
      const x = xOf(i);
      if (x < 24 || x > W - 32 || x - lastX < minGapPx) {
        prevMonth = m;
        continue;
      }
      prevMonth = m;
      lastX = x;
      monthTicks.push({ idx: i, label: shortMonth(d), x });
    }
  }

  const actStroke = isDark ? '#F59E6C' : '#EA580C';
  const projStroke = isDark ? '#60A5FA' : '#2563EB';
  const floorStroke = isDark ? floorTheme.strokeDark : floorTheme.strokeLight;
  const todayDashStroke = isDark ? 'rgba(255,255,255,0.34)' : 'rgba(15,23,42,0.22)';
  const refLineStroke = isDark ? 'rgba(255,255,255,0.10)' : 'rgba(15,23,42,0.08)';
  const refTextCls = isDark ? 'fill-white/55' : 'fill-[#575C66]/85';

  const handleMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const rel = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const idx = Math.round(rel * (points.length - 1));
    if (idx !== hoverIdx) setHoverIdx(idx);
    return idx;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    scrubRef.current = { startX: e.clientX, didScrub: false };
    lastTouchIdxRef.current = null;
    if (e.pointerType !== 'touch') {
      handleMove(e);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') {
      if (Math.abs(e.clientX - scrubRef.current.startX) > 6) {
        scrubRef.current.didScrub = true;
      }
      if (!scrubRef.current.didScrub) return;
      const idx = handleMove(e);
      if (idx !== lastTouchIdxRef.current) {
        lastTouchIdxRef.current = idx;
        haptics.selection();
      }
      return;
    }
    handleMove(e);
  };

  const handlePointerUpOrCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') {
      setHoverIdx(null);
      lastTouchIdxRef.current = null;
    }
  };

  const handleChartClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (scrubRef.current.didScrub) {
      scrubRef.current.didScrub = false;
      e.stopPropagation();
      return;
    }
    onInspect();
  };

  const handleChartKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const base = hoverIdx ?? todayIdx;
    const step = e.shiftKey ? Math.max(1, Math.round(points.length / 10)) : 1;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      setHoverIdx(Math.min(points.length - 1, base + step));
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setHoverIdx(Math.max(0, base - step));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setHoverIdx(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setHoverIdx(points.length - 1);
    } else if (e.key === 'Escape') {
      setHoverIdx(null);
    }
  };

  const activeGoalLabel = activeGoalGroup
    ? activeGoalGroup.goals.length === 1
      ? activeGoalGroup.goals[0].label
      : `${activeGoalGroup.goals[0].label} +${activeGoalGroup.goals.length - 1}`
    : '';

  const activeSrText = activePt
    ? `${activePt.isProjected ? 'Projected' : 'Actual'} ${shortDate(activePt.date)}: ${
        isPrivate ? 'hidden' : `${Math.round(activePt.val)} ${currency}`
      }${activeGoalLabel ? `, goal ${activeGoalLabel}` : ''}`
    : '';

  const scrubXPct = hoverIdx !== null ? xPct(hoverIdx) : 0;
  const scrubYPct = hoverIdx !== null ? yPct(softYVal(hoverIdx)) : 0;
  const tooltipBelow = scrubYPct < 30;
  const showInlineHorizons = showForecast && Boolean(onChangeForecastDuration) && !isCompact;

  // Next upcoming goal pill (shown when not scrubbing and separated from Today pill)
  const showNextGoalPill =
    !isCompact &&
    !activePt &&
    nextGoalGroup !== null &&
    Math.abs(xPct(nextGoalGroup.idx) - todayXPct) > 10;

  return (
    <section
      aria-label="Net worth over time."
      className={cn(
        'group relative flex h-full w-full flex-col justify-between overflow-hidden rounded-[30px] text-left transition-transform duration-300 ease-out hover:-translate-y-0.5 active:scale-[0.994] motion-reduce:transition-none motion-reduce:transform-none',
        isDark ? 'di-dark text-white' : 'di-light text-[#0F172A]'
      )}
      style={surfaceStyle}
    >
      <button
        type="button"
        onClick={onInspect}
        aria-label="Net worth over time. Open trajectory inspector."
        className={cn(
          'absolute inset-0 z-0 cursor-pointer rounded-[30px] focus-visible:outline-2 focus-visible:outline-offset-[-2px]',
          isDark ? 'focus-visible:outline-sky-400' : 'focus-visible:outline-[#111315]'
        )}
      />

      {/* Dual-Epoch From → Bridge → To Header */}
      <div className={cn('pointer-events-none relative z-10 w-full shrink-0', isCompact ? 'px-4 pt-4 pb-2' : 'px-5 pt-5 pb-2')}>
        {isCompact ? (
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className={cn('text-[11px] font-bold uppercase tracking-wider', isDark ? 'text-white/60' : 'text-[#575C66]')}>
                Net worth · Now → End
              </div>
              <div className="mt-1 flex items-center gap-1.5 tabular-nums text-lg font-bold leading-none">
                <Amount value={todayPt.val} currency={currency} />
                {hasForecast && (
                  <>
                    <span className={cn('font-normal', isDark ? 'text-white/60' : 'text-[#575C66]')}>→</span>
                    <Amount value={endPt.val} currency={currency} className={isDark ? 'text-sky-400' : 'text-[#0284C7]'} />
                  </>
                )}
              </div>
            </div>
            <span aria-hidden="true" className={isDark ? 'text-white/65' : 'text-[#8A909B]'}><Icon name="ChevronRight" size={16} /></span>
          </div>
        ) : (
          <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-2 sm:flex-nowrap">
            {/* Left: Anchored Today figure */}
            <div className="min-w-0 shrink-0">
              <div className={cn('text-[11px] font-bold uppercase tracking-[0.08em]', isDark ? 'text-white/60' : 'text-[#575C66]')}>
                Net worth over time
              </div>
              <div className={cn('mt-0.5 text-[11px] font-bold uppercase tracking-wider', isDark ? 'text-white/62' : 'text-[#64748B]')}>
                Today · {shortDate(todayPt.date)}
              </div>
              <div className={cn('mt-1 whitespace-nowrap tabular-nums text-[clamp(1.35rem,2.4vw,1.875rem)] font-bold leading-none tracking-tight', isDark ? 'text-white' : 'text-[#0F172A]')}>
                <Amount value={todayPt.val} currency={currency} />
              </div>
            </div>

            {/* Center: Dynamic delta bridge pill (updates live when scrubbing!) */}
            <div className="order-3 flex w-full items-center gap-2 sm:order-none sm:w-auto sm:min-w-0 sm:flex-1 sm:flex-col sm:justify-end sm:px-1 sm:pb-1.5">
              <span
                className={cn(
                  'shrink-0 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-bold tabular-nums transition-colors duration-150 motion-reduce:transition-none',
                  activeGoalGroup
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
                {activeGoalGroup ? (
                  `⚑ ${activeGoalLabel}`
                ) : (
                  <span className="inline-flex items-center gap-1">
                    <Icon name={bridgeUp ? 'arrow_upward' : 'arrow_downward'} size={12} />
                    <Amount value={Math.abs(bridgeDelta)} currency={currency} />
                    {activePt && <span className="opacity-80">vs today</span>}
                  </span>
                )}
              </span>
              <div className={cn('h-px flex-1 sm:mt-2 sm:w-full sm:flex-none', isDark ? 'bg-white/18' : 'bg-[#E2E8F0]')} aria-hidden="true" />
            </div>

            {/* Right: Inline horizon switcher + Projected endpoint + Chevron */}
            <div className="shrink-0 text-right">
              <div className="flex items-center justify-end gap-2">
                {showInlineHorizons && (
                  <div
                    role="group"
                    aria-label="Forecast horizon"
                    className={cn(
                      'pointer-events-auto relative z-20 inline-flex items-center gap-0.5 rounded-full border p-0.5',
                      isDark ? 'border-white/12 bg-white/[0.06]' : 'border-black/[0.08] bg-black/[0.045]'
                    )}
                  >
                    {HORIZON_OPTIONS.map(opt => {
                      const active = forecastDuration === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => onChangeForecastDuration?.(opt.id)}
                          className={cn(
                            'cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-1 sm:px-2 sm:py-0.5',
                            active
                              ? isDark
                                ? 'bg-white text-[#09090B] focus-visible:outline-sky-400'
                                : 'bg-[#111315] text-white focus-visible:outline-[#111315]'
                              : isDark
                                ? 'text-white/65 hover:text-white focus-visible:outline-sky-400'
                                : 'text-[#575C66] hover:text-[#111315] focus-visible:outline-[#111315]'
                          )}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                )}
                <div className={cn('flex items-center justify-end gap-1 text-[11px] font-bold uppercase tracking-wider', isDark ? 'text-white/60' : 'text-[#64748B]')}>
                  <span>{hasForecast ? `${shortDate(endPt.date)}` : shortDate(points[0].date)}</span>
                  <span aria-hidden="true" className={cn('transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none', isDark ? 'group-hover:text-white' : 'text-[#8A909B] group-hover:text-[#0F172A]')}>
                    <Icon name="ChevronRight" size={15} />
                  </span>
                </div>
              </div>
              <div className={cn('mt-1 whitespace-nowrap tabular-nums text-[clamp(1.35rem,2.4vw,1.875rem)] font-bold leading-none tracking-tight', isDark ? 'text-sky-400' : 'text-[#0284C7]')}>
                <Amount value={hasForecast ? endPt.val : points[0].val} currency={currency} />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* True 1:1 Pixel Wall-to-Wall Curve & State-Aware Floor Band */}
      <div
        ref={chartRef}
        role="slider"
        tabIndex={0}
        data-no-swipe="true"
        aria-label="Net worth trajectory scrubber"
        aria-valuemin={0}
        aria-valuemax={Math.max(0, points.length - 1)}
        aria-valuenow={hoverIdx ?? todayIdx}
        aria-valuetext={activeSrText || `Today ${shortDate(todayPt.date)}`}
        className={cn(
          'relative z-10 min-h-[128px] w-full flex-1 touch-pan-y focus-visible:outline-2 focus-visible:outline-offset-[-2px]',
          isDark ? 'focus-visible:outline-sky-400' : 'focus-visible:outline-[#111315]'
        )}
        onPointerMove={handlePointerMove}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUpOrCancel}
        onPointerCancel={handlePointerUpOrCancel}
        onPointerLeave={() => {
          setHoverIdx(null);
          lastTouchIdxRef.current = null;
        }}
        onBlur={() => setHoverIdx(null)}
        onClick={handleChartClick}
        onKeyDown={handleChartKey}
      >
        <span className="sr-only" aria-live="polite">{activeSrText}</span>
        <svg
          viewBox={`0 0 ${W} ${H}`}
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
              <stop offset="0%" stopColor={floorStroke} stopOpacity={isDark ? floorTheme.bandOpacityDark : floorTheme.bandOpacityLight} />
              <stop offset="100%" stopColor={floorStroke} stopOpacity={isDark ? '0.04' : '0.02'} />
            </linearGradient>
          </defs>

          {/* Quiet Y-axis reference hairlines */}
          {!isCompact && (
            <>
              <line x1="0" y1={todayRefY} x2={W} y2={todayRefY} stroke={refLineStroke} strokeWidth="1" strokeDasharray="2 4" />
              {!isPrivate && (
                <text x={W - 10} y={todayRefY - 4} textAnchor="end" fontSize="11" fontWeight="600" className={refTextCls}>
                  {fmtAxisCompact(todayPt.val, currency)}
                </text>
              )}
              {showSecondaryRef && (
                <>
                  <line x1="0" y1={secondaryRefY} x2={W} y2={secondaryRefY} stroke={refLineStroke} strokeWidth={secondaryRefVal === 0 ? '1.2' : '1'} strokeDasharray={secondaryRefVal === 0 ? '4 4' : '2 4'} />
                  {!isPrivate && (
                    <text x={W - 10} y={secondaryRefY - 4} textAnchor="end" fontSize="11" fontWeight="600" className={refTextCls}>
                      {fmtAxisCompact(secondaryRefVal, currency)}
                    </text>
                  )}
                </>
              )}
            </>
          )}

          {/* Floor band & hairline */}
          <rect x="0" y={floorY} width={W} height={Math.max(0, H - floorY)} fill={`url(#fl-${uid})`} />
          <line x1="0" y1={floorY} x2={W} y2={floorY} stroke={floorStroke} strokeWidth="1.3" strokeDasharray="5 5" opacity={isDark ? '0.8' : '0.72'} />

          {/* Next upcoming goal vertical guide */}
          {showNextGoalPill && nextGoalGroup && (
            <line
              x1={xOf(nextGoalGroup.idx)}
              y1="6"
              x2={xOf(nextGoalGroup.idx)}
              y2={H - padBot}
              stroke={isDark ? 'rgba(252,211,77,0.28)' : 'rgba(180,83,9,0.24)'}
              strokeWidth="1"
              strokeDasharray="3 4"
            />
          )}

          {/* Area fills */}
          {actArea && <path d={actArea} fill={`url(#af-${uid})`} />}
          {projArea && <path d={projArea} fill={`url(#pf-${uid})`} />}

          {/* Today divider line */}
          {hasForecast && (
            <line x1={xOf(todayIdx)} y1="0" x2={xOf(todayIdx)} y2={H - (isCompact ? 0 : 18)} stroke={todayDashStroke} strokeWidth="1.2" strokeDasharray="3 3" />
          )}

          {/* Curves (razor-sharp 1:1 dash rhythm) */}
          {actLine && <path d={actLine} fill="none" stroke={actStroke} strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />}
          {projLine && <path d={projLine} fill="none" stroke={projStroke} strokeWidth="2.2" strokeDasharray="6 5" strokeLinejoin="round" strokeLinecap="round" />}

          {/* Quiet month boundary ticks */}
          {monthTicks.map(t => (
            <g key={`m-${t.idx}`}>
              <line
                x1={t.x}
                y1={H - 22}
                x2={t.x}
                y2={H - 18}
                stroke={isDark ? 'rgba(255,255,255,0.2)' : 'rgba(15,23,42,0.16)'}
                strokeWidth="1"
              />
              <text
                x={t.x}
                y={H - 6}
                textAnchor="middle"
                fontSize="11"
                fontWeight="600"
                className={isDark ? 'fill-white/60' : 'fill-[#575C66]'}
              >
                {t.label}
              </text>
            </g>
          ))}
        </svg>

        {/* Live pulsing endpoint on Today inflection point */}
        {hasForecast && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-1/2"
            style={{ left: `${Math.min(97.5, Math.max(2.5, todayXPct))}%`, top: `${todayYPct}%` }}
          >
            <span
              className={cn(
                'di-live-dot absolute inset-0 -m-1.5 rounded-full',
                isDark ? 'bg-sky-400/35' : 'bg-[#2563EB]/25'
              )}
            />
            <span
              className={cn(
                'relative block size-2.5 rounded-full border-2',
                isDark ? 'border-[#09090B] bg-white shadow-[0_0_10px_rgba(96,165,250,0.9)]' : 'border-white bg-[#2563EB] shadow-xs'
              )}
            />
          </div>
        )}

        {/* State-aware Floor / Dip / Low dot & badge */}
        <div
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute z-10 size-2.5 rounded-full border-2 ring-2',
            isDark ? floorTheme.dotDark : floorTheme.dotLight
          )}
          style={{ left: `${Math.min(97.5, Math.max(2.5, lowXPct))}%`, top: `${floorYPct}%`, transform: 'translate(-50%, -50%)' }}
        />
        <div
          className={cn(
            'pointer-events-none absolute z-10 rounded-full border px-2.5 py-0.5 text-[11px] font-bold tabular-nums whitespace-nowrap',
            isDark ? floorTheme.badgeDark : floorTheme.badgeLight,
            floorLabelSide
          )}
          style={
            floorYPct > 64
              ? { bottom: `calc(${Math.min(84, Math.max(14, 100 - floorYPct))}% + 10px)` }
              : { top: `calc(${Math.min(72, Math.max(12, floorYPct))}% + 8px)` }
          }
        >
          {isCompact ? (
            <Amount value={lowVal} currency={currency} />
          ) : (
            <>
              {floorTheme.label} <Amount value={lowVal} currency={currency} />
              {!isPrivate && <span className="opacity-80"> · {shortDate(points[lowIdx].date)}</span>}
            </>
          )}
        </div>

        {/* Next upcoming goal pill (visible at rest on medium/wide cards) */}
        {showNextGoalPill && nextGoalGroup && (
          <div
            aria-hidden="true"
            className={cn(
              'pointer-events-none absolute top-1.5 z-10 -translate-x-1/2 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-bold',
              isDark
                ? 'border-amber-300/35 bg-[#191306]/90 text-amber-200'
                : 'border-amber-300/70 bg-[#FFFBEB]/95 text-[#92400E]'
            )}
            style={{ left: `${Math.min(86, Math.max(14, xPct(nextGoalGroup.idx)))}%` }}
          >
            ⚑{' '}
            {nextGoalGroup.goals.length === 1
              ? nextGoalGroup.goals[0].label
              : `${nextGoalGroup.goals[0].label} +${nextGoalGroup.goals.length - 1}`}
          </div>
        )}

        {/* Today badge */}
        {!isCompact && hasForecast && (
          <div
            aria-hidden="true"
            className={cn(
              'pointer-events-none absolute top-1.5 z-10 rounded-full px-2 py-0.5 text-[11px] font-bold',
              isDark ? 'bg-white text-[#09090B]' : 'bg-[#0F172A] text-white shadow-xs'
            )}
            style={{ left: `${Math.min(84, todayXPct)}%`, transform: 'translateX(6px)' }}
          >
            Today
          </div>
        )}

        {/* Grouped Goal Diamonds (with count badge on collisions!) */}
        {goalGroups.map(group => {
          const isHot = activeGoalGroup?.idx === group.idx;
          const count = group.goals.length;
          return (
            <div
              key={`goal-grp-${group.idx}`}
              aria-hidden="true"
              className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-1/2"
              style={{
                left: `${Math.min(97.5, Math.max(2.5, xPct(group.idx)))}%`,
                top: `${yPct(points[group.idx].val)}%`,
              }}
            >
              <div
                className={cn(
                  'size-2.5 rotate-45 rounded-[2px] border-[1.5px] transition-transform duration-150 motion-reduce:transition-none',
                  isDark ? 'border-[#09090B] bg-amber-300' : 'border-white bg-amber-500',
                  isHot && 'scale-150 shadow-[0_0_12px_rgba(252,211,77,0.85)]'
                )}
              />
              {count > 1 && (
                <span
                  className={cn(
                    'absolute -right-2.5 -top-2.5 flex size-4 items-center justify-center rounded-full text-[11px] font-extrabold leading-none',
                    isDark ? 'bg-amber-300 text-[#1A1303]' : 'bg-[#B45309] text-white'
                  )}
                >
                  {count}
                </span>
              )}
            </div>
          );
        })}

        {/* Active Crosshair + Apple Stocks Floating Tooltip */}
        {activePt && hoverIdx !== null && (
          <>
            <div
              aria-hidden="true"
              className={cn('pointer-events-none absolute bottom-0 top-0 w-[1.5px] -translate-x-1/2', isDark ? 'bg-white/55' : 'bg-[#0F172A]/40')}
              style={{ left: `${scrubXPct}%` }}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute z-20 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 bg-white shadow-[0_0_12px_rgba(0,0,0,0.22)]"
              style={{
                left: `${Math.min(98, Math.max(2, scrubXPct))}%`,
                top: `${scrubYPct}%`,
                borderColor: activePt.isProjected ? projStroke : actStroke,
              }}
            />
            <div
              aria-hidden="true"
              className={cn(
                'pointer-events-none absolute z-30 -translate-x-1/2 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-bold tabular-nums shadow-lg',
                isDark
                  ? 'border-white/15 bg-[#18181B]/95 text-white'
                  : 'border-black/10 bg-[#111315]/95 text-white'
              )}
              style={{
                left: `${Math.min(86, Math.max(14, scrubXPct))}%`,
                top: tooltipBelow
                  ? `calc(${Math.min(72, scrubYPct)}% + 14px)`
                  : `calc(${Math.max(18, scrubYPct)}% - 34px)`,
              }}
            >
              <span className="opacity-75">{shortDate(activePt.date)}</span>
              <span className="mx-1.5 opacity-45">·</span>
              <Amount value={activePt.val} currency={currency} />
              {activeGoalGroup && (
                <span className="ml-1.5 text-amber-300">
                  ⚑ {activeGoalLabel}
                </span>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
};
