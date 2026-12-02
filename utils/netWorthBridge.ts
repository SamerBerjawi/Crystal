import type { AccountType, Transaction } from '../types';
import { convertToMain, parseLocalDate, round2, safeAdd, safeSubtract, toLocalISOString } from '../utils';
import { effectiveBalanceEffect } from './balanceEngine';

/*
 * Net worth bridge: what moved your net worth between two dates. It starts from today's net worth and walks back through
 * the transactions the same way the net-worth chart does, so the two always agree. Pure, and tested in
 * tests/unit/netWorthBridge.test.ts.
 *
 * Every step is something Crystal recorded: income, spending, market gains you logged as market adjustments, balance
 * corrections, and money moved to or from accounts outside the selection. Moves between selected accounts cancel out.
 * Amounts use today's exchange rates, so there is no separate currency step.
 */

export type BridgeKind = 'income' | 'spending' | 'market' | 'corrections' | 'transfers';

export interface BridgeDetail {
  label: string;
  amount: number;
  count?: number;
  kind?: 'category' | 'account';
}

export interface BridgeStep {
  kind: BridgeKind;
  label: string;
  /** What this step added to net worth (negative for spending). */
  amount: number;
  count: number;
  /** The biggest contributors, largest first, with the rest folded into "Everything else". */
  details: BridgeDetail[];
}

export interface NetWorthBridge {
  start: string;
  end: string;
  startValue: number;
  endValue: number;
  change: number;
  /** Change as a share of the starting value. Undefined when it started at or below zero. */
  changePct?: number;
  /** Income minus spending in the period. */
  operatingSaved: number;
  /** Share of income kept (income - spending) / income, when income > 0. */
  savingsRate?: number;
  steps: BridgeStep[];
  /** True when any transaction fell in the period. */
  hasActivity: boolean;
}

export interface BridgeInput {
  /** Transactions already limited to what counts for analytics, split parents left out. */
  transactions: Transaction[];
  selectedAccountIds: string[];
  /** Net worth of the selected accounts today, in the main currency. */
  netWorth: number;
  start: Date;
  end: Date;
  today: Date;
  /** Names for the details of market gains, corrections and transfers. */
  accountNames?: Map<string, string>;
  /** Account types for principal-only Loan/Lending balance effects and checking-to-loan interest decomposition. */
  accountTypes?: Map<string, AccountType>;
  /** When true, `netWorth` is already as-of-today (e.g. from `calculateAccountTotals`) so future transactions are not subtracted a second time. */
  netWorthIsAsOfToday?: boolean;
  convert?: (amount: number, currency: Transaction['currency']) => number;
}

const LABELS: Record<BridgeKind, string> = {
  income: 'Income',
  spending: 'Spending',
  market: 'Market gains and losses',
  corrections: 'Balance corrections',
  transfers: 'Moved to or from other accounts',
};
const ORDER: BridgeKind[] = ['income', 'spending', 'market', 'corrections', 'transfers'];
const MAX_DETAILS = 4;

const dayOf = (date: Date) => toLocalISOString(date);

/** Splits a total into its biggest parts, keeping the rest as one line so the parts still add up. */
const topParts = (parts: Map<string, { amount: number; count: number }>, detailKind: 'category' | 'account'): BridgeDetail[] => {
  const sorted = [...parts.entries()]
    .map(([label, entry]) => ({ label, amount: round2(entry.amount), count: entry.count, kind: detailKind }))
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
  if (sorted.length <= MAX_DETAILS + 1) return sorted;
  const head = sorted.slice(0, MAX_DETAILS);
  const tail = sorted.slice(MAX_DETAILS);
  const rest = tail.reduce((sum, part) => safeAdd(sum, part.amount), 0);
  const restCount = tail.reduce((sum, part) => sum + (part.count ?? 0), 0);
  return [...head, { label: 'Everything else', amount: round2(rest), count: restCount }];
};

export const buildNetWorthBridge = (input: BridgeInput): NetWorthBridge => {
  const { transactions, selectedAccountIds, netWorth, today, accountNames, accountTypes } = input;
  const convert = input.convert ?? ((amount: number, currency: Transaction['currency']) => convertToMain(amount, currency));
  const selected = new Set(selectedAccountIds);
  const todayKey = dayOf(today);
  const startKey = dayOf(input.start);
  // A period cannot run past today: the future is a forecast, not something that happened.
  const endKey = dayOf(input.end) > todayKey ? todayKey : dayOf(input.end);

  // Exclude pending bank authorizations from historical net-worth bridge movements.
  const bookedTransactions = transactions.filter(tx => !tx.isPending);

  // A transfer cancels out when every leg of it sits inside the selection, EXCEPT when a Loan or Lending
  // leg carries interest (checking -1200 + loan +650 principal = -550 interest expense on net worth).
  const legs = new Map<string, Transaction[]>();
  bookedTransactions.forEach(tx => { if (tx.transferId) legs.set(tx.transferId, [...(legs.get(tx.transferId) ?? []), tx]); });
  const internal = new Set<string>();
  legs.forEach((group, id) => { if (group.every(tx => selected.has(tx.accountId))) internal.add(id); });

  const signed = (tx: Transaction) => {
    const accType = accountTypes?.get(tx.accountId);
    if (accType && (accType === 'Loan' || accType === 'Lending') && tx.principalAmount != null) {
      const nativeEff = effectiveBalanceEffect(tx, { type: accType, currency: tx.currency });
      return convert(nativeEff, tx.currency);
    }
    const value = Math.abs(convert(tx.amount, tx.currency));
    return tx.type === 'expense' ? -value : value;
  };
  const relevant = bookedTransactions.filter(tx => selected.has(tx.accountId) && !(tx.transferId && internal.has(tx.transferId)));

  // Decompose internal transfers that have a non-zero net worth effect (e.g. Checking -> Loan interest expense,
  // or Lending -> Checking interest income) into explicit bridge movements so Start + Steps === End exactly.
  interface InternalInterestEntry {
    date: string;
    amount: number;
    kind: 'spending' | 'income';
    label: string;
  }
  const internalInterestEntries: InternalInterestEntry[] = [];
  if (accountTypes) {
    internal.forEach(transferId => {
      const group = legs.get(transferId);
      if (!group || group.length < 2) return;
      const hasLoanOrLending = group.some(tx => {
        const t = accountTypes.get(tx.accountId);
        return (t === 'Loan' || t === 'Lending') && tx.principalAmount != null;
      });
      if (!hasLoanOrLending) return;
      const netEffect = round2(group.reduce((sum, tx) => safeAdd(sum, signed(tx)), 0));
      if (Math.abs(netEffect) <= 0.005) return;
      const loanLeg = group.find(tx => {
        const t = accountTypes.get(tx.accountId);
        return t === 'Loan' || t === 'Lending';
      }) ?? group[0];
      const loanType = accountTypes.get(loanLeg.accountId);
      internalInterestEntries.push({
        date: loanLeg.date.slice(0, 10),
        amount: netEffect,
        kind: netEffect < 0 ? 'spending' : 'income',
        label: loanType === 'Lending' ? 'Lending interest' : 'Loan interest',
      });
    });
  }

  const dayStr = (tx: Transaction) => tx.date.slice(0, 10);
  const futureTxDelta = input.netWorthIsAsOfToday
    ? 0
    : safeAdd(
        relevant.filter(tx => dayStr(tx) > todayKey).reduce((sum, tx) => safeAdd(sum, signed(tx)), 0),
        internalInterestEntries.filter(e => e.date > todayKey).reduce((sum, e) => safeAdd(sum, e.amount), 0),
      );
  const afterEnd = safeAdd(
    relevant.filter(tx => dayStr(tx) > endKey && dayStr(tx) <= todayKey).reduce((sum, tx) => safeAdd(sum, signed(tx)), 0),
    internalInterestEntries.filter(e => e.date > endKey && e.date <= todayKey).reduce((sum, e) => safeAdd(sum, e.amount), 0),
  );
  const endValue = round2(safeSubtract(safeSubtract(netWorth, futureTxDelta), afterEnd));

  const inPeriod = relevant.filter(tx => dayStr(tx) >= startKey && dayStr(tx) <= endKey);
  const interestInPeriod = internalInterestEntries.filter(e => e.date >= startKey && e.date <= endKey);
  const kindOf = (tx: Transaction): BridgeKind =>
    tx.transferId ? 'transfers' : tx.isMarketAdjustment ? 'market' : tx.isBalanceAdjustment ? 'corrections' : tx.type === 'income' ? 'income' : 'spending';

  const totals = new Map<BridgeKind, { amount: number; count: number; parts: Map<string, { amount: number; count: number }> }>();
  const addToTotals = (kind: BridgeKind, value: number, label: string) => {
    const entry = totals.get(kind) ?? { amount: 0, count: 0, parts: new Map<string, { amount: number; count: number }>() };
    entry.amount = safeAdd(entry.amount, value);
    entry.count += 1;
    const prevPart = entry.parts.get(label) ?? { amount: 0, count: 0 };
    entry.parts.set(label, { amount: safeAdd(prevPart.amount, value), count: prevPart.count + 1 });
    totals.set(kind, entry);
  };

  inPeriod.forEach(tx => {
    const kind = kindOf(tx);
    const label = kind === 'income' || kind === 'spending'
      ? (tx.category || 'Uncategorized')
      : (accountNames?.get(tx.accountId) ?? 'Account');
    addToTotals(kind, signed(tx), label);
  });
  interestInPeriod.forEach(entry => {
    addToTotals(entry.kind, entry.amount, entry.label);
  });

  const steps: BridgeStep[] = ORDER
    // Income and spending always show, even at zero, so the bridge reads the same from one period to the next.
    .filter(kind => kind === 'income' || kind === 'spending' || (totals.get(kind)?.count ?? 0) > 0)
    .map(kind => {
      const entry = totals.get(kind);
      const detailKind = kind === 'income' || kind === 'spending' ? 'category' : 'account';
      return { kind, label: LABELS[kind], amount: round2(entry?.amount ?? 0), count: entry?.count ?? 0, details: entry ? topParts(entry.parts, detailKind) : [] };
    });

  const change = round2(steps.reduce((sum, step) => safeAdd(sum, step.amount), 0));
  const startValue = round2(safeSubtract(endValue, change));
  const incomeAmt = totals.get('income')?.amount ?? 0;
  const spendingAmt = totals.get('spending')?.amount ?? 0;
  const operatingSaved = round2(safeAdd(incomeAmt, spendingAmt));

  return {
    start: startKey,
    end: endKey,
    startValue,
    endValue,
    change,
    changePct: startValue > 0 ? change / startValue : undefined,
    operatingSaved,
    savingsRate: incomeAmt > 0 ? operatingSaved / incomeAmt : undefined,
    steps,
    hasActivity: inPeriod.length > 0 || interestInPeriod.length > 0,
  };
};

/** One sentence on what drove the change, for the top of the page. */
export const bridgeHeadline = (bridge: NetWorthBridge): { direction: 'up' | 'down' | 'flat'; driver?: BridgeStep } => {
  const direction = Math.abs(bridge.change) < 0.005 ? 'flat' : bridge.change > 0 ? 'up' : 'down';
  if (direction === 'flat') return { direction };
  const sameWay = bridge.steps.filter(step => (direction === 'up' ? step.amount > 0 : step.amount < 0));
  const driver = sameWay.sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))[0];
  return { direction, driver };
};

/** Where each step's bar starts and ends along the shared axis, as the running total before and after it. */
export const bridgeBars = (bridge: NetWorthBridge) => {
  let running = bridge.startValue;
  const bars = bridge.steps.map(step => {
    const from = running;
    running = round2(safeAdd(running, step.amount));
    return { step, from, to: running };
  });
  const points = [bridge.startValue, bridge.endValue, ...bars.flatMap(bar => [bar.from, bar.to])];
  const lo = Math.min(...points);
  const hi = Math.max(...points);
  // The axis hugs the moves, not zero, so a small change against a large balance is still readable.
  const pad = (hi - lo) * 0.2 || Math.abs(hi) * 0.05 || 1;
  const min = lo >= 0 ? Math.max(0, lo - pad) : lo - pad;
  return { bars, min, max: hi + pad, truncated: min > 0 };
};
