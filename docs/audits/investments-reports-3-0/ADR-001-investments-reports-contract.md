# ADR-001 — Crystal Investments & Reports 3.0 Shared Financial & Data Contract

**Date:** 2026-12-17  
**Branch / Baseline:** `feat/investments-reports-3-0` from `origin/main` (`0cfd4dbee386f154a77d116181961ab09fd46cbe`)  
**Status:** PROPOSED FOR PHASE 0 GATE REVIEW (additive compatible extensions; material semantic shifts marked explicitly for approval)

---

## 1. Workstream Ownership & Shared Infrastructure Matrix

Crystal 3.0 consists of three coordinated workstreams on one shared JSONB document (`FinancialData` in `types.ts`, validated by `server/src/schemas.ts`, persisted per user in `server/src/data.ts`, and indexed by `server/src/sliceRegistry.ts`):

| Domain / Capability | Authoritative Owner | Integration / Consumer Contract |
|---|---|---|
| Account identity, type, status, ownership share, effective balance | **Accounts & Transactions 3.0** (`utils/balanceEngine.ts`, `utils/accountScope.ts`, `utils/accountsModel.ts`) | Investments & Reports reuse `countsIn`, `holdsMoney`, `resolveAccountBalance`, `actualAnalyticsTransactions`, `economicLoanTransactions`. No duplicate account balance store. |
| Booked Ledger movements, splits, transfers, reversals, attachments | **Accounts & Transactions 3.0** (`utils/transactionChanges.ts`, `utils/transactionLinks.ts`, `utils/lockedFields.ts`) | Investment settlements, dividends, fees, invoice settlements, and tax payments link to or post via shared Ledger write paths (`saveTransaction`). |
| Projected commitments, recurring series, occurrence overrides, Safe-to-Spend, FIRE | **Planning 3.0** (`utils/forecastModel.ts`, `utils/occurrenceOverrides.ts`, `utils/safeToSpend.ts`, `utils/firePlanning3.ts`, `server/src/invoiceSchedule.ts`, `server/src/warrantBillMatches.ts`) | Warrant tax installments, approved invoice payment terms, and user-approved future dividends/contributions/trip commitments feed Planning through `recurringTransactionOverrides` and `billsAndPayments` / `invoices`. Note: Planning 3.0 commit `e91da354` intentionally removed multi-mode forecast (`forecastCommandModel.ts`), `scenarioStudio.ts`, `forecastSnapshots.ts`, `spendingAllowances.ts`, `goalReserves.ts`, and `forecastLiquidity.ts`; Investments & Reports 3.0 respects that decision and does NOT reintroduce removed Planning modes. |
| Canonical securities, listings, positions, lots, quotes, investment events, returns | **Investments 3.0** (`utils/investments.ts`, `utils/investmentMetrics.ts`, `utils/portfolioHistory.ts`, `utils/benchmark.ts`, `utils/portfolioInsights.ts`) | Owns `investmentInstruments`, `investmentPositions`, `investmentLots`, `investmentEvents` (additive compatibility with `investmentTransactions` and `warrants`). Exposes canonical holdings, basis (FIFO & Average Cost), and returns to Reports, Tax Pack, Challenges, Wrapped, Home, and Ask Crystal. |
| Financial Metrics Registry, Reports, Weekly Review, Trips, Invoices, Challenges, Wrapped, Tax Pack | **Reports 3.0** (`utils/financialMetricsRegistry.ts` extending `docs/audits/financial-analytics/03-financial-metrics-catalog.md`, `utils/reportsModel.ts`, `utils/weeklyRecap.ts`, `utils/trips.ts`, `utils/invoicesModel.ts`, `utils/challengesModel.ts`, `utils/wrappedModel.ts`, `utils/taxPack.ts`) | Consumes canonical owners rather than duplicating balance, loan, net worth, or cost-basis arithmetic. |
| Data Quality & Diagnostics | **Shared** (`utils/dataQuality.ts`, `utils/financialActionCenter.ts`) | Investment/report defects (identity collisions, oversells, missing basis, missing historical FX, orphan invoice/trip links) emit deterministic `DataIssue` records without ever flagging bank-vs-Crystal balance discrepancies. |

---

## 2. Binding Product Constraints (Non-Negotiable)

1. **User control authoritative:** Manual corrections, price locks, valuation overrides, tax overrides, trip edits, and invoice settlements survive reload, sync, refresh, and forecast regeneration. Original provider/source evidence is retained separately from effective user-controlled fields (`lockedFields`, `recurringTransactionOverrides`, `manualPriceLocks`, `sourceSnapshot`).
2. **Budgets independent of cash-flow forecasting:** Budgets, trip budgets, quote drafts, historical spending extrapolations, allocation targets, estimated dividends, and tax estimates **never** automatically inject projected cash movements into Planning Forecast. Only explicitly confirmed commitments (with user-selected account, currency, amount, and date) enter the forecast.
3. **No mandatory bank closing-balance reconciliation:** Crystal never emits mismatch warnings, confidence penalties, period locks, or adjustment transactions solely because a reported bank balance differs from Crystal's effective balance.

---

## 3. Additive Data & Calculation Contracts

### 3.1 Canonical Instrument, Listing, Position, Event, and Lot Model (`IR-101`, `IR-102`)
- **Backward compatibility:** Existing `InvestmentTransaction` (`investmentTransactions[]`), `Account` (`type: 'Investment'`), `Warrant` (`warrants[]`), `manualWarrantPrices`, and `priceHistory` remain intact and readable.
- **Additive entities (in `FinancialData` & `SLICE_KEYS`):**
  - `investmentInstruments`: canonical security identity (`id`, `name`, `isin?`, `assetClass`, `subType`, `primaryListingId?`, `economicCurrency?`, `sectorExposure?`, `geographyExposure?`, `fundDisclosures?`, `aliases[]`).
  - `investmentListings`: exchange-qualified listing (`id`, `instrumentId`, `ticker`, `exchangeMic?`, `exchangeName?`, `quoteCurrency`, `unitScale?`, `providerMappings?`).
  - `investmentPositions`: broker/account-specific position (`id`, `accountId`, `instrumentId`, `listingId?`, `openingDate?`, `openingQuantity?`, `openingCostBasis?`, `openingBasisCurrency?`, `basisKnown?`, `status: 'open' | 'closed'`).
  - **Extended `InvestmentTransaction` (and event adapter):** additive optional fields `instrumentId`, `listingId`, `positionId`, `accountId`, `eventType` (`buy | sell | deposit | withdrawal | dividend | interest | reinvestment | fee | withholding | grant | vest | split | reverse_split | spinoff | merger | transfer_in | transfer_out | redemption | exercise | expiry | valuation | opening_position | correction`), `tradeDate`, `settlementDate`, `effectiveDate`, `fee`, `feeCurrency`, `withholding`, `withholdingCurrency`, `grossAmount`, `netAmount`, `fxRate`, `fxSource`, `settlementAmount`, `settlementCurrency`, `linkedCashTxId`, `linkedTransferId`, `lotAllocations`, `status` (`booked | pending | future | reversed | unresolved`), `manualLocks`, `sourceEvidence`.
- **Identity & migration rule (`IR-107`):** Unambiguous symbols (single account, single currency) backfill deterministically; ambiguous symbols (same ticker on multiple currencies/exchanges or multiple broker accounts without explicit link) remain flagged for user confirmation and are **never** destructively merged.
- **Broker cash models:** Support both (a) explicit brokerage settlement cash accounts (checking-to-broker deposit is external to broker, internal to household; internal buy/sell uses broker cash without double-counting) and (b) existing simplified direct-settlement accounts (buy/sell creates or links one cash leg).

### 3.2 Historical FX & Market Data Policy (`IR-103`, `IR-104`, `IR-205`, `IR-206`)
- **Historical FX store:** Additive `historicalFxRates` cache + `manualFxOverrides` (`{ date, base, quote, rate, source, locked }`).
- **Authorized free source:** Frankfurter ECB API (`https://api.frankfurter.dev/v1/{from}..{to}?base=EUR` and `/v1/{date}?base=EUR`) — zero API key required, zero account data sent.
- **Conversion precedence:** (1) Actual recorded settlement amount/rate on transaction, (2) user manual historical FX override, (3) exact-date ECB/provider observation, (4) documented prior business-day observation (up to configurable age window, labeled `prior-observation` for weekends/holidays), (5) explicit `unavailable` / labeled `current-rate-estimate` — **never** silent `1:1` parity or silent future rate.
- **Quote freshness & zero-vs-missing:** Distinguish `verified`, `delayed`, `stale`, `manual`, `locked`, `estimated-last-trade`, `estimated-cost`, and `unknown`, plus explicit `zero-terminal-value` with evidence (`status: 'zero-valued'`). Manual price locks (`locked: true`) survive batch refreshes until explicitly reset.
- **Historical portfolio series:** Never backfill current quantity prior to dated opening snapshot or first trade (`INV-04`); never backfill current balance prior to dated evidence (`INV-05`). Coverage % by position and by value is computed and disclosed alongside every historical series.

### 3.3 Acquisition Basis & Performance Methodology (`IR-102`, `IR-401`..`IR-406`)
- **Lot Engine:** Single shared lot engine serving `investments.ts`, `investmentMetrics.ts`, `HoldingPanel.tsx`, and `taxPack.ts` (`INV-16`). Supports both `fifo` and `average` methodologies over the exact same canonical events. Unknown opening basis marks gain as `incomplete` (`basisComplete: false`), never `costBasis = 0`.
- **Oversells:** Real oversells (`exceedsAvailableShares`) are surfaced as `unresolved` events for user repair, never silently clamped to hide negative holdings.
- **Returns:**
  - **Simple return:** `(endingValue + externalOutflows - externalInflows - openingValue) / capitalDenominator` (disclosed denominator).
  - **Money-weighted return (XIRR):** Portfolio-level uses portfolio-boundary cash flows (external deposits/withdrawals + opening/closing value including brokerage cash); security-level uses buys/sales/distributions. Robust multi-bracket solver detects missing sign changes or multiple roots and returns `unavailable` / `ambiguous` instead of guessing; periods `< 90` days flagged `shortPeriodUnreliable: true`.
  - **Time-weighted return (TWR):** Exact subperiod chaining where boundary valuations exist; falls back to clearly labeled `Modified Dietz` approximation when intermediate daily valuations are incomplete (`INV-13`).
  - **Attribution Bridge (`IR-402`):** `Opening + External Net Contributions + Grants/In-Kind + Price Change + FX Change + Income - Fees - Taxes + Unresolved Residual = Closing`.
  - **Benchmark Replay (`IR-403`):** Aligns flow dates, benchmark currency/FX, and common coverage start date (`restrict` or explicitly disclose pre-coverage exclusion — never silently buys at first quote as if historical prices existed). Price-return vs total-return methodology explicitly tagged on presets/series.
  - **Rebalancing & Scenarios (`IR-406`):** Self-contained hypothetical contribution/rebalancing/sale/shock analysis inside Investments Performance & Allocation, using shared `firePlanning3.ts` / Planning commitment proposals on explicit user approval — compatible with `e91da354` (no reintroduction of removed Forecast modes).

### 3.4 Shared Financial Metrics Registry (`IR-105`)
- Extends `docs/audits/financial-analytics/03-financial-metrics-catalog.md` into code (`utils/financialMetricsRegistry.ts`).
- Every metric has a canonical ID, owner selector, scope contract (`asOfDate`, `startDate`, `endDate`, `accountIds`, `ownerScope`, `currency`, `ratesSnapshot`, `basis: 'actual' | 'economic' | 'cash' | 'forecast'`), unit, sign convention, denominator, methodology version, and transaction/event drill-down resolver.
- **Period Budget Policy (`RPT-02`):** Default to matching `Budgeting.tsx` calendar-month boundary; partial-period proration (`days / daysInMonth` or `days / 30.44`) is explicitly labeled and user-selectable, never silent.
- **Extrapolation Policy (`RPT-03`):** Month-end pace in Reports (`monthEndForecast`) is strictly analytical and clearly labeled; it never writes to Planning Forecast.

### 3.5 Reports, Weekly Review, Trips, Invoices, Tax Pack, Challenges, Wrapped
- **Saved Views & Filters (`RPT-18`, `RPT-19`):** Store `categoryIds[]`, `merchantIds[]`, `accountIds[]`, `tagIds[]`, and optional `relativePreset` (`mtd | lastMonth | 3m | ytd | 12m | custom`) with backward-compatible fallback to legacy string names.
- **Trips (`IR-601`..`IR-603`):** Introduce persistent `FinancialTrip` records (`id: uuid`, `title`, `startDate`, `endDate`, `countries`, `travelers`, `accountIds`, `pinnedTransactionIds`, `excludedTransactionIds`, `reimbursements`, `preBookingIds`, `budgetAmount?`, `externalSource?: 'wandergrid'`, `externalId?`, `status: 'suggested' | 'confirmed'`). Geographical clustering produces `suggested` trips; confirmed trips retain stable IDs across redetections. WanderGrid import is strictly optional API/JSON/CSV import with preview, dedup, and zero automatic forecast writes.
- **Invoices (`IR-604`..`IR-606`):** Separate `direction: 'sent'` (Receivables) and `'received'` (Payables) views and totals; support `InvoiceAllocation` (many-to-many bounded payment allocations, credit notes, overpayments, reversals) and separate `manualPaidWithoutLedger` from `ledgerSettled`.
- **Tax Pack (`IR-701`..`IR-706`):** Jurisdiction + effective-year policy metadata (`verificationStatus: 'evidence-only' | 'user-configured' | 'verified-official'`, `officialSourceUrls`, `verifiedAt`). Never hardcode unverified Belgian capital gains / warrant / deduction rules — verify against official FPS Finance (`financien.belgium.be`) sources or mark as `evidence-only` / `manual-configuration` with professional-review flag. City suggestion (`defaultCity`) never auto-changes tax residence without user confirmation.
- **Challenges & Wrapped (`IR-801`..`IR-805`):** Use canonical `netWorth`, `debtPrincipalRemaining` (fixing `totalCost - paidPrincipal - paidInterest` bug `RPT-12`), and coverage-aware `noSpendDays` (`RPT-17` — only days within verified account transaction coverage). Configurable relative health indicators replace arbitrary €20k/€100k hardcodes while preserving existing unlocked badges/history. Wrapped export supports full privacy redaction across text, charts, and file metadata.

---

## 4. Semantic Decisions Requiring Awareness / Approval Before Material Migration

All Phase 1–8 schema additions are **strictly additive and backward compatible**. The following semantic dispositions should be confirmed at the Phase 0 gate before switching default UI calculations:

1. **D-IR-01 (Symbol Collisions across Accounts):** Existing single-account symbols consolidate cleanly by `(accountId, instrumentId)` while keeping a "Consolidated by instrument" view when verified `instrumentId` matches. Legacy accounts sharing a raw ticker string across different currencies or unknown exchanges remain separate until the user confirms identity (`AT-001`..`AT-004`). **Recommendation:** Approve additive backfill + unresolved review queue.
2. **D-IR-02 (Unknown Acquisition Basis & Historical FX):** Legacy positions without opening trades/dates or without historical FX will be labeled `Incomplete basis` / `Current-rate estimate` rather than inventing `cost = 0` or `FX = 1:1` (`AT-005`, `AT-006`, `AT-009`). **Recommendation:** Approve strict non-fabrication policy.
3. **D-IR-03 (Challenges Debt Remaining `RPT-12`):** `challengesModel.ts` currently computes `remaining = totalCost - paidPrincipal - paidInterest` (mixing interest into remaining principal). Switching to canonical `outstandingPrincipal` from `resolveAccountBalance` / `generateAmortizationSchedule` changes the displayed "remaining debt" metric in Challenges to match Accounts & Debt Payoff. **Recommendation:** Approve aligning Challenges to canonical principal remaining.
4. **D-IR-04 (Belgium & Jurisdiction Tax Rules `IR-703`):** Per spec, unverified tax legislation must NOT be hardcoded; Phase 7 will verify current official FPS Finance guidance or present evidence-only/user-configured summaries with explicit assumptions. **Recommendation:** Approve evidence-first policy.
