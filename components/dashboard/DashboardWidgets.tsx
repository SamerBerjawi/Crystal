import React, { useState } from 'react';
import {
  Account,
  BillPayment,
  Budget,
  Category,
  Currency,
  DashboardCustomTemplate,
  DisplayTransaction,
  Duration,
  FinancialGoal,
  ForecastDuration,
  Page,
  RecurringTransaction,
  RecurringTransactionOverride,
  Task,
  Transaction,
  WatchlistItemKind,
  Widget,
  LifeEvent,
} from '../../types';
import { DURATION_OPTIONS, FORECAST_DURATION_OPTIONS } from '../../constants';
import { sortAccountsByType } from '../../utils/accountsModel';
import { AssetGroup } from '../../utils/dashboardModel';
import { DASHBOARD_TEMPLATES, type DashboardTemplate } from '../../utils/overviewLayout';
import type { FinancialHealthResult } from '../../utils/financialHealthModel';
import type { KeyRatioId, KeyRatiosData } from './wealth/KeyRatiosVitalsCard';
import type {
  CalendarPreviewMonth,
  CashFlowHorizonItem,
  TimelineDayGroup,
  UpcomingEventsSummary,
} from '../../utils/dashboardPhase4Model';
import type {
  GoalsOverviewResult,
  InvestmentSnapshotResult,
  SpendingActivityResult,
} from '../../utils/dashboardPhase5Model';
import type { OpportunityItem } from '../../utils/opportunitiesModel';
import type { ResolvedWatchlistEntry, WatchlistPickerOption } from '../../utils/watchlistModel';
import type { PriorityItem, QuickActionId } from '../../utils/priorityCenter';
import type { SafeToSpend } from '../../utils/safeToSpend';
import type { Insight } from '../../utils/insightsModel';
import type { HorizonTile } from '../../utils/forecastModel';
import CashFlowSnapshotWidget from './CashFlowSnapshotWidget';
import WelcomePriorityCenter from './WelcomePriorityCenter';
import QuickActionsBar from './QuickActionsBar';
import CreditCardStatementCard from '../CreditCardStatementCard';
import PeriodFlowWidget, { type FlowBucket } from '../PeriodFlowWidget';
import CashHorizonWidget, { type HorizonNext30 } from '../CashHorizonWidget';
import CardsStackWidget from '../CardsStackWidget';
import MoneyFlowWidget from '../MoneyFlowWidget';
import SpendingCalendarWidget from '../SpendingCalendarWidget';
import GoalsRingsWidget from '../GoalsRingsWidget';
import NetWorthChart from '../NetWorthChart';
import SpendingByCategoryWidget from '../SpendingByCategoryWidget';
import TransactionList from '../TransactionList';
import AssetAllocationWidget from '../AssetAllocationWidget';
import TodayWidget from '../TodayWidget';
import FinancialRunwayWidget from '../FinancialRunwayWidget';
import MerchantParetoWidget from '../MerchantParetoWidget';
import WealthVelocityWidget from '../WealthVelocityWidget';
import InsightsWidget from '../InsightsWidget';
import NetWorthBridgeWidget from '../NetWorthBridgeWidget';
import UnifiedPendingMatcherCard from '../UnifiedPendingMatcherCard';
import MultiAccountFilter from '../MultiAccountFilter';
import DurationFilter from '../DurationFilter';
import { Button as AriaButton } from 'react-aria-components';
import { Button, IconButton } from '../ui/Actions';
import { Switch, controlStyles } from '../ui/Fields';
import Icon from '../ui/Icon';
import { Amount } from '../ui/Money';
import { Popover } from '../ui/Overlays';
import { MultiSelect, Select } from '../ui/Pickers';
import {
  KeyRatios,
} from '../ui/Summaries';
import { OverviewNeedsYou, OverviewNetWorthHero } from './overview/OverviewHeroBand';
import { SafeToSpendCard } from './overview/SafeToSpendCard';
import { NetWorthHorizonCard } from './overview/NetWorthHorizonCard';
import { AccountsVaultCard } from './overview/AccountsVaultCard';
import { RecentActivityCard } from './overview/RecentActivityCard';
import { CardsStageCard } from './overview/CardsStageCard';
import { CashFlowAltitudeCard } from './upcoming/CashFlowAltitudeCard';
import { Next30PulseCard } from './upcoming/Next30PulseCard';
import { RunwayFuelCard } from './upcoming/RunwayFuelCard';
import { InsightsRadarStrip } from './upcoming/InsightsRadarStrip';
import { MoneyFlowEqualizerCard } from './spending/MoneyFlowEqualizerCard';
import { PeriodFlowVesselsCard } from './spending/PeriodFlowVesselsCard';
import { TopMerchantsCapsulesCard } from './spending/TopMerchantsCapsulesCard';
import { SpendingCalendarCard } from './spending/SpendingCalendarCard';
import { SpendingCategoriesCard } from './spending/SpendingCategoriesCard';
import { CashflowSankeyCard } from './spending/CashflowSankeyCard';
import { TransactionMapCard } from './spending/TransactionMapCard';
import { StatementsCircuitCard } from './upcoming/StatementsCircuitCard';
import { TodayAgendaCard } from './upcoming/TodayAgendaCard';
import type { OverviewInspectorKind } from './overview/OverviewInspectors';
import { useWidgetBox } from '../ui/WidgetGrid';

import { lazyWithRetry } from '../../utils/lazyWithRetry';

const TransactionMapWidget = lazyWithRetry(() => import('../TransactionMapWidget'));
const CashflowSankey = lazyWithRetry(() => import('../CashflowSankey'));
const FinancialHealthBentoCard = lazyWithRetry(() => import('./wealth/FinancialHealthBentoCard'));
const InvestmentSnapshotTreemapCard = lazyWithRetry(() => import('./wealth/InvestmentSnapshotTreemapCard'));
const KeyRatiosVitalsCard = lazyWithRetry(() => import('./wealth/KeyRatiosVitalsCard'));
const NetWorthBridgeCard = lazyWithRetry(() => import('./wealth/NetWorthBridgeCard'));
const AssetAllocationOrbitalCard = lazyWithRetry(() => import('./wealth/AssetAllocationOrbitalCard'));
const GoalsArcsCard = lazyWithRetry(() => import('./wealth/GoalsArcsCard'));
const WealthVelocityAltitudeCard = lazyWithRetry(() => import('./wealth/WealthVelocityAltitudeCard'));

export const CreditCardStatementsWidget: React.FC<{
  statements: any[];
  size?: 's' | 'm' | 'l';
}> = ({ statements, size = 'm' }) => {
  const box = useWidgetBox();
  if (statements.length === 0) return null;
  const fallback = size === 's' ? 1 : size === 'm' ? 2 : statements.length;
  const fitted =
    box.width > 0 && box.height > 0
      ? Math.max(1, Math.floor(box.width / 320)) * Math.max(1, Math.floor(box.height / 240))
      : fallback;
  const displayed = statements.slice(
    0,
    Math.max(1, Math.min(statements.length, box.height > 0 ? Math.max(fitted, 1) : fallback))
  );
  return (
    <div className="grid h-full grid-cols-[repeat(auto-fit,minmax(min(100%,320px),1fr))] items-stretch gap-2.5 overflow-y-auto sm:gap-3">
      {displayed.map(statement => (
        <CreditCardStatementCard
          key={statement.accountId}
          noCard={true}
          accountName={statement.accountName}
          accountBalance={statement.accountBalance}
          creditLimit={statement.creditLimit}
          cardNetwork={statement.cardNetwork}
          financialInstitution={statement.financialInstitution}
          currency={statement.currency}
          previousStatement={{
            period: statement.previous.period,
            balance: statement.previous.balance,
            dueDate: statement.previous.paymentDue,
            amountPaid: statement.current.amountPaid,
          }}
          currentStatement={{
            period: statement.current.period,
            balance: statement.current.balance,
            dueDate: statement.current.paymentDue,
            amountPaid: statement.current.amountPaid,
            previousStatementBalance: statement.current.previousStatementBalance,
          }}
          nextStatement={{
            period: statement.future.period,
            balance: statement.future.balance,
            dueDate: statement.future.paymentDue,
          }}
        />
      ))}
    </div>
  );
};

export interface BuildDashboardWidgetsParams {
  income: number;
  expenses: number;
  incomeChange: string | null;
  expenseChange: string | null;
  periodFlowBuckets: FlowBucket[];
  preferredCurrency: Currency;
  eurToDisplay: (eur: number) => number;
  displayToEur: (val: number) => number;
  toPreferred: (amount: number, from: Currency) => number;
  safeToSpend: SafeToSpend;
  setCushion: (amount: number) => void;
  accounts: Account[];
  transactions: Transaction[];
  conversionRates?: Record<string, number>;
  onOpenAccount: (id: string) => void;
  setCurrentPage: (page: Page, tab?: string | null) => void;
  keyRatios: any[];
  keyRatiosData: KeyRatiosData;
  assetAllocationData: { name: string; value: number; color: string }[];
  assetGroups: Record<string, AssetGroup>;
  liabilityGroups: Record<string, AssetGroup>;
  globalTotalAssets: number;
  globalTotalDebt: number;
  globalAssetBreakdown: { name: string; value: number; color: string }[];
  globalDebtBreakdown: { name: string; value: number; color: string }[];
  tasks: Task[];
  allRecurringItems: RecurringTransaction[];
  billsAndPayments: BillPayment[];
  financialGoals: FinancialGoal[];
  recurringTransactionOverrides: RecurringTransactionOverride[];
  saveTask: (task: Omit<Task, 'id'> & { id?: string }) => void;
  handleProcessItem: (item: RecurringTransaction | BillPayment) => void;
  next30: HorizonNext30;
  lowestBalanceForecasts: HorizonTile[];
  creditCardStatements: any[];
  analyticsTransactions: Transaction[];
  analyticsSelectedAccountIds: string[];
  expenseCategories: Category[];
  incomeCategories: Category[];
  allCategories: Category[];
  handleCategoryClick: (categoryName: string) => void;
  calendarTransactions: Transaction[];
  handleCalendarDay: (date: string) => void;
  netWorthData: { name: string; value?: number; forecast?: number }[];
  netWorthTrendColor: string;
  showForecast: boolean;
  showGoals: boolean;
  /** Life events to mark on the net-worth line. Empty when the chart option is off. */
  lifeEvents: LifeEvent[];
  selectedAccountIds: string[];
  budgets: Budget[];
  duration: Duration;
  forecastDuration?: ForecastDuration;
  setForecastDuration?: (d: ForecastDuration) => void;
  safetyBuffer?: number;
  handleBudgetClick: () => void;
  recentTransactions: DisplayTransaction[];
  handleTransactionClick: (clickedTx: DisplayTransaction) => void;
  filteredTransactions: Transaction[];
  activeInsights: Insight[];
  dismissInsight: (id: string) => void;
  aiReady: boolean;
  onOpenAssistant?: (prompt?: string) => void;
  netWorth: number;
  cashAvailable: number;
  totalAssets: number;
  totalDebt: number;
  investmentsTotal: number;
  savingsRate: number;
  netWorthChange: number | null;
  periodLabel: string;
  incomeDeltaBadge?: string | null;
  expenseDeltaBadge?: string | null;
  savingsDeltaBadge?: string | null;
  financialHealth: FinancialHealthResult;
  cashFlowHorizons: CashFlowHorizonItem[];
  upcomingEventsSummary: UpcomingEventsSummary;
  timelineDays: TimelineDayGroup[];
  calendarPreview: CalendarPreviewMonth;
  investmentSnapshot: InvestmentSnapshotResult;
  spendingActivity: SpendingActivityResult;
  goalsOverview: GoalsOverviewResult;
  opportunities: OpportunityItem[];
  watchlistEntries: ResolvedWatchlistEntry[];
  watchlistOptions: WatchlistPickerOption[];
  onAddWatchlist: (kind: WatchlistItemKind, refId: string) => void;
  onRemoveWatchlist: (id: string) => void;
  onMoveWatchlist: (id: string, step: number) => void;
  onPinDefaultWatchlist: () => void;
  onInspect: (kind: OverviewInspectorKind, cardId?: string) => void;
  toCategoriseCount: number;
}

export const buildDashboardWidgets = (p: BuildDashboardWidgetsParams): Widget[] => [
  {
    id: 'financialOverview',
    name: 'This period',
    icon: 'pulse-01',
    description: 'What you kept, what came in and went out, and how it compares',
    defaultW: 6,
    defaultH: 2,
    component: PeriodFlowVesselsCard,
    props: {
      income: p.eurToDisplay(p.income),
      expenses: p.eurToDisplay(p.expenses),
      incomeChange: p.incomeChange,
      expenseChange: p.expenseChange,
      buckets: p.periodFlowBuckets,
      currency: p.preferredCurrency,
      onInspect: () => p.onInspect('periodFlow'),
    },
  },
  {
    id: 'safeToSpend',
    name: 'Safe to spend',
    icon: 'shield-01',
    description: 'What is left until your next income',
    defaultW: 2,
    defaultH: 3,
    component: SafeToSpendCard,
    props: {
      data: p.safeToSpend,
      currency: p.preferredCurrency,
      toDisplay: p.eurToDisplay,
      transactions: p.transactions,
      countUp: true,
      onInspect: () => p.onInspect('safeToSpend'),
    },
  },
  {
    id: 'accountsSummary',
    name: 'Accounts',
    icon: 'wallet-02',
    description: 'Your biggest accounts',
    defaultW: 2,
    defaultH: 3,
    component: AccountsVaultCard,
    props: {
      accounts: p.accounts,
      toDisplay: p.toPreferred,
      currency: p.preferredCurrency,
      onInspect: () => p.onInspect('accounts'),
    },
  },
  {
    id: 'overviewKpis',
    name: 'Key ratios',
    icon: 'balance-scale',
    description: 'Liquidity, savings, debt and net flow',
    defaultW: 6,
    defaultH: 3,
    component: KeyRatiosVitalsCard,
    props: {
      data: p.keyRatiosData,
      currency: p.preferredCurrency,
      eurToDisplay: p.eurToDisplay,
      onInspect: (ratioId?: KeyRatioId) => p.onInspect('keyRatios', ratioId),
    },
  },
  {
    id: 'assetAllocation',
    name: 'Asset allocation',
    icon: 'safe',
    description: 'Assets and debts by group',
    defaultW: 6,
    defaultH: 5,
    component: AssetAllocationOrbitalCard,
    props: {
      assetGroups: p.assetGroups,
      liabilityGroups: p.liabilityGroups,
      totalAssets: p.globalTotalAssets,
      totalDebt: p.globalTotalDebt,
      currency: p.preferredCurrency,
      toDisplay: p.eurToDisplay,
      onInspect: (tab?: 'assets' | 'debts') => p.onInspect('assetAllocation', tab),
    },
  },
  {
    id: 'todayWidget',
    name: "Today's Agenda",
    icon: 'calendar-check-in-01',
    description: 'Upcoming tasks and payments',
    defaultW: 6,
    defaultH: 4,
    component: TodayAgendaCard,
    props: {
      tasks: p.tasks,
      recurringTransactions: p.allRecurringItems,
      bills: p.billsAndPayments,
      goals: p.financialGoals,
      overrides: p.recurringTransactionOverrides,
      onTaskUpdate: p.saveTask,
      onProcessItem: p.handleProcessItem,
      onInspect: () => p.onInspect('todayAgenda'),
      currency: p.preferredCurrency,
      toDisplay: p.eurToDisplay,
    },
  },
  {
    id: 'forecastHorizon',
    name: 'Next 30 days',
    icon: 'clock-01',
    description: 'Your balance with every planned payment applied, and the lowest point',
    defaultW: 6,
    defaultH: 2,
    component: Next30PulseCard,
    props: {
      next30: p.next30,
      forecasts: p.lowestBalanceForecasts,
      currency: p.preferredCurrency,
      toDisplay: p.eurToDisplay,
      onInspect: () => p.onInspect('next30'),
    },
  },
  {
    id: 'cardsStack',
    name: 'Cards',
    icon: 'credit-card',
    description: 'Every card in a deck: tap one to see its spend or credit used',
    defaultW: 6,
    defaultH: 3,
    component: CardsStageCard,
    props: {
      accounts: p.accounts,
      transactions: p.transactions,
      currency: p.preferredCurrency,
      toDisplay: p.toPreferred,
      onInspect: (cardId?: string) => p.onInspect('cards', cardId),
    },
  },
  {
    id: 'creditCardStatements',
    name: 'Credit Card Statements',
    icon: 'credit-card',
    description: 'This statement and the next, for each card',
    defaultW: 6,
    defaultH: 2,
    component: StatementsCircuitCard,
    props: {
      statements: p.creditCardStatements,
      onInspect: (accountId?: string) => p.onInspect('statements', accountId),
    },
  },
  {
    id: 'moneyFlow',
    name: 'Money flow',
    icon: 'chart-column',
    description: 'Money in and out by week, month or quarter, with the net balance bead',
    defaultW: 6,
    defaultH: 3,
    component: MoneyFlowEqualizerCard,
    props: {
      accounts: p.accounts,
      transactions: p.analyticsTransactions,
      selectedAccountIds: p.analyticsSelectedAccountIds,
      expenseCategories: p.expenseCategories,
      currency: p.preferredCurrency,
      toDisplay: p.eurToDisplay,
      onCategoryClick: p.handleCategoryClick,
      onInspect: () => p.onInspect('moneyFlow'),
    },
  },
  {
    id: 'spendingCalendar',
    name: 'Spending calendar',
    icon: 'calendar-03',
    description: 'A dot for every day, coloured by what went out',
    defaultW: 6,
    defaultH: 3,
    component: SpendingCalendarCard,
    props: {
      transactions: p.calendarTransactions,
      currency: p.preferredCurrency,
      toDisplay: p.eurToDisplay,
      onDayClick: p.handleCalendarDay,
      onInspect: () => p.onInspect('spendingCalendar'),
    },
  },
  {
    id: 'goalsRings',
    name: 'Goals',
    icon: 'target-01',
    description: 'Progress towards each goal',
    defaultW: 6,
    defaultH: 4,
    component: GoalsArcsCard,
    props: {
      goals: p.financialGoals,
      currency: p.preferredCurrency,
      toDisplay: p.toPreferred,
      onInspect: (goalId?: string) => p.onInspect('goals', goalId),
      onOpenGoals: () => p.setCurrentPage('Goals'),
    },
  },
  {
    id: 'netWorthOverTime',
    name: 'Net Worth Over Time',
    icon: 'chart-line-data-01',
    description: 'How your net worth has changed',
    defaultW: 12,
    defaultH: 3,
    component: NetWorthHorizonCard,
    props: {
      data: p.netWorthData,
      currency: p.preferredCurrency,
      showForecast: p.showForecast,
      showGoals: p.showGoals,
      goals: p.financialGoals.filter(
        g => g.date && (!g.paymentAccountId || p.selectedAccountIds.includes(g.paymentAccountId))
      ),
      forecastDuration: p.forecastDuration,
      onChangeForecastDuration: p.setForecastDuration,
      safetyBuffer: p.safetyBuffer,
      onInspect: () => p.onInspect('netWorth'),
    },
  },
  {
    id: 'outflowsByCategory',
    name: 'Spending by category',
    icon: 'pie-chart-01',
    description: 'Where your money went, against your budgets',
    defaultW: 6,
    defaultH: 2,
    component: SpendingCategoriesCard,
    props: {
      selectedAccountIds: p.analyticsSelectedAccountIds,
      budgets: p.budgets,
      transactions: p.transactions,
      expenseCategories: p.expenseCategories,
      accounts: p.accounts,
      duration: p.duration,
      currency: p.preferredCurrency,
      onCategoryClick: p.handleCategoryClick,
      onBudgetClick: p.handleBudgetClick,
      onInspect: () => p.onInspect('categories'),
    },
  },
  {
    id: 'recentActivity',
    name: 'Recent Activity',
    icon: 'clock-03',
    description: 'Latest transactions',
    defaultW: 12,
    defaultH: 3,
    component: RecentActivityCard,
    props: {
      transactions: p.recentTransactions,
      accounts: p.accounts,
      toCategoriseCount: p.toCategoriseCount,
      currency: p.preferredCurrency,
      onSelectTransaction: p.handleTransactionClick,
      onInspect: () => p.onInspect('activity'),
    },
  },
  {
    id: 'transactionMap',
    name: 'Transaction Map',
    icon: 'maps',
    description: 'Where you spent, on a map',
    defaultW: 6,
    defaultH: 2,
    component: TransactionMapCard,
    props: {
      transactions: p.filteredTransactions,
      currency: p.preferredCurrency,
      eurToDisplay: p.eurToDisplay,
      onInspect: () => p.onInspect('transactionMap'),
    },
  },
  {
    id: 'cashflowSankey',
    name: 'Cash Flow Sankey',
    icon: 'hierarchy-square-01',
    description: 'How money flows from income to spending',
    defaultW: 12,
    defaultH: 2,
    component: CashflowSankeyCard,
    props: {
      transactions: p.filteredTransactions,
      incomeCategories: p.incomeCategories,
      expenseCategories: p.expenseCategories,
      currency: p.preferredCurrency,
      onInspect: () => p.onInspect('cashflowSankey'),
    },
  },
  {
    id: 'financialRunway',
    name: 'Financial Runway',
    icon: 'timer-01',
    description: 'How many months your cash would last',
    defaultW: 6,
    defaultH: 2,
    component: RunwayFuelCard,
    props: {
      accounts: p.accounts,
      transactions: p.analyticsTransactions,
      currency: p.preferredCurrency,
      eurToDisplay: p.eurToDisplay,
      onInspect: () => p.onInspect('runway'),
    },
  },
  {
    id: 'merchantPareto',
    name: 'Merchant Pareto',
    icon: 'store-01',
    description: 'Where most of your spending goes',
    defaultW: 6,
    defaultH: 2,
    component: TopMerchantsCapsulesCard,
    props: {
      transactions: p.analyticsTransactions,
      currency: p.preferredCurrency,
      toDisplay: p.eurToDisplay,
      onInspect: () => p.onInspect('topMerchants'),
    },
  },
  {
    id: 'wealthVelocity',
    name: 'Wealth Velocity',
    icon: 'flash',
    description: 'What you saved each month',
    defaultW: 6,
    defaultH: 4,
    component: WealthVelocityAltitudeCard,
    props: {
      transactions: p.analyticsTransactions,
      currency: p.preferredCurrency,
      toDisplay: p.eurToDisplay,
      onInspect: (monthKey?: string) => p.onInspect('wealthVelocity', monthKey),
    },
  },
  {
    id: 'netWorthBridge',
    name: 'Net worth bridge',
    icon: 'git-branch',
    description: 'What moved your net worth over the period',
    defaultW: 12,
    defaultH: 3,
    component: NetWorthBridgeCard,
    props: {
      duration: p.duration,
      accountIds: p.selectedAccountIds,
      onInspect: () => p.onInspect('netWorthBridge'),
    },
  },
  {
    id: 'insights',
    name: 'Insights',
    icon: 'lightbulb',
    description: 'Low balances ahead, idle cash and unusual spending',
    defaultW: 6,
    defaultH: 2,
    component: InsightsRadarStrip,
    props: {
      insights: p.activeInsights,
      onDismiss: p.dismissInsight,
      onNavigate: p.setCurrentPage,
      onInspect: () => p.onInspect('insights'),
    },
  },
  {
    id: 'financialHealth',
    name: 'Financial health',
    icon: 'shield',
    description: 'Overall score across 7 pillars',
    defaultW: 6,
    defaultH: 4,
    component: FinancialHealthBentoCard,
    props: {
      health: p.financialHealth,
      onInspect: (pillarId?: string) => p.onInspect('financialHealth', pillarId),
    },
  },
  {
    id: 'cashFlowSnapshot',
    name: 'Cash flow snapshot',
    icon: 'fast_forward',
    description: 'Today, 30d, 90d & 1Y outlook',
    defaultW: 6,
    defaultH: 3,
    component: CashFlowAltitudeCard,
    props: {
      horizons: p.cashFlowHorizons,
      currency: p.preferredCurrency,
      eurToDisplay: p.eurToDisplay,
      onInspect: (horizonId?: string) => p.onInspect('cashFlowOutlook', horizonId),
    },
  },
  {
    id: 'investmentSnapshot',
    name: 'Investment snapshot',
    icon: 'show_chart',
    description: 'Portfolio value, return & movers',
    defaultW: 6,
    defaultH: 4,
    component: InvestmentSnapshotTreemapCard,
    props: {
      snapshot: p.investmentSnapshot,
      currency: p.preferredCurrency,
      eurToDisplay: p.eurToDisplay,
      onInspect: (sliceLabel?: string) => p.onInspect('investmentSnapshot', sliceLabel),
      onOpenInvestments: () => p.setCurrentPage('Investments'),
    },
  },
];

export const DashboardSummarySection: React.FC<{
  isMobile?: boolean;
  monthInDisplay?: number;
  monthOutDisplay?: number;
  monthSavedPct?: number;
  firstName?: string;
  priorityItems: PriorityItem[];
  aiReady: boolean;
  onOpenAssistant?: (prompt?: string) => void;
  onSelectPriority: (item: PriorityItem) => void;
  showQuickActions: boolean;
  isEditMode: boolean;
  onHideQuickActions: () => void;
  quickActionIds?: string[];
  onQuickActionIdsChange: (ids: string[]) => void;
  onQuickAction: (id: QuickActionId) => void;
  isFirstVisit: boolean;
  setCurrentPage: (page: Page, tab?: string | null) => void;
  openMatches: (filter?: 'all' | 'transfer' | 'bill') => void;
  openReview: () => void;
  totalPendingMatchesCount: number;
  transferCount: number;
  billCount: number;
  likelyCount: number;
  dismissAllMatches: () => void;
  confirmLikelyMatches: () => void;
  netWorthDisplay: number;
  netWorthChangeDisplay: number | null;
  periodLabel: string;
  heroParts: { label: string; value: number }[];
  debtsDisplay: number;
  preferredCurrency: Currency;
  toCategorise: number;
  billsDue: number;
  tasksDue: number;
  onInspect: (kind: OverviewInspectorKind) => void;
}> = ({
  isMobile,
  monthInDisplay,
  monthOutDisplay,
  monthSavedPct,
  firstName,
  priorityItems,
  aiReady,
  onOpenAssistant,
  onSelectPriority,
  showQuickActions,
  isEditMode,
  onHideQuickActions,
  quickActionIds,
  onQuickActionIdsChange,
  onQuickAction,
  isFirstVisit,
  setCurrentPage,
  openMatches,
  openReview,
  transferCount,
  billCount,
  likelyCount,
  confirmLikelyMatches,
  netWorthDisplay,
  netWorthChangeDisplay,
  periodLabel,
  heroParts,
  debtsDisplay,
  preferredCurrency,
  toCategorise,
  billsDue,
  tasksDue,
  onInspect,
}) => (
  <>
    <WelcomePriorityCenter
      firstName={firstName}
      items={priorityItems}
      aiReady={aiReady}
      onSelectPriority={onSelectPriority}
      onOpenBriefing={onOpenAssistant ? () => onOpenAssistant('Give me a concise financial briefing for today: what needs attention, upcoming bills, and my cash outlook.') : undefined}
      asHeading={isMobile ? 'h1' : 'h2'}
      className="!mt-0 md:!mt-2"
    />

    {showQuickActions && (
      <QuickActionsBar
        selectedIds={quickActionIds}
        onChangeSelectedIds={onQuickActionIdsChange}
        onTriggerAction={onQuickAction}
        isEditMode={isEditMode}
        onHide={onHideQuickActions}
        className="!mt-3"
      />
    )}
    <div
      className={`grid gap-6 max-md:gap-3.5 lg:grid-cols-6 ${
        isFirstVisit ? 'crystal-stagger' : ''
      }`}
    >
      <div className="lg:col-span-4">
        <OverviewNetWorthHero
          value={netWorthDisplay}
          change={netWorthChangeDisplay}
          period={periodLabel}
          parts={heroParts}
          debts={debtsDisplay}
          currency={preferredCurrency}
          countUp={!isMobile}
          onInspect={() => onInspect('wealth')}
        />
      </div>
      {isMobile && monthInDisplay !== undefined && monthOutDisplay !== undefined && monthSavedPct !== undefined && (
        <dl className="grid grid-cols-3 divide-x divide-line rounded-[22px] surface-card px-1 py-2.5">
          <div className="min-w-0 px-2 text-center">
            <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted">In</dt>
            <dd className="mt-0.5 truncate text-[0.875rem] font-extrabold tabular-nums text-money-in [&_.amount-fraction]:hidden [&_.amount-integer]:text-money-in [&_.amount-symbol]:text-money-in">
              <Amount value={monthInDisplay} currency={preferredCurrency} />
            </dd>
          </div>
          <div className="min-w-0 px-2 text-center">
            <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted">Out</dt>
            <dd className="mt-0.5 truncate text-[0.875rem] font-extrabold tabular-nums text-ink [&_.amount-fraction]:hidden">
              <Amount value={monthOutDisplay} currency={preferredCurrency} />
            </dd>
          </div>
          <div className="min-w-0 px-2 text-center">
            <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted">Saved</dt>
            <dd className={`mt-0.5 truncate text-[0.875rem] font-extrabold tabular-nums ${monthSavedPct >= 0 ? 'text-money-in' : 'text-money-out'}`}>
              {Math.round(monthSavedPct)}%
            </dd>
          </div>
        </dl>
      )}
      <div className="lg:col-span-2">
        <OverviewNeedsYou
          items={[
            { id: 'categorise', label: 'To categorise', count: toCategorise, onOpen: openReview },
            {
              id: 'transfers',
              label: 'Transfers to match',
              count: transferCount,
              onOpen: () => openMatches('transfer'),
            },
            {
              id: 'bill-matches',
              label: 'Bills to match',
              count: billCount,
              onOpen: () => openMatches('bill'),
            },
            {
              id: 'bills',
              label: 'Bills due soon',
              count: billsDue,
              onOpen: () => setCurrentPage('Schedule & Bills'),
            },
            {
              id: 'tasks',
              label: 'Tasks due',
              count: tasksDue,
              onOpen: () => setCurrentPage('Tasks'),
            },
          ]}
          likelyCount={likelyCount}
          onConfirmLikely={likelyCount > 0 ? confirmLikelyMatches : undefined}
          onInspect={() => onInspect('triage')}
        />
      </div>
    </div>
  </>
);

export const DashboardFilterToolbar: React.FC<{
  isMobile: boolean;
  accounts: Account[];
  selectedAccountIds: string[];
  setSelectedAccountIds: (ids: string[]) => void;
  duration: Duration;
  setDuration: (d: Duration) => void;
  forecastDuration: ForecastDuration;
  setForecastDuration: (d: ForecastDuration) => void;
  showForecast: boolean;
  setShowForecast: (v: boolean) => void;
  showGoals: boolean;
  setShowGoals: (v: boolean) => void;
  showLifeEvents: boolean;
  setShowLifeEvents: (v: boolean) => void;
  onManageLifeEvents: () => void;
  isEditMode: boolean;
  setIsEditMode: (v: boolean) => void;
  setIsAddWidgetModalOpen: (v: boolean) => void;
  setPhoneEditOpen: (v: boolean) => void;
  activeTabLabel: string;
  activeTemplateId?: string;
  customTemplates: DashboardCustomTemplate[];
  onApplyTemplate: (template: DashboardTemplate | DashboardCustomTemplate) => void;
  onSaveCustomTemplate: (name: string) => void;
  onDeleteCustomTemplate: (id: string) => void;
  onRestoreDefaults: () => void;
  showQuickActions: boolean;
  onToggleQuickActions: (show: boolean) => void;
}> = ({
  isMobile,
  accounts,
  selectedAccountIds,
  setSelectedAccountIds,
  duration,
  setDuration,
  forecastDuration,
  setForecastDuration,
  showForecast,
  setShowForecast,
  showGoals,
  setShowGoals,
  showLifeEvents,
  setShowLifeEvents,
  onManageLifeEvents,
  isEditMode,
  setIsEditMode,
  setIsAddWidgetModalOpen,
  setPhoneEditOpen,
  activeTabLabel,
  activeTemplateId,
  customTemplates,
  onApplyTemplate,
  onSaveCustomTemplate,
  onDeleteCustomTemplate,
  onRestoreDefaults,
  showQuickActions,
  onToggleQuickActions,
}) => {
  const [templateName, setTemplateName] = useState('');

  const chartOptions = (close: () => void) => (
    <div className="flex flex-col gap-2">
      <Select
        label="Forecast period"
        options={FORECAST_DURATION_OPTIONS.map(option => ({
          id: option.value,
          label: option.label,
        }))}
        value={forecastDuration}
        onChange={id => setForecastDuration(id as ForecastDuration)}
      />
      <Switch isSelected={showForecast} onChange={setShowForecast}>
        Show forecast
      </Switch>
      <Switch isSelected={showGoals} onChange={setShowGoals}>
        Show goals
      </Switch>
      <Switch isSelected={showLifeEvents} onChange={setShowLifeEvents}>
        Show life events
      </Switch>
      <Button variant="soft" size="sm" icon="flag" onPress={() => { close(); onManageLifeEvents(); }}>
        Manage life events
      </Button>
    </div>
  );

  const templatesContent = (close: () => void) => (
    <div className="flex w-full flex-col gap-3 md:w-72">
      <div className="flex flex-col gap-1">
        <span className="type-label px-1 text-muted">Presets</span>
        {DASHBOARD_TEMPLATES.map(template => {
          const isActive = activeTemplateId === template.id;
          return (
            <button
              key={template.id}
              type="button"
              onClick={() => {
                onApplyTemplate(template);
                close();
              }}
              className={`flex w-full cursor-pointer items-center gap-2.5 rounded-[var(--radius-md)] px-2.5 py-2 text-left transition-colors ${
                isActive ? 'bg-primary-soft text-ink' : 'hover:bg-inset text-ink'
              }`}
            >
              <span className={`flex size-7 shrink-0 items-center justify-center rounded-full ${isActive ? 'bg-primary text-on-primary' : 'bg-inset text-muted'}`}>
                <Icon name={template.icon} size={15} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="type-body-strong block truncate">{template.name}</span>
                <span className="type-caption block truncate text-muted">{template.summary}</span>
              </span>
              {isActive && <Icon name="check" size={16} className="shrink-0 text-primary" />}
            </button>
          );
        })}
      </div>

      {customTemplates.length > 0 && (
        <div className="flex flex-col gap-1 border-t border-line pt-2">
          <span className="type-label px-1 text-muted">Saved</span>
          {customTemplates.map(template => {
            const isActive = activeTemplateId === template.id;
            return (
              <div key={template.id} className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    onApplyTemplate(template);
                    close();
                  }}
                  className={`flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-[var(--radius-md)] px-2.5 py-2 text-left transition-colors ${
                    isActive ? 'bg-primary-soft text-ink' : 'hover:bg-inset text-ink'
                  }`}
                >
                  <Icon name={template.icon || 'dashboard-square-02'} size={15} className={isActive ? 'shrink-0 text-primary' : 'shrink-0 text-muted'} />
                  <span className="type-body-strong truncate">{template.name}</span>
                  {isActive && <Icon name="check" size={15} className="ml-auto shrink-0 text-primary" />}
                </button>
                <IconButton
                  icon="delete"
                  label={`Delete ${template.name}`}
                  onPress={() => onDeleteCustomTemplate(template.id)}
                />
              </div>
            );
          })}
        </div>
      )}

      <form
        className="flex items-center gap-1.5 border-t border-line pt-2.5"
        onSubmit={e => {
          e.preventDefault();
          const trimmed = templateName.trim();
          if (!trimmed) return;
          onSaveCustomTemplate(trimmed);
          setTemplateName('');
        }}
      >
        <input
          type="text"
          value={templateName}
          onChange={e => setTemplateName(e.target.value)}
          placeholder="Save layout as..."
          aria-label="Save current layout as template"
          className={`${controlStyles} h-9 flex-1 px-2.5 text-sm font-medium max-md:text-base`}
        />
        <Button type="submit" variant="soft" size="sm" isDisabled={!templateName.trim()}>
          Save
        </Button>
      </form>

      <div className="border-t border-line pt-2">
        <Button
          block
          variant="ghost"
          size="sm"
          icon="restore"
          onPress={() => {
            onRestoreDefaults();
            close();
          }}
        >
          Restore {activeTabLabel} defaults
        </Button>
      </div>
    </div>
  );

  return (
    <div className={isMobile ? 'relative z-30 flex items-center justify-between gap-1.5 overflow-x-auto no-scrollbar' : 'relative z-30 flex flex-wrap items-center justify-between gap-2'}>
      {isMobile ? (
        <Popover
          title="Filters"
          trigger={
            <AriaButton className="inline-flex h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-line-strong bg-surface px-3.5 text-[0.8125rem] font-bold text-ink">
              <Icon name="filter_list" size={18} />
              Filter
            </AriaButton>
          }
        >
          {close => (
          <div className="flex flex-col gap-4">
            <MultiSelect
              label="Accounts"
              options={sortAccountsByType(accounts).map(account => ({
                id: account.id,
                label: account.name,
                group: account.status === 'closed' ? 'Closed' : account.type,
              }))}
              value={selectedAccountIds}
              onChange={setSelectedAccountIds}
            />
            <Select
              label="Period"
              options={DURATION_OPTIONS.map(option => ({ id: option.value, label: option.label }))}
              value={duration}
              onChange={id => setDuration(id as Duration)}
            />
            {chartOptions(close)}
          </div>
          )}
        </Popover>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <MultiAccountFilter
            accounts={accounts}
            selectedAccountIds={selectedAccountIds}
            setSelectedAccountIds={setSelectedAccountIds}
          />
          <DurationFilter selectedDuration={duration} onDurationChange={setDuration} />
          <Popover
            title="Chart options"
            trigger={<IconButton icon="more-horizontal" label="Chart options" />}
          >
            {close => <div className="w-64">{chartOptions(close)}</div>}
          </Popover>
        </div>
      )}
      <div className={isMobile ? 'flex shrink-0 items-center gap-1' : 'flex items-center gap-2'}>
        <Popover
          title="Dashboard templates"
          placement="bottom end"
          trigger={
            <Button variant="ghost" icon="layout_alt" className={isMobile ? 'px-2.5 text-[0.8125rem]' : undefined}>
              {isMobile ? 'Layout' : 'Templates'}
            </Button>
          }
        >
          {close => templatesContent(close)}
        </Popover>
        {isEditMode && (
          <>
            <Button
              variant={showQuickActions ? 'soft' : 'ghost'}
              icon={showQuickActions ? 'visibility' : 'visibility_off'}
              onPress={() => onToggleQuickActions(!showQuickActions)}
            >
              Quick actions
            </Button>
            <Button variant="secondary" icon="add" onPress={() => setIsAddWidgetModalOpen(true)}>
              Add widget
            </Button>
          </>
        )}
        {isMobile ? (
          <Button
            variant="ghost"
            icon="dashboard-square-edit"
            className="px-2.5 text-[0.8125rem]"
            onPress={() => setPhoneEditOpen(true)}
          >
            Customise
          </Button>
        ) : (
          <Button
            variant={isEditMode ? 'primary' : 'ghost'}
            icon={isEditMode ? 'check' : 'dashboard-square-edit'}
            onPress={() => setIsEditMode(!isEditMode)}
          >
            {isEditMode ? 'Done' : 'Customise'}
          </Button>
        )}
      </div>
    </div>
  );
};
