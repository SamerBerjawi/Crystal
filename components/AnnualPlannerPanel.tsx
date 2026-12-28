import React, { useMemo, useState } from 'react';
import { formatCurrency, getMainCurrency, parseLocalDate, round2 } from '../utils';
import type { Account, BillPayment, Budget, FinancialGoal, RecurringTransaction, Transaction, TripSettings } from '../types';
import { detectHomeCountry, detectTrips } from '../utils/trips';
import {
  ANNUAL_HORIZONS, annualHorizonEnd, buildAnnualPlan,
  type AnnualDraftIntention, type AnnualHorizonMonths,
} from '../utils/annualPlanner';
import { NO_ASSUMPTIONS, forecastFromData, type Assumptions, type Projection } from '../utils/forecastModel';
import type { Converter } from '../utils/scheduleModel';
import { cn } from '../lib/utils';
import { Button, IconButton } from './ui/Actions';
import { Badge } from './ui/Display';
import { AmountInput, Switch, TextInput } from './ui/Fields';
import Icon from './ui/Icon';
import { Amount } from './ui/Money';
import { Select } from './ui/Pickers';
import SegmentedControl from './ui/SegmentedControl';

interface AnnualPlannerPanelProps {
  accounts: Account[];
  selectedAccounts: Account[];
  recurringTransactions: RecurringTransaction[];
  recurringTransactionOverrides: Parameters<typeof forecastFromData>[0]['overrides'];
  billsAndPayments: BillPayment[];
  invoices: Parameters<typeof forecastFromData>[0]['invoices'];
  expenseCategories: Parameters<typeof forecastFromData>[0]['categories'];
  transactions: Transaction[];
  loanPaymentOverrides: Parameters<typeof forecastFromData>[0]['loanPaymentOverrides'];
  financialGoals: FinancialGoal[];
  activeGoalIds: string[];
  budgets: Budget[];
  tripSettings?: TripSettings;
  goalOrder: string[];
  globalCushion: number;
  assumptions: Assumptions;
  modeLabel: string;
  convert: Converter;
  today: Date;
  draftIntentions: AnnualDraftIntention[];
  onChangeDraftIntentions: React.Dispatch<React.SetStateAction<AnnualDraftIntention[]>>;
  onPromoteDraftToPlanned: (draft: AnnualDraftIntention) => void;
  onPlanTripPayment: (tripId: string, tripName: string, defaultDate: string) => void;
  onOpenBudget?: () => void;
}

const VIEW_MODE_OPTIONS = [
  { id: 'gross', label: 'Gross breakdown' },
  { id: 'net', label: 'Net & liquidity' },
];

/**
 * Multi-year Annual Financial Planner (P5-07): aligns monthly inflows, contractual commitments,
 * explicit everyday spending estimates, major/goal outlays, reserves/investments, and intra-month
 * lows (A71) without ever treating Budgets as automatic cash outflows.
 */
const AnnualPlannerPanel: React.FC<AnnualPlannerPanelProps> = ({
  accounts,
  selectedAccounts,
  recurringTransactions,
  recurringTransactionOverrides,
  billsAndPayments,
  invoices,
  expenseCategories,
  transactions,
  loanPaymentOverrides,
  financialGoals,
  activeGoalIds,
  budgets,
  tripSettings,
  goalOrder,
  globalCushion,
  assumptions,
  modeLabel,
  convert,
  today,
  draftIntentions,
  onChangeDraftIntentions,
  onPromoteDraftToPlanned,
  onPlanTripPayment,
  onOpenBudget,
}) => {
  const mainCurrency = getMainCurrency();
  const [monthsCount, setMonthsCount] = useState<AnnualHorizonMonths>(12);
  const [viewMode, setViewMode] = useState<'gross' | 'net'>('gross');
  const hasScenarioAssumptions = (
    assumptions.incomeChange !== 0
    || !!assumptions.excludeConditionalIncome
    || !!assumptions.excludeSpendingAllowances
    || (assumptions.allowanceChange ?? 0) !== 0
    || assumptions.marketReturn !== 0
    || assumptions.inflation !== 0
    || !!assumptions.creditedInterestOnly
  );
  const [compareBaseline, setCompareBaseline] = useState(hasScenarioAssumptions);

  const [draftName, setDraftName] = useState('');
  const [draftAmount, setDraftAmount] = useState('');
  const [draftDirection, setDraftDirection] = useState<'out' | 'in'>('out');
  const [draftCadence, setDraftCadence] = useState<'one-time' | 'monthly'>('monthly');
  const defaultMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
  const [draftStartMonth, setDraftStartMonth] = useState(defaultMonth);

  const endDate = useMemo(() => annualHorizonEnd(today, monthsCount), [today, monthsCount]);

  const annualProjection: Projection = useMemo(
    () => forecastFromData(
      {
        recurring: recurringTransactions,
        overrides: recurringTransactionOverrides,
        bills: billsAndPayments,
        invoices,
        categories: expenseCategories,
        accounts,
        transactions,
        loanPaymentOverrides,
      },
      selectedAccounts,
      financialGoals,
      activeGoalIds,
      today,
      endDate,
      convert,
      assumptions,
      { goalOrder, globalCushion },
    ),
    [
      recurringTransactions, recurringTransactionOverrides, billsAndPayments, invoices, expenseCategories,
      accounts, transactions, loanPaymentOverrides, selectedAccounts, financialGoals, activeGoalIds,
      today, endDate, convert, assumptions, goalOrder, globalCushion,
    ],
  );

  const baselineProjection: Projection | undefined = useMemo(() => {
    if (!compareBaseline || !hasScenarioAssumptions) return undefined;
    return forecastFromData(
      {
        recurring: recurringTransactions,
        overrides: recurringTransactionOverrides,
        bills: billsAndPayments,
        invoices,
        categories: expenseCategories,
        accounts,
        transactions,
        loanPaymentOverrides,
      },
      selectedAccounts,
      financialGoals,
      activeGoalIds,
      today,
      endDate,
      convert,
      NO_ASSUMPTIONS,
      { goalOrder, globalCushion },
    );
  }, [
    compareBaseline, hasScenarioAssumptions, recurringTransactions, recurringTransactionOverrides, billsAndPayments, invoices,
    expenseCategories, accounts, transactions, loanPaymentOverrides, selectedAccounts, financialGoals,
    activeGoalIds, today, endDate, convert, goalOrder, globalCushion,
  ]);

  const trips = useMemo(() => {
    const home = tripSettings?.homeCountry ?? detectHomeCountry(transactions);
    return detectTrips(transactions, home, tripSettings);
  }, [transactions, tripSettings]);

  const plan = useMemo(
    () => buildAnnualPlan({
      projection: annualProjection,
      baselineProjection,
      accounts,
      recurringTransactions,
      billsAndPayments,
      goals: financialGoals,
      trips,
      budgets,
      convert,
      today,
      monthsCount,
      globalCushion,
      draftIntentions,
    }),
    [
      annualProjection, baselineProjection, accounts, recurringTransactions, billsAndPayments,
      financialGoals, trips, budgets, convert, today, monthsCount, globalCushion, draftIntentions,
    ],
  );

  const monthOptions = useMemo(
    () => plan.months.map(m => ({ id: m.month, label: m.label })),
    [plan.months],
  );

  const maxBarMagnitude = useMemo(() => {
    const vals = plan.months.flatMap(m => [
      m.grossIncome,
      m.contractualCommitments + m.plannedEverydaySpending + m.majorExpensesAndGoals,
    ]);
    return Math.max(100, ...vals);
  }, [plan.months]);

  const addDraftIntention = (e: React.FormEvent) => {
    e.preventDefault();
    const numeric = Number(draftAmount.replace(',', '.'));
    if (!draftName.trim() || !Number.isFinite(numeric) || numeric <= 0) return;
    const signed = draftDirection === 'out' ? -round2(numeric) : round2(numeric);
    onChangeDraftIntentions(prev => [
      ...prev,
      {
        id: `draft-${Date.now()}`,
        name: draftName.trim(),
        amount: signed,
        cadence: draftCadence,
        startMonth: monthOptions.some(o => o.id === draftStartMonth) ? draftStartMonth : (monthOptions[0]?.id ?? defaultMonth),
        enabled: true,
      },
    ]);
    setDraftName('');
    setDraftAmount('');
  };

  const hasEnabledDrafts = draftIntentions.some(d => d.enabled);

  return (
    <div className="space-y-6 max-md:space-y-4">
      {/* Controls & Policy Strip */}
      <section aria-label="Annual planner controls" className="surface-card rounded-[var(--radius-xl)] p-5 max-md:p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="type-card-title text-ink">Annual financial planner</h2>
              {hasScenarioAssumptions && <Badge tone="attention">{modeLabel}</Badge>}
            </div>
            <p className="type-caption mt-1 text-muted">
              Monthly inflows, fixed commitments, everyday spending estimates, and month-end lows over the next {monthsCount} months.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <SegmentedControl
              items={ANNUAL_HORIZONS.map(h => ({ id: String(h.id), label: h.label }))}
              activeId={String(monthsCount)}
              onChange={id => setMonthsCount(Number(id) as AnnualHorizonMonths)}
            />
            <SegmentedControl
              items={VIEW_MODE_OPTIONS}
              activeId={viewMode}
              onChange={id => setViewMode(id as 'gross' | 'net')}
            />
          </div>
        </div>

        {(hasScenarioAssumptions || hasEnabledDrafts || onOpenBudget || plan.truncatedAt) && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-x-5 gap-y-2 border-t border-line pt-3">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              {hasScenarioAssumptions && (
                <Switch isSelected={compareBaseline} onChange={setCompareBaseline}>
                  Compare against baseline
                </Switch>
              )}
              {hasEnabledDrafts && (
                <span className="type-caption text-primary">
                  Including {draftIntentions.filter(d => d.enabled).length} draft {draftIntentions.filter(d => d.enabled).length === 1 ? 'item' : 'items'} ({plan.draftEndDelta >= 0 ? '+' : ''}{formatCurrency(plan.draftEndDelta, mainCurrency)} over {monthsCount}m).
                </span>
              )}
              {plan.truncatedAt && (
                <span className="type-caption text-attention-text">
                  Walk capped at {plan.truncatedAt}.
                </span>
              )}
            </div>
            {onOpenBudget && (
              <Button size="sm" variant="ghost" icon="arrow-right-01" onPress={onOpenBudget}>
                View category caps in Budget
              </Button>
            )}
          </div>
        )}

        {/* Summary KPI Strip */}
        <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-[var(--radius-md)] bg-inset/50 px-3 py-2.5">
            <dt className="type-caption text-muted">Gross inflows</dt>
            <dd className="type-figure-row text-money-in"><Amount value={plan.totalGrossIncome} currency={mainCurrency} /></dd>
          </div>
          <div className="rounded-[var(--radius-md)] bg-inset/50 px-3 py-2.5">
            <dt className="type-caption text-muted">Contractual</dt>
            <dd className="type-figure-row text-ink"><Amount value={-plan.totalContractual} currency={mainCurrency} tone="flow" /></dd>
          </div>
          <div className="rounded-[var(--radius-md)] bg-inset/50 px-3 py-2.5">
            <dt className="type-caption text-muted">Planned everyday</dt>
            <dd className="type-figure-row text-ink"><Amount value={-plan.totalEverydaySpending} currency={mainCurrency} tone="flow" /></dd>
          </div>
          <div className="rounded-[var(--radius-md)] bg-inset/50 px-3 py-2.5">
            <dt className="type-caption text-muted">Major &amp; goals</dt>
            <dd className="type-figure-row text-ink"><Amount value={-plan.totalMajorAndGoals} currency={mainCurrency} tone="flow" /></dd>
          </div>
          <div className="rounded-[var(--radius-md)] bg-inset/50 px-3 py-2.5">
            <dt className="type-caption text-muted">Net cash surplus</dt>
            <dd className={cn('type-figure-row', plan.totalNetCashSurplus < 0 ? 'text-money-out' : 'text-money-in')}>
              <Amount value={plan.totalNetCashSurplus} currency={mainCurrency} tone="flow" />
            </dd>
          </div>
          <div className="rounded-[var(--radius-md)] bg-inset/50 px-3 py-2.5">
            <dt className="type-caption text-muted">Lowest intra-month</dt>
            <dd className={cn('type-figure-row', (plan.lowestMonthCash?.value ?? 0) < globalCushion ? 'text-attention-text' : 'text-ink')}>
              {plan.lowestMonthCash ? <Amount value={plan.lowestMonthCash.value} currency={mainCurrency} /> : '—'}
            </dd>
          </div>
        </dl>
      </section>

      {/* Visual Monthly Bar & Surplus Strip + Monthly Table */}
      <section aria-label="Monthly annual plan breakdown" className="surface-card rounded-[var(--radius-xl)] p-5 max-md:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="type-card-title text-ink">Monthly cash allocation ({monthsCount} months)</h3>
            <p className="type-caption text-muted">
              {viewMode === 'gross'
                ? 'Green shows inflows; stacked bars show fixed commitments, allowances, and goals. Red dots mark months dipping below your buffer.'
                : 'Net monthly cash change, surplus after reserve moves, and closing cash.'}
            </p>
          </div>
          <ul className="flex flex-wrap gap-x-4 gap-y-1">
            <li className="type-caption flex items-center gap-1.5 text-muted">
              <span className="size-2.5 rounded-full bg-money-in" />Income
            </li>
            <li className="type-caption flex items-center gap-1.5 text-muted">
              <span className="size-2.5 rounded-[3px] bg-ink" />Contractual
            </li>
            <li className="type-caption flex items-center gap-1.5 text-muted">
              <span className="size-2.5 rounded-[3px]" style={{ backgroundColor: 'var(--chart-4)' }} />Allowances
            </li>
            <li className="type-caption flex items-center gap-1.5 text-muted">
              <span className="size-2.5 rounded-[3px]" style={{ backgroundColor: 'var(--chart-1)' }} />Major &amp; goals
            </li>
          </ul>
        </div>

        {/* Visual compact monthly comparison bars */}
        <div className="mt-4 overflow-x-auto pb-2">
          <div className="flex min-w-[640px] items-end gap-2">
            {plan.months.map(m => {
              const totalOut = m.contractualCommitments + m.plannedEverydaySpending + m.majorExpensesAndGoals;
              const inH = Math.round((m.grossIncome / maxBarMagnitude) * 108);
              const conH = Math.round((m.contractualCommitments / maxBarMagnitude) * 108);
              const allowH = Math.round((m.plannedEverydaySpending / maxBarMagnitude) * 108);
              const majH = Math.round((m.majorExpensesAndGoals / maxBarMagnitude) * 108);

              return (
                <div key={m.month} className="flex min-w-0 flex-1 flex-col items-center gap-1">
                  <div className="flex h-[112px] w-full items-end justify-center gap-1">
                    <div
                      title={`${m.label} inflows: ${formatCurrency(m.grossIncome, mainCurrency)}`}
                      className="w-3 rounded-t-[4px] bg-money-in/85"
                      style={{ height: Math.max(m.grossIncome > 0 ? 4 : 0, inH) }}
                    />
                    <div
                      title={`${m.label} outflows: ${formatCurrency(totalOut, mainCurrency)}`}
                      className="flex w-3 flex-col-reverse overflow-hidden rounded-t-[4px]"
                      style={{ height: Math.max(totalOut > 0 ? 4 : 0, conH + allowH + majH) }}
                    >
                      {conH > 0 && <div className="w-full bg-ink/85" style={{ height: conH }} />}
                      {allowH > 0 && <div className="w-full" style={{ height: allowH, backgroundColor: 'var(--chart-4)' }} />}
                      {majH > 0 && <div className="w-full" style={{ height: majH, backgroundColor: 'var(--chart-1)' }} />}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    {m.dipsBelowBuffer && (
                      <span
                        className="size-1.5 rounded-full bg-money-out"
                        title={`Intra-month low ${formatCurrency(m.minCash, mainCurrency)} on ${m.minDate}`}
                      />
                    )}
                    <span className="type-caption text-[11px] text-muted">{m.month.slice(5)}/{m.month.slice(2, 4)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Accessible Detailed Monthly Table */}
        <div className="mt-4 overflow-x-auto border-t border-line pt-3">
          <table className="w-full min-w-[780px] border-collapse text-left">
            <thead>
              <tr className="type-label border-b border-line text-muted">
                <th scope="col" className="py-2 pr-3 font-semibold">Month</th>
                <th scope="col" className="px-2 py-2 text-right font-semibold">Opening</th>
                {viewMode === 'gross' ? (
                  <>
                    <th scope="col" className="px-2 py-2 text-right font-semibold">Income</th>
                    <th scope="col" className="px-2 py-2 text-right font-semibold">Contractual</th>
                    <th scope="col" className="px-2 py-2 text-right font-semibold">Allowances</th>
                    <th scope="col" className="px-2 py-2 text-right font-semibold">Major &amp; goals</th>
                  </>
                ) : (
                  <>
                    <th scope="col" className="px-2 py-2 text-right font-semibold">Reserves / Inv</th>
                    <th scope="col" className="px-2 py-2 text-right font-semibold">Disc. surplus</th>
                  </>
                )}
                <th scope="col" className="px-2 py-2 text-right font-semibold">Net cash</th>
                <th scope="col" className="px-2 py-2 text-right font-semibold">Month low</th>
                <th scope="col" className="px-2 py-2 text-right font-semibold">Closing</th>
                {hasEnabledDrafts && <th scope="col" className="px-2 py-2 text-right font-semibold">With drafts</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {plan.months.map(m => (
                <tr key={m.month} className={cn('hover:bg-inset/40', m.dipsBelowBuffer && 'bg-amber-soft/20')}>
                  <td className="py-2.5 pr-3">
                    <span className="type-body-strong text-ink">{m.label}</span>
                    {m.internalTransferVolume > 0 && (
                      <span className="type-caption block text-muted">
                        Moves <Amount value={m.internalTransferVolume} currency={mainCurrency} />
                      </span>
                    )}
                  </td>
                  <td className="type-figure-row px-2 py-2.5 text-right text-muted">
                    <Amount value={m.openingCash} currency={mainCurrency} />
                  </td>
                  {viewMode === 'gross' ? (
                    <>
                      <td className="type-figure-row px-2 py-2.5 text-right text-money-in">
                        <Amount value={m.grossIncome} currency={mainCurrency} />
                      </td>
                      <td className="type-figure-row px-2 py-2.5 text-right text-ink">
                        <Amount value={-m.contractualCommitments} currency={mainCurrency} tone="flow" />
                      </td>
                      <td className="type-figure-row px-2 py-2.5 text-right text-ink">
                        <Amount value={-m.plannedEverydaySpending} currency={mainCurrency} tone="flow" />
                      </td>
                      <td className="type-figure-row px-2 py-2.5 text-right text-ink">
                        <Amount value={-m.majorExpensesAndGoals} currency={mainCurrency} tone="flow" />
                      </td>
                    </>
                  ) : (
                    <>
                      <td className="type-figure-row px-2 py-2.5 text-right text-muted">
                        <Amount value={m.investmentAndReserveMoves} currency={mainCurrency} />
                      </td>
                      <td className={cn('type-figure-row px-2 py-2.5 text-right', m.discretionarySurplus < 0 ? 'text-money-out' : 'text-ink')}>
                        <Amount value={m.discretionarySurplus} currency={mainCurrency} tone="flow" />
                      </td>
                    </>
                  )}
                  <td className={cn('type-figure-row px-2 py-2.5 text-right', m.netCashSurplus < 0 ? 'text-money-out' : 'text-money-in')}>
                    <Amount value={m.netCashSurplus} currency={mainCurrency} tone="flow" />
                  </td>
                  <td className="px-2 py-2.5 text-right">
                    <span className={cn('type-figure-row block', m.minCash < 0 ? 'text-money-out font-semibold' : m.dipsBelowBuffer ? 'text-attention-text font-semibold' : 'text-muted')}>
                      <Amount value={m.minCash} currency={mainCurrency} />
                    </span>
                    <span className="type-caption text-muted">
                      {parseLocalDate(m.minDate).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
                    </span>
                  </td>
                  <td className="px-2 py-2.5 text-right">
                    <span className="type-figure-row block text-ink">
                      <Amount value={m.closingCash} currency={mainCurrency} />
                    </span>
                    {m.baselineClosingCash !== undefined && (
                      <span className="type-caption block text-muted">
                        Base <Amount value={m.baselineClosingCash} currency={mainCurrency} />
                      </span>
                    )}
                  </td>
                  {hasEnabledDrafts && (
                    <td className={cn('type-figure-row px-2 py-2.5 text-right', m.draftClosingCash < 0 ? 'text-money-out' : 'text-primary')}>
                      <Amount value={m.draftClosingCash} currency={mainCurrency} />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Bottom grid: Unassigned Draft Intentions Sandbox & Linked Goals / Schedules / Trips */}
      <div className="grid gap-6 max-md:gap-4 lg:grid-cols-2">
        <section aria-label="Unassigned draft intentions" className="surface-card rounded-[var(--radius-xl)] p-5 max-md:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="type-card-title text-ink">Draft intentions sandbox</h3>
              <p className="type-caption text-muted">
                Test potential recurring or one-off plans without modifying your Forecast or Ledger until you explicitly plan them.
              </p>
            </div>
            {hasEnabledDrafts && (
              <Badge tone={plan.draftEndDelta >= 0 ? 'positive' : 'attention'}>
                Net horizon impact {plan.draftEndDelta >= 0 ? '+' : ''}{formatCurrency(plan.draftEndDelta, mainCurrency)}
              </Badge>
            )}
          </div>

          <form onSubmit={addDraftIntention} className="mt-4 grid gap-2.5 sm:grid-cols-2">
            <TextInput
              label="Intention name"
              value={draftName}
              onChange={setDraftName}
              placeholder="e.g. Summer camp or Side bonus"
            />
            <AmountInput
              label="Amount"
              currency={mainCurrency}
              value={draftAmount}
              onChange={setDraftAmount}
            />
            <Select
              label="Direction & cadence"
              value={`${draftDirection}:${draftCadence}`}
              onChange={val => {
                const [dir, cad] = String(val).split(':') as ['out' | 'in', 'one-time' | 'monthly'];
                setDraftDirection(dir);
                setDraftCadence(cad);
              }}
              options={[
                { id: 'out:monthly', label: 'Monthly expense' },
                { id: 'out:one-time', label: 'One-time expense' },
                { id: 'in:monthly', label: 'Monthly income' },
                { id: 'in:one-time', label: 'One-time income' },
              ]}
            />
            <div className="flex items-end gap-2">
              <Select
                className="min-w-0 flex-1"
                label="Start month"
                value={draftStartMonth}
                onChange={val => setDraftStartMonth(String(val))}
                options={monthOptions}
              />
              <Button type="submit" size="sm" icon="add-01">Add draft</Button>
            </div>
          </form>

          {draftIntentions.length === 0 ? (
            <p className="type-caption mt-3 text-muted">No draft intentions added yet.</p>
          ) : (
            <ul className="mt-3 divide-y divide-line">
              {draftIntentions.map(draft => (
                <li key={draft.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5">
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <Switch
                      isSelected={draft.enabled}
                      onChange={enabled => onChangeDraftIntentions(prev => prev.map(item => (item.id === draft.id ? { ...item, enabled } : item)))}
                    >
                      <span className="sr-only">Toggle {draft.name}</span>
                    </Switch>
                    <div className="min-w-0 flex-1">
                      <span className={cn('type-body-strong block truncate', draft.enabled ? 'text-ink' : 'text-muted line-through')}>{draft.name}</span>
                      <span className="type-caption text-muted">{draft.cadence === 'monthly' ? 'Monthly' : 'One-time'} · from {draft.startMonth}</span>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="type-figure-row"><Amount value={draft.amount} currency={mainCurrency} tone="flow" /></span>
                    <Button size="sm" variant="secondary" onPress={() => onPromoteDraftToPlanned(draft)}>
                      Confirm &amp; plan
                    </Button>
                    <IconButton
                      icon="delete-02"
                      label={`Remove draft ${draft.name}`}
                      onPress={() => onChangeDraftIntentions(prev => prev.filter(item => item.id !== draft.id))}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-label="Linked goals, schedules, and trips" className="surface-card rounded-[var(--radius-xl)] p-5 max-md:p-4">
          <h3 className="type-card-title text-ink">Linked goals, schedules &amp; trips</h3>
          <p className="type-caption mt-0.5 text-muted">
            Existing commitments active in this horizon. Historical trips stay informational unless you add an explicit planned payment.
          </p>

          {plan.linkedEntities.length === 0 ? (
            <p className="type-caption mt-3 text-muted">No active goals, non-monthly schedules, or detected trips.</p>
          ) : (
            <ul className="mt-3 max-h-[340px] divide-y divide-line overflow-y-auto">
              {plan.linkedEntities.map(item => (
                <li key={item.id} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <Icon
                        name={item.kind === 'goal' ? 'target-01' : item.kind === 'trip' ? 'airplane-01' : 'calendar-03'}
                        size={15}
                        className="shrink-0 text-muted"
                      />
                      <span className="type-body-strong truncate text-ink">{item.title}</span>
                      <Badge tone={item.kind === 'goal' ? 'blue' : item.kind === 'trip' ? 'attention' : 'neutral'}>
                        {item.kind === 'goal' ? 'Goal' : item.kind === 'trip' ? 'Trip' : 'Schedule'}
                      </Badge>
                    </div>
                    <p className="type-caption mt-0.5 text-muted">
                      {item.statusLabel}{item.nextDate ? ` · Next ${item.nextDate}` : ''}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="type-figure-row text-ink">
                      <Amount
                        value={item.plannedTotalInHorizon > 0 ? item.plannedTotalInHorizon : (item.targetOrSpendAmount ?? 0)}
                        currency={mainCurrency}
                      />
                    </span>
                    {item.kind === 'trip' && item.isUnscheduledTrip && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onPress={() => onPlanTripPayment(item.sourceId, item.title, item.nextDate ?? `${defaultMonth}-15`)}
                      >
                        Plan payment
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
};

export default AnnualPlannerPanel;
