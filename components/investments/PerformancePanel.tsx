import React from 'react';
import type { Performance } from '../../utils/investmentMetrics';
import { MIN_RELIABLE_DAYS } from '../../utils/investmentMetrics';
import { evaluateRobustXirr, type FlowAdjustedRiskMetrics, type PortfolioAttributionBridge, type TwrResult } from '../../utils/performanceLab';
import { Amount } from '../ui/Money';
import { Badge } from '../ui/Display';
import { EmptyState } from '../ui/States';
import BenchmarkSection from './BenchmarkSection';

const CARD = 'surface-card min-w-0 rounded-[var(--radius-xl)] p-5 border border-line';
const pct = (v: number, digits = 1) => `${v < 0 ? '−' : ''}${Math.abs(v * 100).toFixed(digits)}%`;
const span = (days: number) => days >= 730 ? `${(days / 365).toFixed(1)} years` : days >= 60 ? `${Math.round(days / 30)} months` : `${days} days`;

const LEVEL_TEXT: Record<Performance['concentration']['level'], string> = {
  balanced: 'Spread out: no single holding dominates.',
  concentrated: 'Fairly concentrated: a few holdings carry most of the value.',
  'very concentrated': 'Very concentrated: more than half of the value is in one holding.',
  single: 'Everything is in one holding.',
};

/** Returns, contributions against growth, and concentration, from what you bought, sold and hold. */
const PerformancePanel: React.FC<{
  performance: Performance;
  currency: string;
  apiKey?: string;
  yourHistory?: { date: string; price: number }[];
  onOpenHolding: (symbol: string) => void;
  twr?: TwrResult;
  risk?: FlowAdjustedRiskMetrics;
  attribution?: PortfolioAttributionBridge;
  savedBenchmarkPicks?: string[];
  onBenchmarkPicksChange?: (keys: string[]) => void;
}> = ({ performance, currency, apiKey, yourHistory, onOpenHolding, twr, risk, attribution, savedBenchmarkPicks, onBenchmarkPicksChange }) => {
  const { portfolio, contributions, concentration, holdings } = performance;
  const xirrDiagnostics = evaluateRobustXirr(portfolio.flows);
  if (holdings.length === 0) return <EmptyState icon="chart-line-data-01" title="No trades to measure yet" description="Add buys and sales, and Crystal will work out what your investments earned each year." />;
  const growthShare = contributions.growthShare;
  const ownShare = growthShare === null ? null : Math.max(0, Math.min(1, 1 - Math.max(0, growthShare)));

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <section className={CARD}>
          <h2 className="type-label text-muted">Return per year</h2>
          <p className="type-figure-lg mt-1 text-ink">{portfolio.xirr === null ? 'Not enough yet' : pct(portfolio.xirr)}</p>
          <p className="type-caption mt-1 text-muted">
            {portfolio.xirr === null
              ? (portfolio.excluded > 0 && portfolio.invested === 0 ? 'None of your holdings has a live price yet.' : 'Needs at least one buy and some value today.')
              : portfolio.reliable
                ? `Money-weighted, over ${span(portfolio.days)} of trading. It counts when each amount went in.`
                : `Only ${span(portfolio.days)} of history, so a yearly rate would mislead. Treat it as a rough guide.`}
            {portfolio.coverage !== null && ` Returns cover ${pct(portfolio.coverage)} of the estimated portfolio value.`}
            {portfolio.excluded > 0 && ` ${portfolio.excluded} ${portfolio.excluded === 1 ? 'holding is' : 'holdings are'} left out for want of a price.`}
            {xirrDiagnostics.status === 'ambiguous_multiple_roots' && ` ${xirrDiagnostics.warning}`}
          </p>
          {twr && twr.twr !== null && (
            <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-line/50 pt-2">
              <span className="type-caption text-muted">TWR: <strong className="text-ink">{pct(twr.twr)}</strong></span>
              <Badge tone={twr.methodology === 'exact_twr' ? 'positive' : 'attention'}>
                {twr.methodology === 'exact_twr' ? 'Exact TWR' : 'Approx. TWR'}
              </Badge>
            </div>
          )}
        </section>
        <section className={CARD}>
          <h2 className="type-label text-muted">Total gain</h2>
          <p className="type-figure-lg mt-1 text-ink"><Amount value={portfolio.gain} currency={currency} tone="flow" /></p>
          <p className="type-caption mt-1 text-muted">{portfolio.gainPct === null ? (portfolio.excluded > 0 ? 'Waiting for prices.' : 'Nothing bought yet.') : `${pct(portfolio.gainPct)} on `}{portfolio.gainPct !== null && <><Amount value={portfolio.invested} currency={currency} className="type-caption" /> bought. Sales and what you still hold, together.</>}</p>
        </section>
        <section className={CARD}>
          <h2 className="type-label text-muted">Your money and its growth</h2>
          <p className="type-figure-lg mt-1 text-ink"><Amount value={contributions.net} currency={currency} /></p>
          <p className="type-caption mt-1 text-muted">put in, net of what you took out. {contributions.grants > 0 && <>Grants added <Amount value={contributions.grants} currency={currency} />. </>}It grew by <Amount value={contributions.growth} currency={currency} tone="flow" className="type-caption" /> to <Amount value={contributions.value} currency={currency} className="type-caption" />.</p>
          {ownShare !== null && contributions.grants === 0 && (
            <div className="mt-3 flex h-2 overflow-hidden rounded-full bg-inset" role="img" aria-label={`${Math.round(ownShare * 100)}% your money, ${Math.round((1 - ownShare) * 100)}% growth`}>
              <span className="bg-primary" style={{ width: `${ownShare * 100}%` }} />
              <span className={contributions.growth >= 0 ? 'bg-money-in' : 'bg-money-out'} style={{ width: `${(1 - ownShare) * 100}%` }} />
            </div>
          )}
        </section>
      </div>

      <section className={CARD} aria-label="Return by holding">
        <h2 className="type-card-title mb-3 text-ink">By holding</h2>
        <ul className="divide-y divide-line md:hidden">
          {holdings.map(row => (
            <li key={row.symbol}>
              <button
                type="button"
                onClick={() => onOpenHolding(row.symbol)}
                className="touch-feedback flex min-h-[64px] w-full cursor-pointer flex-col justify-center gap-1 py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
              >
                <div className="flex w-full items-baseline justify-between gap-2">
                  <div className="flex min-w-0 items-baseline gap-1.5">
                    <span className="type-body-strong shrink-0 text-ink">{row.symbol}</span>
                    <span className="type-caption truncate text-muted">{row.open ? row.name : 'sold'}</span>
                  </div>
                  <Amount value={row.value} currency={currency} className="type-figure-row shrink-0 text-ink" />
                </div>
                <div className="flex w-full flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                  <span className="type-caption text-muted">
                    Bought <Amount value={row.invested} currency={currency} className="type-caption text-muted" />
                    {' · '}
                    {!row.priced
                      ? 'no price'
                      : row.xirr === null
                        ? 'n/a / yr'
                        : row.reliable
                          ? `${pct(row.xirr)} / yr`
                          : `${pct(row.xirr, 0)}* / yr`}
                  </span>
                  <span className="type-caption shrink-0">
                    <Amount value={row.gain} currency={currency} tone="flow" className="type-caption font-semibold" />
                    {row.gainPct !== null && <span className="ml-1 text-muted">{pct(row.gainPct, 0)}</span>}
                  </span>
                </div>
              </button>
            </li>
          ))}
        </ul>
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[34rem] text-left">
            <thead>
              <tr className="type-label text-muted">
                <th className="py-2 pr-3 font-semibold">Holding</th>
                <th className="py-2 pr-3 text-right font-semibold">Bought</th>
                <th className="py-2 pr-3 text-right font-semibold">Worth now</th>
                <th className="py-2 pr-3 text-right font-semibold">Gain</th>
                <th className="py-2 text-right font-semibold">Per year</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {holdings.map(row => (
                <tr key={row.symbol} className="group">
                  <td className="py-2.5 pr-3">
                    <button type="button" onClick={() => onOpenHolding(row.symbol)} className="type-body-strong cursor-pointer text-left text-ink hover:text-primary focus-visible:outline-2 focus-visible:outline-[var(--focus)]">{row.symbol}</button>
                    <span className="type-caption ml-2 text-muted">{row.open ? row.name : 'sold'}</span>
                  </td>
                  <td className="py-2.5 pr-3 text-right"><Amount value={row.invested} currency={currency} className="type-body text-ink" /></td>
                  <td className="py-2.5 pr-3 text-right"><Amount value={row.value} currency={currency} className="type-body text-ink" /></td>
                  <td className="py-2.5 pr-3 text-right">
                    <Amount value={row.gain} currency={currency} tone="flow" className="type-body text-ink" />
                    {row.gainPct !== null && <span className="type-caption ml-1.5 text-muted">{pct(row.gainPct, 0)}</span>}
                  </td>
                  <td className="py-2.5 text-right type-body text-ink" title={!row.priced ? 'No live price, so no return is worked out.' : !row.reliable && row.xirr !== null ? `Under ${MIN_RELIABLE_DAYS} days of history.` : undefined}>
                    {!row.priced ? <span className="text-muted">no price</span> : row.xirr === null ? <span className="text-muted">n/a</span> : row.reliable ? pct(row.xirr) : <span className="text-muted">{pct(row.xirr, 0)}*</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="type-caption mt-3 text-muted">* Under {MIN_RELIABLE_DAYS} days of history, so the yearly rate is only a rough guide. Amounts use today's exchange rates, and prices are the ones you or the quote service last set.</p>
      </section>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-8">
          <BenchmarkSection
            performance={performance}
            currency={currency}
            apiKey={apiKey}
            yourHistory={yourHistory}
            savedPicks={savedBenchmarkPicks}
            onPicksChange={onBenchmarkPicksChange}
          />
        </div>
        <section className={`${CARD} lg:col-span-4`} aria-label="Concentration">
          <h2 className="type-card-title mb-1 text-ink">How spread out it is</h2>
          {concentration.top ? (
            <>
              <p className="type-body text-ink">{LEVEL_TEXT[concentration.level]}</p>
              <dl className="mt-3 grid grid-cols-3 gap-2 sm:gap-3">
                <div><dt className="type-caption text-muted">Largest holding</dt><dd className="type-figure-md text-ink">{pct(concentration.top.share, 0)}</dd><p className="type-caption text-muted">{concentration.top.symbol}</p></div>
                <div><dt className="type-caption text-muted">Top three together</dt><dd className="type-figure-md text-ink">{pct(concentration.top3Share, 0)}</dd></div>
                <div><dt className="type-caption text-muted">Works like</dt><dd className="type-figure-md text-ink">{concentration.effectiveHoldings.toFixed(1)}</dd><p className="type-caption text-muted">equal holdings</p></div>
              </dl>
              <h3 className="type-label mt-4 mb-2 text-muted">By currency</h3>
              <ul className="space-y-2">
                {concentration.currencies.map(c => (
                  <li key={c.currency} className="grid grid-cols-[3.5rem_minmax(0,1fr)_3rem] items-center gap-3">
                    <span className="type-body text-ink">{c.currency}</span>
                    <span className="block h-2 overflow-hidden rounded-full bg-inset" aria-hidden><span className="block h-full rounded-full bg-primary" style={{ width: `${c.share * 100}%` }} /></span>
                    <span className="type-caption text-right text-muted">{pct(c.share, 0)}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : <p className="type-body text-muted">Nothing held right now.</p>}
        </section>
      </div>

      {(risk || attribution) && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {risk && (
            <section className={CARD} aria-label="Flow-adjusted risk metrics">
              <h2 className="type-card-title mb-2 text-ink">Risk (flow-adjusted)</h2>
              <dl className="grid grid-cols-2 gap-3">
                <div>
                  <dt className="type-caption text-muted">Max drawdown</dt>
                  <dd className="type-figure-md text-money-out">{risk.maxDrawdown !== null ? pct(risk.maxDrawdown) : 'n/a'}</dd>
                  {risk.peakDate && risk.troughDate && <dd className="type-caption text-muted">{risk.peakDate} to {risk.troughDate}</dd>}
                </div>
                <div>
                  <dt className="type-caption text-muted">Volatility (ann.)</dt>
                  <dd className="type-figure-md text-ink">{risk.annualizedVolatility !== null ? pct(risk.annualizedVolatility) : 'n/a'}</dd>
                  <dd className="type-caption text-muted">{risk.sampleCount} obs{!risk.reliable ? ' (insufficient)' : ''}</dd>
                </div>
              </dl>
              {risk.warning && <p className="type-caption mt-2 text-muted">{risk.warning}</p>}
            </section>
          )}
          {attribution && (
            <section className={CARD} aria-label="Wealth attribution bridge">
              <h2 className="type-card-title mb-2 text-ink">Attribution bridge</h2>
              <dl className="grid grid-cols-1 gap-y-2 sm:grid-cols-2 sm:gap-x-4 type-caption">
                <div className="flex justify-between"><dt className="text-muted">Opening value</dt><dd className="text-ink tabular-nums"><Amount value={attribution.openingValue} currency={attribution.reportingCurrency} /></dd></div>
                <div className="flex justify-between"><dt className="text-muted">Net flows</dt><dd className="text-ink tabular-nums"><Amount value={attribution.externalDeposits - attribution.externalWithdrawals} currency={attribution.reportingCurrency} tone="flow" /></dd></div>
                <div className="flex justify-between"><dt className="text-muted">Price effect</dt><dd className="text-ink tabular-nums"><Amount value={attribution.priceEffect} currency={attribution.reportingCurrency} tone="flow" /></dd></div>
                <div className="flex justify-between"><dt className="text-muted">FX effect</dt><dd className="text-ink tabular-nums"><Amount value={attribution.fxEffect} currency={attribution.reportingCurrency} tone="flow" /></dd></div>
                <div className="flex justify-between"><dt className="text-muted">Net income &amp; fees</dt><dd className="text-ink tabular-nums"><Amount value={attribution.netCashIncome - attribution.fees - attribution.withholdingTaxes} currency={attribution.reportingCurrency} tone="flow" /></dd></div>
                <div className="flex justify-between"><dt className="text-muted">Closing value</dt><dd className="font-semibold text-ink tabular-nums"><Amount value={attribution.closingValue} currency={attribution.reportingCurrency} /></dd></div>
              </dl>
              {Math.abs(attribution.residual) >= 0.01 && (
                <p className="type-caption mt-2 text-muted">Residual: <Amount value={attribution.residual} currency={attribution.reportingCurrency} tone="flow" /></p>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
};

export default PerformancePanel;
