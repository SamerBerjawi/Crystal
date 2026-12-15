import React, { useMemo, useState } from 'react';
import type { Account, Page, RecurringTransaction, RecurringTransactionOverride } from '../types';
import { getMainCurrency, parseLocalDate } from '../utils';
import type { Projection } from '../utils/forecastModel';
import {
  computeAccountLiquidity,
  computePaydayPlan,
  evaluateForecastHealth,
  solveMaxSafePurchase,
} from '../utils/forecastLiquidity';
import type { ForecastAllowanceCoverage } from '../utils/spendingIntelligence';
import { Button } from './ui/Actions';
import { Badge } from './ui/Display';
import { DateInput, TextInput } from './ui/Fields';
import { Amount } from './ui/Money';
import { Select } from './ui/Pickers';
import { iso } from '../utils/scheduleModel';

interface Props {
  projection: Projection;
  accounts: Account[];
  recurringTransactions: RecurringTransaction[];
  overrides: RecurringTransactionOverride[];
  allowanceCoverage?: ForecastAllowanceCoverage;
  globalCushion: number;
  rates?: Record<string, number>;
  convert: (amount: number, currency: string) => number;
  today: Date;
}

const shortDay = (date?: string) =>
  date ? parseLocalDate(date.slice(0, 10)).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

const openTargetPage = (page: Page) => {
  const map: Partial<Record<Page, string>> = {
    'Schedule & Bills': '/schedule',
    Budget: '/budget',
    Accounts: '/accounts',
    Integrations: '/integrations',
  };
  const path = map[page];
  if (!path || typeof window === 'undefined') return;
  window.history.pushState({}, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
};

export const AccountLiquidityPanel: React.FC<Props> = ({
  projection,
  accounts,
  recurringTransactions,
  overrides,
  allowanceCoverage,
  globalCushion,
  rates,
  convert,
  today,
}) => {
  const todayStr = iso(today);
  const currency = getMainCurrency();
  const [perAccountFloors, setPerAccountFloors] = useState<Record<string, number>>({});
  const [incomeStreamId, setIncomeStreamId] = useState<string>('all');
  const [purchaseDate, setPurchaseDate] = useState<string>(todayStr);

  const liquidity = useMemo(
    () =>
      computeAccountLiquidity({
        projection,
        accounts,
        globalCushion,
        perAccountFloors,
        rates,
        convert,
      }),
    [projection, accounts, globalCushion, perAccountFloors, rates, convert],
  );

  const cashAccounts = liquidity.rows.filter(r => r.isCashAccount);
  const [payingAccountId, setPayingAccountId] = useState<string>(() => cashAccounts[0]?.accountId ?? '');
  const activePayingId = cashAccounts.some(r => r.accountId === payingAccountId)
    ? payingAccountId
    : (cashAccounts[0]?.accountId ?? '');

  const safePurchase = useMemo(
    () =>
      solveMaxSafePurchase({
        projection,
        liquidity,
        payingAccountId: activePayingId,
        purchaseDate,
        globalCushion,
      }),
    [projection, liquidity, activePayingId, purchaseDate, globalCushion],
  );

  const payday = useMemo(
    () =>
      computePaydayPlan({
        projection,
        accounts,
        today,
        globalCushion,
        incomeSeriesId: incomeStreamId as string | 'all',
        liquidity,
      }),
    [projection, accounts, today, globalCushion, incomeStreamId, liquidity],
  );

  const health = useMemo(
    () =>
      evaluateForecastHealth({
        projection,
        liquidity,
        accounts,
        recurringTransactions,
        overrides,
        allowanceCoverage,
        globalCushion,
        today,
      }),
    [projection, liquidity, accounts, recurringTransactions, overrides, allowanceCoverage, globalCushion, today],
  );

  return (
    <div className="space-y-6">
      {liquidity.hasAccountDeficitDespiteAggregateSurplus && (
        <section aria-label="Account overdraft alert" className="surface-card rounded-[var(--radius-xl)] border border-rose/40 bg-rose/10 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="negative">Individual account risk</Badge>
            <p className="type-body-strong text-ink">
              Aggregate cash stays positive (<Amount value={liquidity.aggregateLowestCash} currency={currency} /> lowest), while at least one cash account drops below zero.
            </p>
          </div>
        </section>
      )}

      {/* Safe to Spend & Payday Planning Grid */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section aria-label="Safe to spend calculator" className="surface-card rounded-[var(--radius-xl)] border border-line p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="type-card-title text-ink font-semibold">Safe to spend (horizon solver)</h2>
              <p className="type-caption text-muted mt-0.5">
                Max extra purchase across all projected days respecting account floors, reserves, and global cushion.
              </p>
            </div>
            {safePurchase.safeToSpend !== null ? (
              <Badge tone={safePurchase.safeToSpend > 0 ? 'positive' : 'attention'}>
                {safePurchase.safeToSpend > 0 ? 'Covered across horizon' : 'At floor'}
              </Badge>
            ) : (
              <Badge tone="negative">Unavailable</Badge>
            )}
          </div>

          <div className="rounded-xl border border-line/60 bg-inset/70 p-4">
            <span className="type-caption block text-[11px] font-semibold uppercase tracking-wider text-muted">Maximum safe purchase</span>
            {safePurchase.safeToSpend !== null ? (
              <p className="type-figure-hero text-ink mt-1">
                <Amount value={safePurchase.safeToSpend} currency={currency} />
              </p>
            ) : (
              <p className="type-body-strong text-attention-text mt-1">
                Cannot certify positive spend: {safePurchase.blockedReason}
              </p>
            )}
            {safePurchase.bottleneckDate && safePurchase.safeToSpend !== null && (
              <p className="type-caption text-muted mt-1">
                Bottleneck: {safePurchase.payingAccountName} on {shortDay(safePurchase.bottleneckDate)}
              </p>
            )}
            {safePurchase.intradayWarning && (
              <p className="type-caption text-attention-text mt-1">{safePurchase.intradayWarning}</p>
            )}
            {safePurchase.availableCreditExcluded > 0 && (
              <p className="type-caption text-muted mt-1">
                Excludes <Amount value={safePurchase.availableCreditExcluded} currency={currency} /> available credit card capacity.
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {cashAccounts.length > 0 && (
              <Select
                label="Paying account"
                options={cashAccounts.map(a => ({ id: a.accountId, label: a.accountName }))}
                value={activePayingId}
                onChange={setPayingAccountId}
              />
            )}
            <DateInput
              label="Purchase date"
              value={purchaseDate}
              onChange={setPurchaseDate}
            />
            {activePayingId && (
              <TextInput
                label="Account floor"
                inputMode="decimal"
                placeholder="0"
                value={perAccountFloors[activePayingId] ? String(perAccountFloors[activePayingId]) : ''}
                onChange={val => setPerAccountFloors(prev => ({ ...prev, [activePayingId]: Math.max(0, Number(val) || 0) }))}
              />
            )}
          </div>
        </section>

        <section aria-label="Payday planner" className="surface-card rounded-[var(--radius-xl)] border border-line p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="type-card-title text-ink font-semibold">Payday planner</h2>
              <p className="type-caption text-muted mt-0.5">
                {payday.daysUntilPayday} {payday.daysUntilPayday === 1 ? 'day' : 'days'} until {payday.paydayLabel} ({shortDay(payday.paydayDate)})
              </p>
            </div>
            <Badge tone={payday.discretionaryBeforePayday >= 0 ? 'positive' : 'negative'}>
              <Amount value={payday.safeDailyDiscretionary} currency={currency} />/day
            </Badge>
          </div>

          {payday.availableIncomeStreams.length > 1 && (
            <Select
              label="Income cycle scope"
              options={[
                { id: 'all', label: 'All expected household inflows' },
                ...payday.availableIncomeStreams.map(s => ({ id: s.id, label: `${s.label} (${shortDay(s.nextDate)})` })),
              ]}
              value={incomeStreamId}
              onChange={setIncomeStreamId}
            />
          )}

          <dl className="divide-y divide-line">
            <div className="flex justify-between gap-3 py-1.5">
              <dt className="type-body text-muted">Liquid cash today</dt>
              <dd className="type-figure-row text-ink"><Amount value={payday.cashToday} currency={currency} /></dd>
            </div>
            <div className="flex justify-between gap-3 py-1.5">
              <dt className="type-body text-muted">Virtual goal reserves held</dt>
              <dd className="type-figure-row text-attention-text"><Amount value={-payday.reservedCash} currency={currency} tone="flow" /></dd>
            </div>
            <div className="flex justify-between gap-3 py-1.5">
              <dt className="type-body text-muted">Scheduled bills before payday</dt>
              <dd className="type-figure-row text-ink"><Amount value={-payday.plannedOutflows} currency={currency} tone="flow" /></dd>
            </div>
            <div className="flex justify-between gap-3 py-1.5">
              <dt className="type-body text-muted">Remaining weekly allowances</dt>
              <dd className="type-figure-row text-ink"><Amount value={-payday.remainingAllowances} currency={currency} tone="flow" /></dd>
            </div>
            <div className="flex justify-between gap-3 py-2 font-semibold">
              <dt className="type-body-strong text-ink">Discretionary before payday</dt>
              <dd className="type-figure-row text-ink"><Amount value={payday.discretionaryBeforePayday} currency={currency} /></dd>
            </div>
          </dl>

          {payday.conditionalInflows > 0 && (
            <p className="type-caption text-muted">
              Note: <Amount value={payday.conditionalInflows} currency={currency} /> in conditional inflow(s) is excluded from guaranteed payday cover.
            </p>
          )}
        </section>
      </div>

      {/* Per-account Liquidity Table */}
      <section aria-label="Account liquidity breakdown" className="surface-card rounded-[var(--radius-xl)] border border-line p-5">
        <h2 className="type-card-title text-ink font-semibold">Per-account liquidity &amp; floor risk</h2>
        <p className="type-caption text-muted mt-0.5 mb-3">
          Each account&apos;s projected lowest point is tracked individually alongside virtual reserves and separate credit capacity.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] border-collapse">
            <thead>
              <tr className="border-y border-line text-left">
                <th scope="col" className="type-label px-3 py-2 text-muted">Account</th>
                <th scope="col" className="type-label px-3 py-2 text-right text-muted">Today</th>
                <th scope="col" className="type-label px-3 py-2 text-right text-muted">Lowest cash</th>
                <th scope="col" className="type-label px-3 py-2 text-muted">Lowest date</th>
                <th scope="col" className="type-label px-3 py-2 text-right text-muted">Reserved</th>
                <th scope="col" className="type-label px-3 py-2 text-right text-muted">Discretionary min</th>
                <th scope="col" className="type-label px-3 py-2 text-right text-muted">Status</th>
              </tr>
            </thead>
            <tbody>
              {liquidity.rows.map(row => (
                <tr key={row.accountId} className="border-b border-line last:border-0">
                  <td className="px-3 py-2.5">
                    <span className="type-body-strong block text-ink">{row.accountName}</span>
                    <span className="type-caption text-muted">
                      {row.accountType}
                      {row.availableCredit > 0 && <> · Credit avail. <Amount value={row.availableCredit} currency={currency} /></>}
                    </span>
                  </td>
                  <td className="type-figure-row px-3 py-2.5 text-right text-ink"><Amount value={row.openingCash} currency={currency} /></td>
                  <td className="type-figure-row px-3 py-2.5 text-right text-ink">
                    {row.isCashAccount ? <Amount value={row.lowestCash} currency={currency} /> : '—'}
                  </td>
                  <td className="type-caption px-3 py-2.5 text-muted">{row.isCashAccount ? shortDay(row.lowestDate) : '—'}</td>
                  <td className="type-figure-row px-3 py-2.5 text-right text-muted">
                    {row.reservedCash > 0 ? <Amount value={row.reservedCash} currency={currency} /> : '—'}
                  </td>
                  <td className="type-figure-row px-3 py-2.5 text-right text-ink">
                    {row.isCashAccount ? <Amount value={row.discretionaryLowest} currency={currency} /> : '—'}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    {!row.isCashAccount ? (
                      <Badge tone="neutral">Non-cash</Badge>
                    ) : row.belowZero ? (
                      <Badge tone="negative">Overdraft risk</Badge>
                    ) : row.belowFloor ? (
                      <Badge tone="attention">Below floor</Badge>
                    ) : (
                      <Badge tone="positive">OK</Badge>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Forecast Health Diagnostics */}
      <section aria-label="Forecast health diagnostics" className="surface-card rounded-[var(--radius-xl)] border border-line p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="type-card-title text-ink font-semibold">Forecast health diagnostics</h2>
            <p className="type-caption text-muted mt-0.5">
              Deterministic checks across coverage, accounts, estimates, locks, and sync freshness.
            </p>
          </div>
          <Badge tone={health.status === 'healthy' || health.status === 'valid-zero' ? 'positive' : 'attention'}>
            {health.status === 'empty'
              ? 'No open accounts'
              : health.status === 'valid-zero'
                ? 'Valid zero baseline'
                : health.status === 'healthy'
                  ? 'All checks clear'
                  : `${health.issues.length} diagnostic item(s)`}
          </Badge>
        </div>

        {health.issues.length > 0 ? (
          <ul className="divide-y divide-line">
            {health.issues.map(issue => (
              <li key={issue.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                <div className="min-w-[200px] flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={issue.severity === 'critical' ? 'negative' : issue.severity === 'warning' ? 'attention' : 'neutral'}>
                      {issue.category}
                    </Badge>
                    <span className="type-body-strong text-ink">{issue.title}</span>
                  </div>
                  <p className="type-caption text-muted mt-0.5">{issue.detail}</p>
                </div>
                {issue.targetPage && issue.actionLabel && (
                  <Button size="sm" variant="secondary" onPress={() => openTargetPage(issue.targetPage!)}>
                    {issue.actionLabel}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="type-caption text-muted">No missing FX rates, unavailable accounts, or unaddressed coverage gaps detected.</p>
        )}
      </section>
    </div>
  );
};

export default AccountLiquidityPanel;
