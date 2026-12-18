import type { Account, Category, Currency, Page, RecurringTransaction, Transaction } from '../types';
import { round2, safeAdd } from '../utils';
import { averageMonthlySpend, budgetAccountIds, monthBounds, monthOf, shiftMonth, spendByCategory, type Month } from './budgetModel';
import { monthlyEquivalent } from './scheduleModel';
import { serviceStatus, services } from './subscriptionsModel';
import { isCorrection } from './balanceEngine';

/*
 * Insight cards. Plain observations about your money, each one with a reason to look: a dip below zero ahead, cash
 * sitting idle, a category running hot, a swing in your savings rate, what your subscriptions add up to. Pure and
 * strict-typed, so it is unit tested (tests/unit/insightsModel.test.ts). Amounts are converted by an injected
 * `convert`, and written by an injected `format`, so this file needs no rates or locale.
 */

export type InsightKind =
  | 'cashFlow'
  | 'idleCash'
  | 'spendingAnomaly'
  | 'savingsRate'
  | 'subscriptions'
  | 'recordMonth'
  | 'incomeIncrease'
  | 'largePurchase';
export type InsightTone = 'attention' | 'positive' | 'neutral';

export interface Insight {
  /** Stable for one observation, and carrying its period, so a dismissed card returns the next month. */
  id: string;
  kind: InsightKind;
  tone: InsightTone;
  title: string;
  /** Short scannable figure or delta badge (e.g. "+24%", "€1,450"). */
  metric?: string;
  body: string;
  /** Where "Open" goes. */
  page?: Page;
}

export interface InsightInput {
  today: Date;
  accounts: Account[];
  /** Transactions to learn from; the caller leaves out what it excludes from analytics. */
  transactions: Transaction[];
  categories: Category[];
  /** Recurring series the user created (not the synthetic loan, card and property ones). */
  recurring: RecurringTransaction[];
  /** The lowest projected total balance over the next few months. */
  lowestBalance?: { date: string; total: number };
  convert: (amount: number, currency: Currency) => number;
  format: (amount: number) => string;
}

const monthKey = (m: Month) => `${m.year}-${String(m.month + 1).padStart(2, '0')}`;
const PRIOR_MONTHS = 3;

/** An average month's spending is the yardstick for several cards. */
const averageSpendTotal = (input: InsightInput, current: Month) => {
  const opts = { accountIds: budgetAccountIds(input.accounts), categories: input.categories, convert: input.convert };
  const byCategory = averageMonthlySpend(input.transactions, current, PRIOR_MONTHS, opts);
  return { byCategory, opts, total: [...byCategory.values()].reduce((sum, value) => safeAdd(sum, value), 0) };
};

/** The balance is projected to go below zero. */
export const cashFlowWarning = (input: InsightInput): Insight[] => {
  const low = input.lowestBalance;
  if (!low || !(low.total < 0)) return [];
  return [{
    id: `cashFlow-${low.date}`,
    kind: 'cashFlow',
    tone: 'attention',
    title: 'Your balance is heading below zero',
    metric: input.format(low.total),
    body: `The forecast reaches ${input.format(low.total)} on ${low.date}. Move money in or move a payment before then.`,
    page: 'Forecasting',
  }];
};

/** Checking holds far more than the next couple of months need. */
export const idleCash = (input: InsightInput): Insight[] => {
  const current = monthOf(input.today);
  const { total: monthly } = averageSpendTotal(input, current);
  if (!(monthly > 0)) return [];
  const checking = input.accounts
    .filter(a => a.type === 'Checking' && a.status !== 'closed')
    .reduce((sum, a) => safeAdd(sum, input.convert(a.balance, a.currency)), 0);
  const idle = round2(checking - 2 * monthly);
  if (idle < Math.max(500, monthly * 0.5)) return [];
  return [{
    id: `idleCash-${monthKey(current)}`,
    kind: 'idleCash',
    tone: 'neutral',
    title: `${input.format(idle)} is sitting idle`,
    metric: input.format(idle),
    body: `Your checking accounts hold ${input.format(checking)}, and you spend about ${input.format(monthly)} a month. Savings or investments could put the extra to work.`,
    page: 'Accounts',
  }];
};

/** A category already past 150% of its usual month, and by a worthwhile amount. */
export const spendingAnomalies = (input: InsightInput, limit = 2): Insight[] => {
  const current = monthOf(input.today);
  const { byCategory, opts } = averageSpendTotal(input, current);
  const spent = spendByCategory(input.transactions, monthBounds(current), opts);
  return [...byCategory.entries()]
    .map(([category, usual]) => ({ category, usual, now: spent.get(category) ?? 0 }))
    .filter(item => item.now >= item.usual * 1.5 && item.now - item.usual >= 50)
    .sort((a, b) => (b.now - b.usual) - (a.now - a.usual))
    .slice(0, limit)
    .map(item => ({
      id: `spendingAnomaly-${item.category}-${monthKey(current)}`,
      kind: 'spendingAnomaly' as const,
      tone: 'attention' as const,
      title: `${item.category} is running high`,
      metric: `+${Math.round(((item.now - item.usual) / Math.max(1, item.usual)) * 100)}%`,
      body: `${input.format(item.now)} so far this month, against about ${input.format(item.usual)} in a usual month.`,
      page: 'Budget' as const,
    }));
};

/** Income and spending of one month, transfers and adjustments left out. */
const monthFlow = (input: InsightInput, m: Month) => {
  const { from, to } = monthBounds(m);
  let income = 0;
  let spend = 0;
  for (const t of input.transactions) {
    const day = t.date.slice(0, 10);
    if (day < from || day > to) continue;
    if (t.transferId || isCorrection(t) || t.isSplitParent || t.isCombinedParent) continue;
    const amount = Math.abs(input.convert(t.amount, t.currency));
    if (t.type === 'income') income = safeAdd(income, amount);
    else if (t.type === 'expense') spend = safeAdd(spend, amount);
  }
  return { income, spend };
};

/** Last full month's savings rate against the three before it, when it moved by 10 points or more. */
export const savingsRateChange = (input: InsightInput): Insight[] => {
  const last = shiftMonth(monthOf(input.today), -1);
  const rate = (m: Month) => {
    const { income, spend } = monthFlow(input, m);
    return income > 0 ? ((income - spend) / income) * 100 : null;
  };
  const latest = rate(last);
  const before = [1, 2, 3].map(back => rate(shiftMonth(last, -back))).filter((r): r is number => r !== null);
  if (latest === null || before.length < 2) return [];
  const usual = before.reduce((sum, r) => sum + r, 0) / before.length;
  const delta = latest - usual;
  if (Math.abs(delta) < 10) return [];
  const up = delta > 0;
  return [{
    id: `savingsRate-${monthKey(last)}`,
    kind: 'savingsRate',
    tone: up ? 'positive' : 'attention',
    title: up ? 'You saved more than usual' : 'You saved less than usual',
    metric: `${Math.round(latest)}%`,
    body: `You kept ${Math.round(latest)}% of your income last month, ${up ? 'up' : 'down'} ${Math.round(Math.abs(delta))} points on the ${Math.round(usual)}% of the months before.`,
    page: 'Reports' as Page,
  }];
};

/** What the active subscriptions add up to, with the biggest one and any free trial ending soon. */
export const subscriptionAudit = (input: InsightInput): Insight[] => {
  const active = services(input.recurring).filter(rt => serviceStatus(rt, input.today) === 'active');
  if (active.length < 3) return [];
  const priced = active.map(rt => ({ rt, monthly: input.convert(monthlyEquivalent(rt), rt.currency) }));
  const monthly = round2(priced.reduce((sum, item) => safeAdd(sum, item.monthly), 0));
  if (!(monthly > 0)) return [];
  const biggest = priced.reduce((top, item) => (item.monthly > top.monthly ? item : top), priced[0]);
  const todayStr = input.today.toISOString().slice(0, 10);
  const soon = new Date(input.today.getFullYear(), input.today.getMonth(), input.today.getDate() + 7).toISOString().slice(0, 10);
  const trial = active.find(rt => rt.trialEndsOn && rt.trialEndsOn >= todayStr && rt.trialEndsOn <= soon);
  const parts = [
    `${active.length} subscriptions cost ${input.format(monthly)} a month, ${input.format(round2(monthly * 12))} a year.`,
    `${biggest.rt.merchant || biggest.rt.description} is the biggest at ${input.format(round2(biggest.monthly))} a month.`,
  ];
  if (trial) parts.push(`${trial.merchant || trial.description}'s free trial ends on ${trial.trialEndsOn}.`);
  return [{
    id: `subscriptions-${monthKey(monthOf(input.today))}`,
    kind: 'subscriptions',
    tone: trial ? 'attention' : 'neutral',
    title: 'Check what you subscribe to',
    metric: `${input.format(monthly)}/mo`,
    body: parts.join(' '),
    page: 'Subscriptions',
  }];
};

/** Last full month had the highest positive net savings of the past 6 months. */
export const recordSavingsMonth = (input: InsightInput): Insight[] => {
  const last = shiftMonth(monthOf(input.today), -1);
  const lastFlow = monthFlow(input, last);
  const lastNet = round2(lastFlow.income - lastFlow.spend);
  if (!(lastNet > 0)) return [];

  const priorNets = [1, 2, 3, 4, 5].map(back => {
    const f = monthFlow(input, shiftMonth(last, -back));
    return f.income > 0 || f.spend > 0 ? round2(f.income - f.spend) : null;
  }).filter((n): n is number => n !== null);

  if (priorNets.length < 2) return [];
  if (lastNet <= Math.max(...priorNets)) return [];

  return [{
    id: `recordMonth-${monthKey(last)}`,
    kind: 'recordMonth',
    tone: 'positive',
    title: 'Record savings month',
    metric: input.format(lastNet),
    body: `Net savings of ${input.format(lastNet)} beat the previous ${priorNets.length} months.`,
    page: 'Reports',
  }];
};

/** Last full month income rose >= 15% above the prior 3-month average. */
export const incomeIncrease = (input: InsightInput): Insight[] => {
  const last = shiftMonth(monthOf(input.today), -1);
  const { income: lastInc } = monthFlow(input, last);
  if (!(lastInc > 0)) return [];
  const prior = [1, 2, 3]
    .map(back => monthFlow(input, shiftMonth(last, -back)).income)
    .filter(v => v > 0);
  if (prior.length < 2) return [];
  const avg = prior.reduce((s, v) => safeAdd(s, v), 0) / prior.length;
  const pct = ((lastInc - avg) / avg) * 100;
  if (pct < 15) return [];

  return [{
    id: `incomeIncrease-${monthKey(last)}`,
    kind: 'incomeIncrease',
    tone: 'positive',
    title: 'Income up',
    metric: `+${Math.round(pct)}%`,
    body: `${input.format(round2(lastInc))} last month vs ${input.format(round2(avg))} average.`,
    page: 'Transactions',
  }];
};

/** A single recent purchase that stands out against a usual month's spending. */
export const largePurchaseAlert = (input: InsightInput): Insight[] => {
  const current = monthOf(input.today);
  const { total: monthly } = averageSpendTotal(input, current);
  if (!(monthly > 0)) return [];
  const threshold = Math.max(250, monthly * 0.35);
  const todayIso = input.today.toISOString().slice(0, 10);
  const twoWeeksAgo = new Date(input.today.getFullYear(), input.today.getMonth(), input.today.getDate() - 14)
    .toISOString()
    .slice(0, 10);

  const candidates = input.transactions
    .filter(t => {
      const day = t.date.slice(0, 10);
      return t.type === 'expense' && !t.transferId && !isCorrection(t) && !t.isSplitParent && !t.isCombinedParent && day >= twoWeeksAgo && day <= todayIso;
    })
    .map(t => ({ tx: t, amount: round2(Math.abs(input.convert(t.amount, t.currency))) }))
    .filter(item => item.amount >= threshold)
    .sort((a, b) => b.amount - a.amount);

  const top = candidates[0];
  if (!top) return [];
  const label = (top.tx.merchant || top.tx.description || top.tx.category || 'Purchase').trim();
  return [{
    id: `largePurchase-${top.tx.id}`,
    kind: 'largePurchase',
    tone: 'attention',
    title: label,
    metric: input.format(top.amount),
    body: `Single purchase on ${top.tx.date.slice(0, 10)} (${Math.round((top.amount / monthly) * 100)}% of a typical month).`,
    page: 'Transactions',
  }];
};

const TONE_ORDER: Record<InsightTone, number> = { attention: 0, positive: 1, neutral: 2 };

/** Every card, the ones that need you first. */
export const generateInsights = (input: InsightInput): Insight[] =>
  [
    ...cashFlowWarning(input),
    ...spendingAnomalies(input),
    ...largePurchaseAlert(input),
    ...savingsRateChange(input),
    ...recordSavingsMonth(input),
    ...incomeIncrease(input),
    ...idleCash(input),
    ...subscriptionAudit(input),
  ].sort((a, b) => TONE_ORDER[a.tone] - TONE_ORDER[b.tone]);

/** Without the cards you dismissed. */
export const visibleInsights = (insights: Insight[], dismissed: string[]) => insights.filter(insight => !dismissed.includes(insight.id));
