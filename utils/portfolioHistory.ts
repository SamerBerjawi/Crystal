import { exceedsAvailableShares } from './saleQuantity';
import { Account, Currency, HistoricalFxStore, InvestmentTransaction, PriceHistoryEntry, Transaction, Warrant } from '../types';
import { safeAdd, safeMultiply, round2 } from '../utils';
import { convertHistoricalAmount } from './historicalFx';
import { prepareSortedQuoteEntries, PreparedQuoteEntry, resolvePreparedQuoteAtDate } from './investmentValuations';
import { effectiveEventType } from './investmentEngine';

export interface HistoryHolding {
    symbol: string;
    type: 'Standard' | 'Warrant';
    quantity: number;
    currentPrice: number;
    /** Explicit opening date; untraded holdings never appear before this date (AT-005). */
    openingDate?: string;
}

export interface PortfolioHistoryArgs {
    holdings: HistoryHolding[];
    warrants: Warrant[];
    investmentTransactions: InvestmentTransaction[];
    /** true for the "all" segment: every transaction contributes a date, not only those of the matching holdings. */
    allSegments: boolean;
    /** Sorted (oldest first) price log for a symbol/ISIN. */
    priceHistoryFor: (symbol: string) => PriceHistoryEntry[];
    prices: Record<string, number | null>;
    nonSymbolAccounts: Account[];
    transactionsByAccount: Record<string, Transaction[]>;
    toEur: (amount: number, currency: Account['currency']) => number;
    /** The currency a symbol's prices are in. EUR when left out. */
    currencyOf?: (symbol: string) => Account['currency'];
    currentValuation: number;
    /** YYYY-MM-DD */
    today: string;
    /** Optional historical FX store + reporting currency for date-specific conversion (IR-103/IR-104). */
    historicalFx?: HistoricalFxStore;
    currentRates?: Record<string, number>;
    reportingCurrency?: Currency;
    /** When true, untraded holdings require explicit `openingDate` before appearing in historical series (AT-005). */
    strictOpeningEvidence?: boolean;
}

export interface PortfolioHistoryPoint {
    date: string;
    price: number;
    marketValue: number;
    cashValue: number;
    verifiedShare: number;
    estimatedShare: number;
    unknownCount: number;
    fxEstimated: boolean;
}

export interface PortfolioHistoryDetailed {
    points: PortfolioHistoryPoint[];
    coverageSummary: {
        valuedPositions: number;
        totalPositions: number;
        verifiedValueShare: number;
        estimatedValueShare: number;
        unknownValueCount: number;
        earliestEvidenceDate: string | null;
    };
}

/** Calendar day of any date string ("2026-01-05", "2026-01-05T10:00:00Z", "2026-01-05 10:00:00"). */
export const dayOf = (value: string): string => String(value || '').slice(0, 10);

const byDay = (a: { date: string }, b: { date: string }) => dayOf(a.date).localeCompare(dayOf(b.date));

export function buildPortfolioHistoryDetailed(args: PortfolioHistoryArgs): PortfolioHistoryDetailed {
    const {
        holdings, warrants, investmentTransactions, allSegments, priceHistoryFor,
        nonSymbolAccounts, transactionsByAccount, toEur, currentValuation, today,
    } = args;
    const currencyOf = args.currencyOf ?? (() => 'EUR' as Account['currency']);
    const reportingCurrency = (args.reportingCurrency ?? 'EUR').toUpperCase();

    const convertOnDate = (amount: number, currency: Currency, date: string): { value: number; estimated: boolean; unavailable: boolean } => {
        if (currency.toUpperCase() === reportingCurrency) {
            return { value: amount, estimated: false, unavailable: false };
        }
        if (args.historicalFx) {
            const res = convertHistoricalAmount(amount, {
                from: currency,
                to: reportingCurrency,
                date,
                store: args.historicalFx,
                currentRates: args.currentRates,
                allowCurrentRateEstimate: true,
            });
            if (res.amount !== null) {
                return { value: res.amount, estimated: res.fx.isEstimate, unavailable: false };
            }
            return { value: 0, estimated: true, unavailable: true };
        }
        return { value: toEur(amount, currency), estimated: true, unavailable: false };
    };

    const matchingSymbols = new Set(holdings.map(h => h.symbol));
    const dateSet = new Set<string>();

    const tradedSymbols = investmentTransactions
        .filter(tx => tx.status !== 'pending' && tx.status !== 'reversed' && tx.status !== 'future' && (allSegments || matchingSymbols.has(tx.symbol)))
        .map(tx => tx.symbol);
    const symbols = new Set([...matchingSymbols, ...warrants.map(w => w.isin), ...tradedSymbols]);
    const logs = new Map([...symbols].map(symbol => [symbol, priceHistoryFor(symbol)]));
    for (const log of logs.values()) for (const e of log) dateSet.add(dayOf(e.date));
    warrants.forEach(w => { if (w.grantDate) dateSet.add(dayOf(w.grantDate)); });
    investmentTransactions.forEach(tx => {
        if (tx.status === 'pending' || tx.status === 'reversed' || tx.status === 'future') return;
        if (allSegments || matchingSymbols.has(tx.symbol)) dateSet.add(dayOf(tx.date));
    });
    holdings.forEach(h => { if (h.openingDate) dateSet.add(dayOf(h.openingDate)); });
    nonSymbolAccounts.forEach(acc => {
        if (acc.openingDate) dateSet.add(dayOf(acc.openingDate));
        (acc.priceHistory || []).forEach(e => { if (e?.date) dateSet.add(dayOf(e.date)); });
        (transactionsByAccount[acc.id] || []).forEach(tx => { if (tx?.date && !tx.isPending) dateSet.add(dayOf(tx.date)); });
    });

    const allDates = Array.from(dateSet).filter(date => date && date <= today).sort();
    if (allDates.length === 0) {
        const rounded = round2(currentValuation);
        return {
            points: currentValuation > 0
                ? [{ date: today, price: rounded, marketValue: rounded, cashValue: 0, verifiedShare: 0, estimatedShare: 1, unknownCount: 0, fxEstimated: false }]
                : [],
            coverageSummary: {
                valuedPositions: currentValuation > 0 ? holdings.length : 0,
                totalPositions: holdings.length,
                verifiedValueShare: 0,
                estimatedValueShare: currentValuation > 0 ? 1 : 0,
                unknownValueCount: 0,
                earliestEvidenceDate: currentValuation > 0 ? today : null,
            },
        };
    }

    const events = [
        ...investmentTransactions
            .filter(tx => symbols.has(tx.symbol) && tx.status !== 'pending' && tx.status !== 'reversed' && tx.status !== 'future')
            .map(tx => ({
                ...tx,
                currency: tx.currency ?? 'EUR',
                et: effectiveEventType(tx),
            })),
        ...warrants.map(w => ({
            symbol: w.isin,
            date: w.grantDate,
            quantity: w.quantity,
            type: 'buy' as const,
            et: 'grant' as const,
            price: w.grantPrice,
            currency: w.grantCurrency ?? currencyOf(w.isin),
            splitRatio: undefined as number | undefined,
        })),
    ].sort((a, b) => byDay(a, b) || Number(a.et === 'buy' || a.et === 'grant' ? -1 : 1) - Number(b.et === 'buy' || b.et === 'grant' ? -1 : 1));

    const traded = new Set(events.map(event => event.symbol));
    const untradedHoldings = new Map<string, HistoryHolding>();
    const quantities = new Map<string, number>();
    for (const h of holdings) {
        if (traded.has(h.symbol)) {
            quantities.set(h.symbol, 0);
        } else if (h.openingDate || args.strictOpeningEvidence) {
            untradedHoldings.set(h.symbol, h);
            quantities.set(h.symbol, 0);
        } else {
            quantities.set(h.symbol, h.quantity);
        }
    }

    const preparedLogs = new Map<string, PreparedQuoteEntry[]>();
    const symbolCursors = new Map<string, { index: number }>();
    for (const [symbol, rawLog] of logs.entries()) {
        preparedLogs.set(symbol, prepareSortedQuoteEntries(rawLog));
        symbolCursors.set(symbol, { index: -1 });
    }

    const accountStates = nonSymbolAccounts.map(acc => {
        const preparedHistory = acc.priceHistory && acc.priceHistory.length > 0
            ? prepareSortedQuoteEntries(acc.priceHistory)
            : null;
        const rawTxs = preparedHistory ? [] : (transactionsByAccount[acc.id] || []).filter(t => !t.isPending);
        const sortedTxs = rawTxs
            .map(t => ({ day: dayOf(t.date), amount: Number(t.amount) || 0 }))
            .filter(t => t.day <= today)
            .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
        let futureNet = 0;
        for (let i = 0; i < sortedTxs.length; i++) futureNet += sortedTxs[i].amount;
        return {
            acc,
            preparedHistory,
            quoteCursor: { index: -1 },
            hasAnyTxs: (transactionsByAccount[acc.id] || []).some(t => !t.isPending),
            sortedTxs,
            txCursor: 0,
            futureNet,
        };
    });

    const lastTrades = new Map<string, { price: number; currency: string }>();
    let eventIndex = 0;

    const points: PortfolioHistoryPoint[] = allDates.map(date => {
        for (const [symbol, h] of untradedHoldings.entries()) {
            const effectiveOpen = h.openingDate ? dayOf(h.openingDate) : today;
            if (date >= effectiveOpen) {
                quantities.set(symbol, h.quantity);
            }
        }

        while (eventIndex < events.length && dayOf(events[eventIndex].date) <= date) {
            const event = events[eventIndex++];
            const held = quantities.get(event.symbol) ?? 0;
            if (event.et === 'split' || event.et === 'reverse_split') {
                const ratio = event.splitRatio;
                if (ratio && ratio > 0) {
                    const eff = event.et === 'reverse_split' && ratio > 1 ? 1 / ratio : ratio;
                    quantities.set(event.symbol, safeMultiply(held, eff));
                }
                continue;
            }
            if (event.et === 'sell' || event.et === 'redemption' || event.et === 'exercise' || event.et === 'expiry' || event.et === 'transfer_out') {
                if (exceedsAvailableShares(event.quantity, held)) continue;
                quantities.set(event.symbol, Math.max(0, held - event.quantity));
                lastTrades.set(event.symbol, event);
                continue;
            }
            if (event.et === 'buy' || event.et === 'grant' || event.et === 'reinvestment' || event.et === 'opening_position' || event.et === 'transfer_in') {
                quantities.set(event.symbol, held + event.quantity);
                if (event.price > 0) lastTrades.set(event.symbol, event);
            }
        }

        let marketValue = 0;
        let verifiedValue = 0;
        let estimatedValue = 0;
        let unknownCount = 0;
        let fxEstimated = false;

        for (const [symbol, quantity] of quantities) {
            if (quantity <= 1e-8) continue;
            const prepared = preparedLogs.get(symbol) ?? [];
            let cursor = symbolCursors.get(symbol);
            if (!cursor) {
                cursor = { index: -1 };
                symbolCursors.set(symbol, cursor);
            }
            const holdCurr = currencyOf(symbol);
            const fallbackTrade = lastTrades.get(symbol);
            const quote = resolvePreparedQuoteAtDate(prepared, cursor, date, {
                holdingCurrency: holdCurr,
                allowEstimateFallback: fallbackTrade ? { lastTradePrice: fallbackTrade.price } : undefined,
            });
            if (quote.price === null) {
                unknownCount++;
                continue;
            }
            const priceCurrency = quote.status === 'estimated_last_trade' && fallbackTrade ? fallbackTrade.currency : (quote.currency ?? holdCurr);
            const converted = convertOnDate(safeMultiply(quantity, quote.price), priceCurrency, date);
            if (converted.unavailable) {
                unknownCount++;
                fxEstimated = true;
                continue;
            }
            if (converted.estimated) fxEstimated = true;
            marketValue = safeAdd(marketValue, converted.value);
            if (quote.status === 'verified' || quote.status === 'manual' || quote.status === 'locked' || quote.status === 'zero_valued') {
                verifiedValue = safeAdd(verifiedValue, converted.value);
            } else {
                estimatedValue = safeAdd(estimatedValue, converted.value);
            }
        }

        let cashValue = 0;
        for (let i = 0; i < accountStates.length; i++) {
            const state = accountStates[i];
            const acc = state.acc;
            if ((acc.openingDate && date < acc.openingDate) || (acc.closureDetails && date >= acc.closureDetails.date)) continue;
            if (state.preparedHistory) {
                const quote = resolvePreparedQuoteAtDate(state.preparedHistory, state.quoteCursor, date, { holdingCurrency: acc.currency });
                const val = quote.price ?? 0;
                const conv = convertOnDate(val, acc.currency, date);
                cashValue = safeAdd(cashValue, conv.value);
                if (quote.status === 'verified' || quote.status === 'manual' || quote.status === 'locked') {
                    verifiedValue = safeAdd(verifiedValue, conv.value);
                } else {
                    estimatedValue = safeAdd(estimatedValue, conv.value);
                }
                continue;
            }
            if (!state.hasAnyTxs) {
                if (args.strictOpeningEvidence && !acc.openingDate && date < today) {
                    unknownCount++;
                    continue;
                }
                const conv = convertOnDate(acc.balance, acc.currency, date);
                cashValue = safeAdd(cashValue, conv.value);
                estimatedValue = safeAdd(estimatedValue, conv.value);
                continue;
            }
            while (state.txCursor < state.sortedTxs.length && state.sortedTxs[state.txCursor].day <= date) {
                state.futureNet -= state.sortedTxs[state.txCursor].amount;
                state.txCursor++;
            }
            const conv = convertOnDate(Math.max(0, acc.balance - state.futureNet), acc.currency, date);
            cashValue = safeAdd(cashValue, conv.value);
            verifiedValue = safeAdd(verifiedValue, conv.value);
        }

        const total = safeAdd(marketValue, cashValue);
        return {
            date,
            price: round2(total),
            marketValue: round2(marketValue),
            cashValue: round2(cashValue),
            verifiedShare: total > 0 ? verifiedValue / total : 0,
            estimatedShare: total > 0 ? estimatedValue / total : 0,
            unknownCount,
            fxEstimated,
        };
    });

    const last = points[points.length - 1];
    const roundedCurrent = round2(currentValuation);
    if (last.date !== today) {
        points.push({
            date: today,
            price: roundedCurrent,
            marketValue: roundedCurrent,
            cashValue: 0,
            verifiedShare: last.verifiedShare,
            estimatedShare: last.estimatedShare,
            unknownCount: last.unknownCount,
            fxEstimated: last.fxEstimated,
        });
    } else {
        last.price = roundedCurrent;
    }

    const latest = points[points.length - 1];
    return {
        points,
        coverageSummary: {
            valuedPositions: Math.max(0, holdings.length - latest.unknownCount),
            totalPositions: holdings.length,
            verifiedValueShare: latest.verifiedShare,
            estimatedValueShare: latest.estimatedShare,
            unknownValueCount: latest.unknownCount,
            earliestEvidenceDate: allDates[0] ?? null,
        },
    };
}

/**
 * Portfolio valuation (reporting currency) on every date where something changed, ending with today's valuation.
 * All comparisons are on calendar days so mixed formats ("2026-01-05" vs a timestamp) cannot disagree.
 */
export function buildPortfolioHistory(args: PortfolioHistoryArgs): { date: string; price: number }[] {
    return buildPortfolioHistoryDetailed(args).points.map(p => ({ date: p.date, price: p.price }));
}
