import type {
  Account,
  Budget,
  Category,
  Currency,
  InvestmentTransaction,
  Transaction,
  Warrant,
} from '../types';
import { getMainCurrency, parseLocalDate, round2, safeAdd, safeDivide, safeMultiply, safeSubtract, toLocalISOString } from '../utils';
import { actualAnalyticsTransactions } from './balanceEngine';
import { computeFinancialMetricsSnapshot } from './financialMetricsRegistry';

export interface DebtReductionProgress {
  accountId: string;
  accountName: string;
  originalPrincipal: number;
  remainingPrincipal: number;
  principalReduced: number;
  lifetimeCashPaid: number;
  interestPaidCumulative: number;
  progressPct: number;
}

export interface RelativeFinancialIndicator {
  id: string;
  label: string;
  value: number | null;
  unit: 'percent' | 'months';
  formula: string;
  denominator: number;
  denominatorLabel: string;
  missingDataDisclosed: boolean;
}

export interface CanonicalChallengeIndicators {
  reportingCurrency: Currency;
  netWorth: number;
  totalDebt: number;
  savingsRate: RelativeFinancialIndicator;
  emergencyRunway: RelativeFinancialIndicator;
  debtToIncome: RelativeFinancialIndicator;
  missingDataPolicy: 'exclude_and_disclose';
}

export interface NoSpendEligibilityResult {
  startDate: string;
  endDate: string;
  coverageStartDate?: string;
  totalWindowDays: number;
  verifiedNoSpendDays: number;
  unverifiedDays: number;
  eligibleForAchievement: boolean;
  reason?: string;
}

/**
 * Computes loan payoff progress separating total lifetime cash paid (principal + interest)
 * from actual remaining principal reduction so interest charges never shrink remaining debt (AT-099).
 */
export function computeDebtReductionProgress(
  loanAccount: Account,
  transactions: Transaction[]
): DebtReductionProgress {
  const originalPrincipal = round2(
    Math.abs(loanAccount.principalAmount ?? loanAccount.totalAmount ?? loanAccount.balance)
  );
  const remainingPrincipal = round2(Math.abs(loanAccount.balance));
  const principalReduced = round2(Math.max(0, safeSubtract(originalPrincipal, remainingPrincipal)));

  // Collect transferIds linked to the loan account so both sides of internal loan transfers are recognized
  const linkedTransferIds = new Set(
    transactions
      .filter(tx => tx.accountId === loanAccount.id && tx.transferId)
      .map(tx => tx.transferId!)
  );
  const loanTxs = transactions.filter(
    tx => tx.accountId === loanAccount.id || (tx.transferId ? linkedTransferIds.has(tx.transferId) : false) || tx.assetId === loanAccount.id
  );
  const lifetimeCashPaid = round2(
    loanTxs
      .filter(tx => !tx.isSplitParent && !tx.isPending && !tx.isReversed)
      .reduce((sum, tx) => {
        if (tx.accountId === loanAccount.id && tx.type === 'income') {
          return safeAdd(sum, Math.abs(tx.amount));
        }
        return sum;
      }, 0)
  );

  const explicitInterest = round2(
    loanTxs.reduce((s, tx) => safeAdd(s, Math.abs(tx.interestAmount ?? 0)), 0)
  );
  const interestPaidCumulative = explicitInterest > 0
    ? explicitInterest
    : round2(Math.max(0, safeSubtract(lifetimeCashPaid, principalReduced)));

  const progressPct = originalPrincipal > 0
    ? Math.min(100, round2(safeMultiply(safeDivide(principalReduced, originalPrincipal), 100)))
    : 0;

  return {
    accountId: loanAccount.id,
    accountName: loanAccount.name,
    originalPrincipal,
    remainingPrincipal,
    principalReduced,
    lifetimeCashPaid,
    interestPaidCumulative,
    progressPct,
  };
}

/**
 * Produces canonical challenge metrics & transparent relative indicators sharing
 * `computeFinancialMetricsSnapshot` so debt & net worth agree across Dashboard, Reports, and Challenges (AT-100).
 */
export function computeCanonicalChallengeIndicators(input: {
  accounts: Account[];
  transactions: Transaction[];
  investmentTransactions?: InvestmentTransaction[];
  warrants?: Warrant[];
  budgets?: Budget[];
  categories?: Category[];
  prices?: Record<string, number | null>;
  todayIso: string;
  startDate: string;
  endDate: string;
  convertToEur: (amount: number, currency: Currency) => number;
  reportingCurrency?: Currency;
}): CanonicalChallengeIndicators {
  const reportingCurrency = input.reportingCurrency ?? getMainCurrency();
  const snapshot = computeFinancialMetricsSnapshot(
    {
      accounts: input.accounts,
      transactions: input.transactions,
      investmentTransactions: input.investmentTransactions ?? [],
      warrants: input.warrants ?? [],
      budgets: input.budgets ?? [],
      expenseCategories: input.categories ?? [],
      incomeCategories: [],
      billsAndPayments: [],
    },
    {
      asOfDate: input.todayIso,
      startDate: input.startDate,
      endDate: input.endDate,
      reportingCurrency,
    }
  );

  const netWorth = round2(snapshot.metrics.net_worth.value ?? 0);
  const totalDebt = round2(snapshot.metrics.total_liabilities.value ?? 0);
  const income = round2(snapshot.metrics.economic_income.value ?? 0);
  const expense = round2(snapshot.metrics.economic_net_expense.value ?? 0);
  const liquidAssets = round2(snapshot.metrics.liquid_cash.value ?? 0);

  const days = Math.max(
    1,
    Math.round((parseLocalDate(input.endDate).getTime() - parseLocalDate(input.startDate).getTime()) / 86_400_000) + 1
  );
  const monthlyExpensePace = expense > 0 ? safeMultiply(safeDivide(expense, days), 30.4375) : 0;
  const annualizedIncome = income > 0 ? safeMultiply(safeDivide(income, days), 365) : 0;

  return {
    reportingCurrency,
    netWorth,
    totalDebt,
    savingsRate: {
      id: 'savings_rate',
      label: 'Savings rate',
      value: income > 0 ? round2(safeMultiply(safeDivide(safeSubtract(income, expense), income), 100)) : null,
      unit: 'percent',
      formula: '(Income - Economic Expense) / Income * 100',
      denominator: income,
      denominatorLabel: 'Period Income',
      missingDataDisclosed: income <= 0,
    },
    emergencyRunway: {
      id: 'emergency_runway',
      label: 'Liquid cash runway',
      value: monthlyExpensePace > 0 ? round2(safeDivide(liquidAssets, monthlyExpensePace)) : null,
      unit: 'months',
      formula: 'Liquid Cash / Monthly Economic Expense Pace',
      denominator: round2(monthlyExpensePace),
      denominatorLabel: 'Monthly Expense Pace',
      missingDataDisclosed: monthlyExpensePace <= 0,
    },
    debtToIncome: {
      id: 'debt_to_income',
      label: 'Debt to annualized income',
      value: annualizedIncome > 0 ? round2(safeMultiply(safeDivide(totalDebt, annualizedIncome), 100)) : null,
      unit: 'percent',
      formula: 'Total Liabilities / Annualized Income * 100',
      denominator: round2(annualizedIncome),
      denominatorLabel: 'Annualized Income',
      missingDataDisclosed: annualizedIncome <= 0,
    },
    missingDataPolicy: 'exclude_and_disclose',
  };
}

/**
 * Prevents missing transaction history from being falsely rewarded as a "no-spend streak" (AT-101).
 */
export function evaluateNoSpendEligibility(
  transactions: Transaction[],
  startDate: string,
  endDate: string,
  coverageStartDate?: string
): NoSpendEligibilityResult {
  const actuals = actualAnalyticsTransactions(transactions, endDate);
  const effectiveCoverageStart = coverageStartDate
    ?? actuals.map(t => t.date.slice(0, 10)).sort()[0];

  const startMs = parseLocalDate(startDate).getTime();
  const endMs = parseLocalDate(endDate).getTime();
  const totalWindowDays = Math.max(1, Math.round((endMs - startMs) / 86_400_000) + 1);

  if (!effectiveCoverageStart || effectiveCoverageStart > endDate) {
    return {
      startDate,
      endDate,
      coverageStartDate: effectiveCoverageStart,
      totalWindowDays,
      verifiedNoSpendDays: 0,
      unverifiedDays: totalWindowDays,
      eligibleForAchievement: false,
      reason: 'Insufficient transaction history coverage to verify no-spend days.',
    };
  }

  const spendDays = new Set(
    actuals
      .filter(tx => tx.type === 'expense' && !tx.transferId && !tx.isSplitParent && !tx.isCombinedParent)
      .map(tx => tx.date.slice(0, 10))
  );

  let verifiedNoSpendDays = 0;
  let unverifiedDays = 0;
  for (let i = 0; i < totalWindowDays; i++) {
    const d = parseLocalDate(startDate);
    d.setDate(d.getDate() + i);
    const iso = toLocalISOString(d);
    if (iso < effectiveCoverageStart) {
      unverifiedDays += 1;
    } else if (!spendDays.has(iso)) {
      verifiedNoSpendDays += 1;
    }
  }

  const eligibleForAchievement = unverifiedDays === 0 && verifiedNoSpendDays > 0;
  return {
    startDate,
    endDate,
    coverageStartDate: effectiveCoverageStart,
    totalWindowDays,
    verifiedNoSpendDays,
    unverifiedDays,
    eligibleForAchievement,
    reason: unverifiedDays > 0
      ? `${unverifiedDays} day(s) predate verified transaction history and cannot count toward no-spend streaks.`
      : undefined,
  };
}

export function migrateLegacyBadgesPreservingHistory(
  existingUnlockedIds: string[],
  newlyEvaluatedIds: string[]
): string[] {
  return Array.from(new Set([...existingUnlockedIds, ...newlyEvaluatedIds]));
}
