import type { Account, Category, Currency, FinancialData, Transaction } from '../types';
import {
  calculateAccountTotals,
  convertCurrency,
  convertToMain,
  getMainCurrency,
  missingRates,
  parseLocalDate,
  round2,
  safeAdd,
  safeDivide,
  safeMultiply,
  safeSubtract,
} from '../utils';
import { LIQUID_ACCOUNT_TYPES } from '../constants';
import { accountIdsIn, countsIn, holdsMoney } from './accountScope';
import { actualAnalyticsTransactions, economicLoanTransactions } from './balanceEngine';
import { parentCategoryName, spendByCategory } from './budgetModel';
import { replayInvestmentPositions } from './investmentEngine';
import { reportCashFlow, categoryMatches, NO_FILTERS } from './reportsModel';

export type MetricBasis = 'actual_economic' | 'cash_flow' | 'balance_sheet' | 'budget' | 'investment';

export type FinancialMetricId =
  | 'economic_income'
  | 'economic_gross_expense'
  | 'economic_refunds'
  | 'economic_net_expense'
  | 'economic_savings'
  | 'economic_savings_rate'
  | 'cash_flow_in'
  | 'cash_flow_out'
  | 'cash_flow_net'
  | 'net_worth'
  | 'total_assets'
  | 'total_liabilities'
  | 'liquid_cash'
  | 'loan_principal_remaining'
  | 'budget_consumption'
  | 'investment_market_value'
  | 'investment_cost_basis'
  | 'investment_realized_gain'
  | 'investment_unrealized_gain'
  | 'investment_income'
  | 'investment_fees';

export interface FinancialMetricDefinition {
  id: FinancialMetricId;
  label: string;
  owner: string;
  unit: 'currency' | 'percent';
  signConvention: 'positive_good' | 'magnitude_outflow' | 'signed';
  methodologyVersion: string;
  formulaSummary: string;
  basis: MetricBasis;
}

export const FINANCIAL_METRICS_CATALOG: FinancialMetricDefinition[] = [
  { id: 'economic_income', label: 'Economic income', owner: 'balanceEngine + reportsModel', unit: 'currency', signConvention: 'positive_good', methodologyVersion: '3.0.0', formulaSummary: 'Booked non-transfer, non-refund income after excluding split/combined parents and pending/future rows.', basis: 'actual_economic' },
  { id: 'economic_gross_expense', label: 'Gross economic spending', owner: 'balanceEngine + reportsModel', unit: 'currency', signConvention: 'magnitude_outflow', methodologyVersion: '3.0.0', formulaSummary: 'Booked expense purchases plus decomposed loan interest/fees (principal and card settlements excluded).', basis: 'actual_economic' },
  { id: 'economic_refunds', label: 'Expense refunds', owner: 'reportsModel', unit: 'currency', signConvention: 'positive_good', methodologyVersion: '3.0.0', formulaSummary: 'Booked inflows categorized under an expense category.', basis: 'actual_economic' },
  { id: 'economic_net_expense', label: 'Net economic spending', owner: 'reportsModel', unit: 'currency', signConvention: 'magnitude_outflow', methodologyVersion: '3.0.0', formulaSummary: 'Gross economic spending minus expense refunds.', basis: 'actual_economic' },
  { id: 'economic_savings', label: 'Economic savings', owner: 'financialMetricsRegistry', unit: 'currency', signConvention: 'signed', methodologyVersion: '3.0.0', formulaSummary: 'Economic income minus net economic spending.', basis: 'actual_economic' },
  { id: 'economic_savings_rate', label: 'Savings rate', owner: 'financialMetricsRegistry', unit: 'percent', signConvention: 'signed', methodologyVersion: '3.0.0', formulaSummary: '(Economic income - net economic spending) / economic income * 100.', basis: 'actual_economic' },
  { id: 'cash_flow_in', label: 'Cash inflows', owner: 'reportsModel.reportCashFlow', unit: 'currency', signConvention: 'positive_good', methodologyVersion: '3.0.0', formulaSummary: 'Booked liquid-account inflows including boundary transfers.', basis: 'cash_flow' },
  { id: 'cash_flow_out', label: 'Cash outflows', owner: 'reportsModel.reportCashFlow', unit: 'currency', signConvention: 'magnitude_outflow', methodologyVersion: '3.0.0', formulaSummary: 'Booked liquid-account outflows including full mortgage and card settlements.', basis: 'cash_flow' },
  { id: 'cash_flow_net', label: 'Net cash flow', owner: 'reportsModel.reportCashFlow', unit: 'currency', signConvention: 'signed', methodologyVersion: '3.0.0', formulaSummary: 'Cash inflows minus cash outflows across selected liquid accounts.', basis: 'cash_flow' },
  { id: 'net_worth', label: 'Net worth', owner: 'utils.calculateAccountTotals', unit: 'currency', signConvention: 'signed', methodologyVersion: '3.0.0', formulaSummary: 'Scoped assets minus scoped liabilities as of reference date, deduplicated by account ID.', basis: 'balance_sheet' },
  { id: 'total_assets', label: 'Total assets', owner: 'utils.calculateAccountTotals', unit: 'currency', signConvention: 'positive_good', methodologyVersion: '3.0.0', formulaSummary: 'Sum of scoped asset balances.', basis: 'balance_sheet' },
  { id: 'total_liabilities', label: 'Total liabilities', owner: 'utils.calculateAccountTotals', unit: 'currency', signConvention: 'magnitude_outflow', methodologyVersion: '3.0.0', formulaSummary: 'Sum of scoped debt balances.', basis: 'balance_sheet' },
  { id: 'liquid_cash', label: 'Liquid cash', owner: 'financialMetricsRegistry', unit: 'currency', signConvention: 'positive_good', methodologyVersion: '3.0.0', formulaSummary: 'Open Checking and Savings balances converted to reporting currency.', basis: 'balance_sheet' },
  { id: 'loan_principal_remaining', label: 'Remaining loan principal', owner: 'utils.calculateAccountTotals', unit: 'currency', signConvention: 'magnitude_outflow', methodologyVersion: '3.0.0', formulaSummary: 'Outstanding principal across active Loan accounts.', basis: 'balance_sheet' },
  { id: 'budget_consumption', label: 'Budget consumption', owner: 'budgetModel.spendByCategory', unit: 'currency', signConvention: 'magnitude_outflow', methodologyVersion: '3.0.0', formulaSummary: 'Net category spending across budget-eligible accounts.', basis: 'budget' },
  { id: 'investment_market_value', label: 'Investment market value', owner: 'investmentEngine', unit: 'currency', signConvention: 'positive_good', methodologyVersion: '3.0.0', formulaSummary: 'Current valued positions plus unlinked balance-only investment accounts.', basis: 'investment' },
  { id: 'investment_cost_basis', label: 'Investment cost basis', owner: 'investmentEngine', unit: 'currency', signConvention: 'positive_good', methodologyVersion: '3.0.0', formulaSummary: 'Remaining acquisition basis of open investment positions with known basis.', basis: 'investment' },
  { id: 'investment_realized_gain', label: 'Realized investment gain', owner: 'investmentEngine', unit: 'currency', signConvention: 'signed', methodologyVersion: '3.0.0', formulaSummary: 'Proceeds minus cost basis on disposals with complete acquisition basis.', basis: 'investment' },
  { id: 'investment_unrealized_gain', label: 'Unrealized investment gain', owner: 'investmentEngine', unit: 'currency', signConvention: 'signed', methodologyVersion: '3.0.0', formulaSummary: 'Market value minus cost basis across priced open holdings with known basis.', basis: 'investment' },
  { id: 'investment_income', label: 'Investment income', owner: 'investmentEngine', unit: 'currency', signConvention: 'positive_good', methodologyVersion: '3.0.0', formulaSummary: 'Gross dividends, interest, and reinvested distributions in scope.', basis: 'investment' },
  { id: 'investment_fees', label: 'Investment fees & withholding', owner: 'investmentEngine', unit: 'currency', signConvention: 'magnitude_outflow', methodologyVersion: '3.0.0', formulaSummary: 'Explicit investment brokerage fees and withholding taxes in scope.', basis: 'investment' },
];

export type RelativeDatePreset = 'mtd' | 'lastMonth' | '3m' | 'ytd' | '12m' | 'custom';

export interface CanonicalReportFilter {
  startDate: string;
  endDate: string;
  relativePreset?: RelativeDatePreset;
  accountIds?: string[];
  categoryIds?: string[];
  merchantIds?: string[];
  tagIds?: string[];
  /** Legacy compatibility fields */
  merchant?: string;
  category?: string;
  accountId?: string;
}

export interface MetricScope {
  asOfDate: string;
  startDate: string;
  endDate: string;
  accountIds?: string[];
  ownerScope?: 'household' | 'personal';
  reportingCurrency?: Currency;
  rates?: Record<string, number>;
  showAdjustments?: boolean;
  filter?: Partial<CanonicalReportFilter>;
  prices?: Record<string, number | null>;
}

export interface FinancialMetricResult {
  id: FinancialMetricId;
  value: number | null;
  unit: 'currency' | 'percent';
  currency: Currency;
  methodologyVersion: string;
  basis: MetricBasis;
  missingCurrencies: string[];
  coverageComplete: boolean;
  drillDownTransactionIds: string[];
}

export interface FinancialMetricsSnapshot {
  scope: {
    asOfDate: string;
    startDate: string;
    endDate: string;
    reportingCurrency: Currency;
    accountCount: number;
  };
  metrics: Record<FinancialMetricId, FinancialMetricResult>;
}

const dedupeAccounts = (accounts: Account[]): Account[] => {
  const byId = new Map<string, Account>();
  for (const acc of accounts) {
    if (!byId.has(acc.id)) byId.set(acc.id, acc);
  }
  return [...byId.values()];
};

const flattenCategoryMap = (categories: Category[]): Map<string, Category> => {
  const map = new Map<string, Category>();
  const walk = (list: Category[]) => {
    for (const c of list) {
      map.set(c.id, c);
      if (c.subCategories?.length) walk(c.subCategories);
    }
  };
  walk(categories);
  return map;
};

export function computeFinancialMetricsSnapshot(
  data: Pick<FinancialData, 'accounts' | 'transactions' | 'budgets' | 'expenseCategories' | 'incomeCategories' | 'investmentTransactions' | 'warrants' | 'loanPaymentOverrides'> & Partial<FinancialData>,
  scope: MetricScope,
): FinancialMetricsSnapshot {
  const reportingCurrency = (scope.reportingCurrency || getMainCurrency() || 'EUR').toUpperCase();
  const rates = scope.rates ?? data.preferences?.conversionRates;
  const uniqueAccounts = dedupeAccounts(data.accounts ?? []);

  // Account scope: explicit accountIds filter if given, else reports scope
  const reportAccountIds = accountIdsIn(uniqueAccounts, 'reports');
  const selectedAccountSet = scope.accountIds?.length
    ? new Set(scope.accountIds)
    : scope.filter?.accountIds?.length
      ? new Set(scope.filter.accountIds)
      : scope.filter?.accountId && scope.filter.accountId !== 'all'
        ? new Set([scope.filter.accountId])
        : reportAccountIds.size > 0
          ? reportAccountIds
          : new Set(uniqueAccounts.map(a => a.id));

  const scopedAccounts = uniqueAccounts.filter(a => selectedAccountSet.has(a.id));
  const convert = (amount: number, currency: Currency): number => {
    const cur = (currency || reportingCurrency).toUpperCase();
    if (cur === reportingCurrency) return amount;
    if (reportingCurrency === getMainCurrency()) return convertToMain(amount, cur, rates);
    return convertCurrency(amount, cur, reportingCurrency, rates);
  };

  const expenseCategories = data.expenseCategories ?? [];
  const allCategories = [...expenseCategories, ...(data.incomeCategories ?? [])];
  const categoryById = flattenCategoryMap(allCategories);

  // Resolve categoryIds -> category names when stable IDs are supplied
  const resolvedCategoryNames = new Set<string>();
  for (const catId of scope.filter?.categoryIds ?? []) {
    const node = categoryById.get(catId);
    if (node) resolvedCategoryNames.add(node.name);
  }

  const booked = actualAnalyticsTransactions(data.transactions ?? [], scope.asOfDate);
  const economic = economicLoanTransactions(booked, uniqueAccounts);

  const matchesFilter = (tx: Transaction): boolean => {
    if (!selectedAccountSet.has(tx.accountId)) return false;
    if (!scope.showAdjustments && (tx.isBalanceAdjustment || tx.isMarketAdjustment)) return false;
    if (scope.filter?.tagIds?.length) {
      const txTags = new Set(tx.tagIds ?? []);
      if (!scope.filter.tagIds.some(id => txTags.has(id))) return false;
    }
    if (scope.filter?.merchantIds?.length) {
      const merchant = (tx.merchant || tx.description || '').toLowerCase();
      if (!scope.filter.merchantIds.some(id => merchant.includes(id.toLowerCase()))) return false;
    } else if (scope.filter?.merchant) {
      const q = scope.filter.merchant.toLowerCase();
      if (!(tx.merchant || '').toLowerCase().includes(q) && !tx.description.toLowerCase().includes(q)) return false;
    }
    if (resolvedCategoryNames.size > 0) {
      let matched = false;
      for (const name of resolvedCategoryNames) {
        if (categoryMatches(tx.category, name, allCategories)) {
          matched = true;
          break;
        }
      }
      if (!matched) return false;
    } else if (scope.filter?.category && scope.filter.category !== 'all') {
      if (!categoryMatches(tx.category, scope.filter.category, allCategories)) return false;
    }
    return true;
  };

  const inPeriod = economic.filter(tx => {
    const d = tx.date.slice(0, 10);
    return d >= scope.startDate && d <= scope.endDate && !tx.isSplitParent && !tx.isCombinedParent && !tx.transferId && matchesFilter(tx);
  });

  const usedCurrencies = [
    ...scopedAccounts.map(a => a.currency),
    ...inPeriod.map(t => t.currency),
  ];
  const missing = missingRates(usedCurrencies, rates, reportingCurrency);
  const coverageComplete = missing.length === 0;

  const expenseRows = inPeriod.filter(tx => tx.type === 'expense');
  const receiptRows = inPeriod.filter(tx => tx.type === 'income');
  const refundRows = receiptRows.filter(tx => !!parentCategoryName(tx.category, expenseCategories));
  const refundIds = new Set(refundRows.map(tx => tx.id));
  const incomeRows = receiptRows.filter(tx => !refundIds.has(tx.id));

  const grossExpense = round2(expenseRows.reduce((s, tx) => safeAdd(s, Math.abs(convert(tx.amount, tx.currency))), 0));
  const refunds = round2(refundRows.reduce((s, tx) => safeAdd(s, Math.abs(convert(tx.amount, tx.currency))), 0));
  const netExpense = round2(safeSubtract(grossExpense, refunds));
  const economicIncome = round2(incomeRows.reduce((s, tx) => safeAdd(s, Math.abs(convert(tx.amount, tx.currency))), 0));
  const economicSavings = round2(safeSubtract(economicIncome, netExpense));
  const savingsRate = economicIncome > 0 ? round2(safeMultiply(safeDivide(economicSavings, economicIncome), 100)) : 0;

  // Cash flow across selected liquid accounts
  const liquidIds = new Set(scopedAccounts.filter(a => LIQUID_ACCOUNT_TYPES.includes(a.type)).map(a => a.id));
  const cashFlow = reportCashFlow(
    booked,
    liquidIds,
    { ...NO_FILTERS, startDate: scope.startDate, endDate: scope.endDate, merchant: scope.filter?.merchant ?? '', category: scope.filter?.category ?? 'all', accountId: 'all' },
    allCategories,
  );
  const cashIn = round2(cashFlow.income);
  const cashOut = round2(cashFlow.totalSpend);
  const cashNet = round2(cashFlow.net);

  // Balance sheet as of scope.asOfDate using calculateAccountTotals (authoritative owner)
  const netWorthAccounts = uniqueAccounts.filter(a => countsIn(a, 'netWorth') && (!scope.accountIds?.length || selectedAccountSet.has(a.id)));
  const asOfDateObj = parseLocalDate(scope.asOfDate);
  const totals = calculateAccountTotals(netWorthAccounts, data.transactions ?? [], data.loanPaymentOverrides ?? {}, {
    referenceDate: asOfDateObj,
    rates,
  });
  // Convert from mainCurrency to requested reportingCurrency if needed
  const toRequestedFromMain = (val: number) =>
    reportingCurrency === getMainCurrency() ? val : convertCurrency(val, getMainCurrency(), reportingCurrency, rates);

  const totalAssets = round2(toRequestedFromMain(totals.totalAssets));
  const totalLiabilities = round2(toRequestedFromMain(totals.totalDebt));
  const netWorth = round2(toRequestedFromMain(totals.netWorth));

  const liquidCash = round2(
    scopedAccounts
      .filter(a => holdsMoney(a) && LIQUID_ACCOUNT_TYPES.includes(a.type))
      .reduce((s, a) => safeAdd(s, convert(a.balance, a.currency)), 0),
  );
  const loanPrincipalRemaining = round2(
    netWorthAccounts
      .filter(a => holdsMoney(a) && a.type === 'Loan')
      .reduce((s, a) => safeAdd(s, Math.abs(convert(a.balance, a.currency))), 0),
  );

  // Budget consumption
  const budgetSpendMap = spendByCategory(booked, { from: scope.startDate, to: scope.endDate }, {
    accountIds: selectedAccountSet,
    categories: expenseCategories,
    convert,
  });
  let budgetConsumption = 0;
  for (const val of budgetSpendMap.values()) budgetConsumption = safeAdd(budgetConsumption, val);
  budgetConsumption = round2(budgetConsumption);

  // Investments via unified lot engine
  const invReplay = replayInvestmentPositions({
    accounts: scopedAccounts.filter(a => a.type === 'Investment'),
    trades: data.investmentTransactions ?? [],
    warrants: data.warrants ?? [],
    today: scope.asOfDate,
    reportingCurrency,
    library: data.preferences?.investmentLibrary,
    historicalFx: data.preferences?.historicalFx,
    toEur: convert,
  });

  const prices = scope.prices ?? {};
  const openPositions = invReplay.positions.filter(p => p.quantity > 1e-8);
  const invMarketValue = round2(
    openPositions.reduce((s, p) => {
      const quoted = prices[p.symbol];
      const unitPrice = typeof quoted === 'number' && Number.isFinite(quoted) && quoted >= 0
        ? quoted
        : (p.lastTradePriceNative ?? (p.quantity > 0 ? safeDivide(p.totalCostReporting, p.quantity) : 0));
      const curr = p.lastTradeCurrency ?? reportingCurrency;
      return safeAdd(s, typeof quoted === 'number' ? convert(safeMultiply(p.quantity, unitPrice), curr) : p.totalCostReporting);
    }, 0),
  );
  const invCostBasis = round2(openPositions.reduce((s, p) => safeAdd(s, p.totalCostReporting), 0));
  const invRealized = round2(
    invReplay.disposals
      .filter(d => d.date >= scope.startDate && d.date <= scope.endDate && d.basisComplete && d.gainReporting !== null)
      .reduce((s, d) => safeAdd(s, d.gainReporting!), 0),
  );
  const invUnrealized = round2(safeSubtract(invMarketValue, invCostBasis));
  const invIncome = round2(
    invReplay.incomeEvents
      .filter(e => e.date >= scope.startDate && e.date <= scope.endDate)
      .reduce((s, e) => safeAdd(s, e.grossReporting), 0),
  );
  const invFees = round2(
    invReplay.feeEvents
      .filter(f => f.date >= scope.startDate && f.date <= scope.endDate)
      .reduce((s, f) => safeAdd(s, f.amountReporting), 0),
  );

  const metaById = new Map(FINANCIAL_METRICS_CATALOG.map(m => [m.id, m]));
  const build = (id: FinancialMetricId, value: number | null, drillDownTransactionIds: string[] = []): FinancialMetricResult => {
    const def = metaById.get(id)!;
    return {
      id,
      value,
      unit: def.unit,
      currency: reportingCurrency,
      methodologyVersion: def.methodologyVersion,
      basis: def.basis,
      missingCurrencies: missing,
      coverageComplete,
      drillDownTransactionIds,
    };
  };

  return {
    scope: {
      asOfDate: scope.asOfDate,
      startDate: scope.startDate,
      endDate: scope.endDate,
      reportingCurrency,
      accountCount: scopedAccounts.length,
    },
    metrics: {
      economic_income: build('economic_income', economicIncome, incomeRows.map(t => t.id)),
      economic_gross_expense: build('economic_gross_expense', grossExpense, expenseRows.map(t => t.id)),
      economic_refunds: build('economic_refunds', refunds, refundRows.map(t => t.id)),
      economic_net_expense: build('economic_net_expense', netExpense, expenseRows.map(t => t.id)),
      economic_savings: build('economic_savings', economicSavings, [...incomeRows, ...expenseRows].map(t => t.id)),
      economic_savings_rate: build('economic_savings_rate', savingsRate, [...incomeRows, ...expenseRows].map(t => t.id)),
      cash_flow_in: build('cash_flow_in', cashIn, cashFlow.movements.filter(m => m.type === 'income').map(m => m.id)),
      cash_flow_out: build('cash_flow_out', cashOut, cashFlow.movements.filter(m => m.type === 'expense').map(m => m.id)),
      cash_flow_net: build('cash_flow_net', cashNet, cashFlow.movements.map(m => m.id)),
      net_worth: build('net_worth', netWorth),
      total_assets: build('total_assets', totalAssets),
      total_liabilities: build('total_liabilities', totalLiabilities),
      liquid_cash: build('liquid_cash', liquidCash),
      loan_principal_remaining: build('loan_principal_remaining', loanPrincipalRemaining),
      budget_consumption: build('budget_consumption', budgetConsumption, expenseRows.map(t => t.id)),
      investment_market_value: build('investment_market_value', invMarketValue),
      investment_cost_basis: build('investment_cost_basis', invCostBasis),
      investment_realized_gain: build('investment_realized_gain', invRealized),
      investment_unrealized_gain: build('investment_unrealized_gain', invUnrealized),
      investment_income: build('investment_income', invIncome),
      investment_fees: build('investment_fees', invFees),
    },
  };
}

export function computeFinancialMetric(
  metricId: FinancialMetricId,
  data: Parameters<typeof computeFinancialMetricsSnapshot>[0],
  scope: MetricScope,
): FinancialMetricResult {
  return computeFinancialMetricsSnapshot(data, scope).metrics[metricId];
}
