import type { AppPreferences, DashboardCustomTemplate, WidgetConfig } from '../types';

export const OVERVIEW_LAYOUT_KEY = 'overview-v2';
export const OVERVIEW_PHONE_LAYOUT_KEY = 'overview-v2-phone';

/** The views of the Overview. Every widget belongs to one of them. */
export type OverviewTab = 'summary' | 'upcoming' | 'spending' | 'wealth';

export type WidgetDataDep = 'forecast' | 'insights' | 'categoryOutflows' | 'calendar' | 'assetAllocation' | 'creditCards' | 'ratios';

export const OVERVIEW_TABS: { id: OverviewTab; label: string; icon: string; blurb: string }[] = [
  { id: 'summary', label: 'Overview', icon: 'dashboard-square-02', blurb: 'Where you stand today' },
  { id: 'upcoming', label: 'Coming up', icon: 'calendar-03', blurb: 'What is next, and what it does to your cash' },
  { id: 'spending', label: 'Spending', icon: 'pie-chart-01', blurb: 'Where the money goes' },
  { id: 'wealth', label: 'Wealth', icon: 'chart-increase', blurb: 'What you own and owe' },
];

export const isOverviewTab = (value: string | null | undefined): value is OverviewTab => OVERVIEW_TABS.some(tab => tab.id === value);

export interface OverviewWidgetMeta {
  title: string;
  /** The view this widget belongs to. */
  tab: OverviewTab;
  /** Short scannable description, shown in the Widget Gallery. */
  purpose: string;
  icon: string;
  /** Default width, in columns of six. */
  span: number;
  /** Height in units of 96 px. */
  rows: number;
  /** Fixed height on phones, for charts. Lists take the height they need. */
  phoneHeight?: number;
  /** Optional heavy data dependencies computed only when mounted. */
  deps?: WidgetDataDep[];
  /** Renders without WidgetGrid's forced card surface, padding, and title header. */
  headless?: boolean;
}

export const OVERVIEW_WIDGETS: Record<string, OverviewWidgetMeta> = {
  safeToSpend: { title: 'Safe to spend', tab: 'summary', purpose: 'Spendable cash until next income', icon: 'wallet', span: 2, rows: 3, headless: true },
  forecastHorizon: { title: 'Forecast', tab: 'upcoming', purpose: 'Lowest projected balance per period', icon: 'fast_forward', span: 4, rows: 3, deps: ['forecast'] },
  accountsSummary: { title: 'Accounts', tab: 'summary', purpose: 'Top accounts and current balances', icon: 'nav_accounts', span: 2, rows: 3, headless: true },
  netWorthOverTime: { title: 'Net worth over time', tab: 'summary', purpose: 'Net worth history and projection', icon: 'trending_up', span: 4, rows: 3, phoneHeight: 300, deps: ['forecast'], headless: true },
  todayWidget: { title: 'Today & upcoming', tab: 'upcoming', purpose: 'Due today and next two weeks', icon: 'calendar_check', span: 3, rows: 6 },
  recentActivity: { title: 'Recent activity', tab: 'summary', purpose: 'Latest posted transactions', icon: 'rows', span: 4, rows: 3, headless: true },
  outflowsByCategory: { title: 'Spending by category', tab: 'spending', purpose: 'Category spend vs budgets', icon: 'pie_chart', span: 3, rows: 4, phoneHeight: 400, deps: ['categoryOutflows'] },
  cardsStack: { title: 'Cards', tab: 'summary', purpose: 'Card spend and credit utilization', icon: 'credit_card', span: 6, rows: 3, headless: true },
  creditCardStatements: { title: 'Credit card statements', tab: 'upcoming', purpose: 'Last, current, and next statements', icon: 'credit_card', span: 6, rows: 3, deps: ['creditCards'] },
  financialOverview: { title: 'This period', tab: 'spending', purpose: 'Income, spending, and net saved', icon: 'Activity', span: 3, rows: 4 },
  overviewKpis: { title: 'Key ratios', tab: 'wealth', purpose: 'Liquidity, savings, debt, net flow', icon: 'scale', span: 6, rows: 3, deps: ['ratios'] },
  assetAllocation: { title: 'Asset allocation', tab: 'wealth', purpose: 'Assets and debts by group', icon: 'circle_cut', span: 6, rows: 7, deps: ['assetAllocation'] },
  assetBreakdown: { title: 'Assets', tab: 'wealth', purpose: 'Assets grouped by account type', icon: 'account_balance', span: 3, rows: 4 },
  liabilityBreakdown: { title: 'Debts', tab: 'wealth', purpose: 'Debts grouped by account type', icon: 'bank_note', span: 3, rows: 4 },
  transactionMap: { title: 'Transaction map', tab: 'spending', purpose: 'Spending locations on a map', icon: 'marker_pin', span: 6, rows: 5, phoneHeight: 360 },
  cashflowSankey: { title: 'Cash flow', tab: 'spending', purpose: 'Income flow to spend and savings', icon: 'git_branch', span: 6, rows: 5, phoneHeight: 420 },
  financialRunway: { title: 'Runway', tab: 'upcoming', purpose: 'Months your cash reserves last', icon: 'hourglass', span: 3, rows: 4, deps: ['forecast', 'ratios'] },
  moneyFlow: { title: 'Money flow', tab: 'spending', purpose: 'Inflows, outflows, and balance line', icon: 'chart_column', span: 6, rows: 5, phoneHeight: 520 },
  spendingCalendar: { title: 'Spending calendar', tab: 'spending', purpose: 'Daily spending intensity calendar', icon: 'calendar_check', span: 6, rows: 3, deps: ['calendar'] },
  goalsRings: { title: 'Goals', tab: 'wealth', purpose: 'Progress toward active goals', icon: 'target', span: 3, rows: 4, deps: ['forecast'] },
  merchantPareto: { title: 'Top merchants', tab: 'spending', purpose: 'Merchants driving most spending', icon: 'shopping_bag', span: 3, rows: 4 },
  wealthVelocity: { title: 'Wealth velocity', tab: 'wealth', purpose: 'Monthly savings vs average pace', icon: 'zap', span: 3, rows: 4 },
  netWorthBridge: { title: 'Net worth bridge', tab: 'wealth', purpose: 'Drivers of net worth change', icon: 'git_branch', span: 6, rows: 5, phoneHeight: 460 },
  insights: { title: 'Insights', tab: 'upcoming', purpose: 'Low balance alerts and anomalies', icon: 'lightbulb', span: 3, rows: 4, deps: ['insights', 'forecast'] },
  askCrystal: { title: 'Ask Crystal', tab: 'summary', purpose: 'Quick prompts or tool shortcuts', icon: 'auto_awesome', span: 6, rows: 2, headless: true },
  financialSnapshot: { title: 'Financial snapshot', tab: 'summary', purpose: '8 core metrics with module links', icon: 'dashboard-square-02', span: 6, rows: 3, deps: ['ratios'], headless: true },
  financialHealth: { title: 'Financial health', tab: 'wealth', purpose: 'Overall score across 7 pillars', icon: 'shield', span: 6, rows: 4, deps: ['forecast', 'ratios'] },
  cashFlowSnapshot: { title: 'Cash flow snapshot', tab: 'upcoming', purpose: 'Today, 30d, 90d & 1Y outlook', icon: 'fast_forward', span: 6, rows: 3, deps: ['forecast'] },
  upcomingEvents: { title: 'Upcoming events', tab: 'upcoming', purpose: 'Incoming & outgoing payments ahead', icon: 'calendar_check', span: 3, rows: 4, deps: ['forecast'] },
  financialTimeline: { title: 'Financial timeline', tab: 'summary', purpose: 'Past, today & future money stream', icon: 'rows', span: 6, rows: 4, deps: ['forecast'], headless: true },
  calendarPreview: { title: 'Calendar preview', tab: 'upcoming', purpose: 'Mini month view of money dates', icon: 'calendar-03', span: 3, rows: 4, phoneHeight: 380, deps: ['forecast'] },
  investmentSnapshot: { title: 'Investment snapshot', tab: 'wealth', purpose: 'Portfolio value, return & movers', icon: 'show_chart', span: 6, rows: 4 },
  spendingActivity: { title: 'Spending activity', tab: 'spending', purpose: 'Heatmap, daily trend & top spend', icon: 'bar_chart', span: 6, rows: 4 },
  goalsOverview: { title: 'Goals overview', tab: 'wealth', purpose: 'Progress, milestones & ETA', icon: 'target', span: 6, rows: 4, deps: ['forecast'] },
  opportunities: { title: 'Opportunities', tab: 'summary', purpose: 'Actionable savings & cash moves', icon: 'lightbulb', span: 6, rows: 3, deps: ['ratios'], headless: true },
  watchlist: { title: 'Watchlist', tab: 'summary', purpose: 'Pinned metrics, accounts & goals', icon: 'pin', span: 3, rows: 4, deps: ['ratios', 'categoryOutflows'], headless: true },
};

/** Returns true if any mounted widget declares the given data dependency. */
export const layoutNeeds = (widgetIds: Iterable<string>, dep: WidgetDataDep): boolean => {
  for (const id of widgetIds) {
    if (OVERVIEW_WIDGETS[id]?.deps?.includes(dep)) return true;
  }
  return false;
};

const DEFAULT_ORDER = ['safeToSpend', 'forecastHorizon', 'netWorthOverTime', 'todayWidget', 'recentActivity', 'accountsSummary', 'outflowsByCategory', 'creditCardStatements'];
const DEFAULT_PHONE_ORDER = ['safeToSpend', 'forecastHorizon', 'accountsSummary', 'recentActivity', 'todayWidget', 'netWorthOverTime', 'outflowsByCategory', 'creditCardStatements'];

/**
 * What each view shows to begin with, in order, as `id` or `[id, columns, rows]` where the starting size differs from the
 * widget's own. Sizes are picked so each view tiles without gaps; the rest of its widgets are one tap away in Add widget.
 */
type TabDefault = string | [string, number, number];
const TAB_DEFAULTS: Record<OverviewTab, TabDefault[]> = {
  summary: [['safeToSpend', 2, 3], ['netWorthOverTime', 4, 3], ['financialSnapshot', 6, 3], ['opportunities', 6, 3], ['accountsSummary', 2, 3], ['recentActivity', 4, 3], ['financialTimeline', 6, 4], ['cardsStack', 6, 3], ['askCrystal', 6, 2]],
  upcoming: [['cashFlowSnapshot', 6, 3], ['upcomingEvents', 3, 4], ['calendarPreview', 3, 4], ['forecastHorizon', 3, 3], ['financialRunway', 3, 3], ['insights', 6, 2], 'creditCardStatements'],
  spending: [['spendingActivity', 6, 4], ['moneyFlow', 6, 5], ['financialOverview', 3, 4], ['merchantPareto', 3, 4], 'spendingCalendar', ['outflowsByCategory', 6, 4], 'cashflowSankey'],
  wealth: [['financialHealth', 6, 4], ['investmentSnapshot', 6, 4], ['goalsOverview', 6, 4], ['overviewKpis', 6, 3], ['netWorthBridge', 6, 5], ['assetAllocation', 6, 6], ['goalsRings', 3, 4], ['wealthVelocity', 3, 4]],
};

const fromDefaults = (entries: TabDefault[]) => entries.map((entry, index) => {
  const [id, span, rows] = typeof entry === 'string' ? [entry, OVERVIEW_WIDGETS[entry].span, OVERVIEW_WIDGETS[entry].rows] : entry;
  return toConfig(id, span, index, rows);
});

/** The three old Dashboard tabs, in the order they appeared. */
const LEGACY_TABS: Record<string, string[]> = {
  overview: ['financialOverview', 'todayWidget', 'netWorthOverTime', 'forecastHorizon', 'creditCardStatements'],
  analysis: ['financialRunway', 'wealthVelocity'],
  activity: ['transactionMap', 'outflowsByCategory', 'recentActivity', 'cashflowSankey'],
};

export const toConfig = (
  id: string,
  span: number,
  index: number,
  rows?: number,
  extra?: Pick<WidgetConfig, 'pinned' | 'collapsed'>,
): WidgetConfig => ({
  id,
  title: OVERVIEW_WIDGETS[id]?.title ?? id,
  x: index,
  y: 0,
  w: span,
  h: rows ?? OVERVIEW_WIDGETS[id]?.rows ?? 3,
  ...(extra?.pinned ? { pinned: true } : {}),
  ...(extra?.collapsed ? { collapsed: true } : {}),
});

/** Keep pinned widgets at the front while preserving relative order inside each group. */
export const sortPinnedFirst = (layout: WidgetConfig[]): WidgetConfig[] => {
  const pinned = layout.filter(item => item.pinned);
  const unpinned = layout.filter(item => !item.pinned);
  return [...pinned, ...unpinned].map((item, index) => ({ ...item, x: index }));
};

/** Default layout for a single Overview tab. */
export const restoreTabDefaultLayout = (tab: OverviewTab): WidgetConfig[] => fromDefaults(TAB_DEFAULTS[tab]);

export interface DashboardTemplate {
  id: string;
  name: string;
  icon: string;
  summary: string;
  tabs: Record<OverviewTab, TabDefault[]>;
}

export const DASHBOARD_TEMPLATES: DashboardTemplate[] = [
  {
    id: 'personal',
    name: 'Personal Finance',
    icon: 'dashboard-square-02',
    summary: 'Balanced daily overview',
    tabs: TAB_DEFAULTS,
  },
  {
    id: 'executive',
    name: 'Executive',
    icon: 'chart-increase',
    summary: 'KPIs, net worth & alerts',
    tabs: {
      ...TAB_DEFAULTS,
      summary: [['financialSnapshot', 6, 3], ['financialHealth', 6, 4], ['opportunities', 6, 3], ['safeToSpend', 2, 3], ['netWorthOverTime', 4, 3], ['forecastHorizon', 3, 3], ['insights', 3, 3]],
    },
  },
  {
    id: 'investor',
    name: 'Investor',
    icon: 'safe',
    summary: 'Allocation, bridge & pace',
    tabs: {
      ...TAB_DEFAULTS,
      summary: [['investmentSnapshot', 6, 4], ['netWorthOverTime', 6, 4], ['assetAllocation', 6, 6], ['netWorthBridge', 6, 5], ['wealthVelocity', 3, 4], ['watchlist', 3, 4]],
    },
  },
  {
    id: 'planning',
    name: 'Planning',
    icon: 'calendar-03',
    summary: 'Runway, bills & goals',
    tabs: {
      ...TAB_DEFAULTS,
      summary: [['cashFlowSnapshot', 6, 3], ['safeToSpend', 2, 3], ['forecastHorizon', 4, 3], ['upcomingEvents', 3, 4], ['calendarPreview', 3, 4], ['financialTimeline', 6, 4], ['goalsRings', 3, 3], ['financialRunway', 3, 3]],
    },
  },
  {
    id: 'minimal',
    name: 'Minimal',
    icon: 'circle_cut',
    summary: 'Only core balances & feed',
    tabs: {
      summary: [['safeToSpend', 2, 4], ['accountsSummary', 4, 4], ['recentActivity', 6, 4]],
      upcoming: [['forecastHorizon', 3, 3], ['todayWidget', 3, 3]],
      spending: [['financialOverview', 3, 4], ['outflowsByCategory', 3, 4]],
      wealth: [['overviewKpis', 6, 3], ['goalsRings', 6, 4]],
    },
  },
  {
    id: 'travel',
    name: 'Travel',
    icon: 'marker_pin',
    summary: 'Cards, map & daily spend',
    tabs: {
      ...TAB_DEFAULTS,
      summary: [['safeToSpend', 2, 3], ['cardsStack', 4, 3], ['spendingCalendar', 6, 3], ['recentActivity', 3, 5], ['transactionMap', 3, 5]],
    },
  },
  {
    id: 'retirement',
    name: 'Retirement',
    icon: 'target',
    summary: 'Long-term wealth & goals',
    tabs: {
      ...TAB_DEFAULTS,
      summary: [['investmentSnapshot', 6, 4], ['goalsOverview', 6, 4], ['netWorthOverTime', 6, 4], ['netWorthBridge', 6, 5], ['assetAllocation', 6, 6], ['wealthVelocity', 3, 4]],
    },
  },
];

const fromOrder = (order: string[]) => order.map((id, index) => toConfig(id, OVERVIEW_WIDGETS[id].span, index, OVERVIEW_WIDGETS[id].rows));

const scaleSpan = (legacyWidth: number) => Math.max(2, Math.min(6, Math.round(legacyWidth / 2)));

/**
 * The first layout of the single Overview. Someone who arranged the old tabs keeps what they had: their widgets, in tab
 * order, at the same share of the width, without the ones they removed. Old keys stay in place, so nothing is lost.
 */
export function resolveOverviewLayout(preferences: Pick<AppPreferences, 'dashboardLayouts' | 'dashboardHiddenWidgets'>, isPhone: boolean): WidgetConfig[] {
  const saved = preferences.dashboardLayouts?.[isPhone ? OVERVIEW_PHONE_LAYOUT_KEY : OVERVIEW_LAYOUT_KEY];
  if (saved) return saved.filter(widget => OVERVIEW_WIDGETS[widget.id]);

  const screen = isPhone ? 'mobile' : 'pc';
  const hasCustomised = Object.keys(LEGACY_TABS).some(tab => preferences.dashboardLayouts?.[`${tab}-${screen}`] || preferences.dashboardLayouts?.[tab]);
  if (!hasCustomised) return fromOrder(isPhone ? DEFAULT_PHONE_ORDER : DEFAULT_ORDER);

  const entries = Object.entries(LEGACY_TABS).flatMap(([tab, defaults]) => {
    const hidden = new Set(preferences.dashboardHiddenWidgets?.[`${tab}-${screen}`] ?? []);
    const layout = preferences.dashboardLayouts?.[`${tab}-${screen}`] ?? preferences.dashboardLayouts?.[tab];
    const widgets = layout
      ? [...layout].sort((a, b) => a.y - b.y || a.x - b.x).map(widget => ({ id: widget.id, span: scaleSpan(widget.w), rows: widget.h ?? OVERVIEW_WIDGETS[widget.id]?.rows }))
      : defaults.map(id => ({ id, span: OVERVIEW_WIDGETS[id].span, rows: OVERVIEW_WIDGETS[id].rows }));
    return widgets.filter(widget => OVERVIEW_WIDGETS[widget.id] && !hidden.has(widget.id));
  });

  const seen = new Set<string>();
  const unique = entries.filter(entry => !seen.has(entry.id) && !!seen.add(entry.id));
  return [{ id: 'safeToSpend', span: OVERVIEW_WIDGETS.safeToSpend.span, rows: OVERVIEW_WIDGETS.safeToSpend.rows }, ...unique].map((entry, index) => toConfig(entry.id, entry.span, index, entry.rows));
}


/** Where a view keeps its layout. Phones keep their own, since they only reorder and hide. */
export const overviewTabKey = (tab: OverviewTab, isPhone: boolean) => `overview-v3-${tab}${isPhone ? '-phone' : ''}`;

/** The widgets that belong to a view, whether or not it is showing them. */
export const widgetsOfTab = (tab: OverviewTab) => Object.keys(OVERVIEW_WIDGETS).filter(id => OVERVIEW_WIDGETS[id].tab === tab);

/**
 * The layout of one view. A layout saved for the view wins. Without one, someone who arranged the single Overview keeps
 * those widgets, in their order and at their size, on the view each belongs to; a view they left empty, and everyone
 * else, gets the view's defaults.
 */
export function resolveTabLayout(preferences: Pick<AppPreferences, 'dashboardLayouts' | 'dashboardHiddenWidgets'>, isPhone: boolean, tab: OverviewTab): WidgetConfig[] {
  const saved = preferences.dashboardLayouts?.[overviewTabKey(tab, isPhone)];
  if (saved) return saved.filter(widget => OVERVIEW_WIDGETS[widget.id]);

  const layouts = preferences.dashboardLayouts ?? {};
  const screen = isPhone ? 'mobile' : 'pc';
  const customised = !!layouts[isPhone ? OVERVIEW_PHONE_LAYOUT_KEY : OVERVIEW_LAYOUT_KEY]
    || Object.keys(LEGACY_TABS).some(legacy => layouts[`${legacy}-${screen}`] || layouts[legacy]);
  if (customised) {
    const carried = resolveOverviewLayout(preferences, isPhone).filter(widget => OVERVIEW_WIDGETS[widget.id].tab === tab);
    if (carried.length > 0) return carried.map((widget, index) => ({ ...widget, x: index }));
  }
  return fromDefaults(TAB_DEFAULTS[tab]);
}

/** Applies a built-in or custom template across all four Overview tabs for the current form factor. */
export function applyTemplateLayouts(
  existingLayouts: Record<string, WidgetConfig[]> | undefined,
  template: DashboardTemplate | DashboardCustomTemplate,
  isPhone: boolean,
): Record<string, WidgetConfig[]> {
  const next: Record<string, WidgetConfig[]> = { ...(existingLayouts ?? {}) };
  for (const tabMeta of OVERVIEW_TABS) {
    const tab = tabMeta.id;
    const key = overviewTabKey(tab, isPhone);
    if ('createdAt' in template) {
      const savedTab = template.tabs[tab] ?? restoreTabDefaultLayout(tab);
      next[key] = savedTab
        .filter(item => OVERVIEW_WIDGETS[item.id])
        .map((item, index) => toConfig(item.id, item.w, index, item.h, { pinned: item.pinned, collapsed: item.collapsed }));
    } else {
      next[key] = fromDefaults(template.tabs[tab] ?? TAB_DEFAULTS[tab]);
    }
  }
  return next;
}

/** Snapshots the current resolved layouts of all four tabs into a reusable custom template. */
export function createCustomTemplate(
  name: string,
  preferences: Pick<AppPreferences, 'dashboardLayouts' | 'dashboardHiddenWidgets'>,
  isPhone: boolean,
): DashboardCustomTemplate {
  const tabs: Record<string, WidgetConfig[]> = {};
  for (const tabMeta of OVERVIEW_TABS) {
    tabs[tabMeta.id] = resolveTabLayout(preferences, isPhone, tabMeta.id).map((item, index) =>
      toConfig(item.id, item.w, index, item.h, { pinned: item.pinned, collapsed: item.collapsed }),
    );
  }
  return {
    id: `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: name.trim() || 'Custom layout',
    icon: 'dashboard-square-02',
    tabs,
    createdAt: new Date().toISOString(),
  };
}
