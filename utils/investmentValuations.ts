import type { Currency, PriceHistoryEntry, QuoteObservation } from '../types';
import { parseLocalDate } from '../utils';

export interface ResolvedQuote {
  price: number | null;
  date?: string;
  status: NonNullable<QuoteObservation['status']>;
  source?: QuoteObservation['source'];
  locked: boolean;
  adjusted: boolean;
  ageDays?: number;
  currency?: Currency;
}

const dayOf = (value: string): string => String(value || '').slice(0, 10);

const isoDayMs = (day: string): number => {
  if (day.length >= 10 && day[4] === '-' && day[7] === '-') {
    const y = Number(day.slice(0, 4));
    const m = Number(day.slice(5, 7));
    const d = Number(day.slice(8, 10));
    if (Number.isFinite(y) && Number.isFinite(m) && Number.isFinite(d)) {
      return Date.UTC(y, m - 1, d);
    }
  }
  return parseLocalDate(day).getTime();
};

const dayDiff = (later: string, earlier: string): number =>
  Math.max(0, Math.round((isoDayMs(later) - isoDayMs(earlier)) / 86_400_000));

export interface PreparedQuoteEntry {
  entry: PriceHistoryEntry;
  day: string;
}

export function prepareSortedQuoteEntries(entries: PriceHistoryEntry[]): PreparedQuoteEntry[] {
  const valid: PreparedQuoteEntry[] = [];
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (e?.date && Number.isFinite(e.price) && e.price >= 0) {
      valid.push({ entry: e, day: dayOf(e.date) });
    }
  }
  valid.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  return valid;
}

function resolveQuoteFromCandidate(
  latest: PriceHistoryEntry | undefined,
  latestDay: string,
  targetDay: string,
  opts: {
    staleAfterDays?: number;
    allowEstimateFallback?: { lastTradePrice?: number; averageCost?: number };
    holdingCurrency?: Currency;
  },
): ResolvedQuote {
  const staleAfterDays = opts.staleAfterDays ?? 7;

  if (latest) {
    const ageDays = dayDiff(targetDay, latestDay);
    // Legitimate zero terminal valuation (never replaced with cost fallback)
    if (latest.price === 0 && (latest.status === 'zero_valued' || latest.source === 'zero_terminal' || latest.source === 'manual' || latest.locked)) {
      return {
        price: 0,
        date: latestDay,
        status: 'zero_valued',
        source: latest.source ?? 'zero_terminal',
        locked: !!latest.locked,
        adjusted: !!latest.adjusted,
        ageDays,
        currency: latest.currency ?? opts.holdingCurrency,
      };
    }

    if (latest.price > 0) {
      let status: NonNullable<QuoteObservation['status']> = latest.status ?? (latest.source === 'manual' ? 'manual' : 'verified');
      if (latest.locked) status = 'locked';
      else if (ageDays > staleAfterDays && status === 'verified') status = 'stale';

      return {
        price: latest.price,
        date: latestDay,
        status,
        source: latest.source ?? (latest.locked ? 'manual' : undefined),
        locked: !!latest.locked,
        adjusted: !!latest.adjusted,
        ageDays,
        currency: latest.currency ?? opts.holdingCurrency,
      };
    }
  }

  if (opts.allowEstimateFallback?.lastTradePrice && opts.allowEstimateFallback.lastTradePrice > 0) {
    return {
      price: opts.allowEstimateFallback.lastTradePrice,
      status: 'estimated_last_trade',
      source: 'last_trade',
      locked: false,
      adjusted: false,
      currency: opts.holdingCurrency,
    };
  }

  if (opts.allowEstimateFallback?.averageCost && opts.allowEstimateFallback.averageCost > 0) {
    return {
      price: opts.allowEstimateFallback.averageCost,
      status: 'estimated_cost',
      source: 'cost_fallback',
      locked: false,
      adjusted: false,
      currency: opts.holdingCurrency,
    };
  }

  return {
    price: null,
    status: 'unknown',
    locked: false,
    adjusted: false,
    currency: opts.holdingCurrency,
  };
}

/**
 * Resolves the effective quote on `date` without ever borrowing future observations.
 * Distinguishes legitimate terminal zero (`status === 'zero_valued'` / explicit manual zero) from missing quotes (`unknown`).
 */
export function resolveQuoteOnDate(
  entries: PriceHistoryEntry[],
  date: string,
  opts: {
    staleAfterDays?: number;
    allowEstimateFallback?: { lastTradePrice?: number; averageCost?: number };
    holdingCurrency?: Currency;
  } = {},
): ResolvedQuote {
  const targetDay = dayOf(date);
  let latest: PriceHistoryEntry | undefined;
  let latestDay = '';

  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (!e?.date || !Number.isFinite(e.price) || e.price < 0) continue;
    const d = dayOf(e.date);
    if (d <= targetDay && (latest === undefined || d >= latestDay)) {
      latest = e;
      latestDay = d;
    }
  }

  return resolveQuoteFromCandidate(latest, latestDay, targetDay, opts);
}

/**
 * Monotonic cursor resolver for pre-sorted entries in time-series sweeps (`buildPortfolioHistoryDetailed`).
 */
export function resolvePreparedQuoteAtDate(
  prepared: PreparedQuoteEntry[],
  cursorRef: { index: number },
  date: string,
  opts: {
    staleAfterDays?: number;
    allowEstimateFallback?: { lastTradePrice?: number; averageCost?: number };
    holdingCurrency?: Currency;
  } = {},
): ResolvedQuote {
  const targetDay = dayOf(date);
  while (cursorRef.index + 1 < prepared.length && prepared[cursorRef.index + 1].day <= targetDay) {
    cursorRef.index++;
  }
  const item = cursorRef.index >= 0 ? prepared[cursorRef.index] : undefined;
  return resolveQuoteFromCandidate(item?.entry, item?.day ?? '', targetDay, opts);
}

/**
 * Inserts or updates a price observation.
 * - Older entries never displace newer observations for latest-price lookups (AT-012).
 * - Locked manual prices on the same date are preserved against non-manual provider refreshes (AT-015).
 */
export function upsertHistoricalPriceEntry(
  entries: PriceHistoryEntry[],
  newEntry: PriceHistoryEntry,
): { entries: PriceHistoryEntry[]; preservedLock: boolean } {
  const targetDay = dayOf(newEntry.date);
  const existing = entries.find(e => dayOf(e.date) === targetDay);
  if (existing?.locked && newEntry.source !== 'manual' && !newEntry.locked) {
    return { entries: [...entries], preservedLock: true };
  }

  const next = entries.filter(e => dayOf(e.date) !== targetDay);
  next.push({ ...newEntry, date: targetDay });
  next.sort((a, b) => dayOf(a.date).localeCompare(dayOf(b.date)));
  return { entries: next, preservedLock: false };
}

export function resetManualPriceLock(
  entries: PriceHistoryEntry[],
  date?: string,
): PriceHistoryEntry[] {
  const targetDay = date ? dayOf(date) : undefined;
  return entries
    .filter(e => {
      if (targetDay && dayOf(e.date) !== targetDay) return true;
      // Remove manual-only lock records if they were pure manual overrides, or clear locked flag
      return !(e.locked && e.source === 'manual');
    })
    .map(e => (!targetDay || dayOf(e.date) === targetDay ? { ...e, locked: false } : e));
}

/**
 * Prevents double-adjusting split ratios on provider quotes that are already split-adjusted (AT-016).
 */
export function effectiveSplitAdjustment(
  priceEntry: Pick<PriceHistoryEntry, 'adjusted'> | undefined,
  splitFactor: number,
): number {
  if (priceEntry?.adjusted) return 1;
  return splitFactor;
}
