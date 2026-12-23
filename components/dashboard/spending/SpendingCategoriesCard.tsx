import React, { useMemo } from 'react';
import type { Account, Budget, Category, CategorySpending, Currency, Duration, Transaction } from '../../../types';
import { convertToMain, getDateRange, getMainCurrency, parseLocalDate, toLocalISOString } from '../../../utils';
import { addDays } from '../../../utils/scheduleModel';
import { budgetAccountIds, spendByCategory } from '../../../utils/budgetModel';
import { monthsInPeriod } from '../../../utils/reportsModel';
import { useIsDark } from '../../../hooks/useIsDark';
import { PieCenter, PieChart, PieTicks, type PieData } from '../../../src/components/charts';
import { EntityGlyph } from '../../EntityIcon';
import { Amount } from '../../ui/Money';
import Icon from '../../ui/Icon';
import { useWidgetBox } from '../../ui/WidgetGrid';
import { cn } from '../../../lib/utils';
import { LIGHT_APPLE_SURFACE } from '../overview/overviewTheme';

export interface CategoryBudgetRow {
  name: string;
  color: string;
  icon?: string;
  spent: number;
  limit?: number;
  usual?: number;
}

const USUAL_MONTHS = 6;
const MIN_HISTORY_DAYS = 45;
const SLICE_COLORS_DARK = ['#FB7185', '#FBBF24', '#38BDF8', '#A78BFA', '#34D399'];
const SLICE_COLORS_LIGHT = ['#E11D48', '#D97706', '#0284C7', '#7C3AED', '#059669'];

export function computeCategoryBudgetModel(params: {
  selectedAccountIds: string[];
  budgets: Budget[];
  transactions: Transaction[];
  expenseCategories: Category[];
  accounts: Account[];
  duration: Duration;
  isDark?: boolean;
}) {
  const { selectedAccountIds, budgets, transactions, expenseCategories, accounts, duration, isDark = true } = params;

  const pace =
    duration === 'MTD'
      ? new Date().getDate() / new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0).getDate()
      : undefined;

  const { start, end } = getDateRange(duration, transactions);
  const range = { from: toLocalISOString(start), to: toLocalISOString(end) };
  const countedAccountIds = budgetAccountIds(accounts.filter(account => selectedAccountIds.includes(account.id)));
  const spentByName = spendByCategory(transactions, range, {
    accountIds: countedAccountIds,
    categories: expenseCategories,
    convert: convertToMain,
  });

  const topLevel = new Map(expenseCategories.filter(category => !category.parentId).map(category => [category.name, category]));
  const data: CategorySpending[] = [...spentByName.entries()]
    .filter(([, value]) => value > 0.004)
    .map(([name, value]) => ({
      name,
      value,
      color: topLevel.get(name)?.color || (isDark ? '#38BDF8' : '#0284C7'),
      icon: topLevel.get(name)?.icon,
    }))
    .sort((a, b) => b.value - a.value);

  const months = duration === 'MTD' ? 1 : Math.max(1, monthsInPeriod(range.from, range.to));
  const budgetByName = new Map(
    budgets.map(budget => [
      budget.categoryName,
      {
        spent: spentByName.get(budget.categoryName) || 0,
        limit: convertToMain(budget.amount, budget.currency) * months,
      },
    ])
  );

  const usualByName = new Map<string, number>();
  if (transactions.length > 0) {
    const earliest = transactions.reduce((min, tx) => (tx.date < min ? tx.date : min), transactions[0].date.slice(0, 10)).slice(0, 10);
    const windowStart = new Date(start.getFullYear(), start.getMonth() - USUAL_MONTHS, start.getDate());
    const from = toLocalISOString(windowStart) > earliest ? toLocalISOString(windowStart) : earliest;
    const to = toLocalISOString(addDays(start, -1));
    const windowDays = Math.round((parseLocalDate(to).getTime() - parseLocalDate(from).getTime()) / 86_400_000) + 1;
    if (windowDays >= MIN_HISTORY_DAYS) {
      const periodDays = Math.max(1, Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1);
      const history = spendByCategory(transactions, { from, to }, {
        accountIds: budgetAccountIds(accounts),
        categories: expenseCategories,
        convert: convertToMain,
      });
      history.forEach((total, name) => usualByName.set(name, (total / windowDays) * periodDays));
    }
  }

  const named = new Set(data.map(item => item.name));
  const fromSpending: CategoryBudgetRow[] = data.map(item => {
    const budget = budgetByName.get(item.name);
    return {
      name: item.name,
      color: item.color || (isDark ? '#38BDF8' : '#0284C7'),
      icon: item.icon,
      spent: budget ? budget.spent : item.value,
      limit: budget?.limit,
      usual: budget ? undefined : usualByName.get(item.name),
    };
  });
  const unspent: CategoryBudgetRow[] = Array.from(budgetByName.entries())
    .filter(([name]) => !named.has(name))
    .map(([name, budget]) => ({
      name,
      color: topLevel.get(name)?.color || (isDark ? '#34D399' : '#059669'),
      icon: topLevel.get(name)?.icon,
      spent: budget.spent,
      limit: budget.limit,
    }));

  const rows = [...fromSpending, ...unspent];
  const total = data.reduce((sum, item) => sum + item.value, 0);
  const totalBudgeted = rows.reduce((sum, r) => sum + (r.limit ?? 0), 0);
  const overCount = rows.filter(r => r.limit !== undefined && r.limit > 0 && r.spent / r.limit >= 1).length;
  const watchCount = rows.filter(
    r =>
      r.limit !== undefined &&
      r.limit > 0 &&
      r.spent / r.limit < 1 &&
      (r.spent / r.limit >= 0.8 || (pace !== undefined && r.spent / r.limit > pace + 0.1))
  ).length;

  const palette = isDark ? SLICE_COLORS_DARK : SLICE_COLORS_LIGHT;
  const topSlices = data.slice(0, 5).map((item, idx) => ({
    label: item.name,
    value: item.value,
    color: palette[idx % palette.length],
  }));
  const rest = data.slice(5).reduce((sum, item) => sum + item.value, 0);
  const slices: PieData[] =
    rest > 0 ? [...topSlices, { label: 'Other', value: rest, color: isDark ? 'rgba(255,255,255,0.22)' : 'rgba(15,23,42,0.16)' }] : topSlices;

  return { rows, data, total, totalBudgeted, overCount, watchCount, pace, slices };
}

export interface SpendingCategoriesCardProps {
  selectedAccountIds: string[];
  budgets: Budget[];
  transactions: Transaction[];
  expenseCategories: Category[];
  accounts: Account[];
  duration: Duration;
  currency?: Currency;
  onCategoryClick: (categoryName: string) => void;
  onBudgetClick?: () => void;
  onInspect: () => void;
  size?: 's' | 'm' | 'l';
}

/** Redesigned Spending #5 · Spending by category (Concept A · Bklit Tick-Donut + Pace Capsules). */
export const SpendingCategoriesCard: React.FC<SpendingCategoriesCardProps> = ({
  selectedAccountIds,
  budgets,
  transactions,
  expenseCategories,
  accounts,
  duration,
  currency = getMainCurrency(),
  onCategoryClick,
  onInspect,
}) => {
  const isDark = useIsDark();
  const box = useWidgetBox();

  const model = useMemo(
    () =>
      computeCategoryBudgetModel({
        selectedAccountIds,
        budgets,
        transactions,
        expenseCategories,
        accounts,
        duration,
        isDark,
      }),
    [selectedAccountIds, budgets, transactions, expenseCategories, accounts, duration, isDark]
  );

  const surfaceStyle: React.CSSProperties = isDark
    ? {
        backgroundColor: '#09090B',
        border: '1px solid rgba(255,255,255,0.09)',
        boxShadow: '0 22px 44px -20px rgba(0,0,0,0.78), inset 0 1px 0 rgba(255,255,255,0.11)',
      }
    : LIGHT_APPLE_SURFACE;

  const hasBudgets = model.totalBudgeted > 0;
  const showDonut = box.width === 0 || (box.width >= 480 && (box.height === 0 || box.height >= 210));
  const availH = box.height > 0 ? Math.max(120, box.height - 108) : 196;
  const maxRows = Math.max(3, Math.min(model.rows.length, Math.floor(availH / 46)));
  const visible = model.rows.slice(0, maxRows);
  const hidden = Math.max(0, model.rows.length - visible.length);
  const maxVal = Math.max(1, ...model.rows.map(r => Math.max(r.spent, r.usual ?? 0)));

  return (
    <section
      aria-label="Spending by category."
      className={cn(
        'group relative flex h-full w-full flex-col justify-between overflow-hidden rounded-[30px] p-5 text-left transition-transform duration-300 ease-out hover:-translate-y-0.5 active:scale-[0.995] motion-reduce:transition-none motion-reduce:transform-none sm:p-6',
        isDark ? 'di-dark text-white' : 'di-light text-[#111315]'
      )}
      style={surfaceStyle}
    >
      <button
        type="button"
        onClick={onInspect}
        aria-label="Spending by category. Open category budgets inspector."
        className={cn(
          'absolute inset-0 z-0 cursor-pointer rounded-[30px] focus-visible:outline-2 focus-visible:outline-offset-[-2px]',
          isDark ? 'focus-visible:outline-emerald-400' : 'focus-visible:outline-[#111315]'
        )}
      />

      {/* Top Header */}
      <div className="pointer-events-none relative z-10 flex w-full shrink-0 items-start justify-between gap-2">
        <div className="min-w-0">
          <div className={cn('text-[11px] font-bold uppercase tracking-[0.08em]', isDark ? 'text-white/60' : 'text-[#646A75]')}>
            Spending by category
          </div>
          {model.rows.length > 0 && (
            <div className="mt-0.5 whitespace-nowrap text-lg font-extrabold leading-tight tabular-nums">
              <Amount value={model.total} currency={currency} />
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {hasBudgets && (
            <span
              className={cn(
                'rounded-full px-2.5 py-0.5 text-[11px] font-bold',
                model.overCount > 0
                  ? isDark
                    ? 'bg-rose-500/22 text-rose-200'
                    : 'bg-[#FFE4E6] text-[#BE123C]'
                  : model.watchCount > 0
                    ? isDark
                      ? 'bg-amber-400/20 text-amber-200'
                      : 'bg-[#FEF3C7] text-[#92400E]'
                    : isDark
                      ? 'bg-emerald-400/18 text-emerald-200'
                      : 'bg-[#D1FAE5] text-[#047857]'
              )}
            >
              {model.overCount > 0
                ? `${model.overCount} over budget`
                : model.watchCount > 0
                  ? `${model.watchCount} watch`
                  : 'On pace'}
            </span>
          )}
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

      {model.rows.length === 0 ? (
        <div className="pointer-events-none relative z-10 my-auto py-4">
          <p className="text-base font-extrabold tracking-tight">No spending yet</p>
          <p className={cn('mt-1 text-xs', isDark ? 'text-white/60' : 'text-[#646A75]')}>
            Nothing went out in this period for the selected accounts.
          </p>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 items-center gap-5 pt-3">
          {/* Preserved Bklit Tick-Donut */}
          {showDonut && model.slices.length > 0 && (
            <div className="pointer-events-auto relative z-20 flex shrink-0 items-center justify-center" style={{ width: 172 }}>
              <PieChart data={model.slices} innerRadius={62} size={172}>
                <PieTicks hoverEffect="tick" />
                <PieCenter defaultLabel="Share" valueDisplay="percent" />
              </PieChart>
            </div>
          )}

          {/* Clean Budget Pace Rows */}
          <div className="relative z-20 flex min-h-0 min-w-0 flex-1 flex-col justify-center gap-2.5">
            {visible.map(row => {
              const hasBudget = row.limit !== undefined && row.limit > 0;
              const ratio = hasBudget ? row.spent / row.limit! : 0;
              const isOver = hasBudget && ratio >= 1;
              const isWatch = hasBudget && !isOver && (ratio >= 0.8 || (model.pace !== undefined && ratio > model.pace + 0.1));
              const fill = isOver
                ? isDark
                  ? '#FB7185'
                  : '#E11D48'
                : isWatch
                  ? isDark
                    ? '#FBBF24'
                    : '#D97706'
                  : row.color;
              const barPct = hasBudget ? Math.min(100, ratio * 100) : (row.spent / maxVal) * 100;
              const share = model.total > 0 ? (row.spent / model.total) * 100 : 0;

              return (
                <button
                  key={row.name}
                  type="button"
                  onClick={() => onCategoryClick(row.name)}
                  aria-label={`${row.name}, filter transactions`}
                  className={cn(
                    'w-full cursor-pointer space-y-1.5 rounded-xl px-2 py-1 text-left transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-[-1px]',
                    isDark ? 'hover:bg-white/[0.06] focus-visible:outline-white/80' : 'hover:bg-black/[0.04] focus-visible:outline-[#111315]'
                  )}
                >
                  <span className="flex items-center justify-between gap-2 text-xs">
                    <span className="flex min-w-0 items-center gap-2">
                      <EntityGlyph icon={row.icon} label={row.name} color={fill} size={15} />
                      <span className="truncate font-bold">{row.name}</span>
                    </span>
                    <span className="shrink-0 whitespace-nowrap font-bold tabular-nums">
                      <Amount value={row.spent} currency={currency} />
                      {hasBudget ? (
                        <span className={cn('ml-1 text-[11px] font-medium', isDark ? 'text-white/60' : 'text-[#575C66]')}>
                          / <Amount value={row.limit!} currency={currency} />
                        </span>
                      ) : (
                        <span className={cn('ml-1.5 text-[11px] font-semibold', isDark ? 'text-white/60' : 'text-[#575C66]')}>
                          {share.toFixed(0)}%
                        </span>
                      )}
                    </span>
                  </span>
                  <span className={cn('relative block h-1.5 rounded-full', isDark ? 'bg-white/[0.08]' : 'bg-black/[0.07]')}>
                    <span className="block h-full overflow-hidden rounded-full">
                      <span
                        className="block h-full rounded-full transition-all duration-300 motion-reduce:transition-none"
                        style={{ width: `${Math.max(barPct, barPct > 0 ? 3 : 0)}%`, backgroundColor: fill }}
                      />
                    </span>
                    {hasBudget && model.pace !== undefined && (
                      <span
                        aria-hidden="true"
                        className={cn(
                          'absolute -top-0.5 -bottom-0.5 w-0.5 rounded-full',
                          isDark ? 'bg-white/75' : 'bg-[#111315]/70'
                        )}
                        style={{ left: `${Math.min(100, Math.max(0, model.pace * 100))}%` }}
                      />
                    )}
                    {!hasBudget && row.usual !== undefined && row.usual > 0 && (
                      <span
                        aria-hidden="true"
                        className={cn(
                          'absolute -top-0.5 -bottom-0.5 w-0.5 rounded-full',
                          isDark ? 'bg-white/55' : 'bg-[#111315]/50'
                        )}
                        style={{ left: `${Math.min(100, Math.max(0, (row.usual / maxVal) * 100))}%` }}
                      />
                    )}
                  </span>
                </button>
              );
            })}

            {hidden > 0 && (
              <div className={cn('pointer-events-none px-2 text-right text-[11px] font-semibold', isDark ? 'text-white/60' : 'text-[#646A75]')}>
                +{hidden} more in Inspector
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
