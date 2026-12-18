import type {
  Currency,
  PriceHistoryEntry,
  SmartPriceBinding,
} from '../types';
import { CURRENCIES as SUPPORTED_CURRENCIES } from '../constants';
import { fetchBestQuote } from '../src/services/twelveDataService';
import { fetchSmartPrice } from './smartPrice';

export type MarketDataProviderId =
  | 'twelve_data'
  | 'smart_price'
  | 'frankfurter_ecb'
  | 'manual_observation';

export interface ProviderCapabilitySpec {
  id: MarketDataProviderId;
  displayName: string;
  requiresKey: boolean;
  commercialApiRequired: boolean;
  supportsLatestQuotes: boolean;
  supportsHistoricalFx: boolean;
  freeTierCreditsPerMinute?: number;
  freeTierCreditsPerDay?: number;
  notes: string;
}

export const MARKET_DATA_PROVIDERS: Record<MarketDataProviderId, ProviderCapabilitySpec> = {
  twelve_data: {
    id: 'twelve_data',
    displayName: 'Twelve Data',
    requiresKey: true,
    commercialApiRequired: false,
    supportsLatestQuotes: true,
    supportsHistoricalFx: false,
    freeTierCreditsPerMinute: 8,
    freeTierCreditsPerDay: 800,
    notes: 'Optional user-supplied API key. Free tier limited to 8 credits/min and 800/day; quotes carry explicit currency and optional exchange.',
  },
  smart_price: {
    id: 'smart_price',
    displayName: 'Smart Price (user-configured page binding)',
    requiresKey: false,
    commercialApiRequired: false,
    supportsLatestQuotes: true,
    supportsHistoricalFx: false,
    notes: 'Uses user-selected CSS selector via backend SSRF-checked fetch (/api/smart-fetch) with no scraping automation.',
  },
  frankfurter_ecb: {
    id: 'frankfurter_ecb',
    displayName: 'Frankfurter / European Central Bank',
    requiresKey: false,
    commercialApiRequired: false,
    supportsLatestQuotes: false,
    supportsHistoricalFx: true,
    notes: 'Public ECB reference rates via Frankfurter with business-day forward/prior observation policy.',
  },
  manual_observation: {
    id: 'manual_observation',
    displayName: 'Manual statement / user entry',
    requiresKey: false,
    commercialApiRequired: false,
    supportsLatestQuotes: true,
    supportsHistoricalFx: true,
    notes: 'Authoritative local offline valuations and statement rates.',
  },
};

export interface ProviderCallRecord {
  timestampMs: number;
}

export class ProviderBudgetTracker {
  private readonly history = new Map<MarketDataProviderId, ProviderCallRecord[]>();

  constructor(private readonly nowFn: () => number = () => Date.now()) {}

  canRequest(provider: MarketDataProviderId): { allowed: boolean; reason?: string } {
    const spec = MARKET_DATA_PROVIDERS[provider];
    const now = this.nowFn();
    const calls = (this.history.get(provider) ?? []).filter(c => now - c.timestampMs < 86_400_000);
    this.history.set(provider, calls);

    if (spec.freeTierCreditsPerMinute !== undefined) {
      const lastMinute = calls.filter(c => now - c.timestampMs < 60_000).length;
      if (lastMinute >= spec.freeTierCreditsPerMinute) {
        return {
          allowed: false,
          reason: `${spec.displayName} per-minute budget (${spec.freeTierCreditsPerMinute}/min) exhausted.`,
        };
      }
    }

    if (spec.freeTierCreditsPerDay !== undefined && calls.length >= spec.freeTierCreditsPerDay) {
      return {
        allowed: false,
        reason: `${spec.displayName} daily budget (${spec.freeTierCreditsPerDay}/day) exhausted.`,
      };
    }

    return { allowed: true };
  }

  recordRequest(provider: MarketDataProviderId): void {
    const list = this.history.get(provider) ?? [];
    list.push({ timestampMs: this.nowFn() });
    this.history.set(provider, list);
  }

  usageCount(provider: MarketDataProviderId, windowMs = 60_000): number {
    const now = this.nowFn();
    return (this.history.get(provider) ?? []).filter(c => now - c.timestampMs < windowMs).length;
  }
}

export async function withRetryBackoff<T>(
  operation: () => Promise<T>,
  options: {
    maxAttempts?: number;
    baseDelayMs?: number;
    sleepFn?: (ms: number) => Promise<void>;
    shouldRetry?: (error: unknown) => boolean;
  } = {}
): Promise<T> {
  const maxAttempts = Math.max(1, options.maxAttempts ?? 3);
  const baseDelayMs = Math.max(0, options.baseDelayMs ?? 150);
  const sleep = options.sleepFn ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
  const shouldRetry = options.shouldRetry ?? (err => {
    const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
    return !msg.includes('rate limit') && !msg.includes('missing twelve data api key');
  });

  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (attempt >= maxAttempts || !shouldRetry(error)) {
        throw error;
      }
      await sleep(baseDelayMs * Math.pow(2, attempt - 1));
    }
  }
  throw lastError;
}

export interface QuoteLookupOutcome {
  symbol: string;
  status: 'fresh' | 'cached_fallback' | 'unavailable';
  price?: number;
  currency?: Currency;
  exchange?: string;
  source: 'twelvedata' | 'smart_fetcher' | 'cached' | 'none';
  observedAt: string;
  error?: string;
}

export interface QuoteProviderAdapterDeps {
  twelveDataFetcher?: (symbol: string, apiKey: string, exchange?: string) => Promise<{ price: number; currency: Currency; exchange?: string }>;
  smartPriceFetcher?: (symbol: string, binding: Pick<SmartPriceBinding, 'url' | 'selector' | 'cookies'>) => Promise<number>;
  budgetTracker?: ProviderBudgetTracker;
  sleepFn?: (ms: number) => Promise<void>;
}

/**
 * Fetches a latest quote using configured optional providers in priority order,
 * falling back cleanly to the most recent cached observation or explicit unavailability (AT-052, AT-111).
 */
export async function fetchQuoteWithFallback(
  params: {
    symbol: string;
    date: string;
    currency: Currency;
    exchange?: string;
    twelveDataApiKey?: string;
    twelveDataTicker?: string;
    smartBinding?: Pick<SmartPriceBinding, 'url' | 'selector' | 'cookies'>;
    cachedHistory?: PriceHistoryEntry[];
  },
  deps: QuoteProviderAdapterDeps = {}
): Promise<QuoteLookupOutcome> {
  const budget = deps.budgetTracker ?? new ProviderBudgetTracker();
  const tdFetch = deps.twelveDataFetcher ?? ((sym, apiKey, ex) => fetchBestQuote(sym, apiKey, ex, SUPPORTED_CURRENCIES));
  const spFetch = deps.smartPriceFetcher ?? fetchSmartPrice;
  const errors: string[] = [];

  if (params.twelveDataApiKey) {
    const allowed = budget.canRequest('twelve_data');
    if (allowed.allowed) {
      try {
        budget.recordRequest('twelve_data');
        const ticker = (params.twelveDataTicker || params.symbol).toUpperCase();
        const quote = await withRetryBackoff(
          () => tdFetch(ticker, params.twelveDataApiKey!, params.exchange),
          { maxAttempts: 2, baseDelayMs: 100, sleepFn: deps.sleepFn }
        );
        return {
          symbol: params.symbol,
          status: 'fresh',
          price: quote.price,
          currency: quote.currency,
          exchange: quote.exchange ?? params.exchange,
          source: 'twelvedata',
          observedAt: params.date,
        };
      } catch (err) {
        errors.push(`TwelveData: ${err instanceof Error ? err.message : String(err)}`);
      }
    } else if (allowed.reason) {
      errors.push(allowed.reason);
    }
  }

  if (params.smartBinding?.url && params.smartBinding?.selector) {
    try {
      const price = await withRetryBackoff(
        () => spFetch(params.symbol, params.smartBinding!),
        { maxAttempts: 2, baseDelayMs: 100, sleepFn: deps.sleepFn }
      );
      return {
        symbol: params.symbol,
        status: 'fresh',
        price,
        currency: params.currency,
        source: 'smart_fetcher',
        observedAt: params.date,
      };
    } catch (err) {
      errors.push(`SmartPrice: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const latestCached = [...(params.cachedHistory ?? [])]
    .filter(e => e.date <= params.date)
    .sort((a, b) => b.date.localeCompare(a.date))[0];
  if (latestCached) {
    return {
      symbol: params.symbol,
      status: 'cached_fallback',
      price: latestCached.price,
      currency: latestCached.currency ?? params.currency,
      source: 'cached',
      observedAt: latestCached.date,
      error: errors.length > 0 ? errors.join('; ') : undefined,
    };
  }

  return {
    symbol: params.symbol,
    status: 'unavailable',
    source: 'none',
    observedAt: params.date,
    error: errors.length > 0 ? errors.join('; ') : 'No configured price provider or local observation.',
  };
}
