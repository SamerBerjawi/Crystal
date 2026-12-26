import React, { useMemo, useState } from 'react';
import type { Account, Category, Currency, Transaction } from '../../../types';
import { convertToMain, parseLocalDate, toLocalISOString } from '../../../utils';
import { isCorrection } from '../../../utils/balanceEngine';
import { budgetAccountIds, spendByCategory } from '../../../utils/budgetModel';
import { useIsDark } from '../../../hooks/useIsDark';
import { Amount } from '../../ui/Money';
import Icon from '../../ui/Icon';
import { useWidgetBox } from '../../ui/WidgetGrid';
import { cn } from '../../../lib/utils';
import { LIGHT_APPLE_SURFACE } from '../overview/overviewTheme';

export type MoneyFlowUnit = 'weeks' | 'months' | 'quarters';

export interface MoneyFlowPeriodRow {
  start: Date;
  end: Date;
  short: string;
  long: string;
  isOpen: boolean;
  inEur: number;
  outEur: number;
  inValue: number;
  outValue: number;
  netValue: number;
  balance: number;
}

export interface MoneyFlowPeriodDetail {
  categories: { name: string; value: number; share: number; color: string; icon?: string }[];
  sources: { name: string; value: number }[];
}

export const MONEY_FLOW_UNITS: { id: MoneyFlowUnit; label: string; short: string }[] = [
  { id: 'weeks', label: 'Weeks', short: 'W' },
  { id: 'months', label: 'Months', short: 'M' },
  { id: 'quarters', label: 'Quarters', short: 'Q' },
];

const COUNT: Record<MoneyFlowUnit, number> = { weeks: 12, months: 12, quarters: 8 };

const addMonths = (date: Date, months: number) => new Date(date.getFullYear(), date.getMonth() + months, 1);

export function computeMoneyFlowPeriods(params: {
  unit: MoneyFlowUnit;
  accounts: Account[];
  transactions: Transaction[];
  selectedAccountIds: string[];
  toDisplay: (eur: number) => number;
  today?: Date;
}): MoneyFlowPeriodRow[] {
  const { unit, accounts, transactions, selectedAccountIds, toDisplay, today = new Date() } = params;
  const count = COUNT[unit];
  const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const periods: { start: Date; end: Date; short: string; long: string; isOpen: boolean; inEur: number; outEur: number; afterEur: number }[] = [];

  for (let back = count - 1; back >= 0; back -= 1) {
    let start: Date;
    let end: Date;
    if (unit === 'weeks') {
      const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - ((today.getDay() + 6) % 7) - back * 7);
      start = monday;
      end = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);
    } else if (unit === 'months') {
      start = addMonths(new Date(today.getFullYear(), today.getMonth(), 1), -back);
      end = new Date(start.getFullYear(), start.getMonth() + 1, 0);
    } else {
      const quarterStart = new Date(today.getFullYear(), Math.floor(today.getMonth() / 3) * 3, 1);
      start = addMonths(quarterStart, -back * 3);
      end = new Date(start.getFullYear(), start.getMonth() + 3, 0);
    }
    const short =
      unit === 'months'
        ? start.toLocaleDateString('en-GB', { month: 'short' })
        : unit === 'quarters'
          ? `Q${Math.floor(start.getMonth() / 3) + 1}`
          : start.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
    const long =
      unit === 'months'
        ? start.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })
        : unit === 'quarters'
          ? `Q${Math.floor(start.getMonth() / 3) + 1} ${start.getFullYear()}`
          : `${start.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} – ${end.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`;
    periods.push({ start, end, short, long, isOpen: end >= todayStart, inEur: 0, outEur: 0, afterEur: 0 });
  }

  const selected = new Set(selectedAccountIds);
  const cash = accounts.filter(
    account => selected.has(account.id) && account.status !== 'closed' && (account.type === 'Checking' || account.type === 'Savings')
  );
  const balanceNow = cash.reduce((sum, account) => sum + convertToMain(account.balance, account.currency), 0);
  const cashIds = new Set(cash.map(account => account.id));
  const firstStart = periods[0].start.getTime();

  for (const tx of transactions) {
    if (!selected.has(tx.accountId)) continue;
    const day = parseLocalDate(tx.date).getTime();
    const eur = convertToMain(tx.amount, tx.currency);
    for (const row of periods) {
      if (cashIds.has(tx.accountId) && day > row.end.getTime()) row.afterEur += eur;
    }
    if (tx.transferId || isCorrection(tx) || tx.isSplitParent || day < firstStart) continue;
    const row = periods.find(item => day >= item.start.getTime() && day <= item.end.getTime());
    if (!row) continue;
    if (tx.type === 'income') row.inEur += Math.abs(eur);
    else if (tx.type === 'expense') row.outEur += Math.abs(eur);
  }

  return periods.map(row => {
    const inValue = toDisplay(row.inEur);
    const outValue = toDisplay(row.outEur);
    return {
      start: row.start,
      end: row.end,
      short: row.short,
      long: row.long,
      isOpen: row.isOpen,
      inEur: row.inEur,
      outEur: row.outEur,
      inValue,
      outValue,
      netValue: inValue - outValue,
      balance: toDisplay(balanceNow - row.afterEur),
    };
  });
}

export function computeMoneyFlowDetail(params: {
  period: MoneyFlowPeriodRow;
  accounts: Account[];
  transactions: Transaction[];
  selectedAccountIds: string[];
  expenseCategories: Category[];
  toDisplay: (eur: number) => number;
}): MoneyFlowPeriodDetail {
  const { period, accounts, transactions, selectedAccountIds, expenseCategories, toDisplay } = params;
  const selected = new Set(selectedAccountIds);
  const from = toLocalISOString(period.start);
  const to = toLocalISOString(period.end);

  const spent = spendByCategory(
    transactions,
    { from, to },
    {
      accountIds: budgetAccountIds(accounts.filter(account => selected.has(account.id))),
      categories: expenseCategories,
      convert: (amount, curr) => toDisplay(convertToMain(amount, curr)),
    }
  );
  const topLevel = new Map(expenseCategories.filter(category => !category.parentId).map(category => [category.name, category]));
  const total = [...spent.values()].reduce((sum, value) => sum + value, 0);
  const categories = [...spent.entries()]
    .filter(([, value]) => value > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([name, value]) => ({
      name,
      value,
      share: total > 0 ? value / total : 0,
      color: topLevel.get(name)?.color || 'var(--muted)',
      icon: topLevel.get(name)?.icon,
    }));

  const sourcesMap = new Map<string, number>();
  for (const tx of transactions) {
    if (!selected.has(tx.accountId)) continue;
    if (tx.type !== 'income' || tx.transferId || isCorrection(tx) || tx.isSplitParent || tx.date < from || tx.date > to) continue;
    const name = tx.merchant?.trim() || tx.description;
    sourcesMap.set(name, (sourcesMap.get(name) ?? 0) + toDisplay(Math.abs(convertToMain(tx.amount, tx.currency))));
  }
  const sources = [...sourcesMap.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([name, value]) => ({ name, value }));

  return { categories, sources };
}

export interface MoneyFlowEqualizerCardProps {
  accounts: Account[];
  transactions: Transaction[];
  selectedAccountIds: string[];
  expenseCategories: Category[];
  currency: Currency;
  toDisplay: (eur: number) => number;
  onCategoryClick?: (name: string) => void;
  onInspect: () => void;
  size?: 's' | 'm' | 'l';
}

/** Redesigned Spending #1 · Money flow (Concept A · Diverging Cash Equalizer). */
export const MoneyFlowEqualizerCard: React.FC<MoneyFlowEqualizerCardProps> = ({
  accounts,
  transactions,
  selectedAccountIds,
  expenseCategories,
  currency,
  toDisplay,
  onInspect,
}) => {
  const isDark = useIsDark();
  const box = useWidgetBox();
  const isCompact = box.width > 0 && box.width < 420;
  const [unit, setUnit] = useState<MoneyFlowUnit>('months');
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const today = useMemo(() => new Date(), []);
  const rows = useMemo(
    () => computeMoneyFlowPeriods({ unit, accounts, transactions, selectedAccountIds, toDisplay, today }),
    [unit, accounts, transactions, selectedAccountIds, toDisplay, today]
  );

  const activeIdx = useMemo(() => {
    if (rows.length === 0) return 0;
    if (hoverIdx !== null && hoverIdx < rows.length) return hoverIdx;
    if (selectedIdx !== null && selectedIdx < rows.length) return selectedIdx;
    return rows.length - 1;
  }, [rows.length, hoverIdx, selectedIdx]);

  const current = rows[activeIdx];
  const topCategory = useMemo(() => {
    if (!current || current.outValue <= 0) return null;
    const detail = computeMoneyFlowDetail({
      period: current,
      accounts,
      transactions,
      selectedAccountIds,
      expenseCategories,
      toDisplay,
    });
    return detail.categories[0] ?? null;
  }, [current, accounts, transactions, selectedAccountIds, expenseCategories, toDisplay]);

  const surfaceStyle: React.CSSProperties = isDark
    ? {
        backgroundColor: '#09090B',
        border: '1px solid rgba(255,255,255,0.09)',
        boxShadow: '0 22px 44px -20px rgba(0,0,0,0.78), inset 0 1px 0 rgba(255,255,255,0.11)',
      }
    : LIGHT_APPLE_SURFACE;

  const hasData = rows.some(r => r.inValue > 0 || r.outValue > 0);

  if (!hasData || !current) {
    return (
      <button
        type="button"
        data-empty-card="true"
        onClick={onInspect}
        aria-label="Money flow: no cash movement yet"
        className={cn(
          'group flex h-full w-full max-md:h-auto max-md:min-h-[120px] cursor-pointer items-center justify-between gap-4 rounded-[30px] p-6 text-left transition-transform duration-300 hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:transform-none focus-visible:outline-2 focus-visible:outline-offset-2',
          isDark ? 'di-dark text-white focus-visible:outline-emerald-400' : 'di-light text-[#111315] focus-visible:outline-[#111315]'
        )}
        style={surfaceStyle}
      >
        <div>
          <div className={cn('text-[11px] font-bold uppercase tracking-[0.08em]', isDark ? 'text-white/60' : 'text-[#646A75]')}>
            Money flow
          </div>
          <p className="mt-1 text-lg font-extrabold tracking-tight">No money moved yet</p>
          <p className={cn('mt-1 text-xs', isDark ? 'text-white/60' : 'text-[#646A75]')}>
            Add income or expenses to compare monthly surplus and deficit periods.
          </p>
        </div>
        <span aria-hidden="true" className={cn('shrink-0 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none', isDark ? 'text-white/60' : 'text-[#8A909B]')}>
          <Icon name="ChevronRight" size={18} />
        </span>
      </button>
    );
  }

  const maxV = Math.max(1, ...rows.flatMap(r => [r.inValue, r.outValue]));
  const isUp = current.netValue >= 0;
  const emCol = isDark ? '#34D399' : '#059669';
  const roCol = isDark ? '#FB7185' : '#E11D48';
  const halfBarH = box.height > 0 ? Math.max(40, Math.min(82, Math.round((box.height - 170) * 0.45))) : 68;

  const handleEqualizerKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const base = selectedIdx ?? rows.length - 1;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      setSelectedIdx(Math.min(rows.length - 1, base + 1));
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setSelectedIdx(Math.max(0, base - 1));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setSelectedIdx(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setSelectedIdx(rows.length - 1);
    }
  };

  const tooltipLeftPct = ((activeIdx + 0.5) / rows.length) * 100;

  return (
    <section
      aria-label="Money flow diverging equalizer."
      className={cn(
        'group relative flex h-full w-full flex-col justify-between overflow-hidden rounded-[30px] p-5 text-left transition-transform duration-300 ease-out hover:-translate-y-0.5 active:scale-[0.995] motion-reduce:transition-none motion-reduce:transform-none sm:p-6',
        isDark ? 'di-dark text-white' : 'di-light text-[#111315]'
      )}
      style={surfaceStyle}
    >
      <button
        type="button"
        onClick={onInspect}
        aria-label={`Money flow, ${current.long}. Open money flow inspector.`}
        className={cn(
          'absolute inset-0 z-0 cursor-pointer rounded-[30px] focus-visible:outline-2 focus-visible:outline-offset-[-2px]',
          isDark ? 'focus-visible:outline-emerald-400' : 'focus-visible:outline-[#111315]'
        )}
      />

      {/* Header Row */}
      <div className="pointer-events-none relative z-10 flex w-full shrink-0 items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className={cn('text-[11px] font-bold uppercase tracking-[0.08em]', isDark ? 'text-white/60' : 'text-[#646A75]')}>
              Money flow · {current.long}
            </span>
            {current.isOpen && (
              <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-bold', isDark ? 'bg-white/[0.08] text-white/80' : 'bg-[#F3F4F6] text-[#374151]')}>
                So far
              </span>
            )}
          </div>
          <div className="mt-1 flex flex-wrap items-baseline gap-2.5">
            <span className="whitespace-nowrap tabular-nums text-[clamp(1.5rem,2.8vw,2.2rem)] font-extrabold leading-none tracking-tight">
              <Amount value={current.netValue} currency={currency} tone="flow" />
            </span>
            <span
              className={cn(
                'rounded-full px-2.5 py-0.5 text-[11px] font-bold',
                isUp
                  ? isDark
                    ? 'bg-emerald-400/18 text-emerald-200'
                    : 'bg-[#D1FAE5] text-[#047857]'
                  : isDark
                    ? 'bg-rose-500/20 text-rose-200'
                    : 'bg-[#FFE4E6] text-[#BE123C]'
              )}
            >
              {isUp ? 'Surplus' : 'Deficit'}
            </span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <div
            role="group"
            aria-label="Timeframe"
            className={cn(
              'pointer-events-auto relative z-20 inline-flex items-center gap-0.5 rounded-full border p-0.5',
              isDark ? 'border-white/12 bg-white/[0.06]' : 'border-black/[0.08] bg-black/[0.045]'
            )}
          >
            {MONEY_FLOW_UNITS.map(opt => {
              const active = unit === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  aria-label={opt.label}
                  onClick={() => {
                    setUnit(opt.id);
                    setSelectedIdx(null);
                    setHoverIdx(null);
                  }}
                  className={cn(
                    'cursor-pointer rounded-full px-2.5 py-1.5 text-[11px] font-bold transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-1 sm:px-2 sm:py-0.5',
                    active
                      ? isDark
                        ? 'bg-white text-[#09090B] focus-visible:outline-emerald-400'
                        : 'bg-[#111315] text-white focus-visible:outline-[#111315]'
                      : isDark
                        ? 'text-white/65 hover:text-white focus-visible:outline-emerald-400'
                        : 'text-[#575C66] hover:text-[#111315] focus-visible:outline-[#111315]'
                  )}
                >
                  {opt.short}
                </button>
              );
            })}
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
      </div>

      {/* Diverging Equalizer Matrix */}
      <div
        role="group"
        aria-label="Money flow periods"
        tabIndex={0}
        onKeyDown={handleEqualizerKey}
        onPointerLeave={() => setHoverIdx(null)}
        className={cn(
          'relative z-20 my-2 flex w-full flex-1 items-center gap-1.5 rounded-xl sm:gap-2 focus-visible:outline-2 focus-visible:outline-offset-2',
          isDark ? 'focus-visible:outline-emerald-400' : 'focus-visible:outline-[#111315]'
        )}
      >
        {hoverIdx !== null && (
          <div
            aria-hidden="true"
            className={cn(
              'pointer-events-none absolute -top-2 z-30 -translate-x-1/2 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-bold tabular-nums shadow-lg',
              isDark ? 'border-white/15 bg-[#18181B]/95 text-white' : 'border-black/10 bg-[#111315]/95 text-white'
            )}
            style={{ left: `${Math.min(86, Math.max(14, tooltipLeftPct))}%` }}
          >
            <span className="opacity-75">{current.short}</span>
            <span className="mx-1.5 opacity-45">·</span>
            <Amount value={current.netValue} currency={currency} tone="flow" />
          </div>
        )}

        {rows.map((r, i) => {
          const isAct = i === activeIdx;
          const inH = r.inValue > 0 ? Math.max(6, Math.round((r.inValue / maxV) * halfBarH)) : 0;
          const outH = r.outValue > 0 ? Math.max(6, Math.round((r.outValue / maxV) * halfBarH)) : 0;
          const netOffset = Math.max(-(halfBarH - 6), Math.min(halfBarH - 6, Math.round((r.netValue / maxV) * halfBarH)));
          const showLabel = unit !== 'weeks' || i % 2 === 0 || isAct || !isCompact;
          const shortLbl = unit === 'weeks' ? r.short.replace(/\s+[A-Za-z]+$/, '') : r.short;

          return (
            <button
              key={`${unit}-${r.start.toISOString()}`}
              type="button"
              aria-pressed={isAct}
              aria-label={`${r.long}: in ${Math.round(r.inValue)}, out ${Math.round(r.outValue)}, net ${Math.round(r.netValue)}`}
              onPointerEnter={() => setHoverIdx(i)}
              onClick={() => setSelectedIdx(i)}
              className="group/bar flex h-full min-w-0 flex-1 cursor-pointer flex-col items-center justify-center rounded-lg border-0 bg-transparent p-0 focus-visible:outline-2 focus-visible:outline-sky-400"
            >
              <div className="relative flex w-full flex-col items-center justify-center" style={{ height: halfBarH * 2 + 8 }}>
                {/* Emerald UP (Money In) */}
                <div className="flex w-full items-end justify-center pb-0.5" style={{ height: halfBarH }}>
                  {inH > 0 && (
                    <div
                      className={cn(
                        'w-full max-w-[24px] rounded-full transition-all duration-200 motion-reduce:transition-none sm:max-w-[30px]',
                        isAct && 'scale-x-[1.06]'
                      )}
                      style={{
                        height: inH,
                        backgroundColor: emCol,
                        opacity: isAct ? 1 : 0.42,
                        boxShadow: isDark && isAct ? '0 0 12px rgba(52,211,153,0.45)' : undefined,
                      }}
                    />
                  )}
                </div>

                {/* Shared Zero Axis */}
                <div className={cn('h-px w-full shrink-0', isDark ? 'bg-white/16' : 'bg-black/14')} />

                {/* Coral DOWN (Money Out) */}
                <div className="flex w-full items-start justify-center pt-0.5" style={{ height: halfBarH }}>
                  {outH > 0 && (
                    <div
                      className={cn(
                        'w-full max-w-[24px] rounded-full transition-all duration-200 motion-reduce:transition-none sm:max-w-[30px]',
                        isAct && 'scale-x-[1.06]'
                      )}
                      style={{
                        height: outH,
                        backgroundColor: roCol,
                        opacity: isAct ? 1 : 0.42,
                        boxShadow: isDark && isAct ? '0 0 12px rgba(251,113,133,0.45)' : undefined,
                      }}
                    />
                  )}
                </div>

                {/* Floating Net Bead */}
                {(inH > 0 || outH > 0) && (
                  <span
                    aria-hidden="true"
                    className={cn(
                      'pointer-events-none absolute left-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 transition-transform duration-200 motion-reduce:transition-none',
                      isDark ? 'border-[#09090B]' : 'border-white',
                      isAct
                        ? isDark
                          ? 'scale-125 bg-white'
                          : 'scale-125 bg-[#111315]'
                        : isDark
                          ? 'bg-white/75'
                          : 'bg-[#111315]/70'
                    )}
                    style={{ top: `calc(50% - ${netOffset}px)` }}
                  />
                )}
              </div>

              <span
                className={cn(
                  'mt-1.5 truncate text-[11px] font-bold',
                  showLabel ? '' : 'opacity-0',
                  isAct ? (isDark ? 'text-white' : 'text-[#111315]') : isDark ? 'text-white/60' : 'text-[#646A75]'
                )}
              >
                {shortLbl}
              </span>
            </button>
          );
        })}
      </div>

      {/* Bottom Telemetry Strip */}
      <div
        className={cn(
          'pointer-events-none relative z-10 flex shrink-0 items-center justify-between gap-3 border-t pt-2.5 text-xs font-bold tabular-nums',
          isDark ? 'border-white/[0.09]' : 'border-black/[0.07]'
        )}
      >
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span aria-hidden="true" className="size-2 rounded-full" style={{ backgroundColor: emCol }} />
            <span className={cn('font-semibold', isDark ? 'text-white/60' : 'text-[#646A75]')}>In</span>
            <Amount value={current.inValue} currency={currency} />
          </span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span aria-hidden="true" className="size-2 rounded-full" style={{ backgroundColor: roCol }} />
            <span className={cn('font-semibold', isDark ? 'text-white/60' : 'text-[#646A75]')}>Out</span>
            <Amount value={current.outValue} currency={currency} />
          </span>
        </div>
        {!isCompact && topCategory && (
          <span className={cn('truncate text-[11px] font-semibold', isDark ? 'text-white/60' : 'text-[#646A75]')}>
            Top spend: <span className={isDark ? 'text-white/90' : 'text-[#111315]'}>{topCategory.name}</span>
          </span>
        )}
      </div>
    </section>
  );
};
