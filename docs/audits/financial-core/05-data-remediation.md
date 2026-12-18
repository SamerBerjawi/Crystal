# Crystal Financial Core — Existing Data Remediation & Rollback Guide

## 1. Existing Data Risks Identified

Existing user datasets created prior to this fix may contain:
1. **Stale / duplicate warrant-linked bills** (`bill-tax-<warrantId>-*` or `warrant-tax-<warrantId>-*`) saved in `billsAndPayments` alongside authoritative `warrant.taxPayments`.
2. **Warrant tax status drift**: Legacy saved warrant bills marked `'expired'` while the underlying `warrant.taxPayments` installment remained `'pending'` (caused by FIX-003's status coercion bug).
3. **Overdue pending warrant taxes** with no recorded resolution (could have been withheld from salary, paid independently, or genuinely unpaid).
4. **Historical mortgage/loan transactions** whose `principalAmount`/`interestAmount` were computed with the old balance-based formula (`FIX-001`), potentially causing stored loan balances to drift from the amortization schedule.
5. **Orphaned reconciliation links** (`bill.linkedTransactionId` pointing to deleted transactions, or `tx.recurringSourceId` pointing to deleted recurring series).

## 2. Diagnostic & Dry-Run Instructions

Use the pure read-only diagnostic engine in `utils/dataRemediation.ts` against an exported JSON backup **before** touching any live data:

```bash
npx tsx -e '
import fs from "fs";
import { diagnoseFinancialData } from "./utils/dataRemediation";
const raw = JSON.parse(fs.readFileSync("/path/to/crystal-export.json", "utf8"));
const report = diagnoseFinancialData(raw.data || raw, new Date());
console.log(JSON.stringify(report, null, 2));
'
```

## 3. Classification Policy

Every finding is classified into one of four strict tiers:

| Tier | Policy | Examples |
|---|---|---|
| `deterministic_repair` | Safe to apply automatically & idempotently (`applySafeRemediations`) | Removing redundant `bill-tax-*` / `warrant-tax-*` rows in `billsAndPayments` for existing warrants; clearing orphaned `linkedTransactionId` / `recurringSourceId` references pointing to deleted entities |
| `requires_confirmation` | **Never modified automatically**; requires explicit user confirmation (pass finding IDs in `confirmedFindingIds` or review in UI) | Legacy expired warrant bill vs pending `warrant.taxPayments` mismatch; historical mortgage transactions whose saved P/I diverges from the payment plan (displays tx ID, date, saved vs expected P/I, diff, balance impact, confidence); loan account balance drift vs schedule |
| `manual_review` | **Ambiguous — human review required** | Overdue pending warrant taxes (never assumed paid or withheld solely due to age); unsettled past-due credit card statements |
| `informational` | Read-only confirmation | Reconciled credit card statements; count of confirmed future-dated ledger transactions |

## 4. Applying Safe Automated Repairs (Idempotent)

```bash
npx tsx -e '
import fs from "fs";
import { applySafeRemediations } from "./utils/dataRemediation";
const raw = JSON.parse(fs.readFileSync("/path/to/crystal-export.json", "utf8"));
const data = raw.data || raw;
const result = applySafeRemediations(data);
console.log("Changes applied:", result.changesApplied, result.appliedFindingIds);
// Re-running on result.data guarantees 0 additional changes (strictly idempotent).
'
```

## 5. Backup & Rollback Procedures

1. **Before deploying or applying any data repair**:
   - Export a full JSON backup from **Data Management → Export** (and/or take a PostgreSQL `pg_dump` snapshot of `financial_data`).
2. **To roll back**:
   - Code rollback: revert to the prior container tag / git commit. All newly added fields (`loanInstallmentNumber`, `paidAmount`, `resolvedDate`, `linkedTransactionId`, and `PaymentTermStatus` values `'withheld' | 'cancelled' | 'partial'`) are optional/additive inside the JSONB blob — no destructive SQL schema migrations were executed.
   - Data rollback: restore the pre-remediation JSON export via **Data Management → Import** (or restore the `pg_dump` snapshot).
   - Note: If rolling back code *after* marking a warrant tax `'withheld'` or `'cancelled'`, old code only checks `status === 'pending'` for regeneration so those resolved obligations will still not falsely regenerate on the older release, though older UI would not display a `'withheld'` badge until re-upgraded.


---

## REVIEW-003 Safety Hardening Update (2026-12-02)

`diagnoseFinancialData()` and `applySafeRemediations()` were hardened so that **no legacy warrant-linked bill carrying unpreserved financial evidence is ever deleted automatically**:

- A legacy bill is classified as `requires_confirmation` (and **NOT** `deterministic_repair`) whenever it records `expired`, `withheld`, `cancelled`, `paid`, or `partial` status, a valid `linkedTransactionId`, or a `resolvedDate` not already reflected on the corresponding `warrant.taxPayments` entry.
- Running `applySafeRemediations(data)` without confirming that finding leaves the legacy bill intact in `billsAndPayments`, keeping the discrepancy visible for review.
- Running `applySafeRemediations(data, { confirmedFindingIds: [findingId] })` performs an **atomic** transition: it copies `status`, `paidAmount` (for `partial`/`paid`), `resolvedDate`, `linkedTransactionId` (when valid), and `accountId` onto `warrant.taxPayments` and removes the now-redundant legacy bill in the same state update.
- Only provably redundant legacy rows (where `warrant.taxPayments` already matches or supersedes all fields) are removed deterministically.
