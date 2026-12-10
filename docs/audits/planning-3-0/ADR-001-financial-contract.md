# ADR-001 — Planning 3.0 financial contract (P0-03)

Status: PROPOSED, 2026-12-08. Items marked **needs approval** change figures users already see or reinterpret stored records; they are not implemented until the user approves. Everything else is additive.

## 1. Event identity

- Occurrence key stays `sourceId|originalDate` (already used by `RecurringTransactionOverride`, `matchPaidDetailed`, Forecast and Calendar). It is independent of editable date, amount, description and UI filters.
- Source IDs in use and kept: user series `rt.id`; one-time bills `bill.id`; loan installments `loan-pmt-<accountId>-<n>`; card statements `cc-pmt-*` with `statementId`; card fees `cc-fee-*`; property `prop-<kind>-<accountId>`; warrant tax `warrant-tax-<warrantId>-<termId>`; goals `goal|<goalId>|<date>|<kind>` (to be re-keyed by recurrence index under P4-02, with the date-key kept as an alias); future ledger `ledger|<txId>` / `ledger|<transferId>`.
- Normalized event dimensions (certainty, lifecycle, contractual vs expected date, provenance, revisions) are added as optional fields on `ForecastEvent`/`Occurrence`; existing fields keep their meaning.

## 2. One override authority

Extend `recurringTransactionOverrides` into the single occurrence-override store instead of adding a second one. `buildOccurrences` already applies it to synthetic loan/card/property series because they share the key format; warrant-tax and other derived bills get the same treatment through the key above. Additive optional fields: `accountId`, `expectedDate` (with `date` kept for legacy rows), `suppressed` (distinct from `isSkipped`), `resolution` (`manual-paid` with reason, no ledger evidence), `revision`, `updatedAt`, `reason`, `source` snapshot (amount/date/account at override time, for conflict detection), `scope` (`occurrence` only; future-series edits keep using `splitSeriesAt`, which already preserves history). `loanPaymentOverrides` stays the authority for contractual loan schedule edits (owner: Accounts); a forecast-only override of a loan installment goes in the occurrence store and never rewrites the schedule.

Precedence per dimension: booked ledger and validated allocations → contractual source facts → occurrence override (forecast-only) → generated expected values. A suppressed or manually resolved occurrence is never regenerated as open; an override whose source occurrence no longer exists is listed as an orphan, never re-attached. Persisted server-side in the user blob, so it survives reload, sync, import and regeneration; revision checks reuse `lastUpdatedAt`.

## 3. Currency, dates and scope

- Native amount and currency on every event; reporting conversion through the existing converter with the rate snapshot recorded. A missing rate is a coverage issue (`convertCurrency` falling back to 1 is to be surfaced, not silently used).
- As-of: booked rows dated ≤ local today are actual; later rows are confirmed future; pending rows are an overlay, never booked history. Local day comes from `useLocalDay` everywhere (PLN-22).
- Same-day order: inflows before outflows is display-only; risk checks use the worst-case intraday order (outflows first) when computing minima.
- Account scope filters visible legs only; matching and allocation always run on the full data set (already true in `forecastFromData` via `matchEnd`).
- Horizon walk has no hidden cap: the 1,200-day guard is replaced by an explicit, documented maximum (5 years) that is reported if exceeded.

## 4. Budgets and allowances

- Budgets never enter the projection engine, in any mode or scenario (D-01). Enforced by invariant tests (A01, A02, A84).
- Spending allowance = a `RecurringTransaction` with an optional `estimate` block (kind `allowance`, mode `manual` default | `auto`, optional account splits, eligibility). Legacy series without the block behave exactly as today (A07). Budget recommendations only open a pre-filled allowance editor; the user picks account, amount and cadence and confirms (A03).
- Auto mode consumes eligible booked spend per stable weekly interval `[start, end)` once, floor zero, with evidence and exclusive allocation across allowances; manual mode only warns about overlap (A08–A16).

## 5. Reserves and goals

Virtual reservation reduces available (safe-to-spend) cash, not account balance; a savings transfer moves cash between accounts; spending reserved money consumes the reservation once. Over-reservation across goals is a warning, not a silent cap.

## 6. Decisions requiring approval

| ID | Question | Options | Recommendation |
|---|---|---|---|
| D-08 | Native currency of warrant tax instalments (PLN-24). `PaymentTerm` has no currency; derived bills use the current reporting currency. | (a) add optional `currency` to `PaymentTerm`; set it on create/edit from the tax account's currency; for legacy terms show the account's currency with an "unverified currency" badge and never convert stored amounts. (b) Keep reporting currency. | (a). No stored amount changes; only the label of legacy terms differs when the reporting currency differs from the tax account currency. |
| D-09 | Savings APY / market return in the forecast (PLN-10). Today accrued growth is added to the projected balance daily. | (a) Keep the projected total but show growth as a separate valuation/accrual bridge line and exclude it from cash-floor and safe-to-spend checks. (b) Remove accrual from cash entirely and only count credited interest when scheduled. | (a) now, (b) as an opt-in policy. (b) lowers projected balances for savings users. |
| D-10 | Unpaid recurring occurrences older than the overdue lookback (PLN-14). | (a) List them in the commitments register as exposure with aging; forecast cash unchanged unless the user includes them. (b) Add them to today's forecast cash. | (a). Avoids phantom debt from series paid outside Crystal. |

D-01, D-02, D-03 remain USER APPROVED; D-04, D-05, D-07 proceed as additive implementations; D-06 is a required safeguard.

## 7. Compatibility and persistence permissions

All new fields optional; zod schema extended additively (`entityRecordSchema` already accepts extra keys for overrides — verify per field). Writes keep the existing single-document revision check (409 on stale). Multi-record operations (post + link + override) are done as one blob write. No migration rewrites stored amounts, statuses or dates; legacy rows are interpreted with today's semantics.
