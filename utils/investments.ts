import { BRAND_COLORS } from '../constants';
import { Account, Currency, HistoricalFxStore, HoldingDistribution, HoldingSummary, HoldingsOverview, InvestmentLibrary, InvestmentSubType, InvestmentTransaction, PriceHistoryEntry, Warrant } from '../types';
import { parseLocalDate, safeAdd, safeMultiply, toLocalISOString } from '../utils';
import { replayInvestmentPositions } from './investmentEngine';
import { normalizeTicker } from './investmentInstruments';

const getTypeLabel = (holding: HoldingSummary) =>
    holding.type === 'Warrant' ? 'Warrants' : (holding.subType || 'Other');

export interface HoldingsOptions {
    today?: string;
    /** The currency a holding's prices are in. EUR when left out. */
    currencyOf?: (symbol: string) => Currency;
    toEur?: (amount: number, currency: Currency) => number;
    /** Optional date-aware conversion and canonical library/lot mode (IR-101..IR-103). */
    convertToReporting?: (amount: number, currency: Currency, date: string, event?: InvestmentTransaction) => { amount: number | null; source: string };
    library?: InvestmentLibrary;
    historicalFx?: HistoricalFxStore;
    positionGrouping?: 'account_and_instrument' | 'symbol';
    reportingCurrency?: Currency;
}

/** Everything held, once. `currentValue` and `totalCost` are in reporting currency, and `currentPrice` in the holding's own currency. */
export const buildHoldingsOverview = (
    investmentAccounts: Account[],
    investmentTransactions: InvestmentTransaction[],
    warrants: Warrant[],
    prices: Record<string, number | null>,
    options: HoldingsOptions = {}
): HoldingsOverview => {
    const currencyOf = options.currencyOf ?? (() => 'EUR' as Currency);
    const toEur = options.toEur ?? ((amount: number) => amount);
    const today = options.today ?? toLocalISOString(new Date());
    const futureSafeWarrants = warrants.filter(w => w.grantDate.slice(0, 10) <= today);
    const replay = replayInvestmentPositions({
        accounts: investmentAccounts,
        trades: investmentTransactions,
        warrants: futureSafeWarrants,
        today,
        method: 'average',
        reportingCurrency: options.reportingCurrency ?? 'EUR',
        library: options.library,
        historicalFx: options.historicalFx,
        convertToReporting: options.convertToReporting,
        toEur,
        currencyOf,
        positionGrouping: options.positionGrouping ?? 'symbol',
        includeFeesInBasis: false,
    });

    const holdingsMap: Record<string, HoldingSummary> = {};

    investmentAccounts.forEach(acc => {
        if (acc.symbol) {
            const key = options.positionGrouping === 'account_and_instrument'
                ? `${acc.id}::${normalizeTicker(acc.symbol)}`
                : acc.symbol;
            holdingsMap[key] = {
                symbol: acc.symbol,
                name: acc.name,
                quantity: 0,
                totalCost: 0,
                currentValue: acc.balance,
                currentPrice: 0,
                accountId: acc.id,
                type: 'Standard',
                subType: acc.subType,
                basisComplete: true,
            };
        }
    });

    futureSafeWarrants.forEach(w => {
        const key = options.positionGrouping === 'account_and_instrument' && w.accountId
            ? `${w.accountId}::${normalizeTicker(w.isin)}`
            : w.isin;
        if (!holdingsMap[key]) {
            holdingsMap[key] = {
                symbol: w.isin,
                name: w.name,
                quantity: 0,
                totalCost: 0,
                currentValue: 0,
                currentPrice: 0,
                accountId: w.accountId,
                type: 'Warrant',
                subType: 'Warrant',
                warrantId: w.id,
                basisComplete: true,
            };
        } else {
            holdingsMap[key].type = 'Warrant';
            holdingsMap[key].warrantId = w.id;
        }
    });

    const lastTradePriceByKey = new Map<string, number>();
    const mapByUpper = new Map<string, HoldingSummary>();
    Object.values(holdingsMap).forEach(h => {
        const k = options.positionGrouping === 'account_and_instrument' && h.accountId
            ? `${h.accountId}::${normalizeTicker(h.symbol)}`
            : normalizeTicker(h.symbol);
        mapByUpper.set(k, h);
    });

    replay.positions.forEach(pos => {
        const lookupKey = options.positionGrouping === 'account_and_instrument' && pos.accountId
            ? `${pos.accountId}::${pos.symbol}`
            : pos.symbol;
        let holding = mapByUpper.get(lookupKey);
        if (!holding) {
            holding = {
                symbol: pos.symbol,
                name: pos.name || pos.symbol,
                quantity: 0,
                totalCost: 0,
                currentValue: 0,
                currentPrice: 0,
                accountId: pos.accountId,
                instrumentId: pos.instrumentId,
                listingId: pos.listingId,
                type: pos.isWarrant ? 'Warrant' : 'Standard',
                subType: pos.isWarrant ? 'Warrant' : 'Stock',
                warrantId: pos.warrantId,
                basisComplete: pos.basisComplete,
            };
            holdingsMap[pos.positionKey] = holding;
            mapByUpper.set(lookupKey, holding);
        }
        holding.quantity = pos.quantity;
        holding.totalCost = pos.totalCostReporting;
        holding.basisComplete = pos.basisComplete;
        holding.instrumentId = holding.instrumentId ?? pos.instrumentId;
        holding.listingId = holding.listingId ?? pos.listingId;
        if (pos.accountId) holding.accountId = pos.accountId;

        if (pos.lastTradePriceNative && pos.lastTradePriceNative > 0) {
            const txCurr = pos.lastTradeCurrency ?? 'EUR';
            const holdCurr = currencyOf(holding.symbol);
            const holdRate = Math.max(toEur(1, holdCurr), 1e-9);
            lastTradePriceByKey.set(lookupKey, txCurr === holdCurr ? pos.lastTradePriceNative : toEur(pos.lastTradePriceNative, txCurr) / holdRate);
        }
    });

    Object.values(holdingsMap).forEach(h => {
        const quoted = prices[h.symbol];
        let price = typeof quoted === 'number' && Number.isFinite(quoted) && quoted > 0 ? quoted : 0;
        const lookupKey = options.positionGrouping === 'account_and_instrument' && h.accountId
            ? `${h.accountId}::${normalizeTicker(h.symbol)}`
            : normalizeTicker(h.symbol);
        if (price === 0 && h.quantity > 0) {
            // No live or manual price: use the last trade price, else the average cost, instead of valuing the
            // position at zero (which showed as a -100% loss). The row is flagged so the UI can say so.
            price = lastTradePriceByKey.get(lookupKey) ?? (h.totalCost > 0 ? h.totalCost / h.quantity / Math.max(toEur(1, currencyOf(h.symbol)), 1e-9) : 0);
            h.priceUnavailable = true;
        }
        h.currency = currencyOf(h.symbol);
        h.currentPrice = price;
        h.currentValue = toEur(h.quantity * price, h.currency);
        h.remainingQuantity = h.quantity;
    });

    const holdings = Object.values(holdingsMap);
    const filteredHoldings = holdings.filter(h => h.quantity > 0.000001 || h.type === 'Warrant');
    const totalValue = filteredHoldings.reduce((sum, h) => sum + h.currentValue, 0);

    let investedCapital = 0;
    let grantedCapital = 0;

    filteredHoldings.forEach(h => {
        if (h.type === 'Warrant') {
            grantedCapital += h.totalCost;
        } else {
            investedCapital += h.totalCost;
        }
    });

    const totalCostBasis = investedCapital + grantedCapital;
    const personalCashInvested = replay.positions
        .filter(p => p.quantity > 0.000001 || p.isWarrant)
        .reduce((sum, p) => safeAdd(sum, p.personalCashCostReporting), 0);
    const unpriced = filteredHoldings.filter(h => h.priceUnavailable);
    const unpricedCostBasis = unpriced.reduce((sum, h) => sum + h.totalCost, 0);
    const unpricedValue = unpriced.reduce((sum, h) => sum + h.currentValue, 0);

    const distributionData: HoldingDistribution[] = filteredHoldings
        .map((holding, index) => {
            const color = BRAND_COLORS[index % BRAND_COLORS.length];
            holding.color = color;
            return {
                name: holding.symbol,
                value: holding.currentValue,
                color
            };
        })
        .filter(d => d.value > 0)
        .sort((a, b) => b.value - a.value);

    const typeDataRaw: Record<string, number> = {};
    filteredHoldings.forEach(h => {
        const typeLabel = getTypeLabel(h);
        typeDataRaw[typeLabel] = (typeDataRaw[typeLabel] || 0) + h.currentValue;
    });

    const typeBreakdown: HoldingDistribution[] = Object.entries(typeDataRaw)
        .map(([name, value], idx) => ({
            name,
            value,
            color: ['#6366F1', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6'][idx % 5]
        }))
        .sort((a, b) => b.value - a.value);

    return {
        holdings,
        totalValue,
        totalCostBasis,
        unpricedCostBasis,
        unpricedValue,
        investedCapital,
        grantedCapital,
        personalCashInvested,
        distributionData,
        typeBreakdown
    };
};

export type InvestmentSegment = 'all' | 'Stock' | 'ETF' | 'Crypto' | 'Warrant' | 'Spare Change' | 'Pension Fund' | 'Other';
export type SegmentName = Exclude<InvestmentSegment, 'all'>;
export const SEGMENT_NAMES: SegmentName[] = ['Stock', 'ETF', 'Crypto', 'Warrant', 'Spare Change', 'Pension Fund', 'Other'];

export const segmentOf = (holding: Pick<HoldingSummary, 'type' | 'subType'>): SegmentName => {
    if (holding.type === 'Warrant') return 'Warrant';
    return SEGMENT_NAMES.includes(holding.subType as SegmentName) ? holding.subType as SegmentName : 'Other';
};

export const holdingsInSegment = <T extends HoldingSummary>(holdings: T[], segment: InvestmentSegment) =>
    (segment === 'all' ? holdings : holdings.filter(holding => segmentOf(holding) === segment));

export interface SegmentFigures { value: number; cost: number; unpricedValue: number; unpricedCost: number }

/**
 * The portfolio split by segment (DEF-01): one overview, each position in exactly one segment, plus accounts valued
 * by balance. `all` is the sum, so a position can never be counted twice.
 */
export const portfolioBySegment = (
    overview: HoldingsOverview,
    accounts: Account[],
    toEur: (amount: number, currency: Currency) => number
): Record<InvestmentSegment, SegmentFigures> => {
    const empty = (): SegmentFigures => ({ value: 0, cost: 0, unpricedValue: 0, unpricedCost: 0 });
    const figures = Object.fromEntries(['all', ...SEGMENT_NAMES].map(name => [name, empty()])) as Record<InvestmentSegment, SegmentFigures>;
    const add = (segment: SegmentName, value: number, cost: number, unpriced: boolean) => {
        for (const entry of [figures[segment], figures.all]) {
            entry.value += value;
            entry.cost += cost;
            if (unpriced) {
                entry.unpricedValue += value;
                entry.unpricedCost += cost;
            }
        }
    };
    const positionedSymbols = new Set(
        overview.holdings
            .filter(holding => holding.quantity > 0.000001 || holding.type === 'Warrant')
            .map(holding => holding.symbol)
    );
    overview.holdings
        .filter(holding => holding.quantity > 0.000001 || holding.type === 'Warrant')
        .forEach(holding => add(segmentOf(holding), holding.currentValue, holding.totalCost, !!holding.priceUnavailable));
    accounts.filter(account => !account.symbol || (!positionedSymbols.has(account.symbol) && account.balance > 0)).forEach(account => {
        const value = toEur(account.balance, account.currency);
        const cost = toEur(account.purchasePrice && account.purchasePrice > 0 ? account.purchasePrice : account.balance, account.currency);
        add(segmentOf({ type: 'Standard', subType: account.subType }), value, cost, false);
    });
    return figures;
};

export interface RealizedSale { id: string; symbol: string; date: string; quantity: number; buyPrice: number; sellPrice: number; gain: number; gainPercent: number }
export interface RealizedGains { invalidSaleIds: string[]; sales: RealizedSale[]; total: number; wins: number; losses: number; biggestWin?: RealizedSale; biggestLoss?: RealizedSale }

/** Closed trades against the average cost so far. Grants count as buys at their grant price. */
export const realizedGains = (
    transactions: InvestmentTransaction[],
    warrants: Warrant[] = [],
    toEur: (amount: number, currency: Currency) => number = amount => amount,
    currencyOf: (symbol: string) => Currency = () => 'EUR' as Currency,
    today = toLocalISOString(new Date()),
): RealizedGains => {
    const replay = replayInvestmentPositions({
        trades: transactions,
        warrants,
        today,
        method: 'average',
        toEur,
        currencyOf,
        positionGrouping: 'symbol',
        includeFeesInBasis: false,
    });

    const sales: RealizedSale[] = replay.disposals
        .filter(d => d.basisComplete && d.gainReporting !== null && d.unitBasisReporting !== null)
        .map(d => ({
            id: d.eventId,
            symbol: d.symbol,
            date: d.date,
            quantity: d.quantity,
            buyPrice: d.unitBasisReporting!,
            sellPrice: d.unitPriceReporting,
            gain: d.gainReporting!,
            gainPercent: d.gainPercent ?? 0,
        }))
        .sort((a, b) => parseLocalDate(b.date).getTime() - parseLocalDate(a.date).getTime());

    const wins = sales.filter(sale => sale.gain >= 0);
    const losses = sales.filter(sale => sale.gain < 0);
    return {
        invalidSaleIds: replay.invalidSaleIds,
        sales,
        total: sales.reduce((sum, sale) => sum + sale.gain, 0),
        wins: wins.length,
        losses: losses.length,
        biggestWin: wins.reduce<RealizedSale | undefined>((best, sale) => (!best || sale.gain > best.gain ? sale : best), undefined),
        biggestLoss: losses.reduce<RealizedSale | undefined>((worst, sale) => (!worst || sale.gain < worst.gain ? sale : worst), undefined),
    };
};

export const formatHoldingType = (subType?: InvestmentSubType) => {
    switch (subType) {
        case 'ETF':
            return 'Exchange Traded Fund';
        case 'Crypto':
            return 'Cryptocurrency';
        case 'Warrant':
            return 'Warrant';
        case 'Pension Fund':
            return 'Pension Fund';
        case 'Spare Change':
            return 'Round-up Savings';
        case 'Other':
            return 'Other Asset';
        default:
            return 'Stock';
    }
};

/** Below this many logged prices, candles would just be noise (D-011). */
export const CANDLE_MIN_POINTS = 20;

/** A chart window, oldest first, with the change across it. The last value before the window starts it, so a quiet stretch stays a flat line. */
export const historyWindow = (history: { date: string; price: number }[], days: number | null, today: Date) => {
    const from = days === null ? '' : toLocalISOString(new Date(today.getFullYear(), today.getMonth(), today.getDate() - days));
    const inside = history.filter(point => point.date.slice(0, 10) >= from);
    const before = history[history.length - inside.length - 1];
    const startsLate = !!before && inside[0]?.date.slice(0, 10) !== from;
    const points = startsLate ? [{ date: from, price: before.price }, ...inside] : inside;
    const first = points[0]?.price ?? 0;
    const last = points[points.length - 1]?.price ?? 0;
    return { points, change: last - first, changePct: first > 0 ? ((last - first) / first) * 100 : 0 };
};

/** Prices for a symbol from both logs, oldest first. Later entries for a date win. */
export const mergedPriceLog = (...logs: (PriceHistoryEntry[] | undefined)[]) => {
    const byDate = new Map<string, number>();
    logs.forEach(log => (log ?? []).forEach(entry => { if (entry?.date && typeof entry.price === 'number') byDate.set(entry.date, entry.price); }));
    return [...byDate.entries()].map(([date, price]) => ({ date, price })).sort((a, b) => a.date.slice(0, 10).localeCompare(b.date.slice(0, 10)));
};
