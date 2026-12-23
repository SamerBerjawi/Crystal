import React, { useState } from 'react';
import type { Currency } from '../../../types';
import { useIsDark } from '../../../hooks/useIsDark';
import { Amount } from '../../ui/Money';
import Icon from '../../ui/Icon';
import { useWidgetBox } from '../../ui/WidgetGrid';
import { cn } from '../../../lib/utils';
import { LIGHT_APPLE_SURFACE } from './overviewTheme';

export interface FinancialSnapshotCardProps {
  netWorth: number;
  cashAvailable: number;
  assets: number;
  liabilities: number;
  investments: number;
  monthlyIncome: number;
  monthlyExpenses: number;
  savingsRate: number;
  currency: Currency;
  netWorthDelta?: number | null;
  periodLabel?: string;
  incomeDeltaBadge?: string | null;
  expenseDeltaBadge?: string | null;
  savingsDeltaBadge?: string | null;
  onInspect: () => void;
  size?: 's' | 'm' | 'l';
}

type SegmentId = 'cash' | 'investments' | 'other' | 'debts';

/** Locked Widget #6 · Financial snapshot (C1 · Carbon Cockpit in dark, L2 Pure Apple Studio in light). */
export const FinancialSnapshotCard: React.FC<FinancialSnapshotCardProps> = ({
  netWorth,
  cashAvailable,
  assets,
  liabilities,
  investments,
  monthlyIncome,
  monthlyExpenses,
  savingsRate,
  currency,
  incomeDeltaBadge,
  expenseDeltaBadge,
  onInspect,
}) => {
  const isDark = useIsDark();
  const box = useWidgetBox();
  const [hoverSeg, setHoverSeg] = useState<SegmentId | null>(null);

  const isNarrow = box.width > 0 && box.width < 460;
  const isShort = box.height > 0 && box.height < 235;
  const innerW = Math.max(200, (box.width || 620) - (isNarrow ? 36 : 48));

  const absCash = Math.max(0, cashAvailable);
  const absInv = Math.max(0, investments);
  const absOther = Math.max(0, assets - absCash - absInv);
  const absDebt = Math.abs(liabilities);
  const bsTotal = Math.max(0, absCash + absInv + absOther + absDebt);

  const segColors = isDark
    ? { cash: '#34D399', investments: '#38BDF8', other: '#FBBF24', debts: '#FB7185' }
    : { cash: '#10B981', investments: '#0EA5E9', other: '#F59E0B', debts: '#F43F5E' };

  const balanceSegments: {
    id: SegmentId;
    label: string;
    value: number;
    pct: number;
    color: string;
  }[] = [
    { id: 'cash', label: 'Cash', value: absCash, pct: bsTotal > 0 ? Math.round((absCash / bsTotal) * 100) : 0, color: segColors.cash },
    { id: 'investments', label: 'Investments', value: absInv, pct: bsTotal > 0 ? Math.round((absInv / bsTotal) * 100) : 0, color: segColors.investments },
    { id: 'other', label: 'Other assets', value: absOther, pct: bsTotal > 0 ? Math.round((absOther / bsTotal) * 100) : 0, color: segColors.other },
    { id: 'debts', label: 'Liabilities', value: absDebt, pct: bsTotal > 0 ? Math.round((absDebt / bsTotal) * 100) : 0, color: segColors.debts },
  ];

  const activeSeg = hoverSeg ? balanceSegments.find(s => s.id === hoverSeg) : null;

  const netSaved = monthlyIncome - monthlyExpenses;
  const hasFlow = monthlyIncome > 0 || monthlyExpenses > 0;
  const expPctRaw = monthlyIncome > 0 ? Math.min(100, Math.max(0, (monthlyExpenses / monthlyIncome) * 100)) : monthlyExpenses > 0 ? 100 : 0;
  const expPct = Math.round(expPctRaw);
  const savedPct = monthlyIncome > 0 ? Math.max(0, Math.round((netSaved / monthlyIncome) * 100)) : 0;
  const expWidthPct = hasFlow ? (netSaved > 0 ? expPctRaw : 100) : 0;
  const savedWidthPct = hasFlow && netSaved > 0 ? Math.max(0, 100 - expPctRaw) : 0;

  const expPx = (expWidthPct / 100) * innerW;
  const savedPx = (savedWidthPct / 100) * innerW;
  const flowBarH = isNarrow || isShort ? 'h-4' : 'h-6';

  const displayRate = monthlyIncome > 0 ? Math.round((netSaved / monthlyIncome) * 100) : Math.round(savingsRate);

  const legendItems = [
    {
      id: 'cash' as SegmentId,
      label: 'Cash',
      value: absCash,
      dot: segColors.cash,
      dim: absCash === 0,
      toneClass: isDark ? 'text-white' : 'text-[#111315]',
    },
    {
      id: 'investments' as SegmentId,
      label: 'Investments',
      value: absInv,
      dot: segColors.investments,
      dim: absInv === 0,
      toneClass: isDark ? 'text-white' : 'text-[#111315]',
    },
    {
      id: 'other' as SegmentId,
      label: 'Total Assets',
      value: Math.max(0, assets),
      dot: segColors.other,
      dim: assets <= 0,
      toneClass: isDark ? 'text-white' : 'text-[#111315]',
    },
    {
      id: 'debts' as SegmentId,
      label: 'Liabilities',
      value: absDebt > 0 ? -absDebt : 0,
      dot: segColors.debts,
      dim: absDebt === 0,
      toneClass: absDebt > 0 ? (isDark ? 'text-rose-300' : 'text-[#BE123C]') : isDark ? 'text-white' : 'text-[#111315]',
    },
  ];

  const surfaceStyle: React.CSSProperties = isDark
    ? {
        backgroundColor: '#0C0C0D',
        boxShadow: '0 22px 44px -20px rgba(0,0,0,0.75), inset 0 1px 0 rgba(255,255,255,0.1)',
      }
    : LIGHT_APPLE_SURFACE;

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
      aria-label="Financial snapshot. Open balance sheet and cash flow inspector."
      className={cn(
        'group flex h-full w-full cursor-pointer flex-col justify-between overflow-hidden rounded-[30px] text-left transition-transform duration-300 ease-out hover:-translate-y-0.5 active:scale-[0.995] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400',
        isDark ? 'di-dark text-white' : 'di-light text-[#111315]',
        isNarrow || isShort ? 'gap-2.5 p-4' : 'gap-3.5 px-6 py-5'
      )}
      style={surfaceStyle}
    >
      {/* Header */}
      <div className="flex w-full shrink-0 items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className={cn('text-[10.5px] font-bold uppercase tracking-[0.08em]', isDark ? 'text-white/55' : 'text-[#646A75]')}>
            Financial snapshot
          </span>
          <span
            className={cn(
              'inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-bold tabular-nums',
              displayRate > 0
                ? isDark
                  ? 'bg-emerald-400/18 text-emerald-200'
                  : 'bg-[#D1FAE5] text-[#047857]'
                : displayRate < 0
                  ? isDark
                    ? 'bg-rose-500/22 text-rose-200'
                    : 'bg-[#FFE4E6] text-[#BE123C]'
                  : isDark
                    ? 'bg-white/10 text-white/75'
                    : 'bg-black/[0.06] text-[#575C66]'
            )}
          >
            {activeSeg ? `${activeSeg.label} · ${activeSeg.pct}%` : `Savings rate ${displayRate}%`}
          </span>
        </div>
        <span
          aria-hidden="true"
          className={cn(
            'shrink-0 transition-transform duration-200 group-hover:translate-x-0.5',
            isDark ? 'text-white/55 group-hover:text-white' : 'text-[#8A909B] group-hover:text-[#111315]'
          )}
        >
          <Icon name="ChevronRight" size={16} />
        </span>
      </div>

      {/* Balance Sheet Ribbon (macOS Storage style — zero inline text clipping) */}
      <div className="w-full space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <span className={cn('text-[13px] font-bold', isDark ? 'text-white' : 'text-[#111315]')}>Balance Sheet</span>
          <span className={cn('whitespace-nowrap text-[13.5px] font-extrabold tabular-nums', isDark ? 'text-white' : 'text-[#111315]')}>
            {!isNarrow && <span className={cn('mr-1 font-semibold', isDark ? 'text-white/55' : 'text-[#646A75]')}>Net worth</span>}
            <Amount value={netWorth} currency={currency} />
          </span>
        </div>

        <div
          className={cn('flex h-4 w-full gap-[3px] overflow-hidden rounded-full p-[3px]', isDark ? 'bg-white/[0.08]' : 'bg-black/[0.06]')}
          onMouseLeave={() => setHoverSeg(null)}
        >
          {bsTotal > 0 ? (
            balanceSegments.map(seg =>
              seg.value > 0 ? (
                <div
                  key={seg.id}
                  onMouseEnter={() => setHoverSeg(seg.id)}
                  title={`${seg.label}: ${seg.pct}%`}
                  className={cn(
                    'h-full rounded-full transition-all duration-300',
                    hoverSeg && hoverSeg !== seg.id && 'opacity-40'
                  )}
                  style={{
                    width: `${(seg.value / bsTotal) * 100}%`,
                    minWidth: 6,
                    backgroundColor: seg.color,
                  }}
                />
              ) : null
            )
          ) : (
            <div className={cn('h-full w-full rounded-full', isDark ? 'bg-white/[0.09]' : 'bg-black/[0.07]')} />
          )}
        </div>

        <dl
          className={cn(
            'grid gap-x-3 gap-y-1.5 pt-0.5',
            isNarrow ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-4'
          )}
        >
          {legendItems.map(item => (
            <div
              key={item.id}
              onMouseEnter={() => setHoverSeg(item.id)}
              onMouseLeave={() => setHoverSeg(null)}
              className={cn(
                'min-w-0 transition-opacity duration-200',
                item.dim && 'opacity-45',
                hoverSeg && hoverSeg !== item.id && 'opacity-40'
              )}
            >
              <dt className={cn('flex items-center gap-1.5 text-[11px] font-medium', isDark ? 'text-white/60' : 'text-[#646A75]')}>
                <span
                  aria-hidden="true"
                  className="size-2 shrink-0 rounded-full"
                  style={{ backgroundColor: item.dot }}
                />
                <span className="truncate">{item.label}</span>
              </dt>
              <dd className={cn('mt-0.5 whitespace-nowrap text-[clamp(0.875rem,1.5vw,1rem)] font-bold leading-tight tabular-nums', item.toneClass)}>
                <Amount value={item.value} currency={currency} />
              </dd>
            </div>
          ))}
        </dl>
      </div>

      {/* Monthly Cash Flow Ribbon (smart auto-hiding labels by pixel width) */}
      <div className="w-full space-y-1.5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <span className={cn('text-[13px] font-bold', isDark ? 'text-white' : 'text-[#111315]')}>Monthly Cash Flow</span>
          <span
            className={cn(
              'whitespace-nowrap text-[13.5px] font-extrabold tabular-nums',
              netSaved >= 0
                ? isDark
                  ? 'text-emerald-300'
                  : 'text-[#047857]'
                : isDark
                  ? 'text-rose-300'
                  : 'text-[#BE123C]'
            )}
          >
            <Amount value={netSaved} currency={currency} tone="flow" />{' '}
            <span className="font-semibold opacity-85">{netSaved >= 0 ? 'kept' : 'short'}</span>
          </span>
        </div>

        <div
          className={cn(
            'flex w-full gap-[3px] overflow-hidden rounded-[10px] p-[3px]',
            isDark ? 'bg-white/[0.08]' : 'bg-black/[0.06]',
            flowBarH
          )}
        >
          {hasFlow ? (
            <>
              {expWidthPct > 0 && (
                <div
                  className="flex h-full items-center overflow-hidden rounded-[7px] px-2 text-[11px] font-bold text-white whitespace-nowrap transition-all duration-300"
                  style={{ width: `${expWidthPct}%`, minWidth: 6, backgroundColor: isDark ? '#F97316' : '#EA580C' }}
                >
                  {!isShort && expPx >= 116
                    ? `Expenses · ${expPct}%`
                    : !isShort && expPx >= 48
                      ? `${expPct}%`
                      : null}
                </div>
              )}
              {savedWidthPct > 0 && (
                <div
                  className={cn(
                    'flex h-full items-center overflow-hidden rounded-[7px] px-2 text-[11px] font-bold whitespace-nowrap transition-all duration-300',
                    isDark ? 'text-[#06241B]' : 'text-white'
                  )}
                  style={{ width: `${savedWidthPct}%`, minWidth: 6, backgroundColor: '#10B981' }}
                >
                  {!isShort && savedPx >= 116
                    ? `Saved · ${savedPct}%`
                    : !isShort && savedPx >= 48
                      ? `${savedPct}%`
                      : null}
                </div>
              )}
            </>
          ) : (
            <div className={cn('h-full w-full rounded-[7px]', isDark ? 'bg-white/[0.09]' : 'bg-black/[0.07]')} />
          )}
        </div>

        {!isShort && (
          <div className={cn('flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[11px] font-medium tabular-nums', isDark ? 'text-white/58' : 'text-[#646A75]')}>
            <span className="whitespace-nowrap">
              Income{' '}
              <span className={cn('font-bold', isDark ? 'text-emerald-300' : 'text-[#047857]')}>
                <Amount value={monthlyIncome} currency={currency} />
              </span>
              {incomeDeltaBadge && <span className="ml-1 opacity-75">{incomeDeltaBadge}</span>}
            </span>
            <span className="whitespace-nowrap">
              Expenses{' '}
              <span className={cn('font-bold', isDark ? 'text-rose-300' : 'text-[#BE123C]')}>
                <Amount value={monthlyExpenses > 0 ? -monthlyExpenses : 0} currency={currency} />
              </span>
              {expenseDeltaBadge && <span className="ml-1 opacity-75">{expenseDeltaBadge}</span>}
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
