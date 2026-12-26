import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { curveNatural } from '@visx/curve';
import { area as shapeArea } from 'd3-shape';
import { formatCurrency, parseLocalDate, getMainCurrency, currencySign } from '../utils';
import { addDays, iso } from '../utils/scheduleModel';
import type { Bubble, BubbleLane, ForecastDay, ForecastEvent } from '../utils/forecastModel';
import type { AggregatedForecastPoint, ChartGranularity } from '../utils/forecastCommandModel';
import { Amount } from './ui/Money';
import { Badge } from './ui/Display';
import { useIsMobile } from '../hooks/useIsMobile';
import { ChartTooltip, Grid, Line, LineChart, XAxis, YAxis } from '../src/components/charts';
import { spansMultipleYears, weekdayDateFmt, weekdayDateWithYearFmt } from '../src/components/charts/chart-formatters';
import { TooltipContent, type TooltipRow } from '../src/components/charts/tooltip/tooltip-content';
import { useChartHover, useChartStable, useYScale } from '../src/components/charts/chart-context';
import { SpotlightIndicator } from '../src/components/charts/spotlight-indicator';
import { cn } from '../lib/utils';

const PAD = { left: 56, right: 16 };
const LANE = 56;
const DEFAULT_PLOT = 240;
const FIXED = 30;
const AXIS = 28;
const STACK_LIMIT = 3;
const MIN_RADIUS = 5;
const MAX_RADIUS = 13;
const HIT_RADIUS = 16;
const LABEL_ROWS = 3;
const ROW_HEIGHT = 24;
const MAX_TOOLTIP_EVENTS = 6;

const eventDotColor = (event: ForecastEvent) => {
  if (event.kind !== 'recurring' && event.kind !== 'bill') return 'var(--chart-1)';
  return event.amount > 0 ? 'var(--money-in)' : 'var(--ink)';
};

export const shortDay = (date: string) => parseLocalDate(date).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
export const compact = (value: number) => {
  const sign = currencySign(getMainCurrency());
  return Math.abs(value) >= 1000 ? `${sign}${Math.round(value / 100) / 10}k` : `${sign}${Math.round(value)}`;
};
export const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
export const labelWidth = (text: string) => Math.round(text.length * 6.6 + 22);

export interface ChartMarker { date: string; label: string }
export interface ChartLine { id: string; name: string; values: number[]; colour: string }

interface ForecastHorizonChartProps {
  days: ForecastDay[];
  bubbles: Bubble[];
  cushion: number;
  lowest: { value: number; date: string } | null;
  /** The day the forecast starts from. Defaults to the first day. */
  today?: string;
  /** Height of the plot itself, without the bubble lanes. */
  plotHeight?: number;
  /** Replays the wipe when it changes. */
  revealKey: string;
  showBubbles: boolean;
  /** Goal dates, each drawn as a labelled flag. */
  markers?: ChartMarker[];
  /** One line per account instead of the total. */
  lines?: ChartLine[];
  /** Chart aggregation granularity (P5-02, A71). */
  granularity?: ChartGranularity;
  /** Pre-computed bucket series when granularity is weekly or monthly. */
  buckets?: AggregatedForecastPoint[];
  /** Plot pure operating cash instead of total incl. accrued valuation. */
  showCashOnly?: boolean;
  /** Optional Expected baseline comparison series (without fake uncertainty cones). */
  baselineLine?: { label: string; values: number[] };
  onOpen: (bubble: Bubble) => void;
  onOpenDay: (date: string) => void;
  onMove: (bubble: Bubble, toDate: string) => void;
}

/** The soft fill under the balance line. */
export const HorizonArea: React.FC<{ seriesKey: string; color: string; curve?: typeof curveNatural }> = ({ seriesKey, color, curve = curveNatural }) => {
  const { xAccessor, innerHeight, renderData } = useChartStable();
  const yScale = useYScale();
  const { xScale } = useChartStable();
  const id = useId().replace(/:/g, '');
  const path = useMemo(
    () => shapeArea<Record<string, unknown>>()
      .x(row => xScale(xAccessor(row)))
      .y0(innerHeight)
      .y1(row => yScale(Number(row[seriesKey])))
      .curve(curve)(renderData) ?? '',
    [renderData, xScale, yScale, xAccessor, innerHeight, seriesKey, curve]
  );
  return (
    <g pointerEvents="none">
      <defs>
        <linearGradient id={`${id}-fill`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity=".22" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={path} fill={`url(#${id}-fill)`} />
    </g>
  );
};

/** Remembers the day under the pointer, so a click can open it. */
const HoverSync: React.FC<{ target: React.MutableRefObject<string | null> }> = ({ target }) => {
  const { tooltipData } = useChartHover();
  const { xAccessor } = useChartStable();
  useEffect(() => {
    if (tooltipData?.point) target.current = iso(xAccessor(tooltipData.point));
  }, [tooltipData, xAccessor, target]);
  return null;
};

interface LayerProps {
  days: ForecastDay[];
  bubbles: Bubble[];
  lowest: ForecastHorizonChartProps['lowest'];
  today: string;
  markers: ChartMarker[];
  showBubbles: boolean;
  hasLines: boolean;
  /** The balance line colour, red when the forecast ends below where it starts. */
  colour: string;
  laneHeight: number;
  fixedHeight: number;
  riskBuckets?: AggregatedForecastPoint[];
  onOpen: ForecastHorizonChartProps['onOpen'];
  onMove: ForecastHorizonChartProps['onMove'];
}

/**
 * Everything drawn on top of the lines: the Today marker, labelled goals, the lowest point, and the expected
 * transactions as bubbles with a dotted line down to the balance. Bubbles can be dragged, or moved with the arrow keys.
 */
const HorizonLayer: React.FC<LayerProps> = ({ days, bubbles, lowest, today, markers, showBubbles, hasLines, colour, laneHeight, fixedHeight, riskBuckets, onOpen, onMove }) => {
  const { xScale, innerWidth, innerHeight, margin, width } = useChartStable();
  const yScale = useYScale();
  const [hovered, setHovered] = useState<Bubble | null>(null);
  const [drag, setDrag] = useState<{ bubble: Bubble; date: string; moved: boolean } | null>(null);
  const [nudge, setNudge] = useState<{ key: string; date: string } | null>(null);

  const daySet = useMemo(() => new Set(days.map(day => day.date)), [days]);
  const totals = useMemo(() => new Map(days.map(day => [day.date, day.total])), [days]);
  const xOf = (date: string) => xScale(parseLocalDate(date));

  const placed = useMemo(() => {
    const largest = Math.max(1, ...bubbles.map(bubble => bubble.amount));
    const stacks = new Map<string, number>();
    return bubbles.flatMap(bubble => {
      if (!daySet.has(bubble.date)) return [];
      const stackKey = `${bubble.lane}|${bubble.date}`;
      const position = stacks.get(stackKey) ?? 0;
      stacks.set(stackKey, position + 1);
      if (position >= STACK_LIMIT) return [];
      return [{ bubble, radius: MIN_RADIUS + Math.sqrt(bubble.amount / largest) * (MAX_RADIUS - MIN_RADIUS), position }];
    });
  }, [bubbles, daySet]);

  const laneY = (lane: BubbleLane, position: number) => {
    const below = innerHeight + AXIS;
    if (lane === 'in') return -20 - position * 18;
    if (lane === 'out') return below + 14 + position * 18;
    return below + laneHeight + fixedHeight / 2 + 2;
  };

  const dayAt = (event: React.PointerEvent<SVGElement>) => {
    const box = event.currentTarget.ownerSVGElement?.getBoundingClientRect();
    if (!box) return undefined;
    const at = xScale.invert(event.clientX - box.left - margin.left).getTime();
    let best: string | undefined;
    let distance = Infinity;
    for (const day of days) {
      const gap = Math.abs(parseLocalDate(day.date).getTime() - at);
      if (gap < distance) { distance = gap; best = day.date; }
    }
    return best;
  };

  const onBubbleKey = (e: React.KeyboardEvent, bubble: Bubble) => {
    const direction = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (direction && bubble.isMovable) {
      e.preventDefault();
      const from = nudge?.key === bubble.key ? nudge.date : bubble.date;
      const next = iso(addDays(parseLocalDate(from), direction));
      if (daySet.has(next)) setNudge({ key: bubble.key, date: next });
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (nudge?.key === bubble.key && nudge.date !== bubble.date) onMove(bubble, nudge.date);
      else onOpen(bubble);
      setNudge(null);
    } else if (e.key === 'Escape') {
      setNudge(null);
    }
  };

  const guideDate = drag?.date ?? nudge?.date ?? hovered?.date;
  const guideX = guideDate && daySet.has(guideDate) ? xOf(guideDate) : undefined;

  // Goal labels sit in rows along the top, so two goals close together don't print over each other.
  const goals = useMemo(() => {
    const ends: number[] = [];
    return markers
      .filter(marker => daySet.has(marker.date))
      .map(marker => ({ marker, x: xOf(marker.date) }))
      .sort((a, b) => a.x - b.x)
      .map(({ marker, x }) => {
        const full = `${clip(marker.label, 22)}, ${shortDay(marker.date)}`;
        const right = innerWidth - x - 6;
        const left = x - 6;
        const flip = labelWidth(full) > right && left > right;
        const text = clip(full, Math.max(6, Math.floor(((flip ? left : right) - 22) / 6.6)));
        const w = labelWidth(text);
        const start = Math.max(0, Math.min(flip ? x - 6 - w : x + 6, innerWidth - w));
        let row = ends.findIndex(end => start >= end + 6);
        if (row === -1) row = ends.length < LABEL_ROWS ? ends.length : -1;
        if (row >= 0) ends[row] = start + w;
        return { marker, x, text, w, start, row };
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [markers, daySet, xScale, innerWidth]);

  const todayX = daySet.has(today) ? xOf(today) : undefined;
  const todayFlip = todayX !== undefined && todayX + 6 + 52 > innerWidth;

  return (
    <g>
      {/* The zero line, so it is clear when the balance goes under it. */}
      {yScale(0) >= 0 && yScale(0) <= innerHeight && <line x1={0} x2={innerWidth} y1={yScale(0)} y2={yScale(0)} stroke="var(--ink)" strokeOpacity={0.55} strokeWidth={1.5} pointerEvents="none" />}

      {guideX !== undefined && (
        <line x1={guideX} x2={guideX} y1={showBubbles ? -laneHeight : 0} y2={innerHeight + AXIS + laneHeight + fixedHeight} stroke="var(--line-strong)" strokeDasharray="3 3" pointerEvents="none" />
      )}

      {/* Goals: a dashed amber line with a diamond and a name, so they can't be mistaken for Today. */}
      {goals.map(({ marker, x, text, w, start, row }) => (
        <g key={`${marker.date}-${marker.label}`}>
          <title>{`Goal: ${marker.label}, ${shortDay(marker.date)}`}</title>
          <line x1={x} x2={x} y1={0} y2={innerHeight} stroke="var(--chart-4)" strokeWidth={1.5} strokeDasharray="5 4" pointerEvents="none" />
          <path d={`M${x},0 l5,5 l-5,5 l-5,-5 z`} fill="var(--chart-4)" pointerEvents="none" />
          {row >= 0 && (
            <g transform={`translate(${start},${8 + (row + 1) * ROW_HEIGHT})`} pointerEvents="none">
              <rect width={w} height={20} rx={10} fill="var(--solid)" stroke="var(--chart-4)" strokeWidth={1.5} />
              <path d="M10,5 v10 M10,5 h7 l-2,2.5 l2,2.5 h-7" fill="none" stroke="var(--chart-4)" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />
              <text x={22} y={14} fontSize={11} fontWeight={700} fill="var(--ink)">{text}</text>
            </g>
          )}
        </g>
      ))}

      {/* Today: a solid ink line, a dot on the balance and a filled pill. */}
      {todayX !== undefined && (
        <g aria-hidden="true" pointerEvents="none">
          <line x1={todayX} x2={todayX} y1={0} y2={innerHeight} stroke="var(--ink)" strokeWidth={1.5} />
          {!hasLines && totals.has(today) && <circle cx={todayX} cy={yScale(totals.get(today)!)} r={5} fill="var(--ink)" stroke="var(--solid)" strokeWidth={2} />}
          <g transform={`translate(${todayFlip ? todayX - 6 - 52 : todayX + 6},8)`}>
            <rect width={52} height={20} rx={10} fill="var(--pill)" />
            <text x={26} y={14} textAnchor="middle" fontSize={11} fontWeight={800} fill="var(--on-pill)">Today</text>
          </g>
        </g>
      )}

      {/* The lowest point is always red, with its figure and day. */}
      {lowest && !hasLines && daySet.has(lowest.date) && (() => {
        const lx = xOf(lowest.date);
        const ly = yScale(lowest.value);
        const text = `${formatCurrency(lowest.value, getMainCurrency())} low, ${shortDay(lowest.date)}`;
        const w = labelWidth(text) - 8;
        const flip = ly < 44;
        const left = Math.max(0, Math.min(lx - w / 2, innerWidth - w));
        return (
          <g pointerEvents="none">
            <circle cx={lx} cy={ly} r={5} fill="var(--money-out)" stroke="var(--solid)" strokeWidth={2} />
            <g transform={`translate(${left},${flip ? ly + 12 : ly - 32})`}>
              <rect width={w} height={20} rx={10} fill="var(--money-out)" />
              <text x={w / 2} y={14} textAnchor="middle" fontSize={11} fontWeight={800} fill="var(--on-danger)" className="privacy-blur">{text}</text>
            </g>
          </g>
        );
      })()}

      {/* Intra-period minimum markers when aggregated weekly/monthly (P5-02, A71). */}
      {riskBuckets && !hasLines && riskBuckets.filter(b => daySet.has(b.date) && (b.hidesLowerDip || b.hasIntraPeriodRisk)).map(bucket => {
        const bx = xOf(bucket.date);
        const by = yScale(bucket.minCash);
        return (
          <g key={`min-${bucket.key}`} pointerEvents="none">
            <title>{`Intra-period low: ${formatCurrency(bucket.minCash, getMainCurrency())} on ${shortDay(bucket.minDate)}`}</title>
            <line x1={bx} x2={bx} y1={yScale(bucket.closingCash)} y2={by} stroke="var(--attention-text)" strokeDasharray="2 2" strokeWidth={1.5} />
            <circle
              cx={bx}
              cy={by}
              r={4.5}
              fill={bucket.minCash < 0 ? 'var(--money-out)' : 'var(--attention-text)'}
              stroke="var(--solid)"
              strokeWidth={1.5}
            />
          </g>
        );
      })}

      {showBubbles && placed.map(({ bubble, radius, position }) => {
        const shownDate = drag?.bubble.key === bubble.key ? drag.date : nudge?.key === bubble.key ? nudge.date : bubble.date;
        const x = xOf(shownDate);
        const y = laneY(bubble.lane, position);
        const fill = bubble.lane === 'in' ? 'var(--money-in)' : bubble.lane === 'out' ? 'var(--ink)' : 'var(--chart-1)';
        const reach = hasLines || !totals.has(shownDate) ? (bubble.lane === 'in' ? 0 : innerHeight) : yScale(totals.get(shownDate)!);
        const name = `${bubble.label}, ${bubble.lane === 'in' ? 'in' : 'out'} ${formatCurrency(bubble.amount, getMainCurrency())}, ${shortDay(bubble.date)}${bubble.isMovable ? '. Use left and right arrows then Enter to move it' : ''}`;
        return (
          <g key={bubble.key}>
            {/* A dotted line ties the expected transaction to the balance it changes. */}
            <line x1={x} x2={x} y1={y} y2={reach} stroke={fill} strokeWidth={1.5} strokeOpacity={0.55} strokeDasharray="0.1 5" strokeLinecap="round" pointerEvents="none" />
            <g
              role="button"
              tabIndex={0}
              aria-label={name}
              className={cn('outline-hidden [&:focus-visible>.ring]:opacity-100', bubble.isMovable ? 'cursor-grab' : 'cursor-pointer')}
              style={{ touchAction: bubble.isMovable ? 'none' : undefined }}
              onPointerEnter={() => setHovered(bubble)}
              onPointerLeave={() => setHovered(current => (current?.key === bubble.key ? null : current))}
              onPointerDown={e => {
                if (e.pointerType === 'touch' || !bubble.isMovable) return;
                e.currentTarget.setPointerCapture(e.pointerId);
                setDrag({ bubble, date: bubble.date, moved: false });
              }}
              onPointerMove={e => {
                if (!drag || drag.bubble.key !== bubble.key) return;
                const date = dayAt(e);
                if (date && date !== drag.date) setDrag({ ...drag, date, moved: true });
              }}
              onPointerUp={() => {
                if (drag?.bubble.key !== bubble.key) return;
                const { date, moved } = drag;
                setDrag(null);
                if (moved && date !== bubble.date) onMove(bubble, date);
                else if (!moved) onOpen(bubble);
              }}
              onPointerCancel={() => setDrag(null)}
              onClick={e => { e.stopPropagation(); if (!bubble.isMovable) onOpen(bubble); }}
              onKeyDown={e => onBubbleKey(e, bubble)}
              onBlur={() => setNudge(null)}
            >
              <circle cx={x} cy={y} r={HIT_RADIUS} fill="transparent" />
              <circle className="ring opacity-0" cx={x} cy={y} r={radius + 3} fill="none" stroke="var(--focus)" strokeWidth={2} />
              {bubble.lane === 'fixed'
                ? <rect x={x - 7} y={y - 7} width={14} height={14} rx={4} fill={fill} />
                : <circle cx={x} cy={y} r={radius} fill={fill} stroke="var(--solid)" strokeWidth={1.5} />}
            </g>
          </g>
        );
      })}

      {(hovered || drag) && (() => {
        const active = drag?.bubble ?? hovered!;
        const date = drag?.date ?? active.date;
        const left = Math.max(110 - margin.left, Math.min(width - margin.left - 110, xOf(date)));
        return (
          <foreignObject x={left - 110} y={showBubbles ? 4 : 8} width={220} height={64} pointerEvents="none" style={{ overflow: 'visible' }}>
            <div className="mx-auto w-fit max-w-[220px] rounded-[var(--radius-sm)] border border-line bg-solid px-3 py-2 shadow-[var(--elev-sm)]">
              <p className="type-caption text-muted">{drag ? 'Move to ' : ''}{shortDay(date)}</p>
              <p className="type-label truncate text-ink">{active.label}, <span className="privacy-blur">{formatCurrency(active.amount, getMainCurrency())}</span></p>
            </div>
          </foreignObject>
        );
      })()}
    </g>
  );
};
(HorizonLayer as unknown as { __isPostOverlay: boolean }).__isPostOverlay = true;

/** The cash horizon (D-010): the balance, your buffer, and everything that moves it as bubbles to drag. */
const ForecastHorizonChart: React.FC<ForecastHorizonChartProps> = ({
  days, bubbles, cushion, lowest, today, plotHeight = DEFAULT_PLOT, revealKey, showBubbles,
  markers = [], lines, granularity = 'daily', buckets, showCashOnly = false, baselineLine,
  onOpen, onOpenDay, onMove,
}) => {
  const isMobile = useIsMobile();
  const hovered = useRef<string | null>(null);
  const mainCurrency = getMainCurrency();
  const isAggregated = granularity !== 'daily' && !!buckets && buckets.length > 0;
  const effectiveShowBubbles = showBubbles && !isAggregated;

  const laneHeight = effectiveShowBubbles ? LANE : 0;
  const fixedHeight = effectiveShowBubbles ? FIXED : 0;
  const margin = { top: effectiveShowBubbles ? laneHeight + 8 : 12, right: PAD.right, bottom: AXIS + (effectiveShowBubbles ? laneHeight + fixedHeight + 8 : 0), left: PAD.left };
  const height = margin.top + plotHeight + margin.bottom;

  const plottedDays: ForecastDay[] = useMemo(() => {
    if (isAggregated && buckets) {
      return buckets.map(b => ({
        date: b.date,
        total: showCashOnly ? b.closingCash : b.closingTotal,
        cash: b.closingCash,
        byAccount: b.byAccount,
        net: b.netCash,
        events: [],
      }));
    }
    return showCashOnly
      ? days.map(day => ({ ...day, total: day.cash ?? day.total }))
      : days;
  }, [isAggregated, buckets, days, showCashOnly]);

  const bucketByDate = useMemo(
    () => new Map((buckets ?? []).map(b => [b.date, b])),
    [buckets],
  );
  const eventsByDate = useMemo(() => {
    const map = new Map<string, ForecastEvent[]>();
    if (isAggregated) return map;
    for (const day of plottedDays) {
      if (day.events.length > 0) map.set(day.date, day.events);
    }
    return map;
  }, [isAggregated, plottedDays]);
  const multiYear = useMemo(
    () => spansMultipleYears(plottedDays, d => parseLocalDate(d.date)),
    [plottedDays],
  );
  const formatMobileTick = (value: Date | number) => {
    const d = value instanceof Date ? value : new Date(value);
    return multiYear
      ? d.toLocaleDateString(undefined, { month: 'short', year: '2-digit' })
      : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  };
  const showMinEnvelope = isAggregated && !!buckets?.some(b => b.hidesLowerDip || b.hasIntraPeriodRisk);
  const hasBaselineSeries = isAggregated
    ? !!buckets?.some(b => b.baselineClosingCash !== undefined)
    : (!!baselineLine && baselineLine.values.length === plottedDays.length);

  const data = useMemo(() => plottedDays.map((day, index) => {
    const bucket = bucketByDate.get(day.date);
    const row: Record<string, unknown> = {
      date: parseLocalDate(day.date),
      dateIso: day.date,
      total: day.total,
      buffer: cushion,
    };
    if (showMinEnvelope && bucket) row.minCash = bucket.minCash;
    if (hasBaselineSeries) {
      if (isAggregated && bucket) {
        row.baseline = showCashOnly ? (bucket.baselineClosingCash ?? day.total) : (bucket.baselineClosingTotal ?? day.total);
      } else if (baselineLine) {
        row.baseline = baselineLine.values[index];
      }
    }
    if (!isAggregated) {
      lines?.forEach(line => { row[line.id] = line.values[index]; });
    } else if (lines && bucket) {
      lines.forEach(line => { row[line.id] = bucket.byAccount[line.id] ?? 0; });
    }
    return row;
  }), [plottedDays, lines, cushion, bucketByDate, showMinEnvelope, hasBaselineSeries, isAggregated, showCashOnly, baselineLine]);

  const startAt = Math.max(0, plottedDays.findIndex(day => day.date === (today ?? plottedDays[0]?.date)));
  const colour = plottedDays.length > 1 && plottedDays[plottedDays.length - 1].total < plottedDays[Math.max(0, startAt)].total ? 'var(--money-out)' : 'var(--primary)';

  const summary = `Balance forecast (${granularity}). ${lowest ? `Lowest point ${formatCurrency(lowest.value, mainCurrency)} on ${shortDay(lowest.date)}.` : ''} Expand data table below for exact figures.`;

  const tableRows = useMemo(() => {
    if (isAggregated && buckets) {
      return buckets.map(b => ({
        key: b.key,
        label: b.label,
        date: b.date,
        opening: b.openingCash,
        inflow: b.cashIn,
        outflow: b.cashOut,
        minCash: b.minCash,
        minDate: b.minDate,
        closingCash: b.closingCash,
        valuation: b.valuation,
        closingTotal: b.closingTotal,
        risk: b.hasIntraPeriodRisk,
      }));
    }
    const maxSample = days.slice(0, 62);
    return maxSample.map((d, idx) => ({
      key: d.date,
      label: shortDay(d.date),
      date: d.date,
      opening: idx === 0 ? round2Fallback((d.cash ?? d.total) - d.net) : round2Fallback(maxSample[idx - 1].cash ?? maxSample[idx - 1].total),
      inflow: d.events.reduce((s, e) => (e.amount > 0 ? s + e.amount : s), 0),
      outflow: d.events.reduce((s, e) => (e.amount < 0 ? s + e.amount : s), 0),
      minCash: d.cash ?? d.total,
      minDate: d.date,
      closingCash: d.cash ?? d.total,
      valuation: d.valuation ?? 0,
      closingTotal: d.total,
      risk: (d.cash ?? d.total) < cushion || (d.cash ?? d.total) < 0,
    }));
  }, [isAggregated, buckets, days, cushion]);

  return (
    <div className="space-y-3">
      <div className="relative w-full select-none" style={{ height }} role="img" aria-label={summary} onPointerLeave={() => { hovered.current = null; }} onClick={() => { if (hovered.current) onOpenDay(hovered.current); }}>
        <LineChart data={data} margin={margin} animationDuration={1000} revealSignature={`${revealKey}-${granularity}-${showCashOnly}`} style={{ height, width: '100%' }}>
          <Grid horizontal numTicksRows={3} />
          {!lines && <SpotlightIndicator seriesKey="total" color={colour} />}
          {!lines && <HorizonArea seriesKey="total" color={colour} />}
          {cushion > 0 && <Line dataKey="buffer" label="Buffer" stroke="var(--tomato)" strokeWidth={1.5} strokeDasharray="5,4" curve={curveNatural} fadeEdges={false} showHighlight={false} />}
          {hasBaselineSeries && (
            <Line dataKey="baseline" label={baselineLine?.label ?? 'Expected baseline'} stroke="var(--muted)" strokeWidth={1.5} strokeDasharray="4,4" curve={curveNatural} fadeEdges={false} showHighlight={false} />
          )}
          {showMinEnvelope && !lines && (
            <Line dataKey="minCash" label="Intra-period low" stroke="var(--attention-text)" strokeWidth={1.5} strokeDasharray="2,3" curve={curveNatural} fadeEdges={false} showHighlight={false} />
          )}
          {lines
            ? lines.map(line => <Line key={line.id} dataKey={line.id} label={line.name} stroke={line.colour} strokeWidth={2} curve={curveNatural} fadeEdges={false} />)
            : <Line dataKey="total" label={showCashOnly ? 'Cash' : 'Balance'} stroke={colour} strokeWidth={2} curve={curveNatural} fadeEdges={false} />}
          <XAxis numTicks={isMobile ? 3 : 5} tickFormatter={isMobile ? formatMobileTick : undefined} />
          <YAxis numTicks={3} tickFormatter={compact} />
          <HoverSync target={hovered} />
          <HorizonLayer
            days={plottedDays}
            bubbles={bubbles}
            lowest={lowest}
            today={today ?? plottedDays[0]?.date ?? ''}
            markers={markers}
            showBubbles={effectiveShowBubbles}
            hasLines={!!lines}
            colour={colour}
            laneHeight={laneHeight}
            fixedHeight={fixedHeight}
            riskBuckets={isAggregated ? buckets : undefined}
            onOpen={onOpen}
            onMove={onMove}
          />
          <ChartTooltip
            showCrosshair={false}
            content={({ point }) => {
              const isoDate = String(point.dateIso ?? '');
              const bucket = bucketByDate.get(isoDate);
              const dateValue = point.date instanceof Date ? point.date : parseLocalDate(isoDate);
              const title = (multiYear ? weekdayDateWithYearFmt : weekdayDateFmt).format(dateValue);
              const rows: TooltipRow[] = [
                ...(lines
                  ? lines.map(line => ({ color: line.colour, label: line.name, value: formatCurrency(Number(point[line.id]), mainCurrency) }))
                  : [{ color: colour, label: showCashOnly ? 'Closing cash' : 'Balance', value: formatCurrency(Number(point.total), mainCurrency) }]),
                ...(bucket && bucket.hidesLowerDip
                  ? [{ color: 'var(--attention-text)', label: `Period low (${shortDay(bucket.minDate)})`, value: formatCurrency(bucket.minCash, mainCurrency) }]
                  : []),
                ...(hasBaselineSeries && point.baseline !== undefined
                  ? [{ color: 'var(--muted)', label: baselineLine?.label ?? 'Expected baseline', value: formatCurrency(Number(point.baseline), mainCurrency) }]
                  : []),
                ...(cushion > 0 ? [{ color: 'var(--tomato)', label: 'Buffer', value: formatCurrency(cushion, mainCurrency) }] : []),
              ];
              const dayEvents = eventsByDate.get(isoDate) ?? [];
              const visibleEvents = dayEvents.slice(0, MAX_TOOLTIP_EVENTS);
              const remainingCount = dayEvents.length - visibleEvents.length;

              return (
                <TooltipContent title={title} rows={rows}>
                  {dayEvents.length > 0 && (
                    <div className="mt-2 w-[260px] max-w-[calc(100vw-48px)] border-t border-line pt-2">
                      <div className="mb-1 flex items-center justify-between gap-2 text-[11px] font-medium uppercase tracking-wide text-chart-tooltip-muted">
                        <span>Transactions</span>
                        <span className="tabular-nums">{dayEvents.length}</span>
                      </div>
                      <ul className="space-y-1">
                        {visibleEvents.map(event => (
                          <li key={event.key} className="flex items-center justify-between gap-3 text-xs">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <span
                                className="h-1.5 w-1.5 shrink-0 rounded-full"
                                style={{ backgroundColor: eventDotColor(event) }}
                              />
                              <span className="truncate text-chart-tooltip-foreground">
                                {event.description}
                              </span>
                            </div>
                            <span
                              className={cn(
                                'privacy-blur shrink-0 font-medium tabular-nums',
                                event.amount > 0
                                  ? 'text-money-in'
                                  : event.amount < 0
                                    ? 'text-chart-tooltip-foreground'
                                    : 'text-chart-tooltip-muted',
                              )}
                            >
                              {event.amount > 0 ? '+' : ''}
                              {formatCurrency(event.amount, mainCurrency)}
                            </span>
                          </li>
                        ))}
                      </ul>
                      {remainingCount > 0 && (
                        <p className="mt-1 text-[11px] text-chart-tooltip-muted">
                          +{remainingCount} more
                        </p>
                      )}
                    </div>
                  )}
                </TooltipContent>
              );
            }}
          />
        </LineChart>
      </div>

      {/* Accessible chart table (P5-02) */}
      <details className="rounded-[var(--radius-md)] border border-line bg-inset/35 px-3 py-2">
        <summary className="type-caption cursor-pointer font-medium text-ink">
          Accessible chart table ({tableRows.length} {isAggregated ? (granularity === 'weekly' ? 'weeks' : 'months') : 'days shown'})
        </summary>
        <div className="mt-2 max-h-60 overflow-auto">
          <table className="w-full min-w-[540px] border-collapse text-left">
            <thead>
              <tr className="type-label border-b border-line text-muted">
                <th scope="col" className="py-1.5 pr-2 font-semibold">Period</th>
                <th scope="col" className="px-2 py-1.5 text-right font-semibold">Cash in</th>
                <th scope="col" className="px-2 py-1.5 text-right font-semibold">Cash out</th>
                <th scope="col" className="px-2 py-1.5 text-right font-semibold">Period low</th>
                <th scope="col" className="px-2 py-1.5 text-right font-semibold">Closing cash</th>
                <th scope="col" className="px-2 py-1.5 text-right font-semibold">Valuation</th>
                <th scope="col" className="px-2 py-1.5 text-right font-semibold">Closing total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {tableRows.map(r => (
                <tr key={r.key} className="hover:bg-inset/50">
                  <td className="py-1.5 pr-2 type-caption text-ink">
                    <button type="button" onClick={() => onOpenDay(r.date)} className="cursor-pointer font-medium hover:underline">
                      {r.label}
                    </button>
                    {r.risk && <Badge tone="attention" className="ml-1.5">Low</Badge>}
                  </td>
                  <td className="type-caption px-2 py-1.5 text-right tabular-nums text-money-in"><Amount value={r.inflow} currency={mainCurrency} /></td>
                  <td className="type-caption px-2 py-1.5 text-right tabular-nums text-ink"><Amount value={r.outflow} currency={mainCurrency} tone="flow" /></td>
                  <td className={cn('type-caption px-2 py-1.5 text-right tabular-nums', r.minCash < 0 ? 'text-money-out font-semibold' : 'text-muted')}>
                    <Amount value={r.minCash} currency={mainCurrency} /> ({shortDay(r.minDate)})
                  </td>
                  <td className="type-caption px-2 py-1.5 text-right tabular-nums text-ink"><Amount value={r.closingCash} currency={mainCurrency} /></td>
                  <td className="type-caption px-2 py-1.5 text-right tabular-nums text-muted"><Amount value={r.valuation} currency={mainCurrency} /></td>
                  <td className="type-caption px-2 py-1.5 text-right tabular-nums font-medium text-ink"><Amount value={r.closingTotal} currency={mainCurrency} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
};

const round2Fallback = (n: number) => Math.round(n * 100) / 100;

export default ForecastHorizonChart;
