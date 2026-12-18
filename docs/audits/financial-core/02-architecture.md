# Crystal Financial Core — Architecture & Source-of-Truth Specification

## 1. Architectural Evolution (Consolidation Without Rewrite)

Crystal's existing codebase already possessed strong domain models (`utils.ts`, `utils/transactionChanges.ts`, `utils/scheduleModel.ts`, `utils/forecastModel.ts`). The primary architectural defect was **semantic fragmentation**: UI forms, account detail screens, forecasts, safe-to-spend, subscriptions, alerts, and backend API views each re-implemented pieces of balance calculation, loan splitting, credit card settlement matching, and recurrence expansion independently.

Rather than introducing a speculative rewrite or new persistence database, this initiative consolidates Crystal around a **4-layer Financial Core** built directly on the existing single-JSONB persistence model (`FinancialData`):

```mermaid
flowchart TD
    L1["Layer 1: Authoritative Persisted Data<br/>Accounts · Ledger Transactions · Recurring Rules · Overrides · Bills · Warrants · Goals · Loan Overrides"]
    L2A["Money & Currency<br/>utils/monetaryInput.ts · parseAmount.ts · currencies.ts"]
    L2B["Date & Recurrence<br/>utils.ts addMonthsClamped · advanceRecurrenceDate"]
    L2C["Balance Engine<br/>utils/balanceEngine.ts · transactionChanges.ts"]
    L2D["Amortization & Loan Engine<br/>utils.ts generateAmortizationSchedule · utils/loanMath.ts"]
    L2E["Credit Card Statement Engine<br/>utils/creditCardModel.ts"]
    L2F["Occurrence & Reconciliation Engine<br/>utils/scheduleModel.ts buildOccurrences · matchPaid"]
    L3["Layer 3: Financial Computation<br/>Forecast (forecastModel.ts) · Safe-to-Spend · Goals · Subscriptions · Budget · Debt Plan · Tax Pack · Bridge"]
    L4["Layer 4: Feature Consumers<br/>Dashboard · Accounts · Ledger · Calendar · Forecast · Investments · Reports · Assistant · Alerts · Public API / MCP"]

    L1 --> L2A & L2B & L2C & L2D & L2E & L2F
    L2A & L2B & L2C & L2D & L2E & L2F --> L3
    L3 --> L4
```

## 2. Shared Domain Engines & Source-of-Truth Decisions

### 2.1 Money & Currency (`utils/monetaryInput.ts`, `utils/parseAmount.ts`, `utils/currencies.ts`, `utils.ts`)
Four explicitly separated contracts:
1. **Interactive Monetary Input** (`parseInteractiveAmount`, `sanitizeInteractiveInput`): Preserves raw user text during typing (`"650."`, `"650,42"`, `".42"`, `""`), treats a single `.` or `,` as a decimal separator (never as thousands), distinguishes empty/incomplete from `0`, and accepts pasted localized values (`"€ 1.234,56"`).
2. **Committed Monetary Value** (`parseCommittedAmount`, `formatCommittedAmount`, `normalizeAmountOnBlur`): Validates finite/sign/zero rules and rounds using `currencyDigits(currency)` (`2` for EUR/USD, `0` for JPY, `3` for KWD, `8` for BTC).
3. **Localized Import Parsing** (`parseAmount`): Preserved exclusively for CSV/bank imports where `"1.234"` means thousands.
4. **Financial Arithmetic** (`safeAdd`, `safeSubtract`, `safeMultiply`, `safeRound` in `utils.ts`): Backed by `big.js`.

### 2.2 Balance Engine (`utils/balanceEngine.ts`)
One canonical contract shared across Ledger mutations (`planTransactionChanges`), Account Detail (`resolveRealTodayBalance`), Forecast opening balances (`forecastFromData`), Forecast history (`buildDailyBalanceDeltas`), Safe-to-Spend (`computeSafeToSpend`), and Bank Sync (`useEnableBankingSync`):
- **Restatement Separation**:
  - Balance accounting (`isRestatedForBalance`): `isCombinedParent` and split children whose `parentTransactionId` is in `splitParentIds` are restated (the split parent holds the account balance movement).
  - Spending/category analytics (`isRestatedForAnalytics`): `isSplitParent` and `isCombinedParent` are excluded so categorized split children and underlying bank entries are counted once.
- **Loan & Lending Accounting (`effectiveBalanceEffect`)**:
  - `Loan` incoming payment (`type === 'income'` with `principalAmount != null`): moves loan liability balance by `+abs(principalAmount)`.
  - `Lending` outgoing repayment (`type === 'expense'` with `principalAmount != null`): moves lending asset balance by `-abs(principalAmount)`.
  - All other transactions: `tx.amount` converted to `account.currency`.
- **As-Of-Date Balance (`asOfAccountBalance`)**: Stored `account.balance` minus all balance-effective movements strictly after `asOfDateIso`. Confirmed future-dated movements are returned separately by `confirmedFutureTransactions()` for Forecast projection.

### 2.3 Amortization & Loan Breakdown Engine (`utils.ts`, `utils/loanMath.ts`)
- `generateAmortizationSchedule(account, transactions, overrides, referenceDate)` uses `addMonthsClamped()` (preventing Jan 31 → Mar 3 month-end overflow), deterministic `referenceDate`, and explicit installment matching (`tx.loanInstallmentNumber` or `loan-pmt-<id>-<n>`) before calendar-month fallback.
- `resolveLoanPaymentBreakdown()` is the single authority for transaction form principal/interest splitting:
  - Excludes `editingTransactionId` / `editingTransferId` before computing the schedule.
  - Resolves target installment by explicit `installmentNumber`, exact date, same month, or unique ≤5-day cross-month boundary (marking equidistant ties `isAmbiguous: true` instead of silently picking installment #1).
  - Handles zero-interest loans, deferrals (`full` and `interest_only`), partial payments, extra principal payments, custom overrides, and cross-currency payment conversion while guaranteeing `principal + interest === totalPayment`.
- `generateSyntheticLoanPayments()` preserves unpaid past-due installments and attaches `principalAmount`, `interestAmount`, and `loanInstallmentNumber` so Forecast projects `-totalPayment` on Checking and `+principalAmount` on Loan (or `-principalAmount` on Lending and `+totalPayment` on Checking).

### 2.4 Credit Card Statement & Settlement Allocation Engine (`utils/creditCardModel.ts`)
- `calculateStatementPeriodsForDate(startDay, dueDay, referenceDate, accountId)` clamps short months and ensures consecutive periods have zero gap and zero overlap (`end = nextStart - 1 day`).
- `reconcileCreditCardStatements(card, allTransactions, referenceDate, convert)` runs chronological FIFO settlement allocation across consecutive statements:
  1. Separates card spending/refunds/fees/interest from settlement transfers (any transfer into the card from another account, supporting changed settlement accounts) and settlement reversals (transfers back out of the card).
  2. Applies reversals against prior settlements.
  3. Carries forward net statement credits.
  4. Allocates each settlement chronologically (oldest closed unpaid statement `endIso < paymentDate` first, then open statement, then overpayment carry-forward as credit to subsequent statements). Each settlement transaction is never allocated beyond its actual amount.
  5. Pre-history boundary guard prevents a settlement on the earliest pre-Crystal due date from falsely prepaying the current open cycle.

### 2.5 Warrant Tax Lifecycle (`types.ts`, `utils/forecastModel.ts`, `hooks/useDomainCrudHandlers.ts`)
- Authoritative source of truth: `warrant.taxPayments[]` (`PaymentTermStatus`: `'pending' | 'partial' | 'paid' | 'withheld' | 'expired' | 'cancelled'`).
- Derived bills (`warrant-tax-<warrantId>-<termId>`) are generated ONLY for open statuses (`'pending'` for full amount, `'partial'` for remaining `amount - paidAmount`).
- Terminal statuses (`'paid'`, `'withheld'`, `'expired'`, `'cancelled'`) never regenerate; `'expired'`, `'withheld'`, and `'cancelled'` appear in the Calendar Archive via `archivedWarrantTaxBills()` and can be restored or undone.
- `'withheld'` records payroll/income tax withholding without creating a duplicate cash expense, while `utils/taxPack.ts` tracks `warrantTaxWithheldTotal` separately from `warrantTaxPaidTotal`.
- Ownership (`resolveWarrantTaxAccountId`) is strictly independent of Forecast UI account filters.

### 2.6 Occurrence & Reconciliation Engine (`utils/scheduleModel.ts`, `utils/forecastModel.ts`)
- `matchPaid()` runs deterministically (sorted inputs) in four strict passes:
  1. Explicit bill links (`bill.linkedTransactionId`) and named recurring links (`recurringSourceId` + `recurringOccurrenceDate`).
  2. Series-linked nearest-date matches within half a period (max 4.5 days).
  3. Domain-specific transfer matching for `type === 'transfer'` occurrences (account pair, direction, currency, effective amount, date window).
  4. Unlinked non-transfer matching for recurring series AND one-time bills using effective overridden amounts (`o.amount`), currency matching, and equal-score ambiguity rejection.
- Skipped and paid occurrences never consume candidate transactions.
- `buildOccurrences()` matches only posted transactions (`date <= todayStr`) so future-dated Ledger transactions never prematurely mark future occurrences `'paid'`.
- `projectBalances()` reconciles `confirmedFutureTransactions` against open future occurrences using `matchPaid()`, projecting each confirmed future Ledger movement once and suppressing its duplicate planned occurrence.
- Overdue handling is governed by explicit `overduePolicy: 'window' | 'all' | 'none'` (default `'window'` = 7 days), with excluded older overdue occurrences disclosed in `projection.excludedOverdueOccurrences`.

## 3. Rejected Alternatives
- **Double-entry SQL migration**: Rejected — unnecessary for solving the confirmed calculation bugs and would break backward compatibility with Crystal's single-JSONB backup/export and sync format.
- **Global removal of `transferId` exclusion in `matchPaid()`**: Rejected — would allow internal Checking→Savings transfers to falsely reconcile ordinary expenses. Replaced with domain-specific transfer matching restricted to `type === 'transfer'` occurrences.
- **Replacing `parseFloat()` globally with CSV `parseAmount()`**: Rejected — CSV `parseAmount("1.234")` parses as thousands (`1234`), which would corrupt 3-decimal currencies and interactive typing. Replaced with dedicated `utils/monetaryInput.ts`.
