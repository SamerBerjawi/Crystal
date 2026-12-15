import type { Account, Currency, RecurringTransaction, RecurringTransactionOverride } from '../types';
import { convertCurrency, getMainCurrency, parseLocalDate, round2, safeAdd } from '../utils';
import {
  blockedContractualMoves,
  forecastRateGaps,
  hasUnassignedForecastMovements,
  horizonSummary,
  isForecastCashAccount,
  type Projection,
} from './forecastModel';
import { scheduledIncomeDetails } from './scheduleModel';
import type { ForecastAllowanceCoverage } from './spendingIntelligence';

export interface AccountLiquidityRow {
  accountId: string;
  accountName: string;
  accountType: Account['type'];
  currency: Currency;
  isCashAccount: boolean;
  openingCash: number;
  closingCash: number;
  lowestCash: number;
  lowestDate: string;
  reservedCash: number;
  perAccountFloor: number;
  discretionaryLowest: number;
  belowZero: boolean;
  belowFloor: boolean;
  availableCredit: number;
}

export interface AccountLiquiditySummary {
  rows: AccountLiquidityRow[];
  aggregateOpeningCash: number;
  aggregateClosingCash: number;
  aggregateLowestCash: number;
  aggregateLowestDate: string;
  totalReserved: number;
  totalAvailableCredit: number;
  negativeAccountCount: number;
  floorBreachAccountCount: number;
  /** True when aggregate cash stays positive while at least one cash account drops below zero (A46). */
  hasAccountDeficitDespiteAggregateSurplus: boolean;
  hasIntradayRisk: boolean;
  intradayRisk?: { date: string; value: number };
  coverageBlocked: boolean;
  coverageBlockReasons: string[];
}

export function computeAccountLiquidity(params: {
  projection: Projection;
  accounts: readonly Account[];
  globalCushion?: number;
  perAccountFloors?: Record<string, number>;
  rates?: Record<string, number>;
  convert?: (amount: number, currency: Currency) => number;
}): AccountLiquiditySummary {
  const { projection, accounts, globalCushion = 0, perAccountFloors = {}, rates, convert } = params;
  const conv = convert ?? ((amount: number, currency: Currency) => convertCurrency(amount, currency, getMainCurrency()));
  const summary = horizonSummary(projection, globalCushion);
  const reserveByAcc = new Map<string, number>();
  for (const r of projection.reserveSummary?.byAccount ?? []) {
    reserveByAcc.set(r.accountId, r.allocated);
  }

  const rows: AccountLiquidityRow[] = [];
  let totalAvailableCredit = 0;

  for (const account of accounts) {
    if (account.status === 'closed') continue;
    const isCard = account.type === 'Credit Card';
    const availCredit = isCard && (account.creditLimit ?? 0) > 0
      ? round2(conv(Math.max(0, (account.creditLimit ?? 0) - Math.abs(Math.min(0, account.balance))), account.currency))
      : 0;
    if (availCredit > 0) totalAvailableCredit = round2(safeAdd(totalAvailableCredit, availCredit));

    const cashAcc = isForecastCashAccount(account);
    const openingCash = round2(projection.startByAccount[account.id] ?? conv(account.balance, account.currency));
    const lastDay = projection.days[projection.days.length - 1];
    const closingCash = round2(lastDay ? (lastDay.byAccount[account.id] ?? openingCash) : openingCash);

    let lowestCash = openingCash;
    let lowestDate = projection.days[0]?.date ?? '';
    for (const day of projection.days) {
      const bal = day.byAccount[account.id];
      if (bal === undefined) continue;
      if (bal < lowestCash) {
        lowestCash = round2(bal);
        lowestDate = day.date;
      }
    }

    const reservedCash = round2(reserveByAcc.get(account.id) ?? 0);
    const perAccountFloor = Math.max(0, round2(perAccountFloors[account.id] ?? 0));
    const discretionaryLowest = round2(safeAdd(lowestCash, -reservedCash));
    const belowZero = cashAcc && lowestCash < -0.005;
    const belowFloor = cashAcc && discretionaryLowest + 0.005 < perAccountFloor;

    rows.push({
      accountId: account.id,
      accountName: account.name,
      accountType: account.type,
      currency: account.currency,
      isCashAccount: cashAcc,
      openingCash,
      closingCash,
      lowestCash,
      lowestDate,
      reservedCash,
      perAccountFloor,
      discretionaryLowest,
      belowZero,
      belowFloor,
      availableCredit: availCredit,
    });
  }

  const cashRows = rows.filter(r => r.isCashAccount);
  const negativeAccountCount = cashRows.filter(r => r.belowZero).length;
  const floorBreachAccountCount = cashRows.filter(r => r.belowFloor).length;
  const aggregateOpeningCash = round2(cashRows.reduce((s, r) => safeAdd(s, r.openingCash), 0));
  const aggregateClosingCash = round2(cashRows.reduce((s, r) => safeAdd(s, r.closingCash), 0));
  const aggregateLowestCash = round2(summary.lowest?.value ?? aggregateOpeningCash);
  const aggregateLowestDate = summary.lowest?.date ?? projection.days[0]?.date ?? '';

  const rateGaps = forecastRateGaps(projection, [...accounts], rates);
  const coverageBlockReasons: string[] = [];
  if (rateGaps.length) coverageBlockReasons.push(`Missing FX rates: ${rateGaps.join(', ')}`);
  if (projection.missingCommitmentAccountIds?.length) coverageBlockReasons.push('Unavailable funding account on open commitments');
  if (hasUnassignedForecastMovements(projection)) coverageBlockReasons.push('Unassigned scheduled movements exist');

  return {
    rows,
    aggregateOpeningCash,
    aggregateClosingCash,
    aggregateLowestCash,
    aggregateLowestDate,
    totalReserved: round2(projection.reservedCash ?? 0),
    totalAvailableCredit,
    negativeAccountCount,
    floorBreachAccountCount,
    hasAccountDeficitDespiteAggregateSurplus: negativeAccountCount > 0 && aggregateLowestCash > 0.005,
    hasIntradayRisk: !!summary.possibleIntradayLow,
    intradayRisk: summary.possibleIntradayLow ?? undefined,
    coverageBlocked: coverageBlockReasons.length > 0,
    coverageBlockReasons,
  };
}

export interface SafePurchaseResult {
  safeToSpend: number | null;
  payingAccountId: string;
  payingAccountName: string;
  purchaseDate: string;
  bottleneckDate?: string;
  bottleneckAccountBalance?: number;
  bottleneckAggregateCash?: number;
  blockedReason?: string;
  intradayWarning?: string;
  availableCreditExcluded: number;
}

/**
 * Solves exact maximum extra dated cash debit on `payingAccountId` on `purchaseDate` across ALL
 * subsequent days in `projection.days` without breaching per-account reserve/floor or global cushion (P5-03, A70).
 * Never emits a positive number when coverage is incomplete (A40/A41).
 */
export function solveMaxSafePurchase(params: {
  projection: Projection;
  liquidity: AccountLiquiditySummary;
  payingAccountId: string;
  purchaseDate: string;
  globalCushion?: number;
}): SafePurchaseResult {
  const { projection, liquidity, payingAccountId, purchaseDate, globalCushion = 0 } = params;
  const row = liquidity.rows.find(r => r.accountId === payingAccountId);
  const accountName = row?.accountName ?? 'Selected account';

  if (liquidity.coverageBlocked) {
    return {
      safeToSpend: null,
      payingAccountId,
      payingAccountName: accountName,
      purchaseDate,
      blockedReason: liquidity.coverageBlockReasons.join('. '),
      availableCreditExcluded: liquidity.totalAvailableCredit,
    };
  }
  if (!row || !row.isCashAccount) {
    return {
      safeToSpend: null,
      payingAccountId,
      payingAccountName: accountName,
      purchaseDate,
      blockedReason: `${accountName} is not an open liquid cash account.`,
      availableCreditExcluded: liquidity.totalAvailableCredit,
    };
  }
  if (projection.days.length === 0) {
    return {
      safeToSpend: null,
      payingAccountId,
      payingAccountName: accountName,
      purchaseDate,
      blockedReason: 'No forecast horizon days available.',
      availableCreditExcluded: liquidity.totalAvailableCredit,
    };
  }

  const cushion = Math.max(0, round2(globalCushion));
  const accountFloor = round2(safeAdd(row.perAccountFloor, row.reservedCash));
  const afterPurchaseDays = projection.days.filter(d => d.date >= purchaseDate);
  const checkDays = afterPurchaseDays.length > 0 ? afterPurchaseDays : [projection.days[projection.days.length - 1]];

  // Find tightest account headroom & tightest aggregate discretionary headroom on or after purchaseDate.
  let minAccountHeadroom = Infinity;
  let minAccDay = checkDays[0];
  let minAggregateHeadroom = Infinity;
  let minAggDay = checkDays[0];

  for (const day of checkDays) {
    const accBal = day.byAccount[payingAccountId] ?? row.openingCash;
    const accHeadroom = round2(accBal - accountFloor);
    if (accHeadroom < minAccountHeadroom) {
      minAccountHeadroom = accHeadroom;
      minAccDay = day;
    }

    const dayCash = day.cash ?? day.total;
    const dayReserved = day.reservedCash ?? liquidity.totalReserved;
    const aggHeadroom = round2(dayCash - dayReserved - cushion);
    if (aggHeadroom < minAggregateHeadroom) {
      minAggregateHeadroom = aggHeadroom;
      minAggDay = day;
    }
  }

  const rawMax = round2(Math.max(0, Math.min(minAccountHeadroom, minAggregateHeadroom)));
  const accountIsBottleneck = minAccountHeadroom <= minAggregateHeadroom;
  const bottleneckDay = accountIsBottleneck ? minAccDay : minAggDay;

  return {
    safeToSpend: rawMax,
    payingAccountId,
    payingAccountName: accountName,
    purchaseDate,
    bottleneckDate: bottleneckDay.date,
    bottleneckAccountBalance: round2((bottleneckDay.byAccount[payingAccountId] ?? row.openingCash) - rawMax),
    bottleneckAggregateCash: round2((bottleneckDay.cash ?? bottleneckDay.total) - rawMax),
    intradayWarning: liquidity.hasIntradayRisk && liquidity.intradayRisk
      ? `Same-day outflows before inflows on ${liquidity.intradayRisk.date} could temporarily reduce cash to ${liquidity.intradayRisk.value.toFixed(2)}.`
      : undefined,
    availableCreditExcluded: liquidity.totalAvailableCredit,
  };
}

export interface PaydayPlanResult {
  scopeAccountIds: string[];
  incomeSeriesId: string | 'all';
  availableIncomeStreams: { id: string; label: string; nextDate?: string }[];
  paydayDate: string;
  untilReason: 'income' | 'monthEnd';
  paydayLabel: string;
  daysUntilPayday: number;
  cashToday: number;
  reservedCash: number;
  plannedOutflows: number;
  remainingAllowances: number;
  globalCushion: number;
  discretionaryBeforePayday: number;
  safeDailyDiscretionary: number;
  conditionalInflows: number;
  conditionalCount: number;
  upcomingOutflows: { date: string; description: string; amount: number; isAllowance: boolean }[];
}

/**
 * Unified payday planning model across Forecast and Home (P5-06). Supports selecting a specific household
 * salary/income stream or all scoped expected inflows, and separates conditional inflows cleanly (A69).
 */
export function computePaydayPlan(params: {
  projection: Projection;
  accounts: readonly Account[];
  today: Date;
  globalCushion?: number;
  incomeSeriesId?: string | 'all';
  liquidity?: AccountLiquiditySummary;
}): PaydayPlanResult {
  const { projection, accounts, today, globalCushion = 0, incomeSeriesId = 'all', liquidity } = params;
  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const scopeIds = accounts.filter(a => a.status !== 'closed' && isForecastCashAccount(a)).map(a => a.id);

  // Discover distinct expected income streams in projection
  const streamMap = new Map<string, { id: string; label: string; nextDate: string }>();
  for (const e of projection.events) {
    if (e.date <= todayStr || e.amount <= 0.005 || e.kind === 'goal') continue;
    if (scheduledIncomeDetails(e.occurrence)?.conditional) continue;
    const key = e.seriesKey || e.key;
    if (!streamMap.has(key)) {
      streamMap.set(key, { id: key, label: e.description, nextDate: e.date });
    }
  }
  const availableIncomeStreams = [...streamMap.values()].sort((a, b) => a.nextDate.localeCompare(b.nextDate));

  const nextReceipt = projection.events.find(e =>
    e.date > todayStr
    && e.amount > 0.005
    && e.kind !== 'goal'
    && !scheduledIncomeDetails(e.occurrence)?.conditional
    && (incomeSeriesId === 'all' || (e.seriesKey || e.key) === incomeSeriesId),
  );

  const monthEndDate = new Date(today.getFullYear(), today.getMonth() + 1, 0);
  const monthEndStr = `${monthEndDate.getFullYear()}-${String(monthEndDate.getMonth() + 1).padStart(2, '0')}-${String(monthEndDate.getDate()).padStart(2, '0')}`;
  const paydayDate = nextReceipt?.date ?? monthEndStr;
  const untilReason: 'income' | 'monthEnd' = nextReceipt ? 'income' : 'monthEnd';

  const cutoffDate = untilReason === 'income'
    ? (() => {
        const d = parseLocalDate(paydayDate);
        d.setDate(d.getDate() - 1);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      })()
    : paydayDate;

  let plannedOutflows = 0;
  let remainingAllowances = 0;
  let conditionalInflows = 0;
  let conditionalCount = 0;
  const upcomingOutflows: PaydayPlanResult['upcomingOutflows'] = [];

  for (const e of projection.events) {
    if (e.date > cutoffDate) continue;
    if (e.amount > 0 && scheduledIncomeDetails(e.occurrence)?.conditional) {
      conditionalInflows = round2(safeAdd(conditionalInflows, e.amount));
      conditionalCount += 1;
      continue;
    }
    if (e.amount < -0.005) {
      const mag = round2(Math.abs(e.amount));
      const isAllowance = !!e.occurrence?.series?.spendingAllowance;
      if (isAllowance) remainingAllowances = round2(safeAdd(remainingAllowances, mag));
      else plannedOutflows = round2(safeAdd(plannedOutflows, mag));
      upcomingOutflows.push({ date: e.date, description: e.description, amount: mag, isAllowance });
    }
  }

  const calDay = (str: string) => {
    const d = parseLocalDate(str);
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;
  };
  const daysUntilPayday = Math.max(1, Math.round(calDay(paydayDate) - calDay(todayStr)));

  const cashToday = round2(liquidity?.aggregateOpeningCash ?? projection.start);
  const reservedCash = round2(liquidity?.totalReserved ?? projection.reservedCash ?? 0);
  const cushion = Math.max(0, round2(globalCushion));
  const discretionaryBeforePayday = round2(
    cashToday - reservedCash - cushion - plannedOutflows - remainingAllowances,
  );
  const safeDailyDiscretionary = round2(Math.max(0, discretionaryBeforePayday) / daysUntilPayday);

  return {
    scopeAccountIds: scopeIds,
    incomeSeriesId,
    availableIncomeStreams,
    paydayDate,
    untilReason,
    paydayLabel: nextReceipt?.description ?? 'End of month',
    daysUntilPayday,
    cashToday,
    reservedCash,
    plannedOutflows,
    remainingAllowances,
    globalCushion: cushion,
    discretionaryBeforePayday,
    safeDailyDiscretionary,
    conditionalInflows,
    conditionalCount,
    upcomingOutflows: upcomingOutflows.sort((a, b) => a.date.localeCompare(b.date)),
  };
}

export interface ForecastHealthIssue {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  category: 'coverage' | 'liquidity' | 'estimates' | 'locks' | 'contracts' | 'sync';
  title: string;
  detail: string;
  actionLabel?: string;
  targetPage?: 'Schedule & Bills' | 'Budget' | 'Accounts' | 'Integrations';
}

export interface ForecastHealthReport {
  status: 'empty' | 'valid-zero' | 'attention' | 'healthy';
  issues: ForecastHealthIssue[];
  overrideCount: number;
  conditionalIncomeTotal: number;
}

/**
 * Deterministic Forecast Health Diagnostics (P5-09). Never invents confidence percentages or
 * auto-creates budgets/allowances (A87); distinguishes empty state from valid zero balances.
 */
export function evaluateForecastHealth(params: {
  projection: Projection;
  liquidity: AccountLiquiditySummary;
  accounts: readonly Account[];
  recurringTransactions: readonly RecurringTransaction[];
  overrides: readonly RecurringTransactionOverride[];
  allowanceCoverage?: ForecastAllowanceCoverage;
  globalCushion?: number;
  today: Date;
}): ForecastHealthReport {
  const { projection, liquidity, accounts, recurringTransactions, overrides, allowanceCoverage, globalCushion = 0, today } = params;
  const openAccounts = accounts.filter(a => a.status !== 'closed');
  if (openAccounts.length === 0) {
    return { status: 'empty', issues: [], overrideCount: 0, conditionalIncomeTotal: 0 };
  }

  const issues: ForecastHealthIssue[] = [];

  for (const reason of liquidity.coverageBlockReasons) {
    issues.push({
      id: `coverage:${reason}`,
      severity: 'critical',
      category: 'coverage',
      title: 'Incomplete forecast coverage',
      detail: reason,
      actionLabel: reason.startsWith('Missing FX') ? 'Check accounts' : 'Review in Calendar',
      targetPage: reason.startsWith('Missing FX') ? 'Accounts' : 'Schedule & Bills',
    });
  }

  if (liquidity.hasAccountDeficitDespiteAggregateSurplus) {
    const negNames = liquidity.rows.filter(r => r.belowZero).map(r => r.accountName).join(', ');
    issues.push({
      id: 'liquidity:account-deficit',
      severity: 'critical',
      category: 'liquidity',
      title: 'Account dips below zero despite household surplus',
      detail: `${negNames} is projected negative while aggregate cash stays positive. Move cash or adjust flexible dates.`,
      actionLabel: 'Open Calendar',
      targetPage: 'Schedule & Bills',
    });
  }

  if ((projection.reserveSummary?.totalOverAllocated ?? 0) > 0.005) {
    issues.push({
      id: 'liquidity:reserve-overallocation',
      severity: 'warning',
      category: 'liquidity',
      title: 'Goal reserves exceed account cash',
      detail: `Virtual reserves exceed available cash by ${projection.reserveSummary!.totalOverAllocated.toFixed(2)}.`,
    });
  }

  if (allowanceCoverage && allowanceCoverage.status !== 'covered') {
    issues.push({
      id: 'estimates:missing-allowances',
      severity: 'warning',
      category: 'estimates',
      title: 'Variable spending stays excluded',
      detail: allowanceCoverage.status === 'no-allowances'
        ? `${allowanceCoverage.historicalCategoryCount} historical variable spending categories have no explicit weekly allowance configured.`
        : 'No explicit weekly spending allowances or history configured.',
      actionLabel: 'Review Budget',
      targetPage: 'Budget',
    });
  }

  const blockedContracts = blockedContractualMoves(projection, globalCushion);
  if (blockedContracts.length > 0) {
    issues.push({
      id: 'contracts:fixed-dip',
      severity: 'warning',
      category: 'contracts',
      title: 'Contractual or fixed-date payments fall in dip window',
      detail: `${blockedContracts.length} contractual or fixed-date obligation(s) (${blockedContracts.slice(0, 2).map(b => b.description).join(', ')}) cannot be auto-deferred.`,
    });
  }

  const conditionalIncomeTotal = round2(
    projection.events
      .filter(e => e.amount > 0 && scheduledIncomeDetails(e.occurrence)?.conditional)
      .reduce((s, e) => safeAdd(s, e.amount), 0),
  );
  if (conditionalIncomeTotal > 0.005) {
    issues.push({
      id: 'contracts:conditional-income',
      severity: 'info',
      category: 'contracts',
      title: 'Projection includes conditional income',
      detail: `${conditionalIncomeTotal.toFixed(2)} in inflows is tagged conditional. Switch to Conservative assumptions or Exclude conditional income to test resilience.`,
    });
  }

  if ((projection.pendingLedger?.length ?? 0) > 0) {
    issues.push({
      id: 'sync:pending',
      severity: 'info',
      category: 'sync',
      title: `${projection.pendingLedger!.length} pending bank authorization(s)`,
      detail: 'Pending authorizations appear as separate evidence outside cash until booked.',
    });
  }

  const staleThresholdMs = 14 * 86400000;
  const staleAccounts = openAccounts.filter(a => a.balanceSource === 'enable_banking' && a.balanceLastSyncedAt && (today.getTime() - new Date(a.balanceLastSyncedAt).getTime()) > staleThresholdMs);
  if (staleAccounts.length > 0) {
    issues.push({
      id: 'sync:stale-bank',
      severity: 'warning',
      category: 'sync',
      title: 'Stale synced account balances',
      detail: `${staleAccounts.map(a => a.name).join(', ')} has not synced in over 14 days.`,
      actionLabel: 'Connections',
      targetPage: 'Integrations',
    });
  }

  const activeIds = new Set(recurringTransactions.map(r => r.id));
  const overrideCount = overrides.filter(o => activeIds.has(o.recurringTransactionId) || o.recurringTransactionId.startsWith('goal:')).length;
  if (overrideCount > 0) {
    issues.push({
      id: 'locks:overrides',
      severity: 'info',
      category: 'locks',
      title: `${overrideCount} active forecast override(s)`,
      detail: 'Manual forecast edits, deferrals, and exclusions remain protected across source refreshes.',
      actionLabel: 'Inspect Archive',
      targetPage: 'Schedule & Bills',
    });
  }

  const allZero = liquidity.aggregateOpeningCash === 0 && projection.events.length === 0 && issues.length === 0;
  const status: ForecastHealthReport['status'] = allZero
    ? 'valid-zero'
    : issues.some(i => i.severity === 'critical' || i.severity === 'warning')
      ? 'attention'
      : 'healthy';

  return { status, issues, overrideCount, conditionalIncomeTotal };
}
