import type {
  Account,
  BillPayment,
  FinancialData,
  LoanPaymentOverrides,
  PaymentTerm,
  PaymentTermStatus,
  RecurringTransaction,
  Transaction,
  Warrant,
} from '../types';
import { convertCurrency, generateAmortizationSchedule, round2, safeAdd, safeSubtract, toLocalISOString } from '../utils';
import { reconcileCreditCardStatements } from './creditCardModel';
import { billStatusToPaymentTermStatus, isOpenPaymentTermStatus } from './forecastModel';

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

const TERMINAL_BILL_STATUSES = new Set<BillPayment['status']>(['expired', 'withheld', 'cancelled', 'paid']);

const findMatchingWarrantTerm = (bill: BillPayment, warrant: Warrant): PaymentTerm | undefined => {
  const terms = warrant.taxPayments ?? [];
  return terms.find(tp =>
    bill.id === `warrant-tax-${warrant.id}-${tp.id}` ||
    bill.id === `bill-tax-${warrant.id}-${tp.id}` ||
    (bill.dueDate === tp.dueDate && Math.abs(Math.abs(bill.amount) - Math.abs(tp.amount)) < 0.05),
  );
};

/**
 * True when a legacy saved warrant bill carries resolution evidence (terminal status, partial settlement,
 * linked transaction, or resolved date) that is NOT yet safely preserved on the warrant's own PaymentTerm.
 * Such bills MUST NOT be automatically removed by unconfirmed deterministic remediation (REVIEW-003).
 */
const billCarriesUnpreservedEvidence = (
  bill: BillPayment,
  term: PaymentTerm | undefined,
  validTxIds: ReadonlySet<string>,
): boolean => {
  const hasMeaningfulStatus = TERMINAL_BILL_STATUSES.has(bill.status) || bill.status === 'partial';
  const hasValidTxLink = !!bill.linkedTransactionId && validTxIds.has(bill.linkedTransactionId);

  if (!term) {
    return hasMeaningfulStatus || hasValidTxLink || !!bill.resolvedDate;
  }

  const termStatus: PaymentTermStatus = term.status ?? 'pending';
  const billAsTermStatus = billStatusToPaymentTermStatus(bill.status);

  if (TERMINAL_BILL_STATUSES.has(bill.status) && termStatus !== billAsTermStatus) {
    return true;
  }
  if (bill.status === 'partial') {
    const billPaid = Math.abs(bill.paidAmount ?? 0);
    const termPaid = Math.abs(term.paidAmount ?? 0);
    if (termStatus === 'pending' || (termStatus === 'partial' && billPaid > termPaid + 0.005)) {
      return true;
    }
  }
  if (hasValidTxLink && term.linkedTransactionId !== bill.linkedTransactionId) {
    return true;
  }
  if (bill.resolvedDate && isOpenPaymentTermStatus(termStatus) && !term.resolvedDate) {
    return true;
  }
  return false;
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

  // 1 & 2. Legacy saved warrant-derived bills vs authoritative warrant.taxPayments (REVIEW-003).
  // NEVER classify a legacy bill as deterministically removable when it carries terminal/partial status
  // or transaction evidence not yet reflected on warrant.taxPayments.
  const matchedMismatchTermKeys = new Set<string>();
  const evidenceLegacyBillsByTerm = new Map<string, BillPayment>();

  for (const bill of bills) {
    const wid = isLegacyWarrantBillFor(bill, warrantIds);
    if (!wid) continue;
    const warrant = warrantById.get(wid);
    const term = warrant ? findMatchingWarrantTerm(bill, warrant) : undefined;

    if (billCarriesUnpreservedEvidence(bill, term, txIds)) {
      if (warrant && term) {
        const key = `${warrant.id}:${term.id}`;
        matchedMismatchTermKeys.add(key);
        evidenceLegacyBillsByTerm.set(key, bill);
        const statusDesc = bill.status === 'partial' && bill.paidAmount
          ? `partial (${round2(bill.paidAmount)} paid)`
          : bill.status;
        findings.push({
          id: `legacy-warrant-status:${warrant.id}:${term.id}`,
          kind: 'legacy_expired_warrant_bill_mismatch',
          classification: 'requires_confirmation',
          title: `Warrant tax "${term.label}" differs from legacy bill (${bill.status})`,
          detail: `Installment due ${term.dueDate} (${round2(term.amount)}) is "${term.status ?? 'pending'}" on warrant ${warrant.id}, while legacy bill ${bill.id} records "${statusDesc}". Legacy bill is preserved until confirmed.`,
          entityIds: [warrant.id, term.id, bill.id],
          proposedRepair: `Atomically transfer "${statusDesc}" status (and any linked transaction/date) onto warrant installment "${term.label}" and remove the redundant legacy bill upon user confirmation.`,
        });
      } else {
        findings.push({
          id: `legacy-warrant-orphan-evidence:${bill.id}`,
          kind: 'legacy_expired_warrant_bill_mismatch',
          classification: 'manual_review',
          title: `Legacy warrant bill "${bill.description}" carries unmatched "${bill.status}" status`,
          detail: `Legacy bill ${bill.id} for warrant ${wid} has status "${bill.status}" with no matching tax installment. Preserved for manual review.`,
          entityIds: [wid, bill.id],
          proposedRepair: 'Review warrant tax installments before deleting this historical record.',
        });
      }
    } else {
      findings.push({
        id: `stale-warrant-bill:${bill.id}`,
        kind: 'stale_warrant_tax_bill',
        classification: 'deterministic_repair',
        title: `Redundant saved warrant tax bill (${bill.id})`,
        detail: `Saved bill "${bill.description}" is fully superseded by warrant "${wid}" taxPayments with no unpreserved resolution evidence.`,
        entityIds: [bill.id, wid],
        proposedRepair: 'Remove redundant saved bill row while preserving authoritative warrant.taxPayments.',
      });
    }
  }

  for (const warrant of warrants) {
    for (const tp of warrant.taxPayments ?? []) {
      if (!isOpenPaymentTermStatus(tp.status)) continue;
      if (matchedMismatchTermKeys.has(`${warrant.id}:${tp.id}`)) continue;
      if (tp.dueDate && tp.dueDate < todayIso) {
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

    // Compare stored loan balance against schedule's actual remaining principal after paid/partial installments.
    const settledOrPartialRows = actualSchedule.filter(r => r.status === 'Paid' || r.status === 'Partial');
    if (settledOrPartialRows.length > 0) {
      const last = settledOrPartialRows[settledOrPartialRows.length - 1];
      const scheduleOutstanding = last.status === 'Partial'
        ? round2(safeAdd(last.outstandingBalance, last.remainingPrincipal ?? 0))
        : last.outstandingBalance;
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

  // 6. Credit card statement reconciliation summary (inspect ALL unpaid closed statements + opening arrears, REVIEW-005).
  for (const card of accounts) {
    if (card.type !== 'Credit Card' || typeof card.statementStartDate !== 'number' || typeof card.paymentDate !== 'number') {
      continue;
    }
    const rec = reconcileCreditCardStatements(card, transactions, today, convertCurrency, accounts);
    if (!rec) continue;
    const unpaidOverdueStatements = rec.statements.filter(s => s.remainingDue > 0.005 && s.paymentDueIso < todayIso);
    if (rec.openingDebt > 0.005) {
      findings.push({
        id: `cc-unpaid-opening:${card.id}`,
        kind: 'credit_card_statement_status',
        classification: 'manual_review',
        title: `Unsettled pre-window credit card arrears (${card.name})`,
        detail: `Pre-history carry-forward debt of ${rec.openingDebt} remains unpaid after FIFO settlements.`,
        entityIds: [card.id],
        proposedRepair: 'Verify historical settlement transfers or record an opening balance reconciliation.',
      });
    }
    if (unpaidOverdueStatements.length > 0) {
      for (const stmt of unpaidOverdueStatements) {
        findings.push({
          id: `cc-unpaid-prev:${card.id}:${stmt.statementId}`,
          kind: 'credit_card_statement_status',
          classification: 'manual_review',
          title: `Unsettled closed credit card statement (${stmt.endIso})`,
          detail: `Statement ${stmt.startIso}..${stmt.endIso} due ${stmt.paymentDueIso} has ${stmt.remainingDue} remaining unpaid.`,
          entityIds: [card.id],
          proposedRepair: 'Verify whether the settlement transfer is missing, unlinked, or partially paid.',
        });
      }
    } else if (rec.openingDebt <= 0.005) {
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
        if (!legacyBill) continue;
        const validTxIds = new Set((data.transactions ?? []).map(t => t.id));
        const nextStatus = billStatusToPaymentTermStatus(legacyBill.status);
        const isTerminal = nextStatus === 'paid' || nextStatus === 'withheld' || nextStatus === 'expired' || nextStatus === 'cancelled';
        const validLinkedTxId = legacyBill.linkedTransactionId && validTxIds.has(legacyBill.linkedTransactionId)
          ? legacyBill.linkedTransactionId
          : undefined;

        // Atomically transfer ALL financial evidence onto warrant.taxPayments AND remove legacyBill.
        nextWarrants = nextWarrants.map(w => {
          if (w.id !== warrantId) return w;
          return {
            ...w,
            taxPayments: (w.taxPayments ?? []).map(tp => {
              if (tp.id !== termId) return tp;
              const nextPaidAmount = nextStatus === 'partial'
                ? round2(Math.max(tp.paidAmount ?? 0, Math.abs(legacyBill.paidAmount ?? 0)))
                : nextStatus === 'paid'
                  ? tp.amount
                  : undefined;
              return {
                ...tp,
                status: nextStatus,
                ...(nextPaidAmount !== undefined ? { paidAmount: nextPaidAmount } : { paidAmount: undefined }),
                resolvedDate: isTerminal
                  ? (legacyBill.resolvedDate || tp.resolvedDate || toLocalISOString(referenceDate))
                  : tp.resolvedDate,
                linkedTransactionId: validLinkedTxId ?? tp.linkedTransactionId,
                accountId: tp.accountId || legacyBill.accountId,
              };
            }),
          };
        });
        billIdsToRemove.add(legacyBillId);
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
