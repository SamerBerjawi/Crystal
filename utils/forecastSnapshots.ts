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
import { convertCurrency, getMainCurrency, parseLocalDate, round2, safeAdd, safeSubtract, toLocalISOString } from '../utils';
import { asOfAccountBalance, actualAnalyticsTransactions } from './balanceEngine';
import { lowestPoint, type Assumptions, type Projection } from './forecastModel';
import { isSpendingAllowance } from './spendingAllowances';
import { addDays, iso } from './scheduleModel';

export const DEFAULT_SNAPSHOT_CONFIG: ForecastSnapshotConfig = {
  cadence: 'off',
  maxRetained: 24,
};

/**
 * Creates a lightweight, immutable as-of forecast snapshot without duplicating sensitive transaction rows (`P7-03`, `A78`).
 */
export function createForecastSnapshot(params: {
  projection: Projection;
  scopeAccounts: readonly Account[];
  recurringTransactions: readonly RecurringTransaction[];
  scenarioId?: string;
  scenarioName?: string;
  modeLabel: string;
  assumptions: Assumptions;
  baselineRevision: string;
  conversionRates?: Record<string, number>;
  today: Date;
  targetEndDate: Date;
  sourceType: 'explicit' | 'scheduled';
}): ForecastSnapshot {
  const {
    projection,
    scopeAccounts,
    recurringTransactions,
    scenarioId = 'baseline',
    scenarioName = 'Baseline',
    modeLabel,
    assumptions,
    baselineRevision,
    conversionRates = {},
    today,
    targetEndDate,
    sourceType,
  } = params;

  const main = getMainCurrency() as Currency;
  const asOfDate = iso(today);
  const targetIso = iso(targetEndDate);
  const horizonDays = Math.max(
    1,
    Math.round((parseLocalDate(targetIso).getTime() - parseLocalDate(asOfDate).getTime()) / 86400000),
  );

  const allowanceIds = new Set(recurringTransactions.filter(isSpendingAllowance).map(r => r.id));

  let committedInflows = 0;
  let committedOutflows = 0;
  let estimatedAllowancesTotal = 0;
  let goalTransfersTotal = 0;

  for (const ev of projection.events) {
    if (ev.date < asOfDate || ev.date > targetIso) continue;
    if (ev.kind === 'goal') {
      goalTransfersTotal = safeAdd(goalTransfersTotal, Math.abs(ev.amount));
    } else if (ev.occurrence?.sourceId && allowanceIds.has(ev.occurrence.sourceId)) {
      estimatedAllowancesTotal = safeAdd(estimatedAllowancesTotal, Math.abs(ev.amount));
    } else if (ev.amount >= 0) {
      committedInflows = safeAdd(committedInflows, ev.amount);
    } else {
      committedOutflows = safeAdd(committedOutflows, Math.abs(ev.amount));
    }
  }

  const days = projection.days;
  const lastDay = days[days.length - 1];
  const closingCash = round2(lastDay ? (lastDay.cash ?? lastDay.total) : projection.start);
  const low = lowestPoint(days);

  const ratesCopy: Record<string, number> = {};
  for (const [k, v] of Object.entries(conversionRates)) {
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) ratesCopy[k] = v;
  }

  return {
    id: `fcsnap-${asOfDate}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    version: 1,
    createdAt: new Date().toISOString(),
    asOfDate,
    targetEndDate: targetIso,
    horizonDays,
    scopeAccountIds: scopeAccounts.map(a => a.id),
    currency: main,
    scenarioId,
    scenarioName,
    modeLabel,
    assumptions: {
      incomeChange: assumptions.incomeChange,
      excludeConditionalIncome: assumptions.excludeConditionalIncome,
      excludeSpendingAllowances: assumptions.excludeSpendingAllowances,
      allowanceChange: assumptions.allowanceChange,
      marketReturn: assumptions.marketReturn,
      inflation: assumptions.inflation,
      creditedInterestOnly: assumptions.creditedInterestOnly,
    },
    conversionRatesSnapshot: ratesCopy,
    baselineRevision,
    openingCash: round2(projection.start),
    projectedClosingCash: closingCash,
    projectedLowestCash: low ? round2(low.value) : round2(projection.start),
    projectedLowestDate: low ? low.date : asOfDate,
    committedInflows: round2(committedInflows),
    committedOutflows: round2(committedOutflows),
    estimatedAllowancesTotal: round2(estimatedAllowancesTotal),
    goalTransfersTotal: round2(goalTransfersTotal),
    eventCount: projection.events.length,
    sourceType,
    immutable: true,
  };
}

/** Prepends an immutable snapshot and enforces bounded retention without altering prior snapshots (`P7-03`). */
export function appendForecastSnapshot(
  existing: readonly ForecastSnapshot[],
  snapshot: ForecastSnapshot,
  maxRetained = 24,
): ForecastSnapshot[] {
  const cap = Math.min(100, Math.max(1, Math.round(maxRetained)));
  // Never mutate or overwrite an existing snapshot with the same ID
  if (existing.some(s => s.id === snapshot.id)) return [...existing];
  return [snapshot, ...existing].slice(0, cap);
}

export function pruneForecastSnapshots(
  snapshots: readonly ForecastSnapshot[],
  maxRetained: number,
): ForecastSnapshot[] {
  const cap = Math.min(100, Math.max(1, Math.round(maxRetained)));
  return [...snapshots]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, cap);
}

export function deleteForecastSnapshot(
  snapshots: readonly ForecastSnapshot[],
  id: string,
): ForecastSnapshot[] {
  return snapshots.filter(s => s.id !== id);
}

/** Bounded in-app auto-snapshot cadence evaluator (`P7-03`). Never runs when `cadence === 'off'`. */
export function shouldCaptureAutoSnapshot(
  config: ForecastSnapshotConfig | undefined,
  existing: readonly ForecastSnapshot[],
  today: Date,
): boolean {
  const cadence: ForecastSnapshotCadence = config?.cadence ?? 'off';
  if (cadence === 'off') return false;
  const todayStr = iso(today);
  const lastDate = config?.lastAutoSnapshotDate ?? existing.find(s => s.sourceType === 'scheduled')?.asOfDate;
  if (!lastDate) return true;
  if (lastDate >= todayStr) return false;
  const elapsedDays = Math.round(
    (parseLocalDate(todayStr).getTime() - parseLocalDate(lastDate).getTime()) / 86400000,
  );
  return cadence === 'weekly' ? elapsedDays >= 7 : elapsedDays >= 28;
}

export interface SnapshotAccuracyReport {
  snapshotId: string;
  asOfDate: string;
  targetEndDate: string;
  scenarioName: string;
  coverageStatus: 'evaluated' | 'pending-horizon' | 'incomplete-coverage';
  coverageNote: string;
  predictedClosingCash: number;
  actualClosingCashAtSnapshotFx: number | null;
  actualClosingCashAtCurrentFx: number | null;
  signedBias: number | null;
  absoluteError: number | null;
  fxAttribution: number | null;
  estimatedAllowancesTotal: number;
  actualAllowanceCategorySpend: number | null;
  allowanceError: number | null;
  suggestedRevisions: string[];
}

function expandCategoryNames(categories: readonly Category[], roots: readonly string[]): Set<string> {
  const out = new Set(roots.filter(Boolean));
  if (!categories.length || out.size === 0) return out;
  const visit = (nodes: readonly Category[], active: boolean) => {
    for (const c of nodes) {
      const matched = active || out.has(c.name);
      if (matched) out.add(c.name);
      if (c.subCategories?.length) visit(c.subCategories, matched);
    }
  };
  visit(categories, false);
  return out;
}

/**
 * Evaluates a historical prediction against actual balances on the exact same scope and horizon (`P7-04`, `A78`).
 * Never uses future transactions dated after `targetEndDate` and never compares mismatched account scopes.
 */
export function analyzeSnapshotAccuracy(
  snapshot: ForecastSnapshot,
  params: {
    accounts: readonly Account[];
    transactions: readonly Transaction[];
    recurringTransactions?: readonly RecurringTransaction[];
    expenseCategories?: readonly Category[];
    currentRates?: Record<string, number>;
    today: Date;
  },
): SnapshotAccuracyReport {
  const { accounts, transactions, recurringTransactions = [], expenseCategories = [], currentRates = {}, today } = params;
  const todayStr = iso(today);

  if (snapshot.targetEndDate > todayStr) {
    return {
      snapshotId: snapshot.id,
      asOfDate: snapshot.asOfDate,
      targetEndDate: snapshot.targetEndDate,
      scenarioName: snapshot.scenarioName,
      coverageStatus: 'pending-horizon',
      coverageNote: `Target date ${snapshot.targetEndDate} is still ahead (${snapshot.horizonDays}d horizon from ${snapshot.asOfDate}).`,
      predictedClosingCash: snapshot.projectedClosingCash,
      actualClosingCashAtSnapshotFx: null,
      actualClosingCashAtCurrentFx: null,
      signedBias: null,
      absoluteError: null,
      fxAttribution: null,
      estimatedAllowancesTotal: snapshot.estimatedAllowancesTotal,
      actualAllowanceCategorySpend: null,
      allowanceError: null,
      suggestedRevisions: [],
    };
  }

  const byId = new Map(accounts.map(a => [a.id, a]));
  const missingIds = snapshot.scopeAccountIds.filter(id => !byId.has(id));
  if (missingIds.length > 0 || snapshot.scopeAccountIds.length === 0) {
    return {
      snapshotId: snapshot.id,
      asOfDate: snapshot.asOfDate,
      targetEndDate: snapshot.targetEndDate,
      scenarioName: snapshot.scenarioName,
      coverageStatus: 'incomplete-coverage',
      coverageNote: missingIds.length > 0
        ? `${missingIds.length} scoped account(s) were removed since ${snapshot.asOfDate}; avoiding mismatched comparison.`
        : 'Snapshot recorded empty account scope.',
      predictedClosingCash: snapshot.projectedClosingCash,
      actualClosingCashAtSnapshotFx: null,
      actualClosingCashAtCurrentFx: null,
      signedBias: null,
      absoluteError: null,
      fxAttribution: null,
      estimatedAllowancesTotal: snapshot.estimatedAllowancesTotal,
      actualAllowanceCategorySpend: null,
      allowanceError: null,
      suggestedRevisions: [],
    };
  }

  const snapRates = { ...currentRates, ...snapshot.conversionRatesSnapshot };
  let actualAtSnapFx = 0;
  let actualAtCurFx = 0;

  for (const accId of snapshot.scopeAccountIds) {
    const acc = byId.get(accId)!;
    // Note: asOfAccountBalance strips all balance-effective ledger movements strictly AFTER targetEndDate
    const nativeAtTarget = asOfAccountBalance(acc, transactions, snapshot.targetEndDate, currentRates);
    const snapConverted = acc.currency === snapshot.currency
      ? nativeAtTarget
      : convertCurrency(nativeAtTarget, acc.currency, snapshot.currency, snapRates);
    const curConverted = acc.currency === snapshot.currency
      ? nativeAtTarget
      : convertCurrency(nativeAtTarget, acc.currency, snapshot.currency, currentRates);
    actualAtSnapFx = safeAdd(actualAtSnapFx, snapConverted);
    actualAtCurFx = safeAdd(actualAtCurFx, curConverted);
  }

  actualAtSnapFx = round2(actualAtSnapFx);
  actualAtCurFx = round2(actualAtCurFx);

  const signedBias = round2(safeSubtract(actualAtSnapFx, snapshot.projectedClosingCash));
  const absoluteError = round2(Math.abs(signedBias));
  const fxAttribution = round2(safeSubtract(actualAtCurFx, actualAtSnapFx));

  // Optional allowance spend attribution inside `[asOfDate, targetEndDate]` on scoped accounts
  let actualAllowanceCategorySpend: number | null = null;
  let allowanceError: number | null = null;
  const allowanceSeries = recurringTransactions.filter(isSpendingAllowance);
  if (allowanceSeries.length > 0 && snapshot.estimatedAllowancesTotal > 0) {
    const scopeSet = new Set(snapshot.scopeAccountIds);
    const rules = allowanceSeries.map(rt => {
      const roots = (rt.spendingAllowance?.eligibleCategories?.length
        ? rt.spendingAllowance.eligibleCategories
        : [rt.category]).filter((c): c is string => typeof c === 'string' && c.length > 0);
      const catNames = expandCategoryNames(expenseCategories, roots);
      const allowedAccounts = rt.spendingAllowance?.eligibleAccountIds?.length
        ? new Set(rt.spendingAllowance.eligibleAccountIds.filter(id => scopeSet.has(id)))
        : scopeSet;
      const excludedIds = new Set(rt.spendingAllowance?.excludedTransactionIds ?? []);
      return { catNames, allowedAccounts, excludedIds };
    });

    const analyticsWindow = actualAnalyticsTransactions([...transactions], snapshot.targetEndDate).filter(
      tx =>
        scopeSet.has(tx.accountId) &&
        tx.type === 'expense' &&
        !tx.transferId &&
        !tx.isSplitParent &&
        !tx.isCombinedParent &&
        !tx.isBalanceAdjustment &&
        !tx.isMarketAdjustment &&
        tx.date >= snapshot.asOfDate &&
        tx.date <= snapshot.targetEndDate,
    );

    const matchedIds = new Set<string>();
    let sum = 0;
    for (const tx of analyticsWindow) {
      if (matchedIds.has(tx.id)) continue;
      const matchesAny = rules.some(
        rule =>
          rule.allowedAccounts.has(tx.accountId) &&
          rule.catNames.has(tx.category) &&
          !rule.excludedIds.has(tx.id),
      );
      if (!matchesAny) continue;
      matchedIds.add(tx.id);
      sum = safeAdd(sum, convertCurrency(Math.abs(tx.amount), tx.currency, snapshot.currency, snapRates));
    }
    actualAllowanceCategorySpend = round2(sum);
    allowanceError = round2(safeSubtract(actualAllowanceCategorySpend, snapshot.estimatedAllowancesTotal));
  }

  const suggestedRevisions: string[] = [];
  if (allowanceError !== null && Math.abs(allowanceError) >= 50) {
    suggestedRevisions.push(
      allowanceError > 0
        ? `Actual variable spend exceeded estimated allowances by ${allowanceError.toFixed(2)} ${snapshot.currency}; consider adjusting weekly allowances (manual overrides stay preserved).`
        : `Actual variable spend was ${Math.abs(allowanceError).toFixed(2)} ${snapshot.currency} under allowance estimates; you can optionally trim allowances.`,
    );
  }
  if (Math.abs(signedBias) >= 100) {
    suggestedRevisions.push(
      signedBias < 0
        ? `Closing cash finished ${Math.abs(signedBias).toFixed(2)} ${snapshot.currency} below forecast at fixed FX; review unscheduled expenses or delayed inflows.`
        : `Closing cash finished ${signedBias.toFixed(2)} ${snapshot.currency} above forecast at fixed FX.`,
    );
  }
  if (Math.abs(fxAttribution) >= 10) {
    suggestedRevisions.push(
      `Exchange-rate moves shifted actual balances by ${fxAttribution >= 0 ? '+' : ''}${fxAttribution.toFixed(2)} ${snapshot.currency} separately from cash flow.`,
    );
  }

  return {
    snapshotId: snapshot.id,
    asOfDate: snapshot.asOfDate,
    targetEndDate: snapshot.targetEndDate,
    scenarioName: snapshot.scenarioName,
    coverageStatus: 'evaluated',
    coverageNote: `Verified across ${snapshot.scopeAccountIds.length} identical scope account(s) through ${snapshot.targetEndDate}.`,
    predictedClosingCash: snapshot.projectedClosingCash,
    actualClosingCashAtSnapshotFx: actualAtSnapFx,
    actualClosingCashAtCurrentFx: actualAtCurFx,
    signedBias,
    absoluteError,
    fxAttribution,
    estimatedAllowancesTotal: snapshot.estimatedAllowancesTotal,
    actualAllowanceCategorySpend,
    allowanceError,
    suggestedRevisions,
  };
}

export interface ForecastExportRow {
  rowKind: 'actual' | 'committed' | 'estimate' | 'scenario';
  date: string;
  scenarioName: string;
  accountName: string;
  nativeCurrency: Currency;
  nativeAmount: number;
  conversionRate: number;
  mainCurrency: Currency;
  mainAmount: number;
  sourceType: string;
  overrideStatus: 'source' | 'overridden' | 'manual-lock' | 'suppressed';
  settlementStatus: 'booked' | 'pending' | 'projected' | 'partial';
  description: string;
}

/**
 * Generates private structured export rows distinguishing actual booked ledger rows from
 * committed projections, estimated allowances, and scenario overlays (`P7-05`). Never posts transactions.
 */
export function buildForecastStructuredExport(params: {
  projection: Projection;
  scenarioName?: string;
  isScenarioOverlay?: boolean;
  accounts: readonly Account[];
  transactions: readonly Transaction[];
  recurringTransactions: readonly RecurringTransaction[];
  overrides?: readonly RecurringTransactionOverride[];
  conversionRates?: Record<string, number>;
  currency: Currency;
  today: Date;
  actualLookbackDays?: number;
}): ForecastExportRow[] {
  const {
    projection,
    scenarioName = 'Baseline',
    isScenarioOverlay = false,
    accounts,
    transactions,
    recurringTransactions,
    overrides = [],
    conversionRates = {},
    currency,
    today,
    actualLookbackDays = 30,
  } = params;

  const accById = new Map(accounts.map(a => [a.id, a]));
  const allowanceIds = new Set(recurringTransactions.filter(isSpendingAllowance).map(r => r.id));
  const overrideMap = new Map(overrides.map(o => [`${o.recurringTransactionId}|${o.originalDate}`, o]));
  const todayStr = iso(today);
  const actualStart = toLocalISOString(addDays(today, -actualLookbackDays));
  const rows: ForecastExportRow[] = [];

  // 1. Distinct actual ledger rows inside lookback window on projected accounts
  const projectedAccIds = new Set(Object.keys(projection.startByAccount));
  for (const tx of actualAnalyticsTransactions([...transactions], todayStr)) {
    if (!projectedAccIds.has(tx.accountId)) continue;
    const d = tx.date.slice(0, 10);
    if (d < actualStart || d > todayStr) continue;
    const acc = accById.get(tx.accountId);
    const rate = tx.currency === currency ? 1 : (conversionRates[tx.currency] ?? 1);
    rows.push({
      rowKind: 'actual',
      date: d,
      scenarioName,
      accountName: acc?.name ?? tx.accountId,
      nativeCurrency: tx.currency,
      nativeAmount: round2(tx.amount),
      conversionRate: rate,
      mainCurrency: currency,
      mainAmount: round2(convertCurrency(tx.amount, tx.currency, currency, conversionRates)),
      sourceType: 'ledger',
      overrideStatus: 'source',
      settlementStatus: tx.isPending ? 'pending' : 'booked',
      description: tx.description,
    });
  }

  // 2. Projected events (explicitly classified committed vs estimate vs scenario)
  for (const ev of projection.events) {
    const occ = ev.occurrence;
    const isAllowance = !!((occ?.series && isSpendingAllowance(occ.series)) || (occ?.sourceId && allowanceIds.has(occ.sourceId)));
    const ov = occ?.override ?? (occ?.sourceId && occ?.originalDate ? overrideMap.get(`${occ.sourceId}|${occ.originalDate}`) : undefined);
    const overrideStatus: ForecastExportRow['overrideStatus'] = ov
      ? (ov.suppressed || ov.isSkipped ? 'suppressed' : ov.manualResolution ? 'manual-lock' : 'overridden')
      : 'source';

    const rowKind: ForecastExportRow['rowKind'] = isScenarioOverlay
      ? 'scenario'
      : isAllowance
        ? 'estimate'
        : 'committed';

    const firstLeg = ev.legs[0];
    const acc = firstLeg?.accountId ? accById.get(firstLeg.accountId) : undefined;
    const nativeCurrency = (ev.native?.currency ?? acc?.currency ?? currency) as Currency;
    const rate = ev.fx?.[0]?.rate ?? (nativeCurrency === currency ? 1 : (conversionRates[nativeCurrency] ?? 1));
    const nativeAmount = ev.native ? round2(ev.native.amount) : round2(ev.amount);

    rows.push({
      rowKind,
      date: ev.date,
      scenarioName,
      accountName: acc?.name ?? (firstLeg?.accountId ?? 'Forecast'),
      nativeCurrency,
      nativeAmount,
      conversionRate: rate,
      mainCurrency: currency,
      mainAmount: round2(ev.amount),
      sourceType: ev.kind,
      overrideStatus,
      settlementStatus: occ?.status === 'paid' ? 'booked' : (ev.ledgerTransactionIds?.length ? 'partial' : 'projected'),
      description: ev.description,
    });
  }

  return rows.sort((a, b) => a.date.localeCompare(b.date) || a.rowKind.localeCompare(b.rowKind));
}

function escapeCsvCell(val: string | number): string {
  const s = String(val);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function exportForecastToCsv(rows: readonly ForecastExportRow[]): string {
  const header = [
    'rowKind',
    'date',
    'scenarioName',
    'accountName',
    'nativeCurrency',
    'nativeAmount',
    'conversionRate',
    'mainCurrency',
    'mainAmount',
    'sourceType',
    'overrideStatus',
    'settlementStatus',
    'description',
  ].join(',');
  const body = rows.map(r =>
    [
      r.rowKind,
      r.date,
      r.scenarioName,
      r.accountName,
      r.nativeCurrency,
      r.nativeAmount.toFixed(2),
      r.conversionRate,
      r.mainCurrency,
      r.mainAmount.toFixed(2),
      r.sourceType,
      r.overrideStatus,
      r.settlementStatus,
      r.description,
    ]
      .map(escapeCsvCell)
      .join(','),
  );
  return [header, ...body].join('\n');
}
