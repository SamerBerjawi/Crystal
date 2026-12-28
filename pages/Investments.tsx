import { useLocalDay } from '../hooks/useLocalDay';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import AccountDeletePreview from '../components/accounts/AccountDeletePreview';
import { toast } from 'sonner';
import type { Account, Currency, HoldingSummary, HoldingsOverview, InvestmentTransaction, PriceHistoryEntry, SmartPriceBinding, Transaction, Warrant } from '../types';
import { CURRENCY_OPTIONS } from '../constants';
import { convertCurrency, convertToMain, parseLocalDate, round2, safeAdd, safeMultiply, safeSubtract, toLocalISOString, getMainCurrency } from '../utils';
import { computeFlowAdjustedRiskMetrics, computePortfolioAttributionBridge, computeTimeWeightedReturn } from '../utils/performanceLab';
import { replayInvestmentPositions } from '../utils/investmentEngine';
import { buildInvestmentActivityRows, exportInvestmentActivityCsv, filterInvestmentActivity, type ActivityEventGroup } from '../utils/investmentLedger';
import { buildHoldingsWorkspaceRows, exportHoldingsWorkspaceCsv } from '../utils/holdingsWorkspace';
import { buildWealthCommandSummary, computeExposureBreakdown, type ExposureDimension } from '../utils/portfolioAllocation';
import { buildWarrantSummaries } from '../utils/warrantWorkspace';
import { buildPerformance } from '../utils/investmentMetrics';
import PerformancePanel from '../components/investments/PerformancePanel';
import { buildHoldingsOverview, historyWindow, holdingsInSegment, mergedPriceLog, portfolioBySegment, realizedGains, SEGMENT_NAMES, segmentOf, type InvestmentSegment, type SegmentName } from '../utils/investments';
import { buildPortfolioHistory } from '../utils/portfolioHistory';
import { fetchSmartPriceDetails } from '../utils/smartPrice';
import { warnIgnored } from '../utils/logging';
import { fetchBestQuote } from '../src/services/twelveDataService';
import { usePreferencesContext } from '../contexts/DomainProviders';
import { useIsMobile } from '../hooks/useIsMobile';
import { useSafeState } from '../hooks/useSafeState';
import { setUrlTab, useUrlTab } from '../hooks/useUrlTab';
import { diversification, monthlyFlows, netInvestedOn, recentMonths } from '../utils/portfolioInsights';
import { Bars, Board, Donut, Section } from '../components/accounts/charts';
import { BrandMark as BrandMarkFor } from '../components/ServiceCard';
import PortfolioHero from '../components/investments/PortfolioHero';
import HoldingsTreemap from '../components/investments/HoldingsTreemap';
import { DiversificationCard, Movers, PositionStrip, WinRate, signedPct } from '../components/investments/PortfolioCards';
import AccountCard from '../components/AccountCard';
import AccountForm from '../components/AccountForm';
import BalanceAdjustmentModal from '../components/BalanceAdjustmentModal';
import HoldingPanel from '../components/HoldingPanel';
import HoldingsTable, { type HoldingRow } from '../components/HoldingsTable';
import InvestmentModal from '../components/InvestmentModal';
import PageHeader, { type PageStat } from '../components/PageHeader';
import WarrantPriceModal from '../components/WarrantPriceModal';
import { Button, IconButton } from '../components/ui/Actions';
import { Badge, DayGroup, ShowMore } from '../components/ui/Display';
import { Switch, TextInput } from '../components/ui/Fields';
import { Menu, type MenuAction } from '../components/ui/Menu';
import { Amount } from '../components/ui/Money';
import { ConfirmDialog } from '../components/ui/Overlays';
import { Select } from '../components/ui/Pickers';
import SegmentedControl from '../components/ui/SegmentedControl';
import { EmptyState } from '../components/ui/States';
import Icon from '../components/ui/Icon';

interface InvestmentsProps {
  accounts: Account[];
  cashAccounts: Account[];
  investmentTransactions: InvestmentTransaction[];
  saveInvestmentTransaction: (transaction: Omit<InvestmentTransaction, 'id'> & { id?: string }, cashTx?: Omit<Transaction, 'id'>, newAccount?: Omit<Account, 'id'>) => void;
  saveAccount: (accountData: Omit<Account, 'id'> & { id?: string }) => void;
  deleteInvestmentTransaction: (id: string) => void;
  saveTransaction: (transactions: (Omit<Transaction, 'id'> & { id?: string })[], transactionIdsToDelete?: string[]) => void;
  warrants: Warrant[];
  saveWarrant: (warrant: Omit<Warrant, 'id'> & { id?: string }) => void;
  deleteWarrant: (id: string) => void;
  manualPrices: Record<string, number | undefined>;
  onManualPriceChange: (isin: string, price: number | null | { date: string; price: number }[], date?: string) => void;
  prices: Record<string, number | null>;
  onToggleAccountStatus: (accountId: string, closedOn?: string) => void;
  deleteAccount: (id: string) => void;
  transactions: Transaction[];
  onViewAccount?: (accountId: string) => void;
  onViewHolding?: (symbol: string) => void;
  priceHistory?: Record<string, PriceHistoryEntry[]>;
  /** A holding reached by its own address opens in the panel (D-025). */
  linkedSymbol?: string;
  onCloseLinkedHolding?: () => void;
}

const SEGMENT_LABELS: Record<SegmentName, string> = { Stock: 'Stocks', ETF: 'ETFs', Crypto: 'Crypto', Warrant: 'Warrants', 'Spare Change': 'Spare change', 'Pension Fund': 'Pension', Other: 'Other' };
/** Colour follows the segment, so filtering never repaints one. */
const SEGMENT_COLORS: Record<SegmentName, string> = { Stock: 'var(--chart-1)', ETF: 'var(--chart-3)', Crypto: 'var(--chart-4)', Warrant: 'var(--chart-5)', 'Spare Change': 'var(--chart-2)', 'Pension Fund': 'var(--primary)', Other: 'var(--muted)' };
const RANGES = [{ id: '30', label: '1M' }, { id: '91', label: '3M' }, { id: '182', label: '6M' }, { id: '365', label: '1Y' }, { id: 'all', label: 'All' }];
const RANGE_WORDS: Record<string, string> = { '30': 'in a month', '91': 'in 3 months', '182': 'in 6 months', '365': 'in a year', all: 'since the start' };
const SUPPORTED_CURRENCIES = CURRENCY_OPTIONS.map(option => option.split(' ')[0]);
const ACTIVITY_STEP = 25;
const ALLOCATION_ROWS = 6;
const POSITION_CARDS = 8;
const ACTIVITY_KINDS: { id: ActivityEventGroup; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'trades', label: 'Trades' },
  { id: 'income', label: 'Income' },
  { id: 'transfers', label: 'Transfers' },
  { id: 'corporate', label: 'Corporate' },
  { id: 'grants', label: 'Grants' },
  { id: 'unresolved', label: 'Unresolved' },
];
const monthName = (month: string) => parseLocalDate(`${month}-01`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
const monthShort = (month: string) => parseLocalDate(`${month}-01`).toLocaleDateString(undefined, { month: 'short' });

const shortDate = (date: string) => parseLocalDate(date.slice(0, 10)).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const percentOf = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : 0);

/** Rivet's portfolio view with warrants, pension and spare change, on one page for every screen (D-025). */
const Investments: React.FC<InvestmentsProps> = ({
  accounts, cashAccounts, investmentTransactions, saveInvestmentTransaction, saveAccount, deleteInvestmentTransaction, saveTransaction, warrants, saveWarrant, deleteWarrant,
  manualPrices, onManualPriceChange, prices, onToggleAccountStatus, deleteAccount, transactions, onViewAccount, onViewHolding, priceHistory = {}, linkedSymbol, onCloseLinkedHolding,
}) => {
  const { preferences, setPreferences } = usePreferencesContext();
  const isPhone = useIsMobile();
  const urlTab = useUrlTab();
  const tab = urlTab === 'holdings' || urlTab === 'activity' || urlTab === 'performance' ? urlTab : 'portfolio';
  const [segment, setSegment] = useState<InvestmentSegment>('all');
  const [range, setRange] = useState('182');
  const [showInactive, setShowInactive] = useState(false);
  const [priceFilter, setPriceFilter] = useState<'all' | 'needs-price'>('all');
  const [activityAccountId, setActivityAccountId] = useState<string>('all');
  const [activityShown, setActivityShown] = useState(ACTIVITY_STEP);
  const [openSymbol, setOpenSymbol] = useState<string | null>(linkedSymbol ?? null);
  const [tradeForm, setTradeForm] = useState<{ mode?: 'trade' | 'grant'; symbol?: string; trade?: InvestmentTransaction; grant?: Warrant } | null>(null);
  const [priceTarget, setPriceTarget] = useState<{ symbol: string; name: string; entry?: PriceHistoryEntry } | null>(null);
  const [accountForm, setAccountForm] = useState<Account | null>(null);
  const [adjustingAccount, setAdjustingAccount] = useState<Account | null>(null);
  const [accountToDelete, setAccountToDelete] = useState<Account | null>(null);
  const [activityToDelete, setActivityToDelete] = useState<{ id: string; isGrant: boolean; label: string } | null>(null);
  const [isUpdatingPrices, setUpdatingPrices] = useSafeState(false);
  const [updatingSymbols, setUpdatingSymbols] = useState<Set<string>>(new Set());

  useEffect(() => setOpenSymbol(linkedSymbol ?? null), [linkedSymbol]);

  // Moves price bindings saved in this browser into the synced preferences.
  useEffect(() => {
    try {
      const stored = localStorage.getItem('smartPriceBindings');
      if (!stored) return;
      const local = JSON.parse(stored) as Record<string, SmartPriceBinding>;
      const merged = { ...(preferences.smartPriceBindings || {}) };
      let hasNew = false;
      Object.entries(local).forEach(([symbol, binding]) => {
        if (!merged[symbol] && binding?.url && binding.selector) {
          merged[symbol] = binding;
          hasNew = true;
        }
      });
      if (hasNew) setPreferences(prev => ({ ...prev, smartPriceBindings: merged }));
    } catch (error) {
      warnIgnored('moving local price bindings', error);
    }
  }, [preferences.smartPriceBindings, setPreferences]);

  const mainCurrency = getMainCurrency();
  const rates = preferences.conversionRates;
  const configs = preferences.investmentPriceConfigs;
  const toEur = useCallback((amount: number, currency: Currency) => convertToMain(amount, currency, rates), [mainCurrency, rates]);
  const currencyOf = useCallback((symbol: string): Currency => configs?.[symbol]?.currency ?? 'EUR', [configs]);

  const investmentAccounts = useMemo(() => accounts.filter(account => account.type === 'Investment'), [accounts]);
  const activeAccounts = useMemo(() => investmentAccounts.filter(account => account.status !== 'closed'), [investmentAccounts]);
  const closedAccounts = useMemo(() => investmentAccounts.filter(account => account.status === 'closed'), [investmentAccounts]);
  const accountBySymbol = useMemo(() => new Map(investmentAccounts.filter(account => account.symbol).map(account => [account.symbol!, account])), [investmentAccounts]);
  const transactionsByAccount = useMemo(() => transactions.reduce((groups, transaction) => {
    (groups[transaction.accountId] = groups[transaction.accountId] || []).push(transaction);
    return groups;
  }, {} as Record<string, Transaction[]>), [transactions]);

  const today = useLocalDay();
  const overview: HoldingsOverview = useMemo(() => buildHoldingsOverview(activeAccounts, investmentTransactions, warrants, prices, { currencyOf, toEur, today }), [activeAccounts, investmentTransactions, warrants, prices, currencyOf, toEur, today]);
  const everything: HoldingsOverview = useMemo(() => buildHoldingsOverview(investmentAccounts, investmentTransactions, warrants, prices, { currencyOf, toEur, today }), [investmentAccounts, investmentTransactions, warrants, prices, currencyOf, toEur, today]);
  const figures = useMemo(() => portfolioBySegment(overview, activeAccounts, toEur), [overview, activeAccounts, toEur]);
  const presentSegments = SEGMENT_NAMES.filter(name => figures[name].value !== 0 || figures[name].cost !== 0);
  const activeSegment = segment === 'all' || presentSegments.includes(segment) ? segment : 'all';
  const current = figures[activeSegment];
  const gain = safeSubtract(safeSubtract(current.value, current.unpricedValue), safeSubtract(current.cost, current.unpricedCost));
  const gainPct = percentOf(gain, safeSubtract(current.cost, current.unpricedCost));

  const heldHoldings = useMemo(() => holdingsInSegment(overview.holdings, activeSegment).filter(holding => holding.quantity > 0.000001 || holding.type === 'Warrant'), [overview, activeSegment]);
  const shownHoldings = useMemo(
    () => (showInactive ? holdingsInSegment(everything.holdings, activeSegment) : heldHoldings).slice().sort((a, b) => b.currentValue - a.currentValue),
    [showInactive, everything, heldHoldings, activeSegment]
  );
  const accountRows = useMemo(() => activeAccounts.filter(account => !account.symbol && (activeSegment === 'all' || segmentOf({ type: 'Standard', subType: account.subType }) === activeSegment)), [activeAccounts, activeSegment]);
  const logFor = useCallback((symbol: string) => mergedPriceLog(priceHistory[symbol], accountBySymbol.get(symbol)?.priceHistory), [priceHistory, accountBySymbol]);

  const pricedHoldingsInView = useMemo(
    () => holdingsInSegment(everything.holdings, activeSegment).filter(h => !h.priceUnavailable),
    [everything, activeSegment]
  );
  const portfolioHistory = useMemo(() => buildPortfolioHistory({
    holdings: holdingsInSegment(everything.holdings, activeSegment),
    warrants: activeSegment === 'all' || activeSegment === 'Warrant' ? warrants : [],
    investmentTransactions,
    allSegments: activeSegment === 'all',
    priceHistoryFor: logFor,
    prices,
    nonSymbolAccounts: accountRows,
    transactionsByAccount,
    toEur,
    currencyOf,
    currentValuation: current.value,
    today,
  }), [everything, activeSegment, warrants, investmentTransactions, logFor, prices, accountRows, transactionsByAccount, toEur, currencyOf, current.value, today]);
  const todayDate = useMemo(() => parseLocalDate(today), [today]);
  const chartWindow = useMemo(() => historyWindow(portfolioHistory, range === 'all' ? null : Number(range), todayDate), [portfolioHistory, range, todayDate]);
  const chartData = useMemo(() => chartWindow.points.map(point => ({ date: shortDate(point.date), value: point.price })), [chartWindow]);
  const [allocationView, setAllocationView] = useState<'type' | 'currency' | 'broker' | 'ownership' | 'sector' | 'geography'>('type');

  const allocation = useMemo(() => {
    if (activeSegment === 'all') return presentSegments.map(name => ({ id: name, label: SEGMENT_LABELS[name], value: figures[name].value, color: SEGMENT_COLORS[name] })).filter(row => row.value > 0).sort((a, b) => b.value - a.value);
    const rows = [
      ...heldHoldings.map(holding => ({ id: holding.symbol, label: holding.name || holding.symbol, value: holding.currentValue })),
      ...accountRows.map(account => ({ id: account.id, label: account.name, value: toEur(account.balance, account.currency) })),
    ].filter(row => row.value > 0).sort((a, b) => b.value - a.value).map(row => ({ ...row, color: SEGMENT_COLORS[activeSegment] }));
    if (rows.length <= ALLOCATION_ROWS) return rows;
    const rest = rows.slice(ALLOCATION_ROWS - 1);
    return [...rows.slice(0, ALLOCATION_ROWS - 1), { id: 'rest', label: `${rest.length} others`, value: rest.reduce((sum, row) => sum + row.value, 0), color: 'var(--muted)' }];
  }, [activeSegment, presentSegments, figures, heldHoldings, accountRows, toEur]);
  const biggest = useMemo(() => {
    const rows = [
      ...heldHoldings.map(holding => ({ label: holding.name || holding.symbol, value: holding.currentValue })),
      ...accountRows.map(account => ({ label: account.name, value: toEur(account.balance, account.currency) })),
    ];
    return rows.reduce<{ label: string; value: number } | null>((top, row) => (!top || row.value > top.value ? row : top), null);
  }, [heldHoldings, accountRows, toEur]);
  const movers = useMemo(
    () => heldHoldings.filter(holding => !holding.priceUnavailable).map(holding => ({ holding, gain: holding.currentValue - holding.totalCost })).sort((a, b) => Math.abs(b.gain) - Math.abs(a.gain)).slice(0, 5),
    [heldHoldings]
  );

  const symbolsInView = useMemo(() => new Set(holdingsInSegment(everything.holdings, activeSegment).map(holding => holding.symbol)), [everything, activeSegment]);
  const tradesInView = useMemo(() => investmentTransactions.filter(trade => activeSegment === 'all' || symbolsInView.has(trade.symbol)), [investmentTransactions, activeSegment, symbolsInView]);
  const grantsInView = useMemo(() => warrants.filter(grant => activeSegment === 'all' || symbolsInView.has(grant.isin)), [warrants, activeSegment, symbolsInView]);
  const realized = useMemo(() => realizedGains(tradesInView, grantsInView, toEur, currencyOf, today), [tradesInView, grantsInView, toEur, currencyOf, today]);
  const wealthCommand = useMemo(() => buildWealthCommandSummary({
    holdings: holdingsInSegment(everything.holdings, activeSegment),
    accounts: investmentAccounts,
    warrants: grantsInView,
    investmentTransactions: tradesInView,
    prices: prices as Record<string, number>,
    priceHistory,
    realizedTotal: realized.total,
    asOfDate: today,
    reportingCurrency: getMainCurrency(),
    personalCashInvested: current.cost,
    grantedCapital: warrants
      .filter(w => activeSegment === 'all' || activeSegment === 'Warrant')
      .reduce((s, w) => safeAdd(s, toEur(safeMultiply(w.quantity, w.grantPrice), currencyOf(w.isin))), 0),
  }), [everything.holdings, activeSegment, investmentAccounts, grantsInView, tradesInView, prices, priceHistory, realized.total, today, current.cost, warrants, toEur, currencyOf]);

  const exposureAllocation = useMemo(() => {
    if (allocationView === 'type') return [];
    const dimMap: Record<Exclude<typeof allocationView, 'type'>, ExposureDimension> = {
      currency: 'currency',
      broker: 'broker',
      ownership: 'ownership',
      sector: 'sector',
      geography: 'geography',
    };
    const palette = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)'];
    const slices = computeExposureBreakdown({
      dimension: dimMap[allocationView],
      holdings: heldHoldings,
      accounts: investmentAccounts,
      instruments: preferences.investmentLibrary?.instruments,
    });
    return slices.map((s, idx) => ({
      id: s.id,
      label: s.label,
      value: s.value,
      color: s.isUnknown ? 'var(--muted)' : palette[idx % palette.length],
    }));
  }, [allocationView, heldHoldings, investmentAccounts, preferences.investmentLibrary]);

  const warrantSummaries = useMemo(() => buildWarrantSummaries({
    warrants: grantsInView,
    investmentTransactions: tradesInView,
    accounts,
    prices,
    toEur,
    currencyOf,
    asOfDate: today,
  }), [grantsInView, tradesInView, accounts, prices, toEur, currencyOf, today]);
  const performance = useMemo(
    () => buildPerformance({ totalPortfolioValue: current.value, trades: tradesInView, grants: grantsInView, holdings: holdingsInSegment(everything.holdings, activeSegment), today: todayDate, toEur, currencyOf }),
    [tradesInView, grantsInView, everything, activeSegment, toEur, currencyOf, current.value, todayDate],
  );
  const performanceHistory = useMemo(() => buildPortfolioHistory({
    holdings: pricedHoldingsInView,
    warrants: (activeSegment === 'all' || activeSegment === 'Warrant')
      ? warrants.filter(w => pricedHoldingsInView.some(h => h.symbol === w.isin))
      : [],
    investmentTransactions: tradesInView.filter(tx => pricedHoldingsInView.some(h => h.symbol === tx.symbol)),
    allSegments: false,
    priceHistoryFor: logFor,
    prices,
    nonSymbolAccounts: [],
    transactionsByAccount: {},
    toEur,
    currencyOf,
    currentValuation: performance.portfolio.value,
    today,
  }), [pricedHoldingsInView, activeSegment, warrants, tradesInView, logFor, prices, toEur, currencyOf, performance.portfolio.value, today]);
  const activityReplay = useMemo(() => replayInvestmentPositions({
    accounts: investmentAccounts,
    trades: tradesInView,
    warrants: grantsInView,
    today,
    toEur,
    currencyOf,
  }), [investmentAccounts, tradesInView, grantsInView, today, toEur, currencyOf]);
  const activity = useMemo(() => buildInvestmentActivityRows({
    trades: tradesInView,
    warrants: grantsInView,
    accounts: investmentAccounts,
    today,
    unresolvedEvents: activityReplay.unresolvedEvents,
    currencyOf,
  }), [tradesInView, grantsInView, investmentAccounts, today, activityReplay.unresolvedEvents, currencyOf]);

  const performanceLabMetrics = useMemo(() => {
    if (performanceHistory.length < 2) return { twr: undefined, risk: undefined, attribution: undefined };
    const flowByDate = new Map<string, number>();
    let deposits = 0;
    let withdrawals = 0;
    let fees = 0;
    let taxes = 0;
    let income = 0;
    let grantsTotal = 0;
    for (const tx of tradesInView) {
      const dt = tx.date.slice(0, 10);
      const curr = tx.currency || currencyOf(tx.symbol);
      const amt = toEur(Math.abs(tx.quantity * tx.price), curr);
      const fee = toEur(Math.abs(tx.fee ?? 0), curr);
      const tax = toEur(Math.abs(tx.withholding ?? 0), curr);
      fees = safeAdd(fees, fee);
      taxes = safeAdd(taxes, tax);
      if (tx.type === 'buy') {
        deposits = safeAdd(deposits, amt);
        flowByDate.set(dt, safeAdd(flowByDate.get(dt) ?? 0, amt));
      } else if (tx.type === 'sell') {
        withdrawals = safeAdd(withdrawals, amt);
        flowByDate.set(dt, safeSubtract(flowByDate.get(dt) ?? 0, amt));
      } else if (tx.type === 'dividend' || tx.type === 'interest' || tx.type === 'distribution') {
        income = safeAdd(income, toEur(Math.abs(safeMultiply(tx.quantity, tx.price)), curr));
      }
    }
    for (const g of grantsInView) {
      const gVal = toEur(safeMultiply(g.quantity, g.grantPrice), currencyOf(g.isin));
      grantsTotal = safeAdd(grantsTotal, gVal);
      const dt = g.grantDate.slice(0, 10);
      flowByDate.set(dt, safeAdd(flowByDate.get(dt) ?? 0, gVal));
    }
    const observations = performanceHistory.map(pt => ({
      date: pt.date.slice(0, 10),
      marketValue: pt.price,
      externalFlow: flowByDate.get(pt.date.slice(0, 10)) ?? 0,
      valuationComplete: true,
    }));
    const twr = computeTimeWeightedReturn(observations);
    const risk = twr.growthIndexSeries.length >= 2
      ? computeFlowAdjustedRiskMetrics(twr.growthIndexSeries, { periodsPerYear: 12 })
      : undefined;
    const opening = performanceHistory[0].price;
    const closing = performance.portfolio.value;
    const priceEffect = round2(safeSubtract(safeSubtract(closing, opening), safeSubtract(safeAdd(deposits, grantsTotal), withdrawals)));
    const attribution = computePortfolioAttributionBridge({
      reportingCurrency: mainCurrency,
      openingValue: opening,
      externalDeposits: deposits,
      externalWithdrawals: withdrawals,
      grantAdditions: grantsTotal,
      priceEffect,
      fxEffect: 0,
      netCashIncome: income,
      fees,
      withholdingTaxes: taxes,
      closingValue: closing,
    });
    return { twr, risk, attribution };
  }, [performanceHistory, tradesInView, grantsInView, toEur, currencyOf, performance.portfolio.value, mainCurrency]);
  const [activityKind, setActivityKind] = useState<ActivityEventGroup>('all');
  const [activitySearch, setActivitySearch] = useState('');
  const pricedCost = current.cost - current.unpricedCost;
  const heroPoints = useMemo(() => {
    // Net invested only means something when every position in view came from trades and grants.
    const invested = accountRows.length === 0 && (tradesInView.length > 0 || grantsInView.length > 0)
      ? netInvestedOn(chartWindow.points.map(point => point.date), tradesInView, grantsInView, toEur, currencyOf)
      : null;
    return chartWindow.points.map((point, index) => ({ date: point.date, value: point.price, invested: invested?.[index] }));
  }, [chartWindow, accountRows.length, tradesInView, grantsInView, toEur, currencyOf]);
  const trendOf = useCallback((symbol: string, days: number) => historyWindow(logFor(symbol), days, todayDate).points.map(point => point.price), [logFor, todayDate]);
  const returnOf = (holding: { priceUnavailable?: boolean; currentValue: number; totalCost: number }) => (holding.priceUnavailable || holding.totalCost <= 0 ? null : ((holding.currentValue - holding.totalCost) / holding.totalCost) * 100);
  const positions = useMemo(() => heldHoldings.slice().sort((a, b) => b.currentValue - a.currentValue).slice(0, POSITION_CARDS).map(holding => {
    const trend = trendOf(holding.symbol, 90);
    return {
      holding,
      trend,
      returnPct: returnOf(holding),
      trendPct: trend.length > 1 && trend[0] > 0 ? ((trend[trend.length - 1] - trend[0]) / trend[0]) * 100 : null,
      weight: percentOf(holding.currentValue, current.value),
    };
  }), [heldHoldings, trendOf, current.value]);
  const moverRows = useMemo(() => movers.map(({ holding, gain: holdingGain }) => ({ holding, gain: holdingGain, pct: percentOf(holdingGain, holding.totalCost), trend: trendOf(holding.symbol, 30) })), [movers, trendOf]);
  const treemapItems = useMemo(() => [
    ...heldHoldings.map(holding => ({ id: holding.symbol, label: holding.symbol, sublabel: holding.name, value: holding.currentValue, returnPct: returnOf(holding) })),
    ...accountRows.map(account => ({ id: `account:${account.id}`, label: account.name, sublabel: account.subType || 'Account', value: toEur(account.balance, account.currency), returnPct: null })),
  ], [heldHoldings, accountRows, toEur]);
  const spread = useMemo(() => diversification(treemapItems.map(item => item.value)), [treemapItems]);
  // The last 12 months, or the 12 up to the latest trade when nothing happened this year.
  const flowTrades = useMemo(() => tradesInView.filter(t => t.date.slice(0, 10) <= today && !realized.invalidSaleIds.includes(t.id)), [tradesInView, today, realized]);
  const flowGrants = useMemo(() => grantsInView.filter(w => w.grantDate.slice(0, 10) <= today), [grantsInView, today]);
  const flowMonths = useMemo(() => {
    const latest = [...flowTrades.map(trade => trade.date), ...flowGrants.map(grant => grant.grantDate)].filter(Boolean).sort().pop();
    const recent = recentMonths(12);
    if (!latest || latest.slice(0, 7) >= recent[0]) return recent;
    return recentMonths(12, parseLocalDate(latest.slice(0, 10)));
  }, [flowTrades, flowGrants]);
  const flowPeriod = flowMonths[flowMonths.length - 1] === recentMonths(1)[0] ? 'Last 12 months' : `${monthShort(flowMonths[0])} ${flowMonths[0].slice(0, 4)} to ${monthShort(flowMonths[11])} ${flowMonths[11].slice(0, 4)}`;
  const flows = useMemo(() => monthlyFlows(flowTrades, flowGrants, toEur, flowMonths, currencyOf), [flowTrades, flowGrants, toEur, flowMonths, currencyOf]);
  const hasFlows = flows.some(row => row.bought || row.sold || row.granted);
  const flowBars = useMemo(() => flows.map(row => ({ name: monthShort(row.month), Bought: row.bought, Sold: row.sold, ...(grantsInView.length ? { Granted: row.granted } : {}) })), [flows, grantsInView.length]);
  const flowTotals = useMemo(() => flows.reduce((sum, row) => ({
    bought: safeAdd(sum.bought, row.bought),
    sold: safeAdd(sum.sold, row.sold),
    granted: safeAdd(sum.granted, row.granted),
  }), { bought: 0, sold: 0, granted: 0 }), [flows]);
  const shownActivity = useMemo(() => {
    const base = filterInvestmentActivity(activity, { eventGroup: activityKind, search: activitySearch });
    if (activityAccountId === 'all') return base;
    const selectedName = investmentAccounts.find(a => a.id === activityAccountId)?.name;
    return base.filter(item => item.accountId === activityAccountId || (selectedName && item.accountName === selectedName));
  }, [activity, activityKind, activitySearch, activityAccountId, investmentAccounts]);
  const handleExportActivityCsv = () => {
    const csv = exportInvestmentActivityCsv(shownActivity, getMainCurrency());
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `crystal-investment-activity-${today}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    toast.success('Investment activity exported');
  };
  const activityByMonth = useMemo(() => {
    const groups: { month: string; items: typeof activity }[] = [];
    shownActivity.slice(0, activityShown).forEach(item => {
      const month = item.date.slice(0, 7);
      const last = groups[groups.length - 1];
      if (last && last.month === month) last.items.push(item);
      else groups.push({ month, items: [item] });
    });
    return groups;
  }, [shownActivity, activityShown]);
  const handleOpenHolding = useCallback((symbol: string) => {
    setOpenSymbol(symbol);
    onViewHolding?.(symbol);
  }, [onViewHolding]);

  const openTile = (id: string) => {
    if (id.startsWith('account:')) onViewAccount?.(id.slice('account:'.length));
    else handleOpenHolding(id);
  };
  const segmentByLabel = useMemo(() => new Map(SEGMENT_NAMES.map(name => [SEGMENT_LABELS[name], name])), []);

  const openHolding = useMemo(() => (openSymbol ? everything.holdings.find(holding => holding.symbol === openSymbol) ?? null : null), [openSymbol, everything]);
  const closeHolding = () => {
    setOpenSymbol(null);
    if (linkedSymbol) onCloseLinkedHolding?.();
  };

  const fetchQuoteForHolding = useCallback(async (holding: HoldingSummary): Promise<{ price: number; bindingPatch?: Partial<SmartPriceBinding> }> => {
    let localBindings: Record<string, SmartPriceBinding> = {};
    try {
      localBindings = JSON.parse(localStorage.getItem('smartPriceBindings') || '{}');
    } catch (error) {
      warnIgnored('reading local price bindings', error);
    }
    const config = configs?.[holding.symbol];
    const binding = preferences.smartPriceBindings?.[holding.symbol] || config?.binding || localBindings[holding.symbol];
    if (binding?.url && binding.selector) {
      const details = await fetchSmartPriceDetails(holding.symbol, binding);
      const targetCurrency = currencyOf(holding.symbol);
      const converted = details.detectedCurrency && details.detectedCurrency !== targetCurrency
        ? convertCurrency(details.price, details.detectedCurrency, targetCurrency, rates)
        : details.price;
      return {
        price: converted,
        bindingPatch: {
          ...(details.matchedSource === 'fallback' && details.usedSelector ? { selector: details.usedSelector } : {}),
          lastFetchedPrice: converted,
          lastFetchedAt: new Date().toISOString(),
          lastError: undefined,
        },
      };
    }
    if (!preferences.twelveDataApiKey) {
      throw new Error('MISSING_API_KEY');
    }
    const quote = await fetchBestQuote(config?.ticker || holding.symbol, preferences.twelveDataApiKey, config?.exchange, SUPPORTED_CURRENCIES);
    return { price: convertCurrency(quote.price, quote.currency, currencyOf(holding.symbol), rates) };
  }, [configs, preferences.smartPriceBindings, preferences.twelveDataApiKey, currencyOf, rates]);

  const recordBindingPatch = useCallback((symbol: string, patch: Partial<SmartPriceBinding>) => {
    setPreferences(prev => {
      const current = prev.smartPriceBindings?.[symbol];
      if (!current) return prev;
      return {
        ...prev,
        smartPriceBindings: {
          ...(prev.smartPriceBindings || {}),
          [symbol]: { ...current, ...patch },
        },
      };
    });
  }, [setPreferences]);

  const hasAnyBinding = useMemo(() => {
    if (Object.values(preferences.smartPriceBindings ?? {}).some(b => b?.url && b.selector)) return true;
    if (Object.values(configs ?? {}).some(c => c?.binding?.url && c.binding.selector)) return true;
    return false;
  }, [preferences.smartPriceBindings, configs]);

  const updateAllPrices = useCallback(async () => {
    const lockedCount = heldHoldings.filter(h => configs?.[h.symbol]?.locked).length;
    const targets = heldHoldings.filter(h => !configs?.[h.symbol]?.locked);
    if (isUpdatingPrices) return;
    if (targets.length === 0) {
      if (lockedCount > 0) toast.info(`All ${lockedCount} holdings have locked manual prices.`);
      return;
    }
    if (!preferences.twelveDataApiKey && !hasAnyBinding) {
      toast.error('No Twelve Data API key configured. Add one in Preferences or log prices manually.');
      return;
    }
    setUpdatingPrices(true);
    try {
      const failed: string[] = [];
      const anomalies: string[] = [];
      const CONCURRENCY = 3;
      let cursor = 0;
      const worker = async () => {
        while (cursor < targets.length) {
          const idx = cursor++;
          const holding = targets[idx];
          try {
            const { price, bindingPatch } = await fetchQuoteForHolding(holding);
            const prevPrice = holding.currentPrice;
            if (prevPrice > 0 && !holding.priceUnavailable && Math.abs(price - prevPrice) / prevPrice > 0.5) {
              anomalies.push(holding.symbol);
              if (bindingPatch) {
                recordBindingPatch(holding.symbol, {
                  ...bindingPatch,
                  lastError: `Skipped anomalous jump (${Math.round((Math.abs(price - prevPrice) / prevPrice) * 100)}%). Review manually.`,
                });
              }
              continue;
            }
            onManualPriceChange(holding.symbol, price, toLocalISOString(new Date()));
            if (bindingPatch) recordBindingPatch(holding.symbol, bindingPatch);
          } catch (error) {
            failed.push(holding.symbol);
            const msg = error instanceof Error ? error.message : 'Quote lookup failed';
            recordBindingPatch(holding.symbol, { lastError: msg });
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, targets.length) }, () => worker()));

      const updatedCount = targets.length - failed.length - anomalies.length;
      if (failed.length > 0 || anomalies.length > 0) {
        const parts = [`Updated ${updatedCount} of ${targets.length}`];
        if (lockedCount > 0) parts.push(`${lockedCount} locked skipped`);
        if (anomalies.length > 0) parts.push(`Review jump: ${anomalies.join(', ')}`);
        if (failed.length > 0) parts.push(`Failed: ${failed.join(', ')}`);
        toast.warning(parts.join('. '));
      } else {
        toast.success(`Updated ${updatedCount} ${updatedCount === 1 ? 'price' : 'prices'}${lockedCount > 0 ? ` (${lockedCount} locked skipped)` : ''}`);
      }
    } catch (error) {
      console.error('Failed to update holdings prices', error);
      toast.error("Couldn't update prices. Try again.");
    } finally {
      setUpdatingPrices(false);
    }
  }, [heldHoldings, configs, isUpdatingPrices, preferences.twelveDataApiKey, hasAnyBinding, fetchQuoteForHolding, recordBindingPatch, onManualPriceChange, setUpdatingPrices]);

  const handleSaveAdjustment = (adjustmentAmount: number, date: string, notes: string) => {
    if (!adjustingAccount) return;
    saveTransaction([{
      accountId: adjustingAccount.id, date, description: 'Balance Adjustment', merchant: notes || 'Manual balance correction', amount: adjustmentAmount,
      category: adjustmentAmount >= 0 ? 'Income' : 'Miscellaneous', type: adjustmentAmount >= 0 ? 'income' : 'expense', currency: adjustingAccount.currency, isBalanceAdjustment: true,
    }], []);
    setAdjustingAccount(null);
  };

  const updateHoldingPrice = useCallback(async (holding: HoldingSummary) => {
    if (updatingSymbols.has(holding.symbol)) return;
    setUpdatingSymbols(prev => new Set(prev).add(holding.symbol));
    try {
      const { price, bindingPatch } = await fetchQuoteForHolding(holding);
      onManualPriceChange(holding.symbol, price, toLocalISOString(new Date()));
      if (bindingPatch) recordBindingPatch(holding.symbol, bindingPatch);
      toast.success(`Updated quote for ${holding.symbol}`);
    } catch (error) {
      if (error instanceof Error && error.message === 'MISSING_API_KEY') {
        toast.error('Missing Twelve Data API key. Configure it in Preferences or log a price manually.');
      } else {
        const msg = error instanceof Error ? error.message : 'Quote lookup failed';
        recordBindingPatch(holding.symbol, { lastError: msg });
        console.error(`Failed to update price for ${holding.symbol}`, error);
        toast.error(`Couldn't update price for ${holding.symbol}. Check symbol or binding.`);
      }
    } finally {
      setUpdatingSymbols(prev => {
        const next = new Set(prev);
        next.delete(holding.symbol);
        return next;
      });
    }
  }, [updatingSymbols, fetchQuoteForHolding, recordBindingPatch, onManualPriceChange]);

  const [holdingQuery, setHoldingQuery] = useState('');
  const workspaceRows = useMemo(() => buildHoldingsWorkspaceRows({
    holdings: shownHoldings,
    accounts: investmentAccounts,
    investmentTransactions,
    warrants,
    prices,
    priceHistory,
    asOfDate: today,
    toEur,
    currencyOf,
    viewMode: 'consolidated',
    statusFilter: showInactive ? 'all' : 'active',
    search: holdingQuery,
  }), [shownHoldings, investmentAccounts, investmentTransactions, warrants, prices, priceHistory, today, toEur, currencyOf, showInactive, holdingQuery]);

  const holdingRows: HoldingRow[] = useMemo(() => workspaceRows.map(ws => {
    const holding = ws.holding;
    const log = logFor(holding.symbol);
    const lastEntry = log.length > 0 ? log[log.length - 1] : undefined;
    const isUpdating = updatingSymbols.has(holding.symbol);

    return {
      rowKey: ws.rowKey,
      priceLocked: ws.priceLocked,
      holding,
      trend: historyWindow(log, 30, todayDate).points.map(point => ({ value: point.price })),
      lastPriceDate: ws.priceDate ?? lastEntry?.date,
      isUpdatingPrice: isUpdating,
      onRefreshPrice: () => updateHoldingPrice(holding),
      menu: [
        { id: 'details', label: 'Details', icon: 'view', onAction: () => handleOpenHolding(holding.symbol) },
        { id: 'refresh', label: 'Refresh quote', icon: 'refresh', onAction: () => updateHoldingPrice(holding) },
        { id: 'price', label: 'Log or fetch a price', icon: 'pencil-edit-02', onAction: () => setPriceTarget({ symbol: holding.symbol, name: holding.name }) },
        { id: 'trade', label: 'Trade', icon: 'arrow-data-transfer-horizontal', onAction: () => setTradeForm({ mode: 'trade', symbol: holding.symbol }) },
      ],
    };
  }), [workspaceRows, logFor, updatingSymbols, updateHoldingPrice, handleOpenHolding]);

  const filteredHoldingRows = useMemo(() => {
    if (priceFilter === 'all') return holdingRows;
    const nowMs = todayDate.getTime();
    return holdingRows.filter(row => {
      if (row.holding.priceUnavailable) return true;
      if (!row.lastPriceDate) return true;
      const daysAgo = Math.floor((nowMs - parseLocalDate(row.lastPriceDate.slice(0, 10)).getTime()) / 86_400_000);
      return daysAgo > 7;
    });
  }, [holdingRows, priceFilter, todayDate]);
  const holdingUpCount = useMemo(
    () => filteredHoldingRows.filter(row => !row.holding.priceUnavailable && safeSubtract(row.holding.currentValue, row.holding.totalCost) >= 0).length,
    [filteredHoldingRows],
  );
  const holdingDownCount = useMemo(
    () => filteredHoldingRows.filter(row => !row.holding.priceUnavailable && safeSubtract(row.holding.currentValue, row.holding.totalCost) < 0).length,
    [filteredHoldingRows],
  );

  const handleExportHoldingsCsv = () => {
    const csv = exportHoldingsWorkspaceCsv(workspaceRows, getMainCurrency());
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `crystal-holdings-${today}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    toast.success('Holdings exported');
  };

  const accountMenu = (account: Account): MenuAction[] => [
    { id: 'open', label: 'Open account', icon: 'link-square-02', onAction: () => onViewAccount?.(account.id) },
    { id: 'edit', label: 'Edit', icon: 'pencil-edit-02', onAction: () => setAccountForm(account) },
    ...(account.status === 'closed' ? [] : [{ id: 'adjust', label: 'Adjust balance', icon: 'sliders-horizontal', onAction: () => setAdjustingAccount(account) }]),
    { id: 'status', label: account.status === 'closed' ? 'Reopen' : 'Close', icon: account.status === 'closed' ? 'square-unlock-02' : 'square-lock-02', startsGroup: true, onAction: () => onToggleAccountStatus(account.id) },
    { id: 'delete', label: 'Delete', icon: 'delete-02', isDestructive: true, onAction: () => setAccountToDelete(account) },
  ];

  const stats: PageStat[] = [
    { label: 'Portfolio value', icon: 'chart-line-data-01', value: current.value, format: 'money', currency: getMainCurrency() },
    { label: 'Gain or loss', icon: gain >= 0 ? 'chart-line-data-01' : 'chart-decrease', value: gain, format: 'money', currency: getMainCurrency(), badge: `${gain >= 0 ? '+' : '−'}${Math.abs(gainPct).toFixed(1)}%`, badgeTone: gain >= 0 ? 'pine' : 'tomato' },
    { label: 'Realised', icon: 'coins-01', value: realized.total, format: 'money', currency: getMainCurrency() },
  ];

  const hasNothing = investmentAccounts.length === 0 && warrants.length === 0 && investmentTransactions.length === 0;
  const addMenu: MenuAction[] = [
    { id: 'trade', label: 'Trade', icon: 'arrow-data-transfer-horizontal', onAction: () => setTradeForm({ mode: 'trade' }) },
    { id: 'grant', label: 'Equity grant', icon: 'award-01', onAction: () => setTradeForm({ mode: 'grant' }) },
  ];
  const segmentItems = [{ id: 'all', label: 'All' }, ...presentSegments.map(name => ({ id: name, label: SEGMENT_LABELS[name] }))];

  return (
    <div className="space-y-6 pb-8 max-md:space-y-4">
      <PageHeader
        title="Investments"
        stats={tab === 'portfolio' && !hasNothing ? [] : stats}
        actions={
          <div className="flex gap-2">
            <Button variant="secondary" icon="refresh" isBusy={isUpdatingPrices} isDisabled={heldHoldings.length === 0} onPress={updateAllPrices}>Update prices</Button>
            <Menu title="Add" trigger={<Button icon="add-01">Add</Button>} items={addMenu} />
          </div>
        }
      />

      {hasNothing ? (
        <EmptyState icon="chart-line-data-01" title="No investments yet" description="Add a trade or an equity grant to start your portfolio." actionLabel="Add a trade" onAction={() => setTradeForm({ mode: 'trade' })} />
      ) : (
        <>
          {presentSegments.length > 1 && <SegmentedControl scrollable items={segmentItems} activeId={activeSegment} onChange={id => setSegment(id as InvestmentSegment)} />}
          {current.unpricedValue > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-lg)] border border-line/60 bg-surface/50 px-3.5 py-2">
              <div className="flex items-center gap-2 min-w-0">
                <Icon name="alert-circle" size={16} className="shrink-0 text-muted" />
                <p className="type-caption text-muted">
                  <strong className="text-ink font-medium"><Amount value={current.unpricedValue} currency={getMainCurrency()} /></strong> is valued at its last trade because there&apos;s no current quote. It&apos;s left out of the gain.
                </p>
              </div>
              <Button variant="ghost" size="sm" onPress={() => { setUrlTab('holdings'); setPriceFilter('needs-price'); }}>
                Review unpriced
              </Button>
              <Button variant="ghost" size="sm" icon="refresh" isBusy={isUpdatingPrices} isDisabled={heldHoldings.length === 0} onPress={updateAllPrices}>
                Update prices
              </Button>
            </div>
          )}

          {tab === 'portfolio' && (
            <Board>
              <PortfolioHero
                className="col-span-12 @4xl:col-span-8 @4xl:row-span-2"
                points={heroPoints}
                currency={getMainCurrency()}
                value={current.value}
                gain={gain}
                gainPct={gainPct}
                ranges={RANGES}
                range={range}
                onRangeChange={setRange}
                rangeWords={RANGE_WORDS[range]}
                figures={[
                  { label: 'Cost basis', value: <Amount value={pricedCost} currency={getMainCurrency()} />, note: `${heldHoldings.length + accountRows.length} positions · ${wealthCommand.coverage.pricedCount}/${wealthCommand.coverage.totalHoldings} priced` },
                  { label: 'Realised', value: <Amount value={realized.total} currency={getMainCurrency()} tone="flow" />, note: realized.sales.length ? `${realized.sales.length} ${realized.sales.length === 1 ? 'sale' : 'sales'}` : 'No sales yet' },
                  { label: 'Income & Return', value: <Amount value={safeAdd(safeAdd(gain, realized.total), wealthCommand.investmentIncomeNet)} currency={mainCurrency} tone="flow" />, note: wealthCommand.investmentIncomeNet > 0 ? <>incl. <Amount value={wealthCommand.investmentIncomeNet} currency={mainCurrency} /> net income</> : pricedCost > 0 ? `${signedPct(percentOf(safeAdd(gain, realized.total), pricedCost))} on cost` : undefined },
                ]}
              />

              <Section
                span="side"
                rows={2}
                title="Allocation"
                subtitle={allocationView === 'type' && activeSegment === 'all' ? 'Pick a slice to focus on it' : allocationView === 'sector' || allocationView === 'geography' ? 'Verified disclosures only; unverified shown as Unknown' : undefined}
                action={(
                  <SegmentedControl
                    scrollable
                    items={[
                      { id: 'type', label: 'Type' },
                      { id: 'currency', label: 'Currency' },
                      { id: 'broker', label: 'Broker' },
                      { id: 'ownership', label: 'Owner' },
                      { id: 'sector', label: 'Sector' },
                      { id: 'geography', label: 'Geo' },
                    ]}
                    activeId={allocationView}
                    onChange={id => setAllocationView(id as typeof allocationView)}
                  />
                )}
              >
                <Donut
                  stacked
                  size={190}
                  centerLabel={activeSegment === 'all' ? 'Portfolio' : SEGMENT_LABELS[activeSegment]}
                  currency={getMainCurrency()}
                  items={(allocationView === 'type' ? allocation : exposureAllocation).map(row => ({ label: row.label, value: row.value, color: row.color }))}
                  onPick={allocationView === 'type' && activeSegment === 'all' ? label => { const name = segmentByLabel.get(label); if (name) setSegment(name); } : undefined}
                />
              </Section>

              {positions.length > 0 && (
                <Section
                  span="full"
                  title="Top positions"
                  subtitle="Largest first, with the last 90 days of prices"
                  action={<Button variant="ghost" size="sm" icon="arrow-right-01" onPress={() => setUrlTab('holdings')}>All holdings</Button>}
                >
                  <PositionStrip items={positions} currency={getMainCurrency()} onOpen={handleOpenHolding} />
                </Section>
              )}

              {treemapItems.length > 0 && (
                <Section span={moverRows.length > 0 ? 'wide' : 'full'} title="Portfolio map" subtitle={`${treemapItems.length} positions, sized by value`}>
                  <HoldingsTreemap items={treemapItems} currency={getMainCurrency()} total={current.value} onOpen={openTile} height={isPhone ? 260 : 320} />
                </Section>
              )}

              {moverRows.length > 0 && (
                <Section span="side" title="Movers" subtitle="Return on what you paid">
                  <Movers rows={moverRows} currency={getMainCurrency()} onOpen={handleOpenHolding} />
                </Section>
              )}

              {hasFlows && (
                <Section
                  span="half"
                  title="Money in and out"
                  subtitle={<>{flowPeriod}: bought <Amount value={flowTotals.bought} currency={getMainCurrency()} />, sold <Amount value={flowTotals.sold} currency={getMainCurrency()} /></>}
                >
                  <Bars
                    data={flowBars}
                    currency={getMainCurrency()}
                    bars={[
                      { key: 'Bought', label: 'Bought', color: 'var(--chart-1)' },
                      { key: 'Sold', label: 'Sold', color: 'var(--chart-4)' },
                      ...(grantsInView.length ? [{ key: 'Granted', label: 'Granted', color: 'var(--chart-3)' }] : []),
                    ]}
                  />
                </Section>
              )}

              {spread.count > 0 && (
                <Section span={hasFlows ? 'half' : 'full'} title="Diversification" subtitle="How many equal positions your spread is worth (position-level HHI)">
                  <DiversificationCard figures={spread} biggest={biggest && biggest.value > 0 ? { label: biggest.label, share: percentOf(biggest.value, current.value) } : undefined} />
                </Section>
              )}

              {warrantSummaries.length > 0 && (
                <Section span="full" title="Warrants & equity compensation" subtitle={`${warrantSummaries.length} ${warrantSummaries.length === 1 ? 'grant' : 'grants'} · grant basis separated from personal cash`}>
                  <ul className="divide-y divide-line">
                    {warrantSummaries.map(wg => (
                      <li key={wg.grantId} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="type-body-strong text-ink">{wg.name} ({wg.isin})</span>
                            <Badge tone="neutral">{wg.remainingQuantity.toLocaleString()} / {wg.grantedQuantity.toLocaleString()} units left</Badge>
                          </div>
                          <p className="type-caption text-muted">
                            Granted {shortDate(wg.grantDate)} · Grant value <Amount value={wg.grantFairValueReporting} currency={getMainCurrency()} /> · Personal cost <Amount value={wg.personalCashCostReporting} currency={getMainCurrency()} />
                            {wg.taxTotalScheduled > 0 && <> · Tax settled <Amount value={wg.taxSettledTotal} currency={wg.taxCurrency ?? mainCurrency} /> / remaining <Amount value={wg.taxRemainingTotal} currency={wg.taxCurrency ?? mainCurrency} /></>}
                          </p>
                          {wg.installments.some(inst => inst.legalNote) && (
                            <p className="type-caption text-attention-text">{wg.installments.find(inst => inst.legalNote)?.legalNote}</p>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="type-figure-row text-ink"><Amount value={wg.currentValueReporting} currency={getMainCurrency()} /></span>
                          <Button
                            variant="ghost"
                            size="sm"
                            icon="pencil-edit-02"
                            onPress={() => {
                              const rawGrant = warrants.find(w => w.id === wg.grantId);
                              if (rawGrant) setTradeForm({ grant: rawGrant });
                            }}
                          >
                            Manage
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </Section>
              )}
            </Board>
          )}

          {tab === 'holdings' && (
            <div className="space-y-8">
              <section aria-label="Holdings" className="min-w-0 space-y-4">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="type-card-title text-ink">Holdings</h2>
                    <p className="type-caption text-muted">
                      {filteredHoldingRows.length} held · {holdingUpCount} up · {holdingDownCount} down on cost
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <SegmentedControl
                      items={[{ id: 'all', label: 'All' }, { id: 'needs-price', label: 'Needs price' }]}
                      activeId={priceFilter}
                      onChange={id => setPriceFilter(id as 'all' | 'needs-price')}
                    />
                    <TextInput label={<span className="sr-only">Search holdings</span>} placeholder="Search by name or symbol" value={holdingQuery} onChange={setHoldingQuery} className="w-64 max-sm:w-full [&_label]:mb-0" />
                    <Switch isSelected={showInactive} onChange={setShowInactive}>Show sold</Switch>
                    <Button variant="secondary" size="sm" icon="download" isDisabled={workspaceRows.length === 0} onPress={handleExportHoldingsCsv}>Export CSV</Button>
                  </div>
                </div>
                <HoldingsTable
                  rows={filteredHoldingRows}
                  total={current.value}
                  onOpen={holding => handleOpenHolding(holding.symbol)}
                  empty={<p className="type-body py-8 text-center text-muted">{holdingQuery ? `Nothing matches “${holdingQuery}”.` : 'No holdings in this view.'}</p>}
                />
              </section>
              {accountRows.length > 0 && (
                <section aria-label="Accounts" className="space-y-3">
                  <h2 className="type-card-title text-ink">Accounts</h2>
                  {accountRows.map(account => <AccountCard key={account.id} account={account} transactions={transactionsByAccount[account.id] || []} layout="row" menuItems={accountMenu(account)} onOpen={() => onViewAccount?.(account.id)} />)}
                </section>
              )}
              {closedAccounts.length > 0 && activeSegment === 'all' && (
                <section aria-label="Closed portfolios" className="space-y-3">
                  <h2 className="type-card-title text-ink">Closed portfolios</h2>
                  {closedAccounts.map(account => <AccountCard key={account.id} account={account} transactions={transactionsByAccount[account.id] || []} layout="row" menuItems={accountMenu(account)} onOpen={() => onViewAccount?.(account.id)} />)}
                </section>
              )}
            </div>
          )}

          {tab === 'performance' && (
            <PerformancePanel
              performance={performance}
              currency={mainCurrency}
              apiKey={preferences.twelveDataApiKey}
              yourHistory={performanceHistory}
              onOpenHolding={handleOpenHolding}
              twr={performanceLabMetrics.twr}
              risk={performanceLabMetrics.risk}
              attribution={performanceLabMetrics.attribution}
              savedBenchmarkPicks={preferences.benchmarkPicks}
              onBenchmarkPicksChange={keys => setPreferences(prev => ({ ...prev, benchmarkPicks: keys }))}
            />
          )}

          {tab === 'activity' && (
            <Board>
              {hasFlows && (
                <Section
                  span="full"
                  title="Trading by month"
                  subtitle={<>{flowPeriod}: bought <Amount value={flowTotals.bought} currency={getMainCurrency()} />, sold <Amount value={flowTotals.sold} currency={getMainCurrency()} />{flowTotals.granted > 0 && <>, granted <Amount value={flowTotals.granted} currency={getMainCurrency()} /></>}</>}
                >
                  <Bars
                    data={flowBars}
                    currency={getMainCurrency()}
                    bars={[
                      { key: 'Bought', label: 'Bought', color: 'var(--chart-1)' },
                      { key: 'Sold', label: 'Sold', color: 'var(--chart-4)' },
                      ...(grantsInView.length ? [{ key: 'Granted', label: 'Granted', color: 'var(--chart-3)' }] : []),
                    ]}
                  />
                </Section>
              )}

              <Section
                span="wide"
                rows={2}
                title="Activity"
                subtitle={`${shownActivity.length} ${shownActivity.length === 1 ? 'entry' : 'entries'}`}
                action={
                  <div className="flex flex-wrap items-center gap-2">
                    {investmentAccounts.length > 1 && (
                      <Select
                        label="Account"
                        variant="chip"
                        options={[{ id: 'all', label: 'All accounts' }, ...investmentAccounts.map(a => ({ id: a.id, label: a.name }))]}
                        value={activityAccountId}
                        onChange={id => { setActivityAccountId(String(id)); setActivityShown(ACTIVITY_STEP); }}
                      />
                    )}
                    <TextInput
                      label={<span className="sr-only">Search activity</span>}
                      placeholder="Search symbol, type, account"
                      value={activitySearch}
                      onChange={v => { setActivitySearch(v); setActivityShown(ACTIVITY_STEP); }}
                      className="w-52 max-sm:w-full [&_label]:mb-0"
                    />
                    <Button variant="secondary" size="sm" icon="download" isDisabled={shownActivity.length === 0} onPress={handleExportActivityCsv}>Export CSV</Button>
                    <SegmentedControl scrollable items={ACTIVITY_KINDS} activeId={activityKind} onChange={id => { setActivityKind(id as ActivityEventGroup); setActivityShown(ACTIVITY_STEP); }} />
                  </div>
                }
              >
                {shownActivity.length === 0 ? <p className="type-body py-8 text-center text-muted">No {activityKind === 'all' ? 'investment events' : ACTIVITY_KINDS.find(kind => kind.id === activityKind)?.label.toLowerCase()} in this view.</p> : (
                  <>
                    <div className="space-y-3">
                      {activityByMonth.map(group => {
                        const net = round2(group.items.reduce((sum, item) => {
                          const isOutflow = item.eventType === 'buy' || item.eventType === 'fee' || item.eventType === 'withholding' || item.eventType === 'withdrawal';
                          const signed = toEur(item.netNative, item.currency) * (isOutflow ? -1 : 1);
                          return safeAdd(sum, signed);
                        }, 0));
                        return (
                          <DayGroup key={group.month} label={monthName(group.month)} total={<>net <Amount value={net} currency={getMainCurrency()} tone="flow" /></>}>
                            <ul className="divide-y divide-line">
                              {group.items.map(item => (
                                <li key={item.id} className="flex min-h-14 items-center gap-3 py-1">
                                  <BrandMarkFor name={item.name || item.symbol} />
                                  <span className="min-w-0 flex-1">
                                    <span className="flex flex-wrap items-center gap-2">
                                      <span className="type-body-strong truncate text-ink">{item.name || item.symbol}</span>
                                      <Badge tone={item.eventType === 'sell' || item.eventType === 'fee' ? 'attention' : item.eventType === 'grant' ? 'blue' : 'positive'}>{item.kindLabel}</Badge>
                                      {item.status !== 'booked' && (
                                        <Badge tone={item.status === 'unresolved' ? 'negative' : item.status === 'pending' || item.status === 'future' ? 'attention' : 'neutral'}>{item.status}</Badge>
                                      )}
                                    </span>
                                    <span className="type-caption block truncate text-muted">
                                      {item.quantity > 0 ? `${item.quantity.toLocaleString()} at ` : ''}{item.price > 0 ? <Amount value={item.price} currency={item.currency} /> : null}{item.fee > 0 ? <> · fee <Amount value={item.fee} currency={item.currency} /></> : null}{item.withholding > 0 ? <> · tax <Amount value={item.withholding} currency={item.currency} /></> : null}{item.accountName ? ` · ${item.accountName}` : ''}, {shortDate(item.date)}
                                    </span>
                                    {item.unresolvedReason && <span className="type-caption block text-money-out">{item.unresolvedReason}</span>}
                                  </span>
                                  <span className="type-figure-row shrink-0 text-ink"><Amount value={item.netNative} currency={item.currency} /></span>
                                  <Menu
                                    title={item.symbol}
                                    trigger={<IconButton icon="more-horizontal" label={`Actions for ${item.kindLabel.toLowerCase()} of ${item.symbol}`} tooltipPlacement="left" />}
                                    items={[
                                      { id: 'open', label: 'Open holding', icon: 'view', onAction: () => handleOpenHolding(item.symbol) },
                                      { id: 'edit', label: 'Edit', icon: 'pencil-edit-02', onAction: () => setTradeForm({ trade: item.trade, grant: item.grant }) },
                                      { id: 'delete', label: 'Delete', icon: 'delete-02', isDestructive: true, startsGroup: true, onAction: () => setActivityToDelete({ id: item.id, isGrant: !!item.grant, label: `${item.kindLabel.toLowerCase()} of ${item.symbol}` }) },
                                    ]}
                                  />
                                </li>
                              ))}
                            </ul>
                          </DayGroup>
                        );
                      })}
                    </div>
                    <ShowMore remaining={shownActivity.length - activityShown} onPress={() => setActivityShown(count => count + ACTIVITY_STEP)} />
                  </>
                )}
              </Section>

              <Section span="side" rows={2} title="Realised gains" subtitle={realized.sales.length ? <>Total <Amount value={realized.total} currency={getMainCurrency()} tone="flow" /></> : undefined}>
                {realized.invalidSaleIds.length > 0 && <p className="type-body text-muted">{realized.invalidSaleIds.length} sales exceed the recorded position and are excluded from realised gains.</p>}
                {realized.sales.length === 0 ? <p className="type-body text-muted">Gains appear here when you sell.</p> : (
                  <>
                    <WinRate wins={realized.wins} losses={realized.losses} />
                    <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-line pt-4">
                      {realized.biggestWin && <div><dt className="type-label text-muted">Biggest win</dt><dd className="type-figure-row text-money-in"><Amount value={realized.biggestWin.gain} currency={getMainCurrency()} tone="flow" /></dd><dd className="type-caption text-muted">{realized.biggestWin.symbol}</dd></div>}
                      {realized.biggestLoss && <div><dt className="type-label text-muted">Biggest loss</dt><dd className="type-figure-row text-money-out"><Amount value={realized.biggestLoss.gain} currency={getMainCurrency()} tone="flow" /></dd><dd className="type-caption text-muted">{realized.biggestLoss.symbol}</dd></div>}
                    </dl>
                    <ul className="mt-3 divide-y divide-line border-t border-line">
                      {realized.sales.slice(0, 10).map(sale => (
                        <li key={sale.id} className="flex min-h-12 items-center justify-between gap-3 py-1">
                          <span className="min-w-0">
                            <span className="type-body-strong block truncate text-ink">{sale.symbol}</span>
                            <span className="type-caption block text-muted">{sale.quantity.toLocaleString()} sold {shortDate(sale.date)}</span>
                          </span>
                          <span className="shrink-0 text-right">
                            <span className={`type-figure-row block ${sale.gain >= 0 ? 'text-money-in' : 'text-money-out'}`}>{signedPct(sale.gainPercent)}</span>
                            <span className="type-caption block text-muted"><Amount value={sale.gain} currency={getMainCurrency()} tone="flow" /></span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </Section>
            </Board>
          )}
        </>
      )}

      {openHolding && (
        <HoldingPanel
          holding={openHolding}
          account={accountBySymbol.get(openHolding.symbol)}
          accounts={investmentAccounts}
          toEur={toEur}
          trades={investmentTransactions.filter(trade => trade.symbol === openHolding.symbol)}
          grants={warrants.filter(grant => grant.isin === openHolding.symbol)}
          priceLog={logFor(openHolding.symbol)}
          onClose={closeHolding}
          onLogPrice={entry => setPriceTarget({ symbol: openHolding.symbol, name: openHolding.name, entry })}
          onDeletePrice={date => onManualPriceChange(openHolding.symbol, null, date)}
          onTrade={() => setTradeForm({ mode: 'trade', symbol: openHolding.symbol })}
          onEditTrade={trade => setTradeForm({ trade })}
          onEditGrant={grant => setTradeForm({ grant })}
          weight={percentOf(openHolding.currentValue, figures.all.value)}
        />
      )}
      {tradeForm && (
        <InvestmentModal
          onClose={() => setTradeForm(null)}
          onSaveTrade={saveInvestmentTransaction}
          onSaveGrant={saveWarrant}
          accounts={accounts}
          cashAccounts={cashAccounts}
          holdings={overview.holdings}
          initialMode={tradeForm.mode}
          initialSymbol={tradeForm.symbol}
          transactionToEdit={tradeForm.trade}
          warrantToEdit={tradeForm.grant}
        />
      )}
      {priceTarget && (
        <WarrantPriceModal
          onClose={() => setPriceTarget(null)}
          onSave={onManualPriceChange}
          isin={priceTarget.symbol}
          name={priceTarget.name}
          initialEntry={priceTarget.entry}
          manualPrice={manualPrices[priceTarget.symbol]}
        />
      )}
      {accountForm && <AccountForm account={accountForm} accounts={accounts} warrants={warrants} onClose={() => setAccountForm(null)} onSave={account => { saveAccount(account); setAccountForm(null); }} onDelete={id => { setAccountToDelete(accounts.find(account => account.id === id) ?? null); setAccountForm(null); }} />}
      {adjustingAccount && <BalanceAdjustmentModal onClose={() => setAdjustingAccount(null)} onSave={handleSaveAdjustment} account={adjustingAccount} />}
      <ConfirmDialog
        isOpen={!!accountToDelete}
        onClose={() => setAccountToDelete(null)}
        onConfirm={() => { if (accountToDelete) deleteAccount(accountToDelete.id); setAccountToDelete(null); }}
        title={`Delete ${accountToDelete?.name ?? 'this account'}?`}
        message={accountToDelete ? <AccountDeletePreview account={accountToDelete} /> : undefined}
        confirmLabel="Delete"
        isDestructive
      />
      <ConfirmDialog
        isOpen={!!activityToDelete}
        onClose={() => setActivityToDelete(null)}
        onConfirm={() => {
          if (activityToDelete?.isGrant) {
            const removed = warrants.find(w => w.id === activityToDelete.id);
            deleteWarrant(activityToDelete.id);
            if (removed) {
              toast.success(`Deleted ${activityToDelete.label}`, {
                action: { label: 'Undo', onClick: () => saveWarrant(removed) },
              });
            }
          } else if (activityToDelete) {
            const removed = investmentTransactions.find(t => t.id === activityToDelete.id);
            deleteInvestmentTransaction(activityToDelete.id);
            if (removed) {
              toast.success(`Deleted ${activityToDelete.label}`, {
                action: { label: 'Undo', onClick: () => saveInvestmentTransaction(removed) },
              });
            }
          }
          setActivityToDelete(null);
        }}
        title={`Delete ${activityToDelete?.label ?? 'this entry'}?`}
        message="Your holding and gains are worked out again without it. You can't undo this."
        confirmLabel="Delete"
        isDestructive
      />
    </div>
  );
};

export default Investments;
