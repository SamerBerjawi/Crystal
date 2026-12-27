import React, { useId, useMemo, useState } from 'react';
import { area as d3Area, curveMonotoneX, line as d3Line } from 'd3-shape';
import type {
  Account,
  BillPayment,
  Budget,
  Category,
  Currency,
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
} from '../../../types';
import type { SafeToSpend } from '../../../utils/safeToSpend';
import type { OpportunityItem } from '../../../utils/opportunitiesModel';
import type { CashFlowHorizonItem, TimelineDayGroup } from '../../../utils/dashboardPhase4Model';
import type { ResolvedWatchlistEntry, WatchlistPickerOption } from '../../../utils/watchlistModel';
import type { Insight } from '../../../utils/insightsModel';
import type { HorizonNext30 } from '../../CashHorizonWidget';
import type { CreditCardStatementEntry } from '../upcoming/StatementsCircuitCard';
import {
  CashFlowOutlookInspector,
  InsightsInboxInspector,
  Next30Inspector,
  RunwayInspector,
  StatementsCycleInspector,
  TodayAgendaInspector,
} from '../upcoming/UpcomingInspectors';
import { CashflowSankeyInspector, MoneyFlowInspector, PeriodFlowInspector, SpendingCalendarInspector, SpendingCategoriesInspector, TopMerchantsInspector, TransactionMapInspector } from '../spending/SpendingInspectors';
import { AssetAllocationInspector, FinancialHealthInspector, GoalsInspector, InvestmentSnapshotInspector, KeyRatiosInspector, NetWorthBridgeInspector, WealthVelocityInspector } from '../wealth/WealthInspectors';
import type { AssetGroupEntry } from '../wealth/AssetAllocationOrbitalCard';
import type { KeyRatiosData } from '../wealth/KeyRatiosVitalsCard';
import type { FinancialHealthResult } from '../../../utils/financialHealthModel';
import type { InvestmentSnapshotResult } from '../../../utils/dashboardPhase5Model';
import type { FlowBucket } from '../../PeriodFlowWidget';
import type { HeroPart, NeedsYouItem } from '../../ui/Summaries';
import {
  accountCardKind,
  accountHasCard,
  computeAccount90dSparkline,
  isLiquidAccount,
  latestTransactions,
} from '../../../utils/accountsModel';
import { holdsMoney } from '../../../utils/accountScope';
import { convertToMain, getMainCurrency, parseLocalDate, safeRound } from '../../../utils';
import { DURATION_OPTIONS, FORECAST_DURATION_OPTIONS } from '../../../constants';
import { SidePanel } from '../../ui/Overlays';
import { Button } from '../../ui/Actions';
import { Amount } from '../../ui/Money';
import { Sparkline } from '../../ui/Display';
import { Switch } from '../../ui/Fields';
import { AccountMark } from '../../ui/Summaries';
import { MerchantLogo } from '../../EntityIcon';
import CardFace from '../../CardFace';
import Icon from '../../ui/Icon';
import { cn } from '../../../lib/utils';

export type OverviewInspectorKind =
  | 'wealth'
  | 'triage'
  | 'safeToSpend'
  | 'netWorth'
  | 'accounts'
  | 'activity'
  | 'cards'
  | 'snapshot'
  | 'opportunities'
  | 'timeline'
  | 'watchlist'
  | 'cashFlowOutlook'
  | 'next30'
  | 'runway'
  | 'insights'
  | 'statements'
  | 'todayAgenda'
  | 'moneyFlow'
  | 'periodFlow'
  | 'topMerchants'
  | 'spendingCalendar'
  | 'categories'
  | 'cashflowSankey'
  | 'transactionMap'
  | 'financialHealth'
  | 'investmentSnapshot'
  | 'keyRatios'
  | 'netWorthBridge'
  | 'assetAllocation'
  | 'goals'
  | 'wealthVelocity';

export interface WatchlistInspectorData {
  entries: ResolvedWatchlistEntry[];
  options: WatchlistPickerOption[];
  onAdd: (kind: WatchlistItemKind, refId: string) => void;
  onRemove: (id: string) => void;
  onMove: (id: string, step: number) => void;
  onPinDefaults: () => void;
}

export interface FinancialSnapshotInspectorData {
  netWorth: number;
  cashAvailable: number;
  assets: number;
  liabilities: number;
  investments: number;
  monthlyIncome: number;
  monthlyExpenses: number;
  savingsRate: number;
  netWorthDelta?: number | null;
  periodLabel: string;
  incomeDeltaBadge?: string | null;
  expenseDeltaBadge?: string | null;
  savingsDeltaBadge?: string | null;
}

export interface OverviewInspectorsProps {
  active: { kind: OverviewInspectorKind; cardId?: string } | null;
  onClose: () => void;
  // Shared
  currency: Currency;
  accounts: Account[];
  transactions: Transaction[];
  recentTransactions: DisplayTransaction[];
  conversionRates?: Partial<Record<Currency, number>>;
  toDisplay: (amount: number, from: Currency) => number;
  eurToDisplay: (eur: number) => number;
  displayToEur: (val: number) => number;
  onOpenAccount: (id: string) => void;
  setCurrentPage: (page: Page, tab?: string | null) => void;
  onAddTransaction: () => void;
  onTransactionClick: (tx: DisplayTransaction) => void;
  onQuickCategorize: (tx: DisplayTransaction, categoryName: string) => void;
  expenseCategories: Category[];
  // Wealth hero
  netWorthDisplay: number;
  netWorthChangeDisplay: number | null;
  periodLabel: string;
  heroParts: HeroPart[];
  debtsDisplay: number;
  // Triage
  needsYouItems: NeedsYouItem[];
  likelyCount: number;
  onConfirmLikely: () => void;
  // Safe to spend
  safeToSpend: SafeToSpend;
  onCushionChange: (amountEur: number) => void;
  // Net worth trajectory
  netWorthData: { name: string; value?: number; forecast?: number }[];
  goals: FinancialGoal[];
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
  // Financial snapshot
  snapshot?: FinancialSnapshotInspectorData;
  // Opportunities
  opportunities?: OpportunityItem[];
  // Financial timeline
  timelineDays?: TimelineDayGroup[];
  // Watchlist
  watchlist?: WatchlistInspectorData;
  // Coming Up inspectors
  cashFlowHorizons?: CashFlowHorizonItem[];
  next30?: HorizonNext30;
  lowestBalanceForecasts?: { period: string; lowestBalance: number; date: string }[];
  activeInsights?: Insight[];
  onDismissInsight?: (id: string) => void;
  creditCardStatements?: CreditCardStatementEntry[];
  agendaTasks?: Task[];
  agendaRecurring?: RecurringTransaction[];
  agendaBills?: BillPayment[];
  agendaOverrides?: RecurringTransactionOverride[];
  onAgendaTaskUpdate?: (task: Task) => void;
  onAgendaProcessItem?: (item: RecurringTransaction | BillPayment) => void;
  analyticsSelectedAccountIds?: string[];
  onCategoryClick?: (categoryName: string) => void;
  periodFlow?: {
    income: number;
    expenses: number;
    incomeChange: string | null;
    expenseChange: string | null;
    buckets: FlowBucket[];
  };
  calendarTransactions?: Transaction[];
  onCalendarDay?: (date: string) => void;
  budgets?: Budget[];
  onBudgetClick?: () => void;
  filteredTransactions?: Transaction[];
  incomeCategories?: Category[];
  financialHealth?: FinancialHealthResult;
  investmentSnapshot?: InvestmentSnapshotResult;
  keyRatiosData?: KeyRatiosData;
  assetAllocation?: {
    assetGroups: Record<string, AssetGroupEntry>;
    liabilityGroups: Record<string, AssetGroupEntry>;
    totalAssets: number;
    totalDebt: number;
  };
}

const TITLES: Record<OverviewInspectorKind, { title: string; description: string }> = {
  wealth: { title: 'Net worth', description: 'Balance sheet breakdown' },
  triage: { title: 'Needs you', description: 'Unified action queue' },
  safeToSpend: { title: 'Safe to spend', description: 'Cushion, bills & what-if check' },
  netWorth: { title: 'Net worth trajectory', description: 'History, forecast & floor' },
  accounts: { title: 'Accounts', description: 'Balances, segments & 90-day trends' },
  activity: { title: 'Recent activity', description: 'Search, filter & quick categorise' },
  cards: { title: 'Cards', description: 'Limits, cycles & recent charges' },
  snapshot: { title: 'Financial snapshot', description: 'Balance sheet, ratios & cash flow' },
  opportunities: { title: 'Opportunities', description: 'Ranked money moves & rationale' },
  timeline: { title: 'Financial timeline', description: 'Past, today & upcoming money stream' },
  watchlist: { title: 'Watchlist', description: 'Pin, reorder & manage tracked items' },
  cashFlowOutlook: { title: 'Cash flow outlook', description: 'Today, 30d, 90d & 1Y floor and confidence' },
  next30: { title: 'Next 30 days', description: 'Inflows, outflows & buffer risk' },
  runway: { title: 'Financial runway', description: 'Survival stress-test & burn drivers' },
  insights: { title: 'Insights', description: 'Alerts, watch items & wins' },
  statements: { title: 'Statement cycles', description: 'Last, current & next statement periods' },
  todayAgenda: { title: 'Today & upcoming', description: 'Bills, recurring items, tasks & goals' },
  moneyFlow: { title: 'Money flow', description: 'Inflows, outflows, categories & cash trend' },
  periodFlow: { title: 'Period flow', description: 'Income vs spending comparison & stretches' },
  topMerchants: { title: 'Top merchants', description: 'Concentration, visit counts & average tickets' },
  spendingCalendar: { title: 'Spending calendar', description: 'No-spend streaks, weekday rhythm & peak days' },
  categories: { title: 'Spending by category', description: 'Budgets, pace & usual comparisons' },
  cashflowSankey: { title: 'Cash flow', description: 'Income sources, outflows & savings rate' },
  transactionMap: { title: 'Spending map', description: 'Top places by transaction count & spend' },
  financialHealth: { title: 'Financial health', description: 'Weighted 7-pillar score, formulas, and next moves' },
  investmentSnapshot: { title: 'Investment snapshot', description: 'Portfolio allocation, top holdings, movers & dividends' },
  keyRatios: { title: 'Key ratios', description: 'Benchmarks, thresholds & underlying cash math' },
  netWorthBridge: { title: 'Net worth bridge', description: 'What moved your net worth from start to end' },
  assetAllocation: { title: 'Asset allocation', description: 'Assets, debts & net equity breakdown' },
  goals: { title: 'Goals', description: 'Active milestones, monthly pace & completed goals' },
  wealthVelocity: { title: 'Wealth velocity', description: 'Monthly savings pace, 3-month average & annualized rate' },
};

const shortIso = (iso: string) =>
  parseLocalDate(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

/** Convex 3-tap corner softening so monotone cubic curves round corners gently with zero overshoot. */
function softenSeries(vals: number[], pinnedIndices: Set<number>, passes = 1): number[] {
  let curr = vals.slice();
  const n = curr.length;
  if (n < 3) return curr;
  for (let p = 0; p < passes; p++) {
    const next = curr.slice();
    for (let i = 1; i < n - 1; i++) {
      if (pinnedIndices.has(i)) continue;
      next[i] = 0.15 * curr[i - 1] + 0.7 * curr[i] + 0.15 * curr[i + 1];
    }
    curr = next;
  }
  return curr;
}

export const OverviewInspectors: React.FC<OverviewInspectorsProps> = props => {
  const { active, onClose } = props;
  const meta = active ? TITLES[active.kind] : TITLES.wealth;

  return (
    <SidePanel
      isOpen={!!active}
      onClose={onClose}
      title={meta.title}
      description={meta.description}
      width={480}
      mobileHeight={active?.kind && ['wealth', 'triage', 'runway', 'keyRatios'].includes(active.kind) ? 'content' : 'full'}
    >
      {active?.kind === 'wealth' && <WealthInspectorBody {...props} />}
      {active?.kind === 'triage' && <TriageInspectorBody {...props} />}
      {active?.kind === 'safeToSpend' && <SafeToSpendInspectorBody {...props} />}
      {active?.kind === 'netWorth' && <NetWorthInspectorBody {...props} />}
      {active?.kind === 'accounts' && <AccountsInspectorBody {...props} />}
      {active?.kind === 'activity' && <ActivityInspectorBody {...props} />}
      {active?.kind === 'cards' && <CardsInspectorBody {...props} initialCardId={active.cardId} />}
      {active?.kind === 'snapshot' && props.snapshot && (
        <SnapshotInspectorBody
          data={props.snapshot}
          currency={props.currency}
          onNavigate={page => {
            props.onClose();
            props.setCurrentPage(page);
          }}
        />
      )}
      {active?.kind === 'opportunities' && (
        <OpportunitiesInspectorBody
          items={props.opportunities ?? []}
          currency={props.currency}
          eurToDisplay={props.eurToDisplay}
          highlightedId={active.cardId}
          onNavigate={page => {
            props.onClose();
            props.setCurrentPage(page);
          }}
        />
      )}
      {active?.kind === 'timeline' && (
        <TimelineInspectorBody
          days={props.timelineDays ?? []}
          currency={props.currency}
          eurToDisplay={props.eurToDisplay}
          onOpenTransactions={() => {
            props.onClose();
            props.setCurrentPage('Transactions');
          }}
          onOpenPlanning={() => {
            props.onClose();
            props.setCurrentPage('Forecasting');
          }}
        />
      )}
      {active?.kind === 'watchlist' && props.watchlist && (
        <WatchlistInspectorBody
          data={props.watchlist}
          currency={props.currency}
          eurToDisplay={props.eurToDisplay}
          onOpenAccount={id => {
            props.onClose();
            props.onOpenAccount(id);
          }}
          onNavigate={page => {
            props.onClose();
            props.setCurrentPage(page);
          }}
        />
      )}
      {active?.kind === 'cashFlowOutlook' && (
        <CashFlowOutlookInspector
          horizons={props.cashFlowHorizons ?? []}
          initialHorizonId={active.cardId}
          currency={props.currency}
          eurToDisplay={props.eurToDisplay}
          onNavigate={page => {
            props.onClose();
            props.setCurrentPage(page);
          }}
        />
      )}
      {active?.kind === 'next30' && props.next30 && (
        <Next30Inspector
          next30={props.next30}
          forecasts={props.lowestBalanceForecasts ?? []}
          currency={props.currency}
          eurToDisplay={props.eurToDisplay}
          onNavigate={page => {
            props.onClose();
            props.setCurrentPage(page);
          }}
        />
      )}
      {active?.kind === 'runway' && (
        <RunwayInspector
          accounts={props.accounts}
          transactions={props.transactions}
          currency={props.currency}
          eurToDisplay={props.eurToDisplay}
          onOpenAccount={id => {
            props.onClose();
            props.onOpenAccount(id);
          }}
        />
      )}
      {active?.kind === 'insights' && (
        <InsightsInboxInspector
          insights={props.activeInsights ?? []}
          onDismiss={props.onDismissInsight ?? (() => {})}
          onNavigate={page => {
            props.onClose();
            props.setCurrentPage(page);
          }}
        />
      )}
      {active?.kind === 'statements' && (
        <StatementsCycleInspector
          statements={props.creditCardStatements ?? []}
          initialAccountId={active.cardId}
          onOpenAccount={id => {
            props.onClose();
            props.onOpenAccount(id);
          }}
        />
      )}
      {active?.kind === 'todayAgenda' && (
        <TodayAgendaInspector
          tasks={props.agendaTasks ?? []}
          recurringTransactions={props.agendaRecurring ?? []}
          bills={props.agendaBills ?? []}
          goals={props.goals}
          overrides={props.agendaOverrides ?? []}
          currency={props.currency}
          eurToDisplay={props.eurToDisplay}
          onTaskUpdate={props.onAgendaTaskUpdate ?? (() => {})}
          onProcessItem={props.onAgendaProcessItem ?? (() => {})}
          onNavigate={page => {
            props.onClose();
            props.setCurrentPage(page);
          }}
        />
      )}
      {active?.kind === 'moneyFlow' && (
        <MoneyFlowInspector
          accounts={props.accounts}
          transactions={props.transactions}
          selectedAccountIds={props.analyticsSelectedAccountIds ?? props.accounts.map(a => a.id)}
          expenseCategories={props.expenseCategories}
          currency={props.currency}
          eurToDisplay={props.eurToDisplay}
          onCategoryClick={categoryName => {
            props.onClose();
            props.onCategoryClick?.(categoryName);
          }}
          onOpenTransactions={() => {
            props.onClose();
            props.setCurrentPage('Transactions');
          }}
        />
      )}
      {active?.kind === 'periodFlow' && props.periodFlow && (
        <PeriodFlowInspector
          income={props.periodFlow.income}
          expenses={props.periodFlow.expenses}
          incomeChange={props.periodFlow.incomeChange}
          expenseChange={props.periodFlow.expenseChange}
          buckets={props.periodFlow.buckets}
          currency={props.currency}
          onOpenTransactions={() => {
            props.onClose();
            props.setCurrentPage('Transactions');
          }}
        />
      )}
      {active?.kind === 'topMerchants' && (
        <TopMerchantsInspector
          transactions={props.transactions}
          currency={props.currency}
          eurToDisplay={props.eurToDisplay}
          onOpenTransactions={() => {
            props.onClose();
            props.setCurrentPage('Transactions');
          }}
        />
      )}
      {active?.kind === 'spendingCalendar' && (
        <SpendingCalendarInspector
          transactions={props.calendarTransactions ?? props.transactions}
          currency={props.currency}
          eurToDisplay={props.eurToDisplay}
          onDayClick={date => {
            props.onClose();
            props.onCalendarDay?.(date);
          }}
          onOpenTransactions={() => {
            props.onClose();
            props.setCurrentPage('Transactions');
          }}
        />
      )}
      {active?.kind === 'financialHealth' && props.financialHealth && (
        <FinancialHealthInspector
          health={props.financialHealth}
          initialPillarId={active.cardId}
          onNavigate={page => {
            props.onClose();
            props.setCurrentPage(page);
          }}
        />
      )}
      {active?.kind === 'investmentSnapshot' && props.investmentSnapshot && (
        <InvestmentSnapshotInspector
          snapshot={props.investmentSnapshot}
          currency={props.currency}
          eurToDisplay={props.eurToDisplay}
          initialSliceLabel={active.cardId}
          onOpenInvestments={() => {
            props.onClose();
            props.setCurrentPage('Investments');
          }}
        />
      )}
      {active?.kind === 'keyRatios' && props.keyRatiosData && (
        <KeyRatiosInspector
          data={props.keyRatiosData}
          currency={props.currency}
          eurToDisplay={props.eurToDisplay}
          initialRatioId={active.cardId}
          onNavigate={page => {
            props.onClose();
            props.setCurrentPage(page);
          }}
        />
      )}
      {active?.kind === 'netWorthBridge' && (
        <NetWorthBridgeInspector
          duration={props.duration}
          accountIds={props.analyticsSelectedAccountIds ?? props.accounts.map(a => a.id)}
          onNavigate={page => {
            props.onClose();
            props.setCurrentPage(page);
          }}
        />
      )}
      {active?.kind === 'assetAllocation' && props.assetAllocation && (
        <AssetAllocationInspector
          assetGroups={props.assetAllocation.assetGroups}
          liabilityGroups={props.assetAllocation.liabilityGroups}
          totalAssets={props.assetAllocation.totalAssets}
          totalDebt={props.assetAllocation.totalDebt}
          currency={props.currency}
          toDisplay={props.eurToDisplay}
          initialTab={active.cardId}
          onNavigate={page => {
            props.onClose();
            props.setCurrentPage(page);
          }}
        />
      )}
      {active?.kind === 'goals' && (
        <GoalsInspector
          goals={props.goals}
          currency={props.currency}
          toDisplay={props.toDisplay}
          initialGoalId={active.cardId}
          onOpenGoals={() => {
            props.onClose();
            props.setCurrentPage('Goals');
          }}
        />
      )}
      {active?.kind === 'wealthVelocity' && (
        <WealthVelocityInspector
          transactions={props.filteredTransactions ?? props.transactions}
          currency={props.currency}
          toDisplay={props.eurToDisplay}
          initialMonthKey={active.cardId}
          onNavigate={page => {
            props.onClose();
            props.setCurrentPage(page);
          }}
        />
      )}
      {active?.kind === 'categories' && (
        <SpendingCategoriesInspector
          selectedAccountIds={props.analyticsSelectedAccountIds ?? props.accounts.map(a => a.id)}
          budgets={props.budgets ?? []}
          transactions={props.transactions}
          expenseCategories={props.expenseCategories}
          accounts={props.accounts}
          duration={props.duration}
          currency={props.currency}
          onCategoryClick={name => {
            props.onClose();
            props.onCategoryClick?.(name);
          }}
          onBudgetClick={() => {
            props.onClose();
            props.onBudgetClick?.();
          }}
          onOpenTransactions={() => {
            props.onClose();
            props.setCurrentPage('Transactions');
          }}
        />
      )}
      {active?.kind === 'cashflowSankey' && (
        <CashflowSankeyInspector
          transactions={props.filteredTransactions ?? props.transactions}
          incomeCategories={props.incomeCategories ?? []}
          expenseCategories={props.expenseCategories}
          currency={props.currency}
          onOpenTransactions={() => {
            props.onClose();
            props.setCurrentPage('Transactions');
          }}
        />
      )}
      {active?.kind === 'transactionMap' && (
        <TransactionMapInspector
          transactions={props.filteredTransactions ?? props.transactions}
          currency={props.currency}
          eurToDisplay={props.eurToDisplay}
          onOpenTransactions={() => {
            props.onClose();
            props.setCurrentPage('Transactions');
          }}
        />
      )}
    </SidePanel>
  );
};

/* ---------- 1. Wealth Balance Sheet Inspector ---------- */
const WealthInspectorBody: React.FC<OverviewInspectorsProps> = ({
  netWorthDisplay,
  netWorthChangeDisplay,
  periodLabel,
  heroParts,
  debtsDisplay,
  currency,
  setCurrentPage,
  onClose,
}) => {
  const totalAssets = heroParts.reduce((s, p) => s + Math.max(0, p.value), 0);
  const absDebt = Math.abs(debtsDisplay);
  const gross = totalAssets + absDebt;
  const equityPct = gross > 0 ? Math.round((totalAssets / gross) * 100) : 100;
  const colors = ['#34D399', '#38BDF8', '#FBBF24', '#FB7185'];

  return (
    <div className="space-y-5">
      <div className="rounded-[22px] border border-line bg-inset/60 p-5 space-y-3">
        <p className="type-caption text-muted">Total net worth</p>
        <p className="tabular-nums text-4xl font-bold tracking-tight text-ink">
          <Amount value={netWorthDisplay} currency={currency} />
        </p>
        {netWorthChangeDisplay !== null && (
          <p className={cn('type-caption font-semibold', netWorthChangeDisplay >= 0 ? 'text-money-in' : 'text-money-out')}>
            <Amount value={netWorthChangeDisplay} currency={currency} tone="flow" /> {periodLabel}
          </p>
        )}
        {gross > 0 && (
          <div className="flex h-2.5 w-full gap-1 overflow-hidden rounded-full bg-line/60 p-0.5">
            {heroParts.map((p, idx) =>
              p.value > 0 ? (
                <span key={p.label} className="h-full rounded-full" style={{ width: `${(p.value / gross) * 100}%`, backgroundColor: colors[idx % 3] }} />
              ) : null
            )}
            {absDebt > 0 && (
              <span className="h-full rounded-full" style={{ width: `${(absDebt / gross) * 100}%`, backgroundColor: colors[3] }} />
            )}
          </div>
        )}
        <div className="grid grid-cols-3 gap-2 border-t border-line pt-3 text-xs">
          <div><div className="text-muted">Assets</div><div className="mt-0.5 font-bold tabular-nums text-ink"><Amount value={totalAssets} currency={currency} /></div></div>
          <div><div className="text-muted">Debts</div><div className="mt-0.5 font-bold tabular-nums text-money-out"><Amount value={absDebt > 0 ? -absDebt : 0} currency={currency} /></div></div>
          <div><div className="text-muted">Equity</div><div className="mt-0.5 font-bold tabular-nums text-money-in">{equityPct}%</div></div>
        </div>
      </div>

      <ul className="divide-y divide-line overflow-hidden rounded-[20px] border border-line">
        {heroParts.map((p, idx) => {
          const share = totalAssets > 0 ? ((Math.max(0, p.value) / totalAssets) * 100).toFixed(1) : '0.0';
          return (
            <li key={p.label} className="flex items-center justify-between px-4 py-3 text-sm">
              <span className="flex items-center gap-2.5">
                <span className="size-2.5 rounded-full" style={{ backgroundColor: colors[idx % 3] }} />
                <span className="font-semibold text-ink">{p.label}</span>
                <span className="text-xs text-muted">{share}%</span>
              </span>
              <Amount value={p.value} currency={currency} className="font-bold tabular-nums text-ink" />
            </li>
          );
        })}
        <li className="flex items-center justify-between px-4 py-3 text-sm">
          <span className="flex items-center gap-2.5">
            <span className="size-2.5 rounded-full" style={{ backgroundColor: colors[3] }} />
            <span className="font-semibold text-ink">Debts</span>
          </span>
          <Amount value={absDebt > 0 ? -absDebt : 0} currency={currency} tone="loss" className="font-bold tabular-nums" />
        </li>
      </ul>

      <div className="grid grid-cols-2 gap-2.5">
        <Button variant="secondary" onPress={() => { onClose(); setCurrentPage('Accounts'); }}>Open Accounts</Button>
        <Button variant="primary" onPress={() => { onClose(); setCurrentPage('Investments'); }}>Open Investments</Button>
      </div>
    </div>
  );
};

/* ---------- 2. Unified Triage Inspector ---------- */
const TriageInspectorBody: React.FC<OverviewInspectorsProps> = ({
  needsYouItems,
  likelyCount,
  onConfirmLikely,
  onClose,
}) => {
  const waiting = needsYouItems.filter(item => item.count > 0);

  return (
    <div className="space-y-4">
      {likelyCount > 0 && (
        <Button
          block
          variant="primary"
          size="lg"
          onPress={() => {
            onClose();
            onConfirmLikely();
          }}
        >
          Confirm {likelyCount} likely match{likelyCount === 1 ? '' : 'es'}
        </Button>
      )}
      {waiting.length === 0 ? (
        <div className="rounded-[22px] border border-money-in/25 bg-money-in-soft/50 p-6 text-center">
          <p className="text-xl font-bold text-money-in">All clear</p>
          <p className="mt-1 text-xs text-muted">Bills, categories, transfers and tasks are all caught up.</p>
        </div>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-[20px] border border-line">
          {waiting.map(item => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  item.onOpen();
                }}
                className="flex min-h-14 w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-inset"
              >
                <span className="font-semibold text-ink">{item.label}</span>
                <span className="flex items-center gap-2">
                  <span className="rounded-full bg-inset px-2.5 py-0.5 text-xs font-bold tabular-nums text-ink">
                    {item.count}
                  </span>
                  <Icon name="ChevronRight" size={16} className="text-muted" />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

/* ---------- 3. Safe to Spend Inspector ---------- */
const SafeToSpendInspectorBody: React.FC<OverviewInspectorsProps> = ({
  safeToSpend,
  currency,
  eurToDisplay,
  displayToEur,
  onCushionChange,
  onOpenAccount,
  onClose,
}) => {
  const [simulatedPaid, setSimulatedPaid] = useState<Set<string>>(() => new Set());
  const [whatIfRaw, setWhatIfRaw] = useState('');

  const displayCushion = Math.round(eurToDisplay(safeToSpend.cushion));
  const sliderMax = Math.max(1500, Math.ceil((displayCushion + 500) / 500) * 500);

  const paidBackEur = safeToSpend.payments.reduce((sum, p, i) => {
    const key = `${p.date}-${p.description}-${i}`;
    return simulatedPaid.has(key) ? sum + p.amount : sum;
  }, 0);

  const adjustedUpcomingEur = Math.max(0, safeToSpend.upcoming - paidBackEur);
  const adjustedAmountEur = safeRound(safeToSpend.cash - adjustedUpcomingEur - safeToSpend.cushion, 2);
  const adjustedPerDayEur = adjustedAmountEur > 0 ? safeRound(adjustedAmountEur / safeToSpend.daysLeft, 2) : 0;

  const whatIfEur = displayToEur(Math.max(0, Number(whatIfRaw.replace(',', '.')) || 0));
  const afterWhatIfEur = safeRound(adjustedAmountEur - whatIfEur, 2);
  const afterWhatIfPerDayEur = afterWhatIfEur > 0 ? safeRound(afterWhatIfEur / safeToSpend.daysLeft, 2) : 0;

  const cashDisplay = Math.max(1, eurToDisplay(safeToSpend.cash));
  const safePct = adjustedAmountEur > 0 ? Math.max(4, Math.round((eurToDisplay(adjustedAmountEur) / cashDisplay) * 100)) : 0;
  const billsPct = Math.round((eurToDisplay(adjustedUpcomingEur) / cashDisplay) * 100);
  const cushionPct = Math.max(0, 100 - safePct - billsPct);

  const togglePaid = (key: string) => {
    setSimulatedPaid(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <div className="space-y-5">
      <div className="rounded-[22px] border border-line bg-inset/60 p-5 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="type-caption text-muted">Available to spend</p>
            <p className={cn('tabular-nums text-4xl font-bold tracking-tight', adjustedAmountEur < 0 ? 'text-money-out' : 'text-ink')}>
              <Amount value={eurToDisplay(adjustedAmountEur)} currency={currency} />
            </p>
          </div>
          <span className={cn('rounded-full px-3 py-1 text-xs font-bold tabular-nums', adjustedAmountEur < 0 ? 'bg-money-out-soft text-money-out' : 'bg-money-in-soft text-money-in')}>
            {adjustedAmountEur < 0 ? 'Over budget' : <><Amount value={eurToDisplay(adjustedPerDayEur)} currency={currency} /> / day</>}
          </span>
        </div>
        <div className="flex h-2.5 w-full gap-1 overflow-hidden rounded-full bg-line/60 p-0.5">
          <div className="h-full rounded-full bg-emerald-500 transition-all duration-300" style={{ width: `${safePct}%` }} />
          <div className="h-full rounded-full bg-sky-500 transition-all duration-300" style={{ width: `${billsPct}%` }} />
          <div className="h-full rounded-full bg-amber-400 transition-all duration-300" style={{ width: `${cushionPct}%` }} />
        </div>
        <div className="grid grid-cols-3 gap-2 text-xs">
          <div><div className="text-muted">Cash</div><div className="font-bold tabular-nums text-ink"><Amount value={eurToDisplay(safeToSpend.cash)} currency={currency} /></div></div>
          <div><div className="text-muted">Bills</div><div className="font-bold tabular-nums text-ink"><Amount value={eurToDisplay(-adjustedUpcomingEur)} currency={currency} /></div></div>
          <div><div className="text-muted">Cushion</div><div className="font-bold tabular-nums text-ink"><Amount value={eurToDisplay(-safeToSpend.cushion)} currency={currency} /></div></div>
        </div>
      </div>

      {/* Safety Cushion Slider */}
      <div className="rounded-[20px] border border-line p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-ink">Safety cushion</h3>
            <p className="text-xs text-muted">Held back before calculating safe spend</p>
          </div>
          <span className="tabular-nums text-base font-bold text-ink">
            <Amount value={eurToDisplay(safeToSpend.cushion)} currency={currency} />
          </span>
        </div>
        <input
          type="range"
          min={0}
          max={sliderMax}
          step={50}
          value={Math.min(sliderMax, Math.max(0, displayCushion))}
          aria-label="Safety cushion amount"
          onChange={e => onCushionChange(Math.round(displayToEur(Number(e.target.value)) * 100) / 100)}
          className="h-2 w-full cursor-pointer accent-primary"
        />
        <div className="flex gap-2">
          {[0, 250, 500, 1000].map(preset => (
            <button
              key={preset}
              type="button"
              onClick={() => onCushionChange(Math.round(displayToEur(preset) * 100) / 100)}
              className={cn(
                'flex-1 cursor-pointer rounded-full py-1.5 text-xs font-bold transition-colors',
                Math.abs(displayCushion - preset) < 1
                  ? 'bg-primary text-on-primary'
                  : 'bg-inset text-ink hover:bg-line'
              )}
            >
              {preset === 0 ? '0' : preset.toLocaleString()}
            </button>
          ))}
        </div>
      </div>

      {/* What-If Simulator */}
      <div className="rounded-[20px] border border-line p-4 space-y-2.5">
        <h3 className="text-sm font-bold text-ink">Can I buy this?</h3>
        <div className="flex gap-2">
          <input
            type="number"
            min={0}
            inputMode="decimal"
            value={whatIfRaw}
            onChange={e => setWhatIfRaw(e.target.value)}
            placeholder={`Amount in ${currency}`}
            aria-label="Simulated purchase amount"
            className="w-full rounded-xl border border-line bg-inset px-3 py-2 text-sm font-semibold tabular-nums text-ink outline-none focus:border-primary"
          />
          {whatIfRaw && (
            <Button variant="ghost" size="sm" onPress={() => setWhatIfRaw('')}>Reset</Button>
          )}
        </div>
        {whatIfEur > 0 ? (
          <p className="text-xs text-muted">
            {afterWhatIfEur < 0 ? (
              <span className="font-semibold text-money-out">
                Puts you <Amount value={eurToDisplay(Math.abs(afterWhatIfEur))} currency={currency} /> over your safe limit.
              </span>
            ) : (
              <>
                Leaves <strong className="text-money-in"><Amount value={eurToDisplay(afterWhatIfEur)} currency={currency} /></strong> safe ·{' '}
                <strong className="text-ink"><Amount value={eurToDisplay(afterWhatIfPerDayEur)} currency={currency} />/day</strong> until {shortIso(safeToSpend.until)}.
              </>
            )}
          </p>
        ) : (
          <p className="text-xs text-muted">Preview how a purchase shifts your daily pace.</p>
        )}
      </div>

      {/* Bills Before Payday */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-ink">Bills before {shortIso(safeToSpend.until)}</h3>
          <span className="text-xs text-muted">Check to simulate paid</span>
        </div>
        {safeToSpend.payments.length === 0 ? (
          <p className="rounded-[20px] border border-line p-4 text-xs text-muted">No upcoming bills before payday.</p>
        ) : (
          <ul className="divide-y divide-line overflow-hidden rounded-[20px] border border-line">
            {safeToSpend.payments.map((p, i) => {
              const key = `${p.date}-${p.description}-${i}`;
              const checked = simulatedPaid.has(key);
              return (
                <li key={key}>
                  <label className={cn('flex cursor-pointer items-center justify-between gap-3 px-4 py-3 text-xs hover:bg-inset', checked && 'opacity-50')}>
                    <span className="flex min-w-0 items-center gap-3">
                      <input type="checkbox" checked={checked} onChange={() => togglePaid(key)} className="size-4 accent-primary" />
                      <span className="min-w-0">
                        <span className={cn('block truncate font-semibold text-ink', checked && 'line-through')}>{p.description}</span>
                        <span className="block text-[11px] text-muted">{checked ? 'Simulated paid' : `Due ${shortIso(p.date)}`}</span>
                      </span>
                    </span>
                    <Amount value={eurToDisplay(-p.amount)} currency={currency} className={cn('shrink-0 font-bold tabular-nums text-ink', checked && 'line-through')} />
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Spending Accounts */}
      <div className="space-y-2">
        <h3 className="text-sm font-bold text-ink">Included spending accounts</h3>
        <ul className="divide-y divide-line overflow-hidden rounded-[20px] border border-line">
          {safeToSpend.accounts.map(acc => (
            <li key={acc.id}>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAccount(acc.id);
                }}
                className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left text-xs hover:bg-inset"
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <AccountMark account={acc} size={26} />
                  <span className="truncate font-semibold text-ink">{acc.name}</span>
                </span>
                <span className="flex items-center gap-1.5">
                  <Amount value={acc.balance} currency={acc.currency} className="font-bold tabular-nums text-ink" />
                  <Icon name="ChevronRight" size={14} className="text-muted" />
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
};

/* ---------- 4. Net Worth Trajectory Inspector ---------- */
const NetWorthInspectorBody: React.FC<OverviewInspectorsProps> = ({
  netWorthData,
  currency,
  goals,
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
  onClose,
}) => {
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const chartUid = useId().replace(/:/g, '');

  const points = useMemo(() => {
    const out: { name: string; val: number; isProjected: boolean }[] = [];
    for (const p of netWorthData) {
      const val = p.value !== undefined ? p.value : p.forecast;
      if (val === undefined) continue;
      out.push({ name: p.name, val, isProjected: p.value === undefined && p.forecast !== undefined });
    }
    return out;
  }, [netWorthData]);

  const actualPts = points.filter(p => !p.isProjected);
  const todayVal = actualPts.length > 0 ? actualPts[actualPts.length - 1].val : points[0]?.val ?? 0;
  const endVal = points.length > 0 ? points[points.length - 1].val : 0;
  const forecastSlice = points.slice(Math.max(0, actualPts.length - 1));
  const lowest = forecastSlice.reduce((best, p) => (p.val < best.val ? p : best), forecastSlice[0] ?? { name: '', val: 0 });

  const W = 420;
  const H = 160;
  const vals = points.map(p => p.val);
  const minV = vals.length ? Math.min(...vals) : 0;
  const maxV = vals.length ? Math.max(...vals) : 100;
  const pad = Math.max((maxV - minV) * 0.14, 50);
  const yMin = minV - pad;
  const yMax = maxV + pad;
  const xOf = (i: number) => (points.length <= 1 ? W / 2 : (i / (points.length - 1)) * W);
  const yOf = (v: number) => 14 + (1 - (v - yMin) / Math.max(1, yMax - yMin)) * (H - 28);

  const lineGen = d3Line<[number, number]>()
    .x(d => d[0])
    .y(d => d[1])
    .curve(curveMonotoneX);
  const areaGen = d3Area<[number, number]>()
    .x(d => d[0])
    .y0(H)
    .y1(d => d[1])
    .curve(curveMonotoneX);

  let lastActualIdx = -1;
  for (let i = 0; i < points.length; i++) {
    if (!points[i].isProjected) lastActualIdx = i;
  }
  const hasSplit = lastActualIdx >= 0 && lastActualIdx < points.length - 1;
  const lowPointIdx = points.findIndex(p => p.name === lowest.name && p.val === lowest.val);

  const actSlice = hasSplit ? points.slice(0, lastActualIdx + 1) : [];
  const projSlice = hasSplit ? points.slice(lastActualIdx) : [];
  const actPinned = new Set<number>([0, Math.max(0, actSlice.length - 1)]);
  const projPinned = new Set<number>([0, Math.max(0, projSlice.length - 1)]);
  if (hasSplit && lowPointIdx >= lastActualIdx) projPinned.add(lowPointIdx - lastActualIdx);
  const fullPinned = new Set<number>([0, Math.max(0, points.length - 1)]);
  if (lowPointIdx >= 0) fullPinned.add(lowPointIdx);

  const softActVals = softenSeries(actSlice.map(p => p.val), actPinned, 1);
  const softProjVals = softenSeries(projSlice.map(p => p.val), projPinned, 1);
  const softAllVals = softenSeries(points.map(p => p.val), fullPinned, 1);

  const actCoords: [number, number][] = hasSplit
    ? actSlice.map((_, i) => [xOf(i), yOf(softActVals[i])])
    : [];
  const projCoords: [number, number][] = hasSplit
    ? projSlice.map((_, i) => [xOf(lastActualIdx + i), yOf(softProjVals[i])])
    : [];
  const allCoords: [number, number][] = !hasSplit
    ? points.map((_, i) => [xOf(i), yOf(softAllVals[i])])
    : [];

  const actLine = actCoords.length > 1 ? lineGen(actCoords) ?? '' : '';
  const actArea = actCoords.length > 1 ? areaGen(actCoords) ?? '' : '';
  const projLine = projCoords.length > 1 ? lineGen(projCoords) ?? '' : '';
  const projArea = projCoords.length > 1 ? areaGen(projCoords) ?? '' : '';
  const fullLine = allCoords.length > 1 ? lineGen(allCoords) ?? '' : '';
  const fullArea = allCoords.length > 1 ? areaGen(allCoords) ?? '' : '';

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-3 gap-2.5 text-xs">
        <div className="rounded-[18px] border border-line bg-inset/60 p-3">
          <div className="text-muted">Today</div>
          <div className="mt-0.5 text-base font-bold tabular-nums text-ink"><Amount value={todayVal} currency={currency} /></div>
        </div>
        <div className="rounded-[18px] border border-money-out/25 bg-money-out-soft/45 p-3">
          <div className="text-money-out">Floor</div>
          <div className="mt-0.5 text-base font-bold tabular-nums text-money-out"><Amount value={lowest?.val ?? 0} currency={currency} /></div>
        </div>
        <div className="rounded-[18px] border border-blue/25 bg-blue-soft/45 p-3">
          <div className="text-blue">End</div>
          <div className="mt-0.5 text-base font-bold tabular-nums text-ink"><Amount value={endVal} currency={currency} /></div>
        </div>
      </div>

      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold text-ink">Trajectory view</h3>
        <div className="inline-flex rounded-full bg-inset p-1 text-xs">
          {(['chart', 'table'] as const).map(tab => (
            <button
              key={tab}
              type="button"
              onClick={() => setView(tab)}
              className={cn(
                'cursor-pointer rounded-full px-3 py-1 font-semibold capitalize transition-colors',
                view === tab ? 'bg-solid text-ink shadow-sm' : 'text-muted'
              )}
            >
              {tab}
            </button>
          ))}
        </div>
      </div>

      {view === 'chart' ? (
        <div className="overflow-hidden rounded-[20px] border border-line bg-inset/40 p-4">
          {points.length > 1 ? (
            <svg viewBox={`0 0 ${W} ${H}`} className="h-[160px] w-full" role="img" aria-label="Net worth trajectory chart">
              <defs>
                <linearGradient id={`nwi-act-${chartUid}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--primary)" stopOpacity="0.24" />
                  <stop offset="100%" stopColor="var(--primary)" stopOpacity="0.02" />
                </linearGradient>
                <linearGradient id={`nwi-proj-${chartUid}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--blue)" stopOpacity="0.22" />
                  <stop offset="100%" stopColor="var(--blue)" stopOpacity="0.01" />
                </linearGradient>
              </defs>
              <line x1={0} x2={W} y1={yOf(lowest.val)} y2={yOf(lowest.val)} stroke="var(--money-out)" strokeDasharray="4 4" strokeWidth={1.2} />
              {hasSplit ? (
                <>
                  {actArea && <path d={actArea} fill={`url(#nwi-act-${chartUid})`} />}
                  {projArea && <path d={projArea} fill={`url(#nwi-proj-${chartUid})`} />}
                  <line x1={xOf(lastActualIdx)} x2={xOf(lastActualIdx)} y1={0} y2={H} stroke="var(--line-strong)" strokeDasharray="3 3" strokeWidth={1} />
                  {actLine && <path d={actLine} fill="none" stroke="var(--primary)" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" />}
                  {projLine && <path d={projLine} fill="none" stroke="var(--blue)" strokeWidth={2.2} strokeDasharray="5 4" strokeLinecap="round" strokeLinejoin="round" />}
                </>
              ) : (
                <>
                  {fullArea && <path d={fullArea} fill={`url(#nwi-proj-${chartUid})`} />}
                  {fullLine && <path d={fullLine} fill="none" stroke="var(--blue)" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" />}
                </>
              )}
            </svg>
          ) : (
            <p className="py-10 text-center text-xs text-muted">Not enough points to plot yet.</p>
          )}
        </div>
      ) : (
        <div className="max-h-64 overflow-y-auto rounded-[20px] border border-line">
          <table className="w-full text-xs">
            <thead className="sticky top-0 border-b border-line bg-solid text-muted">
              <tr>
                <th className="px-4 py-2 text-left font-semibold">Date</th>
                <th className="px-2 py-2 text-left font-semibold">Type</th>
                <th className="px-4 py-2 text-right font-semibold">Net worth</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {points.slice(-30).map(p => (
                <tr key={p.name}>
                  <td className="px-4 py-2 font-medium text-ink">{shortIso(p.name)}</td>
                  <td className="px-2 py-2 text-muted">{p.isProjected ? 'Forecast' : 'Actual'}</td>
                  <td className="px-4 py-2 text-right font-bold tabular-nums text-ink"><Amount value={p.val} currency={currency} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Relocated Chart Options */}
      <div className="space-y-3 rounded-[20px] border border-line p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-muted">History range</span>
          <div className="flex flex-wrap gap-1">
            {DURATION_OPTIONS.map(opt => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setDuration(opt.value)}
                className={cn(
                  'cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors',
                  duration === opt.value ? 'bg-primary text-on-primary' : 'bg-inset text-muted hover:text-ink'
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-muted">Forecast horizon</span>
          <div className="flex flex-wrap gap-1">
            {FORECAST_DURATION_OPTIONS.map(opt => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setForecastDuration(opt.value)}
                className={cn(
                  'cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors',
                  forecastDuration === opt.value ? 'bg-primary text-on-primary' : 'bg-inset text-muted hover:text-ink'
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-2 border-t border-line pt-3">
          <Switch isSelected={showForecast} onChange={setShowForecast}>Show forecast</Switch>
          <Switch isSelected={showGoals} onChange={setShowGoals}>Show goals</Switch>
          <Switch isSelected={showLifeEvents} onChange={setShowLifeEvents}>Show life events</Switch>
        </div>
        <Button variant="soft" size="sm" icon="flag" onPress={() => { onClose(); onManageLifeEvents(); }}>
          Manage life events
        </Button>
      </div>

      {goals.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-bold text-ink">Goals in window</h3>
          <ul className="divide-y divide-line overflow-hidden rounded-[20px] border border-line">
            {goals.slice(0, 6).map(g => (
              <li key={g.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                <span className="min-w-0">
                  <span className="block truncate font-semibold text-ink">{g.name}</span>
                  {g.date && <span className="block text-[11px] text-muted">{shortIso(g.date)}</span>}
                </span>
                <Amount value={g.amount} currency={g.currency || currency} className="shrink-0 font-bold tabular-nums text-ink" />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

/* ---------- 5. Accounts Inspector ---------- */
const AccountsInspectorBody: React.FC<OverviewInspectorsProps> = ({
  accounts,
  transactions,
  conversionRates,
  toDisplay,
  currency,
  onOpenAccount,
  setCurrentPage,
  onClose,
}) => {
  const [seg, setSeg] = useState<'all' | 'cash' | 'savings' | 'invest' | 'debt'>('all');

  const open = useMemo(() => accounts.filter(holdsMoney), [accounts]);
  const liquidTotal = useMemo(
    () => open.filter(isLiquidAccount).reduce((s, a) => s + toDisplay(a.balance, a.currency), 0),
    [open, toDisplay]
  );
  const assets = useMemo(
    () => open.reduce((s, a) => s + Math.max(0, toDisplay(a.balance, a.currency)), 0),
    [open, toDisplay]
  );
  const debt = useMemo(
    () => open.reduce((s, a) => s + Math.min(0, toDisplay(a.balance, a.currency)), 0),
    [open, toDisplay]
  );

  const filtered = useMemo(() => {
    const match = (a: Account) => {
      if (seg === 'cash') return a.type === 'Checking' || (a.type === 'Other Assets' && a.otherSubType === 'Cash');
      if (seg === 'savings') return a.type === 'Savings';
      if (seg === 'invest') return a.type === 'Investment';
      if (seg === 'debt') return a.type === 'Credit Card' || a.type === 'Loan' || a.type === 'Other Liabilities';
      return true;
    };
    return open.filter(match).sort((a, b) => Math.abs(toDisplay(b.balance, b.currency)) - Math.abs(toDisplay(a.balance, a.currency)));
  }, [open, seg, toDisplay]);

  const trends = useMemo(() => {
    const byAcc = new Map<string, Transaction[]>();
    for (const tx of transactions) {
      const list = byAcc.get(tx.accountId);
      if (list) list.push(tx);
      else byAcc.set(tx.accountId, [tx]);
    }
    const map = new Map<string, { data: { value: number }[]; isPositive: boolean }>();
    for (const a of filtered) {
      const spark = computeAccount90dSparkline(a, byAcc.get(a.id) ?? [], undefined, { conversionRates });
      if (spark.sparklineData.length > 1) {
        map.set(a.id, { data: spark.sparklineData.map(p => ({ value: p.value })), isPositive: spark.isPositiveTrend });
      }
    }
    return map;
  }, [filtered, transactions, conversionRates]);

  return (
    <div className="space-y-5">
      <div className="rounded-[22px] border border-line bg-inset/60 p-4 space-y-3">
        <div>
          <p className="type-caption text-muted">Liquid cash</p>
          <p className="tabular-nums text-3xl font-bold tracking-tight text-ink"><Amount value={liquidTotal} currency={currency} /></p>
        </div>
        <div className="grid grid-cols-3 gap-2 border-t border-line pt-3 text-xs">
          <div><div className="text-muted">Assets</div><div className="font-bold tabular-nums text-ink"><Amount value={assets} currency={currency} /></div></div>
          <div><div className="text-muted">Debt</div><div className="font-bold tabular-nums text-money-out"><Amount value={debt} currency={currency} /></div></div>
          <div><div className="text-muted">Net</div><div className="font-bold tabular-nums text-ink"><Amount value={assets + debt} currency={currency} /></div></div>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {([
          ['all', `All (${open.length})`],
          ['cash', 'Cash'],
          ['savings', 'Savings'],
          ['invest', 'Invest'],
          ['debt', 'Debt'],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSeg(id)}
            className={cn(
              'cursor-pointer rounded-full px-3 py-1 text-xs font-semibold transition-colors',
              seg === id ? 'bg-primary text-on-primary' : 'bg-inset text-muted hover:text-ink'
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <ul className="divide-y divide-line overflow-hidden rounded-[20px] border border-line">
        {filtered.length === 0 ? (
          <li className="p-6 text-center text-xs text-muted">No accounts in this segment.</li>
        ) : (
          filtered.map(acc => {
            const val = toDisplay(acc.balance, acc.currency);
            const trend = trends.get(acc.id);
            return (
              <li key={acc.id}>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenAccount(acc.id);
                  }}
                  className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-inset"
                >
                  <span className="flex min-w-0 flex-1 items-center gap-2.5">
                    <AccountMark account={acc} size={28} />
                    <span className="min-w-0">
                      <span className="block truncate text-xs font-semibold text-ink">{acc.name}</span>
                      <span className="block truncate text-[11px] text-muted">{acc.financialInstitution || acc.type}</span>
                    </span>
                  </span>
                  {trend && <Sparkline data={trend.data} isPositive={trend.isPositive} width={54} height={22} />}
                  <Amount value={val} currency={currency} className={cn('shrink-0 text-xs font-bold tabular-nums', val < 0 ? 'text-money-out' : 'text-ink')} />
                </button>
              </li>
            );
          })
        )}
      </ul>

      <Button block variant="primary" onPress={() => { onClose(); setCurrentPage('Accounts'); }}>
        Open Accounts
      </Button>
    </div>
  );
};

/* ---------- 6. Recent Activity Inspector ---------- */
const ActivityInspectorBody: React.FC<OverviewInspectorsProps> = ({
  recentTransactions,
  accounts,
  expenseCategories,
  onTransactionClick,
  onQuickCategorize,
  onAddTransaction,
  onClose,
}) => {
  const [filter, setFilter] = useState<'all' | 'review' | 'expense' | 'income' | 'recurring'>('all');
  const [query, setQuery] = useState('');
  const mainCurrency = getMainCurrency();

  const accountLookup = useMemo(() => {
    const map = new Map<string, Account>();
    for (const a of accounts) map.set(a.id, a);
    return map;
  }, [accounts]);

  const isNeedsCat = (tx: DisplayTransaction) =>
    !tx.isTransfer && (!tx.category || tx.category.toLowerCase() === 'uncategorized' || tx.category.toLowerCase() === 'uncategorised');

  const reviewCount = recentTransactions.filter(isNeedsCat).length;
  const spent = recentTransactions.filter(t => !t.isTransfer && t.amount < 0).reduce((s, t) => s + Math.abs(convertToMain(t.amount, t.currency)), 0);
  const income = recentTransactions.filter(t => !t.isTransfer && t.amount > 0).reduce((s, t) => s + convertToMain(t.amount, t.currency), 0);

  const quickCats = expenseCategories.slice(0, 3).map(c => c.name);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return recentTransactions.filter(t => {
      if (filter === 'review' && !isNeedsCat(t)) return false;
      if (filter === 'expense' && (t.isTransfer || t.amount >= 0)) return false;
      if (filter === 'income' && (t.isTransfer || t.amount <= 0)) return false;
      if (filter === 'recurring' && !t.recurringSourceId) return false;
      if (q && !`${t.merchant ?? ''} ${t.description} ${t.category ?? ''} ${t.accountName ?? ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [recentTransactions, filter, query]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-2.5 text-xs">
        <div className="rounded-[18px] border border-line bg-inset/60 p-3">
          <div className="text-muted">Spent</div>
          <div className="mt-0.5 text-base font-bold tabular-nums text-ink"><Amount value={-spent} currency={mainCurrency} /></div>
        </div>
        <div className="rounded-[18px] border border-money-in/25 bg-money-in-soft/45 p-3">
          <div className="text-money-in">Income</div>
          <div className="mt-0.5 text-base font-bold tabular-nums text-money-in"><Amount value={income} currency={mainCurrency} /></div>
        </div>
        <div className="rounded-[18px] border border-amber/30 bg-amber-soft/50 p-3">
          <div className="text-attention-text">To review</div>
          <div className="mt-0.5 text-base font-bold tabular-nums text-ink">{reviewCount}</div>
        </div>
      </div>

      <input
        type="search"
        value={query}
        onChange={e => setQuery(e.target.value)}
        placeholder="Search merchant, category, account…"
        aria-label="Search recent transactions"
        className="w-full rounded-xl border border-line bg-inset px-3.5 py-2 text-sm text-ink outline-none focus:border-primary"
      />

      <div className="flex flex-wrap gap-1.5">
        {([
          ['all', `All (${recentTransactions.length})`],
          ['review', `To review (${reviewCount})`],
          ['expense', 'Spending'],
          ['income', 'Income'],
          ['recurring', 'Recurring'],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setFilter(id)}
            className={cn(
              'cursor-pointer rounded-full px-3 py-1 text-xs font-semibold transition-colors',
              filter === id ? 'bg-primary text-on-primary' : 'bg-inset text-muted hover:text-ink'
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <ul className="divide-y divide-line overflow-hidden rounded-[20px] border border-line">
        {filtered.length === 0 ? (
          <li className="p-6 text-center text-xs text-muted">No matching transactions.</li>
        ) : (
          filtered.slice(0, 20).map(tx => {
            const needsCat = isNeedsCat(tx);
            const acc = tx.accountId ? accountLookup.get(tx.accountId) : undefined;
            const title = tx.isTransfer ? tx.transferLabel || tx.description : tx.merchant || tx.description;
            return (
              <li key={tx.id} className="px-4 py-3 space-y-2">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onTransactionClick(tx);
                  }}
                  className="flex w-full cursor-pointer items-center justify-between gap-3 text-left"
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <MerchantLogo merchant={tx.merchant} description={tx.description} isTransfer={!!tx.isTransfer} account={acc} size={28} />
                    <span className="min-w-0">
                      <span className="block truncate text-xs font-semibold text-ink">{title}</span>
                      <span className={cn('block truncate text-[11px]', needsCat ? 'font-semibold text-attention-text' : 'text-muted')}>
                        {tx.isTransfer ? 'Transfer' : needsCat ? 'Needs category' : tx.category} · {shortIso(tx.date)}
                      </span>
                    </span>
                  </span>
                  <Amount value={convertToMain(tx.amount, tx.currency)} currency={mainCurrency} tone={tx.isTransfer ? 'plain' : 'flow'} className="shrink-0 text-xs font-bold tabular-nums text-ink" />
                </button>
                {needsCat && quickCats.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pl-9">
                    <span className="text-[10px] text-muted">Assign:</span>
                    {quickCats.map(catName => (
                      <button
                        key={catName}
                        type="button"
                        onClick={() => onQuickCategorize(tx, catName)}
                        className="cursor-pointer rounded-full bg-amber-soft px-2.5 py-0.5 text-[10px] font-bold text-ink hover:opacity-80"
                      >
                        {catName}
                      </button>
                    ))}
                  </div>
                )}
              </li>
            );
          })
        )}
      </ul>

      <Button block variant="primary" icon="add" onPress={() => { onClose(); onAddTransaction(); }}>
        Add transaction
      </Button>
    </div>
  );
};

/* ---------- 7. Cards Inspector ---------- */
const CardsInspectorBody: React.FC<OverviewInspectorsProps & { initialCardId?: string }> = ({
  accounts,
  transactions,
  currency,
  toDisplay,
  onOpenAccount,
  setCurrentPage,
  onClose,
  initialCardId,
}) => {
  const cards = useMemo(
    () => accounts.filter(accountHasCard).sort((a, b) => Number(a.status === 'closed') - Number(b.status === 'closed')),
    [accounts]
  );
  const [selectedId, setSelectedId] = useState<string | undefined>(initialCardId);
  const activeCard = cards.find(c => c.id === selectedId) ?? cards[0];

  const cardTxs = useMemo(
    () => (activeCard ? latestTransactions(transactions.filter(t => t.accountId === activeCard.id && !t.isSplitParent), 5) : []),
    [activeCard, transactions]
  );

  if (!activeCard) {
    return (
      <div className="space-y-4">
        <p className="text-sm text-muted">No cards added yet. Add card details to any account to see it here.</p>
        <Button block variant="primary" onPress={() => { onClose(); setCurrentPage('Accounts', 'cards'); }}>Open Accounts</Button>
      </div>
    );
  }

  const now = new Date();
  const monthSpent = transactions
    .filter(t => {
      if (t.accountId !== activeCard.id || t.amount >= 0 || t.transferId) return false;
      const d = parseLocalDate(t.date);
      return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d <= now;
    })
    .reduce((s, t) => s + Math.abs(toDisplay(t.amount, t.currency)), 0);

  const limit = activeCard.creditLimit ? toDisplay(activeCard.creditLimit, activeCard.currency) : 0;
  const used =
    activeCard.type === 'Credit Card'
      ? Math.abs(toDisplay(Math.min(activeCard.balance, 0), activeCard.currency))
      : monthSpent;
  const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const isHigh = activeCard.type === 'Credit Card' && limit > 0 && pct >= 80;

  return (
    <div className="space-y-5">
      {cards.length > 1 && (
        <div className="flex flex-wrap gap-1.5">
          {cards.map(c => (
            <button
              key={c.id}
              type="button"
              onClick={() => setSelectedId(c.id)}
              className={cn(
                'cursor-pointer rounded-full px-3 py-1 text-xs font-semibold transition-colors',
                c.id === activeCard.id ? 'bg-primary text-on-primary' : 'bg-inset text-muted hover:text-ink'
              )}
            >
              {c.name}
            </button>
          ))}
        </div>
      )}

      <div className="mx-auto aspect-[1.586/1] w-full max-w-[360px]">
        <CardFace account={activeCard} />
      </div>

      <div className="rounded-[20px] border border-line bg-inset/50 p-4 space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="type-caption text-muted">{activeCard.type === 'Credit Card' ? 'Balance owed' : 'Spent this month'}</p>
            <p className="tabular-nums text-2xl font-bold text-ink">
              <Amount value={used} currency={currency} />
              {limit > 0 && (
                <span className="ml-1.5 text-xs font-medium text-muted">
                  / <Amount value={limit} currency={currency} />
                </span>
              )}
            </p>
          </div>
          <span className={cn('rounded-full px-2.5 py-0.5 text-[11px] font-bold', isHigh ? 'bg-money-out-soft text-money-out' : 'bg-inset text-ink')}>
            {isHigh ? `${pct}% limit` : accountCardKind(activeCard)}
          </span>
        </div>
        {limit > 0 && (
          <div className="h-2 w-full overflow-hidden rounded-full bg-line">
            <div className={cn('h-full rounded-full transition-all', isHigh ? 'bg-money-out' : 'bg-primary')} style={{ width: `${pct}%` }} />
          </div>
        )}
        <div className="grid grid-cols-2 gap-3 border-t border-line pt-2.5 text-xs">
          <div><div className="text-muted">Institution</div><div className="font-semibold text-ink">{activeCard.financialInstitution || activeCard.type}</div></div>
          <div><div className="text-muted">Account balance</div><div className="font-bold tabular-nums text-ink"><Amount value={toDisplay(activeCard.balance, activeCard.currency)} currency={currency} /></div></div>
        </div>
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-bold text-ink">Latest card charges</h3>
        {cardTxs.length === 0 ? (
          <p className="rounded-[20px] border border-line p-4 text-xs text-muted">No recent transactions on this card.</p>
        ) : (
          <ul className="divide-y divide-line overflow-hidden rounded-[20px] border border-line">
            {cardTxs.map(tx => (
              <li key={tx.id} className="flex items-center justify-between gap-2 px-4 py-2.5 text-xs">
                <span className="min-w-0">
                  <span className="block truncate font-semibold text-ink">{tx.merchant || tx.description}</span>
                  <span className="block text-[11px] text-muted">{tx.category} · {shortIso(tx.date)}</span>
                </span>
                <Amount value={toDisplay(tx.amount, tx.currency)} currency={currency} tone="flow" className="shrink-0 font-bold tabular-nums text-ink" />
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <Button variant="secondary" onPress={() => { onClose(); onOpenAccount(activeCard.id); }}>Open account</Button>
        <Button variant="primary" onPress={() => { onClose(); setCurrentPage('Accounts', 'cards'); }}>All {cards.length} cards</Button>
      </div>
    </div>
  );
};

/* ---------- 8. Financial Snapshot Inspector ---------- */
const SnapshotInspectorBody: React.FC<{
  data: FinancialSnapshotInspectorData;
  currency: Currency;
  onNavigate: (page: Page) => void;
}> = ({ data, currency, onNavigate }) => {
  const [tab, setTab] = useState<'bs' | 'cf'>('bs');
  const absCash = Math.max(0, data.cashAvailable);
  const absInv = Math.max(0, data.investments);
  const absOther = Math.max(0, data.assets - absCash - absInv);
  const absDebt = Math.abs(data.liabilities);
  const debtRatio = data.assets > 0 ? Math.round((absDebt / data.assets) * 100) : 0;
  const liquidMonths = data.monthlyExpenses > 0 ? (absCash / data.monthlyExpenses).toFixed(1) : '—';
  const netSaved = data.monthlyIncome - data.monthlyExpenses;
  const roundedRate = Math.round(data.savingsRate);

  const jumps: { label: string; page: Page }[] = [
    { label: 'Accounts', page: 'Accounts' },
    { label: 'Investments', page: 'Investments' },
    { label: 'Debt Payoff', page: 'Debt Payoff' },
    { label: 'Reports', page: 'Reports' },
    { label: 'Budget', page: 'Budget' },
  ];

  return (
    <div className="space-y-5">
      <div className="flex rounded-full bg-inset p-1 text-xs">
        {([
          { id: 'bs', label: 'Balance Sheet' },
          { id: 'cf', label: 'Cash Flow' },
        ] as const).map(opt => (
          <button
            key={opt.id}
            type="button"
            onClick={() => setTab(opt.id)}
            className={cn(
              'flex-1 cursor-pointer rounded-full py-1.5 font-bold transition-colors',
              tab === opt.id ? 'bg-solid text-ink shadow-sm' : 'text-muted hover:text-ink'
            )}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {tab === 'bs' ? (
        <div className="space-y-4">
          <div className="space-y-2 rounded-[22px] border border-line bg-inset/60 p-5">
            <p className="type-caption text-muted">Net worth</p>
            <p className="tabular-nums text-3xl font-bold tracking-tight text-ink">
              <Amount value={data.netWorth} currency={currency} />
            </p>
            {data.netWorthDelta !== null && data.netWorthDelta !== undefined && (
              <p className={cn('text-xs font-semibold tabular-nums', data.netWorthDelta >= 0 ? 'text-money-in' : 'text-money-out')}>
                <Amount value={data.netWorthDelta} currency={currency} tone="flow" /> {data.periodLabel}
              </p>
            )}
            <div className="grid grid-cols-2 gap-3 border-t border-line pt-3 text-xs">
              <div>
                <div className="text-muted">Debt-to-asset ratio</div>
                <div className="mt-0.5 text-sm font-bold tabular-nums text-ink">{debtRatio}%</div>
              </div>
              <div>
                <div className="text-muted">Liquid runway</div>
                <div className="mt-0.5 text-sm font-bold tabular-nums text-ink">
                  {liquidMonths === '—' ? '—' : `${liquidMonths} mo`}
                </div>
              </div>
            </div>
          </div>

          <ul className="divide-y divide-line overflow-hidden rounded-[20px] border border-line text-sm">
            <li className="flex items-center justify-between px-4 py-3">
              <span className="flex items-center gap-2 font-medium text-ink">
                <span className="size-2.5 rounded-full" style={{ backgroundColor: '#2F5C50' }} />
                Cash &amp; Checking
              </span>
              <Amount value={absCash} currency={currency} className="font-bold tabular-nums text-ink" />
            </li>
            <li className="flex items-center justify-between px-4 py-3">
              <span className="flex items-center gap-2 font-medium text-ink">
                <span className="size-2.5 rounded-full" style={{ backgroundColor: '#1F55D7' }} />
                Investments
              </span>
              <Amount value={absInv} currency={currency} className="font-bold tabular-nums text-ink" />
            </li>
            <li className="flex items-center justify-between px-4 py-3">
              <span className="flex items-center gap-2 font-medium text-ink">
                <span className="size-2.5 rounded-full" style={{ backgroundColor: '#D97706' }} />
                Property &amp; Other
              </span>
              <Amount value={absOther} currency={currency} className="font-bold tabular-nums text-ink" />
            </li>
            <li className="flex items-center justify-between px-4 py-3">
              <span className="flex items-center gap-2 font-medium text-ink">
                <span className="size-2.5 rounded-full" style={{ backgroundColor: '#C8431F' }} />
                Liabilities
              </span>
              <Amount value={absDebt > 0 ? -absDebt : 0} currency={currency} tone={absDebt > 0 ? 'loss' : 'plain'} className="font-bold tabular-nums" />
            </li>
          </ul>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="space-y-2 rounded-[22px] border border-line bg-inset/60 p-5">
            <p className="type-caption text-muted">Net monthly cash flow</p>
            <p className={cn('tabular-nums text-3xl font-bold tracking-tight', netSaved >= 0 ? 'text-money-in' : 'text-money-out')}>
              <Amount value={netSaved} currency={currency} tone="flow" />
            </p>
            <p className="text-xs font-semibold text-muted tabular-nums">
              Savings rate: <span className="text-ink">{roundedRate}%</span>
              {data.savingsDeltaBadge && <span className="ml-1.5 opacity-80">({data.savingsDeltaBadge})</span>}
            </p>
          </div>

          <ul className="divide-y divide-line overflow-hidden rounded-[20px] border border-line text-sm">
            <li className="flex items-center justify-between px-4 py-3">
              <span className="font-medium text-ink">
                Income
                {data.incomeDeltaBadge && <span className="ml-1.5 text-xs text-muted">{data.incomeDeltaBadge}</span>}
              </span>
              <Amount value={data.monthlyIncome} currency={currency} className="font-bold tabular-nums text-money-in" />
            </li>
            <li className="flex items-center justify-between px-4 py-3">
              <span className="font-medium text-ink">
                Expenses
                {data.expenseDeltaBadge && <span className="ml-1.5 text-xs text-muted">{data.expenseDeltaBadge}</span>}
              </span>
              <Amount value={data.monthlyExpenses > 0 ? -data.monthlyExpenses : 0} currency={currency} tone={data.monthlyExpenses > 0 ? 'loss' : 'plain'} className="font-bold tabular-nums" />
            </li>
            <li className="flex items-center justify-between px-4 py-3">
              <span className="font-medium text-ink">Average daily spend</span>
              <Amount value={data.monthlyExpenses / 30} currency={currency} className="font-bold tabular-nums text-ink" />
            </li>
          </ul>
        </div>
      )}

      <div className="space-y-2">
        <h3 className="text-xs font-bold uppercase tracking-wider text-muted">Jump to module</h3>
        <div className="flex flex-wrap gap-2">
          {jumps.map(j => (
            <button
              key={j.page}
              type="button"
              onClick={() => onNavigate(j.page)}
              className="cursor-pointer rounded-full bg-inset px-3.5 py-1.5 text-xs font-bold text-ink transition-colors hover:bg-primary-soft hover:text-primary"
            >
              {j.label} ›
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};

/* ---------- 9. Opportunities Inspector ---------- */
const OpportunitiesInspectorBody: React.FC<{
  items: OpportunityItem[];
  currency: Currency;
  eurToDisplay: (eur: number) => number;
  highlightedId?: string;
  onNavigate: (page: Page) => void;
}> = ({ items, currency, eurToDisplay, highlightedId, onNavigate }) => {
  const annualEur = items.reduce(
    (sum, item) => (item.impactValue > 0 && item.impactLabel.includes('/yr') ? safeRound(sum + item.impactValue, 2) : sum),
    0
  );

  if (items.length === 0) {
    return (
      <div className="rounded-[22px] border border-line bg-inset/50 p-6 text-center">
        <p className="text-lg font-bold text-money-in">All optimised</p>
        <p className="mt-1 text-xs text-muted">
          No idle cash, duplicate subscriptions, or debt savings detected right now.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-[22px] border border-line bg-inset/60 p-5">
        <p className="type-caption text-muted">
          {items.length} active opportunit{items.length === 1 ? 'y' : 'ies'}
        </p>
        {annualEur > 0 ? (
          <p className="mt-1 tabular-nums text-3xl font-bold tracking-tight text-money-in">
            +<Amount value={eurToDisplay(annualEur)} currency={currency} />
            <span className="ml-1.5 text-sm font-semibold text-muted">/ yr potential</span>
          </p>
        ) : (
          <p className="mt-1 text-lg font-bold text-ink">Ranked by impact</p>
        )}
      </div>

      <ul className="space-y-3">
        {items.map((item, idx) => {
          const isHighlighted = item.id === highlightedId || (!highlightedId && idx === 0);
          return (
            <li
              key={item.id}
              className={cn(
                'space-y-2.5 rounded-[20px] border p-4 transition-colors',
                isHighlighted ? 'border-primary/45 bg-primary-soft/25' : 'border-line bg-inset/35'
              )}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <span
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider',
                      item.confidence === 'high'
                        ? 'bg-money-in-soft text-money-in'
                        : item.confidence === 'medium'
                          ? 'bg-amber-soft text-attention-text'
                          : 'bg-inset text-muted'
                    )}
                  >
                    <span
                      className="size-1.5 rounded-full"
                      style={{
                        backgroundColor:
                          item.confidence === 'high'
                            ? '#34D399'
                            : item.confidence === 'medium'
                              ? '#FBBF24'
                              : '#94A3B8',
                      }}
                    />
                    {item.confidence} confidence
                  </span>
                  <h4 className="mt-1.5 text-sm font-bold text-ink">{item.title}</h4>
                </div>
                <span className="shrink-0 whitespace-nowrap text-sm font-extrabold tabular-nums text-money-in">
                  {item.impactLabel}
                </span>
              </div>
              <p className="text-xs leading-relaxed text-muted">{item.why}</p>
              <Button
                variant={isHighlighted ? 'primary' : 'secondary'}
                size="sm"
                onPress={() => onNavigate(item.page)}
              >
                Open {item.actionLabel} ›
              </Button>
            </li>
          );
        })}
      </ul>
    </div>
  );
};

/* ---------- 10. Financial Timeline Inspector ---------- */
const TimelineInspectorBody: React.FC<{
  days: TimelineDayGroup[];
  currency: Currency;
  eurToDisplay: (eur: number) => number;
  onOpenTransactions: () => void;
  onOpenPlanning: () => void;
}> = ({ days, currency, eurToDisplay, onOpenTransactions, onOpenPlanning }) => {
  const [source, setSource] = useState<'all' | 'posted' | 'forecast' | 'goal'>('all');

  const filtered = useMemo(() => {
    if (source === 'all') return days;
    return days
      .map(d => {
        const entries = d.entries.filter(e => e.source === source);
        if (entries.length === 0) return null;
        return {
          ...d,
          entries,
          net: entries.reduce((sum, e) => sum + e.amount, 0),
        };
      })
      .filter((d): d is TimelineDayGroup => d !== null);
  }, [days, source]);

  const totalNet = filtered.reduce((sum, d) => sum + d.net, 0);
  const totalCount = filtered.reduce((sum, d) => sum + d.entries.length, 0);

  return (
    <div className="space-y-4">
      <div className="rounded-[22px] border border-line bg-inset/60 p-5">
        <p className="type-caption text-muted">
          {totalCount} event{totalCount === 1 ? '' : 's'} across {filtered.length} day{filtered.length === 1 ? '' : 's'}
        </p>
        <p className={cn('mt-1 tabular-nums text-3xl font-bold tracking-tight', totalNet >= 0 ? 'text-money-in' : 'text-money-out')}>
          <Amount value={eurToDisplay(totalNet)} currency={currency} tone="flow" />
        </p>
      </div>

      <div className="flex rounded-full bg-inset p-1 text-xs">
        {([
          { id: 'all', label: 'All' },
          { id: 'posted', label: 'Posted' },
          { id: 'forecast', label: 'Forecast' },
          { id: 'goal', label: 'Goal' },
        ] as const).map(opt => (
          <button
            key={opt.id}
            type="button"
            onClick={() => setSource(opt.id)}
            className={cn(
              'flex-1 cursor-pointer rounded-full py-1.5 font-bold transition-colors',
              source === opt.id ? 'bg-solid text-ink shadow-sm' : 'text-muted hover:text-ink'
            )}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <p className="rounded-[20px] border border-line p-5 text-center text-xs text-muted">
          No {source} events in this timeline window.
        </p>
      ) : (
        <div className="max-h-[420px] space-y-3 overflow-y-auto pr-1">
          {filtered.map(day => (
            <div key={day.date} className="overflow-hidden rounded-[18px] border border-line">
              <div className="flex items-center justify-between border-b border-line bg-inset/45 px-4 py-2 text-xs">
                <span className="font-bold text-ink">
                  {day.bucket === 'today' ? 'Today' : shortIso(day.date)}
                </span>
                <Amount
                  value={eurToDisplay(day.net)}
                  currency={currency}
                  tone="flow"
                  className={cn('font-bold tabular-nums', day.net >= 0 ? 'text-money-in' : 'text-money-out')}
                />
              </div>
              <ul className="divide-y divide-line">
                {day.entries.map(entry => (
                  <li key={entry.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        className="size-2 shrink-0 rounded-full"
                        style={{
                          backgroundColor:
                            entry.source === 'posted'
                              ? '#34D399'
                              : entry.source === 'goal'
                                ? '#38BDF8'
                                : '#FBBF24',
                        }}
                      />
                      <span className="min-w-0">
                        <span className="block truncate font-semibold text-ink">{entry.title}</span>
                        {entry.subtitle && (
                          <span className="block truncate text-[11px] text-muted">{entry.subtitle}</span>
                        )}
                      </span>
                    </span>
                    <Amount
                      value={eurToDisplay(entry.amount)}
                      currency={currency}
                      tone="flow"
                      className="shrink-0 whitespace-nowrap font-bold tabular-nums text-ink"
                    />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      <div className="grid grid-cols-2 gap-2.5">
        <Button variant="secondary" onPress={onOpenTransactions}>Open Ledger</Button>
        <Button variant="primary" onPress={onOpenPlanning}>Open Planning</Button>
      </div>
    </div>
  );
};

/* ---------- 11. Watchlist Inspector ---------- */
const WatchlistInspectorBody: React.FC<{
  data: WatchlistInspectorData;
  currency: Currency;
  eurToDisplay: (eur: number) => number;
  onOpenAccount: (id: string) => void;
  onNavigate: (page: Page) => void;
}> = ({ data, currency, eurToDisplay, onOpenAccount, onNavigate }) => {
  const { entries, options, onAdd, onRemove, onMove, onPinDefaults } = data;

  const pinnedKeys = useMemo(
    () => new Set(entries.map(e => `${e.kind}:${e.refId}`)),
    [entries]
  );
  const groupedAvailable = useMemo(() => {
    const groups = new Map<string, WatchlistPickerOption[]>();
    for (const opt of options) {
      if (pinnedKeys.has(`${opt.kind}:${opt.refId}`)) continue;
      const list = groups.get(opt.group) ?? [];
      list.push(opt);
      groups.set(opt.group, list);
    }
    return [...groups.entries()];
  }, [options, pinnedKeys]);

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-muted">
            Pinned ({entries.length})
          </h3>
          {entries.length === 0 && (
            <Button size="sm" variant="primary" onPress={onPinDefaults}>
              Pin defaults
            </Button>
          )}
        </div>

        {entries.length === 0 ? (
          <p className="rounded-[18px] border border-line bg-inset/40 p-4 text-xs text-muted">
            Nothing pinned yet. Choose items below or restore the defaults.
          </p>
        ) : (
          <ul className="divide-y divide-line overflow-hidden rounded-[20px] border border-line">
            {entries.map((entry, idx) => (
              <li key={entry.id} className="flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
                <button
                  type="button"
                  onClick={() => (entry.accountId ? onOpenAccount(entry.accountId) : onNavigate(entry.page))}
                  className="min-w-0 flex-1 cursor-pointer text-left hover:opacity-80"
                >
                  <span className="block truncate font-bold text-ink">{entry.label}</span>
                  <span className="block truncate text-[11px] text-muted tabular-nums">
                    {entry.sublabel} ·{' '}
                    {entry.format === 'money' ? (
                      <Amount value={eurToDisplay(entry.value)} currency={currency} tone={entry.tone} />
                    ) : entry.format === 'percent' ? (
                      `${entry.value}%`
                    ) : (
                      `${entry.value} mo`
                    )}
                  </span>
                </button>
                <div className="flex shrink-0 items-center gap-0.5">
                  <button
                    type="button"
                    aria-label={`Move ${entry.label} up`}
                    disabled={idx === 0}
                    onClick={() => onMove(entry.id, -1)}
                    className="flex size-7 cursor-pointer items-center justify-center rounded-full text-muted transition-colors hover:bg-inset hover:text-ink disabled:cursor-default disabled:opacity-30"
                  >
                    <Icon name="arrow_upward" size={14} />
                  </button>
                  <button
                    type="button"
                    aria-label={`Move ${entry.label} down`}
                    disabled={idx === entries.length - 1}
                    onClick={() => onMove(entry.id, 1)}
                    className="flex size-7 cursor-pointer items-center justify-center rounded-full text-muted transition-colors hover:bg-inset hover:text-ink disabled:cursor-default disabled:opacity-30"
                  >
                    <Icon name="arrow_downward" size={14} />
                  </button>
                  <button
                    type="button"
                    aria-label={`Unpin ${entry.label}`}
                    onClick={() => onRemove(entry.id)}
                    className="flex size-7 cursor-pointer items-center justify-center rounded-full text-muted transition-colors hover:bg-money-out-soft hover:text-money-out"
                  >
                    <Icon name="close" size={14} />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {groupedAvailable.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-muted">
            Add to watchlist
          </h3>
          <div className="max-h-72 space-y-3 overflow-y-auto pr-1">
            {groupedAvailable.map(([group, list]) => (
              <div key={group} className="space-y-1.5">
                <span className="block px-1 text-[11px] font-bold text-muted">{group}</span>
                <ul className="divide-y divide-line overflow-hidden rounded-[16px] border border-line">
                  {list.map(opt => (
                    <li key={`${opt.kind}:${opt.refId}`}>
                      <button
                        type="button"
                        onClick={() => onAdd(opt.kind, opt.refId)}
                        className="flex w-full cursor-pointer items-center justify-between gap-2 px-3.5 py-2 text-left text-xs transition-colors hover:bg-inset"
                      >
                        <span className="truncate font-semibold text-ink">{opt.label}</span>
                        <span className="shrink-0 font-bold text-primary">+ Pin</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
