import type { Invoice } from '../types';
import { assetForLoan, loansForAsset } from './accountLinks';
import { collectSplitParentIds, effectiveBalanceEffect, isRestatedForBalance, roundForCurrency } from './balanceEngine';
import {
  Account,
  BillPayment,
  Category,
  FinancialGoal,
  LoanPaymentOverrides,
  MileageLog,
  RecurringTransaction,
  RecurringTransactionOverride,
  ScheduledPayment,
  SpareChangeSettings,
  Transaction,
} from '../types';
import {
  calculateStatementPeriods,
  calculateTrendLine,
  convertCurrency,
  flattenCategories,
  generateAmortizationSchedule,
  parseLocalDate,
  safeAdd,
  safeDivide,
  safeRound,
  safeSubtract,
  toLocalISOString,
  toLocalISOYearMonth,
} from '../utils';
import { addDays, makeConverter } from './scheduleModel';
import { forecastFromData, forecastRateGaps } from './forecastModel';

export interface TxWithMeta {
  tx: Transaction;
  parsedDate: Date;
  convertedAmount?: number;
}

export interface DetailModelOptions {
  referenceDate?: Date;
  /** Number overload of `resolveRealTodayBalance`: only this account's future items are backed out. */
  accountId?: string;
  showBalanceAdjustments?: boolean;
  rates?: Record<string, number>;
  conversionRates?: Record<string, number>;
}

/**
 * Normalizes either raw Transaction[] or AccountDetail's { tx, parsedDate, convertedAmount }[]
 * into a clean array with dates and amounts converted into `targetCurrency`.
 */
export function normalizeAccountTransactions(
  input: Array<Transaction | TxWithMeta>,
  targetCurrency: Account['currency'],
  options?: DetailModelOptions
): Array<{ tx: Transaction; parsedDate: Date; amountInAccountCurrency: number; dateStr: string }> {
  const showAdjustments = options?.showBalanceAdjustments ?? true;
  const effectiveRates = options?.rates ?? options?.conversionRates;
  const result: Array<{ tx: Transaction; parsedDate: Date; amountInAccountCurrency: number; dateStr: string }> = [];

  for (const item of input) {
    if (!item || typeof item !== 'object') continue;
    const tx = 'tx' in item ? item.tx : item;
    if (!showAdjustments && tx.isBalanceAdjustment) continue;
    const parsedDate = 'parsedDate' in item && item.parsedDate instanceof Date
      ? item.parsedDate
      : parseLocalDate(tx.date);
    const dateStr = toLocalISOString(parsedDate);
    const amountInAccountCurrency = convertCurrency(
      tx.amount,
      tx.currency || targetCurrency,
      targetCurrency,
      effectiveRates
    );
    result.push({ tx, parsedDate, amountInAccountCurrency, dateStr });
  }

  return result;
}

/**
 * BUG-02 & BUG-07 Fix:
 * `account.balance` includes all saved transactions, even future-dated ones.
 * This backs out any transactions dated strictly after `todayStr` in `account.currency`.
 * Supports both:
 *  - `resolveRealTodayBalance(account, transactions, options)`
 *  - `resolveRealTodayBalance(displayBalance, currency, transactions, options)`
 */
export function resolveRealTodayBalance(
  accountOrBalance: Account | number,
  transactionsOrCurrency: Array<Transaction | TxWithMeta> | Account['currency'],
  optionsOrTransactions?: DetailModelOptions | Array<Transaction | TxWithMeta>,
  maybeOptions?: DetailModelOptions
): number {
  const isAccountObj = typeof accountOrBalance === 'object' && accountOrBalance !== null;
  const startingBalance: number = isAccountObj
    ? (accountOrBalance as Account).balance
    : (accountOrBalance as number);
  const targetCurrency = isAccountObj
    ? (accountOrBalance as Account).currency
    : (transactionsOrCurrency as Account['currency']);
  // The number overload filters by `options.accountId`; without it, every future item in the list counts,
  // so callers must pass only that account's transactions.
  const accountId = isAccountObj ? (accountOrBalance as Account).id : undefined;
  const transactions = isAccountObj
    ? (transactionsOrCurrency as Array<Transaction | TxWithMeta>)
    : (optionsOrTransactions as Array<Transaction | TxWithMeta>);
  const options = isAccountObj
    ? (optionsOrTransactions as DetailModelOptions | undefined)
    : maybeOptions;
  const filterId = accountId ?? options?.accountId;

  const ref = options?.referenceDate ?? new Date();
  const todayStr = toLocalISOString(new Date(ref.getFullYear(), ref.getMonth(), ref.getDate()));
  const rawTxs = (transactions || []).filter((item): item is Transaction | TxWithMeta => !!item && typeof item === 'object').map(item => ('tx' in item ? item.tx : item));
  const splitParentIds = collectSplitParentIds(rawTxs);
  const effectiveRates = options?.rates ?? options?.conversionRates;
  const accountForEffect = isAccountObj ? (accountOrBalance as Account) : undefined;
  const normalized = normalizeAccountTransactions(transactions || [], targetCurrency, options);

  let realBalance: number = startingBalance;
  for (const { tx, dateStr, amountInAccountCurrency } of normalized) {
    if (filterId && tx.accountId !== filterId) continue;
    if (isRestatedForBalance(tx, splitParentIds)) continue;
    if (dateStr > todayStr) {
      const effect = accountForEffect
        ? effectiveBalanceEffect(tx, accountForEffect, effectiveRates)
        : amountInAccountCurrency;
      realBalance = safeSubtract(realBalance, effect);
    }
  }
  return roundForCurrency(realBalance, targetCurrency);
}

/**
 * BUG-10 Fix:
 * Bidirectional link resolution between a Loan and its financed Asset (Property or Vehicle).
 */
export function findLinkedLoanForAsset(asset: Account, allAccounts: Account[]): Account | undefined {
  return loansForAsset(asset, allAccounts)[0];
}

export function findLinkedAssetForLoan(loan: Account, allAccounts: Account[]): Account | undefined {
  return assetForLoan(loan, allAccounts);
}

/**
 * Resolves the outstanding principal and total balance on a Loan/Lending account in `targetCurrency`.
 */
export function resolveLoanOutstanding(
  loan: Account,
  allTransactions: Transaction[],
  loanPaymentOverrides: LoanPaymentOverrides = {},
  options?: { showBalanceAdjustments?: boolean; targetCurrency?: Account['currency']; rates?: Record<string, number> }
): {
  outstandingPrincipal: number;
  outstandingInterest: number;
  totalOutstanding: number;
  paidPrincipal: number;
  paidInterest: number;
} {
  const showAdjustments = options?.showBalanceAdjustments ?? true;
  const targetCurrency = options?.targetCurrency ?? loan.currency;
  const effectiveRates = options?.rates ?? (options as DetailModelOptions | undefined)?.conversionRates;
  const filteredTxs = allTransactions.filter(tx => showAdjustments || !tx.isBalanceAdjustment);

  let outstandingPrincipal = 0;
  let outstandingInterest = 0;
  let paidPrincipal = 0;
  let paidInterest = 0;

  if (loan.principalAmount && loan.duration && loan.loanStartDate && loan.interestRate !== undefined) {
    const overrides = loanPaymentOverrides[loan.id] || {};
    const schedule = generateAmortizationSchedule(loan, filteredTxs, overrides);
    const totalScheduledPrincipal = schedule.reduce((s, p) => safeAdd(s, p.principal), 0);
    const totalScheduledInterest = schedule.reduce((s, p) => safeAdd(s, p.interest), 0);
    paidPrincipal = schedule.reduce((s, p) => (p.status === 'Paid' ? safeAdd(s, p.principal) : p.status === 'Partial' ? safeAdd(s, p.actualPrincipal ?? 0) : s), 0);
    paidInterest = schedule.reduce((s, p) => (p.status === 'Paid' ? safeAdd(s, p.interest) : p.status === 'Partial' ? safeAdd(s, p.actualInterest ?? 0) : s), 0);
    outstandingPrincipal = Math.max(0, safeSubtract(totalScheduledPrincipal, paidPrincipal));
    outstandingInterest = Math.max(0, safeSubtract(totalScheduledInterest, paidInterest));
  } else {
    const isLending = loan.type === 'Lending';
    const loanPayments = filteredTxs.filter(
      tx => tx.accountId === loan.id && tx.type === (isLending ? 'expense' : 'income')
    );
    const totalPaid = loanPayments.reduce((s, tx) => {
      const p = tx.principalAmount !== undefined
        ? convertCurrency(tx.principalAmount, tx.currency || loan.currency, loan.currency, effectiveRates)
        : 0;
      const i = tx.interestAmount !== undefined
        ? convertCurrency(tx.interestAmount, tx.currency || loan.currency, loan.currency, effectiveRates)
        : 0;
      const breakdown = safeAdd(p, i);
      const raw = Math.abs(convertCurrency(tx.amount, tx.currency || loan.currency, loan.currency, effectiveRates));
      return safeAdd(s, p > 0 ? p : (breakdown > 0 ? breakdown : raw));
    }, 0);
    paidPrincipal = totalPaid;
    if (loan.totalAmount) {
      outstandingPrincipal = Math.max(0, safeSubtract(loan.totalAmount, totalPaid));
    } else {
      outstandingPrincipal = Math.abs(loan.balance);
    }
  }

  const conv = (v: number) => safeRound(convertCurrency(v, loan.currency, targetCurrency, effectiveRates), 2);
  const outP = conv(outstandingPrincipal);
  const outI = conv(outstandingInterest);

  return {
    outstandingPrincipal: outP,
    outstandingInterest: outI,
    totalOutstanding: safeRound(safeAdd(outP, outI), 2),
    paidPrincipal: conv(paidPrincipal),
    paidInterest: conv(paidInterest),
  };
}

/**
 * Determines whether a transaction represents an interest / yield payout on a Savings account.
 * Flattens hierarchical categories so sub-categories are matched properly.
 */
export function isSavingsInterestTransaction(
  tx: Transaction,
  allCategories: Category[] = []
): boolean {
  if (tx.type !== 'income' || tx.transferId || tx.isBalanceAdjustment || tx.isMarketAdjustment) {
    return false;
  }
  const flat = flattenCategories(allCategories);
  const matchedCat = flat.find(
    c => c.id === tx.category || c.name.toLowerCase() === (tx.category || '').toLowerCase()
  );
  const categoryLabel = (matchedCat ? matchedCat.name : tx.category || '').toLowerCase();
  const parentCat = matchedCat?.parentId
    ? flat.find(c => c.id === matchedCat.parentId)?.name.toLowerCase() || ''
    : '';

  const catMatches =
    /interest|yield|apy|savings bonus|dividend|investment income|investments & dividends/i.test(categoryLabel) ||
    /interest|yield|dividend/i.test(parentCat);

  const textMatches = /\b(interest|apy|yield|dividend|zinsen|intérêts|rente|renten|compound)\b/i.test(
    `${tx.description || ''} ${tx.merchant || ''} ${tx.notes || ''}`
  );

  return catMatches || textMatches;
}

export interface SavingsMonthYieldPoint {
  [key: string]: unknown;
  name: string;
  monthKey: string;
  actual: number;
  accrued: number;
  projected: number;
  value: number;
  isProjected: boolean;
}

/**
 * Monthly rate for an APY (effective annual yield, in %): (1 + APY)^(1/12) − 1.
 * APY / 12 compounded monthly overstates growth (5 % → 5.12 % a year).
 */
/** AT-405: the rate in effect on a day: the latest dated entry on or before it, else today's `apy`. */
export const apyOn = (account: Pick<Account, 'apy' | 'rateHistory'>, day: string): number => {
  const entries = (account.rateHistory ?? []).filter(entry => entry.from <= day).sort((a, b) => a.from.localeCompare(b.from));
  return entries.length ? entries[entries.length - 1].apy : (account.apy ?? 0);
};

/** Today's rate becomes a dated entry when it changes, so earlier months keep the rate they earned. */
export const withRateChange = (previous: Pick<Account, 'apy' | 'rateHistory'> | undefined, nextApy: number | undefined, today: string) => {
  const before = previous?.apy;
  if (!previous || nextApy === undefined || nextApy === before) return previous?.rateHistory;
  const history = previous.rateHistory?.length ? previous.rateHistory : before !== undefined ? [{ from: '0000-01-01', apy: before }] : [];
  return [...history.filter(entry => entry.from !== today), { from: today, apy: nextApy }];
};

export function monthlyRateFromApy(apyPct: number): number {
  const apy = Math.max(0, apyPct || 0) / 100;
  return apy > 0 ? Math.pow(1 + apy, 1 / 12) - 1 : 0;
}

/**
 * Comprehensive Savings Interest & Trajectory Calculator.
 * Fixes:
 *  - `referenceDate` freezing in the past when no transaction occurred in the last 30 days
 *  - `totalInterestYTD` showing 0 when APY > 0 and interest transactions aren't manually logged
 *  - Sub-category hierarchy lookup in `allCategories`
 *  - Pre-`openingDate` months assuming full current balance
 *  - Cross-currency mixing between `EUR` (`convertedAmount`) and `account.currency`
 *  - 90-day `growthIndexPct` division-by-zero (`499,900%`) when balance 90d ago was 0
 */
export function computeSavingsAccountMetrics(
  account: Account,
  transactions: Array<Transaction | TxWithMeta>,
  allCategories: Category[] = [],
  options?: DetailModelOptions
) {
  const apy = Math.max(0, account.apy || 0);
  const ref = options?.referenceDate ?? new Date();
  const refDay = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
  const todayStr = toLocalISOString(refDay);

  const normalized = normalizeAccountTransactions(transactions, account.currency, options).filter(
    t => t.tx.accountId === account.id
  );

  const realTodayBalance = resolveRealTodayBalance(account, transactions, options);
  const monthlyRate = monthlyRateFromApy(apy);
  const projectedAnnualInterest = safeRound((Math.max(0, realTodayBalance) * apy) / 100, 2);
  const projectedMonthlyInterest = safeRound(Math.max(0, realTodayBalance) * monthlyRate, 2);

  // Estimates only cover months after the last recorded payout; earlier months are what the bank paid.
  // (A bank that pays quarterly would otherwise get an estimate plus the real payout for the same months.)
  const lastPayoutMonth = normalized
    .filter(({ tx, dateStr, amountInAccountCurrency }) =>
      dateStr <= todayStr && amountInAccountCurrency > 0 && isSavingsInterestTransaction(tx, allCategories))
    .reduce<string | null>((max, t) => {
      const key = t.dateStr.slice(0, 7);
      return max === null || key > max ? key : max;
    }, null);

  // Determine the earliest date the account was active
  const earliestTxDate = normalized.length > 0
    ? normalized.reduce((min, t) => (t.parsedDate < min ? t.parsedDate : min), normalized[0].parsedDate)
    : null;
  const parsedOpening = account.openingDate ? parseLocalDate(account.openingDate) : null;
  const effectiveOpenDate = parsedOpening && earliestTxDate
    ? (parsedOpening < earliestTxDate ? parsedOpening : earliestTxDate)
    : (parsedOpening || earliestTxDate);
  const effectiveOpenStr = effectiveOpenDate ? toLocalISOString(effectiveOpenDate) : null;

  // Map daily net transaction changes on or before todayStr, skipping pending holds and restated split children.
  const splitParentIds = collectSplitParentIds(normalized.map(item => item.tx));
  const dailyChanges: Record<string, number> = {};
  for (const { tx, dateStr, amountInAccountCurrency } of normalized) {
    if (isRestatedForBalance(tx, splitParentIds)) continue;
    if (dateStr <= todayStr) {
      dailyChanges[dateStr] = safeAdd(dailyChanges[dateStr] || 0, amountInAccountCurrency);
    }
  }

  // Reconstruct daily end-of-day balances going back 370 days from refDay
  const dailyBalances = new Map<string, number>();
  let runningBal = realTodayBalance;
  const cursor = new Date(refDay);
  for (let i = 0; i <= 370; i++) {
    const dStr = toLocalISOString(cursor);
    if (effectiveOpenStr && dStr < effectiveOpenStr) {
      dailyBalances.set(dStr, 0);
    } else {
      dailyBalances.set(dStr, Math.max(0, safeRound(runningBal, 2)));
    }
    const delta = dailyChanges[dStr] || 0;
    runningBal = safeSubtract(runningBal, delta);
    cursor.setDate(cursor.getDate() - 1);
  }

  // Build 12-month interest history ending in refDay's month
  const interestHistory: SavingsMonthYieldPoint[] = [];
  let recordedInterestYTD = 0;
  let accruedInterestYTD = 0;
  let totalInterestYTD = 0;

  for (let i = 11; i >= 0; i--) {
    const monthStart = new Date(refDay.getFullYear(), refDay.getMonth() - i, 1);
    const monthEnd = new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 0);
    const daysInMonth = monthEnd.getDate();
    const monthKey = toLocalISOYearMonth(monthStart);
    const monthLabel = monthStart.toLocaleString('en-US', { month: 'short' });

    // Recorded interest transactions in this calendar month
    const monthInterestTxs = normalized.filter(
      ({ tx, parsedDate }) =>
        parsedDate >= monthStart &&
        parsedDate <= monthEnd &&
        parsedDate <= refDay &&
        isSavingsInterestTransaction(tx, allCategories)
    );
    const actualInterest = safeRound(
      monthInterestTxs.reduce((sum, t) => safeAdd(sum, Math.max(0, t.amountInAccountCurrency)), 0),
      2
    );

    // Average daily balance over active days in this month (up to refDay)
    const lastElapsedDay = monthEnd > refDay ? refDay.getDate() : daysInMonth;
    let sumDailyBal = 0;
    let activeDays = 0;
    for (let dayNum = 1; dayNum <= lastElapsedDay; dayNum++) {
      const d = new Date(monthStart.getFullYear(), monthStart.getMonth(), dayNum);
      const dStr = toLocalISOString(d);
      if (effectiveOpenStr && dStr < effectiveOpenStr) continue;
      const bal = dailyBalances.get(dStr) ?? Math.max(0, realTodayBalance);
      if (bal > 0) {
        sumDailyBal = safeAdd(sumDailyBal, bal);
        activeDays++;
      }
    }

    const avgActiveBalance = activeDays > 0 ? sumDailyBal / activeDays : 0;
    const activeMonthFraction = activeDays / daysInMonth;
    // AT-405: each month earns at the rate it had, not today's.
    const monthApy = apyOn(account, toLocalISOString(monthStart));
    const accruedInterest = monthApy > 0 && activeDays > 0
      ? safeRound(avgActiveBalance * monthlyRateFromApy(monthApy) * activeMonthFraction, 2)
      : 0;

    // Full-month projected interest for the current month (or historical month if active)
    const endOfMonthDateStr = toLocalISOString(monthEnd > refDay ? refDay : monthEnd);
    const monthEndBalance = dailyBalances.get(endOfMonthDateStr) ?? Math.max(0, realTodayBalance);
    const isBeforeOpen = effectiveOpenStr ? toLocalISOString(monthEnd) < effectiveOpenStr : false;
    const projectedForMonth = !isBeforeOpen && apy > 0
      ? safeRound(monthEndBalance * monthlyRate, 2)
      : 0;

    const canEstimate = lastPayoutMonth === null || monthKey > lastPayoutMonth;
    const estimate = canEstimate ? (i === 0 ? projectedForMonth : accruedInterest) : 0;
    const effectiveValue = actualInterest > 0 ? actualInterest : estimate;

    interestHistory.push({
      name: monthLabel,
      monthKey,
      actual: actualInterest,
      accrued: accruedInterest,
      projected: projectedForMonth,
      value: effectiveValue,
      isProjected: actualInterest === 0 && estimate > 0,
    });

    // Accumulate YTD figures for months in the current calendar year
    if (monthStart.getFullYear() === refDay.getFullYear()) {
      recordedInterestYTD = safeAdd(recordedInterestYTD, actualInterest);
      const accruedEstimate = actualInterest > 0 || !canEstimate ? 0 : accruedInterest;
      accruedInterestYTD = safeAdd(accruedInterestYTD, accruedEstimate);
      totalInterestYTD = safeAdd(totalInterestYTD, actualInterest > 0 ? actualInterest : accruedEstimate);
    }
  }

  // Build 90-day balance history ending on refDay
  const raw90d: Array<{ date: string; value: number }> = [];
  const d90 = new Date(refDay);
  for (let i = 0; i <= 90; i++) {
    const dStr = toLocalISOString(d90);
    raw90d.push({
      date: dStr,
      value: dailyBalances.get(dStr) ?? 0,
    });
    d90.setDate(d90.getDate() - 1);
  }
  const chronological90d = raw90d.reverse();
  const trendVals = calculateTrendLine(chronological90d, 'value');
  const balanceHistory = chronological90d.map((item, idx) => ({
    ...item,
    trend: trendVals[idx],
  }));

  // Safe 90-day growth index calculation (no division by 1 when starting from 0!)
  const start90dBalance = balanceHistory[0]?.value ?? 0;
  const end90dBalance = balanceHistory[balanceHistory.length - 1]?.value ?? realTodayBalance;
  const start90dDateStr = balanceHistory[0]?.date ?? todayStr;
  let growthIndexPct = 0;
  if (start90dBalance > 0.01) {
    growthIndexPct = safeRound(((end90dBalance - start90dBalance) / start90dBalance) * 100, 1);
  } else if (end90dBalance > 0) {
    const netInflows90d = normalized
      .filter(t => t.dateStr > start90dDateStr && t.dateStr <= todayStr && !isSavingsInterestTransaction(t.tx, allCategories))
      .reduce((s, t) => safeAdd(s, t.amountInAccountCurrency), 0);
    if (netInflows90d > 0.01) {
      growthIndexPct = safeRound(((end90dBalance - netInflows90d) / netInflows90d) * 100, 1);
    } else {
      growthIndexPct = 0;
    }
  }

  const growthIndexLabel = `${growthIndexPct >= 0 ? '+' : ''}${growthIndexPct.toFixed(1)}%`;

  return {
    apy,
    realTodayBalance,
    projectedAnnualInterest,
    projectedMonthlyInterest,
    totalInterestYTD: safeRound(totalInterestYTD, 2),
    recordedInterestYTD: safeRound(recordedInterestYTD, 2),
    actualInterestYTD: safeRound(recordedInterestYTD, 2),
    accruedInterestYTD: safeRound(accruedInterestYTD, 2),
    interestHistory,
    balanceHistory,
    growthIndexPct,
    growthIndexLabel,
    referenceDate: refDay,
  };
}

/**
 * BUG-13 & BUG-07 Fix:
 * Credit Card metrics driven by the card's statement period and normalized to `account.currency`.
 */
export function computeCreditCardAccountMetrics(
  account: Account,
  transactions: Array<Transaction | TxWithMeta>,
  options?: DetailModelOptions
) {
  const ref = options?.referenceDate ?? new Date();
  const today = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
  const normalized = normalizeAccountTransactions(transactions, account.currency, options).filter(
    t => t.tx.accountId === account.id
  );

  const realTodayBalance = resolveRealTodayBalance(account, transactions, options);
  const creditLimit = Math.max(0, account.creditLimit || 0);
  const balanceOwed = Math.max(0, safeRound(-realTodayBalance, 2));
  const creditSurplus = Math.max(0, safeRound(realTodayBalance, 2));
  const utilization = creditLimit > 0 ? safeRound((balanceOwed / creditLimit) * 100, 1) : 0;
  const availableCredit = safeRound(Math.max(0, creditLimit - balanceOwed) + creditSurplus, 2);
  // What carrying today's balance for a month would cost at the card's APR (simple monthly rate, no compounding).
  const apr = Math.max(0, account.apr || 0);
  const estimatedMonthlyInterest = apr > 0 ? safeRound((balanceOwed * apr) / 1200, 2) : 0;
  const annualFee = Math.max(0, account.annualFee || 0);

  // One period computation. Cycles run from the statement day to the day before the next one;
  // without a statement day, calendar months.
  const periods = account.statementStartDate
    ? calculateStatementPeriods(account.statementStartDate, account.paymentDate || 25, today)
    : null;
  const activeWindowStart = periods ? periods.current.start : new Date(today.getFullYear(), today.getMonth(), 1);
  const activeWindowEnd = periods ? periods.current.end : new Date(today.getFullYear(), today.getMonth() + 1, 0);

  // A payment is money moved in from another account (a transfer), or income in a
  // "payment" category for cards paid by hand. Other income (refunds, cashback) lowers spend.
  const isCardPayment = (tx: Transaction) =>
    !!tx.transferId || /\bpayments?\b/i.test(tx.category || '');

  const cycleSpend = (start: Date, end: Date) => {
    let spent = 0;
    let payments = 0;
    for (const { tx, parsedDate, amountInAccountCurrency } of normalized) {
      if (parsedDate < start || parsedDate > end || tx.isBalanceAdjustment || tx.isMarketAdjustment || tx.isPending) continue;
      const absVal = Math.abs(amountInAccountCurrency);
      if (amountInAccountCurrency < 0) spent = safeAdd(spent, absVal);
      else if (isCardPayment(tx)) payments = safeAdd(payments, absVal);
      else spent = Math.max(0, safeSubtract(spent, absVal));
    }
    return { spent, payments };
  };

  const { spent: totalSpent, payments: totalPayments } = cycleSpend(activeWindowStart, activeWindowEnd);

  // Spend per statement cycle (or calendar month), the six cycles ending with the one that holds today.
  const statementDay = account.statementStartDate || 1;
  const cycleStartFor = (year: number, month: number) =>
    new Date(year, month, Math.min(statementDay, new Date(year, month + 1, 0).getDate()));
  const anchorYear = today.getFullYear();
  let anchorMonth = today.getMonth();
  if (today < cycleStartFor(anchorYear, anchorMonth)) {
    anchorMonth -= 1;
  }
  const spendingHistory: Array<{ name: string; value: number }> = [];
  for (let i = 5; i >= 0; i--) {
    const start = cycleStartFor(anchorYear, anchorMonth - i);
    const nextStart = cycleStartFor(anchorYear, anchorMonth - i + 1);
    const end = new Date(nextStart.getFullYear(), nextStart.getMonth(), nextStart.getDate() - 1);
    const name = start.toLocaleString('en-US', { month: 'short' });
    spendingHistory.push({ name, value: safeRound(cycleSpend(start, end).spent, 2) });
  }

  return {
    realTodayBalance,
    balanceOwed,
    creditSurplus,
    creditBalance: creditSurplus,
    creditLimit,
    utilization,
    availableCredit,
    estimatedMonthlyInterest,
    annualFee,
    totalSpent: safeRound(totalSpent, 2),
    totalPayments: safeRound(totalPayments, 2),
    spendingHistory,
    activeWindowStart,
    activeWindowEnd,
  };
}

/**
 * BUG-12 & BUG-07 Fix:
 * Physical Cash metrics using a true rolling 30-day window for burn rate & runway, in `account.currency`.
 */
export function computeCashAccountMetrics(
  account: Account,
  transactions: Array<Transaction | TxWithMeta>,
  options?: DetailModelOptions
) {
  const ref = options?.referenceDate ?? new Date();
  const today = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
  const startOfMonth = new Date(today.getFullYear(), today.getMonth(), 1);
  const rolling30dStart = new Date(today);
  rolling30dStart.setDate(rolling30dStart.getDate() - 29);

  const normalized = normalizeAccountTransactions(transactions, account.currency, options).filter(
    t => t.tx.accountId === account.id
  );
  const realTodayBalance = resolveRealTodayBalance(account, transactions, options);

  let mtdInflow = 0;
  let mtdOutflow = 0;
  let rolling30dInflow = 0;
  let rolling30dOutflow = 0;
  let lastReplenishment: Date | null = null;

  for (const { tx, parsedDate, amountInAccountCurrency } of normalized) {
    if (parsedDate > today) continue;
    const absVal = Math.abs(amountInAccountCurrency);
    const isInflow = tx.type === 'income' || amountInAccountCurrency > 0;

    if (isInflow && (tx.transferId || tx.category === 'Transfer' || tx.type === 'income')) {
      if (!lastReplenishment || parsedDate > lastReplenishment) {
        lastReplenishment = parsedDate;
      }
    }

    if (parsedDate >= startOfMonth) {
      if (isInflow) mtdInflow = safeAdd(mtdInflow, absVal);
      else mtdOutflow = safeAdd(mtdOutflow, absVal);
    }

    if (parsedDate >= rolling30dStart) {
      if (isInflow) rolling30dInflow = safeAdd(rolling30dInflow, absVal);
      else rolling30dOutflow = safeAdd(rolling30dOutflow, absVal);
    }
  }

  const avgDailySpend = safeDivide(rolling30dOutflow, 30);
  const runwayDays = avgDailySpend > 0 && realTodayBalance > 0
    ? Math.floor(realTodayBalance / avgDailySpend)
    : null;

  let burnRateMessage = 'Stagnant reserve';
  if (realTodayBalance <= 0) {
    burnRateMessage = 'Reserve depleted';
  } else if (avgDailySpend <= 0) {
    burnRateMessage = 'Stagnant reserve';
  } else if (runwayDays !== null) {
    if (runwayDays < 3) burnRateMessage = 'Low reserve warning';
    else if (runwayDays > 60) burnRateMessage = 'Robust liquidity';
    else burnRateMessage = `~${runwayDays} days runway`;
  }

  const flowData: Array<{ name: string; income: number; expense: number }> = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
    const monthKey = d.toLocaleString('en-US', { month: 'short' });
    const mStart = new Date(d.getFullYear(), d.getMonth(), 1);
    const mEnd = new Date(d.getFullYear(), d.getMonth() + 1, 0);

    let inc = 0;
    let exp = 0;
    for (const { parsedDate, amountInAccountCurrency } of normalized) {
      if (parsedDate >= mStart && parsedDate <= mEnd && parsedDate <= today) {
        const absVal = Math.abs(amountInAccountCurrency);
        if (amountInAccountCurrency > 0) inc = safeAdd(inc, absVal);
        else exp = safeAdd(exp, absVal);
      }
    }
    flowData.push({ name: monthKey, income: safeRound(inc, 2), expense: safeRound(exp, 2) });
  }

  return {
    realTodayBalance,
    totalInflow: safeRound(mtdInflow, 2),
    totalOutflow: safeRound(mtdOutflow, 2),
    netChange: safeRound(safeSubtract(mtdInflow, mtdOutflow), 2),
    rolling30dInflow: safeRound(rolling30dInflow, 2),
    rolling30dOutflow: safeRound(rolling30dOutflow, 2),
    avgDailySpend: safeRound(avgDailySpend, 2),
    runwayDays,
    burnRateMessage,
    lastReplenishment,
    flowData,
  };
}

/**
 * BUG-10 Fix:
 * Property metrics that prioritize explicit `account.purchasePrice` over refinanced loan principal.
 */
export function computePropertyAccountMetrics(
  account: Account,
  allAccounts: Account[],
  transactions: Transaction[],
  loanPaymentOverrides: LoanPaymentOverrides = {},
  options?: DetailModelOptions
) {
  const linkedLoan = findLinkedLoanForAsset(account, allAccounts);
  const currentMarketValue = account.balance;

  let outstandingLoanBalance = 0;
  let principalPaidViaLoan = 0;

  if (linkedLoan) {
    const loanStats = resolveLoanOutstanding(linkedLoan, transactions, loanPaymentOverrides, {
      showBalanceAdjustments: options?.showBalanceAdjustments,
      targetCurrency: account.currency,
      rates: options?.rates,
    });
    outstandingLoanBalance = loanStats.outstandingPrincipal;
    principalPaidViaLoan = loanStats.paidPrincipal;
  }

  const downPaymentInPropCurrency = linkedLoan?.downPayment
    ? convertCurrency(linkedLoan.downPayment, linkedLoan.currency, account.currency, options?.rates)
    : 0;
  const loanPrincipalInPropCurrency = linkedLoan?.principalAmount
    ? convertCurrency(linkedLoan.principalAmount, linkedLoan.currency, account.currency, options?.rates)
    : 0;

  // Always prefer explicit `account.purchasePrice` so refinancing doesn't fabricate appreciation!
  const purchasePrice =
    account.purchasePrice !== undefined && account.purchasePrice > 0
      ? account.purchasePrice
      : linkedLoan
        ? safeRound(safeAdd(loanPrincipalInPropCurrency, downPaymentInPropCurrency), 2)
        : 0;

  const marketEquity = safeRound(safeSubtract(currentMarketValue, outstandingLoanBalance), 2);
  const investedEquity = linkedLoan
    ? safeRound(safeAdd(principalPaidViaLoan, downPaymentInPropCurrency), 2)
    : (account.principalOwned || 0);
  const appreciation = purchasePrice > 0 ? safeRound(safeSubtract(currentMarketValue, purchasePrice), 2) : 0;
  const appreciationPercent = purchasePrice > 0 ? safeRound((appreciation / purchasePrice) * 100, 2) : 0;
  const ownershipPercent = currentMarketValue > 0
    ? Math.min(100, Math.max(0, safeRound((marketEquity / currentMarketValue) * 100, 1)))
    : 0;

  const ltv = currentMarketValue > 0
    ? safeRound((outstandingLoanBalance / currentMarketValue) * 100, 1)
    : 0;
  const pricePerSqMeter = account.propertySize && account.propertySize > 0
    ? safeRound(currentMarketValue / account.propertySize, 2)
    : 0;

  return {
    linkedLoan,
    currentMarketValue,
    currentValue: currentMarketValue,
    outstandingLoanBalance,
    loanBalance: outstandingLoanBalance,
    principalPaidViaLoan,
    purchasePrice,
    marketEquity,
    netEquity: marketEquity,
    investedEquity,
    appreciation,
    appreciationPercent,
    ownershipPercent,
    ltv,
    pricePerSqMeter,
  };
}

/**
 * BUG-10 & BUG-11 Fix:
 * Vehicle metrics with bidirectional loan lookup, `account.currentMileage` fallback,
 * baseline start-of-lease odometer subtraction, and clamped lease progress.
 */
export function computeVehicleAccountMetrics(
  account: Account,
  allAccounts: Account[],
  transactions: Transaction[],
  loanPaymentOverrides: LoanPaymentOverrides = {},
  options?: DetailModelOptions
) {
  const ref = options?.referenceDate ?? new Date();
  const linkedLoan = findLinkedLoanForAsset(account, allAccounts);

  let outstandingLoanBalance = 0;
  if (linkedLoan) {
    const loanStats = resolveLoanOutstanding(linkedLoan, transactions, loanPaymentOverrides, {
      showBalanceAdjustments: options?.showBalanceAdjustments,
      targetCurrency: account.currency,
      rates: options?.rates ?? options?.conversionRates,
    });
    outstandingLoanBalance = loanStats.outstandingPrincipal;
  }

  const sortedMileageLogs: MileageLog[] = [...(account.mileageLogs || [])].sort(
    (a, b) => parseLocalDate(a.date).getTime() - parseLocalDate(b.date).getTime()
  );

  const currentMileage = sortedMileageLogs.length > 0
    ? sortedMileageLogs[sortedMileageLogs.length - 1].reading
    : 0;

  let leaseStats: {
    progress: number;
    timeProgress: number;
    mileageStatus: 'Over Budget' | 'Under Budget' | 'On Track';
    mileageDiff: number;
    daysRemaining: number;
    projectedMileage: number;
    proRataExpectedMileage: number;
    totalAllowance: number;
    totalMileageAllowance: number;
    remainingMileage: number;
    distanceDrivenInLease: number;
    drivenMileage: number;
    leaseDrivenMileage: number;
  } | null = null;

  if (account.ownership === 'Leased' && account.leaseStartDate && account.leaseEndDate) {
    const start = parseLocalDate(account.leaseStartDate);
    const end = parseLocalDate(account.leaseEndDate);
    const today = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
    const totalDays = Math.max(1, (end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
    const rawElapsedDays = (today.getTime() - start.getTime()) / (1000 * 60 * 60 * 24);
    const elapsedDays = Math.min(totalDays, Math.max(0, rawElapsedDays));
    const progress = Math.min(100, Math.max(0, safeRound((elapsedDays / totalDays) * 100, 1)));

    // Baseline odometer: the last log on/before the lease start, else the first log after it
    // (a used car leased at 40,000 km starts at 40,000, not 0). No logs: nothing driven yet known.
    const logsOnOrBeforeStart = sortedMileageLogs.filter(
      log => parseLocalDate(log.date).getTime() <= start.getTime()
    );
    const firstLogInLease = sortedMileageLogs.find(
      log => parseLocalDate(log.date).getTime() > start.getTime()
    );
    const baselineOdometer = logsOnOrBeforeStart.length > 0
      ? logsOnOrBeforeStart[logsOnOrBeforeStart.length - 1].reading
      : firstLogInLease?.reading ?? currentMileage;
    const hasMileageData = sortedMileageLogs.length > 0;
    // Pace is measured from the baseline's date: km before the first log in the lease are unknown.
    const baselineTime = logsOnOrBeforeStart.length === 0 && firstLogInLease
      ? parseLocalDate(firstLogInLease.date).getTime()
      : start.getTime();
    const measuredDays = Math.min(totalDays, Math.max(0, (today.getTime() - baselineTime) / (1000 * 60 * 60 * 24)));
    const distanceDrivenInLease = Math.max(0, currentMileage - baselineOdometer);

    let mileageStatus: 'Over Budget' | 'Under Budget' | 'On Track' = 'On Track';
    let mileageDiff = 0;
    let projectedMileage = distanceDrivenInLease;
    let totalAllowance = 0;
    let proRataExpectedMileage = 0;

    if (hasMileageData && account.annualMileageAllowance && account.annualMileageAllowance > 0) {
      const dailyAllowance = account.annualMileageAllowance / 365;
      const expectedMileage = measuredDays * dailyAllowance;
      proRataExpectedMileage = Math.round(expectedMileage);
      const years = totalDays / 365;
      totalAllowance = Math.round(account.annualMileageAllowance * years);
      mileageDiff = Math.round(distanceDrivenInLease - expectedMileage);
      const remainingDays = Math.max(0, totalDays - elapsedDays);
      projectedMileage = measuredDays > 0
        ? Math.round(currentMileage + (distanceDrivenInLease / measuredDays) * remainingDays)
        : currentMileage;

      // Tolerance scales with the allowance: 3 % of the whole lease, at least 500 km.
      const tolerance = Math.max(500, totalAllowance * 0.03);
      if (mileageDiff > tolerance) mileageStatus = 'Over Budget';
      else if (mileageDiff < -tolerance) mileageStatus = 'Under Budget';
    }

    leaseStats = {
      progress,
      timeProgress: progress,
      mileageStatus,
      mileageDiff,
      daysRemaining: Math.max(0, Math.ceil(totalDays - rawElapsedDays)),
      projectedMileage,
      proRataExpectedMileage,
      totalAllowance,
      totalMileageAllowance: totalAllowance,
      remainingMileage: Math.max(0, totalAllowance - distanceDrivenInLease),
      distanceDrivenInLease,
      drivenMileage: distanceDrivenInLease,
      leaseDrivenMileage: distanceDrivenInLease,
    };
  }

  const netEquity = safeRound(safeSubtract(account.balance, outstandingLoanBalance), 2);
  const purchasePrice = account.purchasePrice || 0;
  const depreciation = purchasePrice > 0 ? safeRound(safeSubtract(account.balance, purchasePrice), 2) : 0;

  return {
    linkedLoan,
    outstandingLoanBalance,
    sortedMileageLogs,
    currentMileage,
    leaseStats,
    netEquity,
    ownedStats: {
      currentValue: account.balance,
      purchasePrice,
      depreciation,
      netEquity,
      loanBalance: outstandingLoanBalance,
    },
  };
}

/**
 * Annual money-weighted return (XIRR) of dated cash flows: negative = money in, positive = money out
 * (the current value goes last as a positive flow). Null when it can't be solved.
 */
export function computeXirr(flows: Array<{ date: Date; amount: number }>): number | null {
  if (flows.length < 2 || !flows.some((f) => f.amount < 0) || !flows.some((f) => f.amount > 0)) return null;
  const t0 = flows.reduce((min, f) => (f.date < min ? f.date : min), flows[0].date).getTime();
  const years = flows.map((f) => (f.date.getTime() - t0) / (365.25 * 24 * 60 * 60 * 1000));
  if (Math.max(...years) < 30 / 365.25) return null;
  const npv = (r: number) => flows.reduce((sum, f, i) => sum + f.amount / Math.pow(1 + r, years[i]), 0);
  // Bisection on (-99 %, 1000 %): NPV falls as the rate rises for these flows.
  let lo = -0.99;
  let hi = 10;
  let fLo = npv(lo);
  const fHi = npv(hi);
  if (!Number.isFinite(fLo) || !Number.isFinite(fHi) || fLo * fHi > 0) return null;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const fMid = npv(mid);
    if (Math.abs(fMid) < 1e-7) return mid;
    if (fLo * fMid < 0) hi = mid;
    else {
      lo = mid;
      fLo = fMid;
    }
  }
  return (lo + hi) / 2;
}

/**
 * BUG-14 Fix:
 * Pension metrics calculated consistently in `account.currency` with both cumulative return and CAGR.
 */
export function computePensionAccountMetrics(
  account: Account,
  transactions: Array<Transaction | TxWithMeta>,
  options?: DetailModelOptions
) {
  const ref = options?.referenceDate ?? new Date();
  const today = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
  const currentYear = today.getFullYear();
  // No invented defaults: without a retirement year or an expected return there is no projection.
  const retirementYear: number | null = account.expectedRetirementYear || null;
  const yearsToRetirement: number | null = retirementYear !== null ? Math.max(0, retirementYear - currentYear) : null;
  const expectedReturnPct: number | null = account.apy !== undefined && account.apy !== null && account.apy > 0 ? account.apy : null;

  const normalized = normalizeAccountTransactions(transactions, account.currency, options).filter(
    t => t.tx.accountId === account.id
  );
  const realTodayBalance = resolveRealTodayBalance(account, transactions, options);

  const oneYearAgo = new Date(today.getFullYear() - 1, today.getMonth(), today.getDate());
  let contributions = 0;
  let contributionsLast12Months = 0;

  for (const { tx, parsedDate, amountInAccountCurrency } of normalized) {
    if (parsedDate > today) continue;
    const cat = (tx.category || '').toLowerCase();
    const absVal = Math.abs(amountInAccountCurrency);
    if (tx.type === 'income') {
      if (!tx.isMarketAdjustment && !cat.includes('interest') && !cat.includes('dividend')) {
        contributions = safeAdd(contributions, absVal);
        if (parsedDate >= oneYearAgo) {
          contributionsLast12Months = safeAdd(contributionsLast12Months, absVal);
        }
      }
    } else if (tx.type === 'expense') {
      if (!tx.isMarketAdjustment) {
        contributions = Math.max(0, safeSubtract(contributions, absVal));
      }
    }
  }

  // If no contribution transactions were logged, treat initial balance or principal as base contribution if positive
  const effectiveContributions = contributions > 0 ? contributions : Math.max(0, realTodayBalance);
  const totalGrowth = safeRound(safeSubtract(realTodayBalance, contributions), 2);
  const cumulativeReturn = contributions > 0 ? totalGrowth / contributions : 0;

  // Money-weighted return (XIRR): every contribution and withdrawal on its own date, today's value last.
  const xirrFlows: Array<{ date: Date; amount: number }> = [];
  for (const { tx, parsedDate, amountInAccountCurrency } of normalized) {
    if (parsedDate > today || tx.isMarketAdjustment) continue;
    const cat = (tx.category || '').toLowerCase();
    if (tx.type === 'income' && (cat.includes('interest') || cat.includes('dividend'))) continue;
    const absVal = Math.abs(amountInAccountCurrency);
    if (tx.type === 'income') xirrFlows.push({ date: parsedDate, amount: -absVal });
    else if (tx.type === 'expense') xirrFlows.push({ date: parsedDate, amount: absVal });
  }
  if (realTodayBalance > 0) xirrFlows.push({ date: today, amount: realTodayBalance });
  const annualizedReturn: number | null = contributions > 0 ? computeXirr(xirrFlows) : null;

  const monthlyContributionAvg = safeRound(contributionsLast12Months / 12, 2);

  // Build historical + projected fortune trajectory in `account.currency`
  const openingDate = account.openingDate
    ? parseLocalDate(account.openingDate)
    : new Date(today.getFullYear() - 5, today.getMonth(), 1);
  const monthsToBackfill = Math.max(
    1,
    (today.getFullYear() - openingDate.getFullYear()) * 12 + (today.getMonth() - openingDate.getMonth()) + 1
  );
  const monthlyDataMap = new Map<string, { balance: number; contributions: number }>();

  let currentBal = realTodayBalance;
  let currentContrib = effectiveContributions;

  for (let i = 0; i < monthsToBackfill; i++) {
    const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
    const key = toLocalISOYearMonth(d);
    monthlyDataMap.set(key, {
      balance: safeRound(Math.max(0, currentBal), 2),
      contributions: safeRound(Math.max(0, currentContrib), 2),
    });

    const startOfMonth = new Date(d.getFullYear(), d.getMonth(), 1);
    const endOfMonth = new Date(d.getFullYear(), d.getMonth() + 1, 0);
    const txsInMonth = normalized.filter(t => t.parsedDate >= startOfMonth && t.parsedDate <= endOfMonth && t.parsedDate <= today);
    for (const { tx, amountInAccountCurrency } of txsInMonth) {
      currentBal = safeSubtract(currentBal, amountInAccountCurrency);
      const cat = (tx.category || '').toLowerCase();
      if (tx.type === 'income' && !tx.isMarketAdjustment && !cat.includes('interest') && !cat.includes('dividend')) {
        currentContrib = safeSubtract(currentContrib, Math.abs(amountInAccountCurrency));
      } else if (tx.type === 'expense' && !tx.isMarketAdjustment) {
        currentContrib = safeAdd(currentContrib, Math.abs(amountInAccountCurrency));
      }
    }
  }

  const historicalData = Array.from(monthlyDataMap.entries())
    .map(([date, data]) => ({ date, ...data, type: 'History' as const }))
    .sort((a, b) => a.date.localeCompare(b.date));

  const projectionData: Array<{ date: string; balance: number; contributions: number; type: 'Projection' }> = [];
  let projBalance = realTodayBalance;
  let projContrib = effectiveContributions;
  const monthlyRate = monthlyRateFromApy(expectedReturnPct ?? 0);
  const canProject = yearsToRetirement !== null && expectedReturnPct !== null;
  const monthsToRetire = canProject ? (yearsToRetirement as number) * 12 : 0;
  const step = Math.max(1, Math.floor(monthsToRetire / 24));
  const dProj = new Date(today.getFullYear(), today.getMonth(), 1);

  for (let i = 1; i <= monthsToRetire; i++) {
    projBalance = (projBalance + monthlyContributionAvg) * (1 + monthlyRate);
    projContrib = safeAdd(projContrib, monthlyContributionAvg);
    dProj.setMonth(dProj.getMonth() + 1);
    if (i % step === 0 || i === monthsToRetire) {
      projectionData.push({
        date: toLocalISOYearMonth(dProj),
        balance: safeRound(projBalance, 2),
        contributions: safeRound(projContrib, 2),
        type: 'Projection',
      });
    }
  }

  const chartData = [...historicalData, ...projectionData];
  const projectedValueAtRetirement: number | null =
    canProject && projectionData.length > 0 ? projectionData[projectionData.length - 1].balance : null;
  const monthlyHistory = historicalData.slice(-12).map((h) => ({
    name: h.date.slice(5),
    date: h.date,
    balance: h.balance,
    contributions: h.contributions,
  }));

  return {
    realTodayBalance,
    retirementYear,
    yearsToRetirement,
    totalContributions: safeRound(contributions, 2),
    totalInvested: safeRound(contributions, 2),
    totalGrowth: safeRound(totalGrowth, 2),
    totalReturn: safeRound(totalGrowth, 2),
    cumulativeReturn,
    /** Money-weighted (XIRR); null without enough dated contributions. */
    annualizedReturn,
    annualizedReturnPct: annualizedReturn !== null ? safeRound(annualizedReturn * 100, 2) : null,
    expectedReturnPct,
    monthlyContributionAvg,
    monthlyHistory,
    chartData,
    projectedValueAtRetirement: projectedValueAtRetirement !== null ? safeRound(projectedValueAtRetirement, 2) : null,
    /** What the user must set before a projection can be shown. */
    missingForProjection: {
      retirementYear: retirementYear === null,
      expectedReturn: expectedReturnPct === null,
    },
  };
}

/**
 * BUG-15 & BUG-07 Fix:
 * Spare Change metrics in `account.currency` that separate true micro round-up captures
 * from manual lump-sum top-ups so `avgRoundUp` and `biggestRoundUp` stay accurate.
 */
export function isRoundUpCapture(tx: Transaction, amountInAccountCurrency: number): boolean {
  if (tx.type !== 'income' || tx.isMarketAdjustment || tx.isBalanceAdjustment) return false;
  const txAny = tx as { isRoundUp?: boolean; roundUpTransactionId?: string };
  if (txAny.roundUpTransactionId || txAny.isRoundUp) return true;
  const text = `${tx.description || ''} ${tx.merchant || ''} ${tx.category || ''}`.toLowerCase();
  if (/round[- ]?up|spare change|micro[- ]?sav/i.test(text)) return true;
  // Micro-transfers <= 10 units are treated as round-ups when not explicitly tagged as salary/manual deposit
  return Math.abs(amountInAccountCurrency) > 0 && Math.abs(amountInAccountCurrency) <= 10;
}

export function computeSpareChangeAccountMetrics(
  account: Account,
  allAccountsOrTransactions: Account[] | Array<Transaction | TxWithMeta>,
  maybeTransactions?: Array<Transaction | TxWithMeta> | DetailModelOptions,
  maybeOptions?: DetailModelOptions
) {
  const hasAccountsArg =
    Array.isArray(allAccountsOrTransactions) &&
    Array.isArray(maybeTransactions);
  const allAccounts = hasAccountsArg ? (allAccountsOrTransactions as Account[]) : [];
  const transactions = hasAccountsArg
    ? (maybeTransactions as Array<Transaction | TxWithMeta>)
    : (allAccountsOrTransactions as Array<Transaction | TxWithMeta>);
  const options = hasAccountsArg
    ? maybeOptions
    : (maybeTransactions as DetailModelOptions | undefined);

  const sourceAccount = allAccounts.find(a => a.id === account.linkedAccountId);
  const ref = options?.referenceDate ?? new Date();
  const today = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
  const currentMonthStart = new Date(today.getFullYear(), today.getMonth(), 1);

  const normalized = normalizeAccountTransactions(transactions, account.currency, options).filter(
    t => t.tx.accountId === account.id
  );
  const realTodayBalance = resolveRealTodayBalance(account, transactions, options);

  let totalRoundUpSaved = 0;
  let totalRoundUps = 0;
  let thisMonthSaved = 0;
  let biggestRoundUp = 0;
  let manualDeposits = 0;

  for (const { tx, parsedDate, amountInAccountCurrency } of normalized) {
    if (parsedDate > today) continue;
    const absVal = Math.abs(amountInAccountCurrency);
    if (tx.type === 'income' && !tx.isMarketAdjustment) {
      if (isRoundUpCapture(tx, amountInAccountCurrency)) {
        totalRoundUpSaved = safeAdd(totalRoundUpSaved, absVal);
        totalRoundUps++;
        if (absVal > biggestRoundUp) biggestRoundUp = absVal;
        if (parsedDate >= currentMonthStart) {
          thisMonthSaved = safeAdd(thisMonthSaved, absVal);
        }
      } else {
        manualDeposits = safeAdd(manualDeposits, absVal);
      }
    }
  }

  const totalSaved = totalRoundUpSaved > 0 ? totalRoundUpSaved : Math.max(0, realTodayBalance);
  const avgRoundUp = totalRoundUps > 0 ? safeRound(totalRoundUpSaved / totalRoundUps, 2) : 0;

  const monthlyData: Array<{ name: string; value: number }> = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
    const monthKey = d.toLocaleString('en-US', { month: 'short' });
    const startOfMonth = new Date(d.getFullYear(), d.getMonth(), 1);
    const endOfMonth = new Date(d.getFullYear(), d.getMonth() + 1, 0);

    const monthTotal = normalized
      .filter(
        t =>
          t.parsedDate >= startOfMonth &&
          t.parsedDate <= endOfMonth &&
          t.parsedDate <= today &&
          isRoundUpCapture(t.tx, t.amountInAccountCurrency)
      )
      .reduce((sum, t) => safeAdd(sum, Math.abs(t.amountInAccountCurrency)), 0);

    monthlyData.push({ name: monthKey, value: safeRound(monthTotal, 2) });
  }

  const coffeesSaved = Math.floor(Math.max(0, totalSaved) / 4.5);

  return {
    sourceAccount,
    realTodayBalance,
    totalSaved: safeRound(totalSaved, 2),
    totalRoundUpSaved: safeRound(totalRoundUpSaved, 2),
    manualDeposits: safeRound(manualDeposits, 2),
    manualDepositsTotal: safeRound(manualDeposits, 2),
    totalRoundUps,
    avgRoundUp,
    thisMonthSaved: safeRound(thisMonthSaved, 2),
    biggestRoundUp: safeRound(biggestRoundUp, 2),
    monthlyData,
    coffeesSaved,
  };
}

export type AccountArchetypeId =
  | 'operating'
  | 'yield_pot'
  | 'credit_card'
  | 'loan'
  | 'physical_asset';

/**
 * Maps any Account to one of the 5 Unified Detail Archetypes.
 */
export function resolveAccountArchetype(account: Account): AccountArchetypeId {
  if (account.type === 'Savings') return 'yield_pot';
  if (
    account.type === 'Investment' &&
    (account.subType === 'Pension Fund' || account.subType === 'Spare Change')
  ) {
    return 'yield_pot';
  }
  if (account.type === 'Credit Card') return 'credit_card';
  if (account.type === 'Loan' || account.type === 'Lending') return 'loan';
  if (account.type === 'Property' || account.type === 'Vehicle') return 'physical_asset';
  return 'operating';
}

/* ── Loan payment plan changes (Phase 4.2) ──────────────────────────────── */

export type LoanOverrides = Record<number, Partial<ScheduledPayment>>;

/**
 * One change to one installment, keeping the installment's other changes: a key set to
 * `undefined` is removed, `'clear'` removes the whole installment's changes, and an installment
 * left with no changes is dropped. Same shapes as the classic payment plan:
 * defer = `{ status: 'Deferred', deferralType }`, edit = `{ totalPayment, principal, interest }`.
 */
export function applyLoanOverride(
  overrides: LoanOverrides,
  paymentNumber: number,
  patch: Partial<ScheduledPayment> | 'clear'
): LoanOverrides {
  const next: LoanOverrides = { ...overrides };
  if (patch === 'clear') {
    delete next[paymentNumber];
    return next;
  }
  const merged: Partial<ScheduledPayment> = { ...(next[paymentNumber] || {}) };
  for (const [key, value] of Object.entries(patch) as [keyof ScheduledPayment, unknown][]) {
    if (value === undefined) delete merged[key];
    else (merged as Record<string, unknown>)[key] = value;
  }
  // Ending a deferral also ends its kind.
  if (merged.status !== 'Deferred') delete merged.deferralType;
  if (Object.keys(merged).length === 0) delete next[paymentNumber];
  else next[paymentNumber] = merged;
  return next;
}

/** What has been changed on an installment, for its badges. */
export function loanOverrideKinds(override?: Partial<ScheduledPayment>): Array<'skipped' | 'interest_only' | 'edited' | 'extra'> {
  if (!override) return [];
  const kinds: Array<'skipped' | 'interest_only' | 'edited' | 'extra'> = [];
  if (override.status === 'Deferred') kinds.push(override.deferralType === 'interest_only' ? 'interest_only' : 'skipped');
  if (override.status !== 'Deferred' && (override.totalPayment !== undefined || override.principal !== undefined || override.interest !== undefined)) {
    kinds.push('edited');
  }
  if ((override.extraPrincipal || 0) > 0) kinds.push('extra');
  return kinds;
}

/* ── Detail page tabs (Phase 4.1, Q10, N21) ─────────────────────────────── */

export type AccountDetailTabId = 'overview' | 'plan' | 'valuations' | 'activity' | 'details';

export interface AccountDetailTab {
  id: AccountDetailTabId;
  label: string;
  icon: 'dashboard' | 'calendar' | 'chartLine' | 'transactions' | 'info';
}

/**
 * The body tabs for an account page. Every archetype gets Overview · Activity · Details;
 * loans add a Payment plan (only with a schedule), property and vehicles a Valuations tab.
 */
export function detailTabsFor(account: Account, archetype: AccountArchetypeId): AccountDetailTab[] {
  const tabs: AccountDetailTab[] = [{ id: 'overview', label: 'Overview', icon: 'dashboard' }];
  const hasSchedule = !!(account.principalAmount && account.duration && account.loanStartDate && account.interestRate !== undefined);
  if (archetype === 'loan' && hasSchedule) tabs.push({ id: 'plan', label: 'Payment plan', icon: 'calendar' });
  if (archetype === 'physical_asset') {
    tabs.push({ id: 'valuations', label: account.type === 'Vehicle' ? 'Valuations & logs' : 'Valuations', icon: 'chartLine' });
  }
  tabs.push({ id: 'activity', label: 'Activity', icon: 'transactions' });
  tabs.push({ id: 'details', label: 'Details', icon: 'info' });
  return tabs;
}

/**
 * Which tab to open: the URL hash (`#plan`) wins, then the tab last used on this kind of
 * account, then Overview. Anything that is not a tab of this account falls through.
 */
export function resolveDetailTab(
  tabs: AccountDetailTab[],
  hash: string | null | undefined,
  remembered: string | null | undefined
): AccountDetailTabId {
  const ids = new Set(tabs.map((t) => t.id));
  const fromHash = (hash || '').replace(/^#/, '');
  if (ids.has(fromHash as AccountDetailTabId)) return fromHash as AccountDetailTabId;
  if (remembered && ids.has(remembered as AccountDetailTabId)) return remembered as AccountDetailTabId;
  return 'overview';
}

export interface OperatingAccountOptions extends DetailModelOptions {
  recurringTransactions?: RecurringTransaction[];
  recurringTransactionOverrides?: RecurringTransactionOverride[];
  billsAndPayments?: BillPayment[];
  invoices?: Invoice[];
  financialGoals?: FinancialGoal[];
  /** Goals counted in the forecast, as chosen on Forecast. Every goal when left out. */
  activeGoalIds?: string[];
  loanPaymentOverrides?: LoanPaymentOverrides;
  allCategories?: Category[];
}

/**
 * Archetype 1: Operating & Liquid Accounts (`Checking`, `Cash`, `Other Assets`/`Liabilities`)
 * Computes `realTodayBalance`, 14-day `safeToSpend`, 30-day `lowestBalanceForecast`,
 * `avgMonthlySpend`, 6-month `inflowOutflow6m`, `topCategories90d`, and `upcomingPayments`.
 */
export function computeOperatingAccountMetrics(
  account: Account,
  allAccounts: Account[],
  allTransactions: Transaction[],
  options: OperatingAccountOptions = {}
) {
  const ref = options.referenceDate ?? new Date();
  const todayStart = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
  const effectiveRates = options.rates ?? options.conversionRates;

  const accountTxs = allTransactions.filter((tx) => tx.accountId === account.id);
  const normalized = normalizeAccountTransactions(accountTxs, account.currency, options);
  const realTodayBalance = resolveRealTodayBalance(account, accountTxs, options);

  // 3-month average monthly spend
  const threeMonthsAgo = new Date(todayStart.getFullYear(), todayStart.getMonth() - 3, 1);
  const endOfLastMonth = new Date(todayStart.getFullYear(), todayStart.getMonth(), 0);
  const totalSpend3Months = normalized
    .filter((t) => t.parsedDate >= threeMonthsAgo && t.parsedDate <= endOfLastMonth)
    .reduce((sum, { tx, amountInAccountCurrency }) => {
      if (amountInAccountCurrency < 0 && !tx.transferId) {
        return safeAdd(sum, Math.abs(amountInAccountCurrency));
      }
      return sum;
    }, 0);
  const avgMonthlySpend = safeRound(totalSpend3Months / 3, 2);

  const contextAccounts = allAccounts.length > 0 ? allAccounts : [account];
  const goals = options.financialGoals ?? [];
  const forecast = forecastFromData({
    recurring: options.recurringTransactions ?? [],
    overrides: options.recurringTransactionOverrides ?? [],
    bills: options.billsAndPayments ?? [],
    invoices: options.invoices,
    accounts: contextAccounts,
    transactions: allTransactions,
    loanPaymentOverrides: options.loanPaymentOverrides,
  }, [account], goals, options.activeGoalIds ?? goals.map(g => g.id), todayStart,
    addDays(todayStart, 30), makeConverter(account.currency, effectiveRates));

  const cutoff = toLocalISOString(addDays(todayStart, 14));
  const upcomingPayments = forecast.events.flatMap(event => {
    const leg = event.legs.find(l => l.accountId === account.id && l.amount < 0);
    if (!leg || event.date > cutoff || event.kind === 'goal') return [];
    return [{ date: event.date, description: event.description, amount: -leg.amount,
      isRecurring: event.kind !== 'bill' && event.kind !== 'ledger' }];
  });
  const upcomingOutflows14d = upcomingPayments.reduce((sum, p) => safeAdd(sum, p.amount), 0);
  const safeToSpend = safeRound(safeSubtract(realTodayBalance, upcomingOutflows14d), 2);
  const lowestBalanceForecast = safeRound(Math.min(realTodayBalance, ...forecast.days.map(day => day.byAccount[account.id])), 2);

  // 6-month inflow vs outflow bar chart
  const inflowOutflow6m: Array<{ name: string; income: number; expense: number; net: number }> = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(todayStart.getFullYear(), todayStart.getMonth() - i, 1);
    const name = d.toLocaleString('en-US', { month: 'short' });
    const mStart = new Date(d.getFullYear(), d.getMonth(), 1);
    const mEnd = new Date(d.getFullYear(), d.getMonth() + 1, 0);
    let inc = 0;
    let exp = 0;
    for (const { parsedDate, amountInAccountCurrency } of normalized) {
      if (parsedDate >= mStart && parsedDate <= mEnd && parsedDate <= todayStart) {
        if (amountInAccountCurrency >= 0) inc = safeAdd(inc, amountInAccountCurrency);
        else exp = safeAdd(exp, Math.abs(amountInAccountCurrency));
      }
    }
    inflowOutflow6m.push({
      name,
      income: safeRound(inc, 2),
      expense: safeRound(exp, 2),
      net: safeRound(safeSubtract(inc, exp), 2),
    });
  }

  // Top spending categories in last 90 days
  const cutoff90d = new Date(todayStart);
  cutoff90d.setDate(cutoff90d.getDate() - 90);
  const flatCats = flattenCategories(options.allCategories || []);
  const catSums = new Map<string, number>();
  let total90dOutflow = 0;
  for (const { tx, parsedDate, amountInAccountCurrency } of normalized) {
    if (
      parsedDate >= cutoff90d &&
      parsedDate <= todayStart &&
      amountInAccountCurrency < 0 &&
      !tx.transferId
    ) {
      const matched = flatCats.find(
        (c) => c.id === tx.category || c.name.toLowerCase() === (tx.category || '').toLowerCase()
      );
      const label = matched ? matched.name : tx.category || 'Uncategorized';
      const absAmt = Math.abs(amountInAccountCurrency);
      catSums.set(label, safeAdd(catSums.get(label) || 0, absAmt));
      total90dOutflow = safeAdd(total90dOutflow, absAmt);
    }
  }
  const topCategories90d = Array.from(catSums.entries())
    .map(([category, amount]) => ({
      category,
      amount: safeRound(amount, 2),
      pct: total90dOutflow > 0 ? safeRound((amount / total90dOutflow) * 100, 1) : 0,
    }))
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 6);

  const linkedCreditCards = contextAccounts.filter(
    (acc) => acc.type === 'Credit Card' && acc.settlementAccountId === account.id
  );
  const linkedGoals = (options.financialGoals || []).filter(
    (g) => g.paymentAccountId === account.id
  );

  return {
    realTodayBalance,
    safeToSpend,
    missingForecastRates: forecastRateGaps(forecast, [account], effectiveRates, account.currency),
    upcomingOutflows14d: safeRound(upcomingOutflows14d, 2),
    lowestBalanceForecast,
    avgMonthlySpend,
    inflowOutflow6m,
    topCategories90d,
    upcomingPayments: upcomingPayments.slice(0, 8),
    linkedCreditCards,
    linkedGoals,
  };
}

/**
 * Interactive Compounding Estimator for `Savings` and `Pension Fund` accounts.
 */
export function computeCompoundingProjection(params: {
  initialBalance: number;
  monthlyDeposit: number;
  apy: number;
  years: number;
}): {
  finalBalance: number;
  totalPrincipal: number;
  totalInterestEarned: number;
  yearlySeries: Array<{ year: number; principal: number; interest: number; balance: number }>;
} {
  const initial = Math.max(0, params.initialBalance || 0);
  const monthly = Math.max(0, params.monthlyDeposit || 0);
  const apy = Math.max(0, params.apy || 0);
  const years = Math.max(1, Math.min(50, Math.round(params.years || 1)));
  const monthlyRate = monthlyRateFromApy(apy);

  let balance = initial;
  let principal = initial;
  const yearlySeries: Array<{ year: number; principal: number; interest: number; balance: number }> = [];

  for (let y = 1; y <= years; y++) {
    for (let m = 1; m <= 12; m++) {
      balance = (balance + monthly) * (1 + monthlyRate);
      principal = safeAdd(principal, monthly);
    }
    const balRounded = safeRound(balance, 2);
    const prinRounded = safeRound(principal, 2);
    yearlySeries.push({
      year: y,
      principal: prinRounded,
      interest: safeRound(Math.max(0, balRounded - prinRounded), 2),
      balance: balRounded,
    });
  }

  const finalBalance = yearlySeries[yearlySeries.length - 1]?.balance ?? initial;
  const totalPrincipal = yearlySeries[yearlySeries.length - 1]?.principal ?? initial;
  const totalInterestEarned = safeRound(Math.max(0, finalBalance - totalPrincipal), 2);

  return {
    finalBalance,
    totalPrincipal,
    totalInterestEarned,
    yearlySeries,
  };
}

/**
 * Archetype 4: Loan & Lending Account Metrics + Early-Payoff Simulator.
 */
export function computeLoanAccountMetrics(
  account: Account,
  allAccounts: Account[],
  transactions: Transaction[],
  loanPaymentOverrides: Record<number, Partial<ScheduledPayment>> = {},
  options: DetailModelOptions = {}
) {
  const showAdjustments = options.showBalanceAdjustments ?? true;
  const effectiveRates = options.rates ?? options.conversionRates;
  const filteredTxs = transactions.filter((tx) => showAdjustments || !tx.isBalanceAdjustment);

  const schedule = generateAmortizationSchedule(account, filteredTxs, loanPaymentOverrides);
  const totalScheduledPrincipal = schedule.reduce((sum, p) => safeAdd(sum, p.principal), 0);
  const totalScheduledInterest = schedule.reduce((sum, p) => safeAdd(sum, p.interest), 0);

  const totalPaidPrincipal = schedule.reduce(
    (acc, p) => (p.status === 'Paid' ? safeAdd(acc, p.principal) : p.status === 'Partial' ? safeAdd(acc, p.actualPrincipal ?? 0) : acc),
    0
  );
  const totalPaidInterest = schedule.reduce(
    (acc, p) => (p.status === 'Paid' ? safeAdd(acc, p.interest) : p.status === 'Partial' ? safeAdd(acc, p.actualInterest ?? 0) : acc),
    0
  );

  const outstandingPrincipal = Math.max(0, safeSubtract(totalScheduledPrincipal, totalPaidPrincipal));
  const outstandingInterest = Math.max(0, safeSubtract(totalScheduledInterest, totalPaidInterest));
  const totalOutstanding = safeRound(safeAdd(outstandingPrincipal, outstandingInterest), 2);

  const totalPrincipal =
    account.principalAmount || account.totalAmount || totalScheduledPrincipal || 1;
  const progressPercent = Math.min(
    100,
    Math.max(0, safeRound((totalPaidPrincipal / totalPrincipal) * 100, 1))
  );

  const linkedAsset = findLinkedAssetForLoan(account, allAccounts);
  let ltv = 0;
  let marketEquity = 0;
  if (linkedAsset) {
    const assetValue = convertCurrency(
      linkedAsset.balance,
      linkedAsset.currency,
      account.currency,
      effectiveRates
    );
    if (assetValue > 0) ltv = safeRound((outstandingPrincipal / assetValue) * 100, 1);
    marketEquity = safeRound(safeSubtract(assetValue, outstandingPrincipal), 2);
  }

  const equity = safeRound(safeAdd(totalPaidPrincipal, account.downPayment || 0), 2);
  const nextScheduledPayment =
    schedule.find((p) => p.status === 'Overdue' || p.status === 'Upcoming') || null;
  const lastActivePayment =
    [...schedule].reverse().find((p) => p.totalPayment > 0) || schedule[schedule.length - 1];
  const payoffDate = lastActivePayment ? parseLocalDate(lastActivePayment.date) : null;

  return {
    schedule,
    totalPrincipal: safeRound(totalPrincipal, 2),
    totalPaidPrincipal: safeRound(totalPaidPrincipal, 2),
    totalPaidInterest: safeRound(totalPaidInterest, 2),
    outstandingPrincipal: safeRound(outstandingPrincipal, 2),
    outstandingInterest: safeRound(outstandingInterest, 2),
    totalOutstanding,
    progressPercent,
    linkedAsset,
    ltv,
    equity,
    marketEquity,
    nextScheduledPayment,
    payoffDate,
  };
}

/**
 * Simulates the effect of adding an extra recurring monthly principal payment and/or
 * a one-time lump sum on a Loan's payoff date and total lifetime interest.
 */
export function simulateExtraLoanPayment(
  account: Account,
  transactions: Transaction[],
  loanPaymentOverrides: Record<number, Partial<ScheduledPayment>> = {},
  extraMonthlyPayment = 0,
  oneTimeLumpSum = 0
): {
  monthsSaved: number;
  interestSaved: number;
  newPayoffDate: string | null;
  baselineTotalInterest: number;
  acceleratedTotalInterest: number;
} {
  const baseSchedule = generateAmortizationSchedule(account, transactions, loanPaymentOverrides);
  const baseActive = baseSchedule.filter((p) => p.totalPayment > 0);
  const baselineTotalInterest = safeRound(
    baseActive.reduce((s, p) => safeAdd(s, p.interest), 0),
    2
  );

  if (extraMonthlyPayment <= 0 && oneTimeLumpSum <= 0) {
    return {
      monthsSaved: 0,
      interestSaved: 0,
      newPayoffDate: baseActive[baseActive.length - 1]?.date ?? null,
      baselineTotalInterest,
      acceleratedTotalInterest: baselineTotalInterest,
    };
  }

  const simOverrides: Record<number, Partial<ScheduledPayment>> = { ...loanPaymentOverrides };
  let appliedLump = false;
  for (const p of baseSchedule) {
    if (p.status === 'Upcoming' || p.status === 'Overdue') {
      const existingExtra = simOverrides[p.paymentNumber]?.extraPrincipal || 0;
      const lumpForThisPeriod = !appliedLump ? Math.max(0, oneTimeLumpSum) : 0;
      appliedLump = true;
      simOverrides[p.paymentNumber] = {
        ...simOverrides[p.paymentNumber],
        extraPrincipal: safeAdd(existingExtra, safeAdd(Math.max(0, extraMonthlyPayment), lumpForThisPeriod)),
      };
    }
  }

  const accelSchedule = generateAmortizationSchedule(account, transactions, simOverrides);
  const accelActive = accelSchedule.filter((p) => p.totalPayment > 0);
  const acceleratedTotalInterest = safeRound(
    accelActive.reduce((s, p) => safeAdd(s, p.interest), 0),
    2
  );

  return {
    monthsSaved: Math.max(0, baseActive.length - accelActive.length),
    interestSaved: safeRound(Math.max(0, baselineTotalInterest - acceleratedTotalInterest), 2),
    newPayoffDate: accelActive[accelActive.length - 1]?.date ?? null,
    baselineTotalInterest,
    acceleratedTotalInterest,
  };
}

/**
 * Archetype 5: Property Operating Cashflow & Rental Yield Calculator.
 */
export function computePropertyHoldingCashflow(account: Account) {
  const annualize = (amount: number | undefined, freq: Account['rentalIncomeFrequency'], defaultFreq: 'monthly' | 'yearly') => {
    const val = Math.max(0, amount || 0);
    if (val === 0) return 0;
    const f = freq || defaultFreq;
    if (f === 'monthly') return safeRound(val * 12, 2);
    if (f === 'weekly') return safeRound(val * 52, 2);
    if (f === 'biweekly') return safeRound(val * 26, 2);
    if (f === 'daily') return safeRound(val * 365, 2);
    return safeRound(val, 2);
  };

  const annualRentalIncome = annualize(account.rentalIncomeAmount, account.rentalIncomeFrequency, 'monthly');
  const monthlyRentalIncome = safeRound(annualRentalIncome / 12, 2);

  const annualPropertyTax = Math.max(0, account.propertyTaxAmount || 0);
  const annualInsurance = annualize(account.insuranceAmount, account.insuranceFrequency, 'yearly');
  const annualHoa = annualize(account.hoaFeeAmount, account.hoaFeeFrequency, 'monthly');
  const monthlyHoa = safeRound(annualHoa / 12, 2);

  const totalAnnualExpenses = safeRound(
    safeAdd(annualPropertyTax, safeAdd(annualInsurance, annualHoa)),
    2
  );
  const totalMonthlyExpenses = safeRound(totalAnnualExpenses / 12, 2);

  const annualNetCashflow = safeRound(safeSubtract(annualRentalIncome, totalAnnualExpenses), 2);
  const monthlyNetCashflow = safeRound(annualNetCashflow / 12, 2);

  const marketValue = Math.max(0, account.balance || 0);
  const grossRentalYieldPct =
    marketValue > 0 ? safeRound((annualRentalIncome / marketValue) * 100, 2) : 0;
  const netRentalYieldPct =
    marketValue > 0 ? safeRound((annualNetCashflow / marketValue) * 100, 2) : 0;

  return {
    monthlyRentalIncome,
    annualRentalIncome,
    annualPropertyTax,
    annualInsurance,
    monthlyHoa,
    annualHoa,
    totalAnnualExpenses,
    totalMonthlyExpenses,
    annualNetCashflow,
    monthlyNetCashflow,
    grossRentalYieldPct,
    netRentalYieldPct,
  };
}

// Whole-word matches on category names (and, on the vehicle's own account, descriptions):
// "ev" in "Revolut", "gas" in "Las Vegas" or "tax" in "taxi" must not count.
const VEHICLE_FUEL_RE = /\b(fuel|petrol|diesel|gasoline|gas station|charging|supercharger|ev charging)\b/i;
const VEHICLE_MAINTENANCE_RE = /\b(service|servicing|repairs?|maintenance|tyres?|tires?|oil change|mechanic|inspection|mot|car wash)\b/i;
const VEHICLE_INSURANCE_TAX_RE = /\b(insurance|road tax|vehicle tax|car tax|registration|tolls?|parking)\b/i;
// A category on another account only counts toward this vehicle when it is clearly about a car.
const VEHICLE_CATEGORY_RE = /\b(car|cars|vehicle|auto|automotive|fuel|petrol|diesel|gasoline|charging|parking|tolls?)\b/i;

/**
 * Total cost of ownership for a vehicle over one window: from the first mileage log
 * (else purchase / lease start) to today. Costs come from the vehicle's own account and,
 * when it is the only open vehicle, from vehicle categories on any other account.
 * Depreciation and distance use the same window.
 */
export function computeVehicleTcoMetrics(
  account: Account,
  transactions: Array<Transaction | TxWithMeta>,
  options: DetailModelOptions & { allAccounts?: Account[] } = {}
) {
  const sortedLogs = [...(account.mileageLogs || [])].sort(
    (a, b) => parseLocalDate(a.date).getTime() - parseLocalDate(b.date).getTime()
  );
  const windowStart = sortedLogs[0]?.date || account.purchaseDate || account.leaseStartDate || '';
  const otherVehicles = (options.allAccounts || []).filter(
    (a) => a.type === 'Vehicle' && a.status !== 'closed' && a.id !== account.id
  );
  const includeOtherAccounts = !!options.allAccounts && otherVehicles.length === 0;

  const normalized = normalizeAccountTransactions(transactions, account.currency, options).filter((t) => {
    if (windowStart && t.dateStr < windowStart) return false;
    if (t.tx.accountId === account.id) return true;
    return includeOtherAccounts && VEHICLE_CATEGORY_RE.test(t.tx.category || '');
  });

  let fuelSpend = 0;
  let maintenanceSpend = 0;
  let insuranceTaxSpend = 0;
  let otherOperatingSpend = 0;

  for (const { tx, amountInAccountCurrency } of normalized) {
    if (amountInAccountCurrency >= 0 || tx.transferId || tx.isBalanceAdjustment) continue;
    const absAmt = Math.abs(amountInAccountCurrency);
    const text =
      tx.accountId === account.id
        ? `${tx.category || ''} ${tx.description || ''} ${tx.merchant || ''}`
        : tx.category || '';
    if (VEHICLE_FUEL_RE.test(text)) {
      fuelSpend = safeAdd(fuelSpend, absAmt);
    } else if (VEHICLE_MAINTENANCE_RE.test(text)) {
      maintenanceSpend = safeAdd(maintenanceSpend, absAmt);
    } else if (VEHICLE_INSURANCE_TAX_RE.test(text)) {
      insuranceTaxSpend = safeAdd(insuranceTaxSpend, absAmt);
    } else {
      otherOperatingSpend = safeAdd(otherOperatingSpend, absAmt);
    }
  }

  const totalOperatingSpend = safeRound(
    safeAdd(safeAdd(fuelSpend, maintenanceSpend), safeAdd(insuranceTaxSpend, otherOperatingSpend)),
    2
  );

  // Value at the window start: the last valuation on/before it, else the purchase price.
  const valuations = [...(account.priceHistory || [])].sort((a, b) => a.date.localeCompare(b.date));
  const startValuation = windowStart
    ? [...valuations].reverse().find((v) => v.date <= windowStart)?.price
    : undefined;
  const startValue = startValuation ?? account.purchasePrice ?? 0;
  const depreciation =
    startValue > account.balance ? safeRound(safeSubtract(startValue, account.balance), 2) : 0;
  const totalCostOfOwnership = safeRound(safeAdd(totalOperatingSpend, depreciation), 2);

  // Distance only between logs; one log says nothing about km driven in the window.
  const distanceTrackedKm =
    sortedLogs.length >= 2
      ? Math.max(0, sortedLogs[sortedLogs.length - 1].reading - sortedLogs[0].reading)
      : 0;

  const costPerKm =
    distanceTrackedKm > 0 ? safeRound(totalCostOfOwnership / distanceTrackedKm, 2) : null;

  return {
    fuelSpend: safeRound(fuelSpend, 2),
    maintenanceSpend: safeRound(maintenanceSpend, 2),
    insuranceTaxSpend: safeRound(insuranceTaxSpend, 2),
    otherOperatingSpend: safeRound(otherOperatingSpend, 2),
    totalOperatingSpend,
    depreciation,
    totalCostOfOwnership,
    distanceTrackedKm,
    costPerKm,
    windowStart,
  };
}

export interface EnrichedMileageLog extends MileageLog {
  deltaKm: number;
  daysElapsed: number;
  kmPerDay: number;
}

/**
 * Enriches odometer mileage logs with distance deltas, elapsed days, and daily pace (km/day).
 */
export function enrichMileageLogsWithDeltas(mileageLogs: MileageLog[] = []): EnrichedMileageLog[] {
  const sorted = [...mileageLogs].sort(
    (a, b) => parseLocalDate(a.date).getTime() - parseLocalDate(b.date).getTime()
  );
  return sorted.map((log, idx) => {
    if (idx === 0) {
      return { ...log, deltaKm: 0, daysElapsed: 0, kmPerDay: 0 };
    }
    const prev = sorted[idx - 1];
    const deltaKm = Math.max(0, log.reading - prev.reading);
    const msDiff = parseLocalDate(log.date).getTime() - parseLocalDate(prev.date).getTime();
    const daysElapsed = Math.max(1, Math.round(msDiff / (1000 * 60 * 60 * 24)));
    const kmPerDay = safeRound(deltaKm / daysElapsed, 1);
    return { ...log, deltaKm, daysElapsed, kmPerDay };
  });
}

/**
 * Validates that a new or edited mileage log reading is monotonically non-decreasing
 * relative to adjacent chronological entries.
 */
export function validateMileageReading(
  mileageLogs: MileageLog[],
  date: string,
  reading: number,
  editingId?: string
): { valid: boolean; error?: string } {
  if (!date || Number.isNaN(reading) || reading < 0) {
    return { valid: false, error: 'Please enter a valid date and non-negative odometer reading.' };
  }
  const targetTime = parseLocalDate(date).getTime();
  const others = mileageLogs.filter((l) => l.id !== editingId);
  for (const log of others) {
    const t = parseLocalDate(log.date).getTime();
    if (t < targetTime && reading < log.reading) {
      return {
        valid: false,
        error: `Odometer reading (${reading.toLocaleString()} km) cannot be lower than earlier reading of ${log.reading.toLocaleString()} km on ${log.date}.`,
      };
    }
    if (t > targetTime && reading > log.reading) {
      return {
        valid: false,
        error: `Odometer reading (${reading.toLocaleString()} km) cannot exceed later reading of ${log.reading.toLocaleString()} km on ${log.date}.`,
      };
    }
  }
  return { valid: true };
}

/**
 * Parses CSV/TSV or whitespace-separated lines (`YYYY-MM-DD, reading`) for Batch Mileage Import.
 */
export function parseBatchMileageInput(
  rawText: string
): Array<{ date: string; reading: number; valid: boolean; rawLine: string }> {
  return rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((rawLine) => {
      const dateMatch = rawLine.match(/\b(\d{4}-\d{2}-\d{2})\b/);
      const date = dateMatch ? dateMatch[1] : '';
      const remainder = date ? rawLine.replace(date, '').trim() : rawLine;
      // Match first number token (allowing thousand-separator commas like 13,500 or decimals)
      const numMatch = remainder.match(/(?:^|[,;\t\s])(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\b/);
      const reading = numMatch ? Number(numMatch[1].replace(/,/g, '')) : NaN;
      const valid = /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(reading) && reading >= 0;
      return { date, reading: valid ? reading : 0, valid, rawLine };
    });
}

/**
 * 3-of-4 Loan Auto-Calculator for `AccountFormSheet`:
 * Given any 3 of `{ principal, annualRate, durationMonths, monthlyPayment }`, solves the 4th.
 */
export function solveLoanParameter(
  params: {
    principal?: number;
    annualRate?: number;
    durationMonths?: number;
    monthlyPayment?: number;
  },
  targetField: 'monthlyPayment' | 'principal' | 'durationMonths' | 'annualRate'
): number | null {
  const P = params.principal ?? 0;
  const r = (params.annualRate ?? 0) / 100 / 12;
  const n = params.durationMonths ?? 0;
  const M = params.monthlyPayment ?? 0;

  if (targetField === 'monthlyPayment') {
    if (P <= 0 || n <= 0) return null;
    if (r <= 0) return safeRound(P / n, 2);
    const factor = Math.pow(1 + r, n);
    return safeRound((P * (r * factor)) / (factor - 1), 2);
  }

  if (targetField === 'principal') {
    if (M <= 0 || n <= 0) return null;
    if (r <= 0) return safeRound(M * n, 2);
    const factor = Math.pow(1 + r, n);
    return safeRound((M * (factor - 1)) / (r * factor), 2);
  }

  if (targetField === 'durationMonths') {
    if (P <= 0 || M <= 0) return null;
    if (r <= 0) return Math.ceil(P / M);
    if (M <= P * r) return null; // Payment doesn't cover monthly interest
    const months = Math.log(M / (M - P * r)) / Math.log(1 + r);
    return Math.max(1, Math.round(months));
  }

  if (targetField === 'annualRate') {
    if (P <= 0 || n <= 0 || M <= 0) return null;
    if (M * n <= P) return 0;
    // Binary search for monthly rate r in [0, 1]
    let low = 0;
    let high = 1;
    for (let iter = 0; iter < 60; iter++) {
      const mid = (low + high) / 2;
      const factor = Math.pow(1 + mid, n);
      const estM = (P * (mid * factor)) / (factor - 1);
      if (estM > M) high = mid;
      else low = mid;
    }
    return safeRound(((low + high) / 2) * 12 * 100, 2);
  }

  return null;
}


export interface ExtraPaymentResult {
  monthsSaved: number;
  interestSaved: number;
  monthsLeft: number;
}

const monthsToClear = (balance: number, monthlyRate: number, payment: number) => {
  let remaining = balance;
  let months = 0;
  let interest = 0;
  while (remaining > 0 && months < 1200) {
    const charge = remaining * monthlyRate;
    if (payment <= charge) return { months: Infinity, interest: Infinity };
    interest += charge;
    remaining = remaining + charge - payment;
    months += 1;
  }
  return { months, interest };
};

/** "What if you paid extra?" (D-039): the time and interest saved by adding to each monthly payment. */
export function computeExtraPaymentSavings(balance: number, annualRatePercent: number, monthlyPayment: number, extra: number): ExtraPaymentResult {
  const rate = annualRatePercent / 100 / 12;
  const current = monthsToClear(balance, rate, monthlyPayment);
  const faster = monthsToClear(balance, rate, monthlyPayment + extra);
  if (!isFinite(current.months) || !isFinite(faster.months)) return { monthsSaved: 0, interestSaved: 0, monthsLeft: isFinite(faster.months) ? faster.months : 0 };
  return {
    monthsSaved: current.months - faster.months,
    interestSaved: safeRound(current.interest - faster.interest, 2),
    monthsLeft: faster.months,
  };
}

export interface PensionScenarioPoint {
  [key: string]: unknown;
  date: Date;
  monthKey: string;
  year: string;
  value: number;
  contributed: number;
  growth: number;
  conservative?: number;
  optimistic?: number;
  isProjection: boolean;
}

export interface PensionYearlyBar {
  [key: string]: unknown;
  year: string;
  contributed: number;
  growth: number;
  balance: number;
}

export interface PensionScenarioResult {
  points: PensionScenarioPoint[];
  todayIndex: number;
  yearlyBars: PensionYearlyBar[];
  projectedAtRetirement: number;
  totalContributionsAtRetirement: number;
  totalGrowthAtRetirement: number;
  growthSharePct: number;
  crossoverYear: string | null;
  sustainableMonthlyDrawdown: number;
}

/**
 * Interactive Pension Growth & Projection model:
 * stitches historical monthly balance/contribution points to a configurable forward projection
 * (custom monthly contribution, expected annual return, retirement year, and optional ±return bands).
 */
export function computePensionScenarioProjection(params: {
  currentBalance: number;
  currentContributions: number;
  historicalData: Array<{ date: string; balance: number; contributions: number }>;
  monthlyContribution: number;
  annualReturnPct: number;
  retirementYear: number;
  showBand?: boolean;
  bandSpreadPct?: number;
  referenceDate?: Date;
}): PensionScenarioResult {
  const ref = params.referenceDate ?? new Date();
  const today = new Date(ref.getFullYear(), ref.getMonth(), 1);
  const currentYear = today.getFullYear();
  const targetYear = Math.max(currentYear + 1, Math.min(currentYear + 50, Math.round(params.retirementYear || currentYear + 20)));
  const monthlyContrib = Math.max(0, params.monthlyContribution || 0);
  const annualPct = Math.max(0, Math.min(25, params.annualReturnPct ?? 0));
  const spread = Math.max(0.5, params.bandSpreadPct ?? 2);
  const showBand = params.showBand ?? true;

  // Sample historical data at year-end + most recent point so chart point count stays responsive across decades.
  const sortedHist = [...params.historicalData].sort((a, b) => a.date.localeCompare(b.date));
  const sampledHist = sortedHist.filter((item, index) => item.date.endsWith('-12') || index === sortedHist.length - 1 || sortedHist.length <= 24);

  const points: PensionScenarioPoint[] = sampledHist.map(item => {
    const mk = item.date.slice(0, 7);
    const val = safeRound(Math.max(0, item.balance), 2);
    const contrib = safeRound(Math.max(0, item.contributions), 2);
    return {
      date: parseLocalDate(`${mk}-01`),
      monthKey: mk,
      year: mk.slice(0, 4),
      value: val,
      contributed: contrib,
      growth: safeRound(Math.max(0, val - contrib), 2),
      isProjection: false,
    };
  });

  const baseContrib = Math.max(0, params.currentContributions || (sampledHist.at(-1)?.contributions ?? params.currentBalance));
  const startBal = Math.max(0, params.currentBalance);
  if (points.length === 0) {
    const mk = toLocalISOYearMonth(today);
    points.push({
      date: today,
      monthKey: mk,
      year: mk.slice(0, 4),
      value: safeRound(startBal, 2),
      contributed: safeRound(baseContrib, 2),
      growth: safeRound(Math.max(0, startBal - baseContrib), 2),
      isProjection: false,
    });
  }

  const todayIndex = points.length - 1;
  if (showBand) {
    points[todayIndex].conservative = points[todayIndex].value;
    points[todayIndex].optimistic = points[todayIndex].value;
  }

  const midRate = monthlyRateFromApy(annualPct);
  const lowRate = monthlyRateFromApy(Math.max(0, annualPct - spread));
  const highRate = monthlyRateFromApy(annualPct + spread);

  let bal = startBal;
  let balLow = startBal;
  let balHigh = startBal;
  let contrib = baseContrib;
  const cursor = new Date(today.getFullYear(), today.getMonth(), 1);
  const totalMonths = Math.max(1, (targetYear - currentYear) * 12 + (11 - today.getMonth()));

  for (let m = 1; m <= totalMonths && m <= 600; m += 1) {
    bal = (bal + monthlyContrib) * (1 + midRate);
    balLow = (balLow + monthlyContrib) * (1 + lowRate);
    balHigh = (balHigh + monthlyContrib) * (1 + highRate);
    contrib = safeAdd(contrib, monthlyContrib);
    cursor.setMonth(cursor.getMonth() + 1);

    const isDec = cursor.getMonth() === 11;
    const isEnd = m === totalMonths;
    if (isDec || isEnd) {
      const mk = toLocalISOYearMonth(cursor);
      const valRounded = safeRound(bal, 2);
      const contribRounded = safeRound(contrib, 2);
      points.push({
        date: new Date(cursor.getFullYear(), cursor.getMonth(), 1),
        monthKey: mk,
        year: mk.slice(0, 4),
        value: valRounded,
        contributed: contribRounded,
        growth: safeRound(Math.max(0, valRounded - contribRounded), 2),
        ...(showBand ? { conservative: safeRound(balLow, 2), optimistic: safeRound(balHigh, 2) } : {}),
        isProjection: true,
      });
    }
  }

  const yearMap = new Map<string, PensionYearlyBar>();
  for (const pt of points) {
    yearMap.set(pt.year, {
      year: pt.year,
      contributed: pt.contributed,
      growth: pt.growth,
      balance: pt.value,
    });
  }
  const allYears = Array.from(yearMap.values()).sort((a, b) => a.year.localeCompare(b.year));
  const barStep = allYears.length > 20 ? Math.ceil(allYears.length / 20) : 1;
  const yearlyBars = allYears.filter((_, idx) => idx % barStep === 0 || idx === allYears.length - 1);

  const last = points[points.length - 1];
  const projectedAtRetirement = last?.value ?? safeRound(startBal, 2);
  const totalContributionsAtRetirement = last?.contributed ?? safeRound(baseContrib, 2);
  const totalGrowthAtRetirement = safeRound(Math.max(0, projectedAtRetirement - totalContributionsAtRetirement), 2);
  const growthSharePct = projectedAtRetirement > 0 ? safeRound((totalGrowthAtRetirement / projectedAtRetirement) * 100, 1) : 0;
  const crossover = points.find(pt => pt.contributed > 0 && pt.growth >= pt.contributed);

  return {
    points,
    todayIndex,
    yearlyBars,
    projectedAtRetirement,
    totalContributionsAtRetirement,
    totalGrowthAtRetirement,
    growthSharePct,
    crossoverYear: crossover ? crossover.year : null,
    sustainableMonthlyDrawdown: safeRound((projectedAtRetirement * 0.04) / 12, 2),
  };
}

export interface SpareChangeEquivalent {
  id: string;
  label: string;
  pluralLabel: string;
  icon: string;
  unitPrice: number;
  count: number;
  thisMonthCount: number;
  progressPct: number;
  amountToNext: number;
  isCustom?: boolean;
}

export interface SpareChangeMilestone {
  id: string;
  title: string;
  description: string;
  icon: string;
  unlocked: boolean;
  progressPct: number;
  badgeText: string;
}

export interface SpareChangeGamification {
  equivalents: SpareChangeEquivalent[];
  milestones: SpareChangeMilestone[];
  unlockedCount: number;
  nextMilestone: SpareChangeMilestone | null;
  activeMonthStreak: number;
  projectedYearlySavings: number;
}

export const SPARE_CHANGE_DEFAULT_EQUIVALENTS: Array<{
  id: string;
  label: string;
  pluralLabel: string;
  icon: string;
  defaultPrice: number;
}> = [
  { id: 'coffee', label: 'Coffee', pluralLabel: 'coffees', icon: 'coffee', defaultPrice: 4.5 },
  { id: 'streaming', label: 'Streaming month', pluralLabel: 'streaming months', icon: 'tv', defaultPrice: 12 },
  { id: 'cinema', label: 'Cinema ticket', pluralLabel: 'cinema tickets', icon: 'videocam', defaultPrice: 14 },
  { id: 'book', label: 'Paperback book', pluralLabel: 'books', icon: 'menu_book', defaultPrice: 15 },
  { id: 'dinner', label: 'Dinner out', pluralLabel: 'dinners out', icon: 'restaurant', defaultPrice: 45 },
  { id: 'weekend', label: 'Weekend getaway', pluralLabel: 'weekend trips', icon: 'flight', defaultPrice: 250 },
];

/**
 * Translates spare-change savings into relatable real-world equivalents, savings streak momentum,
 * and unlockable milestones using the user's personalized unit prices when set.
 */
export function buildSpareChangeGamification(
  metrics: {
    totalSaved: number;
    thisMonthSaved: number;
    totalRoundUps: number;
    monthlyData: Array<{ name: string; value: number }>;
  },
  settings?: SpareChangeSettings
): SpareChangeGamification {
  const totalSaved = Math.max(0, metrics.totalSaved || 0);
  const thisMonthSaved = Math.max(0, metrics.thisMonthSaved || 0);
  const totalRoundUps = Math.max(0, metrics.totalRoundUps || 0);

  const catalog: Array<{ id: string; label: string; pluralLabel: string; icon: string; unitPrice: number; isCustom?: boolean }> =
    SPARE_CHANGE_DEFAULT_EQUIVALENTS.map(item => ({
      id: item.id,
      label: item.label,
      pluralLabel: item.pluralLabel,
      icon: item.icon,
      unitPrice: Math.max(0.5, settings?.customPrices?.[item.id] ?? item.defaultPrice),
    }));

  if (settings?.customItem?.label?.trim() && (settings.customItem.unitPrice ?? 0) > 0) {
    const label = settings.customItem.label.trim();
    catalog.unshift({
      id: 'custom',
      label,
      pluralLabel: label,
      icon: settings.customItem.icon || 'sparkles',
      unitPrice: Math.max(0.5, settings.customItem.unitPrice),
      isCustom: true,
    });
  }

  const equivalents: SpareChangeEquivalent[] = catalog.map(item => {
    const count = Math.floor(totalSaved / item.unitPrice);
    const thisMonthCount = Math.floor(thisMonthSaved / item.unitPrice);
    const remainder = Math.max(0, totalSaved - count * item.unitPrice);
    const progressPct = safeRound(Math.min(100, (remainder / item.unitPrice) * 100), 1);
    const amountToNext = safeRound(Math.max(0, item.unitPrice - remainder), 2);
    return {
      id: item.id,
      label: item.label,
      pluralLabel: item.pluralLabel,
      icon: item.icon,
      unitPrice: item.unitPrice,
      count,
      thisMonthCount,
      progressPct,
      amountToNext,
      isCustom: item.isCustom,
    };
  });

  // Count consecutive active months ending with this month (or the prior month if this month is still empty).
  let activeMonthStreak = 0;
  const monthly = metrics.monthlyData || [];
  let startIdx = monthly.length - 1;
  if (startIdx > 0 && monthly[startIdx].value <= 0 && monthly[startIdx - 1].value > 0) {
    startIdx -= 1;
  }
  for (let i = startIdx; i >= 0; i -= 1) {
    if (monthly[i].value > 0) activeMonthStreak += 1;
    else break;
  }

  const monthAvg = monthly.length > 0 ? monthly.reduce((sum, m) => safeAdd(sum, Math.max(0, m.value)), 0) / monthly.length : 0;
  const projectedYearlySavings = safeRound(monthAvg * 12, 2);

  const milestoneDefs: Array<{
    id: string;
    title: string;
    description: string;
    icon: string;
    current: number;
    target: number;
  }> = [
    { id: 'first_drop', title: 'First Drop', description: 'Capture your first automatic round-up', icon: 'sparkles', current: totalRoundUps, target: 1 },
    { id: 'habit_25', title: 'Daily Habit', description: 'Reach 25 spare-change captures', icon: 'piggy', current: totalRoundUps, target: 25 },
    { id: 'club_100', title: 'Century Club', description: 'Complete 100 automatic round-ups', icon: 'award', current: totalRoundUps, target: 100 },
    { id: 'saved_100', title: 'Triple Digits', description: 'Accumulate 100 from spare change', icon: 'coins_stacked', current: totalSaved, target: 100 },
    { id: 'saved_500', title: 'Five Hundred', description: 'Build up 500 in micro-savings', icon: 'award', current: totalSaved, target: 500 },
    { id: 'streak_3', title: '3-Month Streak', description: 'Save from round-ups 3 months in a row', icon: 'flame', current: activeMonthStreak, target: 3 },
  ];

  const milestones: SpareChangeMilestone[] = milestoneDefs.map(def => {
    const unlocked = def.current >= def.target;
    const progressPct = safeRound(Math.min(100, Math.max(0, (def.current / def.target) * 100)), 0);
    return {
      id: def.id,
      title: def.title,
      description: def.description,
      icon: def.icon,
      unlocked,
      progressPct,
      badgeText: unlocked ? 'Unlocked' : `${progressPct}%`,
    };
  });

  const unlockedCount = milestones.filter(m => m.unlocked).length;
  const nextMilestone = milestones.find(m => !m.unlocked) ?? null;

  return {
    equivalents,
    milestones,
    unlockedCount,
    nextMilestone,
    activeMonthStreak,
    projectedYearlySavings,
  };
}

/**
 * ACC-03: today's value after a valuation is added or removed. It changes only when the latest valuation dated today or
 * earlier changes; an older or future-dated entry joins the history and leaves today's value alone (including a value
 * you set without a history entry). When the latest one is removed and none is left, `fallback` stands.
 */
export const valueAfterValuationChange = (
  before: readonly { date: string; price: number }[],
  after: readonly { date: string; price: number }[],
  current: number,
  today: string,
  fallback = current,
): number => {
  const latest = (history: readonly { date: string; price: number }[]) =>
    [...history].filter(entry => entry.date.slice(0, 10) <= today).sort((a, b) => a.date.localeCompare(b.date)).pop();
  const was = latest(before);
  const now = latest(after);
  if (was?.date === now?.date && was?.price === now?.price) return current;
  return now ? now.price : fallback;
};

/**
 * AT-405: a monthly interest income for the forecast, to confirm in the usual form, or null when there is no rate or
 * one is already planned for this account (a recurring income that reads as interest), so interest is never counted twice.
 */
export function plannedInterestDraft(account: Account, monthlyInterest: number, recurring: readonly RecurringTransaction[], today: Date) {
  if (!(account.apy && account.apy > 0) || monthlyInterest <= 0) return null;
  const planned = recurring.some(rt => rt.type === 'income' && rt.accountId === account.id && /interest|yield|zinsen|intérêts|rente/i.test(`${rt.description} ${rt.category ?? ''}`));
  if (planned) return null;
  const first = new Date(today.getFullYear(), today.getMonth() + 1, 1);
  const start = toLocalISOString(first);
  return {
    accountId: account.id, description: 'Interest', category: 'Interest', type: 'income' as const, amount: Math.round(monthlyInterest * 100) / 100,
    currency: account.currency, frequency: 'monthly' as const, startDate: start, nextDueDate: start, weekendAdjustment: 'on' as const,
  };
}
