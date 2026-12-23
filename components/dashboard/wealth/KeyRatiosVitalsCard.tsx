import React from 'react';
import type { Currency } from '../../../types';
import { useIsDark } from '../../../hooks/useIsDark';
import { Amount } from '../../ui/Money';
import Icon from '../../ui/Icon';
import { useWidgetBox } from '../../ui/WidgetGrid';
import { cn } from '../../../lib/utils';
import { LIGHT_APPLE_SURFACE } from '../overview/overviewTheme';

export type KeyRatioId = 'liquidity' | 'savings' | 'debt' | 'netflow';
export type KeyRatioTone = 'pine' | 'amber' | 'loss';

export interface KeyRatiosData {
  liquidityMonths: number;
  runwayTone: KeyRatioTone;
  runwayStatus: string;
  savingsRate: number;
  savingTone: KeyRatioTone;
  savingStatus: string;
  debtRatio: number;
  owingTone: KeyRatioTone;
  owingStatus: string;
  income: number;
  expenses: number;
  netFlow: number;
  totalAssets: number;
  totalDebt: number;
  cashAvailable: number;
}

const TONE_DARK: Record<KeyRatioTone, { solid: string; soft: string; text: string; track: string }> = {
  pine: {
    solid: '#10B981',
    soft: 'rgba(16,185,129,0.16)',
    text: '#6EE7B7',
    track: 'rgba(255,255,255,0.09)',
  },
  amber: {
    solid: '#F59E0B',
    soft: 'rgba(245,158,11,0.16)',
    text: '#FCD34D',
    track: 'rgba(255,255,255,0.09)',
  },
  loss: {
    solid: '#FB7185',
    soft: 'rgba(251,113,133,0.16)',
    text: '#FDA4AF',
    track: 'rgba(255,255,255,0.09)',
  },
};

const TONE_LIGHT: Record<KeyRatioTone, { solid: string; soft: string; text: string; track: string }> = {
  pine: {
    solid: '#059669',
    soft: '#D1FAE5',
    text: '#047857',
    track: 'rgba(17,19,21,0.08)',
  },
  amber: {
    solid: '#D97706',
    soft: '#FEF3C7',
    text: '#B45309',
    track: 'rgba(17,19,21,0.08)',
  },
  loss: {
    solid: '#E11D48',
    soft: '#FFE4E6',
    text: '#BE123C',
    track: 'rgba(17,19,21,0.08)',
  },
};

export interface KeyRatiosVitalsCardProps {
  data: KeyRatiosData;
  currency: Currency;
  eurToDisplay: (eur: number) => number;
  onInspect: (ratioId?: KeyRatioId) => void;
  size?: 's' | 'm' | 'l';
}

/** Redesigned Wealth #3 · Key ratios (Concept C · 4-Lane Bespoke Micro-Visuals). */
export const KeyRatiosVitalsCard: React.FC<KeyRatiosVitalsCardProps> = ({
  data,
  currency,
  eurToDisplay,
  onInspect,
}) => {
  const isDark = useIsDark();
  const box = useWidgetBox();
  const isCompact = box.width > 0 && box.width < 460;

  const palette = isDark ? TONE_DARK : TONE_LIGHT;
  const mutedClass = isDark ? 'text-white/65' : 'text-[#575C66]';
  const tileBg = isDark ? 'rgba(255,255,255,0.05)' : '#F5F6F8';

  const surfaceStyle: React.CSSProperties = isDark
    ? {
        backgroundColor: '#09090B',
        border: '1px solid rgba(255,255,255,0.09)',
        boxShadow: '0 22px 44px -20px rgba(0,0,0,0.78), inset 0 1px 0 rgba(255,255,255,0.11)',
      }
    : LIGHT_APPLE_SURFACE;

  const focusBtn = isDark
    ? 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/70'
    : 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111315]';

  const netTone: KeyRatioTone = data.netFlow >= 0 ? 'pine' : 'loss';
  const netStatus = data.netFlow >= 0 ? 'Surplus' : 'Deficit';
  const healthyCount = [data.runwayTone, data.savingTone, data.owingTone, netTone].filter(t => t === 'pine').length;
  const watchCount = 4 - healthyCount;

  const liqMonths = Number.isFinite(data.liquidityMonths) ? Math.max(0, data.liquidityMonths) : 0;
  const fullPips = Math.floor(liqMonths);
  const hasPartialPip = liqMonths - fullPips >= 0.2;

  const savingsPct = Number.isFinite(data.savingsRate) ? data.savingsRate : 0;
  const savingsFillWidth = savingsPct < 0 ? 4 : Math.max(4, Math.min(100, (savingsPct / 30) * 100));

  const debtPct = Number.isFinite(data.debtRatio) ? Math.max(0, Math.min(100, data.debtRatio)) : 0;

  const flowMax = Math.max(Math.abs(data.income), Math.abs(data.expenses), 1);
  const inWidth = Math.max(data.income > 0 ? 6 : 0, Math.min(100, (Math.abs(data.income) / flowMax) * 100));
  const outWidth = Math.max(data.expenses > 0 ? 6 : 0, Math.min(100, (Math.abs(data.expenses) / flowMax) * 100));

  return (
    <section
      aria-label={`Key ratios: ${healthyCount} healthy, ${watchCount} to watch`}
      className={cn(
        'group relative flex h-full w-full flex-col justify-between gap-3.5 overflow-hidden rounded-[30px] p-5 transition-transform duration-300 ease-out hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:transform-none sm:p-6',
        isDark ? 'di-dark text-white' : 'di-light text-[#111315]'
      )}
      style={surfaceStyle}
    >
      {/* Stretched inspect trigger behind interactive lane buttons */}
      <button
        type="button"
        onClick={() => onInspect()}
        aria-label="Open Key ratios inspector"
        className={cn('absolute inset-0 z-0 cursor-pointer rounded-[30px]', focusBtn)}
      />

      {/* Header */}
      <div className="pointer-events-none relative z-10 flex items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className={cn('text-[11px] font-bold uppercase tracking-[0.08em]', mutedClass)}>
            Key ratios
          </span>
          <span
            className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold tabular-nums"
            style={{
              background: healthyCount === 4 ? palette.pine.soft : palette.amber.soft,
              color: healthyCount === 4 ? palette.pine.text : palette.amber.text,
            }}
          >
            {healthyCount === 4 ? '4/4 healthy' : `${healthyCount} healthy · ${watchCount} watch`}
          </span>
        </div>
        <span
          aria-hidden="true"
          className={cn(
            'shrink-0 transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transition-none',
            isDark ? 'text-white/60 group-hover:text-white' : 'text-[#646A75] group-hover:text-[#111315]'
          )}
        >
          <Icon name="ChevronRight" size={16} />
        </span>
      </div>

      {/* 2×2 Bespoke Micro-Visuals Grid */}
      <div
        className={cn(
          'relative z-10 grid flex-1 gap-2.5',
          isCompact ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'
        )}
      >
        {/* 1. Liquidity — 12-pip fuel bar */}
        <button
          type="button"
          onClick={() => onInspect('liquidity')}
          aria-label={`Liquidity runway: ${liqMonths.toFixed(1)} months, ${data.runwayStatus}`}
          className={cn(
            'flex cursor-pointer flex-col justify-between gap-3 rounded-[20px] p-4 text-left transition-transform duration-200 ease-out hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:transform-none',
            focusBtn
          )}
          style={{ background: tileBg }}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className={cn('text-[11px] font-bold', mutedClass)}>Liquidity runway</div>
              <div className="mt-0.5 text-2xl font-black leading-tight tracking-[-0.03em] tabular-nums">
                {liqMonths.toFixed(1)} <span className={cn('text-sm font-bold', mutedClass)}>mo</span>
              </div>
            </div>
            <span
              className="shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold"
              style={{ background: palette[data.runwayTone].soft, color: palette[data.runwayTone].text }}
            >
              {data.runwayStatus}
            </span>
          </div>

          <div aria-hidden="true" className="flex items-center gap-1">
            {Array.from({ length: 12 }, (_, i) => {
              const isFull = i < fullPips;
              const isPartial = i === fullPips && hasPartialPip;
              const zoneColor = i < 3 ? palette.loss.solid : i < 6 ? palette.amber.solid : palette.pine.solid;
              return (
                <span
                  key={i}
                  className="h-5 flex-1 rounded-full transition-opacity"
                  style={{
                    background: isFull || isPartial ? zoneColor : palette.pine.track,
                    opacity: isFull ? 1 : isPartial ? 0.45 : 0.75,
                  }}
                />
              );
            })}
          </div>
        </button>

        {/* 2. Savings rate — Target-notched fill bar */}
        <button
          type="button"
          onClick={() => onInspect('savings')}
          aria-label={`Savings rate: ${Math.round(savingsPct)}%, ${data.savingStatus}`}
          className={cn(
            'flex cursor-pointer flex-col justify-between gap-3 rounded-[20px] p-4 text-left transition-transform duration-200 ease-out hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:transform-none',
            focusBtn
          )}
          style={{ background: tileBg }}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className={cn('text-[11px] font-bold', mutedClass)}>Savings rate</div>
              <div className="mt-0.5 text-2xl font-black leading-tight tracking-[-0.03em] tabular-nums">
                {Math.round(savingsPct)}%
              </div>
            </div>
            <span
              className="shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold"
              style={{ background: palette[data.savingTone].soft, color: palette[data.savingTone].text }}
            >
              {data.savingStatus}
            </span>
          </div>

          <div
            aria-hidden="true"
            className="relative h-5 w-full overflow-visible rounded-full"
            style={{ background: palette.pine.track }}
          >
            <div
              className="h-full rounded-full transition-all duration-300 motion-reduce:transition-none"
              style={{
                width: `${savingsFillWidth}%`,
                background: palette[data.savingTone].solid,
              }}
            />
            <span
              className="absolute inset-y-[-3px] w-0.5 rounded-full"
              style={{ left: '33%', background: isDark ? '#FFFFFF' : '#111315' }}
            />
            <span
              className={cn(
                'pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] font-bold',
                mutedClass
              )}
            >
              10% target
            </span>
          </div>
        </button>

        {/* 3. Debt vs assets — Counterweight split bar */}
        <button
          type="button"
          onClick={() => onInspect('debt')}
          aria-label={`Debt ratio: ${debtPct.toFixed(1)}%, ${data.owingStatus}`}
          className={cn(
            'flex cursor-pointer flex-col justify-between gap-3 rounded-[20px] p-4 text-left transition-transform duration-200 ease-out hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:transform-none',
            focusBtn
          )}
          style={{ background: tileBg }}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className={cn('text-[11px] font-bold', mutedClass)}>Debt vs assets</div>
              <div className="mt-0.5 text-2xl font-black leading-tight tracking-[-0.03em] tabular-nums">
                {debtPct.toFixed(1)}%
              </div>
            </div>
            <span
              className="shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold"
              style={{ background: palette[data.owingTone].soft, color: palette[data.owingTone].text }}
            >
              {data.owingStatus}
            </span>
          </div>

          <div aria-hidden="true" className="flex h-5 w-full gap-1 overflow-hidden rounded-full">
            {debtPct > 0 && (
              <div
                className="h-full rounded-l-full transition-all duration-300 motion-reduce:transition-none"
                style={{
                  width: `${Math.max(4, debtPct)}%`,
                  background: palette[data.owingTone].solid,
                }}
              />
            )}
            <div
              className={cn('h-full flex-1', debtPct > 0 ? 'rounded-r-full' : 'rounded-full')}
              style={{ background: palette.pine.soft }}
            />
          </div>
        </button>

        {/* 4. Net cash flow — Paired In / Out bars */}
        <button
          type="button"
          onClick={() => onInspect('netflow')}
          aria-label={`Net cash flow: ${netStatus}`}
          className={cn(
            'flex cursor-pointer flex-col justify-between gap-2.5 rounded-[20px] p-4 text-left transition-transform duration-200 ease-out hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:transform-none',
            focusBtn
          )}
          style={{ background: tileBg }}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className={cn('text-[11px] font-bold', mutedClass)}>Net cash flow</div>
              <div
                className="mt-0.5 truncate text-2xl font-black leading-tight tracking-[-0.03em] tabular-nums"
                style={{ color: palette[netTone].text }}
              >
                <Amount value={eurToDisplay(data.netFlow)} currency={currency} tone="flow" />
              </div>
            </div>
            <span
              className="shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold"
              style={{ background: palette[netTone].soft, color: palette[netTone].text }}
            >
              {netStatus}
            </span>
          </div>

          <div className="space-y-1.5 text-[11px] tabular-nums">
            <div className="flex items-center gap-2">
              <span className={cn('w-7 shrink-0 font-bold', mutedClass)}>In</span>
              <div className="h-2 flex-1 overflow-hidden rounded-full" style={{ background: palette.pine.track }}>
                <div
                  className="h-full rounded-full"
                  style={{ width: `${inWidth}%`, background: palette.pine.solid }}
                />
              </div>
              <span className="shrink-0 font-bold">
                <Amount value={eurToDisplay(data.income)} currency={currency} />
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className={cn('w-7 shrink-0 font-bold', mutedClass)}>Out</span>
              <div className="h-2 flex-1 overflow-hidden rounded-full" style={{ background: palette.loss.track }}>
                <div
                  className="h-full rounded-full"
                  style={{ width: `${outWidth}%`, background: palette.loss.solid }}
                />
              </div>
              <span className="shrink-0 font-bold">
                <Amount value={eurToDisplay(data.expenses)} currency={currency} />
              </span>
            </div>
          </div>
        </button>
      </div>
    </section>
  );
};

export default KeyRatiosVitalsCard;
