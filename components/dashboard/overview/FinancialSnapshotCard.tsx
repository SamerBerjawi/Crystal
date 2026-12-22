import React, { useState } from 'react';
import type { Currency } from '../../../types';
import { Amount } from '../../ui/Money';
import Icon from '../../ui/Icon';
import { useWidgetBox } from '../../ui/WidgetGrid';
import { cn } from '../../../lib/utils';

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

/** Locked Widget #6 · Financial snapshot (C1 · Carbon Cockpit — Zero-overflow segmented ribbons). */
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

  const balanceSegments: {
    id: SegmentId;
    label: string;
    value: number;
    pct: number;
    color: string;
  }[] = [
    { id: 'cash', label: 'Cash', value: absCash, pct: bsTotal > 0 ? Math.round((absCash / bsTotal) * 100) : 0, color: '#34D399' },
    { id: 'investments', label: 'Investments', value: absInv, pct: bsTotal > 0 ? Math.round((absInv / bsTotal) * 100) : 0, color: '#38BDF8' },
    { id: 'other', label: 'Other assets', value: absOther, pct: bsTotal > 0 ? Math.round((absOther / bsTotal) * 100) : 0, color: '#FBBF24' },
    { id: 'debts', label: 'Liabilities', value: absDebt, pct: bsTotal > 0 ? Math.round((absDebt / bsTotal) * 100) : 0, color: '#FB7185' },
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

  const roundedRate = Math.round(savingsRate);

  const legendItems = [
    {
      id: 'cash' as SegmentId,
      label: 'Cash',
      value: absCash,
      dot: '#34D399',
      dim: absCash === 0,
      toneClass: 'text-white',
    },
    {
      id: 'investments' as SegmentId,
      label: 'Investments',
      value: absInv,
      dot: '#38BDF8',
      dim: absInv === 0,
      toneClass: 'text-white',
    },
    {
      id: 'other' as SegmentId,
      label: 'Total Assets',
      value: Math.max(0, assets),
      dot: '#FBBF24',
      dim: assets <= 0,
      toneClass: 'text-white',
    },
    {
      id: 'debts' as SegmentId,
      label: 'Liabilities',
      value: absDebt > 0 ? -absDebt : 0,
      dot: '#FB7185',
      dim: absDebt === 0,
      toneClass: absDebt > 0 ? 'text-rose-300' : 'text-white',
    },
  ];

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
        'di-dark group flex h-full w-full cursor-pointer flex-col justify-between overflow-hidden rounded-[30px] text-left text-white transition-transform duration-300 ease-out hover:-translate-y-0.5 active:scale-[0.995] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400',
        isNarrow || isShort ? 'gap-2.5 p-4' : 'gap-3.5 px-6 py-5'
      )}
      style={{
        backgroundColor: '#0C0C0D',
        boxShadow: '0 22px 44px -20px rgba(0,0,0,0.75), inset 0 1px 0 rgba(255,255,255,0.1)',
      }}
    >
      {/* Header */}
      <div className="flex w-full shrink-0 items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-white/55">
            Financial snapshot
          </span>
          <span
            className={cn(
              'inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-bold tabular-nums',
              roundedRate > 0
                ? 'bg-emerald-400/18 text-emerald-200'
                : roundedRate < 0
                  ? 'bg-rose-500/22 text-rose-200'
                  : 'bg-white/10 text-white/75'
            )}
          >
            {activeSeg ? `${activeSeg.label} · ${activeSeg.pct}%` : `Savings rate ${roundedRate}%`}
          </span>
        </div>
        <span
          aria-hidden="true"
          className="shrink-0 text-white/55 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-white"
        >
          <Icon name="ChevronRight" size={16} />
        </span>
      </div>

      {/* Balance Sheet Ribbon (macOS Storage style — zero inline text clipping) */}
      <div className="w-full space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <span className="text-[13px] font-bold text-white">Balance Sheet</span>
          <span className="whitespace-nowrap text-[13.5px] font-extrabold tabular-nums text-white">
            {!isNarrow && <span className="mr-1 font-semibold text-white/55">Net worth</span>}
            <Amount value={netWorth} currency={currency} />
          </span>
        </div>

        <div
          className="flex h-4 w-full gap-[3px] overflow-hidden rounded-full bg-white/[0.08] p-[3px]"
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
            <div className="h-full w-full rounded-full bg-white/[0.09]" />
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
              <dt className="flex items-center gap-1.5 text-[11px] font-medium text-white/60">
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
          <span className="text-[13px] font-bold text-white">Monthly Cash Flow</span>
          <span
            className={cn(
              'whitespace-nowrap text-[13.5px] font-extrabold tabular-nums',
              netSaved >= 0 ? 'text-emerald-300' : 'text-rose-300'
            )}
          >
            <Amount value={netSaved} currency={currency} tone="flow" />{' '}
            <span className="font-semibold opacity-85">{netSaved >= 0 ? 'kept' : 'short'}</span>
          </span>
        </div>

        <div
          className={cn(
            'flex w-full gap-[3px] overflow-hidden rounded-[10px] bg-white/[0.08] p-[3px]',
            flowBarH
          )}
        >
          {hasFlow ? (
            <>
              {expWidthPct > 0 && (
                <div
                  className="flex h-full items-center overflow-hidden rounded-[7px] px-2 text-[11px] font-bold text-white whitespace-nowrap transition-all duration-300"
                  style={{ width: `${expWidthPct}%`, minWidth: 6, backgroundColor: '#F97316' }}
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
                  className="flex h-full items-center overflow-hidden rounded-[7px] px-2 text-[11px] font-bold text-[#06241B] whitespace-nowrap transition-all duration-300"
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
            <div className="h-full w-full rounded-[7px] bg-white/[0.09]" />
          )}
        </div>

        {!isShort && (
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[11px] font-medium text-white/58 tabular-nums">
            <span className="whitespace-nowrap">
              Income{' '}
              <span className="font-bold text-emerald-300">
                <Amount value={monthlyIncome} currency={currency} />
              </span>
              {incomeDeltaBadge && <span className="ml-1 opacity-75">{incomeDeltaBadge}</span>}
            </span>
            <span className="whitespace-nowrap">
              Expenses{' '}
              <span className="font-bold text-rose-300">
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
