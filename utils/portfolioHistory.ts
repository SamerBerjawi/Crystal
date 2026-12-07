import { exceedsAvailableShares } from './saleQuantity';
import { Account, InvestmentTransaction, PriceHistoryEntry, Transaction, Warrant } from '../types';

export interface HistoryHolding {
    symbol: string;
    type: 'Standard' | 'Warrant';
    quantity: number;
    currentPrice: number;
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
}

/** Calendar day of any date string ("2026-01-05", "2026-01-05T10:00:00Z", "2026-01-05 10:00:00"). */
export const dayOf = (value: string): string => String(value || '').slice(0, 10);

const byDay = (a: { date: string }, b: { date: string }) => dayOf(a.date).localeCompare(dayOf(b.date));

/**
 * Portfolio valuation (EUR) on every date where something changed, ending with today's valuation.
 * All comparisons are on calendar days so mixed formats ("2026-01-05" vs a timestamp) cannot disagree.
 */
export function buildPortfolioHistory(args: PortfolioHistoryArgs): { date: string; price: number }[] {
    const {
        holdings, warrants, investmentTransactions, allSegments, priceHistoryFor,
        nonSymbolAccounts, transactionsByAccount, toEur, currentValuation, today,
    } = args;
    const currencyOf = args.currencyOf ?? (() => 'EUR' as Account['currency']);

    const matchingSymbols = new Set(holdings.map(h => h.symbol));
    const dateSet = new Set<string>();

    const symbols = new Set([...matchingSymbols, ...warrants.map(w => w.isin)]);
    const logs = new Map([...symbols].map(symbol => [symbol, priceHistoryFor(symbol)]));
    for (const log of logs.values()) for (const e of log) dateSet.add(dayOf(e.date));
    warrants.forEach(w => { if (w.grantDate) dateSet.add(dayOf(w.grantDate)); });
    investmentTransactions.forEach(tx => {
        if (allSegments || matchingSymbols.has(tx.symbol)) dateSet.add(dayOf(tx.date));
    });
    nonSymbolAccounts.forEach(acc => {
        (acc.priceHistory || []).forEach(e => { if (e?.date) dateSet.add(dayOf(e.date)); });
        (transactionsByAccount[acc.id] || []).forEach(tx => { if (tx?.date) dateSet.add(dayOf(tx.date)); });
    });

    const allDates = Array.from(dateSet).filter(date => date && date <= today).sort();
    if (allDates.length === 0) {
        return currentValuation > 0 ? [{ date: today, price: Number(currentValuation.toFixed(2)) }] : [];
    }

    const events = [
        ...investmentTransactions.filter(tx => symbols.has(tx.symbol)).map(tx => ({
            ...tx, currency: tx.currency ?? 'EUR',
        })),
        ...warrants.map(w => ({ symbol: w.isin, date: w.grantDate, quantity: w.quantity,
            type: 'buy', price: w.grantPrice, currency: w.grantCurrency ?? currencyOf(w.isin) })),
    ].sort((a, b) => byDay(a, b) || Number(b.type === 'buy') - Number(a.type === 'buy'));
    const traded = new Set(events.map(event => event.symbol));
    const quantities = new Map(holdings.map(h => [h.symbol, traded.has(h.symbol) ? 0 : h.quantity]));
    const lastTrades = new Map<string, { price: number; currency: string }>();
    const quoteIndexes = new Map<string, number>();
    let eventIndex = 0;
    const history = allDates.map(date => {
        let total = 0;
        while (eventIndex < events.length && dayOf(events[eventIndex].date) <= date) {
            const event = events[eventIndex++];
            const held = quantities.get(event.symbol) ?? 0;
            if (event.type === 'sell' && exceedsAvailableShares(event.quantity, held)) continue;
            quantities.set(event.symbol, event.type === 'buy' ? held + event.quantity : Math.max(0, held - event.quantity));
            lastTrades.set(event.symbol, event);
        }
        for (const [symbol, quantity] of quantities) {
            const log = logs.get(symbol) ?? [];
            let index = quoteIndexes.get(symbol) ?? -1;
            while (index + 1 < log.length && dayOf(log[index + 1].date) <= date) index++;
            quoteIndexes.set(symbol, index);
            const price = index >= 0 ? { price: log[index].price, currency: currencyOf(symbol) } : lastTrades.get(symbol);
            if (price && quantity > 0) total += toEur(quantity * price.price, price.currency);
        }

        nonSymbolAccounts.forEach(acc => {
            if ((acc.openingDate && date < acc.openingDate) || (acc.closureDetails && date >= acc.closureDetails.date)) return;
            if (acc.priceHistory && acc.priceHistory.length > 0) {
                const sorted = [...acc.priceHistory].sort(byDay);
                const past = sorted.filter(e => dayOf(e.date) <= date);
                const p = past.length > 0 ? past[past.length - 1].price : 0;
                total += toEur(p, acc.currency);
                return;
            }
            const accTxs = transactionsByAccount[acc.id] || [];
            if (accTxs.length === 0) {
                total += toEur(acc.balance, acc.currency);
                return;
            }
            // Transaction amounts are signed (expenses are negative): undo the ones that happen after `date`.
            const futureNet = accTxs.filter(t => dayOf(t.date) > date && dayOf(t.date) <= today).reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
            total += toEur(Math.max(0, acc.balance - futureNet), acc.currency);
        });

        return { date, price: Number(total.toFixed(2)) };
    });

    const last = history[history.length - 1];
    if (last.date !== today) history.push({ date: today, price: Number(currentValuation.toFixed(2)) });
    else last.price = Number(currentValuation.toFixed(2));
    return history;
}
