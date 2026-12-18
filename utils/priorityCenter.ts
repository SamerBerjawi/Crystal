import type { Page } from '../types';

export type PriorityTone = 'negative' | 'attention' | 'positive' | 'neutral';

export type PriorityTarget =
  | 'forecast'
  | 'bills'
  | 'matches'
  | 'review'
  | 'tasks'
  | 'income'
  | 'accounts'
  | 'insight';

export interface PriorityItem {
  id: string;
  rank: number;
  tone: PriorityTone;
  icon: string;
  label: string;
  detail?: string;
  target: PriorityTarget;
  page?: Page;
}

export interface PriorityInput {
  lowestBalance?: { date: string; total: number } | null;
  todayIso: string;
  billsDue: number;
  pendingMatches: number;
  toCategorise: number;
  tasksDue: number;
  incomeYesterdayDisplay: string | null;
  netWorthChangeDisplay: string | null;
  isNetWorthUp?: boolean;
  topInsight?: {
    id: string;
    title: string;
    tone: 'attention' | 'positive' | 'neutral';
    page?: Page;
  } | null;
  isPrivate?: boolean;
  formatAmount: (n: number) => string;
  limit?: number;
}

export function getTimeGreeting(firstName?: string, now: Date = new Date()): string {
  const hour = now.getHours();
  const base = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const trimmed = firstName?.trim();
  return trimmed ? `${base}, ${trimmed}` : base;
}

const daysBetween = (fromIso: string, toIso: string): number => {
  const [fy, fm, fd] = fromIso.split('-').map(Number);
  const [ty, tm, td] = toIso.split('-').map(Number);
  if (!fy || !fm || !fd || !ty || !tm || !td) return 0;
  const from = Date.UTC(fy, fm - 1, fd);
  const to = Date.UTC(ty, tm - 1, td);
  return Math.round((to - from) / 86_400_000);
};

/**
 * Importance-ranked priority pills for the Welcome & Priority Center.
 * Order is strictly by rank (urgency/impact), never chronology.
 */
export function buildPriorityItems({
  lowestBalance,
  todayIso,
  billsDue,
  pendingMatches,
  toCategorise,
  tasksDue,
  incomeYesterdayDisplay,
  netWorthChangeDisplay,
  isNetWorthUp = false,
  topInsight,
  isPrivate = false,
  formatAmount,
  limit = 6,
}: PriorityInput): PriorityItem[] {
  const items: PriorityItem[] = [];

  if (lowestBalance && lowestBalance.total < 0) {
    const days = daysBetween(todayIso, lowestBalance.date);
    items.push({
      id: 'low-cash',
      rank: 100,
      tone: 'negative',
      icon: 'error_outline',
      label: 'Low cash',
      detail: isPrivate ? (days > 0 ? `in ${days}d` : 'Projected') : formatAmount(lowestBalance.total),
      target: 'forecast',
    });
  }

  if (billsDue > 0) {
    items.push({
      id: 'bills-due',
      rank: 90,
      tone: 'negative',
      icon: 'calendar_check',
      label: billsDue === 1 ? '1 bill due' : `${billsDue} bills due`,
      target: 'bills',
    });
  }

  if (pendingMatches > 0) {
    items.push({
      id: 'pending-matches',
      rank: 80,
      tone: 'attention',
      icon: 'sync',
      label: pendingMatches === 1 ? '1 match' : `${pendingMatches} matches`,
      target: 'matches',
    });
  }

  if (toCategorise > 0) {
    items.push({
      id: 'to-categorise',
      rank: 75,
      tone: 'attention',
      icon: 'rows',
      label: `${toCategorise} to review`,
      target: 'review',
    });
  }

  if (tasksDue > 0) {
    items.push({
      id: 'tasks-due',
      rank: 70,
      tone: 'attention',
      icon: 'check',
      label: tasksDue === 1 ? '1 task due' : `${tasksDue} tasks due`,
      target: 'tasks',
    });
  }

  if (topInsight) {
    items.push({
      id: `insight-${topInsight.id}`,
      rank: 60,
      tone: topInsight.tone === 'attention' ? 'attention' : topInsight.tone === 'positive' ? 'positive' : 'neutral',
      icon: 'lightbulb',
      label: topInsight.title,
      target: 'insight',
      page: topInsight.page,
    });
  }

  if (incomeYesterdayDisplay) {
    items.push({
      id: 'income-yesterday',
      rank: 50,
      tone: 'positive',
      icon: 'arrow_downward',
      label: isPrivate ? 'Income' : incomeYesterdayDisplay,
      detail: 'yesterday',
      target: 'income',
    });
  }

  if (netWorthChangeDisplay && isNetWorthUp) {
    items.push({
      id: 'net-worth-up',
      rank: 40,
      tone: 'positive',
      icon: 'trending_up',
      label: isPrivate ? 'Net worth' : netWorthChangeDisplay,
      detail: 'up',
      target: 'accounts',
    });
  }

  return items.sort((a, b) => b.rank - a.rank).slice(0, Math.max(0, limit));
}

export type QuickActionId =
  | 'add-tx'
  | 'transfer'
  | 'import'
  | 'goals'
  | 'investments'
  | 'planning'
  | 'reports'
  | 'schedule';

export interface QuickActionDef {
  id: QuickActionId;
  label: string;
  icon: string;
}

export const QUICK_ACTION_CATALOG: QuickActionDef[] = [
  { id: 'add-tx', label: 'Transaction', icon: 'add-01' },
  { id: 'transfer', label: 'Transfer', icon: 'swap_horiz' },
  { id: 'import', label: 'Import', icon: 'upload' },
  { id: 'goals', label: 'Goals', icon: 'target' },
  { id: 'investments', label: 'Investments', icon: 'show_chart' },
  { id: 'planning', label: 'Planning', icon: 'fast_forward' },
  { id: 'reports', label: 'Reports', icon: 'bar_chart' },
  { id: 'schedule', label: 'Schedule', icon: 'calendar_check' },
];

export const DEFAULT_QUICK_ACTION_IDS: QuickActionId[] = [
  'add-tx',
  'transfer',
  'import',
  'goals',
  'planning',
  'reports',
];

export function resolveQuickActions(ids?: string[]): QuickActionDef[] {
  const catalogMap = new Map(QUICK_ACTION_CATALOG.map(item => [item.id, item]));
  const chosen = ids && ids.length > 0 ? ids : DEFAULT_QUICK_ACTION_IDS;
  const resolved = chosen.flatMap(id => {
    const found = catalogMap.get(id as QuickActionId);
    return found ? [found] : [];
  });
  return resolved.length > 0 ? resolved : DEFAULT_QUICK_ACTION_IDS.map(id => catalogMap.get(id)!);
}
