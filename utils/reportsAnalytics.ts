import type {
  Account,
  Budget,
  Category,
  Currency,
  Tag,
  Transaction,
} from '../types';
import { convertToMain, getMainCurrency, parseLocalDate, round2, safeAdd, safeSubtract, toLocalISOString } from '../utils';
import { accountIdsIn } from './accountScope';
import { actualAnalyticsTransactions, economicLoanTransactions } from './balanceEngine';
import { budgetAccountIds, budgetLines, monthBounds, monthOf, monthPace, spendByCategory } from './budgetModel';
import type { ReportFilters, SavedReportView } from './reportsModel';

export type RelativeDatePresetId =
  | 'mtd'
  | 'last_month'
  | 'last_3_months'
  | 'ytd'
  | 'last_12_months'
  | 'this_quarter'
  | 'last_year';

export type CustomReportDimension = 'category' | 'merchant' | 'account' | 'month' | 'tag';

export interface ElapsedComparisonWindow {
  currentStart: string;
  currentEnd: string;
  priorStart: string;
  priorEnd: string;
  elapsedDays: number;
  isPartialPeriod: boolean;
}

export interface CustomReportGroupRow {
  key: string;
  primaryLabel: string;
  secondaryLabel?: string;
  totalAmount: number;
  transactionCount: number;
  sharePct: number;
  transactionIds: string[];
  priorAmount: number;
  deltaAmount: number;
  deltaReason: 'new' | 'removed' | 'increased' | 'decreased' | 'unchanged';
}

export interface CustomAnalyticsReport {
  reportingCurrency: Currency;
  startDate: string;
  endDate: string;
  priorStartDate: string;
  priorEndDate: string;
  isPartialPeriod: boolean;
  elapsedDays: number;
  analysisMode: 'economic' | 'cash';
  primaryDimension: CustomReportDimension;
  secondaryDimension?: CustomReportDimension;
  totalAmount: number;
  priorTotalAmount: number;
  transactionCount: number;
  groups: CustomReportGroupRow[];
  scopeLabel: string;
  methodologyNote: string;
}

const MAX_REPORT_GROUPS = 250;

function findCategoryById(categories: Category[], id: string): Category | undefined {
  for (const c of categories) {
    if (c.id === id) return c;
    const child = findCategoryById(c.subCategories ?? [], id);
    if (child) return child;
  }
  return undefined;
}

export function resolveRelativeDatePreset(
  preset: RelativeDatePresetId,
  localTodayIso: string,
  financialYearStartMonth = 1
): { startDate: string; endDate: string } {
  const now = parseLocalDate(localTodayIso.slice(0, 10));
  const y = now.getFullYear();
  const m = now.getMonth();

  switch (preset) {
    case 'mtd':
      return { startDate: toLocalISOString(new Date(y, m, 1)), endDate: localTodayIso.slice(0, 10) };
    case 'last_month':
      return {
        startDate: toLocalISOString(new Date(y, m - 1, 1)),
        endDate: toLocalISOString(new Date(y, m, 0)),
      };
    case 'last_3_months':
      return {
        startDate: toLocalISOString(new Date(y, m - 2, 1)),
        endDate: localTodayIso.slice(0, 10),
      };
    case 'this_quarter': {
      const qStartMonth = Math.floor(m / 3) * 3;
      return {
        startDate: toLocalISOString(new Date(y, qStartMonth, 1)),
        endDate: localTodayIso.slice(0, 10),
      };
    }
    case 'ytd': {
      const startYear = m + 1 >= financialYearStartMonth ? y : y - 1;
      return {
        startDate: toLocalISOString(new Date(startYear, financialYearStartMonth - 1, 1)),
        endDate: localTodayIso.slice(0, 10),
      };
    }
    case 'last_12_months':
      return {
        startDate: toLocalISOString(new Date(y, m - 11, 1)),
        endDate: localTodayIso.slice(0, 10),
      };
    case 'last_year': {
      const prevYear = y - 1;
      return {
        startDate: toLocalISOString(new Date(prevYear, financialYearStartMonth - 1, 1)),
        endDate: toLocalISOString(new Date(prevYear + 1, financialYearStartMonth - 1, 0)),
      };
    }
  }
}

export function resolveSavedReportView(
  view: SavedReportView,
  categories: Category[],
  todayIso: string,
  financialYearStartMonth = 1
): SavedReportView {
  let category = view.category;
  if (view.categoryId) {
    const matched = findCategoryById(categories, view.categoryId);
    if (matched) {
      category = matched.name;
    }
  }
  const range = view.relativePreset
    ? resolveRelativeDatePreset(view.relativePreset as RelativeDatePresetId, todayIso, financialYearStartMonth)
    : { startDate: view.startDate, endDate: view.endDate };

  return {
    ...view,
    category,
    startDate: range.startDate,
    endDate: range.endDate,
  };
}

/**
 * Matches an in-progress window (e.g. Jan 1..May 15 2026) against the identical elapsed window one year earlier
 * (Jan 1..May 15 2025) so year-over-year comparisons remain like-for-like (AT-062).
 */
export function buildElapsedComparisonWindow(
  startDate: string,
  endDate: string,
  todayIso: string
): ElapsedComparisonWindow {
  const effectiveEnd = endDate > todayIso ? todayIso : endDate;
  const isPartialPeriod = endDate >= todayIso;
  const start = parseLocalDate(startDate.slice(0, 10));
  const end = parseLocalDate(effectiveEnd.slice(0, 10));
  const elapsedDays = Math.max(1, Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1);

  const priorStartDate = new Date(start.getFullYear() - 1, start.getMonth(), start.getDate());
  const priorEndDate = new Date(priorStartDate.getFullYear(), priorStartDate.getMonth(), priorStartDate.getDate() + (elapsedDays - 1));

  return {
    currentStart: startDate.slice(0, 10),
    currentEnd: effectiveEnd.slice(0, 10),
    priorStart: toLocalISOString(priorStartDate),
    priorEnd: toLocalISOString(priorEndDate),
    elapsedDays,
    isPartialPeriod,
  };
}

function dimensionValue(
  tx: Transaction,
  dimension: CustomReportDimension,
  accountsById: Map<string, Account>,
  tagsById: Map<string, Tag>,
  merchantAliases: Record<string, string>
): string {
  switch (dimension) {
    case 'category':
      return tx.category || 'Uncategorized';
    case 'merchant': {
      const raw = tx.merchant?.trim() || tx.description || 'Unknown merchant';
      return merchantAliases[raw] ?? merchantAliases[raw.toLowerCase()] ?? raw;
    }
    case 'account':
      return accountsById.get(tx.accountId)?.name ?? 'Unknown account';
    case 'month':
      return tx.date.slice(0, 7);
    case 'tag': {
      const tagId = tx.tagIds?.[0];
      if (!tagId) return 'Untagged';
      return tagsById.get(tagId)?.name ?? tagId;
    }
  }
}

export function buildCustomAnalyticsReport(input: {
  transactions: Transaction[];
  accounts: Account[];
  categories: Category[];
  tags?: Tag[];
  filters: ReportFilters;
  todayIso: string;
  primaryDimension: CustomReportDimension;
  secondaryDimension?: CustomReportDimension;
  analysisMode?: 'economic' | 'cash';
  flowType?: 'expense' | 'income';
  merchantAliases?: Record<string, string>;
  ownerScope?: 'all' | 'personal' | 'joint';
  convert?: (amount: number, currency: Currency) => number;
  reportingCurrency?: Currency;
}): CustomAnalyticsReport {
  const reportingCurrency = input.reportingCurrency ?? getMainCurrency();
  const convert = input.convert ?? ((amount, curr) => convertToMain(amount, curr));
  const analysisMode = input.analysisMode ?? 'economic';
  const flowType = input.flowType ?? 'expense';
  const merchantAliases = input.merchantAliases ?? {};

  const accountsById = new Map(input.accounts.map(a => [a.id, a]));
  const tagsById = new Map((input.tags ?? []).map(t => [t.id, t]));
  const analyticsIds = accountIdsIn(input.accounts, 'reports');

  const booked = actualAnalyticsTransactions(input.transactions, input.todayIso);
  const adjusted = analysisMode === 'economic' ? economicLoanTransactions(booked, input.accounts) : booked;

  const isEligible = (tx: Transaction) => {
    if (tx.type !== flowType) return false;
    if (tx.isSplitParent || tx.isCombinedParent || tx.isMarketAdjustment || tx.isBalanceAdjustment || tx.transferId) {
      return false;
    }
    if (input.accounts.length > 0 && !analyticsIds.has(tx.accountId)) return false;
    if (input.filters.accountId !== 'all' && tx.accountId !== input.filters.accountId) return false;
    if (input.ownerScope && input.ownerScope !== 'all') {
      const share = accountsById.get(tx.accountId)?.ownershipShare ?? 100;
      const isJoint = share < 100;
      if (input.ownerScope === 'personal' && isJoint) return false;
      if (input.ownerScope === 'joint' && !isJoint) return false;
    }
    if (input.filters.category !== 'all' && tx.category !== input.filters.category) return false;
    if (input.filters.merchant) {
      const q = input.filters.merchant.trim().toLowerCase();
      const rawMerchant = dimensionValue(tx, 'merchant', accountsById, tagsById, merchantAliases).toLowerCase();
      if (!rawMerchant.includes(q)) return false;
    }
    return true;
  };

  const window = buildElapsedComparisonWindow(input.filters.startDate, input.filters.endDate, input.todayIso);
  const currentTxs = adjusted.filter(tx => {
    const d = tx.date.slice(0, 10);
    return d >= window.currentStart && d <= window.currentEnd && isEligible(tx);
  });
  const priorTxs = adjusted.filter(tx => {
    const d = tx.date.slice(0, 10);
    return d >= window.priorStart && d <= window.priorEnd && isEligible(tx);
  });

  const absReporting = (tx: Transaction) => round2(Math.abs(convert(tx.amount, tx.currency)));

  const currentMap = new Map<string, { primary: string; secondary?: string; total: number; count: number; ids: string[] }>();
  let totalAmount = 0;
  for (const tx of currentTxs) {
    const amt = absReporting(tx);
    totalAmount = round2(safeAdd(totalAmount, amt));
    const p = dimensionValue(tx, input.primaryDimension, accountsById, tagsById, merchantAliases);
    const s = input.secondaryDimension ? dimensionValue(tx, input.secondaryDimension, accountsById, tagsById, merchantAliases) : undefined;
    const key = s ? `${p}::${s}` : p;
    const prev = currentMap.get(key) ?? { primary: p, secondary: s, total: 0, count: 0, ids: [] };
    prev.total = round2(safeAdd(prev.total, amt));
    prev.count += 1;
    prev.ids.push(tx.id);
    currentMap.set(key, prev);
  }

  const priorMap = new Map<string, { primary: string; secondary?: string; total: number }>();
  let priorTotalAmount = 0;
  for (const tx of priorTxs) {
    const amt = absReporting(tx);
    priorTotalAmount = round2(safeAdd(priorTotalAmount, amt));
    const p = dimensionValue(tx, input.primaryDimension, accountsById, tagsById, merchantAliases);
    const s = input.secondaryDimension ? dimensionValue(tx, input.secondaryDimension, accountsById, tagsById, merchantAliases) : undefined;
    const key = s ? `${p}::${s}` : p;
    const prev = priorMap.get(key) ?? { primary: p, secondary: s, total: 0 };
    prev.total = round2(safeAdd(prev.total, amt));
    priorMap.set(key, prev);
  }

  const allKeys = new Set<string>([...currentMap.keys(), ...priorMap.keys()]);
  const groups: CustomReportGroupRow[] = Array.from(allKeys).map(key => {
    const cur = currentMap.get(key);
    const prev = priorMap.get(key);
    const amt = cur?.total ?? 0;
    const priorAmt = prev?.total ?? 0;
    const delta = round2(safeSubtract(amt, priorAmt));
    const deltaReason: CustomReportGroupRow['deltaReason'] =
      amt > 0 && priorAmt === 0 ? 'new'
        : amt === 0 && priorAmt > 0 ? 'removed'
          : delta > 0.01 ? 'increased'
            : delta < -0.01 ? 'decreased'
              : 'unchanged';

    return {
      key,
      primaryLabel: cur?.primary ?? prev!.primary,
      secondaryLabel: cur?.secondary ?? prev?.secondary,
      totalAmount: amt,
      transactionCount: cur?.count ?? 0,
      sharePct: totalAmount > 0 ? round2((amt / totalAmount) * 100) : 0,
      transactionIds: cur?.ids ?? [],
      priorAmount: priorAmt,
      deltaAmount: delta,
      deltaReason,
    };
  })
    .sort((a, b) => b.totalAmount - a.totalAmount || b.priorAmount - a.priorAmount)
    .slice(0, MAX_REPORT_GROUPS);

  return {
    reportingCurrency,
    startDate: window.currentStart,
    endDate: window.currentEnd,
    priorStartDate: window.priorStart,
    priorEndDate: window.priorEnd,
    isPartialPeriod: window.isPartialPeriod,
    elapsedDays: window.elapsedDays,
    analysisMode,
    primaryDimension: input.primaryDimension,
    secondaryDimension: input.secondaryDimension,
    totalAmount,
    priorTotalAmount,
    transactionCount: currentTxs.length,
    groups,
    scopeLabel: `${window.currentStart} to ${window.currentEnd}${window.isPartialPeriod ? ` (${window.elapsedDays} elapsed days)` : ''}`,
    methodologyNote: `${analysisMode === 'economic' ? 'Economic loan-interest' : 'Cash-basis'} analytics over booked transactions (pending & future excluded; transfers neutral).`,
  };
}

/**
 * Computes budget vs actuals using the exact same `budgetAccountIds` and `budgetModel` helpers as Budgeting,
 * making partial-month pacing explicit (`AT-063`) and NEVER modifying Planning forecast (`AT-064`).
 */
export function buildAlignedBudgetComparison(input: {
  transactions: Transaction[];
  accounts: Account[];
  categories: Category[];
  budgets: Budget[];
  asOfDate: string;
  proratePartialMonth?: boolean;
  convert?: (amount: number, currency: Currency) => number;
}) {
  const convert = input.convert ?? ((amount, curr) => convertToMain(amount, curr));
  const refDate = parseLocalDate(input.asOfDate.slice(0, 10));
  const month = monthOf(refDate);
  const bounds = monthBounds(month);
  const actuals = economicLoanTransactions(
    actualAnalyticsTransactions(input.transactions, input.asOfDate.slice(0, 10)),
    input.accounts
  );
  const spend = spendByCategory(
    actuals,
    { from: bounds.from, to: input.asOfDate.slice(0, 10) },
    { accountIds: budgetAccountIds(input.accounts), categories: input.categories, convert }
  );
  const basePace = monthPace(month, refDate);
  const pace = input.proratePartialMonth
    ? basePace
    : { days: basePace.days, elapsed: basePace.days, left: 0, elapsedPct: 100, when: 'past' as const };
  return {
    month,
    proratePartialMonth: Boolean(input.proratePartialMonth),
    paceFactor: pace,
    lines: budgetLines(input.budgets, spend, convert, pace),
  };
}

function sanitizeCsvCell(value: string | number): string {
  const raw = String(value ?? '');
  const safe = /^[\t\r\n]|^\s*[=+@-]/.test(raw) ? `'${raw}` : raw;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function exportAnalyticsReportCsv(
  report: CustomAnalyticsReport,
  options: { redact?: boolean } = {}
): string {
  const redact = Boolean(options.redact);
  const headers = [
    'Scope Start',
    'Scope End',
    'Currency',
    'Mode',
    'Primary Group',
    ...(report.secondaryDimension ? ['Secondary Group'] : []),
    'Amount',
    'Share (%)',
    'Transactions',
    'Prior Amount',
    'Delta',
    'Change Driver',
  ];
  const lines = [headers.map(sanitizeCsvCell).join(',')];

  for (const row of report.groups) {
    const primary = redact ? '[Redacted]' : row.primaryLabel;
    const secondary = redact ? '[Redacted]' : (row.secondaryLabel ?? '');
    lines.push(
      [
        report.startDate,
        report.endDate,
        report.reportingCurrency,
        report.analysisMode,
        primary,
        ...(report.secondaryDimension ? [secondary] : []),
        redact ? '[Redacted]' : row.totalAmount.toFixed(2),
        row.sharePct.toFixed(1),
        row.transactionCount,
        redact ? '[Redacted]' : row.priorAmount.toFixed(2),
        redact ? '[Redacted]' : row.deltaAmount.toFixed(2),
        row.deltaReason,
      ]
        .map(sanitizeCsvCell)
        .join(',')
    );
  }
  lines.push(
    [
      'TOTAL',
      report.endDate,
      report.reportingCurrency,
      report.analysisMode,
      report.scopeLabel,
      ...(report.secondaryDimension ? [''] : []),
      redact ? '[Redacted]' : report.totalAmount.toFixed(2),
      '100.0',
      report.transactionCount,
      redact ? '[Redacted]' : report.priorTotalAmount.toFixed(2),
      redact ? '[Redacted]' : round2(safeSubtract(report.totalAmount, report.priorTotalAmount)).toFixed(2),
      report.methodologyNote,
    ]
      .map(sanitizeCsvCell)
      .join(',')
  );

  return lines.join('\n');
}
