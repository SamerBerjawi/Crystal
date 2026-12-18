import type {
  Account,
  Currency,
  HoldingSummary,
  InvestmentTransaction,
  PriceHistoryEntry,
  QuoteObservation,
  Warrant,
} from '../types';
import { getMainCurrency, round2, safeAdd, safeDivide, safeMultiply, safeSubtract } from '../utils';
import { replayInvestmentPositions } from './investmentEngine';
import { summarizeInvestmentIncome } from './investmentIncome';
import { resolveQuoteOnDate } from './investmentValuations';
import { mergedPriceLog } from './investments';

export interface HoldingsWorkspaceRow {
  rowKey: string;
  symbol: string;
  name: string;
  instrumentId?: string;
  accountId?: string;
  accountName: string;
  accountIds: string[];
  quantity: number;
  costBasis: number;
  currentPrice: number;
  currency: Currency;
  marketValue: number;
  unrealizedGain: number | null;
  unrealizedGainPct: number | null;
  netIncome: number;
  feesPaid: number;
  weightPct: number;
  priceStatus: NonNullable<QuoteObservation['status']>;
  priceLocked: boolean;
  priceDate?: string;
  isClosed: boolean;
  basisComplete: boolean;
  holding: HoldingSummary;
}

export interface WatchlistItem {
  symbol: string;
  name: string;
  exchange?: string;
  currency: Currency;
  addedAt: string;
  note?: string;
  /** Watchlist items never count toward holdings, cost basis, or net worth (IR-303). */
  excludedFromNetWorth: true;
}

export function addWatchlistItem(
  list: WatchlistItem[],
  item: Omit<WatchlistItem, 'excludedFromNetWorth' | 'addedAt'> & { addedAt?: string },
  today: string
): WatchlistItem[] {
  const sym = item.symbol.trim().toUpperCase();
  if (!sym) return list;
  const filtered = list.filter(x => x.symbol.toUpperCase() !== sym);
  return [
    ...filtered,
    {
      ...item,
      symbol: sym,
      addedAt: item.addedAt ?? today,
      excludedFromNetWorth: true,
    },
  ];
}

export function removeWatchlistItem(list: WatchlistItem[], symbol: string): WatchlistItem[] {
  const sym = symbol.trim().toUpperCase();
  return list.filter(x => x.symbol.toUpperCase() !== sym);
}

/**
 * Builds either consolidated or account-specific holdings rows backed by `replayInvestmentPositions`
 * so `sum(by_account) === consolidated` for quantities and cost basis.
 */
export function buildHoldingsWorkspaceRows(input: {
  holdings: HoldingSummary[];
  accounts: Account[];
  investmentTransactions: InvestmentTransaction[];
  warrants: Warrant[];
  prices: Record<string, number | null>;
  priceHistory: Record<string, PriceHistoryEntry[]>;
  asOfDate: string;
  toEur: (amount: number, currency: Currency) => number;
  currencyOf: (symbol: string) => Currency;
  viewMode: 'consolidated' | 'by_account';
  statusFilter?: 'active' | 'closed' | 'all';
  search?: string;
  brokerAccountId?: string;
  favoriteSymbols?: Set<string>;
  onlyFavorites?: boolean;
}): HoldingsWorkspaceRow[] {
  const statusFilter = input.statusFilter ?? 'active';
  const accountById = new Map(input.accounts.map(a => [a.id, a]));
  const totalPortfolioValue = input.holdings.reduce((s, h) => safeAdd(s, h.currentValue), 0);

  const replay = replayInvestmentPositions({
    accounts: input.accounts,
    trades: input.investmentTransactions,
    warrants: input.warrants,
    today: input.asOfDate,
    toEur: input.toEur,
    currencyOf: input.currencyOf,
    positionGrouping: input.viewMode === 'by_account' ? 'account_and_instrument' : 'symbol',
  });

  const incomeSummary = summarizeInvestmentIncome({
    transactions: input.investmentTransactions,
    asOfDate: input.asOfDate,
    reportingCurrency: getMainCurrency(),
  });

  const incomeBySymbol = new Map<string, { net: number; fees: number }>();
  for (const evt of incomeSummary.events) {
    const prev = incomeBySymbol.get(evt.symbol) ?? { net: 0, fees: 0 };
    incomeBySymbol.set(evt.symbol, {
      net: round2(safeAdd(prev.net, evt.netCashReporting)),
      fees: round2(safeAdd(prev.fees, evt.feeReporting)),
    });
  }

  let rows: HoldingsWorkspaceRow[] = [];

  if (input.viewMode === 'consolidated') {
    rows = input.holdings.map(h => {
      const sym = h.symbol.toUpperCase();
      const acc = h.accountId ? accountById.get(h.accountId) : input.accounts.find(a => a.symbol?.toUpperCase() === sym);
      const log = mergedPriceLog(input.priceHistory[sym], acc?.priceHistory);
      const rawPrice = input.prices[sym];
      const effectiveEntries: PriceHistoryEntry[] = log.length > 0
        ? log
        : typeof rawPrice === 'number' && !h.priceUnavailable
          ? [{ date: input.asOfDate, price: rawPrice, status: rawPrice === 0 ? 'zero_valued' : 'manual', source: rawPrice === 0 ? 'zero_terminal' : 'manual' }]
          : [];
      const quote = resolveQuoteOnDate(effectiveEntries, input.asOfDate, { holdingCurrency: h.currency });
      const inc = incomeBySymbol.get(sym) ?? { net: 0, fees: 0 };
      const isClosed = Math.abs(h.quantity) <= 1e-8 && h.type !== 'Warrant';
      const unrealizedGain = h.priceUnavailable ? null : round2(safeSubtract(h.currentValue, h.totalCost));
      const unrealizedGainPct = unrealizedGain !== null && h.totalCost > 0
        ? round2(safeMultiply(safeDivide(unrealizedGain, h.totalCost), 100))
        : null;

      return {
        rowKey: sym,
        symbol: sym,
        name: h.name,
        instrumentId: h.instrumentId,
        accountId: h.accountId,
        accountName: acc?.financialInstitution?.trim() || acc?.name || 'All accounts',
        accountIds: h.accountIds ?? (h.accountId ? [h.accountId] : []),
        quantity: h.quantity,
        costBasis: round2(h.totalCost),
        currentPrice: h.currentPrice,
        currency: h.currency ?? 'EUR',
        marketValue: round2(h.currentValue),
        unrealizedGain,
        unrealizedGainPct,
        netIncome: inc.net,
        feesPaid: inc.fees,
        weightPct: totalPortfolioValue > 0 ? round2(safeMultiply(safeDivide(h.currentValue, totalPortfolioValue), 100)) : 0,
        priceStatus: h.priceStatus ?? quote.status,
        priceLocked: Boolean(h.priceLocked ?? quote.locked),
        priceDate: h.priceDate ?? quote.date,
        isClosed,
        basisComplete: h.basisComplete ?? true,
        holding: h,
      };
    });
  } else {
    rows = replay.positions.map(pos => {
      const sym = pos.symbol.toUpperCase();
      const consolidated = input.holdings.find(h => h.symbol.toUpperCase() === sym);
      const acc = pos.accountId ? accountById.get(pos.accountId) : input.accounts.find(a => a.symbol?.toUpperCase() === sym);
      const log = mergedPriceLog(input.priceHistory[sym], acc?.priceHistory);
      const curr = consolidated?.currency ?? input.currencyOf(sym);
      const currentPrice = consolidated?.currentPrice ?? pos.lastTradePriceNative ?? 0;
      const priceUnavailable = consolidated?.priceUnavailable ?? (log.length === 0 && input.prices[sym] === undefined);
      const marketValue = currentPrice > 0
        ? round2(input.toEur(safeMultiply(pos.quantity, currentPrice), curr))
        : 0;
      const costBasis = round2(pos.totalCostReporting);
      const unrealizedGain = priceUnavailable ? null : round2(safeSubtract(marketValue, costBasis));
      const unrealizedGainPct = unrealizedGain !== null && costBasis > 0
        ? round2(safeMultiply(safeDivide(unrealizedGain, costBasis), 100))
        : null;
      const quote = resolveQuoteOnDate(log, input.asOfDate, { holdingCurrency: curr });
      const inc = incomeBySymbol.get(sym) ?? { net: 0, fees: 0 };

      const scopedHolding: HoldingSummary = {
        symbol: sym,
        name: consolidated?.name ?? pos.name,
        quantity: pos.quantity,
        totalCost: costBasis,
        currentValue: marketValue,
        currentPrice,
        currency: curr,
        priceUnavailable,
        type: pos.isWarrant ? 'Warrant' : 'Standard',
        subType: consolidated?.subType ?? (acc?.subType as HoldingSummary['subType']),
        warrantId: pos.warrantId,
        instrumentId: pos.instrumentId,
        accountId: pos.accountId,
        basisComplete: pos.basisComplete,
      };

      return {
        rowKey: pos.positionKey,
        symbol: sym,
        name: scopedHolding.name,
        instrumentId: pos.instrumentId,
        accountId: pos.accountId,
        accountName: acc?.name ?? acc?.financialInstitution ?? 'Unassigned account',
        accountIds: pos.accountId ? [pos.accountId] : [],
        quantity: pos.quantity,
        costBasis,
        currentPrice,
        currency: curr,
        marketValue,
        unrealizedGain,
        unrealizedGainPct,
        netIncome: inc.net,
        feesPaid: inc.fees,
        weightPct: totalPortfolioValue > 0 ? round2(safeMultiply(safeDivide(marketValue, totalPortfolioValue), 100)) : 0,
        priceStatus: quote.status,
        priceLocked: quote.locked,
        priceDate: quote.date,
        isClosed: pos.status === 'closed',
        basisComplete: pos.basisComplete,
        holding: scopedHolding,
      };
    });
  }

  return rows.filter(row => {
    if (statusFilter === 'active' && row.isClosed) return false;
    if (statusFilter === 'closed' && !row.isClosed) return false;
    if (input.brokerAccountId && row.accountId !== input.brokerAccountId && !row.accountIds.includes(input.brokerAccountId)) {
      return false;
    }
    if (input.onlyFavorites && input.favoriteSymbols && !input.favoriteSymbols.has(row.symbol)) {
      return false;
    }
    if (input.search) {
      const q = input.search.trim().toLowerCase();
      const hay = `${row.symbol} ${row.name} ${row.accountName}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function csvSafeCell(value: string | number | undefined): string {
  const raw = String(value ?? '');
  const sanitized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${sanitized.replace(/"/g, '""')}"`;
}

export function exportHoldingsWorkspaceCsv(
  rows: HoldingsWorkspaceRow[],
  reportingCurrency: Currency
): string {
  const headers = [
    'Symbol',
    'Name',
    'Account',
    'Quantity',
    'Unit Price',
    'Price Currency',
    `Cost Basis (${reportingCurrency})`,
    `Market Value (${reportingCurrency})`,
    `Unrealized Gain (${reportingCurrency})`,
    'Weight (%)',
    'Price Status',
    'Locked',
    'Basis Complete',
  ];
  const lines = [headers.map(csvSafeCell).join(',')];
  for (const r of rows) {
    lines.push([
      r.symbol,
      r.name,
      r.accountName,
      r.quantity,
      r.currentPrice,
      r.currency,
      r.costBasis,
      r.marketValue,
      r.unrealizedGain ?? '',
      r.weightPct,
      r.priceStatus,
      r.priceLocked ? 'yes' : 'no',
      r.basisComplete ? 'complete' : 'incomplete',
    ].map(csvSafeCell).join(','));
  }
  return lines.join('\n');
}
