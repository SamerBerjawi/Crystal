const ECB_URL = 'https://api.frankfurter.dev/v1/latest?base=EUR';
const TIMEOUT_MS = 10_000;

/**
 * European Central Bank rates through Frankfurter, which needs no key. Rates are the value in EUR of one unit, to match
 * Crystal's table. Only the request itself leaves the browser, and it holds no account data.
 */
export const fetchEcbRates = async (): Promise<Record<string, number>> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(ECB_URL, { signal: controller.signal, credentials: 'omit' });
    if (!response.ok) throw new Error(`Frankfurter error: ${response.status}`);
    return ecbRatesFrom(await response.json());
  } finally {
    clearTimeout(timer);
  }
};

export const ecbRatesFrom = (payload: { rates?: Record<string, number> }): Record<string, number> => {
  const rates: Record<string, number> = { EUR: 1 };
  Object.entries(payload.rates ?? {}).forEach(([code, perEuro]) => {
    if (Number.isFinite(perEuro) && perEuro > 0) rates[code] = 1 / perEuro;
  });
  return rates;
};

/**
 * Parses Frankfurter time-series payload (`/v1/YYYY-MM-DD..YYYY-MM-DD?base=EUR`) into a dated map
 * where each date maps currency code -> EUR value per 1 unit of that currency.
 */
export const ecbHistoricalSeriesFrom = (
  payload: { rates?: Record<string, Record<string, number>> },
): Record<string, Record<string, number>> => {
  const series: Record<string, Record<string, number>> = {};
  Object.entries(payload.rates ?? {}).forEach(([date, dayRates]) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !dayRates || typeof dayRates !== 'object') return;
    series[date] = ecbRatesFrom({ rates: dayRates });
  });
  return series;
};

export const fetchEcbRatesForDate = async (date: string): Promise<Record<string, number>> => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Invalid date format for ECB historical rate.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`https://api.frankfurter.dev/v1/${date}?base=EUR`, {
      signal: controller.signal,
      credentials: 'omit',
    });
    if (!response.ok) throw new Error(`Frankfurter error: ${response.status}`);
    return ecbRatesFrom(await response.json());
  } finally {
    clearTimeout(timer);
  }
};

export const fetchHistoricalEcbRates = async (
  fromDate: string,
  toDate: string,
): Promise<Record<string, Record<string, number>>> => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate)) {
    throw new Error('Invalid date range for ECB historical rates.');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`https://api.frankfurter.dev/v1/${fromDate}..${toDate}?base=EUR`, {
      signal: controller.signal,
      credentials: 'omit',
    });
    if (!response.ok) throw new Error(`Frankfurter error: ${response.status}`);
    return ecbHistoricalSeriesFrom(await response.json());
  } finally {
    clearTimeout(timer);
  }
};
