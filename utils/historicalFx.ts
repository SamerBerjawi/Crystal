import type { Currency, HistoricalFxRateEntry, HistoricalFxStore } from '../types';
import { parseLocalDate, safeDivide, safeMultiply, toLocalISOString } from '../utils';

export type FxResolutionSource =
  | 'identity'
  | 'settlement'
  | 'manual_override'
  | 'exact_date'
  | 'prior_observation'
  | 'current_rate_estimate'
  | 'unavailable';

export interface FxResolution {
  rate: number | null;
  source: FxResolutionSource;
  effectiveDate?: string;
  ageDays?: number;
  isEstimate: boolean;
  from: Currency;
  to: Currency;
}

export const fxEntryKey = (date: string, currency: Currency): string =>
  `${date.slice(0, 10)}:${currency.trim().toUpperCase()}`;

export const emptyHistoricalFxStore = (): HistoricalFxStore => ({
  rates: {},
  manualOverrides: {},
});

const dayDiff = (laterIso: string, earlierIso: string): number =>
  Math.round((parseLocalDate(laterIso).getTime() - parseLocalDate(earlierIso).getTime()) / 86_400_000);

const addDaysIso = (iso: string, delta: number): string => {
  const d = parseLocalDate(iso.slice(0, 10));
  d.setDate(d.getDate() + delta);
  return toLocalISOString(d);
};

const lookupRateToEurOnDate = (
  currency: Currency,
  date: string,
  store: HistoricalFxStore | undefined,
  maxPriorDays: number,
): { rateToEur: number; source: 'manual_override' | 'exact_date' | 'prior_observation'; effectiveDate: string; ageDays: number } | null => {
  const code = currency.trim().toUpperCase();
  if (code === 'EUR') return { rateToEur: 1, source: 'exact_date', effectiveDate: date, ageDays: 0 };
  if (!store) return null;

  const exactKey = fxEntryKey(date, code);
  const manualExact = store.manualOverrides?.[exactKey];
  if (manualExact && Number.isFinite(manualExact.rateToEur) && manualExact.rateToEur > 0) {
    return { rateToEur: manualExact.rateToEur, source: 'manual_override', effectiveDate: date, ageDays: 0 };
  }
  const autoExact = store.rates?.[exactKey];
  if (autoExact && Number.isFinite(autoExact.rateToEur) && autoExact.rateToEur > 0) {
    return { rateToEur: autoExact.rateToEur, source: 'exact_date', effectiveDate: date, ageDays: 0 };
  }

  for (let offset = 1; offset <= maxPriorDays; offset++) {
    const priorDate = addDaysIso(date, -offset);
    const key = fxEntryKey(priorDate, code);
    const manualPrior = store.manualOverrides?.[key];
    if (manualPrior && Number.isFinite(manualPrior.rateToEur) && manualPrior.rateToEur > 0) {
      return {
        rateToEur: manualPrior.rateToEur,
        source: 'manual_override',
        effectiveDate: priorDate,
        ageDays: dayDiff(date, priorDate),
      };
    }
    const autoPrior = store.rates?.[key];
    if (autoPrior && Number.isFinite(autoPrior.rateToEur) && autoPrior.rateToEur > 0) {
      return {
        rateToEur: autoPrior.rateToEur,
        source: 'prior_observation',
        effectiveDate: priorDate,
        ageDays: dayDiff(date, priorDate),
      };
    }
  }
  return null;
};

/**
 * Resolves a date-specific FX rate from `from` -> `to`.
 * Precedence:
 * 1. Identity (`from === to`) -> 1
 * 2. Explicit settlement evidence (`settlementRate` or `settlementAmount / nativeAmount`)
 * 3. Manual historical override on `date` (or within `maxPriorDays`)
 * 4. Exact-date stored historical observation
 * 5. Prior business-day observation within `maxPriorDays` (e.g., weekends/holidays)
 * 6. Current rate estimate ONLY when `allowCurrentRateEstimate` is true
 * 7. Unavailable (`rate: null`) — never silently falls back to 1:1.
 */
export function resolveHistoricalFx(params: {
  from: Currency;
  to: Currency;
  date: string;
  store?: HistoricalFxStore;
  currentRates?: Record<string, number>;
  maxPriorDays?: number;
  settlementRate?: number;
  settlementAmount?: number;
  nativeAmount?: number;
  allowCurrentRateEstimate?: boolean;
}): FxResolution {
  const from = params.from.trim().toUpperCase();
  const to = params.to.trim().toUpperCase();
  const date = params.date.slice(0, 10);
  const maxPriorDays = params.maxPriorDays ?? 7;

  if (from === to) {
    return { rate: 1, source: 'identity', effectiveDate: date, ageDays: 0, isEstimate: false, from, to };
  }

  if (typeof params.settlementRate === 'number' && Number.isFinite(params.settlementRate) && params.settlementRate > 0) {
    return { rate: params.settlementRate, source: 'settlement', effectiveDate: date, ageDays: 0, isEstimate: false, from, to };
  }

  if (
    typeof params.settlementAmount === 'number' &&
    typeof params.nativeAmount === 'number' &&
    Number.isFinite(params.settlementAmount) &&
    Number.isFinite(params.nativeAmount) &&
    params.nativeAmount !== 0 &&
    params.settlementAmount !== 0
  ) {
    return {
      rate: Math.abs(safeDivide(params.settlementAmount, params.nativeAmount)),
      source: 'settlement',
      effectiveDate: date,
      ageDays: 0,
      isEstimate: false,
      from,
      to,
    };
  }

  const fromHit = lookupRateToEurOnDate(from, date, params.store, maxPriorDays);
  const toHit = lookupRateToEurOnDate(to, date, params.store, maxPriorDays);

  if (fromHit && toHit) {
    const crossRate = safeDivide(fromHit.rateToEur, toHit.rateToEur);
    const source: FxResolutionSource =
      fromHit.source === 'manual_override' || toHit.source === 'manual_override'
        ? 'manual_override'
        : fromHit.source === 'prior_observation' || toHit.source === 'prior_observation'
          ? 'prior_observation'
          : 'exact_date';
    const ageDays = Math.max(fromHit.ageDays, toHit.ageDays);
    const effectiveDate = fromHit.effectiveDate <= toHit.effectiveDate ? fromHit.effectiveDate : toHit.effectiveDate;
    return {
      rate: crossRate,
      source,
      effectiveDate,
      ageDays,
      isEstimate: false,
      from,
      to,
    };
  }

  if (params.allowCurrentRateEstimate && params.currentRates) {
    const fromCurr = from === 'EUR' ? 1 : params.currentRates[from];
    const toCurr = to === 'EUR' ? 1 : params.currentRates[to];
    if (
      typeof fromCurr === 'number' && Number.isFinite(fromCurr) && fromCurr > 0 &&
      typeof toCurr === 'number' && Number.isFinite(toCurr) && toCurr > 0
    ) {
      return {
        rate: safeDivide(fromCurr, toCurr),
        source: 'current_rate_estimate',
        isEstimate: true,
        from,
        to,
      };
    }
  }

  return {
    rate: null,
    source: 'unavailable',
    isEstimate: true,
    from,
    to,
  };
}

export function convertHistoricalAmount(
  amount: number,
  params: Parameters<typeof resolveHistoricalFx>[0],
): { amount: number | null; fx: FxResolution } {
  const fx = resolveHistoricalFx(params);
  if (fx.rate === null) return { amount: null, fx };
  return { amount: safeMultiply(amount, fx.rate), fx };
}

export function upsertManualFxOverride(
  store: HistoricalFxStore | undefined,
  date: string,
  currency: Currency,
  rateToEur: number,
  recordedAt: string,
  note?: string,
): HistoricalFxStore {
  if (!Number.isFinite(rateToEur) || rateToEur <= 0) {
    throw new Error('Historical FX override rate must be a positive finite number.');
  }
  const base = store ?? emptyHistoricalFxStore();
  const code = currency.trim().toUpperCase();
  const day = date.slice(0, 10);
  const key = fxEntryKey(day, code);
  const entry: HistoricalFxRateEntry = {
    date: day,
    currency: code,
    rateToEur,
    source: 'manual',
    recordedAt,
    locked: true,
    note,
  };
  return {
    ...base,
    manualOverrides: {
      ...base.manualOverrides,
      [key]: entry,
    },
  };
}

export function removeManualFxOverride(
  store: HistoricalFxStore | undefined,
  date: string,
  currency: Currency,
): HistoricalFxStore {
  const base = store ?? emptyHistoricalFxStore();
  const key = fxEntryKey(date, currency);
  const next = { ...base.manualOverrides };
  delete next[key];
  return { ...base, manualOverrides: next };
}

export function mergeEcbHistoricalRates(
  store: HistoricalFxStore | undefined,
  series: Record<string, Record<string, number>>,
  recordedAt: string,
): HistoricalFxStore {
  const base = store ?? emptyHistoricalFxStore();
  const nextRates = { ...base.rates };
  const dates = Object.keys(series).sort();
  for (const date of dates) {
    const dayRates = series[date];
    for (const [currency, rateToEur] of Object.entries(dayRates)) {
      if (currency === 'EUR' || !Number.isFinite(rateToEur) || rateToEur <= 0) continue;
      const key = fxEntryKey(date, currency);
      nextRates[key] = {
        date,
        currency,
        rateToEur,
        source: 'ecb',
        recordedAt,
      };
    }
  }
  return {
    ...base,
    rates: nextRates,
    // Manual overrides remain intact across ECB syncs
    manualOverrides: { ...base.manualOverrides },
    lastSyncedFrom: dates[0] ?? base.lastSyncedFrom,
    lastSyncedTo: dates[dates.length - 1] ?? base.lastSyncedTo,
  };
}
