import React, { useMemo } from 'react';
import type { Currency, Transaction } from '../../../types';
import { convertToMain, formatCurrency, parseLocalDate, toLocalISOString } from '../../../utils';
import { heatColumns, heatStats, type DaySpend } from '../../../utils/activityModel';
import { addDays } from '../../../utils/scheduleModel';
import { isCorrection } from '../../../utils/balanceEngine';
import { useIsDark } from '../../../hooks/useIsDark';
import { useIsMobile } from '../../../hooks/useIsMobile';
import {
  HeatmapCells,
  HeatmapChart,
  HeatmapInteractionBoundary,
  HeatmapInteractionProvider,
  HeatmapLegend,
  HeatmapSeparator,
  HeatmapTooltip,
  HeatmapXAxis,
  HeatmapYAxis,
  useHeatmapInteraction,
} from '../../../src/components/bklit';
import { Amount } from '../../ui/Money';
import Icon from '../../ui/Icon';
import { useWidgetBox } from '../../ui/WidgetGrid';
import { cn } from '../../../lib/utils';
import { LIGHT_APPLE_SURFACE } from '../overview/overviewTheme';

export interface SpendingCalendarCardProps {
  transactions: Transaction[];
  currency: Currency;
  toDisplay: (eur: number) => number;
  onDayClick?: (date: string) => void;
  onInspect: () => void;
  size?: 's' | 'm' | 'l';
}

export function computeDaySpendMap(
  transactions: Transaction[],
  toDisplay: (eur: number) => number
): Map<string, DaySpend> {
  const spend = new Map<string, DaySpend>();
  for (const tx of transactions) {
    if (tx.type !== 'expense' || tx.transferId || tx.isSplitParent || tx.isCombinedParent || isCorrection(tx)) continue;
    const prev = spend.get(tx.date) ?? { out: 0, count: 0 };
    prev.count += 1;
    prev.out += Math.abs(toDisplay(convertToMain(tx.amount, tx.currency)));
    spend.set(tx.date, prev);
  }
  return spend;
}

const PickLayer: React.FC<{ onPick?: (day: string) => void; children: React.ReactNode }> = ({ onPick, children }) => {
  const { tooltipData } = useHeatmapInteraction();
  return (
    <div
      className={onPick && tooltipData ? 'cursor-pointer' : undefined}
      onClick={() => {
        if (onPick && tooltipData) onPick(toLocalISOString(tooltipData.date));
      }}
    >
      {children}
    </div>
  );
};

/** Redesigned Spending #4 · Spending calendar (Concept A framing wrapping the Bklit HeatmapChart). */
export const SpendingCalendarCard: React.FC<SpendingCalendarCardProps> = ({
  transactions,
  currency,
  toDisplay,
  onDayClick,
  onInspect,
}) => {
  const isDark = useIsDark();
  const isMobile = useIsMobile();
  const box = useWidgetBox();
  const showLegend = box.height === 0 || box.height >= 220;

  const { data, spend, stats } = useMemo(() => {
    const map = computeDaySpendMap(transactions, toDisplay);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const fullStart = addDays(today, -364);
    const visibleStart = isMobile ? addDays(today, -111) : fullStart;
    const { columns } = heatColumns(map, visibleStart, today);
    const computed = heatStats(map, fullStart, today);
    return { data: columns, spend: map, stats: computed };
  }, [transactions, toDisplay, isMobile]);

  const describe = (_level: number, date: Date) => {
    const day = spend.get(toLocalISOString(date));
    if (!day || day.out <= 0) return 'Nothing spent';
    return `${formatCurrency(day.out, currency)} spent · ${day.count} ${day.count === 1 ? 'transaction' : 'transactions'}`;
  };

  const surfaceStyle: React.CSSProperties = isDark
    ? {
        backgroundColor: '#09090B',
        border: '1px solid rgba(255,255,255,0.09)',
        boxShadow: '0 22px 44px -20px rgba(0,0,0,0.78), inset 0 1px 0 rgba(255,255,255,0.11)',
      }
    : LIGHT_APPLE_SURFACE;

  return (
    <section
      aria-label="Spending calendar."
      className={cn(
        'group relative flex h-full w-full flex-col justify-between overflow-hidden rounded-[30px] p-5 text-left transition-transform duration-300 ease-out hover:-translate-y-0.5 active:scale-[0.995] motion-reduce:transition-none motion-reduce:transform-none sm:p-6',
        isDark ? 'di-dark text-white' : 'di-light text-[#111315]'
      )}
      style={surfaceStyle}
    >
      <button
        type="button"
        onClick={onInspect}
        aria-label={`Spending calendar: ${stats.longestStreak} day longest no-spend streak. Open calendar inspector.`}
        className={cn(
          'absolute inset-0 z-0 cursor-pointer rounded-[30px] focus-visible:outline-2 focus-visible:outline-offset-[-2px]',
          isDark ? 'focus-visible:outline-emerald-400' : 'focus-visible:outline-[#111315]'
        )}
      />

      {/* Concept A Header: Streak Beacon + Daily Average */}
      <div className="pointer-events-none relative z-10 flex w-full shrink-0 items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className={cn('text-[11px] font-bold uppercase tracking-[0.08em]', isDark ? 'text-white/60' : 'text-[#646A75]')}>
            Spending calendar
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <span className="whitespace-nowrap tabular-nums text-[clamp(1.35rem,2.4vw,1.9rem)] font-extrabold leading-none tracking-tight">
              {stats.longestStreak} {stats.longestStreak === 1 ? 'day' : 'days'}
            </span>
            <span
              className={cn(
                'rounded-full px-2.5 py-0.5 text-[11px] font-bold',
                isDark ? 'bg-emerald-400/18 text-emerald-200' : 'bg-[#D1FAE5] text-[#047857]'
              )}
            >
              Longest no-spend
            </span>
            <span className={cn('hidden text-xs font-semibold tabular-nums sm:inline', isDark ? 'text-white/60' : 'text-[#646A75]')}>
              · {stats.quiet} of {stats.days} quiet
            </span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2.5">
          <span className={cn('whitespace-nowrap text-xs font-bold tabular-nums', isDark ? 'text-white/65' : 'text-[#575C66]')}>
            Avg <Amount value={stats.average} currency={currency} />/d
          </span>
          <span
            aria-hidden="true"
            className={cn(
              'shrink-0 transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transition-none',
              isDark ? 'text-white/60 group-hover:text-white' : 'text-[#8A909B] group-hover:text-[#111315]'
            )}
          >
            <Icon name="ChevronRight" size={16} />
          </span>
        </div>
      </div>

      {/* Preserved Bklit Heatmap with Dynamic Island thermal scale */}
      <div className="relative z-20 flex min-h-0 flex-1 flex-col justify-center pt-2">
        <HeatmapInteractionProvider>
          <HeatmapInteractionBoundary>
            <div className="flex w-full flex-col items-stretch gap-2.5">
              <PickLayer onPick={onDayClick}>
                <HeatmapChart
                  data={data}
                  gap={4}
                  layout="fluid"
                  levelColors={
                    isDark
                      ? ['rgba(255,255,255,0.08)', '#0EA5E9', '#A855F7', '#F59E0B', '#FB7185']
                      : ['rgba(15,23,42,0.07)', '#7DD3FC', '#A78BFA', '#FBBF24', '#E11D48']
                  }
                >
                  <HeatmapCells
                    cornerRadius={999}
                    inactiveOpacity={0.92}
                    inactiveScale={0.96}
                  />
                  {!isMobile && (
                    <HeatmapSeparator
                      groupBy="quarter"
                      showLabels
                      labelClassName={isDark ? 'text-white/60' : 'text-[#646A75]'}
                      spacing={10}
                      startOffset={14}
                      strokeOpacity={0.2}
                    />
                  )}
                  <HeatmapXAxis />
                  <HeatmapYAxis tickFilter={isMobile ? 'even' : 'all'} labelFormat="initial" />
                  <HeatmapTooltip formatLabel={describe} />
                </HeatmapChart>
              </PickLayer>
              {showLegend && (
                <HeatmapLegend
                  align="center"
                  cornerRadius={999}
                  gap={4}
                  inactiveOpacity={0.92}
                  inactiveScale={0.96}
                />
              )}
            </div>
          </HeatmapInteractionBoundary>
        </HeatmapInteractionProvider>
      </div>

      {/* Footer */}
      <div
        className={cn(
          'pointer-events-none relative z-10 mt-1 flex shrink-0 items-center justify-between gap-2 border-t pt-2.5 text-[11px] font-semibold',
          isDark ? 'border-white/[0.09] text-white/60' : 'border-black/[0.07] text-[#646A75]'
        )}
      >
        <span className="truncate">
          {stats.busiest ? (
            <>
              Busiest: {parseLocalDate(stats.busiest.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}{' '}
              <Amount value={stats.busiest.value} currency={currency} className={isDark ? 'font-bold text-white' : 'font-bold text-[#111315]'} />
            </>
          ) : (
            'Nothing spent in this stretch'
          )}
        </span>
        {onDayClick && <span className="shrink-0">Tap any day</span>}
      </div>
    </section>
  );
};
