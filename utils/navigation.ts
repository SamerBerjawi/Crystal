import type { Page } from '../types';
import { OVERVIEW_TABS } from './overviewLayout';

export interface HubTab {
  label: string;
  page: Page;
  /** For tabs that share one page. */
  tab?: string;
  /** Hugeicon identifier (free stroke rounded) */
  icon?: string;
}

export interface Hub {
  id: string;
  label: string;
  icon: string;
  /** Where the pill goes. */
  home: Page;
  tabs: HubTab[];
  /** Pages in this hub with no tab of their own. */
  otherPages?: Page[];
}

/**
 * The six main hubs plus Settings pinned at the bottom of the sidebar.
 */
export const MAIN_HUBS: Hub[] = [
  { id: 'overview', label: 'Home', icon: 'home-02', home: 'Dashboard',
    tabs: OVERVIEW_TABS.map((view, index) => ({ label: view.label, page: 'Dashboard' as Page, tab: index === 0 ? undefined : view.id, icon: view.icon })),
  },
  {
    id: 'accounts',
    label: 'Accounts',
    icon: 'layers-01',
    home: 'Accounts',
    tabs: [
      { label: 'All', page: 'Accounts', icon: 'layers-01' },
      { label: 'Cash', page: 'Accounts', tab: 'accounts', icon: 'wallet-02' },
      { label: 'Cards', page: 'Accounts', tab: 'cards', icon: 'credit-card' },
      { label: 'Loans', page: 'Accounts', tab: 'loans', icon: 'agreement-01' },
      { label: 'Assets', page: 'Accounts', tab: 'assets', icon: 'home-01' },
    ],
    otherPages: ['AccountDetail'],
  },
  {
    id: 'transactions',
    label: 'Transactions',
    icon: 'arrow-data-transfer-horizontal',
    home: 'Transactions',
    tabs: [
      { label: 'Ledger', page: 'Transactions', icon: 'logs' },
      { label: 'Queue', page: 'Transactions', tab: 'review', icon: 'tick-02' },
      { label: 'Rules', page: 'Rules', icon: 'flash' },
      { label: 'Merchants', page: 'Merchants', icon: 'store-01' },
    ],
  },
  {
    id: 'planning',
    label: 'Planning',
    icon: 'compass-01',
    home: 'Forecasting',
    tabs: [
      { label: 'Forecast', page: 'Forecasting', icon: 'chart-evaluation' },
      { label: 'Budget', page: 'Budget', icon: 'pie-chart-01' },
      { label: 'Goals', page: 'Goals', icon: 'target-01' },
      { label: 'Debt payoff', page: 'Debt Payoff', icon: 'target-02' },
      { label: 'Calendar', page: 'Schedule & Bills', icon: 'calendar-03' },
      { label: 'Tasks', page: 'Tasks', icon: 'task-01' },
    ],
    otherPages: ['Subscriptions'],
  },
  {
    id: 'investments',
    label: 'Investments',
    icon: 'chart-increase',
    home: 'Investments',
    tabs: [
      { label: 'Portfolio', page: 'Investments', icon: 'chart-candlestick' },
      { label: 'Holdings', page: 'Investments', tab: 'holdings', icon: 'coins-01' },
      { label: 'Performance', page: 'Investments', tab: 'performance', icon: 'chart-increase' },
      { label: 'Activity', page: 'Investments', tab: 'activity', icon: 'clock-01' },
    ],
    otherPages: ['HoldingDetail'],
  },
  {
    id: 'reports',
    label: 'Reports',
    icon: 'analytics-01',
    home: 'Reports',
    tabs: [
      { label: 'Reports', page: 'Reports', icon: 'chart-column' },
      { label: 'Recaps', page: 'Weekly Recap', icon: 'calendar-03' },
      { label: 'Trips', page: 'Trips', icon: 'airplane-01' },
      { label: 'Documents', page: 'Quotes & Invoices', icon: 'invoice-02' },
    ],
    otherPages: ['Wrapped', 'Tax Pack'],
  },
];

export const SETTINGS_HUB: Hub = {
  id: 'settings',
  label: 'Settings',
  icon: 'settings-05',
  home: 'Personal Info',
  tabs: [
    { label: 'Profile', page: 'Personal Info', icon: 'user' },
    { label: 'Preferences', page: 'Preferences', icon: 'sliders-horizontal' },
    { label: 'Connections', page: 'Integrations', icon: 'bank' },
    { label: 'Data', page: 'Data Management', icon: 'download-04' },
  ],
  otherPages: ['Categories', 'Tags', 'EnableBankingCallback'],
};

export const HUBS: Hub[] = [...MAIN_HUBS, SETTINGS_HUB];

/** Map folded secondary pages back to their parent tab's page for active highlighting. */
export const PARENT_TAB_PAGE: Partial<Record<Page, Page>> = {
  AccountDetail: 'Accounts',
  HoldingDetail: 'Investments',
  Subscriptions: 'Schedule & Bills',
  Wrapped: 'Weekly Recap',
  'Tax Pack': 'Quotes & Invoices',
  Categories: 'Preferences',
  Tags: 'Preferences',
};

/** Sub-navigation groups for tabs that fold multiple pages together. */
export const FOLDED_PAGE_GROUPS: { pages: { page: Page; label: string }[] }[] = [
  { pages: [{ page: 'Schedule & Bills', label: 'Calendar' }, { page: 'Subscriptions', label: 'Subscriptions' }] },
  { pages: [{ page: 'Weekly Recap', label: 'Weekly recap' }, { page: 'Wrapped', label: 'Wrapped' }] },
  { pages: [{ page: 'Quotes & Invoices', label: 'Invoices' }, { page: 'Tax Pack', label: 'Tax pack' }] },
  { pages: [{ page: 'Preferences', label: 'Preferences' }, { page: 'Categories', label: 'Categories' }, { page: 'Tags', label: 'Tags' }] },
];

export const PHONE_BAR_HUBS = ['overview', 'accounts', 'transactions', 'planning'];

const FOLDED_TAB_ICONS: Partial<Record<Page, string>> = {
  Subscriptions: 'repeat',
  Wrapped: 'sparkles',
  'Tax Pack': 'file-02',
  Categories: 'grid_view',
  Tags: 'tag-01',
};

/** Flattens folded secondary pages into a single horizontal tab strip on mobile (<768px) to avoid stacked double tab bars. */
export const mobileTabsForHub = (hub: Hub): HubTab[] =>
  hub.tabs.flatMap(tab => {
    if (tab.tab) return [tab];
    const group = FOLDED_PAGE_GROUPS.find(g => g.pages[0]?.page === tab.page);
    if (!group) return [tab];
    return group.pages.map((entry, idx) => ({
      label: entry.label,
      page: entry.page,
      icon: idx === 0 ? tab.icon : (FOLDED_TAB_ICONS[entry.page] ?? tab.icon),
    }));
  });

export const hubForPage = (page: Page): Hub =>
  HUBS.find(hub => hub.home === page || hub.tabs.some(tab => tab.page === page) || hub.otherPages?.includes(page)) ?? HUBS[0];

/** Window / tab title shown in Safari, Mission Control, and macOS Dock Web Apps. */
export const pageTitleForRoute = (
  page: Page,
  options?: { accountName?: string | null; holdingSymbol?: string | null; isLocked?: boolean },
): string => {
  if (options?.isLocked) return 'Locked — Crystal';
  if (page === 'AccountDetail' && options?.accountName) return `${options.accountName} — Crystal`;
  if (page === 'HoldingDetail' && options?.holdingSymbol) return `${options.holdingSymbol} — Crystal`;
  if (page === 'Dashboard') return 'Crystal';
  if (page === 'EnableBankingCallback') return 'Connecting bank — Crystal';
  return `${page} — Crystal`;
};
