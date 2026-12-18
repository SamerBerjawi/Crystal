import type {
  Account,
  CategorySpending,
  DashboardWatchlistItem,
  LoanPaymentOverrides,
  Page,
  Transaction,
  WatchlistItemKind,
} from '../types';
import { calculateAccountTotals, convertToMain, safeRound } from '../utils';
import type { GoalsOverviewResult } from './dashboardPhase5Model';

export interface WatchlistHoldingInput {
  symbol: string;
  name: string;
  currentValue: number;
}

export interface WatchlistDataContext {
  accounts: Account[];
  transactions: Transaction[];
  loanPaymentOverrides?: LoanPaymentOverrides;
  holdings?: WatchlistHoldingInput[];
  outflowsByCategory: CategorySpending[];
  goalsOverview?: GoalsOverviewResult;
  netWorthEur: number;
  safeToSpendEur: number;
  savingsRate: number;
  liquidityRatio: number;
}

export interface ResolvedWatchlistEntry {
  id: string;
  kind: WatchlistItemKind;
  refId: string;
  icon: string;
  label: string;
  sublabel: string;
  value: number;
  format: 'money' | 'percent' | 'months';
  tone?: 'flow' | 'loss' | 'plain';
  page: Page;
  accountId?: string;
}

export interface WatchlistPickerOption {
  kind: WatchlistItemKind;
  refId: string;
  label: string;
  group: string;
}

export const DEFAULT_WATCHLIST_ITEMS: DashboardWatchlistItem[] = [
  { id: 'wl-net-worth', kind: 'metric', refId: 'netWorth' },
  { id: 'wl-safe-to-spend', kind: 'metric', refId: 'safeToSpend' },
  { id: 'wl-savings-rate', kind: 'metric', refId: 'savingsRate' },
];

export function resolveWatchlistEntries(
  items: DashboardWatchlistItem[],
  data: WatchlistDataContext,
): ResolvedWatchlistEntry[] {
  const accountMap = new Map(data.accounts.map(a => [a.id, a]));
  const holdingMap = new Map((data.holdings ?? []).map(h => [h.symbol, h]));
  const categoryMap = new Map(data.outflowsByCategory.map(c => [c.name, c]));
  const goalMap = new Map((data.goalsOverview?.items ?? []).map(g => [g.id, g]));

  const resolved: ResolvedWatchlistEntry[] = [];

  for (const item of items) {
    if (item.kind === 'metric') {
      if (item.refId === 'netWorth') {
        resolved.push({
          id: item.id,
          kind: 'metric',
          refId: 'netWorth',
          icon: 'trending_up',
          label: 'Net worth',
          sublabel: 'Metric',
          value: safeRound(data.netWorthEur, 2),
          format: 'money',
          tone: 'plain',
          page: 'Accounts',
        });
      } else if (item.refId === 'safeToSpend') {
        resolved.push({
          id: item.id,
          kind: 'metric',
          refId: 'safeToSpend',
          icon: 'wallet',
          label: 'Safe to spend',
          sublabel: 'Metric',
          value: safeRound(data.safeToSpendEur, 2),
          format: 'money',
          tone: 'flow',
          page: 'Forecasting',
        });
      } else if (item.refId === 'savingsRate') {
        resolved.push({
          id: item.id,
          kind: 'metric',
          refId: 'savingsRate',
          icon: 'savings',
          label: 'Savings rate',
          sublabel: 'Metric',
          value: safeRound(data.savingsRate, 1),
          format: 'percent',
          page: 'Budget',
        });
      } else if (item.refId === 'liquidity') {
        resolved.push({
          id: item.id,
          kind: 'metric',
          refId: 'liquidity',
          icon: 'shield',
          label: 'Liquidity runway',
          sublabel: 'Metric',
          value: safeRound(data.liquidityRatio, 1),
          format: 'months',
          page: 'Forecasting',
        });
      }
      continue;
    }

    if (item.kind === 'account') {
      const acc = accountMap.get(item.refId);
      if (!acc) continue;
      const totals = calculateAccountTotals([acc], data.transactions, data.loanPaymentOverrides);
      const val = totals.totalAssets - totals.totalDebt;
      resolved.push({
        id: item.id,
        kind: 'account',
        refId: acc.id,
        icon: 'account_balance',
        label: acc.name,
        sublabel: acc.type,
        value: safeRound(val, 2),
        format: 'money',
        tone: val < 0 ? 'loss' : 'plain',
        page: 'Accounts',
        accountId: acc.id,
      });
      continue;
    }

    if (item.kind === 'holding') {
      const h = holdingMap.get(item.refId);
      if (!h) continue;
      resolved.push({
        id: item.id,
        kind: 'holding',
        refId: h.symbol,
        icon: 'show_chart',
        label: h.symbol,
        sublabel: h.name,
        value: safeRound(h.currentValue, 2),
        format: 'money',
        tone: 'plain',
        page: 'Investments',
      });
      continue;
    }

    if (item.kind === 'category') {
      const cat = categoryMap.get(item.refId);
      const total = cat ? convertToMain(cat.value, 'EUR') : 0;
      if (!cat) continue;
      resolved.push({
        id: item.id,
        kind: 'category',
        refId: cat.name,
        icon: 'pie_chart',
        label: cat.name,
        sublabel: 'Category',
        value: safeRound(total, 2),
        format: 'money',
        tone: 'plain',
        page: 'Reports',
      });
      continue;
    }

    if (item.kind === 'goal') {
      const g = goalMap.get(item.refId);
      if (!g) continue;
      resolved.push({
        id: item.id,
        kind: 'goal',
        refId: g.id,
        icon: 'target',
        label: g.name,
        sublabel: 'Goal',
        value: g.pct,
        format: 'percent',
        page: 'Goals',
      });
    }
  }

  return resolved;
}

export function buildWatchlistPickerOptions(data: WatchlistDataContext): WatchlistPickerOption[] {
  const options: WatchlistPickerOption[] = [
    { kind: 'metric', refId: 'netWorth', label: 'Net worth', group: 'Metrics' },
    { kind: 'metric', refId: 'safeToSpend', label: 'Safe to spend', group: 'Metrics' },
    { kind: 'metric', refId: 'savingsRate', label: 'Savings rate', group: 'Metrics' },
    { kind: 'metric', refId: 'liquidity', label: 'Liquidity runway', group: 'Metrics' },
  ];

  for (const acc of data.accounts.filter(a => a.status !== 'closed').slice(0, 12)) {
    options.push({ kind: 'account', refId: acc.id, label: acc.name, group: 'Accounts' });
  }

  for (const h of (data.holdings ?? []).slice(0, 10)) {
    options.push({ kind: 'holding', refId: h.symbol, label: `${h.symbol} · ${h.name}`, group: 'Investments' });
  }

  for (const c of data.outflowsByCategory.slice(0, 10)) {
    options.push({ kind: 'category', refId: c.name, label: c.name, group: 'Categories' });
  }

  for (const g of (data.goalsOverview?.items ?? []).slice(0, 10)) {
    options.push({ kind: 'goal', refId: g.id, label: g.name, group: 'Goals' });
  }

  return options;
}
