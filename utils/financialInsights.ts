import type {
  Account,
  Budget,
  Category,
  Currency,
  Transaction,
} from '../types';
import { type DataIssue } from './dataQuality';
import { getMainCurrency, round2, safeAdd, safeSubtract } from '../utils';
import { actualAnalyticsTransactions, economicLoanTransactions } from './balanceEngine';
import { accountIdsIn } from './accountScope';
import { budgetAccountIds, budgetLines, monthBounds, monthOf, monthPace, spendByCategory } from './budgetModel';

export type InsightSeverity = 'info' | 'attention' | 'positive';

export type InsightCategory =
  | 'spending'
  | 'income'
  | 'budget'
  | 'cashflow'
  | 'investing'
  | 'data_quality'
  | 'allowance_suggestion';

export interface DeterministicFinancialInsight {
  id: string;
  insightKey: string;
  severity: InsightSeverity;
  category: InsightCategory;
  title: string;
  detail: string;
  metricId: string;
  scopeLabel: string;
  evidenceTransactionIds: string[];
  actionRoute: string;
  /** Recommendations NEVER mutate budgets, allowances, or Planning forecasts automatically (AT-065). */
  isRecommendationOnly: true;
  createdAtDate: string;
}

/**
 * Generates deterministic, deduplicated insights from booked actuals, budgets, and data-quality diagnostics.
 * Re-running or reopening Recap/Reports yields identical deterministic keys (`insightKey`) without creating
 * duplicate tasks or automatically modifying weekly allowances/forecasts (AT-065, AT-072).
 */
export function buildDeterministicInsights(input: {
  transactions: Transaction[];
  accounts: Account[];
  categories: Category[];
  budgets: Budget[];
  convert: (amount: number, currency: Currency) => number;
  startDate: string;
  endDate: string;
  previousStartDate?: string;
  previousEndDate?: string;
  asOfDate: string;
  reportingCurrency?: Currency;
  dataQualityIssues?: DataIssue[];
}): DeterministicFinancialInsight[] {
  const reportingCurrency = input.reportingCurrency ?? getMainCurrency();
  const analyticsIds = accountIdsIn(input.accounts, 'reports');
  const actuals = economicLoanTransactions(
    actualAnalyticsTransactions(input.transactions, input.asOfDate),
    input.accounts
  ).filter(tx => input.accounts.length === 0 || analyticsIds.has(tx.accountId));

  const isCounted = (tx: Transaction) =>
    !tx.isSplitParent &&
    !tx.isCombinedParent &&
    !tx.isBalanceAdjustment &&
    !tx.isMarketAdjustment &&
    !tx.transferId;

  const inRange = (d: string, from: string, to: string) => d >= from && d <= to;

  const currentExpenses = actuals.filter(
    tx => tx.type === 'expense' && isCounted(tx) && inRange(tx.date.slice(0, 10), input.startDate, input.endDate)
  );
  const currentIncome = actuals.filter(
    tx => tx.type === 'income' && isCounted(tx) && inRange(tx.date.slice(0, 10), input.startDate, input.endDate)
  );

  const absVal = (tx: Transaction) => Math.abs(input.convert(tx.amount, tx.currency));
  const totalSpend = round2(currentExpenses.reduce((s, tx) => safeAdd(s, absVal(tx)), 0));
  const totalIncome = round2(currentIncome.reduce((s, tx) => safeAdd(s, absVal(tx)), 0));

  const candidates: DeterministicFinancialInsight[] = [];

  if (input.previousStartDate && input.previousEndDate) {
    const prevExpenses = actuals.filter(
      tx =>
        tx.type === 'expense' &&
        isCounted(tx) &&
        inRange(tx.date.slice(0, 10), input.previousStartDate!, input.previousEndDate!)
    );
    const prevSpend = round2(prevExpenses.reduce((s, tx) => safeAdd(s, absVal(tx)), 0));
    if (prevSpend > 0) {
      const deltaPct = ((totalSpend - prevSpend) / prevSpend) * 100;
      if (Math.abs(deltaPct) >= 10) {
        const key = `spending-pace:${input.startDate}:${input.endDate}`;
        candidates.push({
          id: key,
          insightKey: key,
          severity: deltaPct > 0 ? 'attention' : 'positive',
          category: 'spending',
          title: deltaPct > 0 ? `Spending up ${deltaPct.toFixed(0)}% vs prior period` : `Spending down ${Math.abs(deltaPct).toFixed(0)}% vs prior period`,
          detail: `Booked spending is ${totalSpend.toFixed(2)} ${reportingCurrency} vs ${prevSpend.toFixed(2)} ${reportingCurrency} across the matching prior window.`,
          metricId: 'economic_expense',
          scopeLabel: `${input.startDate} to ${input.endDate}`,
          evidenceTransactionIds: currentExpenses.slice(0, 20).map(t => t.id),
          actionRoute: '/reports',
          isRecommendationOnly: true,
          createdAtDate: input.asOfDate,
        });
      }
    }
  }

  // Budget threshold check aligned with Budget page scope
  if (input.budgets.length > 0) {
    const refIso = input.endDate > input.asOfDate ? input.asOfDate : input.endDate;
    const refDate = new Date(`${refIso}T00:00:00`);
    const month = monthOf(refDate);
    const bounds = monthBounds(month);
    const spendMap = spendByCategory(
      actuals,
      { from: bounds.from, to: refIso },
      { accountIds: budgetAccountIds(input.accounts), categories: input.categories, convert: input.convert }
    );
    const lines = budgetLines(input.budgets, spendMap, input.convert, monthPace(month, refDate));
    const monthLabel = `${month.year}-${String(month.month + 1).padStart(2, '0')}`;
    for (const line of lines) {
      if (line.limit > 0 && line.pct >= 85) {
        const key = `budget-threshold:${monthLabel}:${line.name.toLowerCase()}`;
        candidates.push({
          id: key,
          insightKey: key,
          severity: line.pct >= 100 ? 'attention' : 'info',
          category: 'budget',
          title: `${line.name} budget at ${line.pct.toFixed(0)}%`,
          detail: `${line.spent.toFixed(2)} ${reportingCurrency} spent against a ${line.limit.toFixed(2)} ${reportingCurrency} monthly budget.`,
          metricId: 'budget_usage',
          scopeLabel: monthLabel,
          evidenceTransactionIds: currentExpenses
            .filter(t => t.category.toLowerCase() === line.name.toLowerCase())
            .slice(0, 15)
            .map(t => t.id),
          actionRoute: '/budget',
          isRecommendationOnly: true,
          createdAtDate: input.asOfDate,
        });
      }
    }
  }

  // Weekly discretionary spending observation — advisory only (AT-065)
  const daySpan = Math.max(
    1,
    Math.round((new Date(`${input.endDate}T00:00:00`).getTime() - new Date(`${input.startDate}T00:00:00`).getTime()) / 86_400_000) + 1
  );
  if (totalSpend > 0 && daySpan >= 7) {
    const impliedWeekly = round2((totalSpend / daySpan) * 7);
    const key = `weekly-pace:${input.startDate}:${input.endDate}`;
    candidates.push({
      id: key,
      insightKey: key,
      severity: 'info',
      category: 'allowance_suggestion',
      title: `Observed weekly pace: ${impliedWeekly.toFixed(2)} ${reportingCurrency}/wk`,
      detail: `Based strictly on booked expenses in this window. Updating Planning weekly estimates remains an explicit user choice.`,
      metricId: 'weekly_spending_pace',
      scopeLabel: `${input.startDate} to ${input.endDate}`,
      evidenceTransactionIds: currentExpenses.slice(0, 10).map(t => t.id),
      actionRoute: '/forecasting',
      isRecommendationOnly: true,
      createdAtDate: input.asOfDate,
    });
  }

  if (totalIncome > 0) {
    const netSavings = round2(safeSubtract(totalIncome, totalSpend));
    const key = `cash-savings:${input.startDate}:${input.endDate}`;
    candidates.push({
      id: key,
      insightKey: key,
      severity: netSavings >= 0 ? 'positive' : 'attention',
      category: 'cashflow',
      title: netSavings >= 0 ? `Net savings surplus: ${netSavings.toFixed(2)} ${reportingCurrency}` : `Net spending deficit: ${Math.abs(netSavings).toFixed(2)} ${reportingCurrency}`,
      detail: `${totalIncome.toFixed(2)} ${reportingCurrency} income vs ${totalSpend.toFixed(2)} ${reportingCurrency} economic spending.`,
      metricId: 'net_savings',
      scopeLabel: `${input.startDate} to ${input.endDate}`,
      evidenceTransactionIds: [],
      actionRoute: '/reports',
      isRecommendationOnly: true,
      createdAtDate: input.asOfDate,
    });
  }

  for (const issue of input.dataQualityIssues ?? []) {
    if (issue.kind === 'investment_oversell' || issue.kind === 'investment_collision' || issue.kind === 'investment_missing_basis' || issue.kind === 'investment_orphan_link') {
      const key = `dq:${issue.id}`;
      candidates.push({
        id: key,
        insightKey: key,
        severity: 'attention',
        category: 'data_quality',
        title: issue.title,
        detail: issue.detail,
        metricId: 'data_quality_issue',
        scopeLabel: 'Workspace',
        evidenceTransactionIds: issue.transactionIds ?? [],
        actionRoute: '/tasks',
        isRecommendationOnly: true,
        createdAtDate: input.asOfDate,
      });
    }
  }

  // Deterministic deduplication by insightKey
  const deduped = new Map<string, DeterministicFinancialInsight>();
  for (const item of candidates) {
    if (!deduped.has(item.insightKey)) {
      deduped.set(item.insightKey, item);
    }
  }
  return Array.from(deduped.values());
}
