import React, { useMemo, useState } from 'react';
import type { Account, Budget, Category, Currency, Duration, Transaction } from '../../../types';
import type { FlowBucket } from '../../PeriodFlowWidget';
import { EntityGlyph, MerchantLogo } from '../../EntityIcon';
import { parseLocalDate } from '../../../utils';
import { heatStats } from '../../../utils/activityModel';
import { addDays } from '../../../utils/scheduleModel';
import { computeTopMerchants } from './TopMerchantsCapsulesCard';
import { computeDaySpendMap } from './SpendingCalendarCard';
import { computeCategoryBudgetModel } from './SpendingCategoriesCard';
import { computeCashflowSankeyModel } from './CashflowSankeyCard';
import { groupMapLocations } from './TransactionMapCard';
import { Amount } from '../../ui/Money';
import { Sparkline } from '../../ui/Display';
import Icon from '../../ui/Icon';
import { cn } from '../../../lib/utils';
import {
  MONEY_FLOW_UNITS,
  computeMoneyFlowDetail,
  computeMoneyFlowPeriods,
  type MoneyFlowUnit,
} from './MoneyFlowEqualizerCard';

export interface MoneyFlowInspectorProps {
  accounts: Account[];
  transactions: Transaction[];
  selectedAccountIds: string[];
  expenseCategories: Category[];
  currency: Currency;
  eurToDisplay: (eur: number) => number;
  onCategoryClick?: (categoryName: string) => void;
  onOpenTransactions: () => void;
}

/** Right-sidebar Inspector for Spending #1 · Money flow. */
export const MoneyFlowInspector: React.FC<MoneyFlowInspectorProps> = ({
  accounts,
  transactions,
  selectedAccountIds,
  expenseCategories,
  currency,
  eurToDisplay,
  onCategoryClick,
  onOpenTransactions,
}) => {
  const [unit, setUnit] = useState<MoneyFlowUnit>('months');
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);

  const today = useMemo(() => new Date(), []);
  const rows = useMemo(
    () =>
      computeMoneyFlowPeriods({
        unit,
        accounts,
        transactions,
        selectedAccountIds,
        toDisplay: eurToDisplay,
        today,
      }),
    [unit, accounts, transactions, selectedAccountIds, eurToDisplay, today]
  );

  const safeIdx = rows.length > 0 ? Math.min(selectedIdx ?? rows.length - 1, rows.length - 1) : 0;
  const current = rows[safeIdx];

  const detail = useMemo(() => {
    if (!current) return null;
    return computeMoneyFlowDetail({
      period: current,
      accounts,
      transactions,
      selectedAccountIds,
      expenseCategories,
      toDisplay: eurToDisplay,
    });
  }, [current, accounts, transactions, selectedAccountIds, expenseCategories, eurToDisplay]);

  const balanceSeries = useMemo(() => rows.map(r => ({ value: r.balance })), [rows]);
  const balancePositive = balanceSeries.length < 2 || balanceSeries[balanceSeries.length - 1].value >= balanceSeries[0].value;

  if (!current) {
    return (
      <p className="rounded-[18px] border border-line bg-inset/40 p-4 text-xs text-muted">
        No cash movement found for the selected accounts yet.
      </p>
    );
  }

  return (
    <div className="space-y-5">
      {/* Timeframe Switcher */}
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex rounded-full bg-inset p-1">
          {MONEY_FLOW_UNITS.map(opt => (
            <button
              key={opt.id}
              type="button"
              onClick={() => {
                setUnit(opt.id);
                setSelectedIdx(null);
              }}
              className={cn(
                'cursor-pointer rounded-full px-3 py-1 text-xs font-bold transition-colors',
                unit === opt.id ? 'bg-ink text-surface' : 'text-muted hover:text-ink'
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={safeIdx <= 0}
            aria-label="Previous period"
            onClick={() => setSelectedIdx(Math.max(0, safeIdx - 1))}
            className="flex size-8 cursor-pointer items-center justify-center rounded-full border border-line text-ink hover:bg-inset disabled:cursor-default disabled:opacity-35"
          >
            <Icon name="ChevronLeft" size={14} />
          </button>
          <button
            type="button"
            disabled={safeIdx >= rows.length - 1}
            aria-label="Next period"
            onClick={() => setSelectedIdx(Math.min(rows.length - 1, safeIdx + 1))}
            className="flex size-8 cursor-pointer items-center justify-center rounded-full border border-line text-ink hover:bg-inset disabled:cursor-default disabled:opacity-35"
          >
            <Icon name="ChevronRight" size={14} />
          </button>
        </div>
      </div>

      {/* Selected Period KPI Trio */}
      <div className="space-y-3 rounded-[22px] border border-line bg-inset/50 p-5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-bold text-ink">{current.long}</span>
          {current.isOpen && (
            <span className="rounded-full bg-[var(--money-in-soft)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--money-in)]">
              So far
            </span>
          )}
        </div>
        <div className="tabular-nums text-3xl font-extrabold tracking-tight text-ink">
          <Amount value={current.netValue} currency={currency} tone="flow" />
        </div>
        <dl className="grid grid-cols-2 gap-3 border-t border-line pt-3 text-xs">
          <div>
            <dt className="text-muted">Money in</dt>
            <dd className="mt-0.5 text-sm font-bold tabular-nums text-[var(--money-in)]">
              <Amount value={current.inValue} currency={currency} />
            </dd>
          </div>
          <div>
            <dt className="text-muted">Money out</dt>
            <dd className="mt-0.5 text-sm font-bold tabular-nums text-[var(--money-out)]">
              <Amount value={current.outValue} currency={currency} />
            </dd>
          </div>
        </dl>
      </div>

      {/* Cash Balance Trend */}
      {balanceSeries.length > 1 && (
        <div className="space-y-2 rounded-[20px] border border-line p-4">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold uppercase tracking-wider text-muted">End-of-period cash</span>
            <span className="font-bold tabular-nums text-ink">
              <Amount value={current.balance} currency={currency} />
            </span>
          </div>
          <Sparkline data={balanceSeries} isPositive={balancePositive} className="h-12 w-full" preserveAspect={false} />
        </div>
      )}

      {/* Where It Went */}
      {detail && detail.categories.length > 0 && (
        <div className="space-y-2.5">
          <h3 className="text-xs font-bold uppercase tracking-wider text-muted">Where it went</h3>
          <ul className="space-y-2.5">
            {detail.categories.map(cat => (
              <li key={cat.name}>
                <button
                  type="button"
                  onClick={() => onCategoryClick?.(cat.name)}
                  className="w-full cursor-pointer rounded-xl p-2 text-left transition-colors hover:bg-inset"
                >
                  <span className="flex items-center justify-between gap-2 text-xs">
                    <span className="flex min-w-0 items-center gap-2 text-ink">
                      <EntityGlyph icon={cat.icon} label={cat.name} color={cat.color} size={14} />
                      <span className="truncate font-semibold">{cat.name}</span>
                      <span className="shrink-0 text-[11px] text-muted">{Math.round(cat.share * 100)}%</span>
                    </span>
                    <span className="shrink-0 font-bold tabular-nums text-ink">
                      <Amount value={cat.value} currency={currency} />
                    </span>
                  </span>
                  <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-inset">
                    <span
                      className="block h-full rounded-full"
                      style={{ width: `${Math.max(4, cat.share * 100)}%`, backgroundColor: cat.color }}
                    />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Top Income Sources */}
      {detail && detail.sources.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-muted">Top income sources</h3>
          <ul className="divide-y divide-line overflow-hidden rounded-[18px] border border-line">
            {detail.sources.map(src => (
              <li key={src.name} className="flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
                <span className="truncate font-semibold text-ink">{src.name}</span>
                <span className="shrink-0 font-bold tabular-nums text-[var(--money-in)]">
                  <Amount value={src.value} currency={currency} />
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <button
        type="button"
        onClick={onOpenTransactions}
        className="w-full cursor-pointer rounded-full bg-ink py-2.5 text-center text-xs font-bold text-surface transition-opacity hover:opacity-90"
      >
        Open Transactions Ledger
      </button>
    </div>
  );
};

export interface PeriodFlowInspectorProps {
  income: number;
  expenses: number;
  incomeChange: string | null;
  expenseChange: string | null;
  buckets: FlowBucket[];
  currency: Currency;
  onOpenTransactions: () => void;
}

/** Right-sidebar Inspector for Spending #2 · Period flow. */
export const PeriodFlowInspector: React.FC<PeriodFlowInspectorProps> = ({
  income,
  expenses,
  incomeChange,
  expenseChange,
  buckets,
  currency,
  onOpenTransactions,
}) => {
  const net = income - expenses;
  const isUp = net >= 0;
  const savedPct = income > 0 ? Math.round((net / income) * 100) : 0;
  const spentPct = income > 0 ? Math.round((expenses / income) * 100) : expenses > 0 ? 100 : 0;

  return (
    <div className="space-y-5">
      <div className="space-y-3 rounded-[22px] border border-line bg-inset/50 p-5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold uppercase tracking-wider text-muted">
            {isUp ? 'You kept' : 'You overspent by'}
          </span>
          <span
            className={cn(
              'rounded-full px-2.5 py-0.5 text-[11px] font-bold',
              isUp ? 'bg-[var(--money-in-soft)] text-[var(--money-in)]' : 'bg-[var(--money-out-soft)] text-[var(--money-out)]'
            )}
          >
            {isUp ? `${Math.max(0, savedPct)}% saved` : `${Math.max(0, spentPct - 100)}% over`}
          </span>
        </div>
        <div className="tabular-nums text-3xl font-extrabold tracking-tight text-ink">
          <Amount value={Math.abs(net)} currency={currency} tone={isUp ? 'plain' : 'loss'} />
        </div>
        <div className="space-y-1.5 pt-1">
          <div className="flex items-center justify-between text-xs text-muted">
            <span>Spent of what came in</span>
            <span className={cn('font-bold tabular-nums', spentPct > 100 ? 'text-[var(--money-out)]' : 'text-ink')}>
              {spentPct}%
            </span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-line/70">
            <div
              className={cn('h-full rounded-full', spentPct > 100 ? 'bg-[var(--money-out)]' : 'bg-[var(--money-in)]')}
              style={{ width: `${Math.min(100, Math.max(spentPct > 0 ? 4 : 0, spentPct))}%` }}
            />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-[18px] border border-line p-4">
          <div className="flex items-center justify-between gap-1 text-xs text-muted">
            <span>Money in</span>
            {incomeChange && (
              <span className={cn('font-bold tabular-nums', incomeChange.startsWith('+') ? 'text-[var(--money-in)]' : 'text-[var(--money-out)]')}>
                {incomeChange}
              </span>
            )}
          </div>
          <div className="mt-1 text-lg font-extrabold tabular-nums text-ink">
            <Amount value={income} currency={currency} />
          </div>
        </div>
        <div className="rounded-[18px] border border-line p-4">
          <div className="flex items-center justify-between gap-1 text-xs text-muted">
            <span>Money out</span>
            {expenseChange && (
              <span className={cn('font-bold tabular-nums', expenseChange.startsWith('-') ? 'text-[var(--money-in)]' : 'text-[var(--money-out)]')}>
                {expenseChange}
              </span>
            )}
          </div>
          <div className="mt-1 text-lg font-extrabold tabular-nums text-ink">
            <Amount value={expenses} currency={currency} />
          </div>
        </div>
      </div>

      {buckets.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-muted">By stretch</h3>
          <ul className="divide-y divide-line overflow-hidden rounded-[18px] border border-line">
            {buckets.map(b => {
              const bIn = b['Money in'] ?? 0;
              const bOut = b['Money out'] ?? 0;
              const bNet = bIn - bOut;
              return (
                <li key={b.name} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                  <span className="font-bold text-ink">{b.name}</span>
                  <span className="flex items-center gap-3 tabular-nums">
                    <span className="text-muted">
                      In <Amount value={bIn} currency={currency} />
                    </span>
                    <span className="text-muted">
                      Out <Amount value={bOut} currency={currency} />
                    </span>
                    <span className={cn('min-w-[64px] text-right font-bold', bNet >= 0 ? 'text-[var(--money-in)]' : 'text-[var(--money-out)]')}>
                      <Amount value={bNet} currency={currency} tone="flow" />
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <button
        type="button"
        onClick={onOpenTransactions}
        className="w-full cursor-pointer rounded-full bg-ink py-2.5 text-center text-xs font-bold text-surface transition-opacity hover:opacity-90"
      >
        Open Transactions Ledger
      </button>
    </div>
  );
};

export interface TopMerchantsInspectorProps {
  transactions: Transaction[];
  currency: Currency;
  eurToDisplay: (eur: number) => number;
  onOpenTransactions: () => void;
}

/** Right-sidebar Inspector for Spending #3 · Top merchants. */
export const TopMerchantsInspector: React.FC<TopMerchantsInspectorProps> = ({
  transactions,
  currency,
  eurToDisplay,
  onOpenTransactions,
}) => {
  const [sortBy, setSortBy] = useState<'total' | 'visits'>('total');

  const { merchants, totalSpend, topThreePercent } = useMemo(
    () => computeTopMerchants(transactions, eurToDisplay, true),
    [transactions, eurToDisplay]
  );

  const ranked = useMemo(() => {
    const copy = [...merchants];
    if (sortBy === 'visits') copy.sort((a, b) => b.visits - a.visits || b.total - a.total);
    return copy.slice(0, 15);
  }, [merchants, sortBy]);

  if (merchants.length === 0) {
    return (
      <p className="rounded-[18px] border border-line bg-inset/40 p-4 text-xs text-muted">
        No merchant spending found for this period yet.
      </p>
    );
  }

  return (
    <div className="space-y-5">
      <div className="space-y-3 rounded-[22px] border border-line bg-inset/50 p-5">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="font-bold uppercase tracking-wider text-muted">Top 3 concentration</span>
          <span className="font-bold text-ink">{merchants.length} merchants</span>
        </div>
        <div className="flex items-baseline gap-2.5">
          <span className="tabular-nums text-3xl font-extrabold tracking-tight text-ink">
            {Math.round(topThreePercent)}%
          </span>
          <span className="text-xs font-semibold text-muted">
            of <Amount value={totalSpend} currency={currency} className="text-ink" /> total
          </span>
        </div>
      </div>

      <div className="inline-flex rounded-full bg-inset p-1">
        {([
          { id: 'total' as const, label: 'Total spend' },
          { id: 'visits' as const, label: 'Most visits' },
        ]).map(opt => (
          <button
            key={opt.id}
            type="button"
            onClick={() => setSortBy(opt.id)}
            className={cn(
              'cursor-pointer rounded-full px-3 py-1 text-xs font-bold transition-colors',
              sortBy === opt.id ? 'bg-ink text-surface' : 'text-muted hover:text-ink'
            )}
          >
            {opt.label}
          </button>
        ))}
      </div>

      <ul className="divide-y divide-line overflow-hidden rounded-[20px] border border-line">
        {ranked.map(m => (
          <li key={m.name} className="space-y-1.5 px-4 py-3 text-xs">
            <div className="flex items-center justify-between gap-2.5">
              <span className="flex min-w-0 items-center gap-2.5">
                <MerchantLogo merchant={m.name} size={26} />
                <span className="min-w-0">
                  <span className="block truncate font-bold text-ink">{m.name}</span>
                  <span className="block text-[11px] text-muted tabular-nums">
                    {m.visits} {m.visits === 1 ? 'visit' : 'visits'} · avg <Amount value={m.avgTicket} currency={currency} />
                  </span>
                </span>
              </span>
              <span className="shrink-0 text-right tabular-nums">
                <span className="block font-bold text-ink">
                  <Amount value={m.total} currency={currency} />
                </span>
                <span className="block text-[11px] text-muted">{Math.round(m.share * 100)}%</span>
              </span>
            </div>
            <div className="h-1 overflow-hidden rounded-full bg-inset">
              <div
                className="h-full rounded-full"
                style={{ width: `${Math.max(4, m.share * 100)}%`, backgroundColor: m.color }}
              />
            </div>
          </li>
        ))}
      </ul>

      <button
        type="button"
        onClick={onOpenTransactions}
        className="w-full cursor-pointer rounded-full bg-ink py-2.5 text-center text-xs font-bold text-surface transition-opacity hover:opacity-90"
      >
        Open Transactions Ledger
      </button>
    </div>
  );
};

export interface SpendingCalendarInspectorProps {
  transactions: Transaction[];
  currency: Currency;
  eurToDisplay: (eur: number) => number;
  onDayClick?: (date: string) => void;
  onOpenTransactions: () => void;
}

const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Right-sidebar Inspector for Spending #4 · Spending calendar. */
export const SpendingCalendarInspector: React.FC<SpendingCalendarInspectorProps> = ({
  transactions,
  currency,
  eurToDisplay,
  onDayClick,
  onOpenTransactions,
}) => {
  const { stats, weekdays, peakDays } = useMemo(() => {
    const map = computeDaySpendMap(transactions, eurToDisplay);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const start = addDays(today, -364);
    const computed = heatStats(map, start, today);

    const wdTotals = [0, 0, 0, 0, 0, 0, 0];
    const wdCounts = [0, 0, 0, 0, 0, 0, 0];
    for (let i = 0; i <= 364; i++) {
      const d = addDays(start, i);
      const wd = (d.getDay() + 6) % 7;
      wdCounts[wd] += 1;
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const day = map.get(iso);
      if (day) wdTotals[wd] += day.out;
    }
    const weekdayRows = WEEKDAY_LABELS.map((label, i) => ({
      label,
      avg: wdCounts[i] > 0 ? wdTotals[i] / wdCounts[i] : 0,
    }));

    const top = Array.from(map.entries())
      .filter(([, v]) => v.out > 0)
      .sort((a, b) => b[1].out - a[1].out)
      .slice(0, 5)
      .map(([date, v]) => ({ date, out: v.out, count: v.count }));

    return { stats: computed, weekdays: weekdayRows, peakDays: top };
  }, [transactions, eurToDisplay]);

  const maxWdAvg = Math.max(1, ...weekdays.map(w => w.avg));

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-3 gap-2.5">
        <div className="rounded-[18px] border border-line bg-inset/50 p-3.5">
          <div className="text-[11px] font-bold text-muted">No-spend</div>
          <div className="mt-1 text-lg font-extrabold tabular-nums text-ink">{stats.quiet}</div>
          <div className="text-[11px] text-muted">of {stats.days}d</div>
        </div>
        <div className="rounded-[18px] border border-line bg-inset/50 p-3.5">
          <div className="text-[11px] font-bold text-muted">Best streak</div>
          <div className="mt-1 text-lg font-extrabold tabular-nums text-[var(--money-in)]">{stats.longestStreak}d</div>
          <div className="text-[11px] text-muted">quiet run</div>
        </div>
        <div className="rounded-[18px] border border-line bg-inset/50 p-3.5">
          <div className="text-[11px] font-bold text-muted">Daily avg</div>
          <div className="mt-1 truncate text-lg font-extrabold tabular-nums text-ink">
            <Amount value={stats.average} currency={currency} />
          </div>
          <div className="text-[11px] text-muted">last 52w</div>
        </div>
      </div>

      {/* By weekday */}
      <div className="space-y-2.5">
        <h3 className="text-xs font-bold uppercase tracking-wider text-muted">Average by weekday</h3>
        <div className="space-y-2 rounded-[20px] border border-line p-4">
          {weekdays.map(w => (
            <div key={w.label} className="grid grid-cols-[34px_1fr_auto] items-center gap-3 text-xs">
              <span className="font-bold text-muted">{w.label}</span>
              <span className="h-2 overflow-hidden rounded-full bg-inset">
                <span
                  className="block h-full rounded-full"
                  style={{
                    width: `${Math.max(4, (w.avg / maxWdAvg) * 100)}%`,
                    backgroundColor: w.avg >= maxWdAvg * 0.9 ? 'var(--money-out)' : 'var(--chart-1)',
                  }}
                />
              </span>
              <span className="min-w-[60px] text-right font-bold tabular-nums text-ink">
                <Amount value={w.avg} currency={currency} />
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Peak spend days */}
      {peakDays.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-muted">Busiest spend days</h3>
          <ul className="divide-y divide-line overflow-hidden rounded-[20px] border border-line">
            {peakDays.map(d => (
              <li key={d.date}>
                <button
                  type="button"
                  onClick={() => onDayClick?.(d.date)}
                  className="flex w-full cursor-pointer items-center justify-between gap-2 px-4 py-2.5 text-left text-xs transition-colors hover:bg-inset"
                >
                  <span>
                    <span className="font-bold text-ink">
                      {parseLocalDate(d.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                    </span>
                    <span className="ml-2 text-[11px] text-muted">
                      {d.count} {d.count === 1 ? 'tx' : 'txs'}
                    </span>
                  </span>
                  <span className="font-bold tabular-nums text-ink">
                    <Amount value={d.out} currency={currency} />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <button
        type="button"
        onClick={onOpenTransactions}
        className="w-full cursor-pointer rounded-full bg-ink py-2.5 text-center text-xs font-bold text-surface transition-opacity hover:opacity-90"
      >
        Open Transactions Ledger
      </button>
    </div>
  );
};

export interface SpendingCategoriesInspectorProps {
  selectedAccountIds: string[];
  budgets: Budget[];
  transactions: Transaction[];
  expenseCategories: Category[];
  accounts: Account[];
  duration: Duration;
  currency: Currency;
  onCategoryClick?: (categoryName: string) => void;
  onBudgetClick?: () => void;
  onOpenTransactions: () => void;
}

/** Right-sidebar Inspector for Spending #5 · Spending by category. */
export const SpendingCategoriesInspector: React.FC<SpendingCategoriesInspectorProps> = ({
  selectedAccountIds,
  budgets,
  transactions,
  expenseCategories,
  accounts,
  duration,
  currency,
  onCategoryClick,
  onBudgetClick,
  onOpenTransactions,
}) => {
  const [filter, setFilter] = useState<'all' | 'over' | 'budgeted' | 'unbudgeted'>('all');

  const model = useMemo(
    () =>
      computeCategoryBudgetModel({
        selectedAccountIds,
        budgets,
        transactions,
        expenseCategories,
        accounts,
        duration,
        isDark: true,
      }),
    [selectedAccountIds, budgets, transactions, expenseCategories, accounts, duration]
  );

  const filtered = useMemo(() => {
    if (filter === 'over') return model.rows.filter(r => r.limit !== undefined && r.limit > 0 && r.spent >= r.limit);
    if (filter === 'budgeted') return model.rows.filter(r => r.limit !== undefined && r.limit > 0);
    if (filter === 'unbudgeted') return model.rows.filter(r => !r.limit || r.limit <= 0);
    return model.rows;
  }, [model.rows, filter]);

  const maxVal = Math.max(1, ...model.rows.map(r => Math.max(r.spent, r.usual ?? 0)));

  return (
    <div className="space-y-5">
      <div className="space-y-3 rounded-[22px] border border-line bg-inset/50 p-5">
        <div className="flex items-center justify-between text-xs">
          <span className="font-bold uppercase tracking-wider text-muted">Total spent</span>
          {model.pace !== undefined && (
            <span className="font-bold text-muted">{Math.round(model.pace * 100)}% through month</span>
          )}
        </div>
        <div className="tabular-nums text-3xl font-extrabold tracking-tight text-ink">
          <Amount value={model.total} currency={currency} />
        </div>
        {model.totalBudgeted > 0 && (
          <div className="flex items-center gap-3 border-t border-line pt-3 text-xs">
            <span className="text-muted">
              Budgeted <strong className="text-ink"><Amount value={model.totalBudgeted} currency={currency} /></strong>
            </span>
            {model.overCount > 0 && (
              <span className="rounded-full bg-[var(--money-out-soft)] px-2 py-0.5 text-[11px] font-bold text-[var(--money-out)]">
                {model.overCount} over
              </span>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-wrap gap-1 rounded-full bg-inset p-1">
        {([
          { id: 'all' as const, label: `All ${model.rows.length}` },
          ...(model.overCount > 0 ? [{ id: 'over' as const, label: `Over ${model.overCount}` }] : []),
          { id: 'budgeted' as const, label: 'Budgeted' },
          { id: 'unbudgeted' as const, label: 'Unbudgeted' },
        ]).map(opt => (
          <button
            key={opt.id}
            type="button"
            onClick={() => setFilter(opt.id)}
            className={cn(
              'cursor-pointer rounded-full px-3 py-1 text-xs font-bold transition-colors',
              filter === opt.id ? 'bg-ink text-surface' : 'text-muted hover:text-ink'
            )}
          >
            {opt.label}
          </button>
        ))}
      </div>

      <ul className="space-y-2">
        {filtered.map(row => {
          const hasBudget = row.limit !== undefined && row.limit > 0;
          const ratio = hasBudget ? row.spent / row.limit! : 0;
          const isOver = hasBudget && ratio >= 1;
          const isWatch = hasBudget && !isOver && (ratio >= 0.8 || (model.pace !== undefined && ratio > model.pace + 0.1));
          const fill = isOver ? 'var(--money-out)' : isWatch ? 'var(--amber)' : row.color;
          const barPct = hasBudget ? Math.min(100, ratio * 100) : (row.spent / maxVal) * 100;
          const share = model.total > 0 ? (row.spent / model.total) * 100 : 0;
          return (
            <li key={row.name}>
              <button
                type="button"
                onClick={() => onCategoryClick?.(row.name)}
                className="w-full cursor-pointer space-y-1.5 rounded-[16px] border border-line p-3 text-left transition-colors hover:bg-inset"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="flex min-w-0 items-center gap-2 text-ink">
                    <EntityGlyph icon={row.icon} label={row.name} color={fill} size={15} />
                    <span className="truncate font-bold">{row.name}</span>
                  </span>
                  <span className="shrink-0 font-bold tabular-nums text-ink">
                    <Amount value={row.spent} currency={currency} />
                    {hasBudget ? (
                      <span className="ml-1 text-[11px] font-medium text-muted">
                        / <Amount value={row.limit!} currency={currency} />
                      </span>
                    ) : (
                      <span className="ml-1.5 text-[11px] text-muted">{share.toFixed(1)}%</span>
                    )}
                  </span>
                </div>
                <div className="relative h-1.5 rounded-full bg-inset">
                  <div className="h-full overflow-hidden rounded-full">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${Math.max(barPct, barPct > 0 ? 3 : 0)}%`, backgroundColor: fill }}
                    />
                  </div>
                  {hasBudget && model.pace !== undefined && (
                    <span
                      aria-hidden="true"
                      className="absolute -top-0.5 -bottom-0.5 w-0.5 rounded-full bg-ink/70"
                      style={{ left: `${Math.min(100, Math.max(0, model.pace * 100))}%` }}
                    />
                  )}
                  {!hasBudget && row.usual !== undefined && row.usual > 0 && (
                    <span
                      aria-hidden="true"
                      className="absolute -top-0.5 -bottom-0.5 w-0.5 rounded-full bg-ink/50"
                      style={{ left: `${Math.min(100, Math.max(0, (row.usual / maxVal) * 100))}%` }}
                    />
                  )}
                </div>
                {hasBudget ? (
                  <div className="text-[11px] text-muted">
                    {isOver ? 'Over budget' : isWatch ? 'Ahead of pace' : 'On pace'}
                  </div>
                ) : (
                  row.usual !== undefined && row.usual > 0 && (
                    <div className="text-[11px] text-muted tabular-nums">
                      Usual <Amount value={row.usual} currency={currency} />
                    </div>
                  )
                )}
              </button>
            </li>
          );
        })}
      </ul>

      <div className="grid grid-cols-2 gap-2.5">
        {onBudgetClick && (
          <button
            type="button"
            onClick={onBudgetClick}
            className="cursor-pointer rounded-full border border-line py-2.5 text-center text-xs font-bold text-ink transition-colors hover:bg-inset"
          >
            Open Budgets
          </button>
        )}
        <button
          type="button"
          onClick={onOpenTransactions}
          className={cn(
            'cursor-pointer rounded-full bg-ink py-2.5 text-center text-xs font-bold text-surface transition-opacity hover:opacity-90',
            !onBudgetClick && 'col-span-2'
          )}
        >
          Open Ledger
        </button>
      </div>
    </div>
  );
};

export interface CashflowSankeyInspectorProps {
  transactions: Transaction[];
  incomeCategories: Category[];
  expenseCategories: Category[];
  currency: Currency;
  onOpenTransactions: () => void;
}

/** Right-sidebar Inspector for Spending #6 · Cashflow Sankey. */
export const CashflowSankeyInspector: React.FC<CashflowSankeyInspectorProps> = ({
  transactions,
  incomeCategories,
  expenseCategories,
  currency,
  onOpenTransactions,
}) => {
  const model = useMemo(
    () =>
      computeCashflowSankeyModel({
        transactions,
        incomeCategories,
        expenseCategories,
        viewMode: 'category',
      }),
    [transactions, incomeCategories, expenseCategories]
  );

  const savingsRate =
    model.totalIncome > 0 ? Math.round(((model.totalIncome - model.totalExpense) / model.totalIncome) * 100) : 0;

  return (
    <div className="space-y-5">
      <div className="space-y-3 rounded-[22px] border border-line bg-inset/50 p-5">
        <div className="flex items-center justify-between text-xs">
          <span className="font-bold uppercase tracking-wider text-muted">Flow summary</span>
          <span
            className={cn(
              'rounded-full px-2.5 py-0.5 text-[11px] font-bold',
              savingsRate >= 0 ? 'bg-[var(--money-in-soft)] text-[var(--money-in)]' : 'bg-[var(--money-out-soft)] text-[var(--money-out)]'
            )}
          >
            {savingsRate >= 0 ? `${savingsRate}% saved` : `${Math.abs(savingsRate)}% deficit`}
          </span>
        </div>
        <dl className="grid grid-cols-3 gap-2.5 text-xs">
          <div>
            <dt className="text-muted">In</dt>
            <dd className="mt-0.5 text-sm font-extrabold tabular-nums text-[var(--money-in)]">
              <Amount value={model.totalIncome} currency={currency} />
            </dd>
          </div>
          <div>
            <dt className="text-muted">Out</dt>
            <dd className="mt-0.5 text-sm font-extrabold tabular-nums text-[var(--money-out)]">
              <Amount value={model.totalExpense} currency={currency} />
            </dd>
          </div>
          <div>
            <dt className="text-muted">{model.netSurplus > 0 ? 'Left over' : 'Drawdown'}</dt>
            <dd className="mt-0.5 text-sm font-extrabold tabular-nums text-ink">
              <Amount value={model.netSurplus > 0 ? model.netSurplus : model.capitalDrawdown} currency={currency} />
            </dd>
          </div>
        </dl>
      </div>

      {model.incomeBreakdown.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-muted">Income sources</h3>
          <ul className="divide-y divide-line overflow-hidden rounded-[18px] border border-line">
            {model.incomeBreakdown.map(item => (
              <li key={item.name} className="flex items-center justify-between gap-2 px-4 py-2.5 text-xs">
                <span className="flex min-w-0 items-center gap-2">
                  <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: item.color }} />
                  <span className="truncate font-bold text-ink">{item.name}</span>
                  <span className="text-[11px] text-muted">{Math.round(item.share * 100)}%</span>
                </span>
                <span className="shrink-0 font-bold tabular-nums text-[var(--money-in)]">
                  <Amount value={item.amount} currency={currency} />
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {model.expenseBreakdown.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-muted">Outflow destinations</h3>
          <ul className="space-y-2 rounded-[18px] border border-line p-4">
            {model.expenseBreakdown.map(item => (
              <li key={item.name} className="space-y-1 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-bold text-ink">{item.name}</span>
                  <span className="shrink-0 font-bold tabular-nums text-ink">
                    <Amount value={item.amount} currency={currency} />
                    <span className="ml-1.5 text-[11px] font-medium text-muted">{Math.round(item.share * 100)}%</span>
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-inset">
                  <div
                    className="h-full rounded-full"
                    style={{ width: `${Math.max(3, item.share * 100)}%`, backgroundColor: item.color }}
                  />
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      <button
        type="button"
        onClick={onOpenTransactions}
        className="w-full cursor-pointer rounded-full bg-ink py-2.5 text-center text-xs font-bold text-surface transition-opacity hover:opacity-90"
      >
        Open Transactions Ledger
      </button>
    </div>
  );
};

export interface TransactionMapInspectorProps {
  transactions: Transaction[];
  currency: Currency;
  eurToDisplay: (eur: number) => number;
  onOpenTransactions: () => void;
}

/** Right-sidebar Inspector for Spending #7 · Spending map. */
export const TransactionMapInspector: React.FC<TransactionMapInspectorProps> = ({
  transactions,
  currency,
  eurToDisplay,
  onOpenTransactions,
}) => {
  const [sortBy, setSortBy] = useState<'count' | 'total'>('total');

  const locations = useMemo(() => {
    const grouped = groupMapLocations(transactions, eurToDisplay);
    if (sortBy === 'total') return [...grouped].sort((a, b) => Math.abs(b.total) - Math.abs(a.total));
    return grouped;
  }, [transactions, eurToDisplay, sortBy]);

  const totalTx = locations.reduce((sum, l) => sum + l.count, 0);

  if (locations.length === 0) {
    return (
      <p className="rounded-[18px] border border-line bg-inset/40 p-4 text-xs text-muted">
        No transactions with location coordinates in this period yet.
      </p>
    );
  }

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 rounded-[22px] border border-line bg-inset/50 p-5">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-wider text-muted">Places</div>
          <div className="mt-1 text-2xl font-extrabold tabular-nums text-ink">{locations.length}</div>
        </div>
        <div>
          <div className="text-[11px] font-bold uppercase tracking-wider text-muted">Mapped txs</div>
          <div className="mt-1 text-2xl font-extrabold tabular-nums text-ink">{totalTx}</div>
        </div>
      </div>

      <div className="inline-flex rounded-full bg-inset p-1">
        {([
          { id: 'total' as const, label: 'Highest spend' },
          { id: 'count' as const, label: 'Most visits' },
        ]).map(opt => (
          <button
            key={opt.id}
            type="button"
            onClick={() => setSortBy(opt.id)}
            className={cn(
              'cursor-pointer rounded-full px-3 py-1 text-xs font-bold transition-colors',
              sortBy === opt.id ? 'bg-ink text-surface' : 'text-muted hover:text-ink'
            )}
          >
            {opt.label}
          </button>
        ))}
      </div>

      <ul className="divide-y divide-line overflow-hidden rounded-[20px] border border-line">
        {locations.map(loc => (
          <li key={loc.id} className="flex items-center justify-between gap-2.5 px-4 py-3 text-xs">
            <span className="flex min-w-0 items-center gap-2.5">
              <span aria-hidden="true" className="text-base">{loc.flagEmoji}</span>
              <span className="min-w-0">
                <span className="block truncate font-bold text-ink">{loc.label}</span>
                <span className="block truncate text-[11px] text-muted">
                  {[loc.city, loc.country].filter(Boolean).join(', ')} · {loc.count} {loc.count === 1 ? 'tx' : 'txs'}
                </span>
              </span>
            </span>
            <span className="shrink-0 font-bold tabular-nums text-ink">
              <Amount value={loc.total} currency={currency} tone="flow" />
            </span>
          </li>
        ))}
      </ul>

      <button
        type="button"
        onClick={onOpenTransactions}
        className="w-full cursor-pointer rounded-full bg-ink py-2.5 text-center text-xs font-bold text-surface transition-opacity hover:opacity-90"
      >
        Open Transactions Ledger
      </button>
    </div>
  );
};
