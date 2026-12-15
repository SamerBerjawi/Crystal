import React, { useMemo } from 'react';
import { toast } from 'sonner';
import type {
  Account,
  Category,
  Currency,
  ForecastSnapshot,
  ForecastSnapshotCadence,
  ForecastSnapshotConfig,
  RecurringTransaction,
  RecurringTransactionOverride,
  Transaction,
} from '../types';
import { getMainCurrency, round2 } from '../utils';
import type { Assumptions, Projection } from '../utils/forecastModel';
import {
  DEFAULT_SNAPSHOT_CONFIG,
  analyzeSnapshotAccuracy,
  appendForecastSnapshot,
  buildForecastStructuredExport,
  createForecastSnapshot,
  deleteForecastSnapshot,
  exportForecastToCsv,
  pruneForecastSnapshots,
} from '../utils/forecastSnapshots';
import { Button } from './ui/Actions';
import { Badge } from './ui/Display';
import { Amount } from './ui/Money';
import { Select } from './ui/Pickers';

interface ForecastSnapshotsPanelProps {
  projection: Projection;
  accounts: readonly Account[];
  scopeAccounts: readonly Account[];
  transactions: readonly Transaction[];
  recurringTransactions: readonly RecurringTransaction[];
  overrides: readonly RecurringTransactionOverride[];
  expenseCategories?: readonly Category[];
  scenarioId: string;
  scenarioName: string;
  isScenarioOverlay: boolean;
  modeLabel: string;
  assumptions: Assumptions;
  baselineRevision: string;
  conversionRates?: Record<string, number>;
  today: Date;
  targetEndDate: Date;
  snapshots: readonly ForecastSnapshot[];
  config?: ForecastSnapshotConfig;
  onUpdateSnapshots: (next: ForecastSnapshot[], nextConfig?: ForecastSnapshotConfig) => void;
}

const CARD = 'surface-card rounded-[var(--radius-xl)] p-5 max-md:p-4';

function downloadTextFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Forecast Snapshots, Accuracy Backtesting, and Private Structured Export (`P7-03`, `P7-04`, `P7-05`).
 */
export const ForecastSnapshotsPanel: React.FC<ForecastSnapshotsPanelProps> = ({
  projection,
  accounts,
  scopeAccounts,
  transactions,
  recurringTransactions,
  overrides,
  expenseCategories,
  scenarioId,
  scenarioName,
  isScenarioOverlay,
  modeLabel,
  assumptions,
  baselineRevision,
  conversionRates,
  today,
  targetEndDate,
  snapshots,
  config = DEFAULT_SNAPSHOT_CONFIG,
  onUpdateSnapshots,
}) => {
  const currency = getMainCurrency() as Currency;
  const effectiveConfig: ForecastSnapshotConfig = {
    cadence: config.cadence ?? 'off',
    maxRetained: config.maxRetained ?? 24,
    lastAutoSnapshotDate: config.lastAutoSnapshotDate,
  };

  const accuracyReports = useMemo(
    () =>
      snapshots.map(s =>
        analyzeSnapshotAccuracy(s, {
          accounts,
          transactions,
          recurringTransactions,
          expenseCategories,
          currentRates: conversionRates,
          today,
        }),
      ),
    [snapshots, accounts, transactions, recurringTransactions, expenseCategories, conversionRates, today],
  );

  const evaluatedReports = accuracyReports.filter(r => r.coverageStatus === 'evaluated');
  const avgAbsError = evaluatedReports.length
    ? round2(evaluatedReports.reduce((s, r) => s + (r.absoluteError ?? 0), 0) / evaluatedReports.length)
    : null;
  const avgSignedBias = evaluatedReports.length
    ? round2(evaluatedReports.reduce((s, r) => s + (r.signedBias ?? 0), 0) / evaluatedReports.length)
    : null;

  const exportRows = useMemo(
    () =>
      buildForecastStructuredExport({
        projection,
        scenarioName,
        isScenarioOverlay,
        accounts,
        transactions,
        recurringTransactions,
        overrides,
        conversionRates,
        currency,
        today,
      }),
    [projection, scenarioName, isScenarioOverlay, accounts, transactions, recurringTransactions, overrides, conversionRates, currency, today],
  );

  const exportCounts = useMemo(() => {
    let actual = 0;
    let committed = 0;
    let estimate = 0;
    let scenario = 0;
    for (const r of exportRows) {
      if (r.rowKind === 'actual') actual += 1;
      else if (r.rowKind === 'committed') committed += 1;
      else if (r.rowKind === 'estimate') estimate += 1;
      else scenario += 1;
    }
    return { actual, committed, estimate, scenario };
  }, [exportRows]);

  const handleCaptureNow = () => {
    const snap = createForecastSnapshot({
      projection,
      scopeAccounts,
      recurringTransactions,
      scenarioId,
      scenarioName,
      modeLabel,
      assumptions,
      baselineRevision,
      conversionRates,
      today,
      targetEndDate,
      sourceType: 'explicit',
    });
    const next = appendForecastSnapshot(snapshots, snap, effectiveConfig.maxRetained);
    onUpdateSnapshots(next, effectiveConfig);
    toast.success(`Captured immutable forecast snapshot as of ${snap.asOfDate}.`);
  };

  const handleCadenceChange = (cadence: string) => {
    const nextCfg: ForecastSnapshotConfig = {
      ...effectiveConfig,
      cadence: (cadence === 'weekly' || cadence === 'monthly' ? cadence : 'off') as ForecastSnapshotCadence,
    };
    onUpdateSnapshots([...snapshots], nextCfg);
  };

  const handleRetentionChange = (val: string) => {
    const cap = Math.min(100, Math.max(1, Number(val) || 24));
    const nextCfg: ForecastSnapshotConfig = { ...effectiveConfig, maxRetained: cap };
    onUpdateSnapshots(pruneForecastSnapshots(snapshots, cap), nextCfg);
  };

  const handleDeleteSnapshot = (id: string) => {
    onUpdateSnapshots(deleteForecastSnapshot(snapshots, id), effectiveConfig);
    toast.success('Deleted snapshot.');
  };

  const handleExportCsv = () => {
    const csv = exportForecastToCsv(exportRows);
    downloadTextFile(`crystal-forecast-${scenarioId}-${new Date().toISOString().slice(0, 10)}.csv`, csv, 'text/csv;charset=utf-8');
    toast.success(`Exported ${exportRows.length} structured forecast & actual rows (CSV).`);
  };

  const handleExportJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      currency,
      scenarioId,
      scenarioName,
      scopeAccountIds: scopeAccounts.map(a => a.id),
      baselineRevision,
      note: 'Private Crystal export. Actual rows are ledger history; projected rows are immutable estimates/commitments and never post transactions.',
      rows: exportRows,
    };
    downloadTextFile(
      `crystal-forecast-${scenarioId}-${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify(payload, null, 2),
      'application/json',
    );
    toast.success(`Exported ${exportRows.length} structured forecast & actual rows (JSON).`);
  };

  return (
    <div className="space-y-6">
      {/* P7-03: Immutable Snapshots & Retention */}
      <section className={CARD} aria-label="Forecast snapshots">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="type-card-title text-ink">Forecast snapshots</h2>
              <Badge tone="neutral">{snapshots.length} saved</Badge>
            </div>
            <p className="type-caption text-muted">
              Immutable as-of predictions storing scope, scenario, FX rates, and minima without rewriting past records or duplicating full transactions.
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <Select
              className="w-40"
              label="Auto cadence"
              value={effectiveConfig.cadence}
              onChange={handleCadenceChange}
              options={[
                { id: 'off', label: 'Manual only' },
                { id: 'weekly', label: 'Weekly (in-app)' },
                { id: 'monthly', label: 'Monthly (in-app)' },
              ]}
            />
            <Select
              className="w-36"
              label="Retention cap"
              value={String(effectiveConfig.maxRetained)}
              onChange={handleRetentionChange}
              options={[
                { id: '12', label: 'Keep 12' },
                { id: '24', label: 'Keep 24' },
                { id: '50', label: 'Keep 50' },
              ]}
            />
            <Button variant="primary" size="sm" icon="add-01" onPress={handleCaptureNow}>
              Capture snapshot
            </Button>
          </div>
        </div>

        {snapshots.length === 0 ? (
          <div className="mt-4 rounded-[var(--radius-lg)] border border-line/70 bg-inset/30 px-4 py-6 text-center">
            <p className="type-body-strong text-ink">No forecast snapshots captured yet</p>
            <p className="type-caption mt-1 text-muted">
              Capture a snapshot now to lock today&apos;s prediction for future accuracy and bias tracking.
            </p>
          </div>
        ) : (
          <ul className="mt-4 divide-y divide-line">
            {snapshots.map((snap, idx) => {
              const report = accuracyReports[idx];
              return (
                <li key={snap.id} className="space-y-2 py-3 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone="neutral">{snap.asOfDate} → {snap.targetEndDate}</Badge>
                        <Badge tone="blue">{snap.scenarioName}</Badge>
                        <Badge tone="neutral">{snap.modeLabel}</Badge>
                        <Badge tone="neutral">{snap.sourceType === 'scheduled' ? 'Auto' : 'Manual'} · Immutable</Badge>
                        {report.coverageStatus === 'evaluated' && (
                          <Badge tone={report.signedBias !== null && report.signedBias >= 0 ? 'positive' : 'attention'}>
                            Evaluated
                          </Badge>
                        )}
                        {report.coverageStatus === 'pending-horizon' && <Badge tone="neutral">Horizon open</Badge>}
                        {report.coverageStatus === 'incomplete-coverage' && <Badge tone="tomato">Incomplete coverage</Badge>}
                      </div>
                      <p className="type-caption text-muted">
                        Scope: {snap.scopeAccountIds.length} account(s) · Rev {snap.baselineRevision} · Events: {snap.eventCount}
                      </p>
                    </div>
                    <Button size="sm" variant="ghost" onPress={() => handleDeleteSnapshot(snap.id)}>
                      Delete
                    </Button>
                  </div>

                  <dl className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    <div className="rounded-[var(--radius-md)] bg-inset/40 px-3 py-2">
                      <dt className="type-caption text-muted">Predicted closing</dt>
                      <dd className="type-figure-row text-ink"><Amount value={snap.projectedClosingCash} currency={snap.currency} /></dd>
                    </div>
                    <div className="rounded-[var(--radius-md)] bg-inset/40 px-3 py-2">
                      <dt className="type-caption text-muted">Predicted low</dt>
                      <dd className="type-figure-row text-ink"><Amount value={snap.projectedLowestCash} currency={snap.currency} /></dd>
                    </div>
                    <div className="rounded-[var(--radius-md)] bg-inset/40 px-3 py-2">
                      <dt className="type-caption text-muted">Actual at target</dt>
                      <dd className="type-figure-row text-ink">
                        {report.actualClosingCashAtSnapshotFx !== null
                          ? <Amount value={report.actualClosingCashAtSnapshotFx} currency={snap.currency} />
                          : '—'}
                      </dd>
                    </div>
                    <div className="rounded-[var(--radius-md)] bg-inset/40 px-3 py-2">
                      <dt className="type-caption text-muted">Signed bias (Act - Pred)</dt>
                      <dd className="type-figure-row text-ink">
                        {report.signedBias !== null
                          ? <Amount value={report.signedBias} currency={snap.currency} tone="flow" />
                          : 'Pending'}
                      </dd>
                    </div>
                  </dl>

                  {report.coverageStatus !== 'pending-horizon' && (
                    <div className="space-y-1 text-muted">
                      <p className="type-caption">{report.coverageNote}</p>
                      {report.fxAttribution !== null && Math.abs(report.fxAttribution) >= 0.01 && (
                        <p className="type-caption">
                          FX rate attribution: <Amount value={report.fxAttribution} currency={snap.currency} tone="flow" className="type-caption font-semibold" />
                        </p>
                      )}
                      {report.allowanceError !== null && (
                        <p className="type-caption">
                          Estimated allowances variance: <Amount value={report.allowanceError} currency={snap.currency} tone="flow" className="type-caption font-semibold" />
                        </p>
                      )}
                      {report.suggestedRevisions.map((hint, hIdx) => (
                        <p key={hIdx} className="type-caption text-attention-text">
                          Suggestion (advisory only): {hint}
                        </p>
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* P7-04: Aggregate Accuracy Summary */}
      <section className={CARD} aria-label="Forecast accuracy summary">
        <h2 className="type-card-title text-ink">Forecast accuracy &amp; bias analysis</h2>
        <p className="type-caption mb-3 text-muted">
          Evaluated strictly across matching account scopes, snapshot FX rates, and dates reached so far. Manual overrides remain authoritative.
        </p>
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-[var(--radius-md)] bg-inset/40 px-3 py-2.5">
            <dt className="type-caption text-muted">Evaluated snapshots</dt>
            <dd className="type-figure-md text-ink">{evaluatedReports.length}</dd>
          </div>
          <div className="rounded-[var(--radius-md)] bg-inset/40 px-3 py-2.5">
            <dt className="type-caption text-muted">Mean absolute error</dt>
            <dd className="type-figure-md text-ink">
              {avgAbsError !== null ? <Amount value={avgAbsError} currency={currency} /> : '—'}
            </dd>
          </div>
          <div className="rounded-[var(--radius-md)] bg-inset/40 px-3 py-2.5">
            <dt className="type-caption text-muted">Mean signed bias</dt>
            <dd className="type-figure-md text-ink">
              {avgSignedBias !== null ? <Amount value={avgSignedBias} currency={currency} tone="flow" /> : '—'}
            </dd>
          </div>
        </dl>
      </section>

      {/* P7-05: Private Structured Forecast Export */}
      <section className={CARD} aria-label="Structured forecast export">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="type-card-title text-ink">Private structured forecast export</h2>
            <p className="type-caption text-muted">
              Includes scenario, dates, native &amp; converted amounts, FX rates, override locks, and explicit actual vs. estimate vs. committed classification. Never posts ledger entries.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="secondary" icon="download-01" onPress={handleExportCsv}>
              Export CSV
            </Button>
            <Button size="sm" variant="secondary" icon="download-01" onPress={handleExportJson}>
              Export JSON
            </Button>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Badge tone="neutral">Actual rows (30d): {exportCounts.actual}</Badge>
          <Badge tone="positive">Committed rows: {exportCounts.committed}</Badge>
          <Badge tone="attention">Estimated allowance rows: {exportCounts.estimate}</Badge>
          <Badge tone="blue">Scenario rows: {exportCounts.scenario}</Badge>
        </div>
      </section>
    </div>
  );
};
