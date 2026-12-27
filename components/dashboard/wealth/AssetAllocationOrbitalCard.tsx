import React, { useMemo, useState } from 'react';
import type { Currency } from '../../../types';
import { useIsDark } from '../../../hooks/useIsDark';
import { Amount } from '../../ui/Money';
import Icon from '../../ui/Icon';
import { useWidgetBox } from '../../ui/WidgetGrid';
import { cn } from '../../../lib/utils';
import { LIGHT_APPLE_SURFACE } from '../overview/overviewTheme';

export interface AssetGroupEntry {
  value: number;
  color: string;
  icon: string;
}

export const ORBITAL_ASSET_COLORS_DARK = ['#F59E0B', '#3B82F6', '#10B981', '#8B5CF6', '#06B6D4', '#F97316'] as const;
export const ORBITAL_ASSET_COLORS_LIGHT = ['#D97706', '#2563EB', '#059669', '#7C3AED', '#0891B2', '#EA580C'] as const;
export const ORBITAL_DEBT_COLORS_DARK = ['#FB7185', '#F97316', '#E879F9', '#F43F5E'] as const;
export const ORBITAL_DEBT_COLORS_LIGHT = ['#E11D48', '#EA580C', '#C026D3', '#BE123C'] as const;

export interface AssetAllocationOrbitalCardProps {
  assetGroups: Record<string, AssetGroupEntry>;
  liabilityGroups: Record<string, AssetGroupEntry>;
  totalAssets: number;
  totalDebt: number;
  currency: Currency;
  toDisplay: (eur: number) => number;
  onInspect: (tab?: 'assets' | 'debts') => void;
  size?: 's' | 'm' | 'l';
}

interface RankedGroup {
  name: string;
  value: number;
  pct: number;
  icon: string;
  color: string;
}

function rankGroups(
  groups: Record<string, AssetGroupEntry>,
  total: number,
  palette: readonly string[]
): RankedGroup[] {
  const denom = Math.abs(total) > 0 ? Math.abs(total) : 1;
  return Object.entries(groups)
    .filter(([, g]) => Math.abs(g.value) > 0)
    .sort((a, b) => Math.abs(b[1].value) - Math.abs(a[1].value))
    .map(([name, g], i) => ({
      name,
      value: Math.abs(g.value),
      pct: Math.round((Math.abs(g.value) / denom) * 1000) / 10,
      icon: g.icon,
      color: palette[i % palette.length],
    }));
}

/** Redesigned Wealth #5 · Asset allocation (Concept D · Concentric Orbital Rings). */
export const AssetAllocationOrbitalCard: React.FC<AssetAllocationOrbitalCardProps> = ({
  assetGroups,
  liabilityGroups,
  totalAssets,
  totalDebt,
  currency,
  toDisplay,
  onInspect,
}) => {
  const isDark = useIsDark();
  const box = useWidgetBox();
  const isStacked = box.width > 0 && box.width < 520;

  const [tab, setTab] = useState<'assets' | 'debts'>('assets');
  const [hoveredName, setHoveredName] = useState<string | null>(null);

  const absDebt = Math.abs(totalDebt);
  const netWorth = totalAssets - absDebt;

  const assetPalette = isDark ? ORBITAL_ASSET_COLORS_DARK : ORBITAL_ASSET_COLORS_LIGHT;
  const debtPalette = isDark ? ORBITAL_DEBT_COLORS_DARK : ORBITAL_DEBT_COLORS_LIGHT;
  const debtRingColor = isDark ? '#FB7185' : '#E11D48';

  const rankedAssets = useMemo(
    () => rankGroups(assetGroups, totalAssets, assetPalette),
    [assetGroups, totalAssets, assetPalette]
  );
  const rankedDebts = useMemo(
    () => rankGroups(liabilityGroups, absDebt, debtPalette),
    [liabilityGroups, absDebt, debtPalette]
  );

  const activeList = tab === 'assets' ? rankedAssets : rankedDebts;
  const maxVisibleRows = 5;
  const visibleRows = activeList.slice(0, maxVisibleRows);
  const hiddenCount = Math.max(0, activeList.length - visibleRows.length);

  const hoveredItem =
    hoveredName !== null
      ? rankedAssets.find(x => x.name === hoveredName) ?? rankedDebts.find(x => x.name === hoveredName) ?? null
      : null;

  const surfaceStyle: React.CSSProperties = isDark
    ? {
        backgroundColor: '#09090B',
        border: '1px solid rgba(255,255,255,0.09)',
        boxShadow: '0 22px 44px -20px rgba(0,0,0,0.78), inset 0 1px 0 rgba(255,255,255,0.11)',
      }
    : LIGHT_APPLE_SURFACE;

  const mutedClass = isDark ? 'text-white/65' : 'text-[#575C66]';
  const subtleBg = isDark ? 'rgba(255,255,255,0.06)' : '#F5F6F8';
  const hoverBg = isDark ? 'rgba(255,255,255,0.11)' : '#ECEEF2';
  const trackColor = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(17,19,21,0.07)';

  const focusBtn = isDark
    ? 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/70'
    : 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111315]';

  // Ring geometry
  const size = 196;
  const cx = size / 2;
  const cy = size / 2;
  const rOuter = 82;
  const rInner = 60;
  const cOuter = 2 * Math.PI * rOuter;
  const cInner = 2 * Math.PI * rInner;
  const ringGap = rankedAssets.length > 1 ? 5 : 0;
  const debtRatio = Math.max(0, Math.min(1, absDebt / Math.max(totalAssets, absDebt, 1)));
  const debtArc = debtRatio * cInner;

  let outerOffsetPct = 0;
  const outerSegments = rankedAssets.map(s => {
    const rawLen = (s.pct / 100) * cOuter;
    const dashLen = Math.max(4, rawLen - ringGap);
    const dashOffset = -(outerOffsetPct / 100) * cOuter;
    outerOffsetPct += s.pct;
    return { ...s, dashLen, dashOffset };
  });

  if (totalAssets === 0 && absDebt === 0) {
    return (
      <section
        aria-label="Asset allocation"
        className={cn(
          'group relative flex h-full w-full flex-col justify-between overflow-hidden rounded-[30px] p-5 sm:p-6',
          isDark ? 'di-dark text-white' : 'di-light text-[#111315]'
        )}
        style={surfaceStyle}
      >
        <button
          type="button"
          onClick={() => onInspect()}
          aria-label="Asset allocation: no accounts yet. Open inspector."
          className={cn('absolute inset-0 z-0 cursor-pointer rounded-[30px]', focusBtn)}
        />
        <div className="pointer-events-none relative z-10 flex items-center justify-between gap-2">
          <span className={cn('text-[11px] font-bold uppercase tracking-[0.08em]', mutedClass)}>
            Asset allocation
          </span>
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
        <div className="pointer-events-none relative z-10 my-auto py-4">
          <p className="text-base font-extrabold tracking-tight">No balances yet</p>
          <p className={cn('mt-1 text-xs', mutedClass)}>
            Add asset or debt accounts to see your balance-sheet rings.
          </p>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label="Asset allocation"
      className={cn(
        'group relative flex h-full w-full overflow-hidden rounded-[30px] p-5 transition-transform duration-300 ease-out hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:transform-none sm:p-6',
        isStacked ? 'flex-col gap-4' : 'flex-col gap-5 sm:flex-row sm:items-center',
        isDark ? 'di-dark text-white' : 'di-light text-[#111315]'
      )}
      style={surfaceStyle}
    >
      {/* Stretched inspect trigger behind interactive pills & rows */}
      <button
        type="button"
        onClick={() => onInspect(tab)}
        aria-label="Open Asset allocation inspector"
        className={cn('absolute inset-0 z-0 cursor-pointer rounded-[30px]', focusBtn)}
      />

      {/* Left Concentric Orbital Rings */}
      <div className={cn('relative z-10 flex shrink-0 flex-col items-center gap-2.5', !isStacked && 'sm:w-[216px]')}>
        <div className="relative" style={{ width: size, height: size }}>
          <svg
            width={size}
            height={size}
            viewBox={`0 0 ${size} ${size}`}
            className="overflow-visible"
            aria-hidden="true"
          >
            {/* Outer track */}
            <circle cx={cx} cy={cy} r={rOuter} fill="none" stroke={trackColor} strokeWidth={14} />
            {outerSegments.map(seg => {
              const isDim = hoveredName !== null && hoveredName !== seg.name;
              const isHi = hoveredName === seg.name;
              return (
                <circle
                  key={seg.name}
                  cx={cx}
                  cy={cy}
                  r={rOuter}
                  fill="none"
                  stroke={seg.color}
                  strokeWidth={isHi ? 17 : 14}
                  strokeLinecap="round"
                  strokeDasharray={`${seg.dashLen.toFixed(1)} ${cOuter.toFixed(1)}`}
                  strokeDashoffset={seg.dashOffset.toFixed(1)}
                  transform={`rotate(-90 ${cx} ${cy})`}
                  onMouseEnter={() => setHoveredName(seg.name)}
                  onMouseLeave={() => setHoveredName(null)}
                  className="cursor-pointer transition-all duration-200 motion-reduce:transition-none"
                  style={{ opacity: isDim ? 0.35 : 1 }}
                />
              );
            })}

            {/* Inner debt track & arc */}
            <circle cx={cx} cy={cy} r={rInner} fill="none" stroke={trackColor} strokeWidth={10} />
            {debtArc > 0 && (
              <circle
                cx={cx}
                cy={cy}
                r={rInner}
                fill="none"
                stroke={debtRingColor}
                strokeWidth={10}
                strokeLinecap="round"
                strokeDasharray={`${Math.max(4, debtArc).toFixed(1)} ${cInner.toFixed(1)}`}
                transform={`rotate(-90 ${cx} ${cy})`}
                className="transition-all duration-300 motion-reduce:transition-none"
              />
            )}
          </svg>

          {/* Centered HTML Readout (preserves <Amount /> privacy & currency formatting) */}
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-7 text-center">
            <span className={cn('max-w-full truncate text-[11px] font-semibold', mutedClass)}>
              {hoveredItem ? hoveredItem.name : 'Net worth'}
            </span>
            <span className="mt-0.5 max-w-full truncate text-[0.875rem] font-black leading-tight tabular-nums sm:text-base">
              <Amount value={toDisplay(hoveredItem ? hoveredItem.value : netWorth)} currency={currency} />
            </span>
            {hoveredItem && (
              <span className={cn('mt-0.5 text-[11px] font-bold tabular-nums', mutedClass)}>
                {hoveredItem.pct}%
              </span>
            )}
          </div>
        </div>

        <div className={cn('pointer-events-none flex items-center gap-3 text-[11px] font-semibold', mutedClass)}>
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="size-2 rounded-full"
              style={{ background: assetPalette[0] }}
            />
            Outer: Assets
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="size-2 rounded-full"
              style={{ background: debtRingColor }}
            />
            Inner: Debt
          </span>
        </div>
      </div>

      {/* Right Tabbed Breakdown Rail */}
      <div className="relative z-10 flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="Allocation breakdown"
            className="inline-flex rounded-full p-1 text-[11px] font-bold"
            style={{ background: subtleBg }}
          >
            {(['assets', 'debts'] as const).map(k => {
              const active = tab === k;
              return (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setTab(k);
                    setHoveredName(null);
                  }}
                  className={cn(
                    'cursor-pointer rounded-full px-3.5 py-1 transition-colors motion-reduce:transition-none',
                    focusBtn
                  )}
                  style={{
                    background: active ? (isDark ? '#FFFFFF' : '#111315') : 'transparent',
                    color: active ? (isDark ? '#09090B' : '#FFFFFF') : isDark ? 'rgba(255,255,255,0.68)' : '#575C66',
                  }}
                >
                  {k === 'assets' ? 'Assets' : 'Debts'}
                </button>
              );
            })}
          </div>

          <span
            aria-hidden="true"
            className={cn(
              'pointer-events-none shrink-0 transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transition-none',
              isDark ? 'text-white/60 group-hover:text-white' : 'text-[#646A75] group-hover:text-[#111315]'
            )}
          >
            <Icon name="ChevronRight" size={16} />
          </span>
        </div>

        {visibleRows.length === 0 ? (
          <div className="rounded-2xl px-4 py-5 text-xs" style={{ background: subtleBg }}>
            <p className={mutedClass}>
              {tab === 'assets' ? 'No assets recorded yet.' : 'No debts recorded.'}
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {visibleRows.map(item => {
              const isHi = hoveredName === item.name;
              return (
                <button
                  key={item.name}
                  type="button"
                  onMouseEnter={() => setHoveredName(item.name)}
                  onMouseLeave={() => setHoveredName(null)}
                  onFocus={() => setHoveredName(item.name)}
                  onBlur={() => setHoveredName(null)}
                  onClick={() => onInspect(tab)}
                  className={cn(
                    'flex w-full cursor-pointer items-center justify-between gap-3 rounded-2xl px-3.5 py-2.5 text-left transition-colors motion-reduce:transition-none',
                    focusBtn
                  )}
                  style={{ background: isHi ? hoverBg : subtleBg }}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <span
                      aria-hidden="true"
                      className="size-2.5 shrink-0 rounded-full"
                      style={{ background: item.color }}
                    />
                    <Icon name={item.icon} size={15} className={cn('shrink-0', mutedClass)} />
                    <span className="truncate text-xs font-bold">{item.name}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-3 tabular-nums">
                    <span className={cn('text-[11px] font-semibold', mutedClass)}>{item.pct}%</span>
                    <span className="text-xs font-extrabold">
                      {tab === 'debts' && '−'}
                      <Amount value={toDisplay(item.value)} currency={currency} />
                    </span>
                  </span>
                </button>
              );
            })}

            {hiddenCount > 0 && (
              <div className={cn('pointer-events-none pt-0.5 text-right text-[11px] font-semibold', mutedClass)}>
                +{hiddenCount} more in Inspector
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
};

export default AssetAllocationOrbitalCard;
