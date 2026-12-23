import React, { useCallback, useMemo, useState } from 'react';
import { SankeyChart, SankeyLink, SankeyNode, SankeyTooltip } from '@/src/components/charts/sankey';
import type { Category, Currency, Transaction } from '../../../types';
import { convertToMain, formatCurrency, getMainCurrency } from '../../../utils';
import { useIsDark } from '../../../hooks/useIsDark';
import { Amount } from '../../ui/Money';
import Icon from '../../ui/Icon';
import { useWidgetBox } from '../../ui/WidgetGrid';
import { cn } from '../../../lib/utils';
import { LIGHT_APPLE_SURFACE } from '../overview/overviewTheme';

const OTHER_LABEL = 'Misc';
const MAX_SUBS_PER_CAT = 5;

const getCategoryColor = (name: string, categories: Category[]) => {
  const cat = categories.find(c => c.name === name);
  return cat?.color || 'var(--muted)';
};

export interface CashflowSummaryItem {
  name: string;
  amount: number;
  share: number;
  color: string;
}

export function computeCashflowSankeyModel(params: {
  transactions: Transaction[];
  incomeCategories: Category[];
  expenseCategories: Category[];
  includeTransfers?: boolean;
  viewMode: 'detailed' | 'category';
}) {
  const { transactions, incomeCategories, expenseCategories, includeTransfers = false, viewMode } = params;
  const COLOR_HUB = 'var(--chart-1)';
  const COLOR_SAVINGS = 'var(--money-in)';
  const COLOR_DEFICIT = 'var(--amber)';

  const nodes: { name: string; category?: 'source' | 'landing' | 'outcome'; color: string }[] = [];
  const links: { source: number; target: number; value: number }[] = [];
  const nodeColors: string[] = [];
  const isDetailed = viewMode === 'detailed';

  const addNode = (displayName: string, color: string, category: 'source' | 'landing' | 'outcome') => {
    const existingIndex = nodes.findIndex(n => n.name === displayName && n.category === category);
    if (existingIndex !== -1) return existingIndex;
    nodes.push({ name: displayName, category, color });
    nodeColors.push(color);
    return nodes.length - 1;
  };

  const addLink = (source: number, target: number, value: number) => {
    if (value < 0.01) return;
    links.push({ source, target, value: Number(value.toFixed(2)) });
  };

  let totalIncome = 0;
  let totalExpense = 0;
  const incMap = new Map<string, Map<string, number>>();
  const expMap = new Map<string, Map<string, number>>();

  transactions.forEach(tx => {
    if (tx.transferId && !includeTransfers) return;
    const amount = Math.abs(convertToMain(tx.amount, tx.currency));
    if (amount < 0.01) return;

    const isIncome = tx.type === 'income';
    const categories = isIncome ? incomeCategories : expenseCategories;
    const targetMap = isIncome ? incMap : expMap;

    let categoryName = tx.category;
    let parentName = '';

    const parentMatch = categories.find(c => c.subCategories.some(s => s.name === categoryName));
    if (parentMatch) {
      parentName = parentMatch.name;
    } else {
      const directMatch = categories.find(c => c.name === categoryName);
      parentName = directMatch ? directMatch.name : 'Uncategorized';
      categoryName = 'Direct';
    }

    if (isIncome) totalIncome += amount;
    else totalExpense += amount;

    if (!targetMap.has(parentName)) targetMap.set(parentName, new Map());
    const subMap = targetMap.get(parentName)!;
    subMap.set(categoryName, (subMap.get(categoryName) || 0) + amount);
  });

  const netSurplus = Math.max(0, totalIncome - totalExpense);
  const capitalDrawdown = Math.max(0, totalExpense - totalIncome);
  const flowVolume = Math.max(totalIncome, totalExpense);

  const hubIdx = addNode('Your money', COLOR_HUB, 'landing');

  const incomeBreakdown: CashflowSummaryItem[] = [];
  incMap.forEach((subs, parentName) => {
    const pColor = getCategoryColor(parentName, incomeCategories);
    const pNodeIdx = addNode(parentName, pColor, 'source');

    let pTotal = 0;
    const sortedSubs = Array.from(subs.entries()).sort((a, b) => b[1] - a[1]);
    const topSubs = sortedSubs.slice(0, MAX_SUBS_PER_CAT);
    const otherSubs = sortedSubs.slice(MAX_SUBS_PER_CAT);

    if (isDetailed) {
      topSubs.forEach(([subName, val]) => {
        const sNodeIdx = addNode(subName, pColor, 'source');
        addLink(sNodeIdx, pNodeIdx, val);
        pTotal += val;
      });
      if (otherSubs.length > 0) {
        const otherVal = otherSubs.reduce((s, [, v]) => s + v, 0);
        const sNodeIdx = addNode(`${parentName} (${OTHER_LABEL})`, pColor, 'source');
        addLink(sNodeIdx, pNodeIdx, otherVal);
        pTotal += otherVal;
      }
      addLink(pNodeIdx, hubIdx, pTotal);
    } else {
      pTotal = Array.from(subs.values()).reduce((sum, val) => sum + val, 0);
      addLink(pNodeIdx, hubIdx, pTotal);
    }
    incomeBreakdown.push({
      name: parentName,
      amount: pTotal,
      share: totalIncome > 0 ? pTotal / totalIncome : 0,
      color: pColor,
    });
  });
  incomeBreakdown.sort((a, b) => b.amount - a.amount);

  if (capitalDrawdown > 0) {
    const drawIdx = addNode('From savings', COLOR_DEFICIT, 'source');
    addLink(drawIdx, hubIdx, capitalDrawdown);
  }

  const expEntries = Array.from(expMap.entries())
    .map(([parentName, subs]) => ({
      parentName,
      subs,
      total: Array.from(subs.values()).reduce((sum, val) => sum + val, 0),
    }))
    .sort((a, b) => b.total - a.total);

  const expenseBreakdown: CashflowSummaryItem[] = expEntries.map(e => ({
    name: e.parentName,
    amount: e.total,
    share: totalExpense > 0 ? e.total / totalExpense : 0,
    color: getCategoryColor(e.parentName, expenseCategories),
  }));

  const shouldGroupSmall = !isDetailed && expEntries.length > 7 && totalExpense > 0;
  const majorExp = shouldGroupSmall
    ? expEntries.filter((item, idx) => idx < 6 || item.total / totalExpense >= 0.02)
    : expEntries;
  const minorExp = shouldGroupSmall
    ? expEntries.filter((item, idx) => idx >= 6 && item.total / totalExpense < 0.02)
    : [];

  majorExp.forEach(({ parentName, subs, total }) => {
    const pColor = getCategoryColor(parentName, expenseCategories);
    const pNodeIdx = addNode(parentName, pColor, 'outcome');

    let pTotal = 0;
    const sortedSubs = Array.from(subs.entries()).sort((a, b) => b[1] - a[1]);
    const topSubs = sortedSubs.slice(0, MAX_SUBS_PER_CAT);
    const otherSubs = sortedSubs.slice(MAX_SUBS_PER_CAT);

    if (isDetailed) {
      topSubs.forEach(([subName, val]) => {
        const sNodeIdx = addNode(subName, pColor, 'outcome');
        addLink(pNodeIdx, sNodeIdx, val);
        pTotal += val;
      });
      if (otherSubs.length > 0) {
        const otherVal = otherSubs.reduce((s, [, v]) => s + v, 0);
        const sNodeIdx = addNode(`${parentName} (${OTHER_LABEL})`, pColor, 'outcome');
        addLink(pNodeIdx, sNodeIdx, otherVal);
        pTotal += otherVal;
      }
      addLink(hubIdx, pNodeIdx, pTotal);
    } else {
      addLink(hubIdx, pNodeIdx, total);
    }
  });

  if (minorExp.length > 0) {
    const minorTotal = minorExp.reduce((sum, item) => sum + item.total, 0);
    const otherNodeIdx = addNode(`Other (${minorExp.length})`, 'var(--muted)', 'outcome');
    addLink(hubIdx, otherNodeIdx, minorTotal);
  }

  if (netSurplus > 0) {
    const surplusIdx = addNode('Left over', COLOR_SAVINGS, 'outcome');
    addLink(hubIdx, surplusIdx, netSurplus);
  }

  return {
    data: { nodes, links },
    nodeColors,
    totalFlow: flowVolume,
    totalIncome,
    totalExpense,
    netSurplus,
    capitalDrawdown,
    incomeBreakdown,
    expenseBreakdown,
  };
}

export interface CashflowSankeyCardProps {
  includeTransfers?: boolean;
  transactions: Transaction[];
  incomeCategories: Category[];
  expenseCategories: Category[];
  currency?: Currency;
  onInspect: () => void;
  size?: 's' | 'm' | 'l';
}

/** Redesigned Spending #6 · Cashflow Sankey (Preserved Bklit SankeyChart inside Concept A container). */
export const CashflowSankeyCard: React.FC<CashflowSankeyCardProps> = ({
  transactions,
  incomeCategories,
  expenseCategories,
  includeTransfers = false,
  currency = getMainCurrency(),
  onInspect,
}) => {
  const isDark = useIsDark();
  const box = useWidgetBox();
  const [viewMode, setViewMode] = useState<'category' | 'detailed'>('category');

  const model = useMemo(
    () =>
      computeCashflowSankeyModel({
        transactions,
        incomeCategories,
        expenseCategories,
        includeTransfers,
        viewMode,
      }),
    [transactions, incomeCategories, expenseCategories, includeTransfers, viewMode]
  );

  const getNodeColor = useCallback(
    (node: unknown, index: number) => model.nodeColors[index] || (node as { color?: string })?.color || 'var(--chart-1)',
    [model.nodeColors]
  );

  const sideMargin = box.width === 0 ? 132 : box.width < 480 ? 60 : box.width < 720 ? 96 : 132;
  const showSwitch = box.height === 0 || box.height >= 240;

  const surfaceStyle: React.CSSProperties = isDark
    ? {
        backgroundColor: '#09090B',
        border: '1px solid rgba(255,255,255,0.09)',
        boxShadow: '0 22px 44px -20px rgba(0,0,0,0.78), inset 0 1px 0 rgba(255,255,255,0.11)',
      }
    : LIGHT_APPLE_SURFACE;

  return (
    <section
      aria-label="Cash flow Sankey."
      className={cn(
        'group relative flex h-full min-h-[200px] w-full flex-col overflow-hidden rounded-[30px] p-5 text-left transition-transform duration-300 ease-out hover:-translate-y-0.5 active:scale-[0.995] motion-reduce:transition-none motion-reduce:transform-none sm:p-6',
        isDark ? 'di-dark text-white' : 'di-light text-[#111315]'
      )}
      style={surfaceStyle}
    >
      <button
        type="button"
        onClick={onInspect}
        aria-label="Cash flow Sankey. Open flow breakdown inspector."
        className={cn(
          'absolute inset-0 z-0 cursor-pointer rounded-[30px] focus-visible:outline-2 focus-visible:outline-offset-[-2px]',
          isDark ? 'focus-visible:outline-emerald-400' : 'focus-visible:outline-[#111315]'
        )}
      />

      {/* Concept A Header: In → Out → Saved Flow Strip + Categories/Sub Switcher */}
      <div className="pointer-events-none relative z-10 flex w-full shrink-0 flex-wrap items-start justify-between gap-2.5">
        <div className="min-w-0 flex-1">
          <div className={cn('text-[11px] font-bold uppercase tracking-[0.08em]', isDark ? 'text-white/60' : 'text-[#646A75]')}>
            Cash flow · Sankey
          </div>
          {model.totalFlow > 0 && (
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs font-extrabold tabular-nums">
              <span className={isDark ? 'text-emerald-300' : 'text-[#047857]'}>
                In <Amount value={model.totalIncome} currency={currency} />
              </span>
              <span className={isDark ? 'text-white/55' : 'text-[#646A75]'}>→</span>
              <span className={isDark ? 'text-rose-300' : 'text-[#BE123C]'}>
                Out <Amount value={model.totalExpense} currency={currency} />
              </span>
              {model.netSurplus > 0 ? (
                <span
                  className={cn(
                    'rounded-full px-2 py-0.5 text-[11px] font-bold',
                    isDark ? 'bg-emerald-400/18 text-emerald-200' : 'bg-[#D1FAE5] text-[#047857]'
                  )}
                >
                  +<Amount value={model.netSurplus} currency={currency} /> saved
                </span>
              ) : model.capitalDrawdown > 0 ? (
                <span
                  className={cn(
                    'rounded-full px-2 py-0.5 text-[11px] font-bold',
                    isDark ? 'bg-amber-400/20 text-amber-200' : 'bg-[#FEF3C7] text-[#92400E]'
                  )}
                >
                  <Amount value={model.capitalDrawdown} currency={currency} /> from savings
                </span>
              ) : null}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {showSwitch && model.totalFlow > 0 && (
            <div
              role="group"
              aria-label="Sankey detail level"
              className={cn(
                'pointer-events-auto relative z-20 inline-flex items-center gap-0.5 rounded-full border p-0.5',
                isDark ? 'border-white/12 bg-white/[0.06]' : 'border-black/[0.08] bg-black/[0.045]'
              )}
            >
              {([
                { id: 'category' as const, label: 'Categories' },
                { id: 'detailed' as const, label: 'Sub' },
              ]).map(opt => {
                const active = viewMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setViewMode(opt.id)}
                    className={cn(
                      'cursor-pointer rounded-full px-2.5 py-1.5 text-[11px] font-bold transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-1 sm:py-0.5',
                      active
                        ? isDark
                          ? 'bg-white text-[#09090B] focus-visible:outline-emerald-400'
                          : 'bg-[#111315] text-white focus-visible:outline-[#111315]'
                        : isDark
                          ? 'text-white/65 hover:text-white focus-visible:outline-emerald-400'
                          : 'text-[#575C66] hover:text-[#111315] focus-visible:outline-[#111315]'
                    )}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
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

      {/* Preserved Bklit SankeyChart */}
      {model.totalFlow === 0 ? (
        <div className="pointer-events-none relative z-10 my-auto py-6">
          <p className="text-base font-extrabold tracking-tight">No cash flow in this period</p>
          <p className={cn('mt-1 text-xs', isDark ? 'text-white/60' : 'text-[#646A75]')}>
            Income and expenses will flow through this Sankey automatically.
          </p>
        </div>
      ) : (
        <div className="relative z-20 mt-2 min-h-[140px] w-full flex-1">
          <SankeyChart
            data={model.data}
            aspectRatio={undefined}
            nodeWidth={18}
            nodePadding={viewMode === 'detailed' ? 14 : 24}
            margin={{ top: 18, right: sideMargin, bottom: 18, left: sideMargin }}
            className="h-full w-full"
          >
            <SankeyLink
              useGradient={true}
              getNodeColor={getNodeColor}
              strokeOpacity={isDark ? 0.52 : 0.42}
              fadedOpacity={0.08}
            />
            <SankeyNode
              lineCap={4}
              labelOrientation="horizontal"
              getNodeColor={getNodeColor}
              formatValue={val => formatCurrency(val, currency)}
            />
            <SankeyTooltip />
          </SankeyChart>
        </div>
      )}
    </section>
  );
};
