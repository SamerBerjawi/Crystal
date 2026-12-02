# Crystal Financial Core — Implementation Summary

## New Financial Core Modules Created
1. `utils/monetaryInput.ts` — Interactive monetary parsing (`parseInteractiveAmount`, `sanitizeInteractiveInput`), committed validation (`parseCommittedAmount`), and currency-precision formatting (`formatCommittedAmount`, `normalizeAmountOnBlur`).
2. `utils/loanMath.ts` — Authoritative loan/lending payment breakdown engine (`resolveLoanPaymentBreakdown`).
3. `utils/creditCardModel.ts` — Clamped statement period builder (`calculateStatementPeriodsForDate`) and chronological FIFO settlement allocation engine (`reconcileCreditCardStatements`).
4. `utils/balanceEngine.ts` — Canonical balance effect (`effectiveBalanceEffect`), restatement predicates (`isRestatedForBalance`, `isRestatedForAnalytics`), `asOfAccountBalance`, `confirmedFutureTransactions`, and `buildDailyBalanceDeltas`.
5. `utils/dataRemediation.ts` — Read-only diagnostic scanner (`diagnoseFinancialData`) and idempotent safe remediation runner (`applySafeRemediations`).
6. `tests/unit/financialCoreIntegrity.test.ts` — Independent Financial Truth Fixtures A–F and regression test matrix.

## Modified Files & Key Changes

### Core Domain & Types
- `types.ts`: Added `loanInstallmentNumber?: number` on `Transaction`; `principalAmount`, `interestAmount`, `loanInstallmentNumber` on `RecurringTransaction`; widened `BillPaymentStatus` & `PaymentTermStatus` with `'partial' | 'withheld' | 'cancelled'` and added `paidAmount`, `resolvedDate`, `linkedTransactionId`.
- `utils.ts`: Added `addMonthsClamped()`; refactored `generateAmortizationSchedule()` for month-end clamping, explicit `referenceDate`, and explicit installment linking; wired `calculateStatementPeriods()`, `getCreditCardStatementDetails()`, and `generateSyntheticCreditCardPayments()` to `utils/creditCardModel.ts`; updated `generateSyntheticLoanPayments()` to accept `referenceDate`, preserve unpaid past-due installments, and attach principal/interest split metadata; added `referenceDate` to `generateSyntheticPropertyTransactions()`.
- `utils/transactionChanges.ts`: Delegated balance effects, restatement checks, and currency rounding to `utils/balanceEngine.ts` (adding principal-only `Lending` repayment support).

### Transaction Entry & Forms
- `utils/transactionForm.ts`: Wired `withAutoLoanSplit()` to `resolveLoanPaymentBreakdown()`; rewrote `editLoanPart()` to preserve raw typing strings and decimal points/commas; added `normalizeLoanPartOnBlur()` and `validateLoanSplit()`; fixed `initialTxForm()` zero-preservation and Lending transfer leg loading; fixed `planTransactionSave()` to validate split against intended payment and convert cross-currency loan splits consistently.
- `components/AddTransactionModal.tsx`: Wired `useScheduleContext().loanPaymentOverrides`, `transactions`, and `transactionToEdit` into `withAutoLoanSplit()`; cleared `loanInstallmentNumber` on date/account change; added blur normalization and inline principal/interest errors.
- `components/ui/Fields.tsx` & `components/ui/AmountPad.tsx`: Added localized paste sanitization via `utils/monetaryInput.ts` / `parseAmount.ts`.
- `pages/AccountDetail.tsx`: Passed `loanInstallmentNumber` from Payment Plan into `AddTransactionModal`.

### Schedule, Forecast, Warrants & Planning
- `utils/scheduleModel.ts`: Passed `today` into `syntheticSeries()`; propagated loan split metadata onto `Occurrence`; upgraded `matchPaid()` for deterministic sorting, one-time bill reconciliation, effective overridden amounts, domain-specific transfer matching, currency checks, and ambiguity rejection; filtered `buildOccurrences()` matching to posted transactions (`<= todayStr`).
- `utils/forecastModel.ts`: Added `applyWarrantTaxBillUpdate()`, `resolveWarrantTaxAccountId()` (independent of UI `selected` accounts), `archivedWarrantTaxBills()`, `firstGoalContributionDate()`; added confirmed future Ledger event stream (`kind: 'ledger'`) with occurrence deduplication; added domain-aware Loan/Lending principal-only legs in `projectBalances()`; migrated `forecastFromData()` opening balances to `asOfAccountBalance()`; added explicit `overduePolicy` & `excludedOverdueOccurrences`.
- `hooks/useDomainCrudHandlers.ts`: Fixed `handleSaveBillPayment()` via `applyWarrantTaxBillUpdate()` and `handleMarkBillAsPaid()` for derived `warrant-tax-*` obligations with duplicate-payment guard.
- `pages/Schedule.tsx`, `pages/Forecasting.tsx`, `components/OccurrenceRow.tsx`, `components/ForecastDayPanel.tsx`, `components/ForecastList.tsx`, `components/InvestmentModal.tsx`: Added `Withheld from income` action, Forecast warrant-tax resolution parity with Undo, warrant tax Archive listing & Restore, `recurringOccurrenceDate` propagation on post, `buildDailyBalanceDeltas` history walk, and full status selector on warrant installments.
- `utils/safeToSpend.ts`: Consolidated on `asOfAccountBalance`, `buildOccurrences`, `confirmedFutureTransactions`, and `matchPaid`.
- `utils/subscriptionsModel.ts` & `pages/Subscriptions.tsx`: Consolidated `renewals()` and `serviceTotals()` on reconciled `buildOccurrences`.
- `utils/goalsModel.ts`: Consolidated cadence start date onto `firstGoalContributionDate`.
- `hooks/useSyncedBillMatcher.ts`: Replaced duplicate cycle arithmetic with `advanceRecurrenceDate()`, filtered paused/restated items, and persisted `linkedTransactionId`/`resolvedDate`/`recurringOccurrenceDate`.

### Downstream Modules, Sync & Backend
- `utils/accountDetailModel.ts`: Migrated `resolveRealTodayBalance()` to `utils/balanceEngine.ts`.
- `components/accounts/CreditCardLayout.tsx` & `components/accounts/HubSummaries.tsx`: Migrated statement rows/summaries to canonical `reconcileCreditCardStatements()` / explicit `today`.
- `utils/reportsModel.ts`: Excluded `isMarketAdjustment` from `isCounted()` (fixing Reports and FIRE trailing cashflow).
- `utils/netWorthBridge.ts` & `components/NetWorthBridgeWidget.tsx`: Added `netWorthIsAsOfToday` to eliminate future-tx double-subtraction, normalized `.slice(0, 10)` comparisons, and passed unfiltered non-parent transactions so external transfers are preserved.
- `utils/assistantTools.ts`: Aligned `safe_to_spend`, `get_overview`, `net_worth_bridge`, `subscriptions`, and synthetic series with `mergeWarrantTaxBills`, explicit `today`, closed-account exclusion, and non-parent bridge transactions.
- `utils/dashboardModel.ts`: Capped MTD flow and liquidity spend at `today`, used `resolveAccountBalance` for liquid cash and credit card balance.
- `utils/debtPlanInputs.ts`: Filtered loan transactions to posted (`<= todayStr`) with explicit `referenceDate` and override-safe APR derivation.
- `utils/investments.ts`: Added buy-before-sell same-day tie-breaker and closed-lot average reset.
- `utils/taxPack.ts`: Added `warrantTaxes` paid/withheld reporting without cash expense duplication; normalized trade dates & uppercase symbols.
- `utils/threeWayMerge.ts`: Prevented `InvestmentTransaction` key collision by narrowing `PriceHistoryEntry` detection to objects without `id`/`symbol`.
- `hooks/useEnableBankingSync.ts`: Preserved future-dated ledger offsets on bank balance sync; stopped premature `lastSyncedAt` advance on untargeted/non-tx syncs.
- `server/src/alertRules.ts` & `server/src/apiViews.ts`: Aligned warrant tax merging, stale-bill stripping, partial remainders, future-dated opening balances, CC overpayment sign, ended/skipped series filtering, and `includeInAnalytics`/`excludeFromBudget` parity.

## Before-and-After Verification (Sanitized Real-Scenario Metrics)
| Scenario | Before | After |
|---|---|---|
| Mortgage installment (Month 38 of 300, payment €2,156.68) | Used stale balance × rate/12 → €906.81 P / €1,249.87 I (off by >€103/mo) | Resolves Month 38 from payment plan → **€1,010.19 P / €1,146.49 I** (exact match) |
| Credit card settlement (Oct 19–Nov 18 statement, €2,342.88 paid Dec 1) | Counted prior Nov 1 settlement (€78.33) in period, missed Dec 1 → **€2,264.55 still due** | FIFO allocates Nov 1 to Oct statement & Dec 1 to Nov statement → **€0.00 due** |
| Warrant tax resolution (€3,083.14 marked Expired / Withheld) | Coerced back to `'pending'` → **−€3,083.14 regenerated in Forecast** | Persists `'expired'` / `'withheld'` on warrant → **€0.00 in Forecast**, visible in Archive |
| Future-dated salary (€4,000, today cash €10,000) | Subtracted from today, omitted from projection → **€10,000 after payday** | Today **€10,000**, after payday **€14,000** (counted once with or without recurring rule) |
| Mortgage Forecast Net Worth (Checking €10k, Mortgage −€100k, €1,200 = €750 P + €450 I) | Equal transfer legs (−€1,200 / +€1,200) → **€0 net worth change** | Checking **€8,800**, Mortgage **−€99,250**, Net Worth change **−€450** |
