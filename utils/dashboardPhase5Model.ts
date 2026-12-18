import type {
  Account,
  Currency,
  FinancialGoal,
  InvestmentTransaction,
  PriceHistoryEntry,
  Transaction,
  Warrant,
} from '../types';
import {
  calculateAccountTotals,
  convertToMain,
  parseLocalDate,
  safeAdd,
  safeMultiply,
  safeRound,
  toLocalISOString,
} from '../utils';
import { goalViews } from './budgetModel';
import { buildHoldingsOverview } from './investments';
import { addDaysIso } from './dashboardPhase4Model';

export interface InvestmentAllocationSlice {
  label: string;
  value: number;
  pct: number;
  color: string;
}

export interface InvestmentPerformer {
  symbol: string;
  name: string;
  returnPct: number;
}

export interface InvestmentSnapshotResult {
  portfolioValue: number;
  dailyChange: number | null;
  dailyChangePct: number | null;
  monthlyReturn: number | null;
  monthlyReturnPct: number | null;
  allocation: InvestmentAllocationSlice[];
  dividendForecast12m: number;
  largestPosition: { symbol: string; name: string; value: number; pct: number } | null;
  bestPerformer: InvestmentPerformer | null;
  worstPerformer: InvestmentPerformer | null;
  holdingsCount: number;
  topHoldings?: { symbol: string; name: string; currentValue: number }[];
}

const ALLOCATION_COLORS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)'];

export function computeInvestmentSnapshot(input: {
  accounts: Account[];
  transactions?: Transaction[];
  investmentTransactions: InvestmentTransaction[];
  warrants: Warrant[];
  prices: Record<string, number | null>;
  priceHistory: Record<string, PriceHistoryEntry[]>;
  currencyOf: (symbol: string) => Currency;
  toEur: (amount: number, currency: Currency) => number;
  todayIso: string;
}): InvestmentSnapshotResult {
  const {
    accounts,
    transactions = [],
    investmentTransactions,
    warrants,
    prices,
    priceHistory,
    currencyOf,
    toEur,
    todayIso,
  } = input;

  const tradedAccounts = accounts.filter(
    a => a.type === 'Investment' && ['Stock', 'ETF', 'Crypto'].includes(a.subType || '') && a.status !== 'closed',
  );
  const nonTradedInvestmentAccounts = accounts.filter(
    a => a.type === 'Investment' && !['Stock', 'ETF', 'Crypto'].includes(a.subType || '') && a.status !== 'closed',
  );

  const overview = buildHoldingsOverview(tradedAccounts, investmentTransactions, warrants, prices, {
    today: todayIso,
    currencyOf,
    toEur,
  });

  const nonTradedValue = nonTradedInvestmentAccounts.length > 0
    ? safeRound(calculateAccountTotals(nonTradedInvestmentAccounts, transactions).totalAssets, 2)
    : 0;

  const activeHoldings = overview.holdings.filter(h => h.currentValue > 0 || h.quantity > 0);
  const portfolioValue = safeRound(safeAdd(overview.totalValue, nonTradedValue), 2);

  // Daily change and 30-day return from priceHistory
  const thirtyDaysAgoIso = addDaysIso(todayIso, -30);
  let dailyChangeSum = 0;
  let dailyPrevValueSum = 0;
  let hasDailyHistory = false;

  let monthlyReturnSum = 0;
  let monthlyPrevValueSum = 0;
  let hasMonthlyHistory = false;

  for (const h of activeHoldings) {
    if (h.quantity <= 0) continue;
    const rawHistory = priceHistory[h.symbol];
    if (!rawHistory || rawHistory.length < 2) continue;
    const sorted = [...rawHistory].sort((a, b) => a.date.localeCompare(b.date));
    const curPrice = prices[h.symbol] ?? sorted[sorted.length - 1].price;
    const prevEntry = sorted[sorted.length - 2];
    const hCurrency = h.currency ?? currencyOf(h.symbol);

    if (prevEntry && prevEntry.price > 0) {
      hasDailyHistory = true;
      const deltaEur = toEur(safeMultiply(curPrice - prevEntry.price, h.quantity), hCurrency);
      const prevEur = toEur(safeMultiply(prevEntry.price, h.quantity), hCurrency);
      dailyChangeSum = safeAdd(dailyChangeSum, deltaEur);
      dailyPrevValueSum = safeAdd(dailyPrevValueSum, prevEur);
    }

    const thirtyEntry = [...sorted].reverse().find(e => e.date <= thirtyDaysAgoIso) ?? sorted[0];
    if (thirtyEntry && thirtyEntry.price > 0 && thirtyEntry.date < sorted[sorted.length - 1].date) {
      hasMonthlyHistory = true;
      const mDeltaEur = toEur(safeMultiply(curPrice - thirtyEntry.price, h.quantity), hCurrency);
      const mPrevEur = toEur(safeMultiply(thirtyEntry.price, h.quantity), hCurrency);
      monthlyReturnSum = safeAdd(monthlyReturnSum, mDeltaEur);
      monthlyPrevValueSum = safeAdd(monthlyPrevValueSum, mPrevEur);
    }
  }

  const dailyChange = hasDailyHistory ? safeRound(dailyChangeSum, 2) : null;
  const dailyChangePct = hasDailyHistory && dailyPrevValueSum > 0
    ? safeRound((dailyChangeSum / dailyPrevValueSum) * 100, 2)
    : null;

  let monthlyReturn: number | null = hasMonthlyHistory ? safeRound(monthlyReturnSum, 2) : null;
  let monthlyReturnPct: number | null = hasMonthlyHistory && monthlyPrevValueSum > 0
    ? safeRound((monthlyReturnSum / monthlyPrevValueSum) * 100, 2)
    : null;

  if (!hasMonthlyHistory && overview.totalCostBasis > 0) {
    monthlyReturn = safeRound(overview.totalValue - overview.totalCostBasis, 2);
    monthlyReturnPct = safeRound(((overview.totalValue - overview.totalCostBasis) / overview.totalCostBasis) * 100, 2);
  }

  // Allocation by asset type (preferring linked account's subType when holding came from trade replay)
  const accountById = new Map(accounts.map(a => [a.id, a]));
  const allocMap = new Map<string, number>();
  for (const h of activeHoldings) {
    if (h.currentValue <= 0) continue;
    const acctSubType = h.accountId ? accountById.get(h.accountId)?.subType : undefined;
    const label = h.type === 'Warrant' ? 'Warrants' : (acctSubType || h.subType || 'Other');
    allocMap.set(label, safeAdd(allocMap.get(label) ?? 0, h.currentValue));
  }
  if (nonTradedValue > 0) {
    allocMap.set('Other', safeAdd(allocMap.get('Other') ?? 0, nonTradedValue));
  }

  const allocation: InvestmentAllocationSlice[] = [...allocMap.entries()]
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([label, value], index) => ({
      label,
      value: safeRound(value, 2),
      pct: portfolioValue > 0 ? safeRound((value / portfolioValue) * 100, 1) : 0,
      color: ALLOCATION_COLORS[index % ALLOCATION_COLORS.length],
    }));

  // Trailing 12m dividend forecast
  const oneYearAgoIso = addDaysIso(todayIso, -365);
  const dividendForecast12m = safeRound(
    investmentTransactions
      .filter(tx => tx.eventType === 'dividend' && tx.date >= oneYearAgoIso && tx.date <= todayIso)
      .reduce((sum, tx) => {
        const nativeAmt = tx.netAmount ?? tx.grossAmount ?? safeMultiply(tx.quantity, tx.price);
        return safeAdd(sum, toEur(Math.abs(nativeAmt), tx.currency ?? 'EUR'));
      }, 0),
    2,
  );

  // Largest position
  const sortedByValue = [...activeHoldings]
    .filter(h => h.currentValue > 0)
    .sort((a, b) => b.currentValue - a.currentValue);
  const topHolding = sortedByValue[0];
  const largestPosition = topHolding
    ? {
        symbol: topHolding.symbol,
        name: topHolding.name,
        value: safeRound(topHolding.currentValue, 2),
        pct: portfolioValue > 0 ? safeRound((topHolding.currentValue / portfolioValue) * 100, 1) : 0,
      }
    : null;

  // Best & worst performers
  const withReturn = activeHoldings
    .filter(h => h.totalCost > 0 && !h.priceUnavailable)
    .map(h => ({
      symbol: h.symbol,
      name: h.name,
      returnPct: safeRound(((h.currentValue - h.totalCost) / h.totalCost) * 100, 1),
    }))
    .sort((a, b) => b.returnPct - a.returnPct);

  const bestPerformer = withReturn[0] ?? null;
  const worstPerformer = withReturn.length > 1 ? withReturn[withReturn.length - 1] : withReturn[0] ?? null;

  return {
    portfolioValue,
    dailyChange,
    dailyChangePct,
    monthlyReturn,
    monthlyReturnPct,
    allocation,
    dividendForecast12m,
    largestPosition,
    bestPerformer,
    worstPerformer,
    holdingsCount: activeHoldings.length,
    topHoldings: sortedByValue.slice(0, 10).map(h => ({
      symbol: h.symbol,
      name: h.name,
      currentValue: safeRound(h.currentValue, 2),
    })),
  };
}

export interface SpendingHeatmapDay {
  date: string;
  dayOfMonth: number;
  amount: number;
  level: 0 | 1 | 2 | 3 | 4;
}

export interface SpendingDailyBar {
  date: string;
  label: string;
  amount: number;
}

export interface SpendingPurchaseItem {
  id: string;
  merchant: string;
  category: string;
  date: string;
  amount: number;
}

export interface SpendingCategoryDelta {
  category: string;
  current: number;
  previous: number;
  deltaPct: number | null;
}

export interface SpendingMerchantHighlight {
  merchant: string;
  total: number;
  count: number;
}

export interface SpendingActivityResult {
  heatmapDays: SpendingHeatmapDay[];
  dailyTrend: SpendingDailyBar[];
  avgDaily: number;
  total30d: number;
  largestPurchases: SpendingPurchaseItem[];
  categoryChanges: SpendingCategoryDelta[];
  topMerchants: SpendingMerchantHighlight[];
}

export function computeSpendingActivity(
  transactions: Transaction[],
  referenceDate: Date = new Date(),
): SpendingActivityResult {
  const todayIso = toLocalISOString(referenceDate);
  const start28Iso = addDaysIso(todayIso, -27);
  const start30Iso = addDaysIso(todayIso, -29);
  const prev30StartIso = addDaysIso(todayIso, -59);
  const prev30EndIso = addDaysIso(todayIso, -30);

  const expenses = transactions.filter(
    tx =>
      tx.type === 'expense' &&
      !tx.transferId &&
      !tx.isSplitParent &&
      !tx.isCombinedParent &&
      !tx.isMarketAdjustment &&
      tx.date <= todayIso,
  );

  const byDay = new Map<string, number>();
  const currentCat = new Map<string, number>();
  const prevCat = new Map<string, number>();
  const merchantMap = new Map<string, { total: number; count: number }>();
  const recent30: SpendingPurchaseItem[] = [];
  let total30d = 0;

  for (const tx of expenses) {
    const amt = safeRound(Math.abs(convertToMain(tx.amount, tx.currency)), 2);
    if (amt <= 0) continue;

    if (tx.date >= start28Iso) {
      byDay.set(tx.date, safeAdd(byDay.get(tx.date) ?? 0, amt));
    }

    if (tx.date >= start30Iso) {
      total30d = safeAdd(total30d, amt);
      const cat = tx.category?.trim() || 'Uncategorized';
      currentCat.set(cat, safeAdd(currentCat.get(cat) ?? 0, amt));

      const merchant = (tx.merchant || tx.description || cat).trim();
      const prevM = merchantMap.get(merchant) ?? { total: 0, count: 0 };
      merchantMap.set(merchant, { total: safeAdd(prevM.total, amt), count: prevM.count + 1 });

      recent30.push({
        id: tx.id,
        merchant,
        category: cat,
        date: tx.date,
        amount: amt,
      });
    } else if (tx.date >= prev30StartIso && tx.date <= prev30EndIso) {
      const cat = tx.category?.trim() || 'Uncategorized';
      prevCat.set(cat, safeAdd(prevCat.get(cat) ?? 0, amt));
    }
  }

  const raw28: { date: string; dayOfMonth: number; amount: number }[] = [];
  for (let i = 27; i >= 0; i -= 1) {
    const iso = addDaysIso(todayIso, -i);
    raw28.push({
      date: iso,
      dayOfMonth: parseLocalDate(iso).getDate(),
      amount: safeRound(byDay.get(iso) ?? 0, 2),
    });
  }
  const max28 = Math.max(0, ...raw28.map(d => d.amount));
  const heatmapDays: SpendingHeatmapDay[] = raw28.map(d => {
    let level: 0 | 1 | 2 | 3 | 4 = 0;
    if (d.amount > 0 && max28 > 0) {
      const ratio = d.amount / max28;
      level = ratio > 0.75 ? 4 : ratio > 0.5 ? 3 : ratio > 0.25 ? 2 : 1;
    }
    return { ...d, level };
  });

  const dailyTrend: SpendingDailyBar[] = raw28.slice(-14).map(d => ({
    date: d.date,
    label: parseLocalDate(d.date).toLocaleDateString(undefined, { weekday: 'narrow' }),
    amount: d.amount,
  }));

  const largestPurchases = recent30.sort((a, b) => b.amount - a.amount).slice(0, 4);

  const categoryChanges: SpendingCategoryDelta[] = [...currentCat.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([category, current]) => {
      const previous = safeRound(prevCat.get(category) ?? 0, 2);
      const deltaPct = previous > 0 ? safeRound(((current - previous) / previous) * 100, 0) : null;
      return { category, current: safeRound(current, 2), previous, deltaPct };
    });

  const topMerchants: SpendingMerchantHighlight[] = [...merchantMap.entries()]
    .map(([merchant, stats]) => ({ merchant, total: safeRound(stats.total, 2), count: stats.count }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 4);

  return {
    heatmapDays,
    dailyTrend,
    avgDaily: safeRound(total30d / 30, 2),
    total30d: safeRound(total30d, 2),
    largestPurchases,
    categoryChanges,
    topMerchants,
  };
}

export type GoalTag = 'Emergency' | 'Travel' | 'Mortgage' | 'Investment' | 'Retirement' | 'Goal';

export interface GoalOverviewItem {
  id: string;
  name: string;
  tag: GoalTag;
  saved: number;
  target: number;
  pct: number;
  done: boolean;
  nextMilestonePct: number;
  remainingToMilestone: number;
  etaLabel: string | null;
}

export interface GoalsOverviewResult {
  totalSaved: number;
  totalTarget: number;
  overallPct: number;
  activeCount: number;
  completedCount: number;
  items: GoalOverviewItem[];
}

function inferGoalTag(name: string, kind?: FinancialGoal['goalKind']): GoalTag {
  const lower = name.toLowerCase();
  if (/emerg|rainy|buffer|safety/.test(lower)) return 'Emergency';
  if (/travel|trip|vacation|holiday|flight/.test(lower)) return 'Travel';
  if (/mortgage|house|home|down payment|property/.test(lower) || kind === 'debt-reduction') return 'Mortgage';
  if (/retire|fire|pension/.test(lower)) return 'Retirement';
  if (/invest|stock|etf|portfolio/.test(lower) || kind === 'investment') return 'Investment';
  return 'Goal';
}

const formatMonthYear = (iso: string): string | null => {
  if (!iso) return null;
  const d = parseLocalDate(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
};

export function computeGoalsOverview(
  goals: FinancialGoal[],
  toEur: (amount: number, currency: Currency) => number,
  referenceDate: Date = new Date(),
): GoalsOverviewResult {
  const views = goalViews(goals, toEur);
  const goalMap = new Map(goals.map(g => [g.id, g]));

  const items: GoalOverviewItem[] = views
    .filter(v => v.target > 0)
    .map(v => {
      const raw = goalMap.get(v.id);
      const nextMilestonePct = v.done ? 100 : ([25, 50, 75, 100].find(m => m > v.pct) ?? 100);
      const milestoneTarget = (v.target * nextMilestonePct) / 100;
      const remainingToMilestone = safeRound(Math.max(0, milestoneTarget - v.saved), 2);

      let etaIso = raw?.projection?.projectedDate || v.due || '';
      if (!etaIso && !v.done && v.monthly && v.monthly > 0) {
        const monthsLeft = Math.ceil(Math.max(0, v.target - v.saved) / v.monthly);
        const etaDate = new Date(referenceDate.getFullYear(), referenceDate.getMonth() + monthsLeft, 1);
        etaIso = toLocalISOString(etaDate);
      }

      return {
        id: v.id,
        name: v.name,
        tag: inferGoalTag(v.name, raw?.goalKind),
        saved: safeRound(v.saved, 2),
        target: safeRound(v.target, 2),
        pct: safeRound(v.pct, 0),
        done: v.done,
        nextMilestonePct,
        remainingToMilestone,
        etaLabel: v.done ? 'Complete' : formatMonthYear(etaIso),
      };
    });

  const totalSaved = safeRound(items.reduce((sum, g) => safeAdd(sum, g.saved), 0), 2);
  const totalTarget = safeRound(items.reduce((sum, g) => safeAdd(sum, g.target), 0), 2);
  const overallPct = totalTarget > 0 ? safeRound(Math.min(100, (totalSaved / totalTarget) * 100), 0) : 0;

  return {
    totalSaved,
    totalTarget,
    overallPct,
    activeCount: items.filter(g => !g.done).length,
    completedCount: items.filter(g => g.done).length,
    items,
  };
}
