import React from 'react';
import type { Currency } from '../../../types';
import type { FlowBucket } from '../../PeriodFlowWidget';
import { useIsDark } from '../../../hooks/useIsDark';
import { Amount } from '../../ui/Money';
import Icon from '../../ui/Icon';
import { cn } from '../../../lib/utils';
import { LIGHT_APPLE_SURFACE } from '../overview/overviewTheme';

export interface PeriodFlowVesselsCardProps {
  income: number;
  expenses: number;
  incomeChange: string | null;
  expenseChange: string | null;
  buckets: FlowBucket[];
  currency: Currency;
  onInspect: () => void;
  size?: 's' | 'm' | 'l';
}

const formatDeltaPill = (change: string | null, goodWhenUp: boolean, isDark: boolean) => {
  if (!change) return null;
  const up = change.startsWith('+');
  const good = up === goodWhenUp;
  return (
    <span
      className={cn(
        'rounded-full px-1.5 py-0.5 text-[11px] font-bold tabular-nums',
        good
          ? isDark
            ? 'bg-emerald-400/18 text-emerald-200'
            : 'bg-[#D1FAE5] text-[#047857]'
          : isDark
            ? 'bg-rose-500/20 text-rose-200'
            : 'bg-[#FFE4E6] text-[#BE123C]'
      )}
    >
      {change}
    </span>
  );
};

/** Redesigned Spending #2 · Period flow (Concept C · Dual-Chamber Liquid Vessels). */
export const PeriodFlowVesselsCard: React.FC<PeriodFlowVesselsCardProps> = ({
  income,
  expenses,
  incomeChange,
  expenseChange,
  currency,
  onInspect,
}) => {
  const isDark = useIsDark();
  const net = income - expenses;
  const isUp = net >= 0;
  const savedPct = income > 0 ? Math.round((net / income) * 100) : 0;
  const spentPct = income > 0 ? Math.round((expenses / income) * 100) : expenses > 0 ? 100 : 0;
  const maxVal = Math.max(1, income, expenses);
  const inPct = income > 0 ? Math.max(10, Math.round((income / maxVal) * 100)) : 0;
  const outPct = expenses > 0 ? Math.max(10, Math.round((expenses / maxVal) * 100)) : 0;

  const surfaceStyle: React.CSSProperties = isDark
    ? {
        backgroundColor: '#09090B',
        border: '1px solid rgba(255,255,255,0.09)',
        boxShadow: '0 22px 44px -20px rgba(0,0,0,0.78), inset 0 1px 0 rgba(255,255,255,0.11)',
      }
    : LIGHT_APPLE_SURFACE;

  const isEmpty = income === 0 && expenses === 0;

  return (
    <button
      type="button"
      onClick={onInspect}
      aria-label={
        isEmpty
          ? 'Period flow: no cash movement yet'
          : `Period flow: net ${Math.round(net)} ${currency}. Open period flow inspector.`
      }
      className={cn(
        'group flex h-full w-full cursor-pointer flex-col justify-between overflow-hidden rounded-[30px] p-5 text-left transition-transform duration-300 ease-out hover:-translate-y-0.5 active:scale-[0.995] motion-reduce:transition-none motion-reduce:transform-none focus-visible:outline-2 focus-visible:outline-offset-2 sm:p-6',
        isDark ? 'di-dark text-white focus-visible:outline-emerald-400' : 'di-light text-[#111315] focus-visible:outline-[#111315]'
      )}
      style={surfaceStyle}
    >
      {/* Top Row */}
      <div className="flex w-full shrink-0 items-center justify-between gap-2">
        <span className={cn('text-[11px] font-bold uppercase tracking-[0.08em]', isDark ? 'text-white/60' : 'text-[#646A75]')}>
          Period flow · Vessels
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

      {isEmpty ? (
        <div className="my-auto py-4">
          <p className="text-base font-extrabold tracking-tight">No cash movement yet</p>
          <p className={cn('mt-1 text-xs', isDark ? 'text-white/60' : 'text-[#646A75]')}>
            Income and spending for this period will fill these vessels automatically.
          </p>
        </div>
      ) : (
        <div className="grid w-full flex-1 grid-cols-[1fr_auto_1fr] items-end gap-3 pt-3 sm:gap-4">
          {/* Left Vessel: Money In */}
          <div className="flex h-full min-w-0 flex-col items-center gap-2.5">
            <div
              aria-hidden="true"
              className={cn(
                'relative flex min-h-[112px] w-14 flex-1 items-end overflow-hidden rounded-[22px] p-1 sm:w-16',
                isDark ? 'bg-white/[0.07]' : 'bg-black/[0.055]'
              )}
            >
              {inPct > 0 && (
                <div
                  className="relative w-full rounded-[18px] transition-all duration-500 motion-reduce:transition-none"
                  style={{
                    height: `${inPct}%`,
                    background: isDark
                      ? 'linear-gradient(180deg, #6EE7B7 0%, #10B981 55%, #047857 100%)'
                      : 'linear-gradient(180deg, #34D399 0%, #059669 100%)',
                    boxShadow: isDark ? '0 0 18px rgba(52,211,153,0.28)' : undefined,
                  }}
                >
                  <span className="absolute inset-x-2 top-1.5 h-1 rounded-full bg-white/35" />
                </div>
              )}
            </div>
            <div className="min-w-0 text-center">
              <div className="flex flex-wrap items-center justify-center gap-1">
                <span className={cn('text-[11px] font-bold uppercase tracking-wider', isDark ? 'text-white/60' : 'text-[#646A75]')}>
                  In
                </span>
                {formatDeltaPill(incomeChange, true, isDark)}
              </div>
              <div className="mt-0.5 whitespace-nowrap text-sm font-extrabold tabular-nums">
                <Amount value={income} currency={currency} />
              </div>
            </div>
          </div>

          {/* Center Bridge: Net Delta */}
          <div className="mb-12 flex flex-col items-center text-center">
            <span
              className={cn(
                'whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-extrabold tabular-nums',
                isUp
                  ? isDark
                    ? 'bg-emerald-400/20 text-emerald-200 ring-1 ring-emerald-400/30'
                    : 'bg-[#D1FAE5] text-[#047857]'
                  : isDark
                    ? 'bg-rose-500/22 text-rose-200 ring-1 ring-rose-400/30'
                    : 'bg-[#FFE4E6] text-[#BE123C]'
              )}
            >
              <Amount value={net} currency={currency} tone="flow" />
            </span>
            <span className={cn('mt-1.5 whitespace-nowrap text-[11px] font-bold', isDark ? 'text-white/60' : 'text-[#646A75]')}>
              {isUp ? `${Math.max(0, savedPct)}% kept` : `${Math.max(0, spentPct - 100)}% over`}
            </span>
          </div>

          {/* Right Vessel: Money Out */}
          <div className="flex h-full min-w-0 flex-col items-center gap-2.5">
            <div
              aria-hidden="true"
              className={cn(
                'relative flex min-h-[112px] w-14 flex-1 items-end overflow-hidden rounded-[22px] p-1 sm:w-16',
                isDark ? 'bg-white/[0.07]' : 'bg-black/[0.055]'
              )}
            >
              {outPct > 0 && (
                <div
                  className="relative w-full rounded-[18px] transition-all duration-500 motion-reduce:transition-none"
                  style={{
                    height: `${outPct}%`,
                    background: isDark
                      ? 'linear-gradient(180deg, #FDA4AF 0%, #F43F5E 55%, #BE123C 100%)'
                      : 'linear-gradient(180deg, #FB7185 0%, #E11D48 100%)',
                    boxShadow: isDark ? '0 0 18px rgba(251,113,133,0.28)' : undefined,
                  }}
                >
                  <span className="absolute inset-x-2 top-1.5 h-1 rounded-full bg-white/35" />
                </div>
              )}
            </div>
            <div className="min-w-0 text-center">
              <div className="flex flex-wrap items-center justify-center gap-1">
                <span className={cn('text-[11px] font-bold uppercase tracking-wider', isDark ? 'text-white/60' : 'text-[#646A75]')}>
                  Out
                </span>
                {formatDeltaPill(expenseChange, false, isDark)}
              </div>
              <div className="mt-0.5 whitespace-nowrap text-sm font-extrabold tabular-nums">
                <Amount value={expenses} currency={currency} />
              </div>
            </div>
          </div>
        </div>
      )}
    </button>
  );
};
