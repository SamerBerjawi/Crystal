import type { Account, ScheduledPayment, Transaction } from '../types';
import { convertCurrency, generateAmortizationSchedule, parseLocalDate, safeRound, safeSubtract } from '../utils';
import { currencyDigits } from './currencies';

/**
 * Authoritative Loan & Lending payment breakdown engine (FIX-001).
 *
 * Resolves principal and interest for a loan/lending payment using the account's
 * amortization schedule (including prior payments, deferred/interest-only installments,
 * extra principal, and custom payment overrides) rather than estimating interest from
 * today's balance.
 */

export interface LoanPaymentBreakdownInput {
  account: Account;
  transactionDate: string;
  /** Positive payment amount in `paymentCurrency` (defaults to `account.currency`). Omit to use scheduled installment total. */
  paymentAmount?: number | null;
  transactions: Transaction[];
  /** Per-account overrides (`loanPaymentOverrides[account.id]`). */
  paymentOverrides?: Record<number, Partial<ScheduledPayment>>;
  /** Explicit 1-based installment number, when known (e.g. triggered from Payment Plan or Schedule). */
  installmentNumber?: number;
  /** Transaction being edited — excluded from the schedule so it never recalculates against its own prior effect. */
  editingTransactionId?: string;
  /** Transfer group being edited — excludes both legs of the edited transfer. */
  editingTransferId?: string;
  /** Currency of `paymentAmount` (defaults to `account.currency`). Result is returned in this currency. */
  paymentCurrency?: string;
  /** Deterministic reference date for schedule status calculation. */
  referenceDate?: Date;
}

export interface LoanPaymentBreakdownResult {
  principal: number;
  interest: number;
  totalPayment: number;
  currency: string;
  /** How the breakdown was derived. */
  source: 'schedule' | 'zero_interest' | 'fallback';
  installmentNumber?: number;
  installmentDate?: string;
  scheduledTotal?: number;
  scheduledPrincipal?: number;
  scheduledInterest?: number;
  /** True when the transaction date was equidistant between two candidate installments and fell back safely. */
  isAmbiguous?: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const NEAR_INSTALLMENT_WINDOW_DAYS = 5;

const hasCompleteAmortizationPlan = (account: Account): boolean =>
  !!(account.principalAmount && account.principalAmount > 0 && account.duration && account.duration > 0 && account.loanStartDate && account.interestRate !== undefined);

const isZeroInterestLoan = (account: Account): boolean =>
  (account.interestRate ?? 0) === 0 && (account.interestAmount === undefined || account.interestAmount === 0);

const daysApart = (isoA: string, isoB: string): number =>
  Math.abs(Math.round((parseLocalDate(isoA).getTime() - parseLocalDate(isoB).getTime()) / DAY_MS));

/**
 * Resolves the target installment from a generated amortization schedule without silently
 * defaulting to installment #1 when the date does not correspond to a scheduled installment.
 */
function findMatchingInstallment(
  schedule: ScheduledPayment[],
  transactionDate: string,
  installmentNumber?: number,
): { row?: ScheduledPayment; isAmbiguous: boolean } {
  if (schedule.length === 0) return { isAmbiguous: false };

  if (installmentNumber !== undefined) {
    const exactByNum = schedule.find(row => row.paymentNumber === installmentNumber);
    return { row: exactByNum, isAmbiguous: false };
  }

  const txIso = transactionDate.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(txIso)) return { isAmbiguous: false };

  // 1. Exact calendar date match (prefer unpaid if duplicate dates exist).
  const exactDateRows = schedule.filter(row => row.date === txIso);
  if (exactDateRows.length === 1) return { row: exactDateRows[0], isAmbiguous: false };
  if (exactDateRows.length > 1) {
    const unpaid = exactDateRows.filter(row => row.status !== 'Paid');
    if (unpaid.length === 1) return { row: unpaid[0], isAmbiguous: false };
    return { isAmbiguous: true };
  }

  // 2. Same calendar month match (YYYY-MM).
  const txMonth = txIso.slice(0, 7);
  const sameMonthRows = schedule.filter(row => row.date.slice(0, 7) === txMonth);
  if (sameMonthRows.length === 1) return { row: sameMonthRows[0], isAmbiguous: false };
  if (sameMonthRows.length > 1) {
    const unpaid = sameMonthRows.filter(row => row.status !== 'Paid');
    if (unpaid.length === 1) return { row: unpaid[0], isAmbiguous: false };
    return { isAmbiguous: true };
  }

  // 3. Early / late cross-month boundary payment within 5 days of a single unpaid installment.
  const nearUnpaid = schedule
    .filter(row => row.status !== 'Paid')
    .map(row => ({ row, dist: daysApart(row.date, txIso) }))
    .filter(item => item.dist <= NEAR_INSTALLMENT_WINDOW_DAYS)
    .sort((a, b) => a.dist - b.dist);

  if (nearUnpaid.length === 1) return { row: nearUnpaid[0].row, isAmbiguous: false };
  if (nearUnpaid.length > 1) {
    if (nearUnpaid[0].dist < nearUnpaid[1].dist) return { row: nearUnpaid[0].row, isAmbiguous: false };
    return { isAmbiguous: true };
  }

  return { isAmbiguous: false };
}

/**
 * Projects a loan-currency (principal, interest) split into `outputCurrency` while
 * guaranteeing `principal + interest === targetTotal` in `outputCurrency`.
 */
function convertSplitToOutputCurrency(
  principalInLoanCurrency: number,
  interestInLoanCurrency: number,
  loanCurrency: string,
  outputCurrency: string,
  targetTotalInOutputCurrency?: number,
): { principal: number; interest: number; totalPayment: number } {
  const digits = currencyDigits(outputCurrency);
  if (loanCurrency === outputCurrency) {
    const interest = safeRound(Math.max(0, interestInLoanCurrency), digits);
    const total = targetTotalInOutputCurrency !== undefined
      ? safeRound(Math.max(0, targetTotalInOutputCurrency), digits)
      : safeRound(Math.max(0, principalInLoanCurrency) + interest, digits);
    const clampedInterest = Math.min(total, interest);
    const principal = safeRound(Math.max(0, safeSubtract(total, clampedInterest)), digits);
    return { principal, interest: clampedInterest, totalPayment: total };
  }

  const convertedInterest = safeRound(Math.max(0, convertCurrency(interestInLoanCurrency, loanCurrency, outputCurrency)), digits);
  const total = targetTotalInOutputCurrency !== undefined
    ? safeRound(Math.max(0, targetTotalInOutputCurrency), digits)
    : safeRound(Math.max(0, convertCurrency(principalInLoanCurrency + interestInLoanCurrency, loanCurrency, outputCurrency)), digits);
  const clampedInterest = Math.min(total, convertedInterest);
  const principal = safeRound(Math.max(0, safeSubtract(total, clampedInterest)), digits);
  return { principal, interest: clampedInterest, totalPayment: total };
}

export function resolveLoanPaymentBreakdown(input: LoanPaymentBreakdownInput): LoanPaymentBreakdownResult {
  const {
    account,
    transactionDate,
    paymentAmount,
    transactions,
    paymentOverrides = {},
    installmentNumber,
    editingTransactionId,
    editingTransferId,
    paymentCurrency = account.currency,
    referenceDate = new Date(),
  } = input;

  const digits = currencyDigits(paymentCurrency);
  const loanDigits = currencyDigits(account.currency);
  const hasExplicitAmount = typeof paymentAmount === 'number' && Number.isFinite(paymentAmount) && paymentAmount > 0;

  // Exclude the transaction being edited (and its transfer counterpart) so we never calculate
  // a replacement breakdown against a schedule or balance already mutated by itself.
  const filteredTransactions = (editingTransactionId || editingTransferId)
    ? transactions.filter(tx => {
        if (editingTransactionId && tx.id === editingTransactionId) return false;
        if (editingTransferId && tx.transferId === editingTransferId) return false;
        return true;
      })
    : transactions;

  const paymentInLoanCurrency = hasExplicitAmount
    ? safeRound(
        paymentCurrency === account.currency
          ? paymentAmount!
          : convertCurrency(paymentAmount!, paymentCurrency, account.currency),
        loanDigits,
      )
    : undefined;

  // 1. Authoritative amortization schedule path.
  if (hasCompleteAmortizationPlan(account)) {
    const schedule = generateAmortizationSchedule(account, filteredTransactions, paymentOverrides, referenceDate);
    const { row, isAmbiguous } = findMatchingInstallment(schedule, transactionDate, installmentNumber);

    if (row) {
      const targetTotal = row.status === 'Partial' && row.remainingAmount !== undefined
        ? row.remainingAmount
        : row.totalPayment;
      const targetPrincipal = row.status === 'Partial' && row.remainingPrincipal !== undefined
        ? row.remainingPrincipal
        : row.principal;
      const targetInterest = row.status === 'Partial' && row.remainingInterest !== undefined
        ? row.remainingInterest
        : row.interest;
      const effectiveLoanTotal = paymentInLoanCurrency ?? targetTotal;
      let loanPrincipal: number;
      let loanInterest: number;

      if (row.status === 'Deferred' && row.deferralType === 'full' && !hasExplicitAmount) {
        loanPrincipal = 0;
        loanInterest = 0;
      } else if (row.status === 'Deferred' && row.deferralType === 'full' && hasExplicitAmount) {
        // User explicitly pays money during a full holiday -> reduces principal directly.
        loanInterest = 0;
        loanPrincipal = effectiveLoanTotal;
      } else if (row.status === 'Deferred' && row.deferralType === 'interest_only') {
        loanInterest = Math.min(effectiveLoanTotal, targetInterest);
        loanPrincipal = Math.max(0, safeSubtract(effectiveLoanTotal, loanInterest));
      } else if (Math.abs(effectiveLoanTotal - targetTotal) < 0.005) {
        // Matches scheduled (or remaining partial) installment total exactly -> preserve exact schedule split.
        loanPrincipal = targetPrincipal;
        loanInterest = targetInterest;
      } else {
        // Partial payment or extra principal payment relative to the scheduled (or remaining) installment:
        // interest is covered up to remaining scheduled interest; any remainder/excess reduces principal.
        loanInterest = Math.min(effectiveLoanTotal, targetInterest);
        loanPrincipal = Math.max(0, safeSubtract(effectiveLoanTotal, loanInterest));
      }

      const converted = convertSplitToOutputCurrency(
        loanPrincipal,
        loanInterest,
        account.currency,
        paymentCurrency,
        hasExplicitAmount ? paymentAmount! : undefined,
      );

      return {
        ...converted,
        currency: paymentCurrency,
        source: isZeroInterestLoan(account) && converted.interest === 0 ? 'zero_interest' : 'schedule',
        installmentNumber: row.paymentNumber,
        installmentDate: row.date,
        scheduledTotal: targetTotal,
        scheduledPrincipal: targetPrincipal,
        scheduledInterest: targetInterest,
        isAmbiguous: false,
      };
    }

    // No matching scheduled installment (e.g. unscheduled lump sum, out-of-range date, or ambiguous).
    // Never silently select installment #1; compute from remaining principal as of the transaction date.
    if (isZeroInterestLoan(account)) {
      const total = hasExplicitAmount ? safeRound(paymentAmount!, digits) : 0;
      return {
        principal: total,
        interest: 0,
        totalPayment: total,
        currency: paymentCurrency,
        source: 'zero_interest',
        isAmbiguous,
      };
    }

    const txIso = transactionDate.slice(0, 10);
    const priorRows = schedule.filter(r => r.date <= txIso);
    const outstandingAsOf = priorRows.length > 0
      ? priorRows[priorRows.length - 1].outstandingBalance
      : (account.principalAmount ?? Math.abs(account.balance));
    const monthlyRate = (account.interestRate || 0) / 100 / 12;
    const totalLoan = paymentInLoanCurrency ?? 0;
    const loanInterest = Math.min(totalLoan, safeRound(outstandingAsOf * monthlyRate, loanDigits));
    const loanPrincipal = Math.max(0, safeSubtract(totalLoan, loanInterest));
    const converted = convertSplitToOutputCurrency(
      loanPrincipal,
      loanInterest,
      account.currency,
      paymentCurrency,
      hasExplicitAmount ? paymentAmount! : 0,
    );
    return {
      ...converted,
      currency: paymentCurrency,
      source: 'fallback',
      isAmbiguous,
    };
  }

  // 2. Zero-interest loan without a complete schedule.
  if (isZeroInterestLoan(account)) {
    const total = hasExplicitAmount ? safeRound(paymentAmount!, digits) : 0;
    return {
      principal: total,
      interest: 0,
      totalPayment: total,
      currency: paymentCurrency,
      source: 'zero_interest',
    };
  }

  // 3. Fallback for loans with an interest rate but no full amortization schedule.
  // Exclude the edited transaction's own principal effect from the stored balance before computing.
  let effectiveBalance = Math.abs(account.balance);
  if (editingTransactionId || editingTransferId) {
    const editedLoanTx = transactions.find(tx =>
      tx.accountId === account.id &&
      ((editingTransactionId && tx.id === editingTransactionId) || (editingTransferId && tx.transferId === editingTransferId)),
    );
    if (editedLoanTx) {
      const priorPrincipal = editedLoanTx.principalAmount != null
        ? Math.abs(convertCurrency(editedLoanTx.principalAmount, editedLoanTx.currency || account.currency, account.currency))
        : Math.abs(convertCurrency(editedLoanTx.amount, editedLoanTx.currency || account.currency, account.currency));
      effectiveBalance = safeRound(effectiveBalance + priorPrincipal, loanDigits);
    }
  }

  const totalLoan = paymentInLoanCurrency ?? 0;
  const loanInterest = Math.min(totalLoan, safeRound(effectiveBalance * ((account.interestRate || 0) / 100 / 12), loanDigits));
  const loanPrincipal = Math.max(0, safeSubtract(totalLoan, loanInterest));
  const converted = convertSplitToOutputCurrency(
    loanPrincipal,
    loanInterest,
    account.currency,
    paymentCurrency,
    hasExplicitAmount ? paymentAmount! : 0,
  );
  return {
    ...converted,
    currency: paymentCurrency,
    source: 'fallback',
  };
}
