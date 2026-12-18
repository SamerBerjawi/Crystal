import type {
  Currency,
  HoldingSummary,
  PriceHistoryEntry,
  QuoteObservation,
} from '../types';
import {
  resetManualPriceLock,
  resolveQuoteOnDate,
  upsertHistoricalPriceEntry,
} from './investmentValuations';

export interface BatchQuoteUpdate {
  symbol: string;
  date: string;
  price: number;
  currency?: Currency;
  source: NonNullable<QuoteObservation['source']>;
  observedAt?: string;
}

export interface BatchQuoteApplyResult {
  prices: Record<string, number>;
  history: Record<string, PriceHistoryEntry[]>;
  appliedSymbols: string[];
  preservedLockedSymbols: string[];
}

export interface QuoteCoverageSummary {
  totalHoldings: number;
  pricedCount: number;
  zeroValuedCount: number;
  manualLockedCount: number;
  staleCount: number;
  unpricedCount: number;
  unpricedSymbols: string[];
}

/**
 * Applies fetched batch quotes into warrantPrices and warrantPriceHistory while preserving
 * locked manual user prices (AT-015) and historical entries without rewriting history (AT-012).
 */
export function applyBatchQuotes(
  currentPrices: Record<string, number>,
  currentHistory: Record<string, PriceHistoryEntry[]>,
  updates: BatchQuoteUpdate[],
  latestAsOfDate?: string
): BatchQuoteApplyResult {
  const prices = { ...currentPrices };
  const history: Record<string, PriceHistoryEntry[]> = { ...currentHistory };
  const appliedSymbols: string[] = [];
  const preservedLockedSymbols: string[] = [];

  for (const upd of updates) {
    const sym = upd.symbol.trim().toUpperCase();
    const existingList = history[sym] ?? [];
    const lockedLatest = existingList.some(e => e.locked && e.date === upd.date)
      || existingList.some(e => e.locked && (!latestAsOfDate || e.date >= upd.date));

    if (upd.source !== 'manual' && lockedLatest) {
      preservedLockedSymbols.push(sym);
      continue;
    }

    const { entries: updatedHistory } = upsertHistoricalPriceEntry(
      existingList,
      {
        date: upd.date,
        price: upd.price,
        currency: upd.currency,
        source: upd.source,
        status: upd.price === 0 ? 'zero_valued' : upd.source === 'manual' ? 'locked' : 'verified',
        locked: upd.source === 'manual',
      }
    );
    history[sym] = updatedHistory;

    const latestEntry = [...updatedHistory].sort((a, b) => b.date.localeCompare(a.date))[0];
    if (latestEntry && upd.date >= latestEntry.date) {
      prices[sym] = latestEntry.price;
    }
    appliedSymbols.push(sym);
  }

  return {
    prices,
    history,
    appliedSymbols,
    preservedLockedSymbols,
  };
}

/**
 * Sets or updates a manual price entry with optional lock protection (AT-012, AT-015),
 * returning updated prices + history without mutating the latest price when adding older history.
 */
export function setManualPriceOverride(
  currentPrices: Record<string, number>,
  currentHistory: Record<string, PriceHistoryEntry[]>,
  input: {
    symbol: string;
    date: string;
    price: number;
    currency?: Currency;
    locked?: boolean;
  }
): { prices: Record<string, number>; history: Record<string, PriceHistoryEntry[]> } {
  const sym = input.symbol.trim().toUpperCase();
  const existing = currentHistory[sym] ?? [];
  const locked = input.locked ?? true;
  const { entries: updatedList } = upsertHistoricalPriceEntry(
    existing,
    {
      date: input.date,
      price: input.price,
      currency: input.currency,
      source: input.price === 0 ? 'zero_terminal' : 'manual',
      status: input.price === 0 ? 'zero_valued' : locked ? 'locked' : 'manual',
      locked,
    }
  );

  const prices = { ...currentPrices };
  const latest = [...updatedList].sort((a, b) => b.date.localeCompare(a.date))[0];
  if (latest) {
    prices[sym] = latest.price;
  }

  return {
    prices,
    history: {
      ...currentHistory,
      [sym]: updatedList,
    },
  };
}

/**
 * Unlocks manual price overrides for a symbol and restores current quote priority (AT-015).
 */
export function clearManualPriceOverride(
  currentPrices: Record<string, number>,
  currentHistory: Record<string, PriceHistoryEntry[]>,
  symbol: string,
  restoredLatestQuote?: { date: string; price: number; source: 'twelvedata' | 'web' }
): { prices: Record<string, number>; history: Record<string, PriceHistoryEntry[]> } {
  const sym = symbol.trim().toUpperCase();
  let updatedList = resetManualPriceLock(currentHistory[sym] ?? []);
  if (restoredLatestQuote) {
    updatedList = upsertHistoricalPriceEntry(
      updatedList,
      {
        date: restoredLatestQuote.date,
        price: restoredLatestQuote.price,
        source: restoredLatestQuote.source,
        status: 'verified',
        locked: false,
      }
    ).entries;
  }
  const latest = [...updatedList].sort((a, b) => b.date.localeCompare(a.date))[0];
  const prices = { ...currentPrices };
  if (latest !== undefined) {
    prices[sym] = latest.price;
  } else {
    delete prices[sym];
  }
  return {
    prices,
    history: {
      ...currentHistory,
      [sym]: updatedList,
    },
  };
}

export function summarizeQuoteCoverage(
  holdings: HoldingSummary[],
  prices: Record<string, number>,
  history: Record<string, PriceHistoryEntry[]>,
  asOfDate: string,
  staleThresholdDays = 7
): QuoteCoverageSummary {
  let pricedCount = 0;
  let zeroValuedCount = 0;
  let manualLockedCount = 0;
  let staleCount = 0;
  let unpricedCount = 0;
  const unpricedSymbols: string[] = [];

  for (const h of holdings) {
    if (!(h.quantity > 0)) continue;
    const rawEntries = history[h.symbol] ?? [];
    const effectiveEntries: PriceHistoryEntry[] = rawEntries.length > 0
      ? rawEntries
      : typeof prices[h.symbol] === 'number' && !h.priceUnavailable
        ? [{
            date: asOfDate,
            price: prices[h.symbol],
            source: prices[h.symbol] === 0 ? 'zero_terminal' : 'manual',
            status: prices[h.symbol] === 0 ? 'zero_valued' : 'manual',
          }]
        : [];

    const resolution = resolveQuoteOnDate(effectiveEntries, asOfDate, {
      staleAfterDays: staleThresholdDays,
      holdingCurrency: h.currency,
    });

    if (resolution.status === 'zero_valued') {
      zeroValuedCount += 1;
      pricedCount += 1;
    } else if (resolution.status === 'manual' || resolution.status === 'locked') {
      manualLockedCount += 1;
      pricedCount += 1;
    } else if (resolution.status === 'verified' || resolution.status === 'delayed') {
      pricedCount += 1;
    } else if (resolution.status === 'stale') {
      pricedCount += 1;
      staleCount += 1;
    } else {
      unpricedCount += 1;
      unpricedSymbols.push(h.symbol);
    }
  }

  return {
    totalHoldings: pricedCount + unpricedCount,
    pricedCount,
    zeroValuedCount,
    manualLockedCount,
    staleCount,
    unpricedCount,
    unpricedSymbols,
  };
}
