import React, { useMemo, useState } from 'react';
import { curveNatural } from '@visx/curve';
import type { Currency } from '../../types';
import { formatCurrency } from '../../utils';
import {
  Bar,
  BarChart,
  BarXAxis,
  ChartMarkers,
  ChartTooltip,
  Grid,
  Line,
  LineChart,
  LineSeriesTerminalMarker,
  LineSparkline,
  PieCenter,
  PieChart,
  PieTicks,
  Ring,
  RingCenter,
  RingChart,
  RingGrid,
  RingLabels,
  TrendLine,
  XAxis,
  YAxis,
  type ChartMarker,
} from '../../src/components/charts';
import { SpotlightIndicator } from '../../src/components/charts/spotlight-indicator';
import { HorizonArea } from '../ForecastHorizonChart';
import { Amount } from '../ui/Money';
import { useIsMobile } from '../../hooks/useIsMobile';
import { cn } from '../../lib/utils';

/** Bklit wrappers for the account pages, in the app's tokens. Every chart with two or more series has a legend. */

export const compactTick = (value: number) => {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (abs >= 1000) return `${(value / 1000).toFixed(abs >= 10_000 ? 0 : 1)}k`;
  return String(Math.round(value));
};

export interface SeriesSpec {
  key: string;
  label: string;
  color: string;
  /** Dash the line from this point on (a forecast). */
  dashFromIndex?: number;
  dashed?: boolean;
  width?: number;
}

export const Legend: React.FC<{ items: { label: string; color: string; dashed?: boolean }[]; className?: string }> = ({ items, className }) => (
  <ul className={cn('flex flex-wrap gap-x-4 gap-y-1', className)}>
    {items.map(item => (
      <li key={item.label} className="type-caption flex items-center gap-1.5 text-muted">
        <span aria-hidden="true" className={cn('h-0.5 w-4 rounded-full', item.dashed && 'bg-transparent border-t-2 border-dashed')} style={item.dashed ? { borderColor: item.color } : { backgroundColor: item.color }} />
        {item.label}
      </li>
    ))}
  </ul>
);

/** Lines over time. Data rows carry a `date` (Date) and one number per series key. */
export const TimeSeries: React.FC<{
  data: Record<string, unknown>[];
  series: SeriesSpec[];
  currency: Currency;
  markers?: ChartMarker[];
  height?: string;
  showLegend?: boolean;
  terminalKey?: string;
}> = ({ data, series, currency, markers, height = 'h-[220px] md:h-[280px]', showLegend = series.length > 1, terminalKey }) => {
  const isMobile = useIsMobile();
  // Over about 15 months, ticks name the month and year; shorter spans name the day.
  const span = useMemo(() => {
    const times = data.map(row => (row.date instanceof Date ? row.date.getTime() : NaN)).filter(Number.isFinite);
    return times.length ? Math.max(...times) - Math.min(...times) : 0;
  }, [data]);
  const long = span > 450 * 86_400_000;
  const veryLong = span > 6 * 365 * 86_400_000;
  const formatTick = (value: Date | number) => {
    const date = value instanceof Date ? value : new Date(value);
    return veryLong ? String(date.getFullYear()) : long ? date.toLocaleDateString(undefined, { month: 'short', year: '2-digit' }) : date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  };
  const primary = series[0];
  const resolvedTerminalKey = terminalKey ?? primary?.key;
  const terminalColor = resolvedTerminalKey
    ? (series.find(item => item.key === resolvedTerminalKey)?.color ?? 'var(--chart-1)')
    : 'var(--chart-1)';

  return (
  <div className={cn(height === 'fill' ? 'flex h-full flex-col gap-3' : 'space-y-3')}>
    {showLegend && <Legend items={series.map(item => ({ label: item.label, color: item.color, dashed: item.dashed }))} />}
    <LineChart data={data} xDataKey="date" yDomainTween aspectRatio="" className={cn('w-full', height === 'fill' ? 'min-h-[200px] flex-1' : height)} margin={{ top: 16, right: 16, bottom: 24, left: 52 }}>
      <Grid horizontal numTicksRows={4} stroke="var(--line)" />
      {primary && <SpotlightIndicator seriesKey={primary.key} color={primary.color} />}
      {primary && <HorizonArea seriesKey={primary.key} color={primary.color} curve={curveNatural} />}
      <XAxis tickFormatter={formatTick} numTicks={isMobile ? 4 : undefined} />
      <YAxis numTicks={4} tickFormatter={compactTick} />
      {series.map(item => (
        <Line
          key={item.key}
          dataKey={item.key}
          stroke={item.color}
          strokeWidth={item.width ?? 2.25}
          dashFromIndex={item.dashFromIndex}
          dashArray="6,4"
          strokeDasharray={item.dashed ? '4,4' : undefined}
          curve={curveNatural}
          fadeEdges={false}
        />
      ))}
      {resolvedTerminalKey && <LineSeriesTerminalMarker dataKey={resolvedTerminalKey} stroke={terminalColor} fill={terminalColor} />}
      {!isMobile && markers && markers.length > 0 && <ChartMarkers items={markers} />}
      <ChartTooltip
        showCrosshair
        rows={point => series
          .filter(item => typeof point[item.key] === 'number')
          .map(item => ({ color: item.color, label: item.label, value: formatCurrency(point[item.key] as number, currency) }))}
      />
    </LineChart>
  </div>
  );
};

/** Bars by category (months, years). Two or more bar keys get a legend. */
export const Bars: React.FC<{
  data: Record<string, unknown>[];
  bars: { key: string; label: string; color: string }[];
  currency: Currency;
  stacked?: boolean;
  xKey?: string;
  height?: string;
  formatValue?: (value: number) => string;
}> = ({ data, bars, currency, stacked, xKey = 'name', height = 'h-[220px] md:h-[260px]', formatValue }) => (
  <div className={cn(height === 'fill' ? 'flex h-full flex-col gap-3' : 'space-y-3')}>
    {bars.length > 1 && <Legend items={bars.map(bar => ({ label: bar.label, color: bar.color }))} />}
    <div className={height === 'fill' ? 'min-h-[180px] flex-1' : height}>
      <BarChart data={data} xDataKey={xKey} stacked={stacked} aspectRatio="auto" margin={{ top: 8, right: 8, bottom: 40, left: 56 }}>
        <Grid horizontal />
        {bars.map((bar, idx) => (
          <Bar
            key={bar.key}
            dataKey={bar.key}
            fill={bar.color || (idx === 0 ? undefined : 'var(--chart-3)')}
            lineCap="round"
          />
        ))}
        <YAxis yAxisId="left" numTicks={4} tickFormatter={formatValue ?? compactTick} />
        {bars[0] && <TrendLine dataKey={bars[0].key} stroke="var(--chart-1)" />}
        <BarXAxis />
        <ChartTooltip valueFormatter={(value: number) => (formatValue ? formatValue(value) : formatCurrency(value, currency))} />
      </BarChart>
    </div>
  </div>
);

export const PALETTE = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)', 'var(--muted)'];

/** A donut with its share in the middle and a legend beside it. Hovering a slice highlights its ticks and shows its percentage. */
export const Donut: React.FC<{ items: { label: string; value: number; color?: string }[]; currency: Currency; centerLabel: string; size?: number; onPick?: (label: string) => void; /** The legend goes under the ring, for a narrow card. */ stacked?: boolean }> = ({ items, currency, centerLabel: _centerLabel, size = 200, onPick, stacked }) => {
  const total = items.reduce((sum, item) => sum + item.value, 0);
  const data = items.map((item, index) => ({ label: item.label, value: item.value, color: item.color ?? PALETTE[index % PALETTE.length] }));
  if (total <= 0) return <p className="type-body text-muted">Nothing here yet.</p>;
  return (
    <div className={cn('flex items-center gap-6', stacked ? 'flex-col' : 'max-sm:flex-col')}>
      <div className="shrink-0" style={{ width: size }}>
        <PieChart data={data} innerRadius={Math.round(size * 0.35)} size={size}>
          <PieTicks hoverEffect="tick" />
          <PieCenter defaultLabel="Share" valueDisplay="percent" />
        </PieChart>
      </div>
      <ul className="w-full min-w-0 space-y-1.5">
        {data.map(item => {
          const body = (
            <>
              <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: item.color }} />
              <span className="type-body min-w-0 flex-1 truncate text-ink">{item.label}</span>
              <span className="type-caption text-muted">{Math.round((item.value / total) * 100)}%</span>
              <span className="type-figure-row text-ink"><Amount value={item.value} currency={currency} /></span>
            </>
          );
          return (
            <li key={item.label}>
              {onPick
                ? <button type="button" onClick={() => onPick(item.label)} className="flex w-full cursor-pointer items-center gap-2 rounded-[var(--radius-sm)] px-1 py-1 text-left hover:bg-inset">{body}</button>
                : <div className="flex items-center gap-2 px-1 py-1">{body}</div>}
            </li>
          );
        })}
      </ul>
    </div>
  );
};

/** Concentric progress rings, such as goals held in an account. */
export const ProgressRings: React.FC<{ items: { label: string; value: number; max: number }[]; currency: Currency; size?: number }> = ({ items, currency, size = 250 }) => {
  const [hovered, setHovered] = useState<number | null>(null);
  const data = items.slice(0, 5).map((item, index) => ({ label: item.label, value: Math.max(0, item.value), maxValue: Math.max(1, item.max), color: PALETTE[index] }));
  return (
    <div className="flex items-center gap-6 max-sm:flex-col">
      <RingChart
        data={data}
        endAngle={Math.PI / 2}
        size={size}
        startAngle={-Math.PI}
        hoveredIndex={hovered}
        onHoverChange={setHovered}
      >
        <RingGrid />
        {data.map((item, index) => (
          <Ring index={index} key={item.label} />
        ))}
        <RingLabels colorByRing />
        <RingCenter defaultLabel="Goals" />
      </RingChart>
      <ul className="w-full min-w-0 space-y-2">
        {items.slice(0, 5).map((item, index) => (
          <li key={item.label} className="flex items-center gap-2" onMouseEnter={() => setHovered(index)} onMouseLeave={() => setHovered(null)}>
            <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: PALETTE[index] }} />
            <span className="type-body min-w-0 flex-1 truncate text-ink">{item.label}</span>
            <span className="type-caption text-muted">{item.max > 0 ? Math.min(100, Math.round((item.value / item.max) * 100)) : 0}%</span>
            <span className="type-figure-row text-ink"><Amount value={item.value} currency={currency} /> <span className="type-caption text-muted">of <Amount value={item.max} currency={currency} /></span></span>
          </li>
        ))}
      </ul>
    </div>
  );
};

/** A small sparkline, for figures on the coloured hero. */
export const HeroSpark: React.FC<{ values: number[] }> = ({ values }) => (
  values.length > 1
    ? (
      <LineSparkline
        curve="natural"
        data={values.map((value, i) => ({ day: `Day ${i + 1}`, value }))}
        dataKey="value"
        height={48}
        color="var(--on-pine)"
        springConfig={{ stiffness: 600, damping: 45 }}
      />
    )
    : null
);

/** A thin bar for a share of something, on the hero or a card. */
export const ShareBar: React.FC<{ value: number; label: string; onHero?: boolean; tone?: 'ok' | 'warn' | 'bad' }> = ({ value, label, onHero, tone = 'ok' }) => (
  <div role="progressbar" aria-label={label} aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100} className={cn('h-1.5 overflow-hidden rounded-full', onHero ? 'bg-on-pine/25' : 'bg-inset')}>
    <div
      className={cn('h-full rounded-full transition-[width] duration-700', onHero ? 'bg-on-pine' : tone === 'bad' ? 'bg-money-out' : tone === 'warn' ? 'bg-amber' : 'bg-pill')}
      style={{ width: `${Math.min(100, Math.max(0, value))}%` }}
    />
  </div>
);

/**
 * How wide a card is on a Board, by the width of the Board itself (not the screen), so the same page lays out well
 * beside a sidebar, in a narrow window or on a phone. Twelve columns: `wide` and `side` sit together (8 and 4).
 */
export type Span = 'full' | 'wide' | 'side' | 'half' | 'third' | 'quarter';
export type Rows = 1 | 2 | 3;

const SPAN_CLASSES: Record<Span, string> = {
  full: 'col-span-12',
  wide: 'col-span-12 @4xl:col-span-8',
  side: 'col-span-12 @4xl:col-span-4',
  half: 'col-span-12 @2xl:col-span-6',
  third: 'col-span-12 @2xl:col-span-6 @4xl:col-span-4',
  quarter: 'col-span-12 @xl:col-span-6 @4xl:col-span-3',
};
const ROW_CLASSES: Record<Rows, string> = { 1: '', 2: '@4xl:row-span-2', 3: '@4xl:row-span-3' };

/** The Overview and Activity canvas: a twelve-column grid that packs cards of different widths and heights. */
export const Board: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className }) => (
  <div className="@container">
    <div className={cn('grid grid-flow-dense grid-cols-12 gap-4', className)}>{children}</div>
  </div>
);

/** A card section on the Overview grid. Give it a `span` (and `rows`) when it sits on a Board. */
export const Section: React.FC<{ title: string; subtitle?: React.ReactNode; action?: React.ReactNode; className?: string; span?: Span; rows?: Rows; children: React.ReactNode }> = ({ title, subtitle, action, className, span, rows = 1, children }) => (
  <section className={cn('min-w-0 rounded-[var(--radius-xl)] surface-card p-5', 'flex flex-col', span && SPAN_CLASSES[span], span && ROW_CLASSES[rows], span && 'h-full', className)}>
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h3 className="type-card-title text-ink">{title}</h3>
        {subtitle && <p className="type-caption text-muted">{subtitle}</p>}
      </div>
      {action}
    </div>
    <div className="mt-3 min-h-0 flex-1">{children}</div>
  </section>
);

/** Two or three figures side by side inside a section. */
export const Figures: React.FC<{ items: { label: string; value: React.ReactNode; note?: React.ReactNode }[]; className?: string }> = ({ items, className }) => (
  <dl className={cn('grid gap-4', items.length >= 3 ? 'grid-cols-3 max-sm:grid-cols-2' : 'grid-cols-2', className)}>
    {items.map(item => (
      <div key={item.label} className="min-w-0">
        <dt className="type-label truncate text-muted">{item.label}</dt>
        <dd className="type-figure-row mt-0.5 truncate text-ink">{item.value}</dd>
        {item.note && <dd className="type-caption truncate text-muted">{item.note}</dd>}
      </div>
    ))}
  </dl>
);
