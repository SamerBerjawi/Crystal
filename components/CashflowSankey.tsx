
import React, { useMemo, useState, useCallback, useEffect } from 'react';
import { SankeyChart, SankeyNode, SankeyLink, SankeyTooltip } from '@/src/components/charts/sankey';
import { Transaction, Category } from '../types';
import { convertToMain, formatCurrency, getMainCurrency } from '../utils';
import SegmentedControl from './ui/SegmentedControl';
import { useWidgetBox } from './ui/WidgetGrid';

interface CashflowSankeyProps {
  includeTransfers?: boolean;
  transactions: Transaction[];
  incomeCategories: Category[];
  expenseCategories: Category[];
}

const VIEWS = [{ id: 'category', label: 'Categories' }, { id: 'detailed', label: 'Subcategories' }];
const OTHER_LABEL = 'Misc';
const MAX_SUBS_PER_CAT = 5;

const getCategoryColor = (name: string, categories: Category[]) => {
  const cat = categories.find(c => c.name === name);
  return cat?.color || 'var(--muted)';
};

const CashflowSankey: React.FC<CashflowSankeyProps> = ({ transactions, incomeCategories, expenseCategories, includeTransfers = false }) => {
  const [viewMode, setViewMode] = useState<'detailed' | 'category'>('category');
  const [isDarkMode, setIsDarkMode] = useState(false);

  useEffect(() => {
    const checkDarkMode = () => document.documentElement.classList.contains('dark');
    setIsDarkMode(checkDarkMode());

    const observer = new MutationObserver(checkDarkMode);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  const COLOR_HUB = 'var(--chart-1)';
  const COLOR_SAVINGS = 'var(--money-in)';
  const COLOR_DEFICIT = 'var(--amber)';

  const { data, nodeColors, totalFlow } = useMemo(() => {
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

      if (isIncome) totalIncome += amount; else totalExpense += amount;

      if (!targetMap.has(parentName)) targetMap.set(parentName, new Map());
      const subMap = targetMap.get(parentName)!;
      subMap.set(categoryName, (subMap.get(categoryName) || 0) + amount);
    });

    const netSurplus = Math.max(0, totalIncome - totalExpense);
    const capitalDrawdown = Math.max(0, totalExpense - totalIncome);
    const flowVolume = Math.max(totalIncome, totalExpense);

    const hubIdx = addNode('Your money', COLOR_HUB, 'landing');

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
    });

    if (capitalDrawdown > 0) {
      const drawIdx = addNode('From savings', COLOR_DEFICIT, 'source');
      addLink(drawIdx, hubIdx, capitalDrawdown);
    }

    const expEntries = Array.from(expMap.entries()).map(([parentName, subs]) => ({
      parentName,
      subs,
      total: Array.from(subs.values()).reduce((sum, val) => sum + val, 0),
    })).sort((a, b) => b.total - a.total);

    const shouldGroupSmall = !isDetailed && expEntries.length > 7 && totalExpense > 0;
    const majorExp = shouldGroupSmall
      ? expEntries.filter((item, idx) => idx < 6 || (item.total / totalExpense) >= 0.02)
      : expEntries;
    const minorExp = shouldGroupSmall
      ? expEntries.filter((item, idx) => idx >= 6 && (item.total / totalExpense) < 0.02)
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

    return { data: { nodes, links }, nodeColors, totalFlow: flowVolume };
  }, [transactions, includeTransfers, incomeCategories, expenseCategories, viewMode, COLOR_HUB, COLOR_SAVINGS, COLOR_DEFICIT]);

  const getNodeColor = useCallback((node: any, index: number) => {
    return nodeColors[index] || node.color || 'var(--chart-1)';
  }, [nodeColors, isDarkMode]);

  const box = useWidgetBox();
  // Labels sit outside the flows, so a narrow widget gives them less room, and a short one drops the view switch.
  const sideMargin = box.width === 0 ? 140 : box.width < 480 ? 64 : box.width < 720 ? 100 : 140;
  const showSwitch = box.height === 0 || box.height >= 260;

  if (totalFlow === 0) {
    return (
      <p className="type-body flex h-full items-center justify-center text-center text-muted">No cash flow in this period.</p>
    );
  }

  return (
    <div className="h-full w-full flex flex-col relative min-h-[160px]">
      {showSwitch && <div className="z-20 mb-2 flex justify-end">
        <SegmentedControl items={VIEWS} activeId={viewMode} onChange={id => setViewMode(id as 'detailed' | 'category')} />
      </div>}

      <div className="flex-1 w-full relative min-h-[120px]">
        <SankeyChart
          data={data}
          aspectRatio={undefined}
          nodeWidth={18}
          nodePadding={viewMode === 'detailed' ? 14 : 26}
          margin={{ top: 20, right: sideMargin, bottom: 20, left: sideMargin }}
          className="w-full h-full"
        >
          <SankeyLink
            useGradient={true}
            getNodeColor={getNodeColor}
            strokeOpacity={isDarkMode ? 0.55 : 0.42}
            fadedOpacity={0.08}
          />
          <SankeyNode
            lineCap={4}
            labelOrientation="horizontal"
            getNodeColor={getNodeColor}
            formatValue={(val) => formatCurrency(val, getMainCurrency())}
          />
          <SankeyTooltip />
        </SankeyChart>
      </div>
    </div>
  );
};

export default React.memo(CashflowSankey);

