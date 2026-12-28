export interface MatcherConfig {
  amountVariancePercent: number; // cross-currency tolerance e.g. 10 (%)
  sameCurrencyVariancePercent?: number; // tighter same-currency tolerance e.g. 2 (%)
  dateVarianceDays: number; // e.g. 4 (days)
  lookbackDays: number; // e.g. 90 (days)
  /** Minimum confidence score (0-100) required to surface a suggestion. Default: 45 */
  minMatchScore: number;
  /** If true, bill/recurring suggestions with very low name similarity are suppressed. Default: false */
  requireNameMatch: boolean;
  /** Opt-in: auto-merge exact same-day, same-currency transfers matching counterpart account name/IBAN/last4. */
  autoMergeExactTransfers?: boolean;
}

export const DEFAULT_MATCHER_CONFIG: MatcherConfig = {
  amountVariancePercent: 10,
  sameCurrencyVariancePercent: 2,
  dateVarianceDays: 4,
  lookbackDays: 90,
  minMatchScore: 45,
  requireNameMatch: false,
  autoMergeExactTransfers: false,
};

const MIN_LOOKBACK_DAYS = 14;
const MIN_DATE_VARIANCE_DAYS = 4;

/** Fills gaps and lifts values older versions allowed below today's minimums. */
export const normalizeMatcherConfig = (saved?: Partial<MatcherConfig> | null): MatcherConfig => {
  const defaults = DEFAULT_MATCHER_CONFIG;
  return {
    amountVariancePercent: typeof saved?.amountVariancePercent === 'number' ? saved.amountVariancePercent : defaults.amountVariancePercent,
    sameCurrencyVariancePercent: typeof saved?.sameCurrencyVariancePercent === 'number' ? saved.sameCurrencyVariancePercent : defaults.sameCurrencyVariancePercent,
    dateVarianceDays: typeof saved?.dateVarianceDays === 'number' && saved.dateVarianceDays >= MIN_DATE_VARIANCE_DAYS ? saved.dateVarianceDays : defaults.dateVarianceDays,
    lookbackDays: typeof saved?.lookbackDays === 'number' && saved.lookbackDays >= MIN_LOOKBACK_DAYS ? saved.lookbackDays : defaults.lookbackDays,
    minMatchScore: typeof saved?.minMatchScore === 'number' ? saved.minMatchScore : defaults.minMatchScore,
    requireNameMatch: typeof saved?.requireNameMatch === 'boolean' ? saved.requireNameMatch : defaults.requireNameMatch,
    autoMergeExactTransfers: typeof saved?.autoMergeExactTransfers === 'boolean' ? saved.autoMergeExactTransfers : defaults.autoMergeExactTransfers,
  };
};
