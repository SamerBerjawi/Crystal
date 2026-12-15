import React, { useMemo, useState } from 'react';
import { formatCurrency, getMainCurrency, parseLocalDate, round2 } from '../utils';
import type {
  Account,
  BillPayment,
  Category,
  FinancialGoal,
  ForecastScenario,
  ForecastScenarioChange,
  ForecastScenarioChangeKind,
  Invoice,
  LoanPaymentOverrides,
  RecurringTransaction,
  RecurringTransactionOverride,
  Transaction,
} from '../types';
import {
  buildScenarioApplyUpdates,
  computeScenarioBaselineRevision,
  DEFAULT_SCENARIO_ASSUMPTIONS,
  describeTargetSnapshot,
  evaluateScenarioProjection,
  previewScenarioApply,
  runDeterministicStressTest,
  scenarioFromStressConfig,
  STRESS_TEST_PRESETS,
  type StressTestConfig,
} from '../utils/scenarioStudio';
import { isForecastCashAccount, lowestPoint, NO_ASSUMPTIONS, forecastFromData, type Projection } from '../utils/forecastModel';
import type { ReserveCushionPolicy } from '../utils/goalReserves';
import { addDays, iso, type Converter } from '../utils/scheduleModel';
import { isSpendingAllowance } from '../utils/spendingAllowances';
import { cn } from '../lib/utils';
import { Button, IconButton } from './ui/Actions';
import { Badge } from './ui/Display';
import { AmountInput, DateInput, Switch, TextInput } from './ui/Fields';
import { Amount } from './ui/Money';
import { Dialog } from './ui/Overlays';
import { Select } from './ui/Pickers';
import SegmentedControl from './ui/SegmentedControl';

interface ScenarioStudioPanelProps {
  accounts: Account[];
  selectedAccounts: Account[];
  recurringTransactions: RecurringTransaction[];
  recurringTransactionOverrides: RecurringTransactionOverride[];
  billsAndPayments: BillPayment[];
  invoices: Invoice[];
  expenseCategories: Category[];
  transactions: Transaction[];
  loanPaymentOverrides: LoanPaymentOverrides;
  financialGoals: FinancialGoal[];
  activeGoalIds: string[];
  goalOrder: string[];
  globalCushion: number;
  cushionPolicy?: ReserveCushionPolicy;
  rates?: Record<string, number>;
  convert: Converter;
  today: Date;
  end: Date;
  scenarios: ForecastScenario[];
  activeScenarioId: string | null;
  onSelectActiveScenario: (id: string | null) => void;
  onSaveScenario: (scenario: Omit<ForecastScenario, 'id'> & { id?: string }) => ForecastScenario;
  onDeleteScenario: (id: string) => void;
  onApplyScenarioResult: (result: {
    newRecurring: RecurringTransaction[];
    updatedRecurring: RecurringTransaction[];
    newBills: BillPayment[];
    updatedBills: BillPayment[];
    nextActiveGoalIds: string[];
  }) => void;
}

const STUDIO_MODES = [
  { id: 'studio', label: 'Scenario studio' },
  { id: 'stress', label: 'Stress tests' },
];

const CHANGE_KIND_OPTIONS: { id: ForecastScenarioChangeKind; label: string }[] = [
  { id: 'add-event', label: 'New planned expense or event' },
  { id: 'income-shift', label: 'Income raise / bonus / cut' },
  { id: 'defer-bill', label: 'Defer existing bill' },
  { id: 'suppress-bill', label: 'Cancel / skip existing bill' },
  { id: 'pause-series', label: 'Pause subscription / recurring series' },
  { id: 'adjust-allowance', label: 'Scale spending allowance (%)' },
  { id: 'toggle-goal', label: 'Pause or include goal' },
];

const cashClose = (p: Projection) => round2(p.days.at(-1)?.cash ?? p.days.at(-1)?.total ?? p.start);
const cashLow = (p: Projection) => lowestPoint(p.days);
const shortDay = (d: string) => parseLocalDate(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: '2-digit' });

/**
 * Persistent Versioned Scenario Studio (P5-05) & Deterministic Stress Tests (P5-08).
 * Scenarios remain isolated overlays until explicit user preview & apply (A72, A73, A84).
 */
const ScenarioStudioPanel: React.FC<ScenarioStudioPanelProps> = ({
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
  goalOrder,
  globalCushion,
  cushionPolicy,
  rates,
  convert,
  today,
  end,
  scenarios,
  activeScenarioId,
  onSelectActiveScenario,
  onSaveScenario,
  onDeleteScenario,
  onApplyScenarioResult,
}) => {
  const mainCurrency = getMainCurrency();
  const [studioTab, setStudioTab] = useState<'studio' | 'stress'>('studio');

  // Create scenario form
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');

  // Add change builder form (for active scenario)
  const [changeKind, setChangeKind] = useState<ForecastScenarioChangeKind>('add-event');
  const [changeLabel, setChangeLabel] = useState('');
  const [changeAmount, setChangeAmount] = useState('');
  const [changeCadence, setChangeCadence] = useState<'one-time' | 'monthly'>('one-time');
  const [changeDate, setChangeDate] = useState(iso(addDays(today, 14)));
  const [changeTargetId, setChangeTargetId] = useState('');
  const [changeDelayDays, setChangeDelayDays] = useState('14');
  const [changePct, setChangePct] = useState('-20');
  const [changeAccountId, setChangeAccountId] = useState(selectedAccounts.find(isForecastCashAccount)?.id ?? selectedAccounts[0]?.id ?? '');

  // Selective Apply preview state (A73)
  const [applyOpen, setApplyOpen] = useState(false);
  const [selectedApplyIds, setSelectedApplyIds] = useState<Set<string>>(new Set());
  const [allowConflictIds, setAllowConflictIds] = useState<Set<string>>(new Set());

  // Stress test workbench state (P5-08)
  const [stressConfig, setStressConfig] = useState<StressTestConfig>(STRESS_TEST_PRESETS[0]);
  const [stressPayingAccountId, setStressPayingAccountId] = useState(selectedAccounts.find(isForecastCashAccount)?.id ?? selectedAccounts[0]?.id ?? '');

  const currentRevision = useMemo(
    () => computeScenarioBaselineRevision({
      accounts,
      recurringTransactions,
      recurringTransactionOverrides,
      billsAndPayments,
      financialGoals,
      activeGoalIds,
      rates,
    }),
    [accounts, recurringTransactions, recurringTransactionOverrides, billsAndPayments, financialGoals, activeGoalIds, rates],
  );

  const forecastData = useMemo(
    () => ({
      recurring: recurringTransactions,
      overrides: recurringTransactionOverrides,
      bills: billsAndPayments,
      invoices,
      categories: expenseCategories,
      accounts,
      transactions,
      loanPaymentOverrides,
    }),
    [recurringTransactions, recurringTransactionOverrides, billsAndPayments, invoices, expenseCategories, accounts, transactions, loanPaymentOverrides],
  );

  const baselineProjection = useMemo(
    () => forecastFromData(
      forecastData,
      selectedAccounts,
      financialGoals,
      activeGoalIds,
      today,
      end,
      convert,
      NO_ASSUMPTIONS,
      { goalOrder, globalCushion, cushionPolicy },
    ),
    [forecastData, selectedAccounts, financialGoals, activeGoalIds, today, end, convert, goalOrder, globalCushion, cushionPolicy],
  );

  const activeScenario = scenarios.find(s => s.id === activeScenarioId) ?? null;

  const activeScenarioProjection = useMemo(() => {
    if (!activeScenario) return null;
    return evaluateScenarioProjection({
      data: forecastData,
      selectedAccounts,
      goals: financialGoals,
      activeGoalIds,
      today,
      end,
      convert,
      scenario: activeScenario,
      goalOrder,
      globalCushion,
      cushionPolicy,
    });
  }, [activeScenario, forecastData, selectedAccounts, financialGoals, activeGoalIds, today, end, convert, goalOrder, globalCushion, cushionPolicy]);

  const applyPreview = useMemo(() => {
    if (!activeScenario) return null;
    return previewScenarioApply({
      scenario: activeScenario,
      currentBaselineRevision: currentRevision,
      bills: billsAndPayments,
      recurring: recurringTransactions,
      overrides: recurringTransactionOverrides,
      goals: financialGoals,
      activeGoalIds,
    });
  }, [activeScenario, currentRevision, billsAndPayments, recurringTransactions, recurringTransactionOverrides, financialGoals, activeGoalIds]);

  const stressResult = useMemo(
    () => runDeterministicStressTest({
      data: forecastData,
      selectedAccounts,
      goals: financialGoals,
      activeGoalIds,
      today,
      end,
      convert,
      rates,
      config: stressConfig,
      payingAccountId: stressPayingAccountId,
      globalCushion,
      goalOrder,
      cushionPolicy,
    }),
    [forecastData, selectedAccounts, financialGoals, activeGoalIds, today, end, convert, rates, stressConfig, stressPayingAccountId, globalCushion, goalOrder, cushionPolicy],
  );

  const handleCreateScenario = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    const now = new Date().toISOString();
    const saved = onSaveScenario({
      name: trimmed,
      description: newDesc.trim() || undefined,
      version: 1,
      baselineRevision: currentRevision,
      createdAt: now,
      updatedAt: now,
      assumptions: { ...DEFAULT_SCENARIO_ASSUMPTIONS },
      changes: [],
    });
    onSelectActiveScenario(saved.id);
    setNewName('');
    setNewDesc('');
  };

  const duplicateScenario = (s: ForecastScenario) => {
    const now = new Date().toISOString();
    const saved = onSaveScenario({
      ...s,
      id: undefined,
      name: `${s.name} (Copy)`,
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
    onSelectActiveScenario(saved.id);
  };

  const rebaseScenario = (s: ForecastScenario) => {
    onSaveScenario({
      ...s,
      version: s.version + 1,
      baselineRevision: currentRevision,
    });
  };

  const updateScenarioAssumptions = (patch: Partial<ForecastScenario['assumptions']>) => {
    if (!activeScenario) return;
    onSaveScenario({
      ...activeScenario,
      version: activeScenario.version + 1,
      assumptions: { ...activeScenario.assumptions, ...patch },
    });
  };

  const addScenarioChange = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeScenario) return;
    const numericAmt = Number(changeAmount.replace(',', '.'));
    const nextChange: ForecastScenarioChange = {
      id: `chg-${Date.now()}`,
      kind: changeKind,
      label: changeLabel.trim() || CHANGE_KIND_OPTIONS.find(o => o.id === changeKind)?.label || 'Scenario change',
      accountId: changeAccountId || undefined,
      date: changeDate,
      cadence: changeCadence,
      ...(Number.isFinite(numericAmt) && changeAmount.trim() !== ''
        ? { amount: changeKind === 'add-event' ? -Math.abs(round2(numericAmt)) : round2(numericAmt) }
        : {}),
      ...(changeTargetId ? { targetId: changeTargetId } : {}),
      ...(changeKind === 'defer-bill' ? { delayDays: Math.max(1, Number(changeDelayDays) || 14) } : {}),
      ...(changeKind === 'adjust-allowance' ? { pctDelta: Number(changePct) || 0 } : {}),
      ...(changeKind === 'toggle-goal' && changeTargetId
        ? { goalActive: !activeGoalIds.includes(changeTargetId) }
        : {}),
    };
    const snap = describeTargetSnapshot(nextChange, billsAndPayments, recurringTransactions, activeGoalIds);
    if (snap) nextChange.snapshotValue = snap;

    onSaveScenario({
      ...activeScenario,
      version: activeScenario.version + 1,
      changes: [...activeScenario.changes, nextChange],
    });
    setChangeLabel('');
    setChangeAmount('');
  };

  const removeChange = (changeId: string) => {
    if (!activeScenario) return;
    onSaveScenario({
      ...activeScenario,
      version: activeScenario.version + 1,
      changes: activeScenario.changes.filter(c => c.id !== changeId),
    });
  };

  const openApplyDialog = () => {
    if (!applyPreview) return;
    setSelectedApplyIds(new Set(applyPreview.items.filter(i => i.canApply && !i.hasConflict).map(i => i.changeId)));
    setAllowConflictIds(new Set());
    setApplyOpen(true);
  };

  const confirmApplySelected = () => {
    if (!activeScenario || !applyPreview) return;
    const res = buildScenarioApplyUpdates({
      scenario: activeScenario,
      preview: applyPreview,
      selectedChangeIds: selectedApplyIds,
      allowConflictOverrideIds: allowConflictIds,
      bills: billsAndPayments,
      recurring: recurringTransactions,
      activeGoalIds,
      accounts,
      today,
    });
    onApplyScenarioResult(res);
    setApplyOpen(false);
  };

  const openBills = billsAndPayments.filter(b => b.status === 'unpaid');
  const activeSeries = recurringTransactions.filter(r => !r.pausedAt);
  const allowanceSeries = recurringTransactions.filter(r => !r.pausedAt && isSpendingAllowance(r));
  const targetOptions = useMemo(() => {
    if (changeKind === 'defer-bill' || changeKind === 'suppress-bill' || changeKind === 'override-bill-amount') {
      return openBills.map(b => ({ id: b.id, label: `${b.description} (${formatCurrency(b.amount, b.currency)} · ${b.dueDate})` }));
    }
    if (changeKind === 'pause-series') {
      return activeSeries.map(r => ({ id: r.id, label: `${r.description} (${formatCurrency(r.amount, r.currency)}/${r.frequency})` }));
    }
    if (changeKind === 'adjust-allowance') {
      return allowanceSeries.map(r => ({ id: r.id, label: `${r.description} (${formatCurrency(r.amount, r.currency)})` }));
    }
    if (changeKind === 'toggle-goal') {
      return financialGoals.map(g => ({
        id: g.id,
        label: `${g.name} (${activeGoalIds.includes(g.id) ? 'Active' : 'Paused'})`,
      }));
    }
    return [];
  }, [changeKind, openBills, activeSeries, allowanceSeries, financialGoals, activeGoalIds]);

  const baseClose = cashClose(baselineProjection);
  const baseLow = cashLow(baselineProjection);
  const scenClose = activeScenarioProjection ? cashClose(activeScenarioProjection) : baseClose;
  const scenLow = activeScenarioProjection ? cashLow(activeScenarioProjection) : baseLow;

  return (
    <div className="space-y-6 max-md:space-y-4">
      <section aria-label="Scenario Studio header" className="surface-card rounded-[var(--radius-xl)] p-5 max-md:p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="type-card-title text-ink">Scenario Studio &amp; Stress Tests</h2>
              <Badge tone="positive">Isolated overlays · Ledger untouched</Badge>
              <Badge tone="neutral">Budgets excluded (A84)</Badge>
            </div>
            <p className="type-caption mt-1 text-muted">
              Build persistent versioned scenarios, compare against your baseline, run deterministic stress shocks, or selectively preview and apply changes.
            </p>
          </div>
          <SegmentedControl items={STUDIO_MODES} activeId={studioTab} onChange={id => setStudioTab(id as 'studio' | 'stress')} />
        </div>
      </section>

      {studioTab === 'studio' ? (
        <div className="grid gap-6 max-md:gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
          {/* Left rail: Scenario Library + Create */}
          <aside className="space-y-4">
            <section aria-label="Saved scenarios" className="surface-card rounded-[var(--radius-xl)] p-5 max-md:p-4">
              <h3 className="type-card-title text-ink">Saved scenarios</h3>
              <p className="type-caption mt-0.5 text-muted">Select one to overlay onto Forecast, edit, compare, or apply.</p>

              <div className="mt-3 space-y-2">
                <button
                  type="button"
                  onClick={() => onSelectActiveScenario(null)}
                  className={cn(
                    'flex w-full cursor-pointer items-center justify-between rounded-[var(--radius-md)] border px-3 py-2 text-left transition-colors',
                    activeScenarioId === null ? 'border-pill bg-primary-soft/60 text-ink' : 'border-line bg-inset/40 text-ink hover:bg-inset',
                  )}
                >
                  <div>
                    <span className="type-body-strong block">Baseline (Expected)</span>
                    <span className="type-caption text-muted">No scenario overlay active</span>
                  </div>
                  <Badge tone="neutral">Live</Badge>
                </button>

                {scenarios.map(s => {
                  const isSelected = s.id === activeScenarioId;
                  const isStale = s.baselineRevision !== currentRevision;
                  return (
                    <div
                      key={s.id}
                      className={cn(
                        'rounded-[var(--radius-md)] border p-3 transition-colors',
                        isSelected ? 'border-pill bg-primary-soft/50' : 'border-line bg-inset/35',
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => onSelectActiveScenario(s.id)}
                        className="w-full cursor-pointer text-left"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <span className="type-body-strong text-ink">{s.name}</span>
                          <Badge tone="neutral">v{s.version}</Badge>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <span className="type-caption text-muted">{s.changes.length} change(s)</span>
                          {isStale && <Badge tone="attention">Stale baseline</Badge>}
                          {s.isStressPreset && <Badge tone="blue">Stress</Badge>}
                        </div>
                      </button>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <Button size="sm" variant="ghost" onPress={() => duplicateScenario(s)}>Duplicate</Button>
                        {isStale && <Button size="sm" variant="secondary" onPress={() => rebaseScenario(s)}>Rebase</Button>}
                        <IconButton
                          icon="delete-02"
                          label={`Discard scenario ${s.name}`}
                          onPress={() => {
                            if (activeScenarioId === s.id) onSelectActiveScenario(null);
                            onDeleteScenario(s.id);
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              <form onSubmit={handleCreateScenario} className="mt-4 space-y-2.5 border-t border-line pt-4">
                <span className="type-body-strong block text-ink">Create new scenario</span>
                <TextInput
                  label="Scenario name"
                  value={newName}
                  onChange={setNewName}
                  placeholder="e.g. Sabbatical + Car Repair"
                />
                <TextInput
                  label="Notes (optional)"
                  value={newDesc}
                  onChange={setNewDesc}
                  placeholder="Goal trade-offs or hypothesis"
                />
                <Button type="submit" size="sm" icon="add-01" className="w-full">Save new scenario</Button>
              </form>
            </section>
          </aside>

          {/* Right pane: Active Scenario Editor + Side-by-Side Comparison */}
          <div className="min-w-0 space-y-4">
            {!activeScenario ? (
              <section aria-label="No active scenario" className="surface-card rounded-[var(--radius-xl)] p-6">
                <h3 className="type-card-title text-ink">Select or create a scenario</h3>
                <p className="type-caption mt-1 text-muted">
                  Creating, editing, or discarding scenarios never alters your actual ledger or baseline schedules. Pick a saved scenario on the left, or switch to Stress tests to simulate shocks first.
                </p>
              </section>
            ) : (
              <>
                {/* Side-by-side comparison */}
                <section aria-label="Scenario comparison summary" className="surface-card rounded-[var(--radius-xl)] p-5 max-md:p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="type-card-title text-ink">{activeScenario.name}</h3>
                        <Badge tone="blue">v{activeScenario.version}</Badge>
                        {applyPreview?.baselineStale && <Badge tone="attention">Stale baseline — rebase or preview</Badge>}
                      </div>
                      {activeScenario.description && <p className="type-caption mt-0.5 text-muted">{activeScenario.description}</p>}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {applyPreview?.baselineStale && (
                        <Button size="sm" variant="secondary" onPress={() => rebaseScenario(activeScenario)}>Rebase to live</Button>
                      )}
                      <Button size="sm" variant="primary" onPress={openApplyDialog} isDisabled={activeScenario.changes.length === 0}>
                        Preview &amp; apply changes
                      </Button>
                      <Button size="sm" variant="ghost" onPress={() => onSelectActiveScenario(null)}>Clear overlay</Button>
                    </div>
                  </div>

                  <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-[var(--radius-md)] bg-inset/50 px-3 py-2.5">
                      <dt className="type-caption text-muted">Baseline closing</dt>
                      <dd className="type-figure-row text-ink"><Amount value={baseClose} currency={mainCurrency} /></dd>
                    </div>
                    <div className="rounded-[var(--radius-md)] bg-inset/50 px-3 py-2.5">
                      <dt className="type-caption text-muted">Scenario closing</dt>
                      <dd className={cn('type-figure-row', scenClose < 0 ? 'text-money-out' : 'text-ink')}>
                        <Amount value={scenClose} currency={mainCurrency} />
                      </dd>
                    </div>
                    <div className="rounded-[var(--radius-md)] bg-inset/50 px-3 py-2.5">
                      <dt className="type-caption text-muted">Closing difference</dt>
                      <dd className={cn('type-figure-row', scenClose - baseClose < 0 ? 'text-money-out' : 'text-money-in')}>
                        <Amount value={round2(scenClose - baseClose)} currency={mainCurrency} tone="flow" />
                      </dd>
                    </div>
                    <div className="rounded-[var(--radius-md)] bg-inset/50 px-3 py-2.5">
                      <dt className="type-caption text-muted">Scenario lowest</dt>
                      <dd className={cn('type-figure-row', (scenLow?.value ?? 0) < globalCushion ? 'text-attention-text' : 'text-ink')}>
                        {scenLow ? <Amount value={scenLow.value} currency={mainCurrency} /> : '—'}
                        {scenLow && <span className="type-caption block text-muted">{shortDay(scenLow.date)}</span>}
                      </dd>
                    </div>
                  </dl>
                </section>

                {/* Scenario assumptions */}
                <section aria-label="Scenario global levers" className="surface-card rounded-[var(--radius-xl)] p-5 max-md:p-4">
                  <h4 className="type-card-title text-ink">Global scenario assumptions</h4>
                  <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                    <label className="block">
                      <span className="type-caption text-muted">Income (%)</span>
                      <input
                        type="number"
                        value={activeScenario.assumptions.incomeChange}
                        onChange={e => updateScenarioAssumptions({ incomeChange: Number(e.target.value) || 0 })}
                        className="mt-1 h-9 w-full rounded-[var(--radius-md)] border border-line-strong bg-inset px-2.5 text-sm text-ink tabular-nums"
                      />
                    </label>
                    <label className="block">
                      <span className="type-caption text-muted">Inflation (%)</span>
                      <input
                        type="number"
                        step="0.5"
                        value={activeScenario.assumptions.inflation}
                        onChange={e => updateScenarioAssumptions({ inflation: Number(e.target.value) || 0 })}
                        className="mt-1 h-9 w-full rounded-[var(--radius-md)] border border-line-strong bg-inset px-2.5 text-sm text-ink tabular-nums"
                      />
                    </label>
                    <label className="block">
                      <span className="type-caption text-muted">Allowance (%)</span>
                      <input
                        type="number"
                        step="5"
                        value={activeScenario.assumptions.allowanceChange ?? 0}
                        onChange={e => updateScenarioAssumptions({ allowanceChange: Number(e.target.value) || 0 })}
                        className="mt-1 h-9 w-full rounded-[var(--radius-md)] border border-line-strong bg-inset px-2.5 text-sm text-ink tabular-nums"
                      />
                    </label>
                    <label className="block">
                      <span className="type-caption text-muted">Pay delay (days)</span>
                      <input
                        type="number"
                        min="0"
                        max="90"
                        value={activeScenario.assumptions.incomeDelayDays ?? 0}
                        onChange={e => updateScenarioAssumptions({ incomeDelayDays: Math.max(0, Number(e.target.value) || 0) })}
                        className="mt-1 h-9 w-full rounded-[var(--radius-md)] border border-line-strong bg-inset px-2.5 text-sm text-ink tabular-nums"
                      />
                    </label>
                    <label className="block">
                      <span className="type-caption text-muted">FX shock (%)</span>
                      <input
                        type="number"
                        step="1"
                        value={activeScenario.assumptions.fxShockPct ?? 0}
                        onChange={e => updateScenarioAssumptions({ fxShockPct: Number(e.target.value) || 0 })}
                        className="mt-1 h-9 w-full rounded-[var(--radius-md)] border border-line-strong bg-inset px-2.5 text-sm text-ink tabular-nums"
                      />
                    </label>
                    <label className="block">
                      <span className="type-caption text-muted">Debt cost/mo</span>
                      <input
                        type="number"
                        min="0"
                        step="25"
                        value={activeScenario.assumptions.extraMonthlyDebtCost ?? 0}
                        onChange={e => updateScenarioAssumptions({ extraMonthlyDebtCost: Math.max(0, Number(e.target.value) || 0) })}
                        className="mt-1 h-9 w-full rounded-[var(--radius-md)] border border-line-strong bg-inset px-2.5 text-sm text-ink tabular-nums"
                      />
                    </label>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-5">
                    <Switch
                      isSelected={!!activeScenario.assumptions.excludeConditionalIncome}
                      onChange={v => updateScenarioAssumptions({ excludeConditionalIncome: v })}
                    >
                      Exclude conditional income
                    </Switch>
                    <Switch
                      isSelected={!!activeScenario.assumptions.creditedInterestOnly}
                      onChange={v => updateScenarioAssumptions({ creditedInterestOnly: v })}
                    >
                      Credited interest only
                    </Switch>
                  </div>
                </section>

                {/* Explicit scenario deltas */}
                <section aria-label="Scenario changes list" className="surface-card rounded-[var(--radius-xl)] p-5 max-md:p-4">
                  <h4 className="type-card-title text-ink">Explicit scenario changes</h4>
                  <form onSubmit={addScenarioChange} className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                    <Select
                      label="Change type"
                      value={changeKind}
                      onChange={v => {
                        setChangeKind(String(v) as ForecastScenarioChangeKind);
                        setChangeTargetId('');
                      }}
                      options={CHANGE_KIND_OPTIONS}
                    />
                    <TextInput
                      label="Label"
                      value={changeLabel}
                      onChange={setChangeLabel}
                      placeholder="Describe change"
                    />
                    {(changeKind === 'add-event' || changeKind === 'income-shift') && (
                      <>
                        <AmountInput
                          label={changeKind === 'add-event' ? 'Outflow amount' : 'Income delta (+/-)'}
                          currency={mainCurrency}
                          value={changeAmount}
                          onChange={setChangeAmount}
                        />
                        <div className="flex items-end gap-2">
                          <Select
                            className="flex-1"
                            label="Cadence"
                            value={changeCadence}
                            onChange={v => setChangeCadence(String(v) as 'one-time' | 'monthly')}
                            options={[
                              { id: 'one-time', label: 'One-time' },
                              { id: 'monthly', label: 'Monthly' },
                            ]}
                          />
                          <DateInput label="Date" value={changeDate} onChange={setChangeDate} />
                        </div>
                        <Select
                          label="Account"
                          value={changeAccountId}
                          onChange={v => setChangeAccountId(String(v))}
                          options={selectedAccounts.map(a => ({ id: a.id, label: a.name }))}
                        />
                      </>
                    )}
                    {(changeKind === 'defer-bill' || changeKind === 'suppress-bill' || changeKind === 'pause-series' || changeKind === 'adjust-allowance' || changeKind === 'toggle-goal') && (
                      <Select
                        label="Target baseline item"
                        value={changeTargetId}
                        onChange={v => setChangeTargetId(String(v))}
                        options={targetOptions.length ? targetOptions : [{ id: '', label: 'None available' }]}
                      />
                    )}
                    {changeKind === 'defer-bill' && (
                      <TextInput label="Delay (days)" value={changeDelayDays} onChange={setChangeDelayDays} />
                    )}
                    {changeKind === 'adjust-allowance' && (
                      <TextInput label="Scale (%)" value={changePct} onChange={setChangePct} />
                    )}
                    <div className="flex items-end">
                      <Button type="submit" size="sm" icon="add-01">Add change</Button>
                    </div>
                  </form>

                  {activeScenario.changes.length === 0 ? (
                    <p className="type-caption mt-3 text-muted">No item-level changes yet. Add one above or adjust global levers.</p>
                  ) : (
                    <ul className="mt-4 divide-y divide-line">
                      {activeScenario.changes.map(ch => {
                        const prevItem = applyPreview?.items.find(i => i.changeId === ch.id);
                        return (
                          <li key={ch.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="type-body-strong text-ink">{ch.label}</span>
                                <Badge tone="neutral">{ch.kind}</Badge>
                                {prevItem?.hasConflict && (
                                  <Badge tone="attention">{prevItem.conflictReason ?? 'Conflict'}</Badge>
                                )}
                              </div>
                              <p className="type-caption text-muted">{prevItem?.actionSummary}</p>
                            </div>
                            <IconButton icon="delete-02" label={`Remove change ${ch.label}`} onPress={() => removeChange(ch.id)} />
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              </>
            )}
          </div>
        </div>
      ) : (
        /* Stress Tests Workbench (P5-08) */
        <div className="space-y-6 max-md:space-y-4">
          <section aria-label="Stress test presets and inputs" className="surface-card rounded-[var(--radius-xl)] p-5 max-md:p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="type-card-title text-ink">Deterministic stress test workbench</h3>
                <p className="type-caption text-muted">Select a shock preset or customize parameters. Zero ledger side effects until you save or apply.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="ghost" onPress={() => setStressConfig(STRESS_TEST_PRESETS[0])}>Reset</Button>
                <Button
                  size="sm"
                  variant="primary"
                  icon="add-01"
                  onPress={() => {
                    const draft = scenarioFromStressConfig(stressConfig, currentRevision, stressPayingAccountId, today);
                    const saved = onSaveScenario(draft);
                    onSelectActiveScenario(saved.id);
                    setStudioTab('studio');
                  }}
                >
                  Save as scenario
                </Button>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap gap-1.5">
              {STRESS_TEST_PRESETS.map(p => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setStressConfig(p)}
                  className={cn(
                    'type-caption cursor-pointer rounded-full px-3 py-1.5 font-medium transition-colors',
                    stressConfig.id === p.id ? 'bg-pill text-on-pill' : 'bg-inset text-muted hover:bg-line/40 hover:text-ink',
                  )}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              <label className="block">
                <span className="type-caption text-muted">Income drop (%)</span>
                <input
                  type="number"
                  min="0"
                  max="100"
                  value={stressConfig.incomeDropPct}
                  onChange={e => setStressConfig(prev => ({ ...prev, id: 'custom', label: 'Custom stress', incomeDropPct: Math.max(0, Number(e.target.value) || 0) }))}
                  className="mt-1 h-9 w-full rounded-[var(--radius-md)] border border-line-strong bg-inset px-2.5 text-sm text-ink tabular-nums"
                />
              </label>
              <label className="block">
                <span className="type-caption text-muted">Income delay (days)</span>
                <input
                  type="number"
                  min="0"
                  max="90"
                  value={stressConfig.incomeDelayDays}
                  onChange={e => setStressConfig(prev => ({ ...prev, id: 'custom', label: 'Custom stress', incomeDelayDays: Math.max(0, Number(e.target.value) || 0) }))}
                  className="mt-1 h-9 w-full rounded-[var(--radius-md)] border border-line-strong bg-inset px-2.5 text-sm text-ink tabular-nums"
                />
              </label>
              <label className="block">
                <span className="type-caption text-muted">Repair shock ({mainCurrency})</span>
                <input
                  type="number"
                  min="0"
                  step="100"
                  value={stressConfig.unexpectedRepairAmount}
                  onChange={e => setStressConfig(prev => ({ ...prev, id: 'custom', label: 'Custom stress', unexpectedRepairAmount: Math.max(0, Number(e.target.value) || 0) }))}
                  className="mt-1 h-9 w-full rounded-[var(--radius-md)] border border-line-strong bg-inset px-2.5 text-sm text-ink tabular-nums"
                />
              </label>
              <label className="block">
                <span className="type-caption text-muted">Allowance surge (%)</span>
                <input
                  type="number"
                  min="0"
                  step="5"
                  value={stressConfig.allowanceOverrunPct}
                  onChange={e => setStressConfig(prev => ({ ...prev, id: 'custom', label: 'Custom stress', allowanceOverrunPct: Math.max(0, Number(e.target.value) || 0) }))}
                  className="mt-1 h-9 w-full rounded-[var(--radius-md)] border border-line-strong bg-inset px-2.5 text-sm text-ink tabular-nums"
                />
              </label>
              <label className="block">
                <span className="type-caption text-muted">Rate cost / mo</span>
                <input
                  type="number"
                  min="0"
                  step="25"
                  value={stressConfig.extraMonthlyDebtCost}
                  onChange={e => setStressConfig(prev => ({ ...prev, id: 'custom', label: 'Custom stress', extraMonthlyDebtCost: Math.max(0, Number(e.target.value) || 0) }))}
                  className="mt-1 h-9 w-full rounded-[var(--radius-md)] border border-line-strong bg-inset px-2.5 text-sm text-ink tabular-nums"
                />
              </label>
              <label className="block">
                <span className="type-caption text-muted">FX shock (%)</span>
                <input
                  type="number"
                  step="5"
                  value={stressConfig.fxShockPct}
                  onChange={e => setStressConfig(prev => ({ ...prev, id: 'custom', label: 'Custom stress', fxShockPct: Number(e.target.value) || 0 }))}
                  className="mt-1 h-9 w-full rounded-[var(--radius-md)] border border-line-strong bg-inset px-2.5 text-sm text-ink tabular-nums"
                />
              </label>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-4">
              <Select
                className="w-56"
                label="Shock paying account"
                value={stressPayingAccountId}
                onChange={v => setStressPayingAccountId(String(v))}
                options={selectedAccounts.filter(isForecastCashAccount).map(a => ({ id: a.id, label: a.name }))}
              />
              <Switch
                isSelected={stressConfig.excludeConditionalIncome}
                onChange={v => setStressConfig(prev => ({ ...prev, excludeConditionalIncome: v }))}
              >
                Exclude conditional inflows
              </Switch>
            </div>

            {/* Aggregate Stress KPI Strip */}
            <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-line pt-4 sm:grid-cols-4">
              <div className="rounded-[var(--radius-md)] bg-inset/50 px-3 py-2.5">
                <dt className="type-caption text-muted">Stressed lowest cash</dt>
                <dd className={cn('type-figure-row', (stressResult.stressedLowest?.value ?? 0) < 0 ? 'text-money-out' : 'text-ink')}>
                  {stressResult.stressedLowest ? <Amount value={stressResult.stressedLowest.value} currency={mainCurrency} /> : '—'}
                  {stressResult.stressedLowest && <span className="type-caption block text-muted">{shortDay(stressResult.stressedLowest.date)}</span>}
                </dd>
              </div>
              <div className="rounded-[var(--radius-md)] bg-inset/50 px-3 py-2.5">
                <dt className="type-caption text-muted">Stressed closing delta</dt>
                <dd className={cn('type-figure-row', stressResult.closingDelta < 0 ? 'text-money-out' : 'text-money-in')}>
                  <Amount value={stressResult.closingDelta} currency={mainCurrency} tone="flow" />
                </dd>
              </div>
              <div className="rounded-[var(--radius-md)] bg-inset/50 px-3 py-2.5">
                <dt className="type-caption text-muted">Cash runway</dt>
                <dd className="type-figure-row text-ink">
                  {stressResult.aggregateRunwayDays === null ? 'Full horizon' : `${stressResult.aggregateRunwayDays} days`}
                </dd>
              </div>
              <div className="rounded-[var(--radius-md)] bg-inset/50 px-3 py-2.5">
                <dt className="type-caption text-muted">Recovery after dip</dt>
                <dd className="type-figure-row text-ink">
                  {stressResult.aggregateRunwayDays === null
                    ? 'No deficit'
                    : stressResult.aggregateRecoveryDate
                      ? shortDay(stressResult.aggregateRecoveryDate)
                      : 'Not recovered'}
                </dd>
              </div>
            </dl>
          </section>

          {/* Per-Account Stress Breakdown */}
          <section aria-label="Account stress impacts" className="surface-card rounded-[var(--radius-xl)] p-5 max-md:p-4">
            <h3 className="type-card-title text-ink">Account-level stress sensitivity</h3>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[640px] border-collapse text-left">
                <thead>
                  <tr className="type-label border-b border-line text-muted">
                    <th scope="col" className="py-2 pr-3 font-semibold">Account</th>
                    <th scope="col" className="px-2 py-2 text-right font-semibold">Baseline low</th>
                    <th scope="col" className="px-2 py-2 text-right font-semibold">Stressed low</th>
                    <th scope="col" className="px-2 py-2 text-right font-semibold">First breach</th>
                    <th scope="col" className="px-2 py-2 text-right font-semibold">Runway</th>
                    <th scope="col" className="px-2 py-2 text-right font-semibold">Recovery</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {stressResult.accountImpacts.map(row => (
                    <tr key={row.accountId}>
                      <td className="py-2.5 pr-3 type-body-strong text-ink">{row.accountName}</td>
                      <td className="type-figure-row px-2 py-2.5 text-right text-muted"><Amount value={row.baselineMin} currency={mainCurrency} /></td>
                      <td className={cn('type-figure-row px-2 py-2.5 text-right', row.stressedMin < 0 ? 'text-money-out font-semibold' : 'text-ink')}>
                        <Amount value={row.stressedMin} currency={mainCurrency} />
                      </td>
                      <td className="type-caption px-2 py-2.5 text-right text-ink">
                        {row.firstZeroBreachDate ? shortDay(row.firstZeroBreachDate) : row.firstCushionBreachDate ? `Buffer ${shortDay(row.firstCushionBreachDate)}` : 'Solvent'}
                      </td>
                      <td className="type-caption px-2 py-2.5 text-right text-ink">
                        {row.runwayDays === null ? 'Full' : `${row.runwayDays}d`}
                      </td>
                      <td className="type-caption px-2 py-2.5 text-right text-muted">
                        {row.firstZeroBreachDate ? (row.recoveryDate ? shortDay(row.recoveryDate) : 'Unrecovered') : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {stressResult.unknowns.length > 0 && (
              <ul className="mt-3 space-y-1 border-t border-line pt-3">
                {stressResult.unknowns.map(msg => (
                  <li key={msg} className="type-caption text-attention-text">• {msg}</li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {/* Selective Scenario Apply Preview & Conflict Resolution Dialog (P5-05, A73) */}
      {applyOpen && activeScenario && applyPreview && (
        <Dialog
          isOpen
          onClose={() => setApplyOpen(false)}
          title={`Apply changes from "${activeScenario.name}"`}
        >
          <div className="space-y-4">
            <p className="type-caption text-muted">
              Only checked planned items or recurring series are updated. Ledger transactions are never created or altered.
            </p>
            {applyPreview.baselineStale && (
              <div className="rounded-[var(--radius-md)] border border-attention-text/30 bg-amber-soft/35 p-3">
                <p className="type-caption font-semibold text-attention-text">
                  Baseline commitments changed since this scenario was authored ({applyPreview.scenarioBaselineRevision} vs {applyPreview.currentBaselineRevision}). Review conflicts carefully before applying.
                </p>
              </div>
            )}
            <ul className="divide-y divide-line">
              {applyPreview.items.map(item => {
                const isChecked = selectedApplyIds.has(item.changeId);
                const isConflictAllowed = allowConflictIds.has(item.changeId);
                return (
                  <li key={item.changeId} className="py-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <label className="flex cursor-pointer items-start gap-2.5">
                        <input
                          type="checkbox"
                          disabled={!item.canApply}
                          checked={isChecked}
                          onChange={e => {
                            const next = new Set(selectedApplyIds);
                            if (e.target.checked) next.add(item.changeId);
                            else next.delete(item.changeId);
                            setSelectedApplyIds(next);
                          }}
                          className="mt-1"
                        />
                        <span>
                          <span className="type-body-strong block text-ink">{item.label}</span>
                          <span className="type-caption block text-muted">{item.actionSummary}</span>
                        </span>
                      </label>
                      {item.hasConflict && (
                        <Badge tone="attention">{item.conflictReason}</Badge>
                      )}
                    </div>
                    {item.canApply && item.hasConflict && isChecked && (
                      <label className="mt-1.5 ml-6 flex cursor-pointer items-center gap-2 type-caption text-attention-text">
                        <input
                          type="checkbox"
                          checked={isConflictAllowed}
                          onChange={e => {
                            const next = new Set(allowConflictIds);
                            if (e.target.checked) next.add(item.changeId);
                            else next.delete(item.changeId);
                            setAllowConflictIds(next);
                          }}
                        />
                        Confirm overwrite despite baseline conflict
                      </label>
                    )}
                  </li>
                );
              })}
            </ul>
            <div className="flex justify-end gap-2 border-t border-line pt-3">
              <Button variant="ghost" onPress={() => setApplyOpen(false)}>Cancel</Button>
              <Button variant="primary" onPress={confirmApplySelected}>Apply selected</Button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
};

export default ScenarioStudioPanel;
