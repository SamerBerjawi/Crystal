import type {
  Account,
  BillPayment,
  FinancialData,
  LoanPaymentOverrides,
  RecurringTransaction,
  Transaction,
  Warrant,
} from '../types';
import { convertCurrency, generateAmortizationSchedule, round2, safeAdd, safeSubtract, toLocalISOString } from '../utils';
import { reconcileCreditCardStatements } from './creditCardModel';
import { isOpenPaymentTermStatus } from './forecastModel';

/**
 * Safe Data Remediation & Financial Health Diagnostics (Phase 5).
 *
 * Classifies every finding into four strict tiers:
 * 1. `deterministic_repair`  — Safe to repair automatically and idempotently without guessing user intent.
 * 2. `requires_confirmation` — Repairable only after explicit user review and confirmation (e.g., mortgage split discrepancies, legacy expired warrant bills).
 * 3. `manual_review`         — Ambiguous records requiring user judgment (e.g., overdue pending warrant taxes — NEVER auto-marked paid/withheld).
 * 4. `informational`         — Verified healthy state or non-actionable diagnostics.
 *
 * Never fabricates transactions, never overwrites historical manual mortgage splits automatically,
 * and guarantees idempotency across repeated runs.
 */

export type RemediationClassification =
  | 'deterministic_repair'
  | 'requires_confirmation'
  | 'manual_review'
  | 'informational';

export type RemediationKind =
  | 'stale_warrant_tax_bill'
  | 'legacy_expired_warrant_bill_mismatch'
  | 'overdue_pending_warrant_tax'
  | 'orphaned_bill_transaction_link'
  | 'orphaned_recurring_source_link'
  | 'mortgage_split_divergence'
  | 'loan_balance_divergence'
  | 'credit_card_statement_status'
  | 'future_dated_transactions';

export interface MortgageSplitDetail {
  transactionId: string;
  accountId: string;
  date: string;
  installmentNumber: number;
  savedPrincipal: number;
  savedInterest: number;
  expectedPrincipal: number;
  expectedInterest: number;
  principalDiff: number;
  interestDiff: number;
  estimatedLoanBalanceImpact: number;
  confidence: 'high' | 'medium';
}

export interface RemediationFinding {
  id: string;
  kind: RemediationKind;
  classification: RemediationClassification;
  title: string;
  detail: string;
  entityIds: string[];
  proposedRepair?: string;
  mortgageDetail?: MortgageSplitDetail;
}

export interface RemediationReport {
  referenceDate: string;
  findings: RemediationFinding[];
  counts: Record<RemediationClassification, number>;
}

export interface SafeRemediationResult {
  /** New FinancialData snapshot (original input is never mutated). */
  data: FinancialData;
  /** Findings that were deterministically repaired in this run. */
  appliedFindingIds: string[];
  /** Number of records modified/cleaned. */
  changesApplied: number;
  /** Full diagnostic report before repair. */
  report: RemediationReport;
}

const isLegacyWarrantBillFor = (bill: BillPayment, warrantIds: ReadonlySet<string>): string | null => {
  if (bill.warrantId && warrantIds.has(bill.warrantId)) return bill.warrantId;
  for (const wid of warrantIds) {
    if (bill.id.startsWith(`bill-tax-${wid}-`) || bill.id.startsWith(`warrant-tax-${wid}-`)) {
      return wid;
    }
  }
  return null;
};

/**
 * Inspects a user's FinancialData snapshot in read-only dry-run mode and produces a
 * classified diagnostic report of all financial integrity issues.
 */
export function diagnoseFinancialData(
  data: Pick<FinancialData, 'accounts' | 'transactions' | 'recurringTransactions' | 'billsAndPayments' | 'warrants' | 'loanPaymentOverrides'>,
  referenceDate: Date = new Date(),
): RemediationReport {
  const today = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate());
  const todayIso = toLocalISOString(today);
  const findings: RemediationFinding[] = [];

  const accounts: Account[] = data.accounts ?? [];
  const transactions: Transaction[] = data.transactions ?? [];
  const recurring: RecurringTransaction[] = data.recurringTransactions ?? [];
  const bills: BillPayment[] = data.billsAndPayments ?? [];
  const warrants: Warrant[] = data.warrants ?? [];
  const loanOverrides: LoanPaymentOverrides = data.loanPaymentOverrides ?? {};

  const txIds = new Set(transactions.map(t => t.id));
  const recurringIds = new Set(recurring.map(r => r.id));
  const warrantIds = new Set(warrants.map(w => w.id));
  const warrantById = new Map(warrants.map(w => [w.id, w]));

  // 1. Stale or duplicate warrant-derived bills saved in billsAndPayments.
  const expiredLegacyByWarrant = new Map<string, BillPayment[]>();
  for (const bill of bills) {
    const wid = isLegacyWarrantBillFor(bill, warrantIds);
    if (!wid) continue;
    if (bill.status === 'expired' || bill.status === 'withheld' || bill.status === 'cancelled') {
      const list = expiredLegacyByWarrant.get(wid) ?? [];
      list.push(bill);
      expiredLegacyByWarrant.set(wid, list);
    }
    findings.push({
      id: `stale-warrant-bill:${bill.id}`,
      kind: 'stale_warrant_tax_bill',
      classification: 'deterministic_repair',
      title: `Stale saved warrant tax bill (${bill.id})`,
      detail: `Saved bill "${bill.description}" duplicates warrant "${wid}" taxPayments and is superseded by derived warrant tax obligations.`,
      entityIds: [bill.id, wid],
      proposedRepair: 'Remove redundant saved bill row while preserving authoritative warrant.taxPayments.',
    });
  }

  // 2. Warrant tax installments: mismatch with legacy expired bills (requires confirmation) vs overdue pending (manual review).
  for (const warrant of warrants) {
    const legacyExpired = expiredLegacyByWarrant.get(warrant.id) ?? [];
    for (const tp of warrant.taxPayments ?? []) {
      if (!isOpenPaymentTermStatus(tp.status)) continue;
      const matchingLegacyExpired = legacyExpired.find(b =>
        b.id === `warrant-tax-${warrant.id}-${tp.id}` ||
        (b.dueDate === tp.dueDate && Math.abs(Math.abs(b.amount) - tp.amount) < 0.05),
      );
      if (matchingLegacyExpired) {
        findings.push({
          id: `legacy-warrant-status:${warrant.id}:${tp.id}`,
          kind: 'legacy_expired_warrant_bill_mismatch',
          classification: 'requires_confirmation',
          title: `Warrant tax "${tp.label}" still pending despite archived legacy bill`,
          detail: `Installment due ${tp.dueDate} (${round2(tp.amount)}) is pending on warrant ${warrant.id}, while legacy bill ${matchingLegacyExpired.id} was marked "${matchingLegacyExpired.status}".`,
          entityIds: [warrant.id, tp.id, matchingLegacyExpired.id],
          proposedRepair: `Mark warrant installment "${tp.label}" as "${matchingLegacyExpired.status}" (or "withheld" if deducted from income) upon user confirmation.`,
        });
      } else if (tp.dueDate && tp.dueDate < todayIso) {
        findings.push({
          id: `overdue-warrant-tax:${warrant.id}:${tp.id}`,
          kind: 'overdue_pending_warrant_tax',
          classification: 'manual_review',
          title: `Overdue pending warrant tax "${tp.label}"`,
          detail: `Warrant tax installment due ${tp.dueDate} (${round2(tp.amount)}) is still pending. Do not assume paid or withheld without user confirmation.`,
          entityIds: [warrant.id, tp.id],
          proposedRepair: 'Review whether this tax was paid independently, withheld from salary, or expired.',
        });
      }
    }
  }

  // 3. Orphaned bill -> transaction links (deterministic repair).
  for (const bill of bills) {
    if (bill.linkedTransactionId && !txIds.has(bill.linkedTransactionId)) {
      findings.push({
        id: `orphan-bill-tx:${bill.id}`,
        kind: 'orphaned_bill_transaction_link',
        classification: 'deterministic_repair',
        title: `Orphaned transaction link on bill "${bill.description}"`,
        detail: `Bill ${bill.id} references deleted transaction ${bill.linkedTransactionId}.`,
        entityIds: [bill.id, bill.linkedTransactionId],
        proposedRepair: 'Clear orphaned linkedTransactionId on the bill.',
      });
    }
  }

  // 4. Orphaned transaction -> recurring series links (deterministic repair).
  for (const tx of transactions) {
    if (tx.recurringSourceId && !tx.recurringSourceId.startsWith('loan-pmt-') && !tx.recurringSourceId.startsWith('cc-pmt-') && !recurringIds.has(tx.recurringSourceId)) {
      findings.push({
        id: `orphan-tx-series:${tx.id}`,
        kind: 'orphaned_recurring_source_link',
        classification: 'deterministic_repair',
        title: `Orphaned recurring link on transaction ${tx.id}`,
        detail: `Transaction dated ${tx.date} references deleted recurring series ${tx.recurringSourceId}.`,
        entityIds: [tx.id, tx.recurringSourceId],
        proposedRepair: 'Clear orphaned recurringSourceId and recurringOccurrenceDate on the transaction.',
      });
    }
  }

  // 5. Mortgage & Loan breakdown diagnostics (NEVER auto-overwritten: always `requires_confirmation`).
  for (const account of accounts) {
    if ((account.type !== 'Loan' && account.type !== 'Lending') || !account.principalAmount || !account.duration || !account.loanStartDate || account.interestRate === undefined) {
      continue;
    }
    const overrides = loanOverrides[account.id] || {};
    // Build expected baseline schedule from account parameters + overrides WITHOUT real transaction splits
    // so we can compare each recorded transaction against the authoritative payment plan.
    const expectedSchedule = generateAmortizationSchedule(account, [], overrides, today);
    const actualSchedule = generateAmortizationSchedule(account, transactions, overrides, today);

    const loanTxs = transactions.filter(tx =>
      tx.accountId === account.id &&
      !tx.isBalanceAdjustment &&
      !tx.isSplitParent &&
      !tx.isCombinedParent &&
      ((account.type === 'Loan' && tx.type === 'income') || (account.type === 'Lending' && tx.type === 'expense')),
    );

    let cumulativePrincipalDrift = 0;
    for (const tx of loanTxs) {
      if (tx.principalAmount === undefined && tx.interestAmount === undefined) continue;
      const expectedRow = tx.loanInstallmentNumber !== undefined
        ? expectedSchedule.find(r => r.paymentNumber === tx.loanInstallmentNumber)
        : expectedSchedule.find(r => r.date.slice(0, 7) === tx.date.slice(0, 7));
      if (!expectedRow) continue;

      const savedPrincipal = round2(tx.principalAmount ?? 0);
      const savedInterest = round2(tx.interestAmount ?? 0);
      const savedTotal = round2(safeAdd(savedPrincipal, savedInterest));
      // Only flag when total payment aligns closely with the scheduled installment total.
      if (Math.abs(savedTotal - expectedRow.totalPayment) > 0.05) continue;

      const principalDiff = round2(safeSubtract(savedPrincipal, expectedRow.principal));
      const interestDiff = round2(safeSubtract(savedInterest, expectedRow.interest));
      if (Math.abs(principalDiff) >= 0.05 || Math.abs(interestDiff) >= 0.05) {
        cumulativePrincipalDrift = safeAdd(cumulativePrincipalDrift, principalDiff);
        findings.push({
          id: `mortgage-split:${tx.id}`,
          kind: 'mortgage_split_divergence',
          classification: 'requires_confirmation',
          title: `Loan payment #${expectedRow.paymentNumber} (${tx.date}) differs from payment plan`,
          detail: `Saved P/I (${savedPrincipal}/${savedInterest}) differs from schedule P/I (${expectedRow.principal}/${expectedRow.interest}) by ${principalDiff}/${interestDiff}.`,
          entityIds: [account.id, tx.id],
          proposedRepair: `Update transaction ${tx.id} principalAmount to ${expectedRow.principal} and interestAmount to ${expectedRow.interest}, adjusting loan balance by ${round2(-principalDiff)} upon user confirmation.`,
          mortgageDetail: {
            transactionId: tx.id,
            accountId: account.id,
            date: tx.date,
            installmentNumber: expectedRow.paymentNumber,
            savedPrincipal,
            savedInterest,
            expectedPrincipal: expectedRow.principal,
            expectedInterest: expectedRow.interest,
            principalDiff,
            interestDiff,
            estimatedLoanBalanceImpact: round2(-principalDiff),
            confidence: overrides[expectedRow.paymentNumber] ? 'high' : 'medium',
          },
        });
      }
    }

    // Compare stored loan balance against schedule's remaining principal after paid installments.
    const paidRows = actualSchedule.filter(r => r.status === 'Paid');
    if (paidRows.length > 0) {
      const scheduleOutstanding = paidRows[paidRows.length - 1].outstandingBalance;
      const expectedSigned = account.type === 'Loan' ? -scheduleOutstanding : scheduleOutstanding;
      const balanceDiff = round2(safeSubtract(account.balance, expectedSigned));
      if (Math.abs(balanceDiff) >= 1.0) {
        findings.push({
          id: `loan-balance-drift:${account.id}`,
          kind: 'loan_balance_divergence',
          classification: 'requires_confirmation',
          title: `${account.type} balance differs from amortization schedule`,
          detail: `Stored balance (${round2(account.balance)}) differs from schedule remaining principal (${round2(expectedSigned)}) by ${balanceDiff}.`,
          entityIds: [account.id],
          proposedRepair: `Reconcile ${account.type} balance to ${round2(expectedSigned)} after confirming historical principal splits.`,
        });
      }
    }
  }

  // 6. Credit card statement reconciliation summary (informational or manual review if unexplained overdue balance).
  for (const card of accounts) {
    if (card.type !== 'Credit Card' || typeof card.statementStartDate !== 'number' || typeof card.paymentDate !== 'number') {
      continue;
    }
    const rec = reconcileCreditCardStatements(card, transactions, today, convertCurrency);
    if (!rec) continue;
    if (rec.previous.remainingDue > 0.005 && rec.previous.paymentDueIso < todayIso) {
      findings.push({
        id: `cc-unpaid-prev:${card.id}:${rec.previous.statementId}`,
        kind: 'credit_card_statement_status',
        classification: 'manual_review',
        title: `Unsettled closed credit card statement (${rec.previous.endIso})`,
        detail: `Statement ${rec.previous.startIso}..${rec.previous.endIso} due ${rec.previous.paymentDueIso} has ${rec.previous.remainingDue} remaining unpaid.`,
        entityIds: [card.id],
        proposedRepair: 'Verify whether the settlement transfer is missing, unlinked, or partially paid.',
      });
    } else {
      findings.push({
        id: `cc-reconciled:${card.id}:${rec.previous.statementId}`,
        kind: 'credit_card_statement_status',
        classification: 'informational',
        title: `Credit card statement (${rec.previous.endIso}) reconciled`,
        detail: `Statement ${rec.previous.startIso}..${rec.previous.endIso}: charged ${rec.previous.statementDebt}, paid ${rec.previous.amountPaid}, remaining ${rec.previous.remainingDue}.`,
        entityIds: [card.id],
      });
    }
  }

  // 7. Future-dated Ledger transactions summary (informational).
  const futureCount = transactions.filter(t => !t.isSplitParent && !t.isCombinedParent && t.date.slice(0, 10) > todayIso).length;
  if (futureCount > 0) {
    findings.push({
      id: `future-txs:${todayIso}`,
      kind: 'future_dated_transactions',
      classification: 'informational',
      title: `${futureCount} confirmed future-dated ledger transaction(s)`,
      detail: 'Excluded from today\'s actual balance and projected once on their effective dates.',
      entityIds: [],
    });
  }

  const counts: Record<RemediationClassification, number> = {
    deterministic_repair: 0,
    requires_confirmation: 0,
    manual_review: 0,
    informational: 0,
  };
  for (const f of findings) counts[f.classification] += 1;

  return { referenceDate: todayIso, findings, counts };
}

export interface SafeRemediationOptions {
  /** Explicit finding IDs approved by the user for `requires_confirmation` repairs (e.g. legacy expired warrant statuses). */
  confirmedFindingIds?: string[];
  referenceDate?: Date;
}

/**
 * Applies ONLY `deterministic_repair` fixes (plus any explicitly user-confirmed findings)
 * to a cloned FinancialData snapshot. Safe to run repeatedly (strictly idempotent).
 */
export function applySafeRemediations(
  data: FinancialData,
  options: SafeRemediationOptions = {},
): SafeRemediationResult {
  const referenceDate = options.referenceDate ?? new Date();
  const report = diagnoseFinancialData(data, referenceDate);
  const confirmed = new Set(options.confirmedFindingIds ?? []);

  let nextBills = [...(data.billsAndPayments ?? [])];
  let nextTransactions = [...(data.transactions ?? [])];
  let nextWarrants = [...(data.warrants ?? [])];
  const appliedFindingIds: string[] = [];
  let changesApplied = 0;

  const billIdsToRemove = new Set<string>();
  const orphanBillLinkIds = new Set<string>();
  const orphanTxSeriesIds = new Set<string>();

  for (const f of report.findings) {
    if (f.classification === 'deterministic_repair') {
      if (f.kind === 'stale_warrant_tax_bill') {
        billIdsToRemove.add(f.entityIds[0]);
        appliedFindingIds.push(f.id);
      } else if (f.kind === 'orphaned_bill_transaction_link') {
        orphanBillLinkIds.add(f.entityIds[0]);
        appliedFindingIds.push(f.id);
      } else if (f.kind === 'orphaned_recurring_source_link') {
        orphanTxSeriesIds.add(f.entityIds[0]);
        appliedFindingIds.push(f.id);
      }
    } else if (f.classification === 'requires_confirmation' && confirmed.has(f.id)) {
      if (f.kind === 'legacy_expired_warrant_bill_mismatch') {
        const [warrantId, termId, legacyBillId] = f.entityIds;
        const legacyBill = (data.billsAndPayments ?? []).find(b => b.id === legacyBillId);
        const nextStatus = legacyBill?.status === 'withheld' ? 'withheld' : legacyBill?.status === 'cancelled' ? 'cancelled' : 'expired';
        nextWarrants = nextWarrants.map(w => {
          if (w.id !== warrantId) return w;
          return {
            ...w,
            taxPayments: (w.taxPayments ?? []).map(tp =>
              tp.id === termId
                ? { ...tp, status: nextStatus, resolvedDate: tp.resolvedDate || toLocalISOString(referenceDate) }
                : tp,
            ),
          };
        });
        appliedFindingIds.push(f.id);
        changesApplied += 1;
      }
    }
  }

  if (billIdsToRemove.size > 0) {
    const before = nextBills.length;
    nextBills = nextBills.filter(b => !billIdsToRemove.has(b.id));
    changesApplied += before - nextBills.length;
  }

  if (orphanBillLinkIds.size > 0) {
    nextBills = nextBills.map(b => {
      if (!orphanBillLinkIds.has(b.id)) return b;
      changesApplied += 1;
      return { ...b, linkedTransactionId: undefined };
    });
  }

  if (orphanTxSeriesIds.size > 0) {
    nextTransactions = nextTransactions.map(tx => {
      if (!orphanTxSeriesIds.has(tx.id)) return tx;
      changesApplied += 1;
      return { ...tx, recurringSourceId: undefined, recurringOccurrenceDate: undefined };
    });
  }

  return {
    data: {
      ...data,
      billsAndPayments: nextBills,
      transactions: nextTransactions,
      warrants: nextWarrants,
    },
    appliedFindingIds,
    changesApplied,
    report,
  };
}
