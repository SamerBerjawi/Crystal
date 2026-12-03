# Financial core follow-up

Baseline main is 6ecb30e381ec28d8e040380bcee377116eac40ce, fetched after PR 362 merged. Implementation head is 87e151a6ed39e249c84f7b40e65cb4006bbef32c on fix/financial-core-followup. The subsequent documentation commit records verification.

## Findings and independent fixtures

| Finding | Baseline reproduction | Verified correction |
|---|---|---|
| CORE-007, confirmed P0 | A future interest-only 400 payment left 500 projected principal on both loan and lending legs. | A 750 principal / 450 interest installment retains 750 principal and 50 interest. Projection uses the amortization engine with a separate settlement cutoff. A mixed EUR cash / USD mortgage fixture covers three payments plus a separate bank fee. |
| CORE-008, confirmed P0 | A 100 EUR / 110 USD pair failed to settle 110 USD. | Explicit bills can divide one recorded transfer across currencies. Both legs share the unused fraction. Reverse FX and a one-cent residual are tested. |
| CORE-009, confirmed P1 | The first projected day showed 4500 for an actual 5000 and a linked 500 payment tomorrow. | Today stays at 5000 and tomorrow closes at 4500. Calendar remains open until booking. Allocation precedes display clipping, including links beyond the displayed period. Tests cover partial salary, bill, overdue card, and account detail. |
| CORE-010, confirmed P0 | Diagnostics offered deterministic deletion of an unpaid 1500 bill without a tax term. | Diagnosis retains it for manual review and Calendar displays it. Only one-to-one financial matches qualify for consolidation. Conflicting evidence, repeated IDs and competing candidates are tested. Warrant edits no longer purge bills by prefix. |

## Decisions and compatibility

Stored account balance includes balance-effective ledger movements, including confirmed future entries. Actual balance at a cutoff backs out later movements. Pending authorizations contribute zero. A bank's available or expected amount may include authorizations and is unsuitable for replacing the booked ledger balance. Sync accepts closing/interim booked snapshots for that replacement. A pending record with the same bank identity can book once with the final amount/date. A posted reversal and its original each move cash on their own dates. Reversal evidence excludes a returned payment from settlement.

No schema migration, historical rewrite or version change. Recorded loan components use the loan leg's currency. Description edits retain recorded FX amounts and dates. An installment without a recorded breakdown continues to use the existing interest-first rule. Matching a future transaction changes projected obligations only. Manual warrant resolution requires a fresh diagnosis and explicit confirmation.

## Release verification and rollback

Unit fixtures are in tests/unit/financialCoreFollowup.test.ts. The original financialCoreIntegrity suite checks REVIEW-001 through REVIEW-006, card settlement 2342.88 against 2264.55, withholding 3083.14, mortgage decimals, future salary, overdue count, bridge, low-balance alerts and debt stuck detection. See TEST_REPORT.md for commands and browser exceptions.

For production verification use a read-only backup copy, record its timestamp, and run only diagnoseFinancialData(snapshot, referenceDate) offline. Compare classifications and totals locally. Inspect the calendar, payment plan and account forecast for the same date, accounts and FX table. Check future ledger dates and partial components individually. Keep the export private. Do not invoke applySafeRemediations or import a repaired snapshot. Roll back the application image independently. Any future data restoration requires separate approval and a verified pre-change backup.

Phase 02 should verify persistence under competing writers, stale confirmation tokens, malformed duplicate IDs and changing provider transaction identifiers. An available-only bank feed cannot independently establish a booked opening balance. Cross-currency server low-balance alerts still skip synthetic obligations whose currency differs from checking. Do not use alert silence as confirmation that those obligations are covered.

## Proposed PR description

Close CORE-007 through CORE-010 on the merged financial baseline. Reuse component-aware domain allocation before projection, share transfer capacity, and retain legacy warrant obligations lacking positive equivalence. Includes deterministic domain regressions and isolated PostgreSQL/Chromium coverage. Review the browser comparison and Phase 02 limitations before release.
