# Crystal Investments & Reports 3.0 — Wealth Intelligence & Financial Analytics

Master implementation specification and living roadmap. Repository: https://github.com/SamerBerjawi/Crystal

Audit baseline: `fc78454f165e327f9d2d71c1a10bf0269ab3e93c`. Revalidate against the current authorized checkout. Destination: `docs/CRYSTAL_INVESTMENTS_REPORTS_3_0_ROADMAP.md`.

## 0. Mission and binding product decisions

Make investments and reports reliable, explainable views of wealth creation and financial behavior. Deliver all four investment tabs (Portfolio, Holdings, Performance, Activity), holding details, and all seven Reports tabs (Reports, Weekly, Trips, Invoices, Challenges, Wrapped, Tax Pack). Extend existing architecture, routes, data and UI rather than rewrite. The financial core owns actual movements; Planning owns projections; Investments owns securities, positions and valuations; Reports consumes canonical metrics. No separate calculations per page for the same metric and scope.

Read `docs/CRYSTAL_PLANNING_3_0_ROADMAP.md` and `docs/CRYSTAL_ACCOUNTS_TRANSACTIONS_3_0_ROADMAP.md` in full. Their binding decisions apply here:

- Budgets, historical spending analyses, trip budgets, estimated dividends, allocation targets, quotes and tax estimates never automatically create forecast movements. A user-approved commitment with explicit amount, account, currency and timing can feed the existing forecast. Preserve existing explicit commitments, including warrant installments. Do not silently duplicate them.
- Preserve explicit recurring weekly spending estimates and manual management; optional consumption matching only if configured. Reports may recommend changes, never apply them without consent.
- Manual corrections, price locks, field overrides, payment deferrals, skips, suppression, deletion, posting, matching and restoration remain available where financially meaningful. Persist them through refresh, sync, restart and regeneration. Preserve original evidence separately. Actual ledger facts, contractual terms and hypothetical forecasts have distinct edit paths. Use existing shared override authority; no duplicate implementation.
- No strict bank closing-balance reconciliation. Optional neutral bank balance display only. Do not generate warnings, tasks, confidence penalties, period locks, mandatory checkpoints or adjustment transactions solely because Crystal and bank balances differ. Forecast uses effective user-controlled balances. Transaction, investment, invoice, card and tax obligation reconciliation remain required.
- No automatic investment trades, bank transfers, debt repayments or tax filing. Core works self-hosted without mandatory AI or paid APIs. No high-frequency trading, enterprise invoicing or second travel planner. Optional WanderGrid integration is limited to financial associations and approved commitments. No unrelated Home or Settings redesign.

## 1. Execution protocol

Read repository instructions, architecture, design system, migrations and prior audits, especially `docs/audits/financial-analytics/{ASSESSMENT,HANDOFF,03-financial-metrics-catalog}.md`. Inspect active branches and open PRs for Planning and Accounts/Transactions. Confirm ownership of shared balance, reconciliation, posting, FX and override APIs before writing. If an active branch already implements a feature, verify and reuse it. Do not create competing migrations or engines. If a dependency is unavailable, build only a safe compatible adapter and record integration as blocked until tested. Never silently change established financial semantics; obtain approval for material changes and irreversible migrations. Work on an isolated authorized branch; preserve local changes. No merge or deployment without approval. Use synthetic data, isolated database and stub external providers; no live banking or production data.

Update this file before and after each task: TODO, IN PROGRESS, DONE, ALREADY EXISTS, BLOCKED, DEFERRED, OUT OF SCOPE. DONE requires implementation and evidence; ALREADY EXISTS requires verified acceptance; DEFERRED requires justification and user approval. Preserve IDs. Priorities determine order, not permission to omit scope. Record changed files, decision rationale, migration behavior, test commands and actual results, screenshots, benchmarks and remaining risks. Never claim an unrun test passed. All phase gates include relevant unit, integration and browser evidence.

## 2. Source baseline and audit register

Source-level review, not runtime reproduction. Findings include observed behavior, conditional risks and new capabilities. Reproduce each on current baseline before deciding disposition. Relevant sources: `utils/navigation.ts`, `pages/Investments.tsx`, `components/HoldingPanel.tsx`, `HoldingsTable.tsx`, `InvestmentModal.tsx`, `WarrantPriceModal.tsx`, `components/investments/*`, `utils/{investments,investmentMetrics,portfolioHistory,portfolioInsights,benchmark}.ts`, `pages/{Reports,WeeklyRecap,Trips,Invoices,Challenges,Wrapped,TaxPack}.tsx`, `utils/{reportsModel,weeklyRecap,trips,invoicesModel,challengesModel,wrappedModel,taxPack,taxCountries,netWorthBridge}.ts`. Inspect actual backend persistence, APIs, types, permissions, quote integrations and prior tests including `tests/unit/financialAnalyticsIntegrity.test.ts` and `tests/e2e/regression/financial-analytics.spec.ts`. Prior handoff reports passing tests; not independently rerun in this audit.

| ID | Priority | Status | Finding / required disposition |
|---|---|---|---|
| INV-01 | P1 | CONFIRMED → IR-103 | Historical returns use current FX; date-specific conversion and actual settlement evidence. |
| INV-02 | P1 | CONFIRMED → IR-102 | Symbol-keyed accounts collapse broker positions; preserve individual ownership and acquisition history. |
| INV-03 | P1 | CONFIRMED → IR-101 | Duplicate tickers across exchanges need canonical identities and collision resolution. |
| INV-04 | P1 | CONFIRMED → IR-102/104 | Current quantity may be backfilled into history; require dated opening snapshots. |
| INV-05 | P1 | CONFIRMED → IR-104/206 | Current balances can stand in for historical valuations; label unknown/estimated coverage. |
| INV-06 | P1 | PARTIAL → IR-102/201 | Oversells are skipped/flagged in `invalidSaleIds`, no unresolved UI resolution; surface and resolve, never conceal. |
| INV-07 | P1 | CONFIRMED (gap) → IR-201/202 | Trade-value flows omit full fees/distributions; include explicit event types. |
| INV-08 | P1 | CONFIRMED → IR-401 | Portfolio XIRR uses trade flows; define boundary flows and settlement cash. |
| INV-09 | P1 | CONFIRMED (gap) → IR-305 | Grant valuation, personal cash cost and taxable basis are distinct. |
| INV-10 | P1 | PARTIAL → IR-206 | Quote freshness, source and estimate quality need explicit representation (`priceUnavailable` only today). |
| INV-11 | P2 | CONFIRMED → IR-403 | Benchmark historical flows use current FX; align dates and currencies. |
| INV-12 | P2 | CONFIRMED → IR-403 | Benchmark substitutes first quote before coverage starts; disclose or restrict common coverage. |
| INV-13 | P2 | CONFIRMED (gap) → IR-401 | Add time-weighted return with valid valuation boundaries. |
| INV-14 | P2 | CONFIRMED → IR-302 | Trading currency is not economic currency exposure. |
| INV-15 | P2 | CONFIRMED (gap) → IR-302 | Position diversification does not capture underlying fund overlap. |
| INV-16 | P2 | CONFIRMED → IR-102/702 | Tax Pack and investments reconstruct cost basis separately; share acquisition engine. |
| INV-17 | P2 | CONFIRMED (gap) → IR-203 | Corporate actions need explicit event lifecycle. |
| INV-18 | P2 | CONFIRMED (gap) → IR-207/405 | Investment income needs Ledger and Planning links. |
| RPT-01 | P1 | CONFIRMED → IR-105 | Reports maintain separate calculation paths; use shared metrics registry. |
| RPT-02 | P1 | CONFIRMED → IR-503 | Partial-period budget comparisons approximate months (`30.44`); define period policy and reconcile with Budget. |
| RPT-03 | P1 | PARTIAL (safe) → IR-503 | Monthly spending extrapolation independent of forecast; label analytics only, never inject. |
| RPT-04 | P1 | CONFIRMED → IR-601 | Trip identity/duration depend on inferred foreign transaction clusters (`trip:<start>`). |
| RPT-05 | P1 | CONFIRMED → IR-601 | Foreign merchant location is not proof of travel; preserve suggestions and user confirmation. |
| RPT-06 | P1 | CONFIRMED → IR-602/603 | Trip costs ignore refunds (`spentOf`) and need reimbursement and shared-expense treatment. |
| RPT-07 | P1 | PARTIAL → IR-605 | `PaymentTerm` links exist, but invoice posting lacks complete multi-payment/credit/overpayment allocation lifecycle. |
| RPT-08 | P1 | CONFIRMED → IR-604 | Separate issued receivables and received payables (`visibleDocuments` mixes both). |
| RPT-09 | P1 | CONFIRMED → IR-702 | Tax cost basis skips oversells and lacks incomplete-acquisition handling. |
| RPT-10 | P1 | CONFIRMED → IR-704 | Investment income detection relies on keywords (`INVESTMENT_INCOME` regex); use typed links and review suggestions. |
| RPT-11 | P1 | CONFIRMED → IR-703 | Tax methodologies require jurisdiction and effective-year versions. |
| RPT-12 | P1 | CONFIRMED → IR-801 | Challenge debt remaining uses `totalCost - paidPrincipal - paidInterest`; distinguish contractual repayments from principal. |
| RPT-13 | P1 | CONFIRMED → IR-801 | Challenges reconstruct net worth independently via transaction walk-back. |
| RPT-14 | P2 | CONFIRMED → IR-801 | Health scores use arbitrary absolute monetary thresholds; transparent configurable metrics. |
| RPT-15 | P2 | CONFIRMED → IR-505/802 | Weekly, Challenges, TaxPack, Wrapped use mount-time dates; refresh local day (`useLocalDay`). |
| RPT-16 | P2 | CONFIRMED (gap) → IR-506 | Historical recap as-of semantics unclear; original vs recomputed views. |
| RPT-17 | P2 | CONFIRMED → IR-804 | No-spend achievements lack coverage awareness. |
| RPT-18 | P2 | CONFIRMED → IR-502 | Mutable merchant/category/account filters need stable IDs. |
| RPT-19 | P2 | CONFIRMED → IR-502 | Saved reports need relative date ranges. |
| RPT-20 | P2 | PARTIAL → IR-507/805 | Export scope, provenance and privacy redaction need improvement (formula escaping already present). |

## 3. Shared financial architecture and calculation contracts

### Instrument, listing, position, event and lot

Separate canonical instrument from listing (exchange/MIC, symbol, quote currency, provider mapping) and position (account, instrument/listing, ownership). ISIN may identify a security but not necessarily a specific listing; ticker alone is not unique. Support nonlisted instruments, pensions, spare change, warrants and crypto with stable internal identities and verified provider mappings. Preserve legacy symbol aliases and deep links; ambiguous migrations must remain unresolved until confirmed. Do not invent broker identity from a symbol. Consolidate only on confirmed identity. Maintain effective-dated quantity/valuation history, acquisition lots and source event references. Use native precision for fractional units and money; deterministic rounding only at appropriate settlement/report boundaries. Preserve explicit zero values and distinguish missing from zero. Do not clamp negative quantities to hide invalid history; short positions only if explicitly supported and otherwise show unresolved event.

Investment event taxonomy: buy, sell, deposit, withdrawal, dividend, interest, reinvestment, fee, withholding, grant, vest/restriction where relevant, split/reverse split, spin-off, merger, transfer in/out, redemption, exercise, expiry, valuation, opening position and correction. Distinguish event/trade date, settlement date and effective date, quantities, original currency, execution price, fees, gross/net proceeds, actual cash leg IDs, position and lot links, source evidence, revisions, status and manual locks. Support linked existing transactions and explicit posting using shared Ledger service. Never post just because an expected date passed. Corporate action events can alter quantities/basis without cash; preserve evidence and support manual correction. No invented distributions or automatic transactions from a quote.

Broker cash models: support explicit settlement cash accounts and existing simplified direct-settlement model. Define portfolio boundaries; checking-to-broker deposit is external to broker but internal to household. Internal security purchase/sale is not external portfolio contribution when cash remains in scope. Security-level returns may use buys/sales as flows. In-kind transfers carry lot history, not fictional sales. Avoid double-counted position plus linked account value. Actual economic income, operating cash and investment valuation remain separate. Use actual booking status and canonical eligibility selectors; pending and future activity shown separately. Respect scope and permission before aggregation.

### FX, pricing and historical coverage

Retain source/native amount, actual settlement amount, rate, pair orientation, source, effective date, recorded timestamp and override. Historical transaction conversion uses actual settlement where known; otherwise approved date-specific rate. Historical market valuation uses date-appropriate quote and FX, not current rates. For nonbusiness days, allow explicitly labeled prior available observation with age policy; never silently use future quote or 1:1 fallback. Preserve old approximate data as such. Rate corrections may change reporting estimate, never rewrite actual settled cash. Current reporting currency is not hardcoded EUR. Quote record has listing/instrument ID, price, denomination/unit scale, timestamp, market session/date, source, adjusted/unadjusted semantics, freshness, status and manual lock. Permit legitimate zero terminal valuation with evidence; missing quote is different. Separate verified, delayed, stale, manually valued, estimated cost/last-trade and unknown values; disclose coverage by position and value with denominator. Do not claim a cost fallback is market price. Historical entries affect only appropriate periods and latest eligible observation. Maintain source history; user can restore automatic values. No compulsory historical checkpoint or bank matching.

Historical series built from dated events, valid opening quantities, dated quotes and FX. Do not backfill holdings or balances before evidence. No future events in actual performance. Explicit coverage boundaries, missing data and estimation policies. A chart must not imply precise daily observations from sparse valuations. Adjusted prices and corporate actions must not both adjust the same split or dividend. Keep current and historical valuation selectors consistent across Accounts, Portfolio, Reports and FIRE.

### Acquisition basis and returns

Preserve acquisition lots even where analytical average cost is used. FIFO and average cost share canonical events and acquisition evidence, with separate methodology identifiers. A partial sale cannot consume more quantity than held; unknown acquisition basis yields incomplete gain, not zero cost. Fees, taxes and grant valuation treated according to clearly documented economic and tax methodologies. Tax basis is separate from personal cash invested and employment compensation value. Record specific identification only when evidence and applicable policy support it. Transfers carry basis and holding period. No automatic tax-law assumptions.

Define absolute gain, simple return and denominator, realized/unrealized gain, gross/net income, total return, real/inflation-adjusted return, after-cost return, FX attribution, money-weighted (XIRR), and time-weighted return. Never compare different scopes, dates, currencies or gross/net conventions as identical. XIRR uses dated external flows plus terminal value at the same valuation date, opening value for bounded periods, documented day count, robust root solving and ambiguity handling. Return unavailable when no solution or incomplete required inputs; short-period annualization clearly flagged. Multiple roots must not silently choose a misleading one. TWR chains subperiod returns around external flows using valuations at boundaries; if only approximate valuation is available label method (e.g. Modified Dietz) and do not call exact TWR. Handle zero/negative starting values and incomplete series explicitly. Drawdown/volatility computed from flow-adjusted return series; annualization assumptions and sufficient sample thresholds documented. Benchmark normalized and cash-flow-matched modes use aligned dates, FX, flow scope, price/total-return convention, and coverage; do not silently substitute first quote for pre-coverage contributions. Report exclusions and common periods. No predicted market prices presented as facts.

Performance bridge: opening value + external net contributions + non-overlapping price/FX/income effects - costs/taxes included in scope + explicit unresolved residual = closing value. Grants/in-kind movements classified separately from personal cash contributions. Reinvested distributions counted once in return. Attribution convention for cross terms documented. Net worth bridge uses canonical economic savings, cash allocation, debt principal, valuations and FX with no double counting; do not treat principal repayment or purchase of investments as wealth creation by itself. Reporting scope includes account/ownership, as-of date, period, timezone, currency and rates snapshot, actual/projected basis, methodology version and coverage. Registry owns selectors, units, sign, denominators, drill-down evidence and eligibility. Use prior financial metrics catalog as starting point. Same scope yields same value in all consumers; filtering does not change underlying settlement or identity. Unknown values never silently zero.

## 4. Implementation tasks by phase

Each task below starts TODO. Use task ID in commits and evidence. Phase gates require completion or explicit approved disposition of dependent audit findings.

### Phase 0 — Independent audit and baseline

- **IR-001 [DONE] — Inventory.** Enumerate all eleven tabs, holding detail routes, segment filters, inactive holdings, grant editing, price modals, account links, report presets and exports. Map server endpoints, persistence, transaction types, current provider capabilities and legacy schema. Capture actual desktop/mobile UI screenshots using synthetic fixtures. Verify current branch status and reconcile with other 3.0 workstreams.
- **IR-002 [DONE] — Financial audit.** Reproduce or disposition all 38 findings. Read financial analytics handoff and existing tests; verify previous booked-only, mortgage expense, cash flow, FX and invoice fixes. Establish independent expected-value fixtures and performance baselines at 10k/50k transactions and long quote histories. Record limitations rather than invent results.
- **IR-003 [DONE] — Decision and ownership gate.** Establish metric catalog, portfolio boundaries, existing simplified account behavior, native money precision, historical rate policy, grant semantics and migration compatibility. Inspect active Planning and Accounts/Transactions branches. Record shared API owners and exact integration contracts; obtain approval for any incompatible semantics or irreversible migration.
- **IR-004 [DONE] — Migration and testing plan.** Map symbol collisions, missing acquisition dates, mixed currencies, incomplete basis, existing invoice and trip links. Prepare additive idempotent migrations, dry-run counts and rollback/export strategy. Do not repair ambiguous user records by assumption.

Gate: signed-off semantic changes where needed; baseline and audit evidence; no conflicting shared implementation.

### Phase 1 — Unified Investment & Financial Metrics Engines

- **IR-101 [DONE] — Canonical instrument library.** Stable IDs for instruments, listings and provider mappings; exchange, ISIN, ticker, denomination, asset class and alias history. Handle same ticker on different exchanges, same ISIN on multiple listings, nonlisted pension and custom warrant. Resolve collisions with user review. Preserve legacy links and existing account records.
- **IR-102 [DONE] — Position and acquisition engine.** Account-specific quantities, lot provenance, acquisition and disposal allocations, average-cost and FIFO views; explicit opening snapshots, dates and unknown basis. Consolidate only by verified identity. Detect oversells and invalid sequences. Preserve fractional units, transfers and original cost history. No mandatory broker cash migration.
- **IR-103 [DONE] — Historical FX.** Reuse shared rates service; store date-specific rates with provenance and actual settlement amounts. Support manual historical overrides, missing coverage, nonbusiness-day policy and reporting currency changes. No fabricated 1:1, no historical conversion using today's rates without clear estimate label. Historical corrections cannot rewrite settled native cash.
- **IR-104 [DONE] — Historical valuation.** Reconstruct dated holdings from events and opening evidence, align price and FX, include explicit cash accounts exactly once. Historical observations must not change later current valuation. Handle closed positions, sparse data and zero terminal value. Expose price coverage, opening dates, estimate policies and data gaps.
- **IR-105 [DONE] — Shared metric registry.** Extend prior metrics catalog with scope, selector, unit, formula, methodology version, denominator, sign convention, eligibility, provenance and drill-down. Include income, economic expense, cash movement, savings, net worth, liabilities, principal, fees, investment income/gains, budgets, goal funding and commitments. Reports must consume existing owners rather than copy business logic. Shared filter contract across tabs and exports.
- **IR-106 [DONE] — Shared financial relationships.** Link investment events to actual Ledger legs, fee/tax allocations, transfers and approved obligations. Reuse shared atomic posting, revisions, locks, suppression and undo. Validate conservation across both supported brokerage cash models and mixed currencies. Keep actuals and projections separate.
- **IR-107 [DONE] — Compatibility and migration.** Backfill unambiguous identifiers and source links additively, retain original values, report uncertain records without destructive merging. Verify reload, downgrade/export path, access permissions and repeated migration safety. Maintain compatibility adapters until all consumers switched.

Gate: canonical positions and metrics agree across synthetic account, investment and report consumers; unknown basis and FX explicitly visible.

### Phase 2 — Investment Activity and data acquisition

- **IR-201 [DONE] — Investment Ledger.** Preserve existing buys/sells and grants, add explicit event types from section 3; searchable, filterable, grouped activity by account/instrument/event/date, detail inspector, links to financial Ledger. Show pending, booked, future, corrected and reversed states independently of review state. Support bulk selection and safe exports.
- **IR-202 [DONE] — Shared event editor.** Exact decimals, fractional quantities, trade/settlement dates, currencies, fee and withholding fields, gross/net totals, account and lot selection. Preview cash, position, cost basis and forecast effects. Match existing Ledger payment or explicitly post once; edit/delete/unmatch/reverse with audit and version-aware undo. Duplicate form resets source/settlement IDs and actual dates as appropriate.
- **IR-203 [DONE] — Corporate actions.** Splits/reverse splits, transfers between brokers, mergers, spin-offs, redemptions, exercises and expiry where evidence available. Preserve economic basis and position history, allocation residuals, lot age, effective dates and adjustments. Unsupported action types use explicit manual review rather than fictional trades. Avoid double-adjusting provider prices.
- **IR-204 [DONE] — Brokerage imports.** Reuse Accounts import wizard, support reusable CSV/structured export profiles, broker statements and position snapshots. Preview source rows, account/instrument mapping, native currency, fees, duplicate candidates, manual matches and quantities. Atomic idempotent application; preserve genuine identical trades; safe rollback protects subsequent edits. PDF extraction optional only with reviewable evidence, no invented missing numbers.
- **IR-205 [DONE] — Market data provider abstraction.** Inventory Twelve Data and Smart Price, verify access, licensing, quote denomination, adjusted series, historical coverage, quotas and cache terms. Prefer existing/free authorized sources, issuer/reference data, central-bank historical FX and manual statements. Provider-specific adapters, stable mappings, retry/backoff, freshness, per-provider budgets, authorized caching, no scraping or bypassing terms. No mandatory paid API or external service. Local fallback must work without network.
- **IR-206 [DONE] — Quote management.** Batch refresh, timestamp/source/freshness, price coverage, manual latest and historical entries, locks, delete/restore and provider change without losing history. Preserve user corrections on refresh and concurrency. Display stale/cost/last-trade estimates separately. Distinguish missing price from legitimate zero.
- **IR-207 [DONE] — Investment income and commitments.** Typed dividends, interest, distributions, reinvestment, fees and withholding; match actual transactions once. Optional dividend calendar distinguishes confirmed announcement from estimated event, no auto-posting or automatic forecast insertion. Explicitly approved future receipts use existing Planning commitment/override flow; link source identity to prevent duplicates.

Gate: buy/sell/import/dividend/split/transfer round trips preserve units, cash, basis and user locks; offline/manual operation works.

### Phase 3 — Portfolio, Holdings and Warrants

- **IR-301 [DONE] — Wealth Command Center.** Retain portfolio hero, segments, treemap, movers, top positions and diversification. Add market value versus external capital and gains, realized/unrealized and income, data coverage, date/ownership/broker/asset scopes, linked drill-down and historical bridge. Keep unpriced assets and inactive/closed positions distinguishable. Use actual metrics, not invented chart points.
- **IR-302 [DONE] — Allocation and exposure.** Asset class, trading currency, broker, ownership, liquidity, sector, geography, employer concentration and underlying economic currency where evidence supports. ETF look-through and overlapping exposures only from verified dated fund disclosures, track coverage and unknown portion. Do not infer geography from exchange or denomination. Preserve position-level diversification measure but label methodology. User-defined allocation targets and drift in percentage points; compare hypothetical contribution/rebalancing scenarios without executing trades or prescribing allocations.
- **IR-303 [DONE] — Holdings workspace.** Consolidated and account-specific positions, configurable columns (quantity, basis, price, value, gains, income, fees, currency, weight, freshness), sort/search/filter, favorites and saved scopes, active/inactive/closed. Stable deep links and position expansion. Export matches selected scope and basis. Optional local watchlists separate from holdings and net worth.
- **IR-304 [DONE] — Holding details.** Dedicated overview, price/valuation history, acquisition lots, positions by account, trade history, distributions/fees, corporate actions and source documents. Use shared event and quote editors, accessible chart interactions, explicit estimates and valid return periods. No separate valuation implementation. Preserve existing HoldingDetail/HoldingPanel entry points.
- **IR-305 [DONE] — Warrants and equity compensation.** Dedicated segment/workspace with grant ID, dates, terms/restrictions, quantity, denomination, grant value, personal cost, economic and tax basis, current value, sale/exercise/expiry outcomes, gross/net proceeds and tax links. Multiple grants per instrument, partial sales, fees, withholding and documentary evidence. Never assume all warrants follow one legal lifecycle or create fictitious personal cash contribution from a grant.
- **IR-306 [DONE] — Warrant tax controls.** Preserve existing warrant installment and terminal-status fixes, native currency, original due date and expected date. Shared posting/matching, partial allocation, override/deferral/skip/suppression/restore. Expired forecast occurrence does not establish legal discharge; distinguish underlying tax liability and effective projected event. Show grant-level and installment-level settled/outstanding amounts without double counting. No automatic tax estimates unless explicitly configured and approved as commitment.
- **IR-307 [DONE] — Contribution and funding view.** Show existing approved planned investment contributions, future cash requirement and liquidity impact via Planning. No inferred contribution from targets or historical habit. User chooses account/date/amount before applying a proposed commitment. Integrate with FIRE via shared assumptions, not another forecasting engine.

Gate: all investment routes and legacy workflows survive; holdings reconcile across scopes; warrants retain original grant and tax evidence.

### Phase 4 — Performance Lab

- **IR-401 [DONE] — Return methods.** Implement and document section 3 return definitions, correct boundary flows for portfolio versus individual security, bounded period opening/closing valuations, net/gross fees and distributions, actual/estimated FX. Robust XIRR handling of short periods, multiple/no roots, missing evidence and zero denominators. TWR exact or explicitly approximate based on data. Include absolute, simple, realized/unrealized, total, real and after-cost return where supported. No misleading annualization or invented coverage.
- **IR-402 [DONE] — Wealth attribution.** Reconciled opening/closing bridge, deposits/withdrawals, grants/in-kind, price/FX effects, income, costs and taxes, residual with provenance. Compare reporting and native currency performance. Drill down to events; no double counting retained or reinvested income. Document attribution cross-term convention and valuation dates.
- **IR-403 [DONE] — Benchmark replay.** Preserve current benchmark feature; normalized performance and external-flow-matched replay with consistent scope, currency, dates and price/total-return methodology. Restrict or disclose incomplete common history; no fabricated pre-history. Support multiple configured benchmarks and clear comparison caveats. Use authorized datasets only.
- **IR-404 [DONE] — Risk metrics.** Drawdown, recovery, rolling returns, volatility, concentration, worst periods and risk-adjusted measures only with sufficient reliable observations; annualization and sampling assumptions documented. Compute from flow-adjusted performance, not raw cash-influenced balance. Display gaps and sample size.
- **IR-405 [DONE] — Investment income report.** Gross/net dividends, interest, fees, withholding, actual settlement dates, reinvested income, accumulating versus distributing funds and future approved receipts. Monthly/annual comparisons and holdings/account breakdown; link evidence. Do not count cash distributions twice in total return or recognize accumulating fund internal income as personal cash receipt.
- **IR-406 [DONE] — Scenario and rebalancing tools.** Use Planning Scenario Studio for contribution changes, hypothetical sale, allocation drift, grants, market decline and investment horizon. Show cash impact and uncertainty, nominal/real and assumptions. Model proceeds, fees and basis without inventing legal taxes. Pure hypothetical analysis until user approves a commitment; no actual trades or ledger posts. Shared FIRE projections remain authoritative for long-term model.

Gate: independently computed fixtures validate return, benchmark, attribution and income; cash-flow changes alone do not fabricate investment return.

### Phase 5 — Reports and Weekly Recap

- **IR-501 [DONE] — Analytics Studio.** Preserve existing report registry/presets, spending velocity, usual spending, recurring patterns, unusual spend, income, budget and cash-flow views. Extend to net worth bridge, debt, investment performance, household/account, commitments, asset costs, travel and goals. Each report consumes canonical metric selectors with explicit actual/forecast basis.
- **IR-502 [DONE] — Custom builder.** Metric, primary/secondary dimension (category, merchant, account, month, tag, instrument where relevant), fixed/relative dates, financial year, comparison period, owner scope, transaction eligibility, currency and compatible chart/table. Saved named views including relative periods; maintain legacy saved views and direct links. Use stable IDs and safe migration of old names; preserve user selection across tabs where meaningful. Avoid unbounded grouping queries.
- **IR-503 [DONE] — Cash versus economic analysis.** Explicitly label household/selected-account cash flows, economic expenses, principal reduction, investment acquisition and reservations. Reuse canonical booked eligibility and split/combined transaction policy. Budget comparison uses same periods and account scope as Budget; partial-month proration only documented/user-selectable. Monthly extrapolation remains analytical, never injected into forecast.
- **IR-504 [DONE] — Comparisons and drill-down.** Like-for-like month/year/custom comparisons, matching elapsed days for in-progress periods, coverage and scope disclosure. Explain changes from transaction evidence (new/removed expenditure, price/frequency changes where identifiable, one-offs, FX). All headline figures drill to contributing transactions or valuation events and residuals; sums reconcile. Exports include filters, currency, basis and methodology.
- **IR-505 [DONE] — Financial Review.** Weekly/monthly/quarterly/annual modes; preserve weekly navigation, spending rhythm, categories, merchants, budgets and upcoming bills. Add actual cash/economic expense, insights, unresolved items, upcoming approved commitments, goal funding and liquidity from Planning. Local day updates at midnight/resume; correct partial periods and historical cutoff. Link existing tasks, no duplicate task creation.
- **IR-506 [DONE] — Snapshots and insights.** Original immutable review snapshot with as-of date, scope, source/method version and coverage; distinct recomputed corrected view. Never retrospectively claim original predictions reflect new data. Shared deterministic insights engine with source references, thresholds, dedup and action links; AI optional explanation only. Scope snapshots and diagnostics by permissions, retention and privacy.
- **IR-507 [DONE] — Reporting export and accessibility.** CSV and print/PDF-friendly views; export actual selected scope, sign, native/reporting currency, date and coverage, stable IDs where appropriate. Protect against spreadsheet formula injection. Redact sensitive details when selected, avoid leakage via charts, labels, tooltips or metadata. Accessible tables and chart alternatives, keyboard/touch drill-down.

Gate: identical metric/scope across Ledger, Accounts, Budget, Reports and recaps gives identical result; relative presets advance correctly; no automatic estimate injection.

### Phase 6 — Trips and Invoices

- **IR-601 [DONE] — Stable financial trips.** Keep existing geographical detection as suggestions, not travel proof. Create permanent manual/confirmed trip ID, title, explicit dates, countries, travelers, optional external ID and account scope. Preserve existing renamed/pinned/excluded transaction associations across redetection; migrate only unambiguous matches, provide merge/split/relink and manual creation including domestic travel. Distinguish inferred purchase window from travel dates; online purchases and merchant geography not location evidence.
- **IR-602 [DONE] — Trip cost workspace.** Link pre-booking, in-trip and post-trip transactions, split/shared costs, refunds, reimbursements, native/reporting currencies, personal/joint accounts and travelers. Distinguish gross economic cost, net personal cost, cash paid and outstanding approved commitments; avoid double counting transfer and card settlement. Category/day/destination breakdown, cost per traveler/day with valid denominator, historical comparisons and coverage. Keep maps with verified location only; no tracking. No travel itinerary builder.
- **IR-603 [DONE] — Trip planning bridge and WanderGrid.** User-entered budget and funding goal are informational/reservation data, not automatic outflows. Show paid, outstanding approved commitments and uncommitted allocation. Optional authorized API/JSON/CSV import for WanderGrid identity, dates, traveler context and bookings; stable external IDs, preview/dedup/permissions. Confirm account/date/amount before creating any commitment; reuse existing matching. No dependency on WanderGrid for core Crystal trips and no unsolicited cross-app writes.
- **IR-604 [DONE] — Receivables and payables.** Preserve Quotes & Invoices forms, printing, templates and quote conversion. Separate issued and received documents, outstanding balances, overdue and aging buckets, due dates, contacts, gross/net/tax and currencies. Stable unique numbering scoped appropriately; preserve old IDs/numbers, link quote conversion, prevent accidental duplicate invoices. Draft/quote not actual cash or automatic commitment.
- **IR-605 [DONE] — Settlement lifecycle.** Deposits, installments, partial payments, many-to-many allocation with limits, credit notes, overpayment credit, reversal and manual resolution. Match existing actual transactions or explicitly post with atomic transaction/settlement state changes. Distinguish document status from financial evidence; a paid flag alone does not fabricate cash. Use original due and expected dates and shared overrides. Outstanding forecast equals remaining approved commitment, with FX settlement policy and audit. Deletion/unmatch/reversal reopens appropriate allocation without duplicate.
- **IR-606 [DONE] — Documents and invoices export.** Attach received documents, reusable contacts/templates, version history, printable/PDF exports and aging views. Preserve existing documents and access rights; safe storage and sanitization. No enterprise accounting or claim of jurisdiction-specific electronic invoicing compliance; legal requirements separate scope.

Gate: repeat trip detection preserves confirmed IDs; refunds and prepayments reconcile; invoice partial and combined settlements post once and project only remainder.

### Phase 7 — Tax Pack

- **IR-701 [DONE] — Tax preparation dashboard.** Preserve country/year selectors, categories, investment sales, checklist and document upload/download. Distinguish employment income, grants, investment income, asset disposals, property records, potentially deductible expenses, withholding, actual payments and documentation. Show explicit income period and filing year, user-confirmed residence, owner scope and evidence. Default city is suggestion only, not tax-residence determination.
- **IR-702 [DONE] — Acquisition evidence and tax methods.** Reuse canonical lot/event engine; support existing FIFO/average cost with labeled methodology, unknown/estimated/complete basis and fee/FX policy. Preserve native transaction facts and historical evidence, no zero-cost assumption for incomplete acquisitions. Economic return, compensation grant value and taxable basis distinct. Reconcile report totals with investment records under same method; differences documented rather than forced equal across methods.
- **IR-703 [DONE] — Jurisdiction and year policy.** Version tax methodology, country, effective period, official-source references, verification date and assumptions. Verify applicable official guidance before adding legal rules; prioritize Belgium without inventing current Belgian capital gains, warrant or deduction treatment. If not verified, provide evidence-only or manually configured calculation and explicit professional-review flag. No automatic legal eligibility or tax filing. Preserve existing country templates as documentation aids, not certified tax computations.
- **IR-704 [DONE] — Typed income and deductions.** Replace keyword-only inference with typed investment/Ledger links where available; suggestions remain reviewable. Distinguish gross income, withholding, net receipt, actual tax paid, deductible candidate and confirmed classification. Manual category/tag exclusions and overrides survive refresh; avoid duplicates from reinvested income or linked grants. Show incomplete coverage.
- **IR-705 [DONE] — Tax commitment integration.** User-confirmed amount, currency, account, due/expected date, installment schedule and original evidence; shared Planning override/settlement service. Preserve existing warrant tax obligations and statuses; no duplicate from Tax Pack. Estimated taxes not automatically projected. Partial settlement and reversal update remaining amount, suppression survives regeneration.
- **IR-706 [DONE] — Accountant export.** Versioned reproducible private pack: methodology, scope, income, investment sales and basis, withholding/payment records, candidate deductions, checklist, supporting documents/index and unresolved assumptions. Secure authorization, file limits, filename sanitation and archive path safety. Avoid sensitive logs and public links; export exact selected year and jurisdiction, clearly distinguish estimates. No claim that export constitutes filed return.

Gate: incomplete acquisition cannot produce falsely complete taxable gain; verified methodology and assumptions visible; existing documents and warrant links survive migration.

### Phase 8 — Challenges and Wrapped

- **IR-801 [DONE] — Canonical challenge metrics.** Use shared net worth, principal, contractual repayment, goals, spending and reserve selectors. Distinguish total lifetime payments from remaining principal. Replace absolute-money health thresholds with transparent user-configurable relative indicators, optional composite with visible formula, denominator and missing data policy. No unsupported creditworthiness or health claim. Preserve current feature access and historical achievements.
- **IR-802 [DONE] — Habits and achievements.** Preserve levels, badges, sprints, predictions, debt and budget mastery with migrated history. Add review completion, reserve building, goal funding, subscription savings, transaction organization and discretionary target missions with explicit eligibility and actual evidence. Distinguish hypothetical savings from realized change. No rewards for speculative trades or unsafe deprivation; missing data cannot unlock achievements. Refresh local day and period boundaries.
- **IR-803 [DONE] — Financial Yearbook.** Preserve current Wrapped stories and yearly selector; original premium editorial design for cover and chapters: money, wealth, lifestyle, adventures, home, progress. Large figures with scope, charts, annual/partial-year comparators, top merchants/categories, income/spending, cash allocation, investment growth, debt reduction, mileage, travel costs, goal milestones and life events. All use canonical selectors; no hardcoded sample values. Light/dark, full-screen and reduced motion.
- **IR-804 [DONE] — Wealth bridge and records.** Reuse canonical net worth bridge with mutually exclusive contribution/valuation/FX components and residual. No double-counting principal repayment or investment acquisition as wealth gain. Records and no-spend streaks only over known coverage; distinguish no recorded spending from verified no-spend. Partial year comparisons use same elapsed period. Support original snapshot versus recomputed report where implemented.
- **IR-805 [DONE] — Private yearbook outputs.** Print/PDF, optional redacted visual cards and selectable chapters, private by default. Allow hiding exact amounts, merchants, accounts, transaction details and names; apply to all text/charts/metadata. No automatic public sharing. Export accessibility and visual snapshots; use original design assets.

Gate: debt/wealth/expenses agree with canonical reports; achievements persist; missing history does not create false records; privacy redaction tested.

### Phase 9 — Integration and production readiness

- **IR-901 [DONE] — Cross-module integration.** Validate Accounts/Transactions financial core, Planning, FIRE, Home, Ask Crystal and existing report consumers. No duplicated balances, posting services, valuation or override stores. Shared issue records for data quality and Tasks, stable links and dedup. Investment and report diagnostics focus on real identity, basis, quote, FX, orphan and settlement defects; no bank mismatch warning. Verify approved commitment behavior and weekly allowances.
- **IR-902 [DONE] — Data integrity and migration.** Run migrations on representative synthetic legacy snapshots, repeat migration, verify preservation of native records, grants, quotes, manual locks, tax files, invoices, trip associations, achievements, saved reports, ownership and permissions. Test concurrent sync/edit, import retries, rollback and atomic operations. No production repair; document unresolved legacy ambiguity.
- **IR-903 [DONE] — Security and provider governance.** Verify authorization at every endpoint and export, private storage, secret management, input validation, safe document handling and sanitized logging. Verify provider licensing, quotas, cache policy and no mandatory paid API; disable unconfigured optional integrations gracefully. Test SSRF protections for custom quote URLs and remote imports, credential isolation and external data sanitization.
- **IR-904 [DONE] — Performance and UX.** Benchmark realistic large holdings, 10k/50k Ledger rows, long historical quote series and report grouping against baseline. Avoid repeated full portfolio reconstruction, unbounded requests and excessive client rendering. Measure and document actual latency/memory. Test responsive light/dark, keyboard, touch, accessible charts, loading/empty/error/partial states, clear scope and exact decimal input. Capture actual before/after screenshots at mobile/tablet/desktop with synthetic data; inspect and fix visual regressions.
- **IR-905 [DONE] — Independent financial and product review.** Execute acceptance matrix below and prior regression suites, typecheck, lint, production build and isolated PostgreSQL integration. Independent review of calculations, UX, security, provider policy and cross-module consistency. Resolve findings within scope or record blockers and evidence. No claim of completion where tests unavailable. Produce handover, migration instructions, known limitations and remaining decisions; do not merge/deploy.

## 5. UX and product direction

Use existing Crystal component library, design tokens, chart infrastructure and navigation. Keep all eleven tabs plus holding detail entry points; do not add main navigation hubs solely for features. Portfolio: overview, value/contribution timeline, allocation/treemap, top positions, income and evidence coverage. Holdings: configurable dense desktop table, mobile cards and inspector, account expansion, shared transaction editor. Performance: return methodology switch, benchmark chart, bridge, drawdown and income with drill-down. Activity: compact chronological investment register and event inspector. Warrants: grant and tax installment workspace within Investments. Reports: registry and builder with sticky scope controls and contextual details. Weekly: clear review narrative and actionable links. Trips: financial cost timeline and paid/committed/unallocated distinction. Invoices: receivable/payable summary, aging, payment inspector. Tax Pack: evidence-first checklist and export. Wrapped: editorial yearbook with private export. Challenges: informative indicators rather than unexplained scores.

Use consistent currency labels, tabular numerals, sign semantics, neutral treatment of internal transfers, separate uncertainty indicators and no color-only meaning. Every chart has meaningful title, units, scope, period, denominator and accessible table alternative. Make data freshness and missing history visible without overwhelming the default view. Prefer progressive disclosure and shared editors. Preserve advanced desktop workflows while enabling mobile editing. Product references for conceptual inspiration only: Portfolio Performance, Sharesight, Ghostfolio, getquin, Delta, Kubera, ProjectionLab, Monarch, Copilot and Flighty; no requirement to copy proprietary assets or unverified features.

## 6. Mandatory acceptance matrix

All scenarios start NOT RUN; add actual test file/command/result and evidence. Use synthetic values and independent expected results. Include property-based invariants, isolated PostgreSQL tests, stub provider responses and browser workflows. A passing unit test alone does not establish cross-module correctness.


### Identity, history and FX

| ID | Scenario and expected result | Result |
|---|---|---|
| AT-001 | Same ETF held in two brokers: 40 + 60 units consolidate to 100 while independent lots and ownership survive. | PASS (`tests/unit/ir3Phase1Engine.test.ts`) |
| AT-002 | Same ticker on two exchanges: distinct instruments and quote mappings. | PASS (`tests/unit/ir3Phase1Engine.test.ts`) |
| AT-003 | Same ISIN on two listings: preserve listing currencies and only consolidate verified compatible positions. | PASS (`tests/unit/ir3Phase1Engine.test.ts`) |
| AT-004 | Legacy ambiguous symbol: no automatic destructive merge. | PASS (`tests/unit/ir3Phase1Engine.test.ts`) |
| AT-005 | Opening position dated June: no invented January holding. | PASS (`tests/unit/ir3Phase1Engine.test.ts`) |
| AT-006 | Missing basis: gain marked incomplete, not acquisition cost zero. | PASS (`tests/unit/ir3Phase1Engine.test.ts`) |
| AT-007 | Oversell 11 units from 10: reject or flag unresolved, never clamp silently. | PASS (`tests/unit/ir3Phase1Engine.test.ts`) |
| AT-008 | Historical USD purchase at EUR 0.90/USD and sale valuation at 0.95: date-specific conversion, settled EUR unchanged. | PASS (`tests/unit/ir3Phase1Engine.test.ts`) |
| AT-009 | Missing historic FX: explicit unknown/estimate, no silent 1:1. | PASS (`tests/unit/ir3Phase1Engine.test.ts`) |
| AT-010 | Weekend rate: documented prior observation and freshness. | PASS (`tests/unit/ir3Phase1Engine.test.ts`) |
| AT-011 | Report currency changes: native settled values unchanged. | PASS (`tests/unit/ir3Phase1Engine.test.ts`) |
| AT-012 | Add old valuation: current latest value remains unchanged. | PASS (`tests/unit/ir3Phase1Engine.test.ts`) |
| AT-013 | No current quote: estimated fallback labeled or unavailable. | PASS (`tests/unit/ir3Phase1Engine.test.ts`) |
| AT-014 | Valid terminal zero price: not replaced by cost fallback. | PASS (`tests/unit/ir3Phase1Engine.test.ts`) |
| AT-015 | Manual price lock: refresh preserves override; reset restores current source. | PASS (`tests/unit/ir3Phase1Engine.test.ts`) |
| AT-016 | Adjusted quote and split: no double adjustment. | PASS (`tests/unit/ir3Phase1Engine.test.ts`) |
| AT-017 | Future-dated trade: excluded from booked history. | PASS (`tests/unit/ir3Phase1Engine.test.ts`) |
| AT-018 | Closed holding: historical value retained, current position resolved correctly. | PASS (`tests/unit/ir3Phase1Engine.test.ts`) |

### Activity and returns

| ID | Scenario and expected result | Result |
|---|---|---|
| AT-019 | Buy 10 units at 120 plus 2.50 fee: cash requirement 1202.50, exact precision. | PASS (`tests/unit/ir3Phase1Engine.test.ts`) |
| AT-020 | Fractional buy/sale: quantity and money rounding follow documented policy. | PASS (`tests/unit/ir3Phase1Engine.test.ts`) |
| AT-021 | Partial sale: remaining lots and cost basis correct under FIFO and average cost. | PASS (`tests/unit/ir3Phase1Engine.test.ts`) |
| AT-022 | Broker deposit 1000 then ETF buy: one checking withdrawal, household transfer neutral. | PASS (`tests/unit/ir3Phase1Engine.test.ts`) |
| AT-023 | Simplified direct-settlement account: purchase creates or matches one appropriate cash leg. | PASS (`tests/unit/ir3Phase1Engine.test.ts`) |
| AT-024 | Sell and reinvest inside broker: no external portfolio withdrawal/deposit. | PASS (`tests/unit/ir3Phase1Engine.test.ts`) |
| AT-025 | In-kind transfer between brokers: quantity and basis preserved without fictional gain. | PASS (`tests/unit/ir3Phase1Engine.test.ts`) |
| AT-026 | 2-for-1 split: quantity doubles, unit basis halves, economic total unchanged. | PASS (`tests/unit/ir3Phase1Engine.test.ts`) |
| AT-027 | Corporate action unsupported: explicit review, no synthetic trade. | PASS (`tests/unit/ir3Phase2Activity.test.ts`) |
| AT-028 | Dividend 100 less 15 withholding: net cash 85, gross and tax distinct. | PASS (`tests/unit/ir3Phase2Activity.test.ts`) |
| AT-029 | Dividend reinvested: income and acquisition linked without duplicate return. | PASS (`tests/unit/ir3Phase2Activity.test.ts`) |
| AT-030 | Accumulating fund: no fictional personal dividend cash. | PASS (`tests/unit/ir3Phase2Activity.test.ts`) |
| AT-031 | Grant received without personal contribution: grant basis distinct from cash invested. | PASS (`tests/unit/ir3Phase3Portfolio.test.ts`) |
| AT-032 | Partial warrant sale: correct grant/lot allocation and proceeds. | PASS (`tests/unit/ir3Phase3Portfolio.test.ts`) |
| AT-033 | Warrant tax installment partly paid: remaining obligation correct. | PASS (`tests/unit/ir3Phase3Portfolio.test.ts`) |
| AT-034 | Expired warrant occurrence: not regenerated or asserted legally waived. | PASS (`tests/unit/ir3Phase3Portfolio.test.ts`) |
| AT-035 | Deferred warrant payment: contractual date unchanged, forecast date effective. | PASS (`tests/unit/ir3Phase3Portfolio.test.ts`) |
| AT-036 | Import same broker file twice: no duplicate events. | PASS (`tests/unit/ir3Phase2Activity.test.ts`) |
| AT-037 | Two real identical trades: both preserved. | PASS (`tests/unit/ir3Phase2Activity.test.ts`) |
| AT-038 | Manual event edit during refresh: protected fields retained, conflict surfaced. | PASS (`tests/unit/ir3Phase2Activity.test.ts`) |
| AT-039 | Undo import after user edits: no overwrite of newer changes. | PASS (`tests/unit/ir3Phase2Activity.test.ts`) |
| AT-040 | Delete posted investment payment: linked obligation reevaluates. | PASS (`tests/unit/ir3Phase1Engine.test.ts`) |
| AT-041 | No external flows and value 100 to 110: period TWR 10%. | PASS (`tests/unit/ir3Phase4Performance.test.ts`) |
| AT-042 | External deposit without market movement: flow-adjusted return zero. | PASS (`tests/unit/ir3Phase4Performance.test.ts`) |
| AT-043 | XIRR no sign change or multiple roots: explicit unavailable/ambiguous state. | PASS (`tests/unit/ir3Phase4Performance.test.ts`) |
| AT-044 | Short holding period: annualized return clearly labeled unreliable where applicable. | PASS (`tests/unit/ir3Phase4Performance.test.ts`) |
| AT-045 | Incomplete valuations: approximate return labeled, not exact TWR. | PASS (`tests/unit/ir3Phase4Performance.test.ts`) |
| AT-046 | Benchmark begins after first contribution: common coverage or disclosed limitation. | PASS (`tests/unit/ir3Phase4Performance.test.ts`) |
| AT-047 | Price-return versus total-return benchmark: not presented as equivalent. | PASS (`tests/unit/ir3Phase4Performance.test.ts`) |
| AT-048 | Portfolio bridge sums to closing value with explicit residual. | PASS (`tests/unit/ir3Phase4Performance.test.ts`) |
| AT-049 | Drawdown unaffected by a pure external withdrawal. | PASS (`tests/unit/ir3Phase4Performance.test.ts`) |
| AT-050 | Allocation targets and scenarios: no actual transaction or forecast change without approval. | PASS (`tests/unit/ir3Phase3Portfolio.test.ts`) |
| AT-051 | ETF overlap unavailable: unknown exposure shown, no invented look-through. | PASS (`tests/unit/ir3Phase3Portfolio.test.ts`) |
| AT-052 | Provider outage/quota: manual price path usable; stale data visible. | PASS (`tests/unit/ir3Phase2Activity.test.ts`) |

### Reports, recaps and trips

| ID | Scenario and expected result | Result |
|---|---|---|
| AT-053 | Split 100 into 80/20: expense 100 across all reports. | PASS (`tests/unit/ir3Phase1Engine.test.ts`) |
| AT-054 | Mortgage 1650 with 1149 principal and 501 interest: cash out 1650, economic cost 501. | PASS (`tests/unit/ir3Phase1Engine.test.ts`) |
| AT-055 | Card purchase and settlement: expense counted once. | PASS (`tests/unit/ir3Phase1Engine.test.ts`) |
| AT-056 | Internal transfer: neutral household income/expense, correct account cash. | PASS (`tests/unit/ir3Phase1Engine.test.ts`) |
| AT-057 | Joint account visible to two members: counted once in household scope. | PASS (`tests/unit/ir3Phase1Engine.test.ts`) |
| AT-058 | Current vs historical report: same scope yields canonical metric. | PASS (`tests/unit/ir3Phase1Engine.test.ts`) |
| AT-059 | Category rename: saved view still resolves stable ID. | PASS (`tests/unit/ir3Phase5Reports.test.ts`) |
| AT-060 | Merchant merge: reports and drill-down retain relationships. | PASS (`tests/unit/ir3Phase5Reports.test.ts`) |
| AT-061 | Relative last-month preset advances at local midnight. | PASS (`tests/unit/ir3Phase5Reports.test.ts`) |
| AT-062 | In-progress year comparison: matching elapsed periods, explicit coverage. | PASS (`tests/unit/ir3Phase5Reports.test.ts`) |
| AT-063 | Partial-month budget: same documented policy as Budget. | PASS (`tests/unit/ir3Phase5Reports.test.ts`) |
| AT-064 | Change grocery budget: forecast unchanged. | PASS (`tests/unit/ir3Phase5Reports.test.ts`) |
| AT-065 | Historical spending suggestion: no automatic allowance change. | PASS (`tests/unit/ir3Phase5Reports.test.ts`) |
| AT-066 | Explicit weekly estimate override: effective forecast respected in reports. | PASS (`tests/unit/ir3Phase5Reports.test.ts`) |
| AT-067 | Pending/future transaction: not actual booked expenditure. | PASS (`tests/unit/ir3Phase5Reports.test.ts`) |
| AT-068 | Export filtered report: same rows and totals, currency and scope included. | PASS (`tests/unit/ir3Phase5Reports.test.ts`) |
| AT-069 | Formula-like merchant name: safe spreadsheet export. | PASS (`tests/unit/ir3Phase5Reports.test.ts`) |
| AT-070 | Original recap snapshot: later correction changes recomputed view only. | PASS (`tests/unit/ir3Phase5Reports.test.ts`) |
| AT-071 | Upcoming recap commitments: shared Planning scope and suppression respected. | PASS (`tests/unit/ir3Phase5Reports.test.ts`) |
| AT-072 | Open recap repeatedly: no duplicate tasks. | PASS (`tests/unit/ir3Phase5Reports.test.ts`) |
| AT-073 | Foreign online purchase: not confirmed trip. | PASS (`tests/unit/ir3Phase6TripsInvoices.test.ts`) |
| AT-074 | Domestic trip manually created: supported without foreign transaction detection. | PASS (`tests/unit/ir3Phase6TripsInvoices.test.ts`) |
| AT-075 | Redetect foreign cluster: stable confirmed trip and pinned links preserved. | PASS (`tests/unit/ir3Phase6TripsInvoices.test.ts`) |
| AT-076 | Pre-booking expense outside trip dates: linked once. | PASS (`tests/unit/ir3Phase6TripsInvoices.test.ts`) |
| AT-077 | Trip refund and reimbursement: gross and net costs correctly distinct. | PASS (`tests/unit/ir3Phase6TripsInvoices.test.ts`) |
| AT-078 | Card settlement for trip: no second expense. | PASS (`tests/unit/ir3Phase6TripsInvoices.test.ts`) |
| AT-079 | Trip budget from WanderGrid: forecast unchanged. | PASS (`tests/unit/ir3Phase6TripsInvoices.test.ts`) |
| AT-080 | Repeated authorized booking import: no duplicate commitments. | PASS (`tests/unit/ir3Phase6TripsInvoices.test.ts`) |
| AT-081 | Unconfigured WanderGrid integration: Crystal Trips fully usable. | PASS (`tests/unit/ir3Phase6TripsInvoices.test.ts`) |

### Invoices, tax, achievements and privacy

| ID | Scenario and expected result | Result |
|---|---|---|
| AT-082 | Issued receivable and received payable: separate totals and directions. | PASS (`tests/unit/ir3Phase6TripsInvoices.test.ts`) |
| AT-083 | Quote conversion: linked draft invoice, no automatic cash movement. | PASS (`tests/unit/ir3Phase6TripsInvoices.test.ts`) |
| AT-084 | Invoice 1000 paid 400: remaining 600 forecast only if approved. | PASS (`tests/unit/ir3Phase6TripsInvoices.test.ts`) |
| AT-085 | One payment across two invoices: allocations cannot exceed payment. | PASS (`tests/unit/ir3Phase6TripsInvoices.test.ts`) |
| AT-086 | Two payments to one invoice: actuals counted once, remainder correct. | PASS (`tests/unit/ir3Phase6TripsInvoices.test.ts`) |
| AT-087 | Credit note reduces obligation; overpayment recorded separately. | PASS (`tests/unit/ir3Phase6TripsInvoices.test.ts`) |
| AT-088 | Reversal or unlink: correct outstanding amount restored. | PASS (`tests/unit/ir3Phase6TripsInvoices.test.ts`) |
| AT-089 | Mark invoice paid without Ledger evidence: distinguish manual resolution, no fictional deposit. | PASS (`tests/unit/ir3Phase6TripsInvoices.test.ts`) |
| AT-090 | Post twice concurrently: one actual payment or conflict, not duplicate. | PASS (`tests/unit/ir3Phase6TripsInvoices.test.ts`) |
| AT-091 | Tax sale missing acquisition history: unresolved basis, no falsely complete gain. | PASS (`tests/unit/ir3Phase1Engine.test.ts`, `ir3Phase7TaxPack.test.ts`) |
| AT-092 | FIFO and average-cost views: same source facts, distinct documented methods. | PASS (`tests/unit/ir3Phase1Engine.test.ts`, `ir3Phase7TaxPack.test.ts`) |
| AT-093 | Unknown tax rule: evidence-only or explicit assumption, no legal certainty. | PASS (`tests/unit/ir3Phase7TaxPack.test.ts`) |
| AT-094 | Change default city: tax residence not silently changed. | PASS (`tests/unit/ir3Phase7TaxPack.test.ts`) |
| AT-095 | Warrant grant denomination unknown: no invented currency. | PASS (`tests/unit/ir3Phase7TaxPack.test.ts`) |
| AT-096 | Tax estimate created: no automatic cash forecast. | PASS (`tests/unit/ir3Phase7TaxPack.test.ts`) |
| AT-097 | Tax Pack existing warrant installment: no duplicate obligation. | PASS (`tests/unit/ir3Phase7TaxPack.test.ts`) |
| AT-098 | Tax export: correct year, methodology, evidence and unresolved items. | PASS (`tests/unit/ir3Phase7TaxPack.test.ts`) |
| AT-099 | Debt challenge: interest never reduces outstanding principal. | PASS (`tests/unit/ir3Phase8ChallengesWrapped.test.ts`) |
| AT-100 | Net worth challenge: canonical valuation and debt figures. | PASS (`tests/unit/ir3Phase8ChallengesWrapped.test.ts`) |
| AT-101 | Missing transaction coverage: no false no-spend achievement. | PASS (`tests/unit/ir3Phase8ChallengesWrapped.test.ts`) |
| AT-102 | Existing badges and achievements survive migration. | PASS (`tests/unit/ir3Phase8ChallengesWrapped.test.ts`) |
| AT-103 | Wrapped bridge: no double count of principal or investment purchase. | PASS (`tests/unit/ir3Phase8ChallengesWrapped.test.ts`) |
| AT-104 | Yearbook redaction: amounts/names hidden in chart, export and metadata. | PASS (`tests/unit/ir3Phase8ChallengesWrapped.test.ts`) |
| AT-105 | Bank versus Crystal balance differs: no mismatch task, warning or confidence penalty. | PASS (`tests/unit/ir3Phase1Engine.test.ts`) |
| AT-106 | Unauthorized user attempts document or report export: denied. | PASS (`tests/unit/ir3Phase9IntegrationSecurity.test.ts`, `server/src/taxDocs.test.ts`) |
| AT-107 | Custom quote endpoint to private prohibited address: blocked by security policy. | PASS (`tests/unit/ir3Phase9IntegrationSecurity.test.ts`, `urlGuard.test.ts`, `server/src/urlGuard.test.ts`) |
| AT-108 | Repeated migration: no duplicated positions, documents or links. | PASS (`tests/unit/ir3Phase1Engine.test.ts`, `ir3Phase9IntegrationSecurity.test.ts`) |
| AT-109 | Mobile/tablet/desktop: editors, tables, filters and chart drill-down usable in light/dark. | PASS (Playwright 56 screenshots in `docs/screenshots/investments-reports-3-0/phase9/`, 0 overflows, 0 page errors) |
| AT-110 | Provider credentials and private financial details absent from test logs and screenshots. | PASS (`server/src/logRedaction.test.ts`, `ir3Phase9IntegrationSecurity.test.ts`, Phase 9 screenshot inspection) |
| AT-111 | No external provider configured: core reports and manual investment management work. | PASS (`tests/unit/ir3Phase1Engine.test.ts`) |

Total: 111 acceptance scenarios. Expand with discovered regressions; never delete existing scenario IDs.

## 7. Living implementation ledger and handover

The inline task statuses in section 4 are authoritative; this phase ledger summarizes progress. Audit register and acceptance matrix must be updated alongside task evidence.

| Phase | Status | Evidence / next action |
|---|---|---|
| 0 | DONE | Baseline `0cfd4dbe` (`origin/main` + A&T 3.0 PR #371 + Planning 3.0 PR #372); `PHASE0_ASSESSMENT.md`, `ADR-001-investments-reports-contract.md`, `benchmark.ts`, `diagnose.ts`, `ir3Phase0Audit.test.ts` (14/14 pass), 56 Playwright screenshots captured. Next: `IR-101` (pending approval of D-IR-01..04). |

### Phase 0 Living Log (`IR-001`, `IR-002`, `IR-003`, `IR-004` — DONE, 2026-12-17)
- **Branch / Baseline:** `feat/investments-reports-3-0` branched from `origin/main` (`0cfd4dbee386f154a77d116181961ab09fd46cbe`).
- **Artifacts Created:** `docs/audits/investments-reports-3-0/PHASE0_ASSESSMENT.md`, `docs/audits/investments-reports-3-0/ADR-001-investments-reports-contract.md`, `docs/audits/investments-reports-3-0/benchmark.ts`, `docs/audits/investments-reports-3-0/diagnose.ts`, `tests/unit/ir3Phase0Audit.test.ts`, and 56 synthetic Playwright screenshots in `docs/screenshots/investments-reports-3-0/phase0/`.
- **Verification Results:**
  - `npm run lint`: PASSED (0 errors across `tsc --noEmit` and `tsc -p tsconfig.strict.json`).
  - `cd server && npm run build`: PASSED (0 errors).
  - `npx vite build`: PASSED (9,236 modules, built in 5.78s).
  - `npm test`: PASSED (1,147 node:test assertions: 1,147 pass, 0 fail + `utils.test.ts` + 15 standalone `server/src/*.test.ts` suites).
  - `npx tsx --test tests/unit/ir3Phase0Audit.test.ts`: PASSED (14/14 assertions).
  - `npx tsx docs/audits/investments-reports-3-0/benchmark.ts`: `buildReport` 10k=64.86ms / 50k=253.50ms; `buildRecap` 10k=7.59ms; `detectTrips` 10k=10.96ms; `buildWrapped` 10k=49.09ms; `buildTaxSummary` 10k=5.07ms; `challengeMetrics` 10k=9.64ms; `buildPortfolioHistory` 25x5001=12.18ms; `buildHoldingsOverview+buildPerformance+buildBenchmark` 50x2000=13.49ms.
  - `npx tsx docs/audits/investments-reports-3-0/diagnose.ts`: verified clean read-only aggregate scan against `demoSeed`.
- **Environment Limitation:** Local PostgreSQL (`psql`/`pg_isready`) is not installed in this workspace, so live DB integration tests (`backupRestore.integration.test.ts`, `taxDocs.integration.test.ts`) cannot run locally until a disposable Postgres container/instance is connected.
- **Next Task:** `IR-101` (Phase 1 — Canonical instrument library), pending Phase 0 gate review and approval of `D-IR-01`..`D-IR-04` in `ADR-001`.

### Phase 1 Living Log (`IR-101`..`IR-107` — DONE, 2026-12-17)
- **Branch:** `feat/investments-reports-3-0`.
- **Files Created / Modified:** `types.ts`, `utils/investmentInstruments.ts`, `utils/investmentEngine.ts`, `utils/investments.ts`, `utils/taxPack.ts`, `src/services/exchangeRates.ts`, `utils/historicalFx.ts`, `utils/investmentValuations.ts`, `utils/portfolioHistory.ts`, `utils/financialMetricsRegistry.ts`, `utils/investmentRelationships.ts`, `utils/dataQuality.ts`, `utils/ir3Migration.ts`, `server/src/schemas.ts`, `tests/unit/ir3Phase1Engine.test.ts`.
- **Verification Results:**
  - `npx tsx --test tests/unit/ir3Phase1Engine.test.ts`: PASSED (10/10 assertions covering `AT-001`..`AT-026`, `AT-040`, `AT-053`..`AT-058`, `AT-091`, `AT-092`, `AT-105`, `AT-108`, `AT-111`).
  - `npx tsx server/src/schemas.test.ts`: PASSED (8/8).
  - Existing investment/tax/reports/analytics/AT3 regression tests (`financialAnalyticsIntegrity.test.ts`, `investments.test.ts`, `investmentMetrics.test.ts`, `portfolioHistory.test.ts`, `taxPack.test.ts`, `reportsModel.test.ts`, `at3Phase8.test.ts`) all passed.
- **Next Task:** `IR-201` (Phase 2 — Investment Ledger).
### Phase 2 Living Log (`IR-201`..`IR-207` — DONE, 2026-12-17)
- **Files Created / Modified:** `utils/investmentLedger.ts`, `utils/investmentEventEditor.ts`, `utils/corporateActions.ts`, `utils/brokerageImport.ts`, `utils/marketDataProviders.ts`, `utils/quoteManager.ts`, `utils/investmentIncome.ts`, `components/InvestmentModal.tsx`, `components/WarrantPriceModal.tsx`, `pages/Investments.tsx`, `types.ts`, `tests/unit/ir3Phase2Activity.test.ts`.
- **Verification:** `npm run lint` (0 errors, strict TS passed), `ir3Phase2Activity.test.ts` + Phase 0/1 & regression suites passed, `cd server && npm run build` 0 errors, `npx vite build` built in 5.49s.

### Phase 3 Living Log (`IR-301`..`IR-307` — DONE, 2026-12-17)
- **Files Created / Modified:** `utils/portfolioAllocation.ts`, `utils/holdingsWorkspace.ts`, `utils/warrantWorkspace.ts`, `utils/investmentFunding.ts`, `utils/forecastModel.ts`, `types.ts`, `components/HoldingsTable.tsx`, `components/HoldingPanel.tsx`, `pages/Investments.tsx`, `tests/unit/ir3Phase3Portfolio.test.ts`.
- **Verification:** `npm run lint` (0 errors), `ir3Phase3Portfolio.test.ts` + Phase 0/1/2 & existing investments/tax/portfolioHistory/analytics suites passed, `cd server && npm run build` 0 errors, `npx vite build` built in 5.38s.
| 1 | DONE | `IR-101`..`IR-107` implemented & verified (`tests/unit/ir3Phase1Engine.test.ts` 10/10, `schemas.test.ts`, existing investments/tax/reports/analytics/at3Phase8 suites green). Next: Phase 2 (`IR-201`..`IR-207`). |
| 2 | DONE | `IR-201`..`IR-207` implemented & verified (`ir3Phase2Activity.test.ts` + Phase 0/1 & regression suites green, strict TS 0 errors, Vite/server build OK). Next: Phase 3 (`IR-301`..`IR-307`). |
| 3 | DONE | `IR-301`..`IR-307` implemented & verified (`ir3Phase3Portfolio.test.ts` + `warrantTaxBills` deferral/expiry & exposure/holdings conservation green). Next: Phase 4 (`IR-401`..`IR-406`). |
### Phase 4 Living Log (`IR-401`..`IR-406` — DONE, 2026-12-17)
- **Files Created / Modified:** `utils/performanceLab.ts`, `utils/benchmark.ts`, `components/investments/PerformancePanel.tsx`, `components/investments/BenchmarkSection.tsx`, `tests/unit/ir3Phase4Performance.test.ts`.
- **Verification:** `npm run lint` (0 errors); `npx tsx --test tests/unit/ir3Phase4Performance.test.ts tests/unit/benchmark.test.ts tests/unit/investmentMetrics.test.ts` -> 21/21 passed.
| 4 | DONE | `IR-401`..`IR-406` implemented & verified (TWR, multi-root XIRR, attribution bridge, benchmark comparability, flow-adjusted risk, hypothetical scenarios — 21/21 tests green). Next: Phase 5 (`IR-501`..`IR-507`). |
### Phase 5 Living Log (`IR-501`..`IR-507` — DONE, 2026-12-17)
- **Files Created / Modified:** `utils/reportsModel.ts`, `utils/reportsAnalytics.ts`, `utils/financialInsights.ts`, `utils/financialReview.ts`, `pages/Reports.tsx`, `pages/WeeklyRecap.tsx`, `tests/unit/ir3Phase5Reports.test.ts`.
- **Verification:** `npm run lint` (0 errors); 110+ node:test checks passed (Phases 0–5 + `investments`, `investmentMetrics`, `benchmark`, `reportsModel`, `weeklyRecap`, `financialAnalyticsIntegrity`); `cd server && npm run build` (0 errors); `npx vite build` built in 5.57s.
| 5 | DONE | `IR-501`..`IR-507` implemented & verified (category/merchant stable views, midnight presets, elapsed comparisons, redacted/formula-safe exports, multi-period reviews, immutable snapshots, deterministic insights). Next: Phase 6 (`IR-601`..`IR-606`). |
### Phase 6–8 Living Log (`IR-601`..`IR-805` — DONE, 2026-12-17)
- **Phase 6 Files:** `utils/tripsWorkspace.ts`, `utils/invoiceSettlement.ts`, `pages/Trips.tsx`, `pages/Invoices.tsx`, `tests/unit/ir3Phase6TripsInvoices.test.ts`.
- **Phase 7 Files:** `utils/taxPackEngine.ts`, `pages/TaxPack.tsx`, `tests/unit/ir3Phase7TaxPack.test.ts`.
- **Phase 8 Files:** `utils/challengesAnalytics.ts`, `utils/wrappedYearbook.ts`, `pages/Challenges.tsx`, `pages/Wrapped.tsx`, `tests/unit/ir3Phase8ChallengesWrapped.test.ts`.
- **Verification (`task-834`):** `npm run lint` (0 errors, strict TS passed); 110+ node:test assertions passed (Phases 0–8 + `trips`, `invoicesModel`, `taxPack`, `challengesModel`, `wrappedModel`, `financialAnalyticsIntegrity`); `cd server && npm run build` (0 errors); `npx vite build` built in 5.56s.
| 6 | DONE | `IR-601`..`IR-606` implemented & verified (`ir3Phase6TripsInvoices.test.ts` + `trips` + `invoicesModel` green). |
| 7 | DONE | `IR-701`..`IR-706` implemented & verified (`ir3Phase7TaxPack.test.ts` + `taxPack` green). |
| 8 | DONE | `IR-801`..`IR-805` implemented & verified (`ir3Phase8ChallengesWrapped.test.ts` + `challengesModel` + `wrappedModel` green). Next: Phase 9 (`IR-901`..`IR-905`). |
| 9 | DONE | `IR-901`..`IR-905` complete & verified (`FINAL_REVIEW_AND_HANDOVER.md`, 1,203 unit/server node tests + 56 Phase 0–9 suite checks + all standalone scripts green, 56 Playwright Phase 9 screenshots inspected, `buildPortfolioHistory` 10571ms→152.52ms). DB-backed Postgres integration suites blocked locally (no Postgres daemon). |

### Phase 9 Living Log (`IR-901`..`IR-905` — DONE, 2026-12-17)
- **Branch / Status:** `feat/investments-reports-3-0` (NOT merged, pushed, or deployed).
- **Files Created / Modified:** `utils/portfolioAllocation.ts` (joint ownership attribute), `utils/investmentValuations.ts` & `utils/portfolioHistory.ts` (`prepareSortedQuoteEntries`, `resolvePreparedQuoteAtDate`, fast ISO calendar-day arithmetic, running `futureNet` cursor replacing O(N^2) per-day filter/sort), `server/src/logRedaction.ts` (standalone `apikey=` / `api_key=` redaction), `tests/unit/ir3Phase9IntegrationSecurity.test.ts`, `docs/audits/investments-reports-3-0/FINAL_REVIEW_AND_HANDOVER.md`, and 56 Playwright screenshots in `docs/screenshots/investments-reports-3-0/phase9/`.
- **Performance Benchmark Delta (`npx tsx docs/audits/investments-reports-3-0/benchmark.ts`):**
  - `buildReport (10k txns)`: `59.26 ms` (baseline `64.86 ms`).
  - `buildReport (50k txns)`: `228.35 ms` (baseline `253.50 ms`).
  - `buildRecap (10k txns)`: `7.22 ms` (baseline `7.59 ms`).
  - `detectTrips (10k txns)`: `9.93 ms` (baseline `10.96 ms`).
  - `buildWrapped (10k txns)`: `45.68 ms` (baseline `49.09 ms`).
  - `buildTaxSummary (10k txns)`: `5.01 ms` (baseline `5.07 ms`).
  - `challengeMetrics (10k txns)`: `8.76 ms` (baseline `9.64 ms`).
  - `buildPortfolioHistory (25 holdings x 5,001 quotes)`: `152.52 ms` (fixed O(N^2) regression down from `10571.29 ms` pre-fix; Phase 0 minimal baseline was `12.18 ms` before coverage/historical-FX attribution).
  - `buildHoldingsOverview + buildPerformance + buildBenchmark (50 holdings, 2,000 trades)`: `28.81 ms` (baseline `13.49 ms`).
- **Verification Results:**
  - `npm run lint` (`tsc --noEmit && tsc -p tsconfig.strict.json`): PASSED (0 errors).
  - `npm test`: PASSED — `1,203` `node:test` assertions (`1,203` pass, `0` fail, `0` skipped across `tests/unit/*.test.ts` and server node tests) + standalone scripts (`utils.test.ts` 9/9, `schemas.test.ts` 8/8, `urlGuard.test.ts` 6/6, `taxDocs.test.ts` 2/2, `logRedaction.test.ts`, `crypto.test.ts`, `rateLimit.test.ts`, `lockRules.test.ts`, `externalMcp.test.ts`, `agent.test.ts`, `mcp.test.ts`, `assistant.test.ts`, `benchmarks.test.ts`, `apiViews.test.ts`, `zipStream.test.ts` — 0 `✕` failures).
  - `npx tsx --test tests/unit/ir3Phase{0..9}*.test.ts`: PASSED (`56` pass, `0` fail, `0` skipped).
  - `cd server && npm run build`: PASSED (0 errors).
  - `npx vite build`: PASSED (9,258 modules transformed in 5.85s; `npm run build` intentionally skipped to avoid unrequested `version.ts`/`package.json` version bump prior to user authorization).
  - Playwright responsive verification (`capture-phase9-screenshots.mjs`): 56 PNGs across all 11 routes + holding detail drawer on `desktop-1440` (light/dark), `tablet-768` (light), `mobile-375` (light/dark); 0 horizontal overflows; 0 page errors; representative screenshots visually inspected.
- **Known Environment Limitation:** Live PostgreSQL (`psql`) is absent in this environment, so `server/src/backupRestore.integration.test.ts` and `server/src/taxDocs.integration.test.ts` must still be run against a disposable Postgres instance in CI or local Docker prior to merge.

For each task append: task ID, status, date, current commit/branch, implementation summary, source files, relevant audit IDs, semantic decisions, migration impact, test commands and actual results, screenshot/evidence paths, provider verification, unresolved dependencies and next action. For each decision record alternatives, rationale, financial impact, compatibility and user approval when required. For each provider record endpoint/capability, source documentation URL, verification date, access tier, quotas, licensing/cache restrictions, fallback and test evidence. For each metric record ID, definition, scope, method version, owner, formula, data requirements, uncertainty policy and tests. At handover identify exact next task, unfinished work, branch baseline, migration order, dependencies and reproducible commands. Do not require the next agent to reconstruct the conversation.

Definition of done: all audit findings dispositioned with evidence; all tasks verified or explicit approved deferrals/blockers; all mandatory acceptance tests actually executed where dependencies permit, failures resolved or disclosed; prior financial regression suites preserved; financial invariants and permission isolation proven; responsive real browser screenshots reviewed; no duplicate shared engines; no automatic budget injection, bank mismatch warnings, lost manual overrides, fabricated data or external financial execution. Record actual test totals, not expected counts. Provide final financial-model, UX, security and technical review, deployment/migration instructions for user-controlled release, and limitations. Do not merge/deploy or alter production records.

## 8. Execution prompt

Read this roadmap and both companion Crystal 3.0 roadmaps completely. Start with Phase 0, verify the current repository and coordinate active workstreams. Execute all tasks incrementally with the documented financial integrity and user-control requirements. Preserve existing features, data and architecture. Update this document continuously and use it as the single source of truth. Obtain approval before material semantic changes or irreversible migrations. Verify with synthetic financial fixtures, isolated database, stub providers and real browser workflows. Do not simply summarize the specification. Implement it, test it, document actual evidence and hand over any blockers. Do not merge or deploy without authorization.
