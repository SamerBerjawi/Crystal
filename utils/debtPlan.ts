import { safeMultiply, round2 } from '../utils';
import type { Account } from '../types';

/*
 * Debt payoff plans: how long, and how much interest, under three ways of paying the same money.
 * Pure, and tested in tests/unit/debtPlan.test.ts.
 *
 *  - minimums: every debt gets its own payment and nothing more. A debt that is paid off does not hand its payment on.
 *  - avalanche: the whole budget stays the same (all minimums plus the extra), and what is left after the minimums goes
 *    to the debt with the highest rate. Paid-off debts hand their payment on.
 *  - snowball: the same, but to the smallest balance first.
 *
 * Interest accrues monthly at the annual rate divided by 12, on the balance after the last payment.
 */

export interface DebtInput {
  id: string;
  name: string;
  /** Owed today, a positive amount. */
  balance: number;
  /** Annual rate in percent. */
  rate: number;
  /** What is paid each month, at least. */
  minimum: number;
}

export interface PlanDebt extends DebtInput {
  type: Account['type'];
  /** Loans bring their rate and payment from the schedule; other debts need them from you. */
  needsDetails: boolean;
  nativePayment: number;
  /** Whether the user temporarily excluded this debt (e.g., a credit card paid in full monthly). */
  excluded?: boolean;
  /** Whether a manual rate or payment override is active in settings. */
  hasOverride?: boolean;
}

export type Strategy = 'avalanche' | 'snowball' | 'minimums';

export interface PlanOrderStep {
  id: string;
  name: string;
  month: number;
  interestPaid?: number;
}

export interface PlanResult {
  strategy: Strategy;
  /** Months until everything is paid, or null when it never is within the horizon. */
  months: number | null;
  /** The month everything is paid, as YYYY-MM. */
  payoff: string | null;
  /** Interest paid over the plan (to the horizon when it never finishes). */
  interest: number;
  /** In the order they were cleared. Debts still open at the horizon are left out. */
  order: PlanOrderStep[];
  /** Total owed at the end of each month, starting with today at index 0. */
  balances: number[];
  /** Debts whose payment does not even cover their interest, so they only grow under this plan. */
  stuck: string[];
}

export interface PlanComparison {
  extra: number;
  lumpSum: number;
  minimums: PlanResult;
  avalanche: PlanResult;
  snowball: PlanResult;
  /** The strategy with the least interest; avalanche on a tie. */
  cheapest: 'avalanche' | 'snowball';
  /** Interest the extra/rollover saves against paying minimums only, for each strategy. */
  saved: { avalanche: number; snowball: number };
}

export const HORIZON_MONTHS = 600;

const monthKey = (today: Date, months: number) => {
  const d = new Date(today.getFullYear(), today.getMonth() + months, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

export const simulatePlan = (debts: DebtInput[], extra: number, strategy: Strategy, today: Date, lumpSum = 0): PlanResult => {
  const live = debts
    .filter(d => d.balance > 0.005)
    .map(d => ({ ...d, minimum: round2(Math.max(0, d.minimum)), balance: round2(d.balance), postLumpBalance: round2(d.balance), interestPaid: 0 }));
  const extraPerMonth = strategy === 'minimums' ? 0 : round2(Math.max(0, extra));
  const initialLump = strategy === 'minimums' ? 0 : round2(Math.max(0, lumpSum));
  const budget = live.reduce((sum, d) => sum + d.minimum, 0) + extraPerMonth;
  const balances = [round2(live.reduce((sum, d) => sum + d.balance, 0))];
  const order: PlanOrderStep[] = [];
  let interest = 0;
  let month = 0;
  const priority = (a: typeof live[number], b: typeof live[number]) =>
    strategy === 'snowball' ? a.balance - b.balance || b.rate - a.rate : b.rate - a.rate || a.balance - b.balance;

  if (initialLump > 0) {
    let pool = initialLump;
    for (const d of [...live].filter(x => x.balance > 0.005).sort(priority)) {
      if (pool <= 0) break;
      const pay = Math.min(pool, d.balance);
      d.balance = round2(d.balance - pay);
      pool = round2(pool - pay);
      if (d.balance <= 0.005) d.balance = 0;
      if (d.balance === 0 && !order.some(o => o.id === d.id)) {
        order.push({ id: d.id, name: d.name, month: 0, interestPaid: 0 });
      }
    }
    balances[0] = round2(live.reduce((sum, d) => sum + d.balance, 0));
    live.forEach(d => { d.postLumpBalance = d.balance; });
    if (live.every(d => d.balance <= 0.005)) {
      balances[0] = 0;
      return { strategy, months: 0, payoff: monthKey(today, 0), interest: 0, order, balances, stuck: [] };
    }
  }

  while (live.some(d => d.balance > 0.005) && month < HORIZON_MONTHS) {
    month++;
    live.forEach(d => {
      if (d.balance > 0) {
        const charge = round2(safeMultiply(d.balance, d.rate) / 1200);
        d.balance = round2(d.balance + charge);
        d.interestPaid = round2(d.interestPaid + charge);
        interest = round2(interest + charge);
      }
    });
    let pool = strategy === 'minimums' ? 0 : budget;
    if (strategy === 'minimums') {
      live.forEach(d => {
        const pay = Math.min(d.minimum, d.balance);
        d.balance = round2(d.balance - pay);
      });
    } else {
      // Everyone's minimum first, then whatever the budget has left goes down the priority list.
      live.forEach(d => {
        const pay = Math.min(d.minimum, d.balance);
        d.balance = round2(d.balance - pay);
        pool = round2(pool - pay);
      });
      for (const d of [...live].filter(x => x.balance > 0.005).sort(priority)) {
        if (pool <= 0) break;
        const pay = Math.min(pool, d.balance);
        d.balance = round2(d.balance - pay);
        pool = round2(pool - pay);
      }
    }
    live.forEach(d => { if (d.balance <= 0.005 && d.balance !== 0) d.balance = 0; });
    live.forEach(d => {
      if (d.balance === 0 && !order.some(o => o.id === d.id)) {
        order.push({ id: d.id, name: d.name, month, interestPaid: d.interestPaid });
      }
    });
    balances.push(round2(live.reduce((sum, d) => sum + d.balance, 0)));
  }

  const done = live.every(d => d.balance <= 0.005);
  // A debt is stuck when the plan does not finish and the debt fails to make net progress (its balance
  // grew or stayed flat under the actual strategy, minimum, extra payment, and rollover budget).
  const stuck = done
    ? []
    : live
        .filter(d => d.balance > 0.005 && d.balance >= d.postLumpBalance - 0.005)
        .map(d => d.id);
  return { strategy, months: done ? month : null, payoff: done ? monthKey(today, month) : null, interest, order, balances, stuck };
};

export const comparePlans = (debts: DebtInput[], extra: number, today: Date, lumpSum = 0): PlanComparison => {
  const minimums = simulatePlan(debts, extra, 'minimums', today, 0);
  const avalanche = simulatePlan(debts, extra, 'avalanche', today, lumpSum);
  const snowball = simulatePlan(debts, extra, 'snowball', today, lumpSum);
  return {
    extra,
    lumpSum,
    minimums,
    avalanche,
    snowball,
    cheapest: snowball.interest < avalanche.interest - 0.005 ? 'snowball' : 'avalanche',
    saved: { avalanche: round2(minimums.interest - avalanche.interest), snowball: round2(minimums.interest - snowball.interest) },
  };
};
