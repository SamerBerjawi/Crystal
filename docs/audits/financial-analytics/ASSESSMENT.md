# Phase 05 findings and release assessment

| Finding | Disposition | Implementation and evidence |
| --- | --- | --- |
| ANALYTICS-001 | Confirmed | Resolve actual eligibility on the reference day before account and category filters. Remove pending rows, recognized reversals and analytics restatements from economic totals. The ledger continues to drive balances. |
| ANALYTICS-002 | Confirmed | Mortgage fixture produces €2,450 in spending, 51% savings and €1,800 in cash movement. Use the booked loan split and the signed cash leg. |
| ANALYTICS-003 | Confirmed | Dashboard aggregates depend on the input arrays, filters, rates, reporting currency and local day. Midnight and tab visibility refresh the day. |
| ANALYTICS-004 | Confirmed | Loan and card synthetic schedules and account totals receive the ledger before display filtering. |
| ANALYTICS-005 | Confirmed | Split parent moves the cash balance once. The €60/€40 purchase fixture reconstructs €1,000 opening cash and €900 closing cash. |
| ANALYTICS-006 | Confirmed | Selected cash legs drive rolling 30-day flow. Internal movements cancel within scope. The mortgage payment crosses the cash boundary in full. |
| ANALYTICS-007 | Confirmed | Ownership gates precede valuation lookup. The history includes closed accounts with dated closure evidence. |
| INVEST-001 | Confirmed | Sold securities remain in historical inputs. Ten units contribute €1,000 in January, €1,200 in March and zero after the July sale. |
| INVEST-002 | Confirmed | Replay dated trades and grants in chronological order through the reference date. Future events remain available in Activity. |
| INVEST-003 | Confirmed | Only quotes known by the day qualify. Trade and grant prices are fallbacks. The portfolio chart discloses estimates and missing coverage. |
| INVEST-004 | Confirmed in part; historical FX unavailable | A legacy trade without currency uses EUR. New grants record their denomination. Legacy grant evidence and dated exchange rates may be missing. Historical foreign valuations disclose the current-rate assumption. |
| INVEST-005 | Confirmed | Skip oversales in position and gain calculations, surface invalid sales, and preserve the original persisted event for review. |
| INVEST-006 | Confirmed in part; identity policy deferred | Priced value with usable history divided by the estimated portfolio value yields 65% for the €65k/€100k fixture. Trades are keyed by symbol. The stored trade does not identify a brokerage account or exchange lot. |
| REPORT-001 | Confirmed | Reports reuse budget consumption. €400 eligible, €50 refund and €100 excluded yield €350 used and €150 remaining. |
| REPORT-002 | Confirmed | Weekly and Wrapped cut actuals and comparison periods at the equivalent elapsed day. |
| REPORT-003 | Confirmed | CSV headings follow reporting currency. Text fields are escaped and native amounts keep their denomination. |
| REPORT-004 | Confirmed | Invoice rows distinguish document status from current ledger settlement; edited, absent and reversed payments have distinct outcomes. |

## Compatibility and operational checks

Existing snapshots need no migration. No remediation is part of rollout. Run the read-only diagnostic on a sanitized offline copy with an explicit reference date. Investigate reported oversales and missing basis against original records. Never infer an exchange, historical FX rate, corporate action or fee from a current quote. Separate transaction fees or dividends require recorded evidence. Keep historical lot identification and reconstruction of absent FX data as product decisions.

For rollback, revert the application commits. Older snapshots remain readable. Preserve the optional native currency on newly recorded grants when moving data between versions.

## PR description

Correct booked analytics, cash flow, budget consumption, holdings history, investment performance and invoice settlement reporting. Add deterministic cross-module fixtures, a PostgreSQL-backed report export and reload check, synthetic benchmarks, and the financial metrics catalog. Phase 06 depends on these shared definitions. Phase 07 can reuse the same selectors for API and assistant outputs.
