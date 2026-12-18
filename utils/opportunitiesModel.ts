import type { Account, Page, RecurringTransaction, Transaction } from '../types';
import { calculateAccountTotals, convertToMain, parseLocalDate, safeAdd, safeMultiply, safeRound } from '../utils';
import { monthlyEquivalent } from './scheduleModel';
import { serviceStatus, services } from './subscriptionsModel';
import type { InvestmentSnapshotResult } from './dashboardPhase5Model';

export type OpportunityCategory = 'cash' | 'subscriptions' | 'debt' | 'emergency' | 'rebalance';
export type OpportunityConfidence = 'high' | 'medium' | 'low';

export interface OpportunityItem {
  id: string;
  category: OpportunityCategory;
  icon: string;
  title: string;
  impactLabel: string;
  impactValue: number;
  confidence: OpportunityConfidence;
  why: string;
  actionLabel: string;
  page: Page;
}

export interface OpportunitiesInput {
  accounts: Account[];
  transactions: Transaction[];
  recurringTransactions: RecurringTransaction[];
  liquidityRatio: number;
  cushion?: number;
  investmentSnapshot?: InvestmentSnapshotResult | null;
  formatMoney: (eur: number) => string;
  isPrivate?: boolean;
  referenceDate?: Date;
}

export function generateOpportunities({
  accounts,
  transactions,
  recurringTransactions,
  liquidityRatio,
  cushion = 0,
  investmentSnapshot,
  formatMoney,
  isPrivate = false,
  referenceDate = new Date(),
}: OpportunitiesInput): OpportunityItem[] {
  const mask = (eur: number) => (isPrivate ? '••••' : formatMoney(eur));
  const items: OpportunityItem[] = [];

  // Average monthly spend over last 3 months
  const threeMonthsAgo = new Date(referenceDate.getFullYear(), referenceDate.getMonth() - 3, referenceDate.getDate());
  const recentExpenseTotal = transactions
    .filter(tx => {
      if (tx.type !== 'expense' || tx.transferId || tx.isSplitParent || tx.isCombinedParent || tx.isMarketAdjustment) return false;
      const d = parseLocalDate(tx.date);
      return d >= threeMonthsAgo && d <= referenceDate;
    })
    .reduce((sum, tx) => safeAdd(sum, Math.abs(convertToMain(tx.amount, tx.currency))), 0);
  const avgMonthlySpend = safeRound(recentExpenseTotal / 3, 2);

  // 1. Idle cash yield
  const liquidAccounts = accounts.filter(a => (a.type === 'Checking' || a.type === 'Savings') && a.status !== 'closed');
  const checkingAccounts = accounts.filter(a => a.type === 'Checking' && a.status !== 'closed');
  const checkingCash = calculateAccountTotals(checkingAccounts, transactions).totalAssets;
  const totalLiquidCash = calculateAccountTotals(liquidAccounts, transactions).totalAssets;
  const targetChecking = safeAdd(Math.max(safeMultiply(avgMonthlySpend, 3), 3000), cushion);
  const excessChecking = safeRound(checkingCash - targetChecking, 2);
  if (excessChecking >= 2000) {
    const annualYield = safeRound(safeMultiply(excessChecking, 0.03), 0);
    items.push({
      id: 'opp-idle-cash',
      category: 'cash',
      icon: 'wallet',
      title: 'Move idle checking cash',
      impactLabel: isPrivate ? '+3% APY' : `+${formatMoney(annualYield)}/yr`,
      impactValue: annualYield,
      confidence: 'high',
      why: `Checking holds ${mask(checkingCash)} vs ${mask(targetChecking)} target buffer. Moving ${mask(excessChecking)} at ~3% APY earns ${mask(annualYield)}/yr.`,
      actionLabel: 'Accounts',
      page: 'Accounts',
    });
  }

  // 2. Subscription savings
  const activeServices = services(recurringTransactions).filter(rt => serviceStatus(rt, referenceDate) === 'active');
  const annualSubs = safeRound(
    activeServices.reduce((sum, rt) => safeAdd(sum, safeMultiply(convertToMain(monthlyEquivalent(rt), rt.currency), 12)), 0),
    2,
  );
  if (annualSubs >= 1200 || activeServices.length >= 5) {
    const potentialSavings = safeRound(safeMultiply(annualSubs, 0.15), 0);
    items.push({
      id: 'opp-subscriptions',
      category: 'subscriptions',
      icon: 'repeat',
      title: 'Trim subscriptions',
      impactLabel: isPrivate ? '-15% spend' : `+${formatMoney(potentialSavings)}/yr`,
      impactValue: potentialSavings,
      confidence: 'medium',
      why: `${activeServices.length} active subscriptions cost ${mask(annualSubs)}/yr. Cutting 15% saves ${mask(potentialSavings)}/yr.`,
      actionLabel: 'Audit',
      page: 'Subscriptions',
    });
  }

  // 3. Loan prepayment
  const openLoans = accounts.filter(a => a.type === 'Loan' && a.status !== 'closed' && (a.interestRate ?? 0) >= 3.5);
  let bestLoan: { account: Account; balance: number; annualSaved: number } | null = null;
  for (const loan of openLoans) {
    const debt = Math.abs(calculateAccountTotals([loan], transactions).totalDebt);
    if (debt < 2000) continue;
    const prepayment = safeMultiply(debt, 0.1);
    const annualSaved = safeRound(safeMultiply(prepayment, (loan.interestRate ?? 0) / 100), 0);
    if (!bestLoan || annualSaved > bestLoan.annualSaved) {
      bestLoan = { account: loan, balance: debt, annualSaved };
    }
  }
  if (bestLoan && bestLoan.annualSaved > 0) {
    items.push({
      id: `opp-loan-${bestLoan.account.id}`,
      category: 'debt',
      icon: 'bank_note',
      title: `Prepay ${bestLoan.account.name}`,
      impactLabel: isPrivate ? `${bestLoan.account.interestRate}% APR` : `+${formatMoney(bestLoan.annualSaved)}/yr`,
      impactValue: bestLoan.annualSaved,
      confidence: 'high',
      why: `10% prepayment on ${mask(bestLoan.balance)} at ${bestLoan.account.interestRate}% saves ~${mask(bestLoan.annualSaved)}/yr in interest.`,
      actionLabel: 'Payoff',
      page: 'Debt Payoff',
    });
  }

  // 4. Emergency fund gap
  if (avgMonthlySpend > 0 && liquidityRatio > 0 && liquidityRatio < 3) {
    const threeMonthTarget = safeMultiply(avgMonthlySpend, 3);
    const gap = safeRound(Math.max(0, threeMonthTarget - totalLiquidCash), 0);
    if (gap >= 250) {
      items.push({
        id: 'opp-emergency-fund',
        category: 'emergency',
        icon: 'shield',
        title: 'Build 3-month buffer',
        impactLabel: isPrivate ? `${liquidityRatio.toFixed(1)} mo` : `${formatMoney(gap)} gap`,
        impactValue: gap * 0.25,
        confidence: 'high',
        why: `Liquid cash (${mask(totalLiquidCash)}) covers ${liquidityRatio.toFixed(1)} months of spend vs 3.0 months target (${mask(threeMonthTarget)}).`,
        actionLabel: 'Goals',
        page: 'Goals',
      });
    }
  }

  // 5. Portfolio concentration
  if (
    investmentSnapshot &&
    investmentSnapshot.holdingsCount >= 2 &&
    investmentSnapshot.largestPosition &&
    investmentSnapshot.largestPosition.pct > 50
  ) {
    const top = investmentSnapshot.largestPosition;
    items.push({
      id: 'opp-rebalance',
      category: 'rebalance',
      icon: 'show_chart',
      title: `Rebalance ${top.symbol}`,
      impactLabel: `${top.pct}% weight`,
      impactValue: 150,
      confidence: 'medium',
      why: `${top.symbol} represents ${top.pct}% of portfolio (${mask(top.value)}). Diversifying lowers single-asset risk.`,
      actionLabel: 'Portfolio',
      page: 'Investments',
    });
  }

  return items.sort((a, b) => b.impactValue - a.impactValue);
}
