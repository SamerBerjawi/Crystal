import React, { useMemo } from 'react';
import type { Currency, Transaction } from '../../../types';
import { convertToMain, getMainCurrency } from '../../../utils';
import { isCorrection } from '../../../utils/balanceEngine';
import { useIsDark } from '../../../hooks/useIsDark';
import { MerchantLogo } from '../../EntityIcon';
import { Amount } from '../../ui/Money';
import Icon from '../../ui/Icon';
import { useWidgetBox } from '../../ui/WidgetGrid';
import { cn } from '../../../lib/utils';
import { LIGHT_APPLE_SURFACE } from '../overview/overviewTheme';

export interface MerchantSummary {
  name: string;
  total: number;
  visits: number;
  share: number;
  avgTicket: number;
  color: string;
  gradientDark: string;
  tintLight: string;
}

const CAPSULE_PALETTE = [
  {
    color: '#BE123C',
    gradientDark: 'linear-gradient(135deg, #BE123C 0%, #9F1239 100%)',
    tintLight: '#FFE4E6',
  },
  {
    color: '#B45309',
    gradientDark: 'linear-gradient(135deg, #B45309 0%, #92400E 100%)',
    tintLight: '#FEF3C7',
  },
  {
    color: '#047857',
    gradientDark: 'linear-gradient(135deg, #047857 0%, #065F46 100%)',
    tintLight: '#D1FAE5',
  },
  {
    color: '#1D4ED8',
    gradientDark: 'linear-gradient(135deg, #1D4ED8 0%, #1E40AF 100%)',
    tintLight: '#DBEAFE',
  },
  {
    color: '#6D28D9',
    gradientDark: 'linear-gradient(135deg, #6D28D9 0%, #5B21B6 100%)',
    tintLight: '#EDE9FE',
  },
  {
    color: '#C2410C',
    gradientDark: 'linear-gradient(135deg, #C2410C 0%, #9A3412 100%)',
    tintLight: '#FFEDD5',
  },
] as const;

const NON_MERCHANT_CATEGORIES = new Set([
  'transfer',
  'internal transfer',
  'balance adjustment',
  'credit card payment',
]);

const NON_MERCHANT_PATTERNS = [
  /^(manual\s+)?balance\s+(correction|adjustment)$/i,
  /^internal\s+transfer$/i,
  /^transfer(\s+(to|from)\s+.+)?$/i,
  /^credit\s+card(\s+payment)?$/i,
  /^(monthly\s+)?expenses?$/i,
  /^opening\s+balance$/i,
  /^market\s+adjustment$/i,
];

function isNonMerchantNoise(merchant: string, category?: string): boolean {
  const cat = category?.trim().toLowerCase();
  if (cat && NON_MERCHANT_CATEGORIES.has(cat)) return true;
  return NON_MERCHANT_PATTERNS.some(pattern => pattern.test(merchant));
}

export function computeTopMerchants(
  transactions: Transaction[],
  toDisplay: (eur: number) => number,
  _isDark = true
): { merchants: MerchantSummary[]; totalSpend: number; topThreePercent: number } {
  const map = new Map<string, { total: number; visits: number }>();
  let totalSpend = 0;

  for (const tx of transactions) {
    if (tx.isSplitParent || tx.isCombinedParent || isCorrection(tx)) continue;
    if (tx.type !== 'expense' || tx.transferId || !tx.merchant) continue;
    const merchant = tx.merchant.trim();
    if (!merchant) continue;
    if (isNonMerchantNoise(merchant, tx.category)) continue;
    const amount = Math.abs(toDisplay(convertToMain(tx.amount, tx.currency)));
    const prev = map.get(merchant) ?? { total: 0, visits: 0 };
    map.set(merchant, { total: prev.total + amount, visits: prev.visits + 1 });
    totalSpend += amount;
  }

  const merchants: MerchantSummary[] = Array.from(map.entries())
    .sort((a, b) => b[1].total - a[1].total)
    .map(([name, stats], i) => {
      const tone = CAPSULE_PALETTE[i % CAPSULE_PALETTE.length];
      return {
        name,
        total: stats.total,
        visits: stats.visits,
        share: totalSpend > 0 ? stats.total / totalSpend : 0,
        avgTicket: stats.visits > 0 ? stats.total / stats.visits : 0,
        color: tone.color,
        gradientDark: tone.gradientDark,
        tintLight: tone.tintLight,
      };
    });

  const topThreeSum = merchants.slice(0, 3).reduce((s, m) => s + m.total, 0);
  const topThreePercent = totalSpend > 0 ? (topThreeSum / totalSpend) * 100 : 0;

  return { merchants, totalSpend, topThreePercent };
}

export interface TopMerchantsCapsulesCardProps {
  transactions: Transaction[];
  currency?: Currency;
  toDisplay?: (eur: number) => number;
  onInspect: () => void;
  size?: 's' | 'm' | 'l';
}

/** Redesigned Spending #3 · Top merchants (Concept B · Branded Spend Capsules). */
export const TopMerchantsCapsulesCard: React.FC<TopMerchantsCapsulesCardProps> = ({
  transactions,
  currency = getMainCurrency(),
  toDisplay = val => val,
  onInspect,
}) => {
  const isDark = useIsDark();
  const box = useWidgetBox();

  const { merchants, topThreePercent } = useMemo(
    () => computeTopMerchants(transactions, toDisplay, isDark),
    [transactions, toDisplay, isDark]
  );

  const surfaceStyle: React.CSSProperties = isDark
    ? {
        backgroundColor: '#09090B',
        border: '1px solid rgba(255,255,255,0.09)',
        boxShadow: '0 22px 44px -20px rgba(0,0,0,0.78), inset 0 1px 0 rgba(255,255,255,0.11)',
      }
    : LIGHT_APPLE_SURFACE;

  const availH = box.height > 0 ? Math.max(150, box.height - 104) : 210;
  const maxRows = Math.max(3, Math.min(6, Math.floor(availH / 52)));
  const visible = merchants.slice(0, maxRows);
  const maxAmt = Math.max(1, visible[0]?.total ?? 1);
  const hiddenCount = Math.max(0, merchants.length - visible.length);

  return (
    <button
      type="button"
      onClick={onInspect}
      aria-label={
        merchants.length === 0
          ? 'Top merchants: no merchant spending yet'
          : `Top merchants: top 3 take ${Math.round(topThreePercent)}% of spend. Open merchants inspector.`
      }
      className={cn(
        'group flex h-full w-full cursor-pointer flex-col justify-between overflow-hidden rounded-[30px] p-5 text-left transition-transform duration-300 ease-out hover:-translate-y-0.5 active:scale-[0.995] motion-reduce:transition-none motion-reduce:transform-none focus-visible:outline-2 focus-visible:outline-offset-2 sm:p-6',
        isDark ? 'di-dark text-white focus-visible:outline-rose-400' : 'di-light text-[#111315] focus-visible:outline-[#111315]'
      )}
      style={surfaceStyle}
    >
      {/* Top Header */}
      <div className="flex w-full shrink-0 items-start justify-between gap-2">
        <div className="min-w-0">
          <div className={cn('text-[11px] font-bold uppercase tracking-[0.08em]', isDark ? 'text-white/60' : 'text-[#646A75]')}>
            Top merchants
          </div>
          {merchants.length > 0 && (
            <div className="mt-0.5 text-sm font-bold tracking-tight">
              <span className="font-extrabold">{Math.round(topThreePercent)}%</span>{' '}
              <span className={cn('font-semibold', isDark ? 'text-white/65' : 'text-[#575C66]')}>in your top 3</span>
            </div>
          )}
        </div>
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

      {merchants.length === 0 ? (
        <div className="my-auto py-4">
          <p className="text-base font-extrabold tracking-tight">No merchants yet</p>
          <p className={cn('mt-1 text-xs', isDark ? 'text-white/60' : 'text-[#646A75]')}>
            Spending with a merchant name set shows up here.
          </p>
        </div>
      ) : (
        <div className="flex w-full flex-1 flex-col justify-center gap-2 pt-3">
          {visible.map(m => {
            const widthPct = Math.max(16, Math.round((m.total / maxAmt) * 100));
            return (
              <div
                key={m.name}
                className={cn(
                  'relative flex h-11 w-full shrink-0 items-center justify-between gap-2.5 overflow-hidden rounded-[16px] px-2.5',
                  isDark ? 'bg-white/[0.06]' : 'bg-[#F3F4F6]'
                )}
              >
                {/* Opaque Dynamic Island jewel-tone fill (dark) / clean saturated tint (light) */}
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0.5 left-0.5 rounded-[14px] transition-all duration-300 motion-reduce:transition-none"
                  style={{
                    width: `calc(${widthPct}% - 4px)`,
                    background: isDark ? m.gradientDark : m.tintLight,
                    boxShadow: isDark ? 'inset 0 1px 0 rgba(255,255,255,0.22)' : 'inset 0 1px 0 rgba(255,255,255,0.65)',
                  }}
                />

                <span className="relative flex min-w-0 items-center gap-2.5">
                  <MerchantLogo merchant={m.name} size={26} />
                  <span className="min-w-0">
                    <span className="block truncate text-xs font-extrabold">{m.name}</span>
                    <span className={cn('block truncate text-[11px] font-medium', isDark ? 'text-white/85' : 'text-[#4B5563]')}>
                      {m.visits} {m.visits === 1 ? 'visit' : 'visits'}
                    </span>
                  </span>
                </span>

                <span className="relative shrink-0 text-right tabular-nums">
                  <span className="block whitespace-nowrap text-xs font-extrabold">
                    <Amount value={m.total} currency={currency} />
                  </span>
                  <span className={cn('block text-[11px] font-semibold', isDark ? 'text-white/85' : 'text-[#4B5563]')}>
                    {Math.round(m.share * 100)}%
                  </span>
                </span>
              </div>
            );
          })}

          {hiddenCount > 0 && (
            <div className={cn('pt-0.5 text-right text-[11px] font-semibold', isDark ? 'text-white/60' : 'text-[#646A75]')}>
              +{hiddenCount} more in Inspector
            </div>
          )}
        </div>
      )}
    </button>
  );
};
