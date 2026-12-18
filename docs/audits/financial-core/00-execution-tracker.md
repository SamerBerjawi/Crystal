# Crystal Financial Core — Execution Tracker

- **Branch**: `refactor/financial-core-integrity` (branched from `main` @ `20c4eca2`)
- **Reference Date**: `2026-12-02`
- **Status**: Phases 1–5 Complete & Verified

## Quality Gate Summary
| Check | Baseline | Final |
|---|---|---|
| `npm run lint` (`tsc --noEmit && tsc -p tsconfig.strict.json`) | PASS | **PASS** |
| `cd server && npm run build` (`tsc`) | PASS | **PASS** |
| `npx vite build` (production bundle, no version bump) | — | **PASS** |
| `npm test` (`node:test` unit suite) | 793 / 793 PASS | **806 / 806 PASS** (+13 comprehensive fixture/matrix groups) |
| Legacy scripts (`utils.test.ts`, `crypto.test.ts`, `schemas.test.ts`, `rateLimit.test.ts`, `lockRules.test.ts`) | All PASS | **All PASS** |
| Live Browser QA (`http://localhost:3000`) | — | **PASS** (Mortgage split, decimal `.`/`,`, excess validation, bill expire/archive/restore, cross-module parity) |

## Phase Checklist

### Phase 1 — Immediate Stabilization & Known Defects
- [x] **FIX-001** — Authoritative loan/mortgage principal & interest breakdown (`utils/loanMath.ts`, `utils.ts`, `utils/transactionForm.ts`, `components/AddTransactionModal.tsx`, `pages/AccountDetail.tsx`)
- [x] **FIX-002** — Interactive decimal monetary inputs & split-vs-total validation (`utils/monetaryInput.ts`, `utils/transactionForm.ts`, `components/ui/Fields.tsx`, `components/ui/AmountPad.tsx`, `components/AddTransactionModal.tsx`)
- [x] **FIX-003** — Warrant tax installment lifecycle (`pending | partial | paid | withheld | expired | cancelled`), persistence, Forecast/Calendar actions, archive visibility (`types.ts`, `hooks/useDomainCrudHandlers.ts`, `utils/forecastModel.ts`, `pages/Schedule.tsx`, `pages/Forecasting.tsx`, `components/OccurrenceRow.tsx`, `components/ForecastDayPanel.tsx`, `components/InvestmentModal.tsx`)
- [x] **FIX-004** — Canonical credit card statement & FIFO settlement allocation engine (`utils/creditCardModel.ts`, `utils.ts`, `utils/scheduleModel.ts`, `components/accounts/CreditCardLayout.tsx`, `components/accounts/HubSummaries.tsx`)
- [x] **FIX-005** — Future-dated Ledger transactions in opening balance & canonical forecast event stream with occurrence deduplication (`utils/balanceEngine.ts`, `utils/forecastModel.ts`, `utils/scheduleModel.ts`)
- [x] **FIX-006** — Domain-aware mortgage/loan & lending balance and forecast accounting (`utils/balanceEngine.ts`, `utils/transactionChanges.ts`, `utils/forecastModel.ts`, `utils.ts`)
- [x] **FIX-007** — Canonical effective balance rules shared across Ledger mutations, Account Detail, Forecast opening balances, and historical daily walks (`utils/balanceEngine.ts`, `utils/transactionChanges.ts`, `utils/accountDetailModel.ts`, `utils/forecastModel.ts`, `pages/Forecasting.tsx`)

### Phase 2 — Financial Core Consolidation
- [x] Money & Currency 4-contract separation (`utils/monetaryInput.ts`, `utils/parseAmount.ts`, `utils/currencies.ts`)
- [x] Date & Recurrence consolidation (`addMonthsClamped`, clamped short-month statement periods, explicit `referenceDate` across synthetic generators)
- [x] Balance Engine consolidation (`utils/balanceEngine.ts`)
- [x] Occurrence & Reconciliation consolidation (`matchPaid` one-time bills, override effective amounts, domain-specific transfer matching, ambiguity protection, determinism, `recurringOccurrenceDate` propagation, `hooks/useSyncedBillMatcher.ts`)
- [x] Stable warrant tax account ownership independent of Forecast UI selection (`resolveWarrantTaxAccountId`)
- [x] Explicit overdue handling policy (`overduePolicy: 'window' | 'all' | 'none'`) + `excludedOverdueOccurrences` disclosure

### Phase 3 — Core Planning & Ledger Integrity
- [x] `utils/safeToSpend.ts` migrated to `asOfAccountBalance`, `buildOccurrences`, `confirmedFutureTransactions`, and `matchPaid`
- [x] `utils/subscriptionsModel.ts` + `pages/Subscriptions.tsx` + `utils/assistantTools.ts` migrated to reconciled `buildOccurrences` renewals
- [x] `utils/goalsModel.ts` + `utils/forecastModel.ts` sharing `firstGoalContributionDate`

### Phase 4 — Downstream Financial Features & Backend Audit
- [x] `utils/reportsModel.ts` & `utils/fireModel.ts` (`!tx.isMarketAdjustment` in `isCounted`)
- [x] `utils/netWorthBridge.ts` & `components/NetWorthBridgeWidget.tsx` (`netWorthIsAsOfToday`, date `.slice(0,10)`, unfiltered transfer legs)
- [x] `utils/assistantTools.ts` (`mergeWarrantTaxBills` in `safe_to_spend`/`get_overview`, explicit `today` reference date, closed-account exclusion, non-parent bridge txs)
- [x] `utils/dashboardModel.ts` (MTD & liquidity future-date capping, `resolveAccountBalance` for liquid cash & CC balance)
- [x] `utils/debtPlanInputs.ts` (posted transactions filter `<= todayStr`, explicit `referenceDate`, override-safe rate derivation)
- [x] `utils/investments.ts` (same-day buy-before-sell ordering, closed-lot average reset)
- [x] `utils/taxPack.ts` (`warrantTaxes` paid vs withheld tracking without cash duplication, `.slice(0,10)` & uppercase symbol matching)
- [x] `utils/threeWayMerge.ts` (prevent `InvestmentTransaction` date+price key collisions during 409 conflict merges)
- [x] `server/src/alertRules.ts` & `server/src/apiViews.ts` (merged open warrant taxes, stale bill stripping, partial bills, ended-series guard, CC overpayment sign, future-dated balance backing-out, `includeInAnalytics` & `excludeFromBudget` parity)
- [x] `hooks/useEnableBankingSync.ts` (preserve future-dated ledger offsets on balance sync; do not advance `lastSyncedAt` when transactions are skipped)

### Phase 5 — Data Remediation, Regression Suite, Browser QA & Release Validation
- [x] Safe diagnostic, dry-run & idempotent remediation engine (`utils/dataRemediation.ts`)
- [x] Independent Financial Truth Fixtures A–F + full regression matrix (`tests/unit/financialCoreIntegrity.test.ts`)
- [x] Full verification suite (`lint`, server `tsc`, `npx vite build`, 806 unit tests, legacy scripts)
- [x] Live browser functional verification against `http://localhost:3000`
- [x] All 7 audit documentation deliverables finalized in `docs/audits/financial-core/`


## PR #362 Independent Review & Pre-Merge Hardening (2026-12-02)

| Workstream | Status | Notes |
|---|---|---|
| **REVIEW-001** Duplicate credit card reconciliation | DONE | Shared allocation ownership (`collectCreditCardAllocations`, `domainReconciledSynthetic`) + partial-aware `matchPaidDetailed()` |
| **REVIEW-002** Partial mortgage installments & `extraPrincipal` | DONE | Added `ScheduledPayment` `'Partial'` status, remaining P/I fields, mixed explicit+legacy merge, zero double-counting of `extraPrincipal`, updated all loan views & Debt Payoff |
| **REVIEW-003** Unsafe warrant data remediation | DONE | Preserves legacy bills with unpreserved evidence (`expired`, `withheld`, `cancelled`, `paid`, `partial`) until confirmed; atomic migration + cleanup on confirmation |
| **REVIEW-004** Explicit reconciliation link validation | DONE | `validateExplicitTransactionLink()` + `reconcileLinkedObligationsOnTxChange()` wired into CRUD & `buildOccurrences()`; validates account, currency, direction, classification, reversal, pending, transfer single-ownership, and amount |
| **REVIEW-005** Historical unpaid credit card statements | DONE | `generateSyntheticCreditCardPayments()` emits ALL unpaid statements (historical + previous + current + next) + explicit pre-60m `openingDebt`/`openingCredit` carry-forward |
| **REVIEW-006** Strict settlement classification | DONE | `classifyCreditCardSettlementTransaction()` rejects orphan `xfer-*`, cash advances, non-funding accounts, and pending/reversed rows while supporting legitimate alternative funding accounts |
| **Section 2 Edge Cases** | DONE | Split-date future transfers preserved, horizon-independent future matching (`end + 7d`), future-tx actuals cutoff, ISO 20022 `PDNG` → `isPending` exclusion, budget-capped allocations |
| **Section 3 Follow-Ups (1–4)** | DONE | Calendar overdue parity (`overdueInWindow`), Net Worth Bridge loan/lending interest decomposition, server `lowBalanceAlerts` reconciliation & synthetic card/loan parity, Debt Payoff `stuck` detection with `extra > 0` |
| **Section 4 Full-Pipeline Tests** | DONE | 7 new comprehensive full-pipeline suites in `tests/unit/financialCoreIntegrity.test.ts` (813 total unit tests passing) |
| **Section 5 PostgreSQL Persistence & E2E** | DONE | Isolated embedded PostgreSQL 18.4 + Express production backend + Vite preview: 5/5 Financial Core persistence Playwright tests + 24/24 Transactions + 27/28 API + full backend restart verified |
