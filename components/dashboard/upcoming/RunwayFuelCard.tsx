import React, { useMemo } from 'react';
import type { Account, Currency, Transaction } from '../../../types';
import { holdsMoney } from '../../../utils/accountScope';
import { convertToMain, getMainCurrency, parseLocalDate } from '../../../utils';
import { LIQUID_ACCOUNT_TYPES } from '../../../constants';
import { useIsDark } from '../../../hooks/useIsDark';
import { Amount } from '../../ui/Money';
import Icon from '../../ui/Icon';
import { useWidgetBox } from '../../ui/WidgetGrid';
import { cn } from '../../../lib/utils';
import { LIGHT_APPLE_SURFACE } from '../overview/overviewTheme';

export interface RunwayFuelCardProps {
  accounts: Account[];
  transactions: Transaction[];
  currency?: Currency;
  eurToDisplay?: (eur: number) => number;
  onInspect: () => void;
  size?: 's' | 'm' | 'l';
}

const TOTAL_TICKS = 24; // 0.5 month per tick => 12 months full scale

const formatRunOut = (months: number) => {
  const target = new Date();
  target.setDate(target.getDate() + Math.round(months * 30.44));
  return target.toLocaleDateString('en-GB', { month: 'short', year: '2-digit' });
};

/** Locked Coming Up #3 · Financial runway (Concept C · Precision Fuel Ticks). */
export const RunwayFuelCard: React.FC<RunwayFuelCardProps> = ({
  accounts,
  transactions,
  currency = getMainCurrency(),
  eurToDisplay = v => v,
  onInspect,
}) => {
  const isDark = useIsDark();
  const box = useWidgetBox();
  const isCompact = box.width > 0 && box.width < 460;

  const { months, monthlyBurn, liquidAssets, untilLabel } = useMemo(() => {
    const liquid = accounts
      .filter(a => LIQUID_ACCOUNT_TYPES.includes(a.type) && holdsMoney(a))
      .reduce((sum, a) => sum + convertToMain(a.balance, a.currency), 0);

    const ninetyDaysAgo = new Date();
    ninetyDaysAgo.setDate(ninetyDaysAgo.getDate() - 90);
    const spent = transactions
      .filter(
        t =>
          t.type === 'expense' &&
          !t.transferId &&
          !t.isSplitParent &&
          !t.isCombinedParent &&
          parseLocalDate(t.date) >= ninetyDaysAgo
      )
      .reduce((sum, t) => sum + Math.abs(convertToMain(t.amount, t.currency)), 0);

    const burn = spent / 3;
    const m = burn > 0 ? Math.max(0, liquid / burn) : null;
    return {
      months: m,
      monthlyBurn: burn,
      liquidAssets: liquid,
      untilLabel: m !== null && Number.isFinite(m) ? formatRunOut(Math.min(120, m)) : null,
    };
  }, [accounts, transactions]);

  const surfaceStyle: React.CSSProperties = isDark
    ? {
        backgroundColor: '#09090B',
        border: '1px solid rgba(255,255,255,0.09)',
        boxShadow: '0 22px 44px -20px rgba(0,0,0,0.78), inset 0 1px 0 rgba(255,255,255,0.11)',
      }
    : LIGHT_APPLE_SURFACE;

  const tone =
    months === null
      ? 'neutral'
      : months < 3
        ? 'low'
        : months > 12
          ? 'high'
          : 'med';

  const tickColor =
    tone === 'low'
      ? isDark
        ? '#FB7185'
        : '#E11D48'
      : tone === 'high'
        ? isDark
          ? '#34D399'
          : '#047857'
        : isDark
          ? '#FB923C'
          : '#C2410C';

  // Zone-coded fuel ticks: 0–3m rose/red, 3–6m amber/orange, 6–12m emerald
  const zoneColorForTick = (i: number) => {
    if (i < 6) return isDark ? '#FB7185' : '#E11D48';
    if (i < 12) return isDark ? '#FBBF24' : '#D97706';
    return isDark ? '#34D399' : '#059669';
  };

  const litCount = months !== null ? Math.min(TOTAL_TICKS, Math.round(months * 2)) : 0;
  const isOverflow = months !== null && months > 12;
  const tickH = box.height > 0 ? Math.max(36, Math.min(72, Math.round(box.height * 0.25))) : 56;

  return (
    <button
      type="button"
      onClick={onInspect}
      aria-label="Financial runway. Open stress-test inspector."
      className={cn(
        'group flex h-full w-full cursor-pointer flex-col justify-between overflow-hidden rounded-[30px] p-5 text-left transition-transform duration-300 ease-out hover:-translate-y-0.5 active:scale-[0.995] motion-reduce:transition-none motion-reduce:transform-none focus-visible:outline-2 focus-visible:outline-offset-2',
        isDark ? 'di-dark text-white focus-visible:outline-orange-400' : 'di-light text-[#111315] focus-visible:outline-[#111315]'
      )}
      style={surfaceStyle}
    >
      {/* Top Eyebrow & Milestone Scale */}
      <div className="w-full shrink-0 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className={cn('text-[11px] font-bold uppercase tracking-[0.08em]', isDark ? 'text-white/60' : 'text-[#646A75]')}>
            Financial runway
          </span>
          <span aria-hidden="true" className={cn('transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none', isDark ? 'text-white/60 group-hover:text-white' : 'text-[#8A909B] group-hover:text-[#111315]')}>
            <Icon name="ChevronRight" size={15} />
          </span>
        </div>
        <div className={cn('flex items-center justify-between text-[11px] font-bold tabular-nums', isDark ? 'text-white/60' : 'text-[#646A75]')}>
          <span>0m</span>
          <span>3m</span>
          <span className={isDark ? 'text-orange-300' : 'text-[#C2410C]'}>6m</span>
          <span>9m</span>
          <span>12m</span>
        </div>
      </div>

      {/* 24 Vertical Zone-Coded Precision Fuel Ticks */}
      <div className="my-2 flex w-full items-center gap-[4px] sm:gap-[5px]" style={{ height: tickH }} aria-hidden="true">
        {Array.from({ length: TOTAL_TICKS }).map((_, i) => {
          const isLit = i < litCount;
          const isEdge = isLit && i === litCount - 1;
          const isNotch = i === 5 || i === 11; // 3m & 6m safety notches
          const zCol = zoneColorForTick(i);
          return (
            <div
              key={i}
              className="flex-1 rounded-full transition-all duration-300 motion-reduce:transition-none"
              style={{
                height: isEdge ? '100%' : isNotch ? '94%' : '76%',
                backgroundColor: isLit ? zCol : isDark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.10)',
                boxShadow: isDark && isEdge ? `0 0 14px ${zCol}` : undefined,
              }}
            />
          );
        })}
      </div>

      {/* Espresso-Style Bottom Readout */}
      {months === null ? (
        <div className="w-full space-y-0.5">
          <p className="text-base font-extrabold tracking-tight">No recent burn</p>
          <p className={cn('text-xs', isDark ? 'text-white/60' : 'text-[#646A75]')}>
            No expenses in the last 90 days to measure runway against.
          </p>
        </div>
      ) : (
        <div className="flex w-full shrink-0 items-end justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-baseline gap-1.5">
              <span
                className="whitespace-nowrap tabular-nums text-[clamp(1.9rem,3.2vw,2.6rem)] font-extrabold leading-none tracking-tight"
                style={{ color: tickColor }}
              >
                {months > 99 ? '99+' : months.toFixed(1)}
              </span>
              <span className={cn('text-sm font-bold', isDark ? 'text-white/60' : 'text-[#646A75]')}>
                {months.toFixed(1) === '1.0' ? 'month' : 'months'}
              </span>
              {isOverflow && (
                <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-bold', isDark ? 'bg-emerald-400/20 text-emerald-200' : 'bg-[#D1FAE5] text-[#047857]')}>
                  12m+
                </span>
              )}
            </div>
            <div className={cn('mt-1 text-[11px] font-medium', isDark ? 'text-white/60' : 'text-[#646A75]')}>
              Cash reserves last
            </div>
          </div>

          <div className="min-w-0 shrink-0 text-right text-xs tabular-nums">
            {untilLabel && (
              <div className={cn('font-extrabold', isDark ? 'text-white' : 'text-[#111315]')}>
                Until {untilLabel}
              </div>
            )}
            <div className={cn('truncate', isDark ? 'text-white/60' : 'text-[#646A75]')}>
              {isCompact ? (
                <>Spend <Amount value={eurToDisplay(monthlyBurn)} currency={currency} />/mo</>
              ) : (
                <>
                  Cash <Amount value={eurToDisplay(liquidAssets)} currency={currency} /> ÷ Spend{' '}
                  <Amount value={eurToDisplay(monthlyBurn)} currency={currency} />/mo
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </button>
  );
};
