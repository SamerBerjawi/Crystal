# Crystal Investments & Reports 3.0 — Phase 0 Assessment (`IR-001` through `IR-004`)

**Date:** 2026-12-17  
**Branch:** `feat/investments-reports-3-0`  
**Origin Baseline SHA:** `0cfd4dbee386f154a77d116181961ab09fd46cbe` (`origin/main`, incorporating PR #371 Accounts & Transactions 3.0 and PR #372 Planning 3.0)

---

## 1. Workstream Reconciliation (`origin/main`)

1. **Accounts & Transactions 3.0 (PR #371, `42452d35`):** Delivered `utils/balanceEngine.ts`, `utils/accountScope.ts` (`countsIn`, `holdsMoney`), `utils/dataQuality.ts` (`dataQualityIssues` explicitly excluding bank-vs-Crystal balance discrepancies), `utils/lockedFields.ts`, `utils/transactionChanges.ts`, `utils/transactionLinks.ts`, `utils/lenderSchedule.ts`, `utils/creditCardModel.ts`, `utils/statementFormats.ts`, `utils/deletedSync.ts`, `utils/threeWayMerge.ts`, and `hooks/useLocalDay.ts`.
2. **Planning 3.0 (PR #372, `0cfd4dbe`):** Delivered `utils/forecastModel.ts`, `utils/occurrenceOverrides.ts`, `utils/safeToSpend.ts`, `utils/debtCashFlow.ts`, `utils/firePlanning3.ts`, `utils/goalOptimizer.ts`, `utils/annualPlanner.ts`, `utils/financialActionCenter.ts`, `server/src/invoiceSchedule.ts`, `server/src/warrantBillMatches.ts`, `PaymentTerm.currency`, and `useLocalDay` integration.
   - **Important note on commit `e91da354`:** Planning 3.0 intentionally removed multi-mode forecast (`forecastCommandModel.ts`), `scenarioStudio.ts`, `forecastSnapshots.ts`, `spendingAllowances.ts`, `goalReserves.ts`, and `forecastLiquidity.ts` prior to merging PR #372. Investments & Reports 3.0 does **not** reintroduce those removed Planning surfaces; `IR-406` (rebalancing & portfolio what-if scenarios) will operate as a self-contained hypothetical analysis view inside Investments Performance/Allocation, creating Planning commitments only on explicit user approval.
3. **Prior Financial Integrity Fixes (PR #367, #369, #370):** Verified intact in `origin/main` via `tests/unit/ir3Phase0Audit.test.ts` (booked-only `actualAnalyticsTransactions`, mortgage P&I economic decomposition `economicLoanTransactions`, rounded full sale tolerance `exceedsAvailableShares`, and `invoiceLedgerStatus`).

---

## 2. Application & Infrastructure Inventory (`IR-001`)

### Investments Surfaces
- **Hub & Routing (`utils/navigation.ts`, `hooks/useAppRouter.ts`, `App.tsx:1307-1340`):**
  - `/investments` → `InvestmentsPage` (`pages/Investments.tsx`) with 4 tabs (`portfolio`, `holdings`, `performance`, `activity` via `?tab=`)
  - `/investments/:symbol` → `HoldingDetail` (`App.tsx:1311` renders `InvestmentsPage` with `linkedSymbol`)
  - Segment filter: `All | Stocks | ETFs | Crypto | Warrants | Spare change | Pension | Other`
  - Inactive/sold toggle (`showInactive`), price refresh (`Update prices`), `+ Add` trade/grant (`InvestmentModal.tsx`), manual/bulk/Twelve Data/Smart Fetch price editor (`WarrantPriceModal.tsx`), account adjustment/edit/delete (`AccountForm.tsx`, `BalanceAdjustmentModal.tsx`, `AccountDeletePreview.tsx`)
  - Subcomponents: `PortfolioHero.tsx`, `PortfolioCards.tsx`, `HoldingsTreemap.tsx`, `PerformancePanel.tsx`, `BenchmarkSection.tsx`, `HoldingsTable.tsx`, `HoldingPanel.tsx`, `InvestmentCandlestickChart.tsx`
- **Core Investment Models:** `utils/investments.ts`, `utils/investmentMetrics.ts`, `utils/portfolioHistory.ts`, `utils/portfolioInsights.ts`, `utils/benchmark.ts`, `utils/saleQuantity.ts`, `utils/smartPrice.ts`.

### Reports Surfaces
- **7 Tabs in Reports Hub (`utils/navigation.ts:89-100`, `hooks/useAppRouter.ts`):**
  - `/reports` → `pages/Reports.tsx` + `components/ReportPanel.tsx` (14 presets across 4 groups, date presets `MTD`/`Last month`/`3M`/`YTD`/`12M`, `GroupBy: merchant | category`, saved views in `preferences.savedReportViews` + legacy localStorage fallback, CSV export `exportReportCsv`)
  - `/weekly` → `pages/WeeklyRecap.tsx` + `utils/weeklyRecap.ts` (Mon–Sun weekly navigation, daily rhythm, categories/merchants, hot budgets, upcoming 7-day bills, side-panel drilldown)
  - `/trips` → `pages/Trips.tsx` + `utils/trips.ts` + `components/TripMap.tsx` (foreign country clustering, rename/exclude/pin overrides in `preferences.trips`, manual trip bills, OSM/custom/off map policy)
  - `/invoices` → `pages/Invoices.tsx` + `components/InvoiceModal.tsx` + `utils/invoicesModel.ts` + `server/src/invoiceSchedule.ts` (Invoices & Quotes tabs, status filter, search, aging summary, printable HTML, single full-payment Ledger posting, installment schedule modal)
  - `/challenges` → `pages/Challenges.tsx` + `utils/challengesModel.ts` + `components/PredictionCard.tsx`, `PredictionModal.tsx`, `BadgeInspectModal.tsx` (7 tabs: Score & Level, Trophy Room, Missions & Sprints, Budget Mastery, Debts & Goals, Predictions, Records)
  - `/wrapped` → `pages/Wrapped.tsx` + `components/WrappedStoryModal.tsx` + `utils/wrappedModel.ts` (year selector, story modal, monthly breakdown, top merchants/categories, net worth change, mileage, life events, trips, no-spend streak)
  - `/tax-pack` → `pages/TaxPack.tsx` + `utils/taxPack.ts` + `utils/taxCountries.ts` + `utils/taxApi.ts` + `server/src/taxDocs.ts` (country/year selectors, average/FIFO sales, warrant tax records, keyword/tag/custom deductible categories, encrypted document upload/download, CSV + ZIP pack export)

### Persistence, Server Endpoints & Provider Capabilities
- **Persistence:** Single JSONB blob per user in `financial_data` (`server/src/data.ts`), validated by Zod (`server/src/schemas.ts`), declarative slice keys in `server/src/sliceRegistry.ts` + `utils/sliceRegistry.ts`.
- **Relevant Server Endpoints:** `/api/data` (GET/POST/PATCH), `/api/benchmarks/history` (GET, 24h in-memory cache up to 100 entries, rate-limited 20/min, requires `X-Twelve-Data-Key`), `/api/smart-fetch` (GET/POST, SSRF-guarded via `urlGuard.ts`, rate-limited 30/min, inert `text/plain` CSP sandbox), `/api/tax-docs` (GET/POST/PATCH/DELETE + `/:id/file` + `/export` streaming ZIP via `zipStream.ts`), `/api/v1/*`, `/api/mcp`.
- **Provider Inventory & Quotas:**
  - **Twelve Data (`src/services/twelveDataService.ts`, `server/src/benchmarks.ts`):** Free tier 8 API credits/min (client enforces 250ms spacing); `/quote`, `/symbol_search`, `/exchange_rate`, `/time_series` (`outputsize=5000`); requires user-supplied `twelveDataApiKey`; plain index symbols often require paid plans so presets use ETFs (`SPY`, `URTH`, `QQQ`, `VWCE:XETR`).
  - **Frankfurter ECB (`src/services/exchangeRates.ts`):** `https://api.frankfurter.dev/v1/latest?base=EUR` — free, no key, zero account data sent; also supports `/v1/{date}?base=EUR` and `/v1/{from}..{to}?base=EUR` for historical ECB daily FX rates (business days only).
  - **Smart Fetch (`server/src/smartFetcher.ts`, `utils/smartPrice.ts`):** User-configured web page selector proxy with SSRF protection (`urlGuard.ts`).
  - **Offline / No-Key Fallback:** Manual single/bulk price entry in `WarrantPriceModal.tsx`, manual FX rates in `preferences.conversionRates`, and local JSON/CSV imports remain functional with zero external keys.

---

## 3. Audit Register Disposition (All 38 Findings)

| ID | Priority | Verified Status | Code Evidence / Reproduction | Target Task |
|---|---|---|---|---|
| INV-01 | P1 | CONFIRMED | `investments.ts:119`, `investmentMetrics.ts:126-130` call `toEur(amount, currency)` with current rates only | IR-103 |
| INV-02 | P1 | CONFIRMED | `investments.ts:32-45,92-105` key `holdingsMap` by `symbol`; `InvestmentTransaction` lacks `accountId` | IR-102 |
| INV-03 | P1 | CONFIRMED | `investments.ts:33`, `investmentMetrics.ts:118` collapse on `symbol.toUpperCase()` with no exchange/MIC | IR-101 |
| INV-04 | P1 | CONFIRMED | `portfolioHistory.ts:74` initializes untraded holdings with current `h.quantity` from day 0 | IR-102, IR-104 |
| INV-05 | P1 | CONFIRMED | `portfolioHistory.ts:107` uses current `acc.balance` for historical dates when `accTxs` empty; `investments.ts:139` falls back to last trade/cost | IR-104, IR-206 |
| INV-06 | P1 | PARTIAL | `realizedGains` flags `invalidSaleIds`, `buildHoldingsOverview`/`portfolioHistory` skip oversells; no unresolved queue or user resolution UI | IR-102, IR-201 |
| INV-07 | P1 | CONFIRMED (gap) | `InvestmentTransaction.type` is `'buy' \| 'sell'` only; omits fees, dividends, interest, deposits, withdrawals, withholding | IR-201, IR-202 |
| INV-08 | P1 | CONFIRMED | `investmentMetrics.ts:160-163` aggregates security buy/sell flows instead of portfolio-boundary deposits/withdrawals | IR-401 |
| INV-09 | P1 | CONFIRMED (gap) | `investments.ts:67-76,155-161` treats `grantPrice * quantity` as cost without separating FMV, personal cash, and taxable basis | IR-305 |
| INV-10 | P1 | PARTIAL | `HoldingSummary` has `priceUnavailable` only; lacks timestamp, source, freshness, lock state, and zero-vs-missing distinction | IR-206 |
| INV-11 | P2 | CONFIRMED | `benchmark.ts:8-9` converts flows at today's FX and replays in index currency | IR-403 |
| INV-12 | P2 | CONFIRMED | `benchmark.ts:47-51` (`priceOn`) substitutes `prices[0].close` before price history starts (`startsBeforeData` warning only) | IR-403 |
| INV-13 | P2 | CONFIRMED (gap) | `investmentMetrics.ts` implements XIRR only; no TWR or Modified Dietz | IR-401 |
| INV-14 | P2 | CONFIRMED | `investmentMetrics.ts:186-187` groups currency concentration by trading/quote currency only | IR-302 |
| INV-15 | P2 | CONFIRMED (gap) | `investmentMetrics.ts:183` uses position-level `1 / HHI` without disclosed ETF look-through / overlap | IR-302 |
| INV-16 | P2 | CONFIRMED | `taxPack.ts:107-195` (`salesInRange`) duplicates FIFO/average lot replay independently of `investments.ts` | IR-102, IR-702 |
| INV-17 | P2 | CONFIRMED (gap) | No corporate action lifecycle (split, reverse split, merger, spin-off, in-kind transfer, redemption, exercise, expiry) | IR-203 |
| INV-18 | P2 | CONFIRMED (gap) | No typed investment income events or Ledger/Planning dividend commitment links | IR-207, IR-405 |
| RPT-01 | P1 | CONFIRMED | `reportsModel.ts`, `weeklyRecap.ts`, `wrappedModel.ts`, `challengesModel.ts`, `trips.ts`, `taxPack.ts` reimplement metrics locally | IR-105 |
| RPT-02 | P1 | CONFIRMED | `reportsModel.ts:186-206` (`monthsInPeriod`) scales monthly budgets by `days / 30.44` for partial months | IR-503 |
| RPT-03 | P1 | PARTIAL (safe) | `reportsModel.ts:246-255` (`monthEndForecast`) does NOT inject into Forecast; needs explicit analytical-only provenance/registry | IR-503 |
| RPT-04 | P1 | CONFIRMED | `trips.ts:116` derives ID as ``trip:${start}`` from inferred cluster start date | IR-601 |
| RPT-05 | P1 | CONFIRMED | `trips.ts:97-113` promotes any foreign cluster `>= 2` txs (not matching `isOnline`) directly to a trip without user confirmation | IR-601 |
| RPT-06 | P1 | CONFIRMED | `trips.ts:62` (`spentOf`) returns `0` for `income` rows (ignoring refunds/reimbursements) and lacks traveler splits/commitments | IR-602, IR-603 |
| RPT-07 | P1 | PARTIAL | `PaymentTerm` supports `linkedTransactionIds`, `invoiceSchedule.ts` projects terms, but `buildInvoicePaymentTransaction` only creates single full payments and invoice-level partial/credit/overpayment lifecycle is incomplete | IR-605 |
| RPT-08 | P1 | CONFIRMED | `invoicesModel.ts:112-118` (`visibleDocuments`) mixes `direction: 'sent'` and `'received'` in one list; `paidThisMonth` ignores payables | IR-604 |
| RPT-09 | P1 | CONFIRMED | `taxPack.ts:145,185` skips oversells silently and assumes zero/incomplete acquisition cost rather than flagging unresolved basis | IR-702 |
| RPT-10 | P1 | CONFIRMED | `taxPack.ts:78,228` uses `INVESTMENT_INCOME` regex on category/description instead of typed investment/Ledger links | IR-704 |
| RPT-11 | P1 | CONFIRMED | `taxCountries.ts` lacks effective-year versioning, official source citations, verification status, and professional-review assumptions | IR-703 |
| RPT-12 | P1 | CONFIRMED | `challengesModel.ts:145` computes `remaining = Math.max(0, totalCost - paidPrincipal - paidInterest)` subtracting interest from total repayment cost | IR-801 |
| RPT-13 | P1 | CONFIRMED | `challengesModel.ts:92-119` (`netWorthHistory`) walks back using transaction sums only, ignoring market/asset valuations | IR-801 |
| RPT-14 | P2 | CONFIRMED | `challengesModel.ts:83,219-222` uses `20 - Math.abs(totalDebt)/1000` and hardcoded €100k/€1M thresholds | IR-801 |
| RPT-15 | P2 | CONFIRMED | `WeeklyRecap.tsx:38`, `Challenges.tsx:136`, `TaxPack.tsx:52`, `Wrapped.tsx:189` capture mount-time dates instead of `useLocalDay` | IR-505, IR-802 |
| RPT-16 | P2 | CONFIRMED (gap) | `weeklyRecap.ts` recomputes live only; no immutable original snapshot vs recomputed comparison | IR-506 |
| RPT-17 | P2 | CONFIRMED | `wrappedModel.ts:83-103` & `weeklyRecap.ts:128-129` count days with no recorded transactions as verified no-spend days | IR-804 |
| RPT-18 | P2 | CONFIRMED | `reportsModel.ts:9-21` (`ReportFilters`, `SavedReportView`) store mutable `merchant`, `category`, `accountId` strings | IR-502 |
| RPT-19 | P2 | CONFIRMED | `reportsModel.ts:9-21` stores fixed `startDate`/`endDate` without relative preset persistence | IR-502 |
| RPT-20 | P2 | PARTIAL | `exportReportCsv` escapes formulas (`= + - @`) and uses main currency, but lacks filter/scope/methodology header & Wrapped/PDF redaction controls | IR-507, IR-805 |

---

## 4. Baseline Verification & Performance Measurements (`IR-002`)

### Build, Lint & Test Gates (Baseline `0cfd4dbe`)
- `npm run lint` (`tsc --noEmit && tsc -p tsconfig.strict.json`): **PASSED** (0 errors).
- `cd server && npm run build` (`tsc`): **PASSED** (0 errors).
- `npx vite build`: **PASSED** (9,236 modules transformed, built in 5.78s).
- `npx tsx --test tests/unit/ir3Phase0Audit.test.ts`: **PASSED** (14/14 assertions across 2 suites, 0 failed).
- `npm test`: **PASSED** — `1,147` node:test assertions (`1,147` pass, `0` fail) plus `utils.test.ts` and 15 standalone `server/src/*.test.ts` suites (`crypto`, `schemas`, `rateLimit`, `lockRules`, `urlGuard`, `logRedaction`, `externalMcp`, `agent`, `mcp`, `assistant`, `benchmarks`, `taxDocs`, `apiViews`, `zipStream`).
- **PostgreSQL Availability:** `psql` / `pg_isready` / local Postgres is **not installed** in this execution environment; server unit suites (`schemas.test.ts`, `taxDocs.test.ts`, `apiViews.test.ts`, `benchmarks.test.ts`, `alerts.test.ts`, `zipStream.test.ts`, etc.) run in full, while live PostgreSQL integration suites (`backupRestore.integration.test.ts`, `taxDocs.integration.test.ts`) are environment-blocked until a disposable Postgres instance is provided.

### Performance Baselines (`npx tsx docs/audits/investments-reports-3-0/benchmark.ts`)
- `buildReport (10,000 txns)`: **64.86 ms** (heap Δ -3.75 MB)
- `buildReport (50,000 txns)`: **253.50 ms** (heap Δ 12.13 MB)
- `buildRecap (10k txns)`: **7.59 ms** (heap Δ 11.48 MB)
- `detectTrips (10k txns)`: **10.96 ms** (heap Δ 28.08 MB)
- `buildWrapped (10k txns)`: **49.09 ms** (heap Δ 9.05 MB)
- `buildTaxSummary (10k txns)`: **5.07 ms** (heap Δ -55.91 MB)
- `challengeMetrics (10k txns)`: **9.64 ms** (heap Δ 13.97 MB)
- `buildPortfolioHistory (25 holdings x 5,001 quotes)`: **12.18 ms** (heap Δ 41.38 MB)
- `buildHoldingsOverview + buildPerformance + buildBenchmark (50 holdings, 2,000 trades)`: **13.49 ms** (heap Δ -50.55 MB)

### Baseline Screenshots & Visual Findings (`docs/screenshots/investments-reports-3-0/phase0/`)
- **56 synthetic demo screenshots** captured across desktop `1440x900` (light & dark), tablet `768x1024` (light), and mobile `375x812` (light & dark) covering all 11 Investments & Reports tabs plus `HoldingDetail`.
- Visually inspected `investments-portfolio--desktop-1440-light.png`, `investments-holdings--mobile-375-dark.png`, `reports-studio--desktop-1440-dark.png`, and `reports-tax-pack--mobile-375-light.png`.
- Visual observations recorded: demo portfolio shows flat historical chart due to unpopulated price history, bottom floating action bar slightly overlaps lower summary stats at `1440x900` unscrolled, and Tax Pack explicitly surfaces `"Read from your city in Settings (Brussels)"` directly under country selection (`AT-094` target).

### Dry-Run Diagnostic Baseline (`npx tsx docs/audits/investments-reports-3-0/diagnose.ts`)
- Executed against `demoSeed` (`EUR`, 18 accounts, 24 transactions, 8 investment transactions, 2 warrants, 2 invoices): `untradedInvestmentAccounts: 3`, `paidWithoutLedgerEvidence: 1`, zero collisions/oversells.

---

## 5. Migration & Testing Strategy (`IR-004`)

1. **Additive, Idempotent Schema Evolution:** All new Phase 1–8 structures (`investmentInstruments`, `investmentListings`, `investmentPositions`, `investmentLots`, `historicalFxRates`, `financialTrips`, `reviewSnapshots`, `taxJurisdictionConfigs`, plus additive optional fields on existing entities) are optional fields in `FinancialData` (`types.ts`), `SLICE_KEYS` (`sliceRegistry.ts`), and `.passthrough()` Zod schemas (`server/src/schemas.ts`).
2. **Non-Destructive Legacy Backfill:** Unambiguous single-account, single-currency holdings map cleanly to deterministic IDs (`inst:<symbol>`, `pos:<accountId>:<instId>`). Ambiguous multi-account or multi-currency symbols are preserved untouched and surfaced in Data Quality / Portfolio identity review for user confirmation.
3. **Rollback Safety:** Reverting commits leaves all legacy fields (`accounts`, `investmentTransactions`, `warrants`, `invoices`, `priceHistory`, `manualWarrantPrices`, `preferences.trips`, `preferences.savedReportViews`) intact and readable.
4. **Acceptance Coverage:** All 111 acceptance scenarios (`AT-001`..`AT-111`) will be exercised incrementally through Phases 1–9 using synthetic fixtures, deterministic clocks, stubbed provider HTTP responses, and Playwright multi-viewport light/dark E2E flows.
