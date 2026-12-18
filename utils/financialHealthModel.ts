import type { Account, FinancialGoal, LoanPaymentOverrides, Transaction } from '../types';
import { calculateAccountTotals, convertToMain, parseLocalDate, safeAdd, safeRound } from '../utils';
import { goalViews } from './budgetModel';

export type HealthPillarId =
  | 'liquidity'
  | 'savingsRate'
  | 'cashFlowStability'
  | 'debtHealth'
  | 'investmentHealth'
  | 'goalProgress'
  | 'forecastConfidence';

export type HealthTone = 'pine' | 'amber' | 'loss';

export interface HealthPillar {
  id: HealthPillarId;
  label: string;
  score: number;
  weight: number;
  tone: HealthTone;
  reading: string;
  formula: string;
  inputs: { label: string; value: string }[];
}

export interface FinancialHealthResult {
  score: number;
  status: 'Strong' | 'Steady' | 'Attention';
  tone: HealthTone;
  pillars: HealthPillar[];
}

export interface FinancialHealthInput {
  accounts: Account[];
  transactions: Transaction[];
  financialGoals: FinancialGoal[];
  loanPaymentOverrides?: LoanPaymentOverrides;
  liquidityRatio: number;
  savingsRate: number;
  lowestForecastBalance?: { date: string; total: number } | null;
  cushion?: number;
  formatMoney: (eur: number) => string;
  isPrivate?: boolean;
  referenceDate?: Date;
}

const clampScore = (n: number): number => (Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : 0);

const toneFor = (score: number): HealthTone => (score >= 75 ? 'pine' : score >= 50 ? 'amber' : 'loss');

const statusFor = (score: number): FinancialHealthResult['status'] =>
  score >= 75 ? 'Strong' : score >= 50 ? 'Steady' : 'Attention';

export function computeFinancialHealth({
  accounts,
  transactions,
  financialGoals,
  loanPaymentOverrides,
  liquidityRatio,
  savingsRate,
  lowestForecastBalance,
  cushion = 0,
  formatMoney,
  isPrivate = false,
  referenceDate = new Date(),
}: FinancialHealthInput): FinancialHealthResult {
  const maskMoney = (eur: number) => (isPrivate ? '••••' : formatMoney(eur));

  // 1. Liquidity (20%)
  const liqMonths = Number.isFinite(liquidityRatio) ? Math.max(0, liquidityRatio) : 0;
  const liquidityScore = clampScore((liqMonths / 6) * 100);

  // 2. Savings Rate (20%)
  const sr = Number.isFinite(savingsRate) ? savingsRate : 0;
  const savingsScore = sr >= 0 ? clampScore(20 + (sr / 25) * 80) : clampScore(20 + sr);

  // 3. Cash Flow Stability (15%) — last 6 months non-transfer net flow consistency
  const sixMonthsStart = new Date(referenceDate.getFullYear(), referenceDate.getMonth() - 5, 1);
  const monthlyNets = new Map<string, number>();
  for (const tx of transactions) {
    if (tx.transferId || tx.isSplitParent || tx.isCombinedParent || tx.isMarketAdjustment) continue;
    const d = parseLocalDate(tx.date);
    if (d < sixMonthsStart || d > referenceDate) continue;
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const amt = convertToMain(tx.amount, tx.currency);
    const delta = tx.type === 'income' ? Math.abs(amt) : -Math.abs(amt);
    monthlyNets.set(key, safeAdd(monthlyNets.get(key) ?? 0, delta));
  }
  const monthValues = [...monthlyNets.values()];
  let stabilityScore = 65;
  let stabilityReading = 'Limited data';
  let positiveMonths = 0;
  if (monthValues.length >= 2) {
    positiveMonths = monthValues.filter(v => v >= 0).length;
    const positiveShare = positiveMonths / monthValues.length;
    const mean = monthValues.reduce((s, v) => safeAdd(s, v), 0) / monthValues.length;
    const variance = monthValues.reduce((s, v) => safeAdd(s, (v - mean) ** 2), 0) / monthValues.length;
    const stdDev = Math.sqrt(variance);
    const scale = Math.max(1, Math.abs(mean));
    const consistency = Math.max(0, 1 - Math.min(1, stdDev / (scale * 2)));
    stabilityScore = clampScore((positiveShare * 0.7 + consistency * 0.3) * 100);
    stabilityReading = `${positiveMonths}/${monthValues.length} mo +`;
  }

  // 4. Debt Health (15%)
  const { totalAssets, totalDebt } = calculateAccountTotals(accounts, transactions, loanPaymentOverrides);
  const absDebt = Math.abs(totalDebt);
  const debtRatio = totalAssets > 0 ? (absDebt / totalAssets) * 100 : (absDebt > 0 ? 100 : 0);
  const debtScore = clampScore(100 - debtRatio * 1.4);

  // 5. Investment Health (10%)
  const investmentAssets = calculateAccountTotals(
    accounts.filter(acc => acc.type === 'Investment'),
    transactions,
    loanPaymentOverrides,
  ).totalAssets;
  const invShare = totalAssets > 0 ? (investmentAssets / totalAssets) * 100 : 0;
  const investmentScore = investmentAssets <= 0 ? 30 : clampScore(35 + (invShare / 50) * 65);

  // 6. Goal Progress (10%)
  const activeGoals = goalViews(financialGoals, (amt, cur) => convertToMain(amt, cur)).filter(g => g.target > 0);
  let goalScore = 65;
  let goalReading = 'No goals';
  if (activeGoals.length > 0) {
    const avgPct = activeGoals.reduce((sum, g) => safeAdd(sum, g.pct), 0) / activeGoals.length;
    goalScore = clampScore(avgPct);
    goalReading = `${Math.round(avgPct)}%`;
  }

  // 7. Forecast Confidence (10%)
  let forecastScore = 70;
  let forecastReading = 'No forecast';
  if (lowestForecastBalance) {
    if (lowestForecastBalance.total < 0) {
      forecastScore = 15;
      forecastReading = 'Shortfall';
    } else if (lowestForecastBalance.total < cushion) {
      forecastScore = 55;
      forecastReading = 'Below buffer';
    } else {
      forecastScore = 95;
      forecastReading = 'Above buffer';
    }
  }

  const pillars: HealthPillar[] = [
    {
      id: 'liquidity',
      label: 'Liquidity',
      score: liquidityScore,
      weight: 0.2,
      tone: toneFor(liquidityScore),
      reading: `${liqMonths.toFixed(1)} mo`,
      formula: 'min(100, (Liquid cash ÷ 3m avg spend) ÷ 6 × 100)',
      inputs: [
        { label: 'Runway', value: `${liqMonths.toFixed(1)} months` },
        { label: 'Target', value: '6.0 months' },
      ],
    },
    {
      id: 'savingsRate',
      label: 'Savings rate',
      score: savingsScore,
      weight: 0.2,
      tone: toneFor(savingsScore),
      reading: `${Math.round(sr)}%`,
      formula: '20 + (Savings rate ÷ 25%) × 80',
      inputs: [
        { label: 'Period rate', value: `${safeRound(sr, 1)}%` },
        { label: 'Target', value: '25%' },
      ],
    },
    {
      id: 'cashFlowStability',
      label: 'Cash flow stability',
      score: stabilityScore,
      weight: 0.15,
      tone: toneFor(stabilityScore),
      reading: stabilityReading,
      formula: '70% positive months + 30% low net-flow variance (6m)',
      inputs: [
        { label: 'Positive months', value: monthValues.length >= 2 ? `${positiveMonths} of ${monthValues.length}` : 'Need 2+ months' },
      ],
    },
    {
      id: 'debtHealth',
      label: 'Debt health',
      score: debtScore,
      weight: 0.15,
      tone: toneFor(debtScore),
      reading: `${Math.round(debtRatio)}% D/A`,
      formula: '100 − (Total debt ÷ Total assets) × 140',
      inputs: [
        { label: 'Total debt', value: maskMoney(absDebt) },
        { label: 'Total assets', value: maskMoney(totalAssets) },
      ],
    },
    {
      id: 'investmentHealth',
      label: 'Investment health',
      score: investmentScore,
      weight: 0.1,
      tone: toneFor(investmentScore),
      reading: `${Math.round(invShare)}%`,
      formula: 'Investments ÷ Total assets (target 50%+)',
      inputs: [
        { label: 'Investments', value: maskMoney(investmentAssets) },
        { label: 'Asset share', value: `${safeRound(invShare, 1)}%` },
      ],
    },
    {
      id: 'goalProgress',
      label: 'Goal progress',
      score: goalScore,
      weight: 0.1,
      tone: toneFor(goalScore),
      reading: goalReading,
      formula: 'Average completion across active goals',
      inputs: [
        { label: 'Active goals', value: String(activeGoals.length) },
        { label: 'Avg progress', value: goalReading },
      ],
    },
    {
      id: 'forecastConfidence',
      label: 'Forecast confidence',
      score: forecastScore,
      weight: 0.1,
      tone: toneFor(forecastScore),
      reading: forecastReading,
      formula: 'Projected lowest balance vs safety buffer',
      inputs: lowestForecastBalance
        ? [
            { label: 'Projected low', value: maskMoney(lowestForecastBalance.total) },
            { label: 'Safety buffer', value: maskMoney(cushion) },
          ]
        : [{ label: 'Status', value: 'Forecast unavailable' }],
    },
  ];

  const weighted = pillars.reduce((sum, p) => safeAdd(sum, p.score * p.weight), 0);
  const overall = clampScore(weighted);

  return {
    score: overall,
    status: statusFor(overall),
    tone: toneFor(overall),
    pillars,
  };
}
