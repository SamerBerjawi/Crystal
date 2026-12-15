# Crystal Planning 3.0 — Cash Flow Intelligence

Master implementation specification and living roadmap

Repository: https://github.com/SamerBerjawi/Crystal
Audit reference: fc78454f165e327f9d2d71c1a10bf0269ab3e93c (main). This is a source-review reference, not a requirement to branch from an obsolete commit. Use current authorized main or an approved descendant. Revalidate findings before changing code.

## 0. Mission and binding product decisions

Build an accurate, explainable, user-controlled cash-flow forecast from all eight existing Planning pages: Forecast, Budget, Goals, Debt Payoff, FIRE, Calendar (Schedule & Bills), Subscriptions and Tasks. Ledger and Accounts remain the financial ground truth. The user must be able to understand what cash is available, where, when, why, and what changes would do to that forecast. Preserve existing behavior and data unless an explicit requirement changes it. This is version 3.0, not a greenfield application.

The following user decisions supersede every conflicting earlier proposal:

1. **Everyday spending is explicitly modeled using estimated recurring payments, typically weekly.** Retain existing series and manual workflow; add a first-class spending allowance classification using the existing recurrence machinery. No requirement to adopt automatic category-based predictions. Historical analytics may recommend amounts, timing or account splits, but must not silently change a plan.
2. **Budgets do not automatically feed Forecast.** A category budget can span personal, joint, cash and card accounts. A budget is a spending limit, not a cash obligation, account allocation or expected payment. Creating, editing, rolling over, exceeding, deleting or suggesting a budget must have no automatic effect on forecast balances. An explicitly confirmed, separately identified spending allowance or planned event can be created from a recommendation, with an account and cadence chosen by the user. Editing the budget later must not change that event unless the user explicitly opts into a proposed update. Do not introduce a global switch that silently injects all budgets. Do not add a variable-spending engine that automatically creates forecast events from uncategorized or historical expenses. Budget analytics may display expected spending within Budget only.
3. **User control is mandatory for every forecastable item, including derived items.** Permit posting, linking, manual resolution, amount/date/account edits, partial settlement, deferral, skip, suppression/deletion, exclusion, pause/end, future-series edits, restoration and safe undo where semantically applicable. Do not make a derived tax, loan, credit card, goal, subscription, income or estimate immutable merely because it comes from another domain. Preserve source facts and record a forecast override where the source is contractual or otherwise authoritative. Do not equate override of a projection with changing a contract or moving money. Manual overrides survive reload, device sync, regeneration, import and source refresh. Show source values and override values side by side, including conflicts. User can reset a field or occurrence to automatic behavior.

Additional decisions: deterministic core, no mandatory AI or paid services, no bank transfers/trading/repayment/cancellation initiated externally, no synthetic actual ledger records. All hypothetical calculations isolated. A user explicitly posting a payment is an actual ledger write; a user confirming an estimate is not. Preserve private data and self-hosted operation. Do not introduce enterprise accounting, a competing loan engine, or a duplicate source database.

## 1. Agent execution protocol

Read this entire document, repository AGENTS/CLAUDE/README instructions, architecture and UI documentation, previous audit trackers and handoffs, current branches and tests. Inspect actual commands and dependencies rather than assuming WanderGrid conventions. Work incrementally on an isolated branch; do not merge/deploy, alter live NAS data, use production credentials, or perform destructive migrations. Verify prior fixes before changing them. Do not run broad formatting or unrelated refactors. Use synthetic data for all browser tests, screenshots and artifacts. No private financial data in commits or logs.

Begin with Phase 0. For each task record TODO, IN PROGRESS, DONE, ALREADY EXISTS, BLOCKED, DEFERRED or OUT OF SCOPE. DONE requires implementation and evidence; ALREADY EXISTS requires independently verified acceptance. DEFERRED requires an explicit reason and user approval for in-scope features; prioritization is not permission to omit features. If a financial semantic choice materially affects existing records, document options, examples, compatibility and ask for approval before irreversible changes; continue independent work. Do not mark an unexecuted test passed. Preserve this document as the single source of truth at docs/CRYSTAL_PLANNING_3_0_ROADMAP.md. Record commit, task ID, changed files, migration, tests, screenshot paths, decisions and residual risks in the living log. End each phase with a regression gate and handoff. No claim of financial accuracy without tested arithmetic and explicit data limitations.

## 2. Source baseline and audit register

Source links below are pinned to the reviewed revision. Findings are source-level observations or architectural gaps, not independently reproduced runtime failures. Reproduce or reclassify each on current main. Preserve prior corrections in docs/audits/advanced-planning/ASSESSMENT.md and HANDOFF.md, other audit phases and tests.

- Navigation: https://github.com/SamerBerjawi/Crystal/blob/fc78454f165e327f9d2d71c1a10bf0269ab3e93c/utils/navigation.ts (eight Planning pages).
- Forecast: pages/Forecasting.tsx, utils/forecastModel.ts, utils/balanceEngine.ts, components/ForecastHorizonChart.tsx, ForecastDayPanel.tsx, ForecastList.tsx.
- Calendar: pages/Schedule.tsx, utils/scheduleModel.ts, recurring and override modals, CalendarMonth, OccurrenceRow; server/src/warrantBillMatches.ts; inspect domain allocation engines and save paths.
- Budget: pages/Budgeting.tsx, utils/budgetModel.ts, BudgetModal, BudgetRow, QuickBudgetPreviewModal.
- Goals: pages/Goals.tsx, utils/goalsModel.ts, GoalScenarioModal, GoalCard, GoalTable.
- Subscriptions: pages/Subscriptions.tsx, utils/subscriptionsModel.ts, utils/subscriptionAudit.ts, SubscriptionInsightsHub, RenewalTimeline.
- Debt and FIRE: pages/DebtPayoff.tsx, components/accounts planner, utils/debtPlan.ts, utils/loanMath.ts, pages/Fire.tsx, utils/fireModel.ts, actual simulation modules.
- Tasks: pages/Tasks.tsx, utils/tasksModel.ts, TaskModal and notification consumers.
- Cross-cutting: contexts/DomainProviders, FinancialDataContext, InsightsViewContext, App.tsx, hooks/useTransactionLedgerActions.ts, server slice persistence/revision checks, transaction import, bank sync, Accounts, Home, Ask Crystal, Reports, Trips, Invoices, Tax Pack, Investments.

| ID | Priority | Status | Finding / required disposition |
|---|---|---|---|
| PLN-01 | P1 | CONFIRMED (gap) → P3-03 | Forecast omits variable expenditure unless explicitly scheduled. **Revised:** support existing and enhanced explicit weekly estimates; never automatically inject budgets or history. Warn if no estimate exists, without assuming missing spend is zero. |
| PLN-02 | P1 | CONFIRMED (gap) → P4-01 | Distinguish goal funding, virtual reservation, actual transfer, and expense. |
| PLN-03 | P1 | CONFIRMED (gap) → P4-02 | Reconcile goal contributions against actual linked ledger movements without double counting. |
| PLN-04 | P1 | CONFIRMED → P4-02 | Weekly cadence can anchor on today instead of stable start date (firstGoalContributionDate). |
| PLN-05 | P1 | CONFIRMED → P4-02 | Annual goal cadence can use current month instead of recurrence anchor. |
| PLN-06 | P1 | CONFIRMED → P4-02 | goalEntries averages monthly amounts instead of actual dated events; keep averages separately. |
| PLN-07 | P1 | CONFIRMED → P4-05 | Goals.tsx accountCoverage receives empty projected days; use real dated account forecast. |
| PLN-08 | P1 | CONFIRMED → P4-02 | Parent-disabled/completed/inactive goal eligibility differs across pages; shared predicate. |
| PLN-09 | P1 | CONFIRMED → P1-02 | Null-account movements affect aggregate but not account balances; expose explicit unassigned component and incomplete liquidity. |
| PLN-10 | P1 | CONFIRMED → P1-02 (D-09) | Growth affects projected balance without movement in bridge; separate cash credits, accrual, valuation and FX effects. |
| PLN-11 | P1 | CONFIRMED → P5-03 | Aggregate reserve hides account shortfalls; account-aware liquidity. |
| PLN-12 | P1 | CONFIRMED → P5-04 | Transfer suggestions independently reuse same donor; jointly simulate and reserve donor funds. |
| PLN-13 | P1 | CONFIRMED → P5-04 | Move recommendations need contractual flexibility, user approval and complete scenario validation. |
| PLN-14 | P1 | CONFIRMED → P2-04 (D-10) | Overdue lookback can hide unresolved liabilities; explicit exposure and aging. |
| PLN-15 | P1 | CONFIRMED (gap) → P6-02 | Debt strategies lack dated cash-flow schedule outputs. |
| PLN-16 | P1 | CONFIRMED (gap) → P6-01 | Debt simulation constant APR/minimum assumptions are not contractual amortization; preserve labeled approximation and integrate schedule. |
| PLN-17 | P1 | PARTIAL (PLAN-003 fixed economic savings) → P6-04 | FIRE economic savings differ from investable cash; use separate measures. |
| PLN-18 | P2 | CONFIRMED → P4-06 | Subscription merchant normalization groups unrelated services. |
| PLN-19 | P2 | CONFIRMED → P4-06 | Subscription detection does not explicitly exclude all pending/future/reversed transactions. |
| PLN-20 | P2 | CONFIRMED → P4-06 | Detection misses quarterly, semiannual and other supported intervals. |
| PLN-21 | P2 | CONFIRMED, minor (masked by tolerance) → P4-06 | Millisecond-based day intervals can distort recurrence across DST. |
| PLN-22 | P2 | CONFIRMED → P1-06 | Forecast, Schedule and other mounted pages use stale today; refresh at local midnight and visibility. |
| PLN-23 | P2 | CONFIRMED → P1-07/P2-01 | Calendar and Forecast do not share complete event set; goal markers not equivalent to events; align scopes. |
| PLN-24 | P2 | CONFIRMED → P2-07 (D-08 needs approval) | Warrant tax derived bill currency uses reporting currency; establish actual native currency and migrate only with evidence. |
| PLN-25 | P2 | CONFIRMED (gap) → P7-01 | Tasks lack dynamic prioritization by financial impact and source resolution. |
| PLN-26 | P2 | CONFIRMED (gap) → P5-05 | Persistent cross-page scenario model missing. |

Prior reported regressions: ledger payments not marking expected payments paid; expired warrant taxes remaining in forecast; mortgage principal/interest using first schedule row instead of payment date; decimal entry autofilling entire amount. Existing code includes matchPaidDetailed, domain allocation, terminal warrant status handling, linked obligation reconciliation and loan principal balance effects. Treat these as regression gates, not assumptions that prior work failed. Verify exact-date schedule matching, decimals and live UI.

## 3. Architecture and data semantics

### Ownership and shared contracts

Ledger owns booked actuals and reversals; bank integrations own pending and imported evidence; Accounts owns current balance, ownership, cash accessibility, card statements and contractual loan schedules; Investments owns holdings, valuation and warrant records; Tax Pack, Trips and Invoices own their existing domain records. Calendar owns recurring and one-time obligation management; Subscriptions is an editable view of recurring service obligations; Goals owns funding plans and reservations; Budget owns spending limits and analytics only; Debt and FIRE own scenarios; Tasks owns actions; Forecast owns normalized projection and liquidity calculations. Reuse shared models and authoritative loan/card allocation. Integrate with other modules via adapters, not duplicate entries. Never treat a trip budget, quote, invoice draft, tax estimate, holding value or wishlist as an automatically confirmed commitment. Existing explicit scheduled records continue to count.

Evolve forecastModel.ts, scheduleModel.ts, balanceEngine.ts and existing persistence. Establish a pure projection API using an explicit as-of date, timezone, account scope, rates snapshot, horizon, scenario and policies. Same inputs produce identical events, balances, and totals across Forecast, Calendar, Home, account detail, Ask Crystal and exports. UI filters may change visibility but must not alter source matching or ownership. Compute allocations across eligible obligations before clipping display range. Keep a documented event taxonomy and scope definitions.

Normalized event: stable identity, source domain and source ID, original occurrence key/date, contractual due date, expected cash date or unknown date, actual booked date, amount and native currency, account legs, reporting valuation and rate metadata, economic classification, certainty (contractual/scheduled/expected/estimated/conditional/hypothetical), lifecycle (open/due/overdue/pending/partial/paid/skipped/suppressed/waived/expired/cancelled), outstanding amount, settlement references and allocation evidence, flexibility, provenance, source revision, override revision. These dimensions are separate; an estimate can be upcoming, a contractual bill can be partially settled, a manual resolution is not necessarily a booked actual. Use stable occurrence IDs independent of editable date, amount, description and UI filter. Preserve history on prospective edits. Document aliases/mapping for legacy identities and collisions.

### Override model (mandatory across all phases)

Prefer extending recurringTransactionOverrides, loanPaymentOverrides and existing domain-specific mechanisms through a common resolver; introduce additive durable storage only for capabilities not representable safely. Do not create two competing override authorities. Proposed fields: stable target identity, field patch, scope (single occurrence / future series / explicit source update / scenario only), original source revision, revision, created/updated timestamp, actor, reason optional, suppression or exclusion state, settlement references, source snapshot, effective range. Persist server-side using existing revision and ownership mechanisms. No localStorage-only financial overrides. User sees effective value, original value, override badge or audit history, source link and reset action. Stable keys and tombstones prevent resurrection on source regeneration. Handle source deleted/closed/changed: show conflict or orphan, do not silently discard or reattach an override to the wrong occurrence. Source revisions can update non-overridden fields. Preserve overridden fields until reset; warn when source changes conflict. Do not allow override to silently invalidate real transaction evidence.

Precedence is dimension-specific, not a simplistic rule that manual input can erase facts: booked transactions and validated allocations determine actual balances; contractual facts stay immutable unless explicitly edited in their owner; confirmed manual forecast fields override generated expected fields; terminal manual resolutions/suppression prevent re-generation of the corresponding open projected event; scenario overrides apply only to scenario view; observed new payments reduce remaining exposure and surface conflicts instead of rewriting user intent. A manually marked paid item without a transaction must be labeled resolved without ledger evidence; optionally prompt to post/link; no fabricated cash movement. Never override actual cash history via a forecast edit. Editing a posted transaction is an explicit Ledger action with normal safeguards. Distinguish unlink, delete actual transaction, reverse transaction, delete future occurrence, delete source series, and exclude from forecast; never conflate them.

Actions matrix: all relevant event detail views expose edit expected amount/date/account; defer with original due date retained; mark paid via existing transaction or post actual; partial pay; manual resolve with reason; skip/suppress; exclude; restore/reset; inspect provenance. Recurring series additionally offer this occurrence / this and future / whole series with preview and history protection; pause/resume/end; existing actual history never erased. Derived loans/card/tax: forecast-only adjustments allowed even if contractual facts are immutable; explicitly separate edit of authoritative source. Goal reservations: release/reallocate without ledger mutation; actual contribution/expense uses normal Ledger flow. Estimated allowances: adjust/skip/close period, optionally reconcile eligible actuals; no dummy expense by default. Scenario: all actions affect only overlay unless explicitly applied via validated preview. If an action is nonsensical for type (e.g. post pure valuation), explain and provide appropriate action instead. UI must not simply hide all actions on derived events.

Undo and persistence: optimistic concurrency, atomic writes for multi-record operations, idempotency keys, no stale full-object undo. If an undo target changed since action, show conflict and allow safe field-level reversal or cancel. Recompute from current source revisions; reject stale scenario apply. On network failure, retain draft and report failure; no false success toast. Never automatically post or execute a financial transaction because a date passed or suggestion was generated. Reconciliation may update projected status with validated evidence; preserve existing protections against pending/reversed/future/ambiguous matches.

### Cash and accounting invariants

Keep native account arithmetic and explicit FX snapshot; use existing decimal precision mechanisms, test minor units and rounding. Missing FX is a visible coverage issue, not rate 1. Distinguish liquid cash, restricted/reserved funds, available credit, investments, liabilities and net worth. Account-level close = opening + eligible actual/future cash legs + explicit credited interest/fees; valuation/FX translation separately bridged. Aggregate equals sum of in-scope accounts plus explicitly labeled unassigned projection component if shown. Unassigned amount cannot falsely certify account-level affordability. Transfers neutral within same cash scope except fees, FX and in-transit timing; transfers across scope have explicit boundary legs. Credit card purchase consumes spending budget but not checking cash until settlement; card debt and statement schedule separately represented. No double-counting purchase and card payment as expense. Loan cash payment includes principal and interest; liability principal falls only by principal; fees separately. Savings transfer changes account distribution, not total owned cash; virtual reservation changes available cash, not bank balance. Investment purchase consumes liquid cash but is not ordinary consumption. Market gains not cash. Interest accrual is not credited cash until payout. Do not count projected investment sale/dividend as confirmed unless supported by evidence or explicit plan. Never count future or pending as booked history; separate pending overlay and potential replacement of obligation. Ensure booked as-of convention and same-day order visible; daily close alone cannot guarantee intraday liquidity when timing unknown.

### Weekly allowance semantics

Extend existing recurring series with explicit estimate/allowance type; default for legacy series unchanged unless user classifies it. User can keep using ordinary recurring payments as before. Support fixed weekly amount, anchor day/start, end, optional effective-dated seasonal overrides, selected funding account, currency, optional multiple explicit account allocations (sum exactly), and optional category eligibility for reconciliation. No implicit routing from a budget, merchant or joint-account membership. If account unknown, show unassigned and require allocation before claiming account-level accuracy. Estimate is a projection, not a contract or real transaction. Date used for projection is user-defined; if timing flexible use clearly labeled conservative date or schedule, not assumed precise spending day. Distinguish average monthly equivalent from actual four/five weekly occurrences; no duplicate dates at month/year boundaries or DST.

Modes: manual (default for existing behavior): user manages estimate occurrences and can reduce, skip, defer, close or explicitly post/link actual payment; show potential overlap with actual spending rather than silently reconcile; label that a full remaining estimate may be conservative if spending already occurred. Optional automatic consumption: user explicitly chooses eligible accounts/categories/period/currency and exclusion rules. Within each stable weekly interval [start,end), sum only eligible net booked consumption once, subtract from allowance to zero floor, and display actual, pending coverage, remaining estimate, excess, and evidence. Example €200 weekly, €135 eligible booked -> €65 remaining projection; €250 -> zero remaining and €50 over; no €200 synthetic ledger entry. Actual spending already reduces current balance. Pending coverage remains uncertain and must not also duplicate known scheduled charges; define a consistent pending overlay. Exclude transfers, card settlements, balance/market adjustments, reversed transactions, parent split/combined duplicates and amounts already allocated to another obligation/allowance. Handle genuine refunds and split child amounts; link evidence, user review and manual exclusion. If two allowances compete, deterministic exclusive allocation or explicit review, never double consumption. Card-funded spending: budget consumption may be tracked, but cash forecast must model the designated funding path/statement once; don't offset a checking allowance with card spending without representing eventual settlement. Support explicit close/carry policy; by default do not roll an unused estimate into overdue debt or next week. Keep manual close and historical evidence, distinguish estimates from enforceable bills. Optional auto reconciliation may propose corrections; manually locked remaining amount/date/account wins with conflict warning when new evidence arrives. Test period boundaries, midweek creation, edit/deletion/reversal, account split, skipped week, early/late postings and no budget configured.

## 4. Implementation phases and task ledger

### Phase 0 — Baseline and financial decisions

- **P0-01 DONE — Repository inventory.** Inspect all eight pages and current data model, persistence and server checks; inventory existing capabilities, dependencies, previous audit fixes, active branches, fixtures, UI tokens, charts and commands. Map data lineage from each source through allocation to cash, and identify integrations that consume forecasts.
- **P0-02 DONE — Reproduce audit.** Record evidence for PLN-01..26, prior four regressions, and classify confirmed defects vs intended behavior vs enhancements. Use independent synthetic fixtures and existing tests. No changes until baseline documented; do not repeat already-fixed audit work.
- **P0-03 DONE — Financial contract ADR.** Document event identity, native currency, as-of/settlement policies, account scope, reserve semantics, overrides, legacy compatibility, budgets independence and weekly allowance modes. Confirm any unresolved migration interpretation with user. Inventory persistence permissions and conflict handling.
- **P0-04 DONE — Baselines.** Run lint/typecheck/unit/build/server build and applicable E2E scripts as actually defined in package.json. Capture current screenshots in both themes at 375, 768 and 1440 widths; record timings on synthetic 1k/10k/50k transactions and 100/1k scheduled series, and known failures. No live data or production DB.

### Phase 1 — Unified engine and user overrides

- **P1-01 DONE — Canonical projection.** Normalize events from existing shared source adapters, maintain stable IDs and precise amounts, centralize date/rate/scope inputs, separate actual and projected state. Ensure selection does not change reconciliation. Same day credit/debit ordering must not hide possible shortfalls.
- **P1-02 DONE — Accounting bridge.** Implement cash/valuation/credit/reserve separation, explicit unassigned component, native currency/FX trace, aggregate and account conservation, card/loan principal/interest/fee distinctions. Include credited interest only in cash; report unrealized growth separately. Never silently substitute missing rate or account.
- **P1-03 DONE — Persistent overrides.** Implement common resolver and action contract in section 3; reuse existing overrides and migrate safely. Field-level provenance, effective dating, manual locks, stable suppression and restore, explicit contractual vs expected date/amount. Cover generated tax, loan, card, property, goal, subscription, income, estimate and future ledger views. Keep real ledger facts intact.
- **P1-04 DONE — Reconciliation integrity.** Extend existing matchPaidDetailed and domain allocation rather than replacing them; exact links before heuristic; validate account/currency/direction/date/status/reversal, split/combined rows, transfer IDs and partial settlement. No transaction amount allocated twice; ambiguous matches reviewable. Stable history across edit/delete/import/pending-to-booked transition; terminal manual resolutions not reopened without explicit reason.
- **P1-05 DONE — Write paths.** Centralize posting, manual resolution, linking, unlinking, partial payment, skip, defer, delete/suppress, restore and account reassignment. Atomic version-aware operations with audit trail; never create actuals automatically; keep explicit posting supported including decimal entry. Verify linked source and ledger side effects; safe undo.
- **P1-06 DONE — Time and ranges.** Shared local day clock refresh, recurrence anchors, leap/end-of-month rules, DST/business-day handling; explicit range limits, no silent guard truncation. Preserve all overdue exposure, distinguish aging from expected cash date. Define 7/30/60/90 days, 6/12/24 months, up to 5 years if benchmarked; monthly presentation must retain daily minima.
- **P1-07 DONE — Shared selectors and compatibility.** Adapt Home, AccountDetail and Ask Crystal to same engine and scope semantics; retain legacy API adapters during migration, no unrelated redesign. Test closed accounts, empty selection, newly loaded accounts, reporting currency changes and stale refresh. Source revision invalidation across clients.
- **P1-08 DONE — Migration gate.** Additive idempotent migrations, legacy recurring and goal behavior preserved, no speculative currency conversion or invented history. Dry-run counts and differences with explicit exceptions; backup/rollback strategy and synthetic multi-version restore. Test data authorization, optimistic conflict and duplicate submissions.

### Phase 2 — Calendar 3.0, income and commitments

- **P2-01 DONE — Calendar experience.** Preserve Calendar/Upcoming/Scheduled/Archive tabs; add day opening/closing balances, net and gross cash legs, income/outgoings, transfers and source/status layers. Calendar reads same event collection as Forecast, including explicit estimates, goals and future ledger events. Display original due vs expected vs paid dates; monthly/weekly/day, searchable filters, historical actual and pending layers. Do not hide linked items or double-count visual markers.
- **P2-02 DONE — Common event detail and editor.** Shared accessible detail sheet from chart/calendar/goals/subscriptions/account views. Show source, actual/remaining, account/currency, due/expected date, allocation, override/lock, impact preview, applicable actions and source navigation. Date defer separate from changing contract; amount edit supports cents/local decimal separator. Preview single/future edits and preserve history.
- **P2-03 DONE — Reconciliation Center.** Evidence-backed suggestions, ambiguity queue, manual matching/unmatching, multiple payments per obligation and one payment across obligations only with bounded allocations. Show forecast impact and ledger evidence; explain reopening after edits/reversals. Bulk preview, atomic or clearly resumable operations and safe undo. Preserve archived expired/waived/withheld tax terms; distinguish explicit manual resolution.
- **P2-04 DONE — Overdue and commitments register.** All unresolved obligations accessible regardless of lookback; age buckets, outstanding amount, date uncertainty, optional expected date override, no repeated phantom recurring debt. Unknown-date liability as exposure, not arbitrary due date. Register installment schedules and existing authoritative loan/card/tax/invoice/trip commitments; source identity and dedupe. Archived items searchable and restorable where appropriate.
- **P2-05 DONE — Income Intelligence.** Salary, bonus, holiday pay, annual additional salary, benefits, reimbursement, rent, refund, dividends, planned sale proceeds and credited interest; use existing recurring/bill adapters. User configures dates, net amounts, currency, account, certainty, delays, end date and effective changes. Detect possible income patterns for review only. No automatic tax, salary entitlement or dividend assumptions. Conditional inflows excluded or delayed in conservative scenario; no duplicated invoice/goal/ledger income.
- **P2-06 DONE — Schedule management.** Stable recurrence IDs, exact installment dates, skips, move single/future, pause/end/resume, effective price/amount changes, account switches, payment flexibility, optional user-configured business day calendars. Do not shift legal due dates automatically; preserve old occurrences. Calendar payday view and cash-flow heatmap use actual projected cash. Optional private ICS feed is read-only, scoped, revocable and contains minimal financial details by default; verify existing infrastructure first.
- **P2-07 DONE — Source integration.** Reuse loan/card engines and warrant terms, including fixed native currency; verify date-specific principal/interest and partial amounts, terminal status, closed/paid-off debt, statement cutoffs and future confirmed ledger rows. Trips, invoices and taxes contribute only explicit payable/receivable commitments with stable identity; a budget/draft remains a budget/draft. No duplicate obligation from linked source and manual entry. Integrate provider refresh without overwriting locks.

### Phase 3 — Budget 3.0 and explicit spending allowances

- **P3-01 DONE — Budget isolation.** Enforce independent spending limits, actual category analytics and forecast-free CRUD. Multi-account categories and parent/child aggregation, refunds, split entries, card purchases, scope and excluded accounts remain accurate. Changing any budget never changes forecast events or balances. Add invariant tests for all budget operations and scenario budgets. Clearly label Budget estimates as analytics, not projected bank debits.
- **P3-02 DONE — Budget experience.** Monthly/annual planner, category targets, seasonal limits, optional rollover, essential/discretionary tags, actual/expected/committed/remaining within Budget, unbudgeted spend, historical comparisons, suggested caps, planned vs actual. Use existing budgetModel and components. Preserve budgets that span accounts. If showing scheduled expense context, distinguish category consumption from cash settlement; don't sum card purchase and statement. Correct month-end analytics by separating fixed scheduled from variable spend, and label incomplete history.
- **P3-03 DONE — Spending allowance manager.** Implement section 3 allowance semantics on existing recurring engine, accessible from Calendar, Forecast and Budget recommendations. One or multiple explicit accounts, weekly anchor, flexible cadence, effective dates, upcoming occurrences, amount overrides, skip/defer, pause/end, manual close and copy. Legacy recurring estimates stay functional. No forced classification or automatic historical conversion. Show daily/weekly timeline and exact monthly total versus average.
- **P3-04 DONE — Optional consumption reconciliation.** Implement exclusive eligible actual allocation within configured periods, user chosen accounts/categories, pending and refund rules, card settlement distinction, provenance, manual exclusions/locks and reset. Default manual mode preserves current workflow. If spending overlaps manual estimate, warn and allow adjustment, do not silently subtract. Never post estimate automatically. Manual reconciliation supported for individual transactions or batches. Overrun, unused period and carry settings explicit.
- **P3-05 DONE — Historical spending intelligence.** Compute eligible 3/6/12-month average, median, seasonal patterns and trends, incomplete-data indicators and account breakdown. Backtest suggested estimates without lookahead. Provide reviewable weekly suggestions with evidence, excluded fixed costs and uncertainty; user selects amount/account/cadence and explicitly creates/updates allowance. No automatic forecast event from budget, history, detection or recommendation. Avoid requiring AI. User can dismiss and reset suggestions.
- **P3-06 DONE — Preview and no-double-count.** Display actual vs remaining estimate vs known scheduled and pending by account, period and category; flag collisions and duplicate estimates, never silently assume spending ownership. Test £/€ or other mixed currencies and card-funded spend. Budget adjustment simulation may propose allowance changes but does not apply them until user confirms each explicit forecast change.

### Phase 4 — Goals 3.0 and Subscriptions 3.0

- **P4-01 DONE — Goal lifecycle.** Distinguish virtual reserve, physical transfer, expense milestone, expected income, investment contribution, debt reduction, ongoing objective and project bucket. Funding, commitment, payment and completion independent. Preserve legacy behavior with explicit migration classification; no reinterpretation of saved amount as spent. Goal source links and manual inclusion controls; prevent reserve over-allocation across goals.
- **P4-02 DONE — Canonical goal schedule.** Fix weekly/yearly anchors; one goalMovements eligibility and dated schedule across goals, calendar, forecast, reports. Parent active/disabled/completed semantics consistent. Exact per-month totals, average separate. Link contributions to actuals; reconcile progress and remaining without double counting; preserve manual baseline adjustments with provenance. Overdue funding/expense visible, not silently shifted.
- **P4-03 DONE — Sinking funds.** Virtual account reservations, funding balances, multiple funding sources, release/reallocate, reserve priorities, emergency cushion policy. Reservations don't alter bank balances. When reserved expense posts, consume reservation and cash once, not twice. Detect overlaps with global/account reserve, explicit stacking rules. No false goal completion from mere funding if expense still due.
- **P4-04 DONE — Project goals.** Multiple dated milestones, deposit/installment/remaining expenses, source links to actual bills/trips, no duplicated parent/child movement. Funding timeline and target date, priorities mandatory/protected/flexible, configurable account and currency. Preserve cards/table/buckets/drag reorder, notes and progress history. User can override every proposed contribution or milestone.
- **P4-05 DONE — Funding optimizer.** Use actual projected balances at each deadline, account accessibility, competing reservations and cash floor. Compare constant vs flexible contributions, target changes, priority allocation and funding delays. Explain infeasible plans and tradeoffs; no automatic changes. Goal optimizer uses scenario overlay; show funding vs expenditure separately.
- **P4-06 DONE — Subscription identity and detection.** Extend subscriptionsModel and audit using booked eligibility, merchant/account/currency/price/cadence/service identity, DST-safe calendar intervals, quarterly/semiannual/multiple intervals, overlapping services and payment account changes. Dismissal scoped to candidate identity, not all merchant services. Review suggestions only, no automatic series or cancellation. Preserve existing tracked series and membership wallet.
- **P4-07 DONE — Subscription lifecycle.** Separate trial expiry, charge date, renewal, cancellation deadline, service access end, pause and price effective date. Record confirmed vs estimated changes, native currency, term and notice. Effective-dated prices preserve past occurrences; canceled prepaid access does not imply refund or immediate savings. Shared series and overrides with Calendar, no duplicate cost records. Unpaid older contractual obligations remain.
- **P4-08 DONE — Subscription insights.** Active/stopped/wallet, renewal timeline, upcoming 30/90/365-day actual projected charges, monthly equivalent vs actual dated cost, price drift, duplicates, missed charges, service groups and account scope. Cancellation/downgrade/pause/frequency scenarios compare dated cash effects; no external actions. Explicit user approval to change recurring series or projected occurrence. Keep nonfinancial loyalty cards secondary.

### Phase 5 — Forecast 3.0 and Scenario Studio

- **P5-01 DONE — Command Center.** Existing forecast page evolves into Overview, Account Liquidity, Annual Plan, Scenarios and Forecast Accuracy subviews; retain chart/list and source editing. Display as-of balance, cash in/out, closing, lowest cash/date, reserve breaches, uncertain inflows, unassigned exposure, coverage and exact source drivers. Modes: committed (known scheduled), expected (explicit user estimates and expected income), conservative (configured stress on estimates/uncertain income), custom. **Expected never imports budgets or unapproved spending predictions.** Existing configured estimates stay included according to current selection. Label mode and policy everywhere.
- **P5-02 DONE — Chart and waterfall.** Daily timeline, weekly/monthly aggregation with minimum markers, comparison overlays, cash/valuation separated, uncertainty shown without fake probability bands, drilldown to event detail, accessible chart table. Opening + cash flow + explicit FX/valuation bridge = closing for appropriate scope. Distinguish internal transfers and goal reservations. Shared date/account/currency/scenario controls; persist user choices safely.
- **P5-03 DONE — Account liquidity and safe to spend.** Compute account-specific minima, global and per-account floors, reserved funds, accessible credit separate, timing, uncertain cash, unassigned liabilities and transfer feasibility. For a hypothetical purchase solve max feasible extra dated cash debit under selected scenario across all days; no positive safe-to-spend claim when unknown exposure invalidates result. Show assumptions, range, paying account, date, minimum and shortfall; account for already funded future spending without counting reservation twice. Explain intraday uncertainty. No automatic financial action.
- **P5-04 DONE — Transfer recommendations.** Jointly simulate donor/recipient allocation with timing, currencies, fees, accessible cash, protected reserves and competing transfers. Recompute after each accepted change, avoid reusing donor cash, validate entire plan and later breaches; distinguish partial relief. Recommend draft transfer, never execute bank movement. Move suggestions only for user-designated flexible payments or explicit what-if, no implied contractual permission. Show full-horizon impact.
- **P5-05 DONE — Scenario Studio.** Persistent named/versioned scenario overlays with baseline revision, editable deltas for income, bills, explicit weekly estimates, goals, subscription changes, loan strategies, life events, FX and dates; duplicate, compare, rebase, discard, preview/apply selected changes with conflict resolution. Scenario budget changes remain analytics unless explicit allowance action chosen. Applying a scenario never silently posts actuals. Preserve manual locks; no mutable baseline copies of source records. Validate affected accounts and sources, atomic apply where supported.
- **P5-06 DONE — Payday planning.** Select income cycle/account scope, identify next eligible expected receipt, show days, planned outflows, remaining estimates, reserved cash, conditional receipts and safe daily discretionary amount. Multiple household salaries and uncertain dates supported. No assumption one payday fits all accounts. Home widget consumes same model.
- **P5-07 DONE — Annual Financial Planner.** Visual monthly income, contractual commitments, explicitly planned everyday spending, major expenses, reserves, investment contributions and cash surplus; align to cash scope and distinguish gross vs net allocation. Link existing goals/schedules/trips and allow unassigned draft intentions without automatically turning them into obligations. 12/24-month and longer scenario planning with clear estimates and horizon limits. Compare baseline and alternatives. Never treat annual budget as annual cash allocation unless separate plan explicitly approved.
- **P5-08 DONE — Stress tests.** Income reduction/delay/loss, unexpected repair, higher user-configured interest, explicit allowance increase, FX shock and combined scenarios; account-level lowest balance, reserve breach date, runway and recovery. No fake precision or assumed contractual change. Deterministic and reversible, scenario-only until explicit apply. Explain sensitivity and unknowns.
- **P5-09 DONE — Forecast health.** Specific coverage of balances, rates, source schedules, manual locks, unresolved/ambiguous obligations, absent weekly estimates, missing accounts, stale data and uncertain income. Link to actionable source. Avoid unjustified confidence percentages. Distinguish empty data from valid zero. Warnings must not auto-create spending estimates or import budgets.

### Phase 6 — Debt Payoff and FIRE 3.0

- **P6-01 DONE — Contract-aware debt model.** Reuse loan/card domain allocations and contractual amortization where present; exact principal/interest/fees and date-specific overrides. Preserve existing constant APR approximation for incomplete inputs with visible assumptions; support effective rate changes, balloon, payment holidays, partial payments, early repayment fees and payoff cutoff only where configured. Do not infer contract permissions, fees or legal rules. Verify liabilities and reporting/native currency conversions.
- **P6-02 DONE — Debt strategies.** Preserve minimums/avalanche/snowball and lump sums; add fixed extra, periodic lump, cash surplus above reserve, target payoff date, refinancing and custom allocation. Generate dated proposed payment legs and updated future principal/interest schedule; replace baseline installments only in scenario to avoid duplication. Respect funding account, reserve, existing commitments and credit card cycles; show infeasible or approximation cases.
- **P6-03 DONE — Debt scenario integration.** Compare payoff date, total interest and fees, liquidity minima, reserve breaches, goal funding and released future payment cash. Explicit scenario overlay, no actual repayment; apply only confirmed planned changes with source authority and contract warning. Preserve contractual minimum if extra payment hypothetical, stop only when verified scenario balance zero. Test no-minimum outstanding and negative amortization.
- **P6-04 DONE — FIRE cash input.** Separate economic savings, cash surplus after principal, actual investable contributions and net worth growth. Use near-term forecast and explicit contribution decisions, not automatically assume all surplus invested. Transition transparently to longer-term monthly/yearly assumptions, avoid duplicate near-term goal/debt/income events. Preserve existing 1,500-path seeded real-value simulation and user settings; verify previous advanced-planning audit.
- **P6-05 DONE — Life timeline and scenarios.** Reference existing goals, debt plans and explicit income/expense changes. Support retirement/early/partial/Coast scenarios, reduced work, pension start/amount, inflation, real vs nominal, tax assumptions only if configured, portfolio selection and major life events. No automatic entitlement or retirement guarantee. Real/nominal assumptions consistent, no duplicate life event and goal. Scenario IDs compatible with Forecast overlays.
- **P6-06 DONE — Sensitivity and reporting.** Compare outcomes, depletion probability conditional on model, contribution sensitivity, income/expense/return assumptions and debt effects. Retain accessible fan chart and table, reproducible seeds, sample size and explicit model limitations. Do not present simulated returns as cash or guaranteed outcomes. Independent numerical checks for zero return, zero volatility, pension delay and negative cash.

### Phase 7 — Tasks, automation and accuracy

- **P7-01 DONE — Financial Action Center.** Preserve task board/list, ordering, custom reminders and manual tasks. Add deterministic source-linked issues for shortages, missing account, overdue/ambiguous payment, tax, loan discrepancy, estimate overrun, budget warning, goal underfunding, subscription renewal/price, stale data. Dedup stable issue keys and severity by financial impact, deadline and blocking status; user controls dismiss/snooze. Completing task does not settle obligation. Derived issue resolves only when source condition clears.
- **P7-02 DONE — Recurring workflows.** Optional templates for monthly review, annual plan, tax prep, insurance renewal, quarterly subscription review and loan verification. Stable recurrence, idempotent creation and completion history. Use shared notifications; no unsolicited external delivery, no private financial amount in notification by default. Deep links to source and explicit actions; no auto posting or budget-to-forecast automation.
- **P7-03 TODO — Forecast snapshots.** Store lightweight versioned, as-of snapshots on configurable cadence and explicit snapshot; record scope, scenario, assumptions, rates, source version, event totals and minima. No retrospective rewriting or reconstructed snapshot presented as prediction. Retention and deletion controls, local persistence, avoid unnecessary sensitive transaction duplication. Background jobs only within application with explicit configuration and bounded resources; no external service required.
- **P7-04 TODO — Accuracy analysis.** Compare past predictions with actual balances on same scope/date/rate policy, quantify absolute error, signed bias, missed/delayed events, estimated allowance error, reconciliation differences and FX attribution. Do not compare unlike scopes or use future data for historical backtest. Explain missing actual coverage. Historical findings suggest estimate/schedule revisions only; manual overrides stay authoritative.
- **P7-05 TODO — Shared integration.** Home tiles, account detail, Ask Crystal, Reports, Trips, Invoices, Tax Pack, Investments use shared forecast selectors and source links. No duplicate engines; no unrelated redesign or permission widening. Private structured export with scenario, dates, native amount, rate, source/override/settlement status, and distinct actual/estimate rows. Export never posts transactions. Verify privacy and authorization.

### Phase 8 — Production readiness

- **P8-01 TODO — Financial verification.** Run all acceptance fixtures, unit/property/integration and browser tests with deterministic clocks, native currencies and synthetic DB. Independently validate arithmetic using small hand-worked cases; check invariants under randomized permutations, duplicate imports, partial settlement, scenario diffs, source edits and override conflicts. Fix regressions rather than weaken assertions.
- **P8-02 TODO — Performance.** Benchmark baseline and new model at 1k/10k/50k ledger rows, 100/1k series, 1/5/20 accounts, 90d/1y/2y/5y horizons and multiple scenarios. Report p50/p95, memory, DB payload and rendering on available hardware; document NAS uncertainty. Index/cache source revisions and bound expensive work; lazy charts/virtual tables; no silent truncation or stale projection. Set justified budgets against baseline and report exceptions.
- **P8-03 TODO — Security/migrations.** Verify account ownership, authorization per slice and override, conflict checks, transaction atomicity, safe logs, private snapshots and ICS tokens, backup/restore, idempotency, rollback with no data loss. No live data migrations. Test cross-user isolation and stale clients. Review external calendar security and token revocation if implemented.
- **P8-04 TODO — Visual and accessibility review.** Actual browser before/after at 320/375/430/768/1440 widths, light/dark, keyboard, touch, reduced motion, chart text alternatives, visible focus, screen-reader labels, locale decimal and dates, long merchant strings and big/negative values. Test real edits, post/link, defer, suppression/reset, scenario apply, multi-account budgets and weekly allowances. No screenshots of private data. Preserve existing Crystal design tokens and components; no generic dashboard reskin.
- **P8-05 TODO — Independent final audit and handoff.** Review all eight pages as one workflow, compare against prior audit fixes and user decisions, inspect current code for prohibited auto budget injection and override loss. Document exact commands/results, known limitations, migration instructions, feature flags, rollback and residual risks. Provide before/after screenshots, task ledger, updated user docs, and PR summary; do not merge/deploy without authorization.

## 5. UI specification and interaction standards

Use existing Crystal component library, semantic tokens, chart infrastructure, account/merchant branding. Preserve desktop analytical density, mobile contextual sheets, dark/light support. Group existing navigation conceptually (Forecast/Calendar; Budget/Goals/Subscriptions; Debt/FIRE/Tasks) without removing links or breaking routes. Avoid duplicating top-level tabs; Income, Annual Plan, Scenarios, Liquidity, Accuracy and Commitments are contextual subviews. Use shared planning scope (account, currency, date horizon, scenario) with clear differences when a page uses category scope instead. Do not implicitly apply account filtering to a multi-account budget or reconcile only visible records.

Forecast layout: current liquid cash, horizon closing and minimum, reserve breach, safe-to-spend with selected account/date/mode, forecast coverage; large interactive balance chart with baseline/scenario/actual history and per-account optional lines; waterfall with explicit cash classification; upcoming driver list; account risk table; exception queue. Clicking a day opens actual and projected movements with provenance and before/after balances. Filters for source, certainty, status, account, native currency and overrides; legend differentiates estimated, conditional, actual and internal. Show inactive goal and excluded event markers without silently re-including them. No unlabeled fake chart values. Show exact amounts on drilldown, sensible rounding on summary.

Calendar layout: month/week/day/schedule/archive, opening/closing, account scope, day details, independent actual/pending/contractual/estimate layers; due vs expected dates; payday, renewal and overdue indicators. Event sheet: original source header, current expected amount/date/account, posted/remaining, source evidence, manual override state, action menu plus primary context action (post/link/edit). Editing amount and date must be keyboard/touch accessible; preview impact, scope radio, reason optional, save/cancel and reset. Display resulting state and audit. No false success on failed writes. Suppression history visible in archive. Derived item actions available through common overlay, not disabled wholesale. Explicit delete confirmation distinguishes forecast from ledger/source.

Budget layout: category budget, actual, remaining, historical expected spend and pace; household account breakdown and filter; annual seasonal plan and unbudgeted list; prominent explanation 'Budgets do not affect cash-flow forecasts'; recommendation panel with 'Create spending estimate' preview, user chooses account and cadence and confirms. Never use a budget card to imply specific account debit. Existing quick-budget workflow stays analytics-only. Spending allowance panel can be accessed separately, with current period actual/remaining, manual/auto mode, evidence, override, skip and close; explicit links between recommendation and allowance are informational unless user elects update.

Goals layout: cards/table, funding vs spend, reserved amount, remaining target, actual linked payments, date, funding account, feasibility and priority; milestones timeline, funding allocations and scenario comparison. Subscriptions: active/stopped/wallet, annualized vs actual charges, renewal dates, cancellation deadlines, effective price history, detected candidates and review; link to recurring series and event overrides. Debt: comparison of interest/payoff/liquidity and dated payment schedule; FIRE: financial timeline, cash inputs, real/nominal toggles and fan chart, sensitivity and assumptions. Tasks: manual board/list plus source-derived exceptions, severity/impact/urgency, deep links, dismiss/snooze and resolved history.

Interaction quality: avoid nested modal dead ends; clear loading/empty/error/partial data; preserve drafts when source changes, prompt conflict resolution. Actions on hypothetical scenarios clearly distinguish apply vs save. Warnings explain what is missing and how to fix it. Support locale currency formatting and decimal inputs without auto-populating full amounts on decimal separator. No color-only meaning. Original artwork/icons; no proprietary app assets copied. Product references PocketSmith (forecast/calendar), YNAB (funding), ProjectionLab (scenarios), Monarch/Copilot (hierarchy), Actual Budget (self-hosted control) are conceptual references, not verified feature claims.

## 6. Acceptance matrix — mandatory synthetic fixtures

Run each relevant unit/integration/UI test; mark actual result and command. Dates/amounts below fictional. Add repository-specific fixtures and preserve existing regression suite.

| ID | Scenario | Expected invariant |
|---|---|---|
| A01 | Create €600 grocery budget across personal/joint | Forecast events and balances unchanged. |
| A02 | Edit/delete/roll over/exceed budget | Forecast unchanged; budget analytics update. |
| A03 | Historical grocery suggestion | No forecast event until explicit confirmed account/amount/cadence. |
| A04 | Confirm €200 weekly estimate | Exactly one dated occurrence per week; no actual ledger entry. |
| A05 | Four/five weekly dates in month | €800/€1,000 actual projected totals, average separate. |
| A06 | Weekly anchor across DST/year boundary | Stable day and identity. |
| A07 | Legacy recurring estimate | Same baseline behavior until user opts into new classification/mode. |
| A08 | Manual allowance with actual spend | Warn potential overlap; no silent auto deduction. |
| A09 | Auto allowance €200, €135 eligible booked | €65 future estimate; actual already in opening balance. |
| A10 | Auto allowance €200, €250 actual | Zero remainder, €50 over, no negative future expense. |
| A11 | Refund/reversal/edit/delete eligible actual | Recompute remaining once; retain evidence. |
| A12 | Two allowances share category | No transaction amount consumed twice; ambiguity visible. |
| A13 | Spending from unselected joint account | Not implicitly assigned to personal allowance. |
| A14 | Split €200 allowance into €120/€80 | Explicit leg allocations sum €200, account minima correct. |
| A15 | Card purchase and statement | Budget consumption once; cash settlement once; no allowance offset without configured funding path. |
| A16 | Skip or close week | No phantom overdue allowance or unauthorized carry. |
| A17 | Override amount/date/account of one week | Only target occurrence changes, stable after reload. |
| A18 | Change future series | Past booked amounts and overrides preserved; future preview exact. |
| A19 | Suppress derived mortgage installment | Projection excludes item; contract remains; refresh cannot resurrect. |
| A20 | Restore suppressed item | Original current source value returns unless other override remains. |
| A21 | Defer tax payment | Original due date retained, expected date moves, status/contract warning correct. |
| A22 | Edit derived card settlement amount | Forecast-only override persists; statement source unchanged. |
| A23 | Source changes under amount lock | Override stays, conflict surfaced, unoverridden fields refresh. |
| A24 | Source deleted under override | Orphan visible; no automatic reattachment to unrelated event. |
| A25 | User posts €123.45 payment | Actual entry saved exactly once, outstanding reconciled, decimal input does not autofill. |
| A26 | Link existing transaction to bill | No duplicate actual; outstanding reduced. |
| A27 | Mark paid without transaction | Explicit manual resolution, no fabricated ledger movement. |
| A28 | €100 bill paid €40 then €60 | Remaining €60 then zero, allocation sum conserved. |
| A29 | One €120 payment to two bills | Allocations bounded by €120; no double use. |
| A30 | Pending becomes booked | No duplicate pending and actual; obligation reconciles correctly. |
| A31 | Linked payment reversed/deleted | Open/partial exposure restored with audit, manual terminal state respected. |
| A32 | Ambiguous merchant/amount/date | Review queue, no arbitrary auto match. |
| A33 | Future confirmed ledger payment | One cash movement on correct date; matching independent of display horizon. |
| A34 | Mortgage schedule differing month components | Principal/interest selected by applicable payment date. |
| A35 | €500 mortgage €400 principal €100 interest | Cash −500, liability principal −400, expense 100. |
| A36 | Partial loan payment/overpayment | Domain schedule applies appropriate component allocation; no full installment swallowed. |
| A37 | Expired/withheld/cancelled warrant tax | Never regenerates as open; archive and explicit restore correct. |
| A38 | €1,000 warrant tax paid €400 | €600 outstanding only; native currency preserved. |
| A39 | Reporting currency switch | Original obligation currency/amount unchanged, conversion traceable. |
| A40 | Missing FX/account | Coverage issue, no invented rate or confident affordability. |
| A41 | Unassigned €500 obligation | Explicit aggregate exposure and incomplete account liquidity. |
| A42 | €1,000 internal cash transfer | Total cash unchanged, account legs correct. |
| A43 | Cross-day transfer with fee | In-transit balance and fee explained, scope consistent. |
| A44 | Investment gains €2,000 | No increase in operating cash. |
| A45 | Savings interest accrued vs credited | Cash only on actual/expected credit, accrual separate. |
| A46 | Positive household balance, negative checking | Account risk visible despite aggregate surplus. |
| A47 | Two recipients competing for donor | Joint suggested transfers cannot exceed protected surplus. |
| A48 | Fixed contract cannot be deferred automatically | Suggestion blocked or scenario-only with clear warning. |
| A49 | Old unpaid invoice outside lookback | Exposure visible and unresolved; no silent disappearance. |
| A50 | €2,000 virtual goal reserve | Cash unchanged, discretionary availability reduced appropriately. |
| A51 | €500 goal savings transfer | Checking −500, savings +500, total cash unchanged. |
| A52 | Spend previously reserved funds | Cash reduces once and reserve released once. |
| A53 | Two goals reserve same money | Underfunding warning; no double allocation. |
| A54 | €100 weekly goal | Four/five exact payments; goal/calendar/forecast agree. |
| A55 | Yearly goal starts in June | Repeats in June, not today's month. |
| A56 | Disabled parent goal | All shared projections consistent. |
| A57 | Goal future account shortfall | Coverage uses dated projection not today's balance. |
| A58 | Same merchant two services different cycles | Separate candidates or ambiguity; no forced merge. |
| A59 | Quarterly/semiannual subscription | Detect supported cadence without DST distortion. |
| A60 | Future/pending/reversed subscription evidence | Not counted as settled historical charges. |
| A61 | Price €10 to €15 effective Feb | January unchanged, February onward correct. |
| A62 | Cancel prepaid annual service | No fictitious immediate refund/savings; future renewal conditional on actual terms. |
| A63 | Debt extra €200/month | Dated overlay replaces appropriate baseline schedule; no duplicate minimum. |
| A64 | Debt €1,000 at 0% with no minimum | Remains outstanding unless explicit extra/lump; prior fix preserved. |
| A65 | Debt payoff releases minimum | Only after scenario debt zero; no actual repayment posted. |
| A66 | FIRE mortgage principal vs economic spending | Investable cash distinct from economic savings. |
| A67 | FIRE zero-return/zero-volatility | Matches independently computed deterministic path. |
| A68 | Same life event as goal | Not duplicated in FIRE/near-term handoff. |
| A69 | Uncertain bonus delayed | Conservative scenario reflects delay/exclusion, baseline unchanged. |
| A70 | Purchase scenario breaches account floor | Safe-to-spend detects breach even if total positive. |
| A71 | Monthly aggregation hides midmonth low | Daily minimum retained and risk indicated. |
| A72 | Scenario save/compare/discard | Baseline and Ledger unchanged. |
| A73 | Scenario apply with stale source revision | Conflict preview, no silent overwrite. |
| A74 | Undo after subsequent manual edit | Version conflict handled without data loss. |
| A75 | Duplicate submit/network failure | Idempotent write, no false success. |
| A76 | Midnight/visibility refresh | All pages use updated date consistently. |
| A77 | Account scope change | Matching unchanged; visible legs and totals correctly scoped. |
| A78 | Forecast snapshot vs actual later | Original prediction immutable and error traceable. |
| A79 | Task completed manually | Does not mark financial obligation paid. |
| A80 | Financial condition resolved | Derived issue resolves; no duplicates on refresh. |
| A81 | Multi-user override access | Unauthorized read/write rejected. |
| A82 | Legacy backup migration twice | Idempotent, no changed actual balances or lost manual records. |
| A83 | Mobile decimal entry and defer/reset | Functional keyboard/touch, no overflow or accidental post. |
| A84 | Budget change in any scenario | No automatic cash movement even within scenario. |
| A85 | Cross-page forecast with same inputs | Identical canonical events, totals, scope and minima. |
| A86 | Allowance lock after new actuals | Lock persists, conflict/overlap visible, reset recalculates. |
| A87 | Missing expenditure data | Explicit incomplete forecast warning, no fabricated category events. |
| A88 | All eight pages navigate source event | Shared editor and applicable override actions work consistently. |

## 7. Definition of done and living evidence

All tasks and audit dispositions recorded. All applicable acceptance fixtures executed and verified, no critical financial errors or unaddressed data-loss/authorization issues. No budget auto-injection in any mode; no unapproved spending predictions; legacy manual weekly recurring workflow preserved; optional allowances and reconciliation work across accounts and currencies. Every forecastable event has applicable manual controls and durable override precedence with source provenance. Booked Ledger remains authoritative, no hypothetical actuals. Forecast, Calendar, Goals, Debt, FIRE, Home and account detail agree on shared scope and semantics. Reconciliation cannot allocate more than payment or obligation; derived sources not duplicated; aggregate/account bridge reconciles; uncertain information visible. All existing prior regression tests retained. Browser verification covers real interactions not screenshots alone. No production data changes or deployment. Handoff includes rollback and limitations.

### Task evidence template (append per task)

- ID / status / date / agent / branch / commit:
- Finding or requirement addressed:
- Evidence and original reproduction:
- Implementation / changed files / source ownership:
- Financial semantics and worked example:
- Migration / compatibility / rollback:
- Tests run (commands, results, failures, fixture IDs):
- Visual evidence / performance:
- Decisions requiring approval / blockers / remaining risks:
- Next task and handoff notes:

### Decision register

| ID | Decision | Status |
|---|---|---|
| D-01 | Budgets independent of Forecast, even in scenarios | USER APPROVED |
| D-02 | Explicit estimated weekly recurring spending; no automatic history-derived debits | USER APPROVED |
| D-03 | User can post/delete/defer/change amounts and override generated movements | USER APPROVED |
| D-04 | Manual allowance mode default, optional explicit auto-consumption with strict eligibility | USER APPROVED 2026-12-15; preserve legacy semantics |
| D-05 | Forecast-only override layer preserves contractual facts and actual Ledger | USER APPROVED 2026-12-15 |
| D-06 | No automatic external financial actions, no fictional actuals | REQUIRED SAFEGUARD |
| D-07 | Persistent scenario overlay and source revisions | USER APPROVED 2026-12-15 |
| D-08 | Warrant tax native currency: optional `PaymentTerm.currency`, legacy terms flagged, no amount conversion (ADR-001 §6) | USER APPROVED 2026-12-08 (recommended option) |
| D-09 | Savings APY/market growth: keep in projected total, bridge separately, exclude from cash floor/safe-to-spend; credited-only as opt-in (ADR-001 §6) | USER APPROVED 2026-12-08 (recommended option) |
| D-10 | Overdue recurring beyond lookback: commitments-register exposure, forecast cash unchanged unless included (ADR-001 §6) | USER APPROVED 2026-12-08 (recommended option) |
| D-11 | Single override authority: extend `recurringTransactionOverrides` (ADR-001 §2) | USER APPROVED 2026-12-15 |

### Phase status

0 DONE (2026-12-08, see docs/audits/planning-3-0/PHASE0_ASSESSMENT.md); 1 DONE (P1-02 closed 2026-12-14); 2 DONE (P2-01..P2-07 verified from `6b91fa30`); 3 DONE (P3-01..P3-06 verified 2026-12-14); 4 DONE (P4-01..P4-08 verified 2026-12-15); 5 DONE (P5-01..P5-09 verified 2026-12-15); 6 DONE (P6-01..P6-06 verified 2026-12-15); 7 IN PROGRESS (Batch 1 DONE: P7-01..P7-02); 8 TODO.

### Handoff checklist

Current branch/commit and base; task status changes; reproducible test commands; known baseline failures; exact financial model decisions; migrations and rollback; screenshots and benchmark evidence; outstanding provider/contract data constraints; known unsupported cases; next independent task; review requests. Keep document updated throughout implementation, not just at end.

## 8. Living evidence log

### P0-01..P0-04 — DONE — 2026-12-08 — Claude Code — branch `feat/planning-3-0` (base `fc78454f`)

- Requirement: Phase 0 baseline, audit reproduction, financial contract, baselines.
- Evidence: `docs/audits/planning-3-0/PHASE0_ASSESSMENT.md` (inventory, lineage, consumer-difference table, PLN dispositions with actual values, regression gates, baselines, benchmark); `docs/audits/planning-3-0/ADR-001-financial-contract.md` (P0-03).
- Changed files: `tests/unit/planning3Baseline.test.ts` (14 fixtures, 12 `todo` reproductions), `docs/audits/planning-3-0/*`, `docs/screenshots/planning-3-0/baseline/*.jpg` (48), this roadmap. No production code changed.
- Tests: `npm run lint` pass; `npm test` 860/860 pass; server build pass; Vite build pass; `npx tsx --test tests/unit/planning3Baseline.test.ts` 2 pass, 12 todo (each reproduces its finding). Browser (Playwright, fresh context, demo data): decimal entry `123.45` intact at 1440 and 375.
- Extra finding: `projectBalances` day guard 1,200 silently truncates horizons beyond ~3.3 years → P1-06.
- Migration: none.
- Decisions requiring approval: D-08, D-09, D-10. Independent work continues meanwhile.
- Not run: Postgres Playwright stack (needs isolated DB; scheduled for the Phase 1 gate).
- Next: P1-03 override resolver on `recurringTransactionOverrides`, P1-06 shared clock and horizon cap, P1-07 consumer alignment, P1-02 unassigned/valuation bridge.

### Phase 1 — day 1 (2026-12-08)

- Approvals: D-08, D-09, D-10 approved (recommended options) on 2026-12-08.
- P1-06 partial: Forecast, Calendar, Goals and Subscriptions use the shared `useLocalDate` clock. The silent 1,200-day guard is replaced by `MAX_HORIZON_DAYS` (5 years), and a longer request is reported through `truncatedAt`.
- P1-07 partial: Ask Crystal now uses the saved `activeGoalIds` (it used none before). Account detail callers already pass merged warrant-tax bills. Calendar's event set (goal events, future ledger rows) is still separate (P2-01).
- P1-02 partial (D-09a): the projection exposes `unassigned`, `valuation` and per-day `cash`. Lows and buffer checks use cash, so growth no longer raises the lowest point. Safe-to-spend still has three separate implementations (`utils/safeToSpend.ts`, `accountDetailModel`, Forecast cushion), to unify in P5-03.
- P1-03/P1-05 partial: one override authority. `RecurringTransactionOverride` gains additive fields (`accountId`, `suppressed`, `manualResolution`, `reason`, `revision`, `updatedAt`, `source`). `buildOccurrences` applies them to recurring, derived loan/card/property and bill/warrant-tax occurrences. `utils/occurrenceOverrides.ts` provides pure actions (edit, skip, suppress, resolve, reset), conflict detection, orphans and stale-revision refusal. On a loan installment, an amount override pays scheduled interest first. `RecurringOverrideModal` is now the shared occurrence editor (source vs effective values, account, reason, leave out, resolve without transaction, reset). Calendar rows offer "Adjust in forecast" for derived items, which had no actions before. The Archive tab adds "Changed in the forecast" with Restore.
- P1-04: A28 (single partial), A29, A30, A31 and A32 already hold on `matchPaidDetailed`. Settling one bill with several payments is a confirmed gap (todo → P2-03).
- Tests: `npm run lint` passes. `tests/unit/planning3Overrides.test.ts` 11/11 (A17, A19–A24, A27, A35, A74). `tests/unit/planning3Reconciliation.test.ts` 5 pass, 1 todo. `planning3Baseline` 2 todos closed (PLN-09, PLN-10), horizon cap added. Forecast, schedule and core engine suites: 99 pass, 0 fail. The full `npm test` has not been rerun since these changes.
- Browser (Playwright, fresh context, demo data, 1440 and 375): Calendar → Edit → Just this one → typed `123.45` cleanly → saved (€49 → €123.45, "Changed"). Leave out: 30-day out €502.97 → €453.97 and overdue 3 → 2. Archive lists it and Restore returns it (€577.42 including the €123.45 edit). Reset to source returns to €502.97. Screenshots: `docs/screenshots/planning-3-0/p1-*.png`.
- Not done yet: full `npm test` and builds, the Postgres Playwright stack (real persistence across reload), dark-mode and tablet screenshots of the new UI, P1-01 normalized event fields, P1-08 migration note, Forecast-page browser check of derived-event editing.

### Phase 1 — gate and handoff (2026-12-09, committed as `0153008d`)

- **P1-01 IN PROGRESS.** Forecast events now carry normalized `certainty` (confirmed/contractual/scheduled/planned), `lifecycle` (open/overdue/partial), `sourceDomain`, `sourceId` and `overridden`, derived in one place (`describeSource` in `utils/forecastModel.ts`). Still open: rate metadata per event, pending overlay, worst-case same-day ordering for minima.
- **P1-02 IN PROGRESS.** Unassigned component and valuation bridge are done (day 1). Still open: a missing FX rate still falls back silently in `convertCurrency` and needs to surface as a coverage issue (A40).
- **P1-03 DONE.** One override authority, additive fields, applied to recurring, derived loan/card/property and bills including warrant tax. Every write goes through `applyOccurrenceAction`, with a revision check against stale writes and undo. Orphans and source conflicts are shown, never re-attached.
- **P1-04 DONE (verified on the existing engine).** A28 single partial, A29, A30, A31 and A32 pass. Settling one obligation with several payments → P2-03 (todo test kept).
- **P1-05 DONE for forecast-only actions.** Edit amount/date/account, skip, leave out, resolve without a transaction, restore and reset are available in Calendar (row menu and Archive) and Forecast (day panel). Posting and linking keep the existing Ledger flows, unchanged. Bug fixed: derived loan events on Forecast went to the "this one / whole series" chooser, where "whole series" could open the recurring-series form for a generated loan schedule. Derived events now go straight to the forecast-only editor.
- **P1-06 DONE.** Shared local day clock on all four pages. The horizon cap is explicit and reported. Recurrence anchors, end-of-month and weekend rules are unchanged; goal anchors are P4-02.
- **P1-07 IN PROGRESS.** Ask Crystal and the account pages use the same engine and goal selection. Calendar still builds its own occurrence set without goal events or future ledger rows → P2-01. Three separate safe-to-spend calculations → P5-03.
- **P1-08 DONE. No migration.** All new fields are optional, and the zod schema (`entityRecordSchema` = record of any) accepts them. Legacy overrides (date/amount/description/isSkipped) keep their meaning. Rollback means reverting the commit: older builds ignore the new fields, so left-out and resolved items reappear as open, and amount/date overrides stay applied. No stored amount, status or date is rewritten.

**Tests (2026-12-09)**
- `npm run lint`: pass.
- `npm test`: 893 tests, 882 pass, 0 fail, 11 todo, no `✕`.
- Server build and Vite build: pass.
- Planning 3.0 unit fixtures: overrides 12/12; reconciliation 5 pass and 1 todo; baseline 4 pass and 10 todo, each todo mapped to a later phase.

**Browser gate.** Isolated embedded Postgres (scratch data dir), built backend with disposable keys and `RATE_LIMIT_REGISTER_MAX=1000`, Vite preview proxied to it, synthetic seed with a synthetic mortgage contract.
- Command: `E2E_BASE_URL=http://crystal.localhost:<port> npx playwright test chunk-d-planning/planning3.spec.ts --workers=1 --project=<desktop-1440|mobile-375>`
- Result: 2/2 pass on each viewport.
- Covered: decimal entry keystroke by keystroke, server-persisted override with revision and source snapshot, reload, leave out, Archive restore, reset removes the override, Forecast day-panel leave-out. Transactions and `loanPaymentOverrides` are unchanged throughout, with no API failures.
- Opt-in screenshots: `PLANNING3_SHOTS=<dir>`. 18 captured: editor, archive and forecast panel in light and dark at 375/768/1440, in `docs/screenshots/planning-3-0/phase1/`.

**Existing suite `chunk-d-planning/planning.spec.ts`.** 4 known baseline failures, identical on unchanged `main` built from a scratch worktree: create recurring, add one-time bill and add subscription time out; the notification bell is not reachable. These are pre-existing stale e2e selectors, not regressions. Everything else passes on both viewports.

**Carried into later phases (not dropped):** P1-01 rate metadata and same-day worst-case order; P1-02 missing-FX coverage; P1-07 Calendar event parity (P2-01) and safe-to-spend unification (P5-03); multi-payment settlement (P2-03).

**Next:** Phase 2, starting with P2-01 (Calendar on the Forecast event set) and P2-02 (shared event sheet built from `RecurringOverrideModal`).

### Phase 2 — P2-01 (2026-12-09, committed as `3b7c13a1`, `58caad95` on `feat/planning-3-0-calendar`)

- **P2-01 IN PROGRESS.** Calendar now runs the same projection as Forecast (`forecastFromData`) in Forecast's default account scope. `defaultForecastAccounts` is the one place that scope is defined, and Forecast uses it too. The day panel shows opening and closing cash (D-09: valuation excluded). It also lists the projection's booked future Ledger rows and goal funding for that day. Goal markers in the month grid come from the projection's goal events (`goalEventDays`), so a goal outside the Forecast scope no longer shows a marker that moves no money in it (PLN-23). The separate `goalMovements` call in Calendar is gone. Changed: `utils/forecastModel.ts` (`defaultForecastAccounts`, `projectedDay`, `goalEventDays`), `pages/Schedule.tsx`, `pages/Forecasting.tsx`.
- Behaviour change to note: goal markers follow the Calendar's account scope, which starts at Forecast's default (primary accounts, else open liquid ones).
- Tests: `npm run lint` passes. `npx tsx --test tests/unit/planning3Calendar.test.ts`: 3/3. `npm test`: 896 tests, 885 pass, 0 fail, 11 todo.
- Browser (dev mock, demo data, 1440): Calendar's opening cash for today (€3,450.75) equals Forecast's starting cash. Not covered: a goal or booked day in the demo window, mobile and dark screenshots, and the Postgres Playwright stack.
- **Slice 2.** Calendar has a "Balances for" account picker (the same `MultiSelect` as Forecast). It scopes opening and closing cash and goal markers. The scheduled item list is not filtered, and matching is unaffected. The day panel splits gross cash in, cash out and moves between selected accounts (`projectedDay` `in`/`out`/`moved`), with closing − opening = in − out. With no account selected, the cash box is hidden. Tests: `planning3Calendar` 4/4; `npm test` 897 tests, 886 pass, 0 fail, 11 todo; lint passes. Browser (1440, demo): Checking alone: opening €3,450.75, out €214.00, closing €3,236.75. With High Yield Reserve added, opening is €31,950.75, matching Forecast's balance for the same two accounts.
- Known overlap: the panel's scheduled-item "In/Out" line covers every account on the due date, while the cash box covers only the selected accounts (overdue items count on today). Both stay for now and are labelled differently.
- **Slice 3.** Due, expected and paid dates stay separate. `occurrenceDates` in `utils/scheduleModel.ts` returns due (the source date after the weekend rule, or the bill's due date), expected (after a forecast-only move), paid (the linked Ledger row's date) and part paid. `OccurrenceRow` shows "due X, expected Y", "paid Z" and "part paid" when they apply, on Calendar, Upcoming and the overdue list. Calendar has a "Show" status layer (Everything / Still to pay / Overdue / Paid / Skipped or left out, `inStatusLayer`). It filters only the month grid, week strip and day list; balances, the overdue banner and matching use every occurrence. Tests: `planning3Calendar` 6/6; `npm test` 899 tests, 888 pass, 0 fail, 11 todo; lint passes. Browser (1440, demo): "Overdue" leaves the 4 items the overdue banner counts; "Paid" is empty in the demo window.
- Known limit: posting a recurring item advances the series' `nextDueDate`, and `expandSeries` starts there. Paid recurring occurrences before that date are therefore not listed, so the Paid layer shows paid one-time bills, manual resolutions and matched occurrences still ahead of `nextDueDate`, not posted recurring history. Showing that history is the historical actual layer, still open below. The "due/expected" note was checked by unit test only, not in the browser.
- **Slice 4.** Slices 1–3 committed as `3b7c13a1` on `feat/planning-3-0-calendar`. Calendar now has a Source layer (the same options and state as Upcoming) applied to the grid, week strip and day list. It also has a "Booked and pending" switch, on by default. For past and current days, the day panel lists the selected accounts' Ledger rows under "In the ledger" (`actualsOnDay`): booked rows follow the balance engine (split children, combined parents and pending rows are not counted as booked), and pending authorizations are badged separately. Future-dated booked rows stay in the projection list, so nothing shows twice. This covers posted recurring history: a paid instalment shows on its booked day even though the series has moved past it. Tests: `planning3Calendar` 7/7; `npm test` 900 tests, 889 pass, 0 fail, 11 todo; lint passes. Browser (1440, demo): a €49 payment posted on Dec 2 shows as Booked there, today's opening cash dropped by the same €49 (€3,450.75 → €3,401.75), and Source "Cards" empties December while "Recurring" keeps the recurring items.
- **Slice 5.** Month grid cells show "N booked · N pending" for past days in the selected accounts (`actualsByDay`, one pass per visible range, the same rules as `actualsOnDay`). These counts are also in each cell's accessible label. Desktop has a Month/Week switch: Week reuses the grid as one row, shows every item, and steps a week at a time ("Previous week" / "Next week"). The day panel is the day view. Tests: `planning3Calendar` 8/8; `npm test` 901 tests, 890 pass, 0 fail, 11 todo; lint passes. Browser (1440, demo): Dec 2 reads "1 booked" in both views, and "Week of November 30, 2026" is reached by the arrow.
- **P2-01 closed.** Every bullet in the requirement has an implementation and tests. Notes: text search stays on the Upcoming tab (the calendar has status, source and account filters). Explicit weekly estimates are ordinary recurring series today and already appear; the allowance type arrives with P3-03. Carried to the Phase 2 gate: phone and dark-mode screenshots of the new controls, and the Postgres Playwright run.

### Phase 2 — P2-02 slices 1–5 (2026-12-09, `c8b5661b`..`04f24609` on `feat/planning-3-0-calendar`)

- P2-01 committed as `3b7c13a1` and `58caad95`.
- **P2-02 IN PROGRESS.** A shared event sheet, `components/EventDetailSheet.tsx`, built on a pure model, `describeOccurrence` in `utils/eventDetail.ts`. It shows:
  - the source (series, bill, tax term, loan schedule, card statement, property) and its certainty
  - the status (open, overdue, part paid, paid, skipped, left out, resolved without a transaction)
  - the expected amount beside the source amount, and what is already paid
  - principal and interest
  - due, expected and paid dates
  - the account and currency
  - "Balance after" for the page's selected accounts
  - forecast-only changes with date, reason and source conflicts.
  Actions: Post payment (Calendar only), Adjust in forecast (the existing `RecurringOverrideModal`), Edit series or Edit bill (not for derived items), and Open account (loan, card or property, via the app's `pushState` + `popstate` pattern). It opens from a payment's name in Calendar rows (day panel, overdue list, Upcoming) and in Forecast's day panel.
- Bug fixed (from slice 3): `occurrenceDates` fell back to the raw series date when there was no override, because `sourceValues` is only attached to overridden occurrences. So every weekend-shifted payment showed "due Sat, expected Mon". Without an override, due is now the occurrence's scheduled date. The editor's "(due …)" note now says "(moved from … by the weekend rule)".
- Tests: `planning3EventDetail` 4/4, `planning3Calendar` 8/8 (one new case); `npm test` 905 tests, 894 pass, 0 fail, 11 todo; lint passes. Browser (1440, demo): the sheet for "Luminus Green Power" shows the same facts and the same "Balance after" (€3,281.75) from Calendar and from Forecast. "Adjust in forecast" opens the editor.
- **Slice 2.** Slice 1 committed as `c8b5661b`. Subscriptions: each `Renewal` now carries the engine's `occurrence` (an additive field, since `renewals()` was already built on `buildOccurrences`). Opening a renewal on the timeline opens the shared sheet instead of the series form. The sheet offers "Adjust in forecast", through the same `RecurringOverrideModal` now mounted on Subscriptions, and "Edit series", which opens the old form. Tests: `planning3EventDetail` 5/5 (a renewal's occurrence carries an override, and the sheet shows €12.50 beside the source €10); subscription suites 21/21; `npm test` 906 tests, 895 pass, 0 fail, 11 todo; lint passes. Browser (1440, demo): GitHub Copilot Pro renewal → sheet → Adjust → €12.50 → Save → reopened sheet shows "Expected (your change) −€12.50" and "From the source −€10.00".
- Still open in P2-02:
  - Goals: goal funding events are not schedule occurrences, so they need a goal variant of the sheet (with P4-02's canonical goal schedule).
  - Account pages: the cash pages' "Coming up" list is done (slice 5). The card page's "Recurring on this card" list shows series rather than occurrences, so it still opens nothing.
  - ~~Previewing single vs. future-series edits~~: done for moves in slice 4. The Calendar chooser still opens an editor with no draft yet, so nothing can be previewed there until the change is entered.
- **Slice 3.** Slice 2 committed as `5605934c`. The forecast editor (`RecurringOverrideModal`) gets an optional `preview` prop. The form builds its edit once (`editAction`, the same one Save uses), runs `applyOccurrenceAction` as a dry run, and the page recomputes its own projection with that draft (`withOverride` in `utils/occurrenceOverrides.ts`). The page then compares before and after (`projectionImpact` in `utils/forecastModel.ts`): lowest cash point with its date, and closing cash, for the page's selected accounts. Nothing is written until Save. It is wired on Calendar and Forecast; Subscriptions has no projection, so its editor shows no preview. Tests: `planning3Calendar` 9/9 (a +€50 draft lowers the low and the close by exactly €50; nothing saved); `npm test` 907 tests, 896 pass, 0 fail, 11 todo; lint passes. Browser (1440, demo): Luminus €120 → €170 shows "Lowest point €668.75 → €618.75 on Dec 6, 2027" and "End of horizon €668.75 → €618.75"; the draft was then discarded unsaved.
- **Slice 4.** Slice 3 committed as `ff5c6319`. Forecast's move chooser (`EditRecurrenceModal`, which gets an optional `impacts` prop) now shows, under each choice, the lowest point with its date and the closing cash that choice leads to. Each is computed by re-running the page projection with that choice's change: an override date for "Just this one", `moveFuture`'s ended and started series for "This one and later", and `moveSeries` for "The whole series". Nothing is saved until a choice is picked. Tests: `planning3Calendar` 10/10 (moving the Dec 15 rent past the horizon: single +€300, future/series +€600, source series unchanged); `npm test` 908 tests, 897 pass, 0 fail, 11 todo; lint passes. Browser (1440, demo, 1-year horizon): Luminus Jan 5 → +1 week shows "Just this one: lowest €668.75 on Dec 6, 2027, ends €668.75" and "This one and later" / "Whole series": €788.75 (the Dec 5, 2027 payment leaves the horizon). Cancelled, nothing moved.
- **Slice 5.** Slice 4 committed as `f5c9c15d`. On cash account pages (`CashLayouts.tsx`), "Coming up" already lists the account's projection events. A row that comes from a schedule occurrence now opens the shared sheet, with "Adjust in forecast" going to `RecurringOverrideModal` mounted there. A row with no occurrence still opens the other account. Trade-off: a scheduled transfer row now opens the sheet instead of jumping to the other account; the sheet's "Open account" covers derived card and loan payments only. Tests: no new pure logic; `npm test` 908 tests, 897 pass, 0 fail, 11 todo; lint passes. Browser (1440, demo, Everyday Checking): Luminus row → sheet ("Overdue", due Mon Dec 7, Everyday Checking) → Adjust in forecast → "Change Luminus Green Power" → Cancel, nothing saved.

### Phase 2 — P2-03 slices 1–8 (2026-12-09, `252cb6a2`..`75c19715` on `feat/planning-3-0-calendar`)

- P2-02 slice 5 committed as `04f24609`.
- **Several payments settle one bill (A28).** `BillPayment.linkedTransactionIds?: string[]` holds further payments; `linkedTransactionId` stays the first, so existing data and every single-link reader are unchanged. The server stores bills as generic entity records, so there is no schema change. `billLinkIds(bill)` in `utils/scheduleModel.ts` gives the de-duplicated list.
  - `matchPaidDetailed` pass 0 validates each linked payment and adds it to the same allocation, so €40 then €60 settles €100. A repeated id counts once, and an overpaying link allocates only what is left (A29 still holds).
  - `reconcileLinkedObligationsOnTxChange`: deleting one payment keeps the others, so the bill goes back to part paid with the remaining link.
  - Calendar "Post payment" on a part-paid bill now adds the new payment to the links and sums the paid amount, instead of replacing the first link (which used to forget the earlier €40). The due date is kept.
- Tests: `planning3Reconciliation` 8/8 (the A28 todo is now a passing test; plus same-payment-twice, overpay, and delete-one-of-two); `npm test` 910 tests, 900 pass, 0 fail, 10 todo; lint passes.
- Browser (1440, demo, synthetic €100 bill on Everyday Checking): Post €40 → sheet shows "Part paid, Expected −€60.00, Already paid €40.00", balance after unchanged at €3,181.75. Post payment again → form prefilled €60.00 → Save → the bill leaves every open list and Dec 9 shows "2 booked". Not directly observed: the stored `paid` status, since demo mode keeps data in the page, and paid one-time bills appear on no tab (the existing "Paid filter" limit noted under P2-01).
- Not yet changed (still single-link): the bank-sync bill matcher (`useSyncedBillMatcher`), the bill-pay handler in `useDomainCrudHandlers`, warrant tax payment terms, the orphan-link check in `dataRemediation`, and server alert rules. These read or write only the first link.
- Still open in P2-03 after slice 1: suggestion and ambiguity queue, manual match/unmatch UI, one payment across several obligations with bounded allocations (the engine already caps it, A29), bulk preview and undo, and showing forecast impact and ledger evidence.
- **Slice 2: manual match and unlink.** Slice 1 committed as `252cb6a2`. New `utils/manualMatch.ts`:
  - `billPaymentCandidates` offers up to 5 booked payments: same account and direction, booked by today, within 45 days of the due date, not a transfer, not pending or reversed, and not already claimed by any bill or series. Closest amount first, then closest date.
  - `linkBillPayment` and `unlinkBillPayment` change the links and take status, paid amount and resolved date from the same `reconcileLinkedObligationsOnTxChange` the Ledger uses. Removing the last link reopens the bill.
  - The event sheet gets an optional `payments` section ("Paid with" with Unlink; "Already paid? Match a booked payment" with Match). Calendar wires it for stored bills; warrant tax terms keep their own flow. Each action closes the sheet with an Undo toast.
  - Found in the browser: `saveBillPayment` merges into the stored bill (`upsertEntity`: `{ ...item, ...itemData }`), so a field left out keeps its old value. The first unlink silently came back. Cleared fields are now sent as explicit `undefined` (`explicitBillLinks`), Undo uses it too, and the test saves through `upsertEntity`. Slice 1's delete-reconcile is not affected: it replaces the whole bill list.
- Tests: `planning3Reconciliation` 10/10 (candidate filtering, link two to settle, unlink to part paid then open through the merging save, undo after match); `npm test` 912 tests, 902 pass, 0 fail, 10 todo; lint passes.
- Browser (1440, demo, synthetic €100 bill on Everyday Checking, posted €40): Unlink → "Open, Expected −€100.00" with the €40 offered under Match; balance after €3,041.75. Match → "Part paid, −€60.00, Already paid €40.00", toast "Payment matched to Synthetic water bill", balance after €3,081.75. Match then Undo (only that toast showing) → "Open" again.
- Not yet after slice 2: matching recurring occurrences by hand (done in slice 3); an ambiguity queue; one payment split across several bills in the UI; bulk actions.
- **Slice 3: recurring payments matched by hand.** Slice 2 committed as `f3d60456`.
  - `billPaymentCandidates` became `paymentCandidates` and also covers editable recurring occurrences (not derived card/loan ones). Its filters now match what the engine accepts (`validateExplicitTransactionLink`): same currency, the right `type` (expense/income), and no balance or market adjustments, split or combined parents.
  - `linkSeriesPayment` marks the transaction with `recurringSourceId` and `recurringOccurrenceDate`, the explicit link the engine settles first (pass 1).
  - Calendar's sheet offers Match for recurring items. The series moves to its next due date (`nextDueAfterPosting`) only when the payment covers the amount. A part payment leaves the rest open as "part paid", where "Post payment" would have moved the series on. Undo clears the link (sent as explicit `undefined`, since transaction saves merge too) and restores the series.
  - Unlinking a recurring match from the sheet is not offered: once settled, a past occurrence leaves the list (`buildOccurrences` starts at `nextDueDate`), so there is no sheet to open. Undo, or editing the transaction, covers it for now.
- Tests: `planning3Reconciliation` 11/11 (recurring candidates exclude other currency, adjustments and already-linked rows; the explicit link settles that occurrence and January stays open; next due moves to 2027-01-05); `npm test` 913 tests, 903 pass, 0 fail, 10 todo; lint passes.
- Browser (1440, demo): synthetic €45 expense on Everyday Checking. FitLife (overdue €45) offers it; Match → toast, FitLife leaves the open list, Dec 9 closing cash €2,991.75 → €3,036.75 (exactly +€45, no double count); Undo → €2,991.75 and FitLife overdue again with the payment offered. A €40 match on Luminus (€120) → "Part paid, Expected −€80.00, Already paid €40.00" (left matched in the throwaway demo).
- ~~The existing "Post payment" still moves a series on after a part payment~~: fixed in slice 4.
- **Slice 4: posting part of a recurring payment.** Slice 3 committed as `af15c560`. `coversOccurrence(o, paid)` in `utils/scheduleModel.ts` is the one rule both "Post payment" and Match now use: the series moves to its next due date only when the payment covers what is still open (`o.amount`, the remainder once part paid). Otherwise the posted transaction stays linked to that occurrence (`recurringSourceId` + `recurringOccurrenceDate`), and the engine's pass 1 adds the parts together.
- Tests: `planning3Reconciliation` 12/12 (€40 of €120 leaves €80 open; a second €80 post settles it; the 0.01 tolerance); `npm test` 914 tests, 904 pass, 0 fail, 10 todo; lint passes.
- Browser (1440, demo): FitLife (overdue €45) → Post payment €20 → still listed, "Part paid, Expected −€25.00, Already paid €20.00". Post payment again → form prefilled €25.00 → Save → December leaves the open list, Dec 7 shows "2 booked", and January 5 FitLife is still scheduled.
- **Slice 5: ambiguity in the bank-sync suggestions.** Slice 4 committed as `5d0cabb8`. The synced matcher (`hooks/useSyncedBillMatcher.ts`) kept only the best-scoring candidate, and a tie went to list order without telling anyone.
  - Its scoring moved unchanged into an exported pure function, `findSyncedBillMatches`, so it can be tested. The hook now calls it.
  - Every candidate that clears the minimum score is recorded. Ones within `AMBIGUITY_MARGIN` (5 points) of the best are attached as `alternatives`; dismissed pairings are excluded.
  - Pending matches shows "Also fits the bill / recurring item X (date)" on such a card, and "Approve likely" (`contexts/ReviewContext.tsx`, one line) skips them, so a coin flip is never bulk-approved. The single "Match as paid" and "Not this bill" actions are unchanged; the manual Match in the Calendar sheet is the way to pick the other item.
  - **Merge note:** the main checkout has uncommitted A&T 3.0 edits to `ReviewContext.tsx` in the hunks around the changed `likelyBills` line, so merging the two will need a small conflict resolution there.
- Tests: `planning3Reconciliation` 13/13 (a tie carries the other series within 5 points; a clear match has none; a dismissed pairing is not offered); `npm test` 915 tests, 905 pass, 0 fail, 10 todo; lint passes.
- Browser (1440, demo): synthetic one-time bill "Luminus Green Power" €120 due Dec 7 beside the recurring one, plus a synthetic €120 "Luminus Green Power" expense on Dec 7. Dashboard → "Bills to match" → the card reads "Likely, 100%" with "Also fits the recurring item Luminus Green Power (Dec 7, 2026)…", and there is no "Approve likely" button.
- ~~Seen in passing: the synced matcher can suggest a payment for a cycle that is already settled~~: fixed in slice 6.
- **Slice 6: no suggestions for settled cycles.** Slice 5 committed as `1549175c`. `getClosestRecurringDueDate` now considers only cycle dates on or after the series' `nextDueDate`. Earlier cycles are paid, skipped or posted, since `nextDueDate` only moves on once a cycle is covered (slice 4). `nextDueDate` is always in the list, so an overdue or part-paid cycle is still matchable.
- Tests: `planning3Reconciliation` 14/14. The new case fails without the change (checked by reverting it) and passes with it; while December is open, the same payment is still suggested for it. `npm test` 916 tests, 906 pass, 0 fail, 10 todo; lint passes.
- Browser (demo, state from slice 5): "Bills to match" went from 2 to 1. The €45 suggestion for FitLife's settled December is gone, and the Luminus tie (part paid, so still open) remains.
- **Slice 7: preview before bulk approval.** Slice 6 committed as `be8a4767`. In Pending matches, "Approve likely" and "Approve N selected" now open a confirmation that lists each payment and what it will be matched to (8 rows, then "and N more"). It says what approving does, and marks rows that also fit another planned item. Cancel changes nothing. "Approve likely" counts from the list in the modal using the same rule as the review context (≥80, no alternatives).
  - Found while checking it: after a payment was approved for the one-time bill, the same payment was then offered for the tied recurring item, so one payment could be applied twice. `findSyncedBillMatches` now skips any transaction a bill already holds (`billLinkIds`, including second and later payments).
- Tests: `planning3Reconciliation` 15/15. The held-payment case fails without the change (checked by reverting it). Lint passes.
- Browser (1440, demo, state from slice 6): selected the Luminus tie → "Approve 1 selected?" listed "Dec 7, 2026 · Luminus Green Power → Luminus Green Power", with "Also fits another planned item" on its own line. Cancel kept the card; Approve applied it. Before the held-payment fix the same €120 came back as a recurring-item suggestion; after it, "Bills to match" is gone.
- ~~Not done: undo after a bulk approval~~: done in slice 8.
- **Slice 8: Undo after approving matches.** Slice 7 committed as `c8a82851`.
  - Approving bank-sync matches now goes through a pure planner, `planBillMatches` (`hooks/useSyncedBillMatcher.ts`), worked out in one pass so matches in the same batch build on each other. This replaces the old single-link path:
    - A bill takes the payment as one more link (`linkBillPayment`), so part payments add up. Its due date is no longer overwritten with the payment date.
    - A series moves on to its next date only once the payments on that occurrence cover it (`coversOccurrence`). Before, any match advanced it.
  - `confirmSelectedBillMatches` and the transfer matcher's `confirmSelectedMatches` return an undo. It puts every transaction, bill and series back, clearing added fields explicitly through the merging saves (`restoreOf` in `utils/manualMatch.ts`), and restores the dismissed list so the suggestions return. `ReviewContext.confirmMatches` and `confirmBill` return the combined undo.
  - Pending matches shows "Approved N matches" / "Matched as paid" toasts with Undo. `confirmLikely`, used by the full review queue, shows the same toast.
  - Found while checking it: the Dashboard's quick "Approve likely" (`DashboardWidgets`) called `confirmLikely` directly, skipping the slice 7 preview, and silently applied a match during this check. It now opens Pending matches straight on the preview (`previewLikely`).
  - Merge note: `ReviewContext.tsx` changes a few more lines here (`confirmMatches`, `confirmLikely`, the `sonner` import), adding to the slice 5 conflict.
- Tests: `planning3Reconciliation` 16/16 (part payments on a bill add up and keep the due date; a series waits until covered, across two matches in one batch; undo clears added link fields through merging saves); `npm test` 918 tests, 908 pass, 0 fail, 10 todo; lint passes.
- Browser (demo): synthetic €20 "OpenAI ChatGPT Plus" card payment on Dec 8 plus a synthetic €200 Everyday Checking → Rainy Day Savings pair. The Dashboard's "Approve likely (2)" opened "Approve 2 likely matches?" listing both. Approve → toast "Approved 2 matches · Undo", list empty. Undo → both suggestions back (the pair is no longer a transfer; the series is due Dec 8 again).
- Not changed: the full review queue (`components/ReviewQueue.tsx`, which has uncommitted A&T 3.0 edits in the main checkout) still approves without a preview, but now gets the Undo toast.

### Handoff — 2026-12-09 (Claude Code → next agent)

**Where things are.** Branch `feat/planning-3-0-calendar`, pushed, head `75c19715` (this handoff note is the commit after it); the working tree is clean. It contains Phase 0, Phase 1 (`0153008d`), P2-01, P2-02 slices 1–5 and P2-03 slices 1–8; base is `fc78454f` (PR #369 on `main`). No PR is open yet: https://github.com/SamerBerjawi/Crystal/pull/new/feat/planning-3-0-calendar. No data migrations: every persisted change is an optional additive field (`BillPayment.linkedTransactionIds`), so rollback is a revert.

**Separate checkout.** This work lives in the worktree `../Crystal-planning`. The main checkout `../Crystal` is on `feat/accounts-transactions-3-0` with **uncommitted A&T 3.0 work**; do not commit or reset it. Merging the two will conflict in `contexts/ReviewContext.tsx` (P2-03 slices 5 and 8 change `likelyBills`, `confirmMatches`, `confirmLikely` and add a `sonner` import), and may touch `components/ReviewQueue.tsx`, which this branch deliberately left alone.

**Task status.**
- P2-01 DONE.
- P2-02 IN PROGRESS. Done: shared sheet (`components/EventDetailSheet.tsx` + `utils/eventDetail.ts`) from Calendar, Subscriptions, Forecast chart and cash-account "Coming up"; impact preview in the forecast editor and the move chooser. Open: goal variant of the sheet (needs P4-02's goal schedule); the card page's "Recurring on this card" list (series, not occurrences); a preview in the Calendar's single/future chooser before a change is entered.
- P2-03 IN PROGRESS. Done: several payments per bill; manual match/unlink for bills and recurring items; part payments never skip the rest (`coversOccurrence`); ambiguity flags in bank-sync suggestions, kept out of bulk approval; no suggestions for settled cycles or for payments a bill already holds; bulk preview; Undo for bank-sync and transfer approvals; Dashboard quick approve goes through the preview. Open, in suggested order:
  1. Forecast impact and ledger evidence on each suggestion before approving (reuse `projectionImpact` in `utils/forecastModel.ts`, as P2-02 slices 3–4 do).
  2. One payment across several obligations with bounded allocations in the UI (the engine already caps allocation, A29).
  3. Explain reopening after edits/reversals (a bill or occurrence that a ledger edit reopens should say why).
  4. Remaining single-link writers: bill pay in `hooks/useDomainCrudHandlers.ts`, warrant tax terms, the orphan-link check in `utils/dataRemediation.ts`, server `alertRules`. Read `billLinkIds` instead of `linkedTransactionId` alone.
  5. Preview in the full review queue (`components/ReviewQueue.tsx`), after the A&T branch is merged.
  6. Preserve archived expired/waived/withheld tax terms; distinguish explicit manual resolution (not started).
- P2-04..P2-07 TODO.
- Carried to the Phase 2 gate: phone and dark-mode screenshots of the new controls, and the Postgres Playwright run. Carried from Phase 1: P1-01 rate metadata and same-day worst-case order; P1-02 missing-FX coverage; P5-03 safe-to-spend unification.

**Rules that bit during this work.**
- Saves merge: `saveBillPayment` uses `upsertEntity` (`{...item, ...data}`) and `saveTransaction` uses `planTransactionChanges` (`{...original, ...data}`). A field you clear must be sent as an explicit `undefined` (`explicitBillLinks`, `restoreOf` in `utils/manualMatch.ts`), or it silently comes back.
- `buildOccurrences` starts at `nextDueDate`, so a past settled occurrence leaves every list (known "Paid filter empty" limit). A series must move on only when `coversOccurrence` says the payments cover it.
- `validateExplicitTransactionLink` decides which transactions the engine accepts as a payment; candidate lists must use the same rules.
- Do not mark an unexecuted test as passed. Use synthetic data only: dev IndexedDB may hold the owner's real data, and the backup export file must never be read or committed.

**How to check.** `npm run lint` (tsc, must print no `error TS`); `npm test` (node:test, last run 918 tests, 908 pass, 0 fail, 10 todo; the todos are expected and tagged with their phase); one file: `npx tsx --test tests/unit/planning3Reconciliation.test.ts` (16/16). Planning tests: `tests/unit/planning3*.test.ts`. Browser: `CRYSTAL_MOCK_API=1 PORT=5185 npm run dev`, then open http://localhost:5185 and use demo mode. `npm run build` before each commit (in this worktree it does not bump the version). Conventional Commits, one slice per commit, roadmap log updated in the same commit.

### Phase 2 — P2-03 slice 9 (2026-12-09)

- **P2-03 IN PROGRESS.** Handoff item 1 is implemented in Pending matches. Each bank-payment suggestion shows the ledger description, account, date and native amount alongside the planned item. The same evidence appears in bulk confirmation, including bill suggestions beyond the former eight-row limit.
- Each preview runs the existing approval planner in memory, then uses `projectionImpact` to show the change in lowest and closing cash over 12 months for the default forecast accounts. Figures show each match individually. The full review queue remains a separate handoff item.
- Changed files are `components/PendingMatchesModal.tsx`, `hooks/useSyncedBillMatcher.ts` and `tests/unit/planning3Reconciliation.test.ts`. Schema and data migration requirements are unchanged.
- The new partial-payment test failed before implementation and passed afterward. It verifies a €40 payment against €100 improves closing cash by €40 and leaves input records intact. Reconciliation tests passed 17/17. `npm run lint` and `npm run build` passed. `npm test` finished with 919 tests, 909 pass, 0 fail and 10 expected todos.
- Playwright tested the mock server on port 5185 in isolated demo contexts. At 1440, 768 and 390 px in light and dark, a synthetic €95 payment against a €100 bill showed closing cash of €900 → €995. Bulk confirmation showed the ledger description and preview. Cancel preserved the suggestion. No screenshots were retained for this slice.

### Phase 2 — P2-03 slice 10 (2026-12-09)

- **P2-03 IN PROGRESS.** The user declined shared-payment allocation in the UI. The existing allocation rules were left in place. Continued with reopening explanations.
- The event sheet now explains when a stored bill reopens because a linked payment was deleted, reversed, or covers less than it used to. Bill reconciliation records an optional display reason only when coverage falls. Full settlement and manual unlink clear it. Existing status, payment links, booked records and allocation calculations retain their semantics.
- Changed files are `types.ts`, `utils/forecastModel.ts`, `utils/manualMatch.ts`, `utils/eventDetail.ts`, `components/EventDetailSheet.tsx` and `tests/unit/planning3Reconciliation.test.ts`. The optional field is stored in the existing bill record and needs no migration. Historic reopenings without a recorded reason, recurring schedules and warrant terms are outside the coverage of this slice.
- The new test failed before implementation. Reconciliation tests passed 18/18 with deletion, reversal, reduced coverage and restored coverage exercised. `npm run lint` and `npm run build` passed. `npm test` finished with 920 tests, 910 pass, 0 fail and 10 expected todos.
- Playwright on the mock server at port 5185 used fresh synthetic demo contexts. At 1440 px in light mode, editing a booked payment from €100 to €40 reopened the bill. Calendar showed Part paid, €60 expected, €40 already paid and the reason. The same part-paid sheet was verified from a synthetic fixture at 1440, 768 and 390 px in light and dark. Deletion and reversal were covered by the unit test. No screenshots were retained.

### Phase 2 — P2-04 slice 1 (2026-12-09)

- **P2-04 IN PROGRESS.** Calendar has a Commitments tab. It shows open dated obligations grouped by expected-date age and opens the common event sheet. Older recurring exposure shows the earliest unresolved occurrence per series in the older group. This avoids presenting months of possible missed renewals as debt. Older occurrences use the same recurrence and reconciliation engine. The register does not feed the cash forecast (D-10).
- Changed files are `utils/scheduleModel.ts`, `pages/Schedule.tsx` and `tests/unit/planning3Calendar.test.ts`. No schema change or migration. The existing Calendar horizon limits upcoming entries. Unknown-date exposure and additional source adapters remain open.
- The new test failed before implementation. Calendar tests passed 11/11. Lint and build passed. `npm test` finished with 921 tests, 911 pass, 0 fail and 10 expected todos.
- Playwright on port 5185 used fresh synthetic demo contexts. At 1440, 768 and 390 px in light and dark, the older group showed one Rent row, an age of 92 days and an older tax bill. The tax event sheet opened with Adjust in forecast available. No screenshots were retained.

### Phase 2 — P2-04 slice 2 (2026-12-09)

- **P2-04 IN PROGRESS.** Calendar Archive can filter terminal bills by description, merchant, status, date, currency and account. Restore remains available on matching records. Search does not change records.
- Changed files are `utils/scheduleModel.ts`, `pages/Schedule.tsx` and `tests/unit/planning3Calendar.test.ts`. No migration.
- The Archive search regression failed before implementation. Calendar tests passed 12/12. Lint and build passed. `npm test` finished with 922 tests, 912 pass, 0 fail and 10 expected todos.
- Playwright on port 5185 used fresh synthetic demo contexts. At 1440, 768 and 390 px in light and dark, a combined account and status search returned the withheld bill with Restore available. A query with no results showed the empty state, and clearing the search restored the list. No screenshots were retained.
- Interim PostgreSQL planning check on the commitments register build ran 42 browser cases. 28 passed, 6 skipped and 8 failed. The failures were in recurring bill creation, one-time bill creation, subscription creation and opening Alerts. The trace showed stale Name and Alerts selectors. Follow-up fixes and reruns are in progress.

### Phase 2 — P2-02 slice 6 (2026-12-09)

- **P2-02 IN PROGRESS.** A recurring charge on a card account now opens the common event sheet whenever it has a matching upcoming forecast occurrence. The sheet shows the effective occurrence and source values, and opens Adjust in forecast. Selection uses the existing account projection. Rows with no occurrence in the next year remain informational.
- Changed files are `components/accounts/CreditCardLayout.tsx`, `utils/eventDetail.ts`, `tests/unit/planning3EventDetail.test.ts` and `tests/e2e/chunk-d-planning/planning.spec.ts`. No migration.
- The regression test failed before implementation. Event detail tests passed 6/6. Lint and build passed. `npm test` finished with 923 tests, 913 pass, 0 fail and 10 expected todos.
- Playwright on port 5185 used fresh synthetic demo contexts. At 1440, 768 and 390 px in light and dark, a card row opened the shared sheet with €100 from the source and €125.75 expected. Adjust in forecast opened the editor. No screenshots were retained.
- Corrected stale Playwright form and Alerts selectors and explicitly selected a suggested category. The eight failing cases passed on rerun against the throwaway PostgreSQL stack. The complete planning browser suite then finished with 36 pass and 6 skips. This was an interim check, not the final Phase 2 gate.

### Phase 2 — P2-07 slice 1 (2026-12-09)

- **P2-07 IN PROGRESS.** Implemented the D-08 read path with explicit user approval for legacy records. A tax term with recorded currency keeps it under reporting-currency changes. A legacy term displays the tax account's currency with Unverified currency in the event sheet, register, and archive. Where the account is unavailable, the reporting currency is an unverified fallback. The numeric amounts and existing term records are preserved.
- Changed files are `types.ts`, `utils/forecastModel.ts`, `server/src/alertRules.ts`, `components/EventDetailSheet.tsx`, `pages/Schedule.tsx` and `tests/unit/planning3Baseline.test.ts`. No backfill. The warrant editor still needs controls for recording and confirming native currency.
- The PLN-24 regression failed on the previous behavior and now passes. Lint and build passed. `npm test` finished with 923 tests, 914 pass, 0 fail and 9 expected todos.
- Playwright on port 5185 used fresh synthetic demo contexts. At 1440, 768 and 390 px in light and dark, under USD reporting the legacy term showed £600 remaining and Unverified currency. The recorded EUR term showed €1,000 in its own currency. No screenshots were retained.

### Phase 2 — P2-06 slice 1 (2026-12-09)

- **P2-06 IN PROGRESS.** User approved using Forecast's selected-account projection for the Calendar cash-flow chart and heatmap. Both include future booked rows and active goal events in scope. Internal transfers stay separate from external outflows. Upcoming inflows lists projected cash arrival dates over 30 days and opens the corresponding Calendar day.
- Changed files are `utils/forecastModel.ts`, `pages/Schedule.tsx`, `components/DayBars.tsx` and `tests/unit/planning3CashChart.test.ts`. No record writes or migration.
- The new regression failed before implementation. Calendar and chart tests passed 13/13. Lint and build passed. `npm test` finished with 924 tests, 915 pass, 0 fail and 9 expected todos.
- Playwright on port 5185 used fresh synthetic demo contexts. At 1440, 768 and 390 px in light and dark, the heatmap opened and a €125 booked inflow selected its day. The €9,999 inflow in an out-of-scope account was absent. The isolated PostgreSQL Calendar and mortgage subset returned 12 passed and 2 skipped. No screenshots were retained for this slice.

### Phase 2 — P2-05 slice 1 (2026-12-09)

- **P2-05 IN PROGRESS.** The existing recurring and one-time income editor supports explicit income labels and a conditional flag. The common event sheet shows those details. Forecast's opt-in What-if switch excludes only scheduled income explicitly marked conditional. Booked Ledger income and conventional forecast defaults keep their existing treatment.
- Changed files are `types.ts`, `utils/scheduleModel.ts`, `utils/eventDetail.ts`, `utils/forecastModel.ts`, `components/ScheduledIncomeFields.tsx`, `components/RecurringTransactionModal.tsx`, `components/EventDetailSheet.tsx`, `pages/Forecasting.tsx` and `tests/unit/planning3Income.test.ts`. Income details are optional and use existing schedule persistence. No backfill or migration.
- The round-trip and forecast regression failed before implementation. Focused tests passed 7/7. Lint and build passed. `npm test` finished with 925 tests, 916 pass, 0 fail and 9 expected todos.
- Playwright on port 5185 used fresh synthetic demo contexts. At 1440, 768 and 390 px in light and dark, Calendar showed Bonus and Conditional income. Keyboard activation of the What-if switch lowered the Forecast endpoint from €1,150.25 to €1,000.00. The fixture seeded the income kind and flag. Editing these fields in the browser was not part of this check. No screenshots were retained.

### Phase 2 — P2-05 slice 2 (2026-12-09)

- **P2-05 IN PROGRESS.** Calendar's Commitments register shows possible recurring income for review. A candidate needs three recent monthly booked payments in one account and native currency, with similar amounts and the same payer text. The card expands to its dated ledger evidence. Existing recurring income on the same account and payer is filtered. This view has no forecast or save path.
- Changed files are `utils/incomePatterns.ts`, `pages/Schedule.tsx` and `tests/unit/planning3IncomePatterns.test.ts`. No migration. Other cadences, income type inference, and effective-dated income edits remain open.
- The evidence test failed before implementation. Focused test, lint and build passed. `npm test` finished with 926 tests, 917 pass, 0 fail and 9 expected todos.
- Playwright on port 5185 used fresh synthetic demo contexts. At 1440, 768 and 390 px in light and dark, a €1,200–€1,215 monthly pattern opened to three booked rows. The commitment list was empty. No screenshots were retained.

### Phase 2 — P2-04 slice 3 (2026-12-09)

- **P2-04 IN PROGRESS.** Existing open payables without a usable date appear in the register under No expected date. The display uses the recorded unpaid amount in native currency and omits age. It leaves the forecast engine and date fields untouched. A valid expected-date override keeps a bill in the dated view.
- Changed files are `utils/scheduleModel.ts`, `pages/Schedule.tsx` and `tests/unit/planning3Calendar.test.ts`. No migration. Additional source adapters and longer-dated commitments remain open.
- The regression failed before implementation. Calendar tests passed 13/13. Lint and build passed. `npm test` finished with 927 tests, 918 pass, 0 fail and 9 expected todos.
- Playwright on port 5185 used fresh synthetic demo contexts. At 1440, 768 and 390 px in light and dark, a recorded €200 payable with €50 already paid appeared once, with €150 exposure and no expected date or age. No screenshots were retained.

### Phase 2 — P2-03 slice 11 (2026-12-09)

- **P2-03 IN PROGRESS.** The user explicitly approved formal support for Waived warrant-tax terms and explicit Restore. The original amount and currency stay visible in Archive. A waiver stays terminal until the user restores it. This extends the existing terminal status handling and adds Waived to the grant editor. No migration.
- Changed files are `types.ts`, `utils/forecastModel.ts`, `utils/scheduleModel.ts`, `components/InvestmentModal.tsx`, `pages/Schedule.tsx` and `tests/unit/planning3TaxArchive.test.ts`.
- The archive regression failed before implementation. Focused test, lint and build passed. `npm test` finished with 928 tests, 919 pass, 0 fail and 9 expected todos.
- Playwright on port 5185 used fresh synthetic demo contexts. At 1440, 768 and 390 px in light and dark, Waived appeared in Archive and Restore returned the term to Commitments. Phone verification caught a clipped badge and passed after the archive row was allowed to wrap.

### Phase 2 — P2-06 slice 2 (2026-12-10)

- **P2-06 IN PROGRESS.** A payment can opt out of forecast rescheduling suggestions with Keep date fixed in suggestions. The shared event sheet shows the setting and still offers manual adjustments. The setting does not change any projected amount or date.
- Changed files are `types.ts`, `utils/scheduleModel.ts`, `utils/forecastModel.ts`, `components/RecurringTransactionModal.tsx`, `components/EventDetailSheet.tsx` and `tests/unit/planning3FixedDate.test.ts`. The setting is optional. No migration.
- The round-trip and forecast suggestion regression failed before implementation. Focused test, lint and build passed. `npm test` finished with 929 tests, 920 pass, 0 fail and 9 expected todos.
- Playwright in fresh demo contexts on port 5185 verified the fixed-date badge and manual adjustment at 1440, 768 and 390 px in light and dark. Clearing the setting in Edit bill and saving removed the badge.

### Phase 2 — P2-07 slice 2 (2026-12-10)

- **P2-07 IN PROGRESS.** The grant editor uses the term's recorded currency, or the selected funding account's currency for new terms. Existing unverified instalments offer explicit confirmation of the account currency. The save preserves original nominal amounts, paid amounts and recorded currencies. No backfill or migration. The existing grant-level tax-total validation still compares entered numbers and needs a separate design for totals across currencies.
- Changed files are `components/InvestmentModal.tsx`, `utils/forecastModel.ts` and `tests/unit/planning3TaxCurrency.test.ts`.
- The new regression failed before implementation. Focused test, lint and build passed. `npm test` finished with 930 tests, 921 pass, 0 fail and 9 expected todos.
- Playwright on port 5185 verified the edit at 1440, 768 and 390 px in light and dark. Confirm GBP and Save changes preserved £600 remaining and removed the unverified flag from the Calendar sheet.

### Phase 2 — P2-02 slice 7 (2026-12-10)

- **P2-02 IN PROGRESS.** The Calendar editor now previews the projected low and closing cash while drafting a whole-series or future-only edit. The preview uses the same validated draft as Save and the same projection as the Calendar day panel. Existing single-occurrence previews still work. The series split retains its existing behavior.
- Changed files are `components/RecurringTransactionModal.tsx`, `pages/Schedule.tsx`, `utils/forecastModel.ts` and `tests/unit/planning3SeriesPreview.test.ts`. No migration.
- The future-series test failed before implementation. Focused test, lint and build passed. `npm test` finished with 931 tests, 922 pass, 0 fail and 9 expected todos.
- Playwright on port 5185 verified the future-only editor at 1440, 768 and 390 px in light and dark. Changing the synthetic draft amount from €100 to €125.50 moved the displayed low and close from −€300.00 to −€631.50. The preview was checked before Save.

### Phase 2 — P2-03 slice 12 (2026-12-10)

- **P2-03 IN PROGRESS.** Diagnostics and low-balance alerts now read later bill payment links as well as the first one. Bill details report missing links. Diagnostics send multi-link cases to manual review to preserve valid evidence. Alerts consume each distinct linked payment within the existing allocation budget.
- Changed files are `components/EventDetailSheet.tsx`, `utils/eventDetail.ts`, `utils/dataRemediation.ts`, `server/src/alertRules.ts`, `tests/unit/planning3MissingLinks.test.ts` and `tests/unit/planning3AlertLinks.test.ts`. No schema change or migration.
- Both regressions failed before implementation. Focused tests, lint, frontend build and server build passed. `npm test` finished with 933 tests, 924 pass, 0 fail and 9 expected todos.
- Playwright on port 5185 verified the Calendar sheet at 1440, 768 and 390 px in light and dark. A bill with a missing second link showed €40 paid, €60 outstanding and a missing-link warning. With two valid payments and a repeated ID it showed €60 paid, €40 outstanding, and exactly two ledger rows. The server alert arithmetic was checked by unit test.

### Phase 2 — P2-02 slice 8 (2026-12-10)

- **P2-02 IN PROGRESS.** Calendar and Forecast can open a goal cash movement in the event sheet. It shows the native amount, projected date, account legs and total cash change for the selected scope. Forecast retains the existing edit-goal action. The sheet uses the existing goal events. Canonical goal scheduling and the Goals-page entry point still need work.
- Changed files are `components/EventDetailSheet.tsx`, `components/ForecastDayPanel.tsx`, `pages/Forecasting.tsx`, `pages/Schedule.tsx`, `utils/eventDetail.ts` and `tests/unit/planning3GoalEventDetail.test.ts`. No migration.
- The new regression failed before implementation. Focused test, lint and build passed. `npm test` finished with 934 tests, 925 pass, 0 fail and 9 expected todos.
- Playwright on port 5185 verified the Calendar goal sheet at 1440, 768 and 390 px in light and dark. A planned €50 transfer showed the two account legs and €0 aggregate cash change. The Forecast entry point was not covered by this focused browser check.
- The latest isolated PostgreSQL Planning suite returned 35 passed, 6 skipped, and one desktop Forecast page-load timeout. The timed-out case passed on an isolated rerun. This was an interim verification run with Phase 2 still open.

### Phase 2 — P2-02 slice 9 (2026-12-10)

- **P2-02 IN PROGRESS.** Goal cards and the Goals table can open the first movement of the selected goal from the shared forecast, using default forecast accounts and a one-year horizon. The shared event sheet retains Edit goal. The goal recurrence model was not changed. Per-occurrence goal editing still depends on P4-02's canonical schedule.
- Changed files are `pages/Goals.tsx`, `components/GoalCard.tsx`, `components/GoalTable.tsx`, `utils/forecastModel.ts` and `tests/unit/planning3GoalEntry.test.ts`. No migration.
- The event selection regression failed before implementation. Focused test, lint and build passed. `npm test` finished with 935 tests, 926 pass, 0 fail and 9 expected todos.
- Playwright on port 5185 verified the goal-card action with fresh synthetic data at 1440, 768 and 390 px in light and dark. The planned €50 transfer showed both accounts and €0 aggregate change. The table action was not exercised in this check. A temporary isolated Vite cache resolved 504 dependency responses in the worktree and was removed from repo configuration.

### Phase 2 — P2-04 slice 4 (2026-12-10)

- **P2-04 IN PROGRESS.** The commitments register searches across all rows and renders 25 per age group initially. Show more reveals the next 25. Search and incremental display also cover undated bills. The existing recurrence lookback still bounds which occurrences are available.
- Changed files are `pages/Schedule.tsx`, `utils/scheduleModel.ts`, `tests/unit/planning3CommitmentSearch.test.ts` and two synthetic screenshots under `docs/screenshots/planning-3-0/phase2/`. No migration.
- The focused regression failed before implementation and passed afterward. Lint and build passed. `npm test` finished with 936 tests, 927 pass, 0 fail and 9 expected todos.
- Playwright on port 5185 verified 25 then 50 visible rows and located the 59th synthetic bill through search at 1440, 768 and 390 px in light and dark. Captured `commitments-1440-light.png` and `commitments-390-dark.png`.
- Across seven synthetic runs, register generation took a median of 12.9 ms for 2,400 rows and 116.6 ms for 24,000 rows. These measurements cover generation only.

### Phase 2 — Interim PostgreSQL regression (2026-12-10)

- In a fresh disposable PostgreSQL environment, `playwright test chunk-d-planning` finished with 36 passes and 6 skips. This confirms the interim branch baseline. The Phase 2 completion gate remains open.

### Phase 2 — P2-07 issued invoice account slice (2026-12-10)

- **P2-07 IN PROGRESS.** The user approved automatic inclusion of eligible issued invoices. The editor now lets users assign or clear the receiving account for a sent or overdue outgoing invoice. Eligible choices are open checking or savings accounts in the invoice currency. Existing account references are preserved unless the user changes them. The account field already exists and requires no migration.
- Changed files are `components/InvoiceModal.tsx`, `utils/invoicesModel.ts` and `tests/unit/planning3InvoiceAccount.test.ts`. The control sends explicit undefined when clearing the account.
- The focused eligibility regression failed before implementation. Playwright on port 5185 verified at 1440, 768 and 390 px in light and dark that the same-currency checking account could be selected, saved, reopened and cleared. Closed, credit card and foreign-currency accounts were absent from the picker.
- The shared forecast adapter still needs due-date validation, linked payments and reversals, stable invoice occurrence identity, and forecast-only overrides. This slice changes the invoice editor only. Trip budgets and drafts remain outside the forecast.
- The focused regression, `npm run lint` and `npm run build` passed. `npm test` finished with 937 tests, 928 pass, 0 fail and 9 expected todos.

### Phase 2 — P2-07 shared issued invoice forecast (2026-12-10)

- **P2-07 IN PROGRESS.** A sent or overdue outgoing invoice with a positive total, valid due date, and an open same-currency checking or savings account contributes its outstanding receivable to the shared occurrence engine. Calendar, Forecast, Home, Accounts, Goals, Ask Crystal's projection and the pending-match preview pass the invoice feed to that engine. Older unpaid dated invoices remain visible in the commitments register under its existing age rules.
- Deducts valid linked same-currency ledger amounts and ignores pending, reversed, combined and restated split entries. Confirmed future receipts are counted once in projected cash. Explicit existing bill and recurring payment links retain their allocation. Legacy invoice links are accepted only when they identify a single invoice. Unlinked actuals are not guessed from descriptions.
- Invoice overrides reuse the revision-aware recurrence override storage under a stable invoice key. A forecast amount override applies to the expected total before linked receipts. The user can adjust amount, date and account, resolve without posting, suppress, restore, or reset without editing the invoice or Ledger. No migration.
- Changed files are `utils/scheduleModel.ts`, `utils/forecastModel.ts`, `utils/eventDetail.ts`, forecast callers in Calendar, Forecast, Home, Accounts, Goals, Ask Crystal and Pending matches, the shared event, adjustment and archive components, and `tests/unit/planning3InvoiceForecast.test.ts`.
- The new regression failed before implementation. The focused run passed with partial payment, reversal, stable exclusion after a due-date edit, draft exclusion and a confirmed future receipt that appears once in cash flow.
- Open: custom invoice settlement controls still use the existing invoice and Ledger workflows. Invoice installment terms, undated receivables, trip commitments and server-side alert parity need separate coverage. Review of legacy cross-linked obligations remains manual.
- `npm run lint` and `npm run build` passed. `npm test` finished with 938 tests, 929 pass, 0 fail and 9 expected todos.
- Playwright on port 5185 verified the €100.25 remainder, exclusion from Commitments and restoration from Archive at 1440, 768 and 390 px in light and dark. A separate 1440 px light run confirmed the exclusion survived a reload after the demo save debounce and could then be restored. An initial reload before the debounce completed did not retain the change. The browser check used Calendar only.

### Phase 2 — P2-04 / P2-07 invoice installments and undated exposure (2026-12-10)

- **P2-04 and P2-07 IN PROGRESS.** A valid recorded installment schedule divides an issued invoice into stable forecast occurrences. Explicit installment links allocate first, with remaining invoice-level receipts allocated by due date and then term ID. Open terms cannot consume more linked ledger value than the invoice received. Unlinked manual paid and partial status remain recorded source information. Reversed links reopen the uncovered term. No migration.
- A balance without a date or eligible account appears in Commitments as receivable exposure. The existing forecast-only editor can supply both. An incomplete installment schedule leaves the residual undated. An invalid or over-total schedule leaves the full uncovered amount undated for review. Existing whole-invoice forecast overrides stay in force until reset.
- Changed files are `utils/invoicesModel.ts`, `utils/scheduleModel.ts`, `pages/Schedule.tsx`, `components/EventDetailSheet.tsx`, `components/RecurringOverrideModal.tsx` and `tests/unit/planning3InvoiceForecast.test.ts`.
- The new regression failed before implementation. Focused tests passed. Lint and production build passed. Playwright on port 5185 verified at 1440, 768 and 390 px in light and dark that the register showed €40 and €54.75 dated amounts and €25 undated exposure. Setting an expected date moved the €25 into the dated register.
- `npm test` finished with 939 tests, 930 pass, 0 fail and 9 expected todos. Standalone checks completed.

### Phase 2 — P2-07 invoice installment authoring (2026-12-10)

- **P2-07 IN PROGRESS.** The invoice editor can add, edit and remove unlinked pending installments on outgoing drafts and issued invoices. Each installment has a name, decimal amount and optional due date. Issuing the invoice makes eligible dated terms forecastable. Unchanged terms retain their exact record; linked and settled terms remain read-only in this editor.
- Changed files are `components/InvoiceModal.tsx`, `utils/invoicesModel.ts` and `tests/unit/planning3InvoiceInstallments.test.ts`. Uses the existing payment terms field, no migration.
- Confirmed the validation regression failed before implementation. Playwright on port 5185 verified at 1440, 768 and 390 px in light and dark that the editor preserved the linked installment, rejected an installment above the invoice total, and saved a €40.25 undated installment that appeared in Commitments.
- `npm run lint`, `npm run build` and `npm test` passed. The test summary was 940 tests, 931 pass, 0 fail and 9 expected todos.

### Phase 2 — P2-07 explicit trip payments (2026-12-10)

- **P2-07 IN PROGRESS.** A user can plan a payment from a detected trip by entering a positive amount, due date and funding account. This saves one existing one-time payment linked to the trip. The same record appears in Trips and Commitments, and uses the existing Calendar and Forecast engine. Trip detection, itinerary pins and spending reports do not create forecast movements.
- Changed files are `types.ts`, `pages/Trips.tsx`, `components/RecurringTransactionModal.tsx`, `utils/scheduleModel.ts`, `utils/eventDetail.ts` and `tests/unit/planning3TripCommitments.test.ts`. The optional trip link needs no migration. If trip detection changes its grouping ID, the payment remains in Planning under its own ID.
- The focused regression failed before implementation. Focused check, lint, build and `npm test` passed. The test summary was 941 tests, 932 pass, 0 fail and 9 expected todos.
- Playwright on port 5185 verified an explicitly scheduled €20.50 appeared in Trips and Commitments at 1440, 768 and 390 px in light and dark. Phone checks completed on a rerun with the picker sheet and editor scoped separately.

### Phase 2 — P2-03 partial bill quick posting (2026-12-10)

- **P2-03 IN PROGRESS.** A partial bill alert shows the recorded remainder. Quick posting checks live linked ledger coverage, books the uncovered same-currency payment, and preserves earlier payment links and the original due date. Closed obligations and unresolved evidence stay available through Calendar review. Existing transactions are not rewritten.
- Changed files are `App.tsx`, `hooks/useBillNotifications.ts`, `hooks/useDomainCrudHandlers.ts`, `utils/manualMatch.ts` and `tests/unit/planning3QuickBillPayment.test.ts`. No migration.
- The focused regression failed before implementation. Playwright on port 5185 verified at 1440, 768 and 390 px in light and dark that the alert showed €60 due after a €40 payment, posted exactly one €60 transaction, and retained the earlier link and due date in the synthetic snapshot.
- Focused check, lint, build and `npm test` passed. The test summary was 942 tests, 933 pass, 0 fail and 9 expected todos.

### Phase 2 — P2-03 warrant payment links (2026-12-10)

- **P2-03 IN PROGRESS.** A warrant tax term can retain additional linked payments. Calendar can match and unlink existing booked payments for those terms. The forecast, ledger reconciliation and server alerts read all saved links. Removing a linked payment reopens only the uncovered amount and records the reason.
- Changed files are `types.ts`, `utils/forecastModel.ts`, `pages/Schedule.tsx`, `hooks/useDomainCrudHandlers.ts`, `server/src/alertRules.ts` and `tests/unit/planning3WarrantLinks.test.ts`. Additional links and the reopening reason are optional fields. No backfill or migration.
- The focused regression failed before implementation, then verified that removing the second payment left €40 covered and recorded the deletion. Playwright on port 5185 verified at 1440, 768 and 390 px in light and dark that matching the second booked payment settled the synthetic term, stored both links and created no transaction.
- Lint, frontend build, server build and `npm test` passed. The test summary was 943 tests, 934 pass, 0 fail and 9 expected todos.
- The separate PostgreSQL Planning suite was interrupted by the disposable backend's default registration limit. It reported 9 pass, 1 skip and 32 fail. The failures were fixture registration failures, so this run is not Phase 2 gate evidence.

### Phase 2 — Interim PostgreSQL regression after warrant reconciliation (2026-12-10)

- Re-ran `playwright test chunk-d-planning` after raising only the disposable backend's fixture registration limit. It finished with 36 passes and 6 skips. The full Phase 2 completion gate remains open.
- A separate Playwright run against disposable PostgreSQL gave a synthetic unscheduled invoice balance an expected date. A fresh authenticated browser session loaded the saved date. Reset restored the undated exposure, and the invoice due date and empty ledger were preserved.

### Phase 2 — P2-04 distant commitments (2026-12-10)

- **P2-04 IN PROGRESS.** Dated one-time payments and issued receivables remain visible in Commitments beyond the active forecast horizon. A valid explicit override may bring a distant due date into the forecast. Undated bills remain outside all forecast overdue policies until a valid expected date exists.
- Changed files are `utils/scheduleModel.ts` and `tests/unit/planning3DistantCommitments.test.ts`. No migration. The recurring expansion limit is unchanged.
- The focused distant-date regression failed before implementation. Playwright on port 5185 verified at 1440, 768 and 390 px in light and dark that the register listed a bill and invoice five years out and search found the distant invoice.
- Focused checks, lint, build and `npm test` passed. The test summary was 945 tests, 936 pass, 0 fail and 9 expected todos.

### Phase 2 — P2-04 undated payable controls (2026-12-10)

- **P2-04 IN PROGRESS.** The undated payables list opens the existing forecast-only adjustment editor. Assigning an expected date moves the remaining balance into dated commitments. The contractual date and existing ledger entries are preserved. Undated exclusions and resolutions show in Archive.
- Changed files are `utils/scheduleModel.ts`, `pages/Schedule.tsx`, `components/RecurringOverrideModal.tsx`, `components/ForecastChangesList.tsx` and `tests/unit/planning3UndatedPayables.test.ts`. No migration.
- The focused regression failed before implementation. Playwright on port 5185 verified at 1440, 768 and 390 px in light and dark that the existing €150 remainder could be dated, the underlying bill still had no due date, and no transaction was created.
- Focused check, lint, build and `npm test` passed. The test summary was 946 tests, 937 pass, 0 fail and 9 expected todos.

### Phase 2 — P2-06 configurable business closures (2026-12-10)

- **P2-06 IN PROGRESS.** A series can store its own explicit closed dates. The selected before/after rule considers those dates alongside weekends. Calendar and Forecast show the original contractual due date and the separate expected movement. Overrides keep their original keys and supersede the expected date. Notifications and server alerts use the same closure rule for opted-in series.
- Changed files are `types.ts`, `utils.ts`, `utils/scheduleModel.ts`, `utils/forecastModel.ts`, `components/RecurringTransactionModal.tsx`, `components/RecurringOverrideModal.tsx`, `hooks/useBillNotifications.ts`, `server/src/businessDays.ts`, `server/src/alertRules.ts` and `tests/unit/planning3BusinessDays.test.ts`. The optional field needs no migration.
- The focused occurrence regression failed before implementation. Focused checks covered the stable contractual key, override precedence and server alert date. Playwright on port 5185 verified at 1440, 768 and 390 px in light and dark that the editor saved the closure, moved the expected date, and kept the original due date and empty ledger.
- Captured and inspected `docs/screenshots/planning-3-0/phase2/closed-date-1440-light.png` and `closed-date-390-dark.png`.
- Lint, frontend build, server build and `npm test` passed. The test summary was 948 tests, 939 pass, 0 fail and 9 expected todos.

### Phase 2 — P2-05 recurring income cadence evidence (2026-12-10)

- **P2-05 IN PROGRESS.** Calendar recognizes weekly, fortnightly and monthly evidence using three recent booked payments from the same payer, native account and currency. The review shows cadence and the booked range. Invoice and installment receipts, including legacy links, are excluded from routine income evidence. The review creates no forecast movement.
- Changed files are `utils/incomePatterns.ts`, `pages/Schedule.tsx` and `tests/unit/planning3IncomeCadence.test.ts`. No migration. The cadence windows are advisory.
- The focused regression failed before implementation. Focused checks, lint, build and `npm test` passed. The test summary was 949 tests, 940 pass, 0 fail and 9 expected todos.
- Playwright on port 5185 verified at 1440, 768 and 390 px in light and dark that the weekly and fortnightly evidence each showed three booked rows, legacy invoice receipts were excluded, and the commitments register stayed empty.
- The separate PostgreSQL W34 suite verified existing invoice and quote workflows across desktop and phone with 8 passes.

### Phase 2 — P2-02 invoice source navigation (2026-12-10)

- **P2-02 IN PROGRESS.** The shared forecast detail opens the exact source invoice by ID. The navigation uses the existing editor and performs no save. Changed files are `components/EventDetailSheet.tsx`, `pages/Invoices.tsx`, `utils/eventDetail.ts` and `tests/unit/planning3InvoiceSource.test.ts`. No migration.
- The focused regression failed before implementation. Playwright on port 5185 verified at 1440, 768 and 390 px in light and dark that the right invoice opened when a second invoice shared its number. The tested ID contained characters requiring URL encoding.
- **A49 verified for dated invoices.** A separate mock browser run at the same six sizes and themes showed a 95-day-old synthetic invoice with €75 unresolved after a linked €25 receipt. The register labeled it for review outside the default lookback.
- Explicit matching and unlinking of existing booked receipts to individual invoice installments is awaiting user approval. Automatic review blocked the proposed write because it changes how existing receipts allocate to obligations. That proposal was not applied.
- The focused financial core and override suites passed 32 tests. A separate synthetic smoke check verified a closed card and closed loan with ledger-backed full settlement generated no duplicate projected payments. The latest W34 PostgreSQL suite passed all 8 invoice and quote tests.

- Focused check, lint, build and `npm test` passed. The test summary was 950 tests, 941 pass, 0 fail and 9 expected todos.

### Phase 2 — Interim gate status (2026-12-10)

- P2-01 remains complete. P2-02 through P2-07 remain in progress. The interim Planning PostgreSQL suite, the separate invoice persistence workflow, and the synthetic viewport and theme checks above are recorded individually.
- Reconciliation work still includes the full review queue integration after Accounts & Transactions lands and additional coverage for recurring reopening evidence. Multi-obligation allocation editing remains omitted by the user's decision.
- Further work includes comparing recurrence edit scopes, preserving overrides across regenerated or split series, canonical goal occurrence controls, the private scoped calendar feed, invoice parity in server alerts, and warrant grant validation when terms have different currencies. Account closure by itself has not been used as evidence of settlement.

### Phase 2 — P2-03 invoice installment receipt matching (2026-12-10)

- **P2-03 IN PROGRESS.** The user explicitly approved matching and unlinking booked receipts to individual invoice installments while preserving the original ledger amounts, dates and accounts. Calendar's installment details now offer the actions using invoice term links only. The shared forecast applies explicitly linked receipts to their term before allocating invoice-level receipts, and invoice ledger status reads all term links.
- Candidate receipts must be booked, in the same currency and account, and available for matching. Receipts already attached to another obligation stay unavailable. Undo operates on the affected term and checks for changes or a newly claimed receipt before restoring it. Invoice-level receipts retain their existing association and allocation path.
- Changed files are `components/InvoiceModal.tsx`, `pages/Schedule.tsx`, `utils/incomePatterns.ts`, `utils/invoicesModel.ts`, `utils/manualMatch.ts`, `utils/scheduleModel.ts` and `tests/unit/planning3InvoiceTermMatching.test.ts`. No migration.
- The focused regression failed before implementation. Playwright on port 5185 verified at 1440, 768 and 390 px in light and dark that matching a €35 receipt changed the installment's remaining amount from €60 to €25, and unlinking restored €60. The two ledger rows kept their original amounts, dates and accounts after both actions.
- Desktop browser Undo restored the matched remainder with the ledger fields preserved. The final lint and build passed. `npm test` finished with 951 tests, 942 pass, 0 fail and 9 expected todos.

### Phase 2 — P2-03 protect invoice receipts from duplicate suggestions (2026-12-10)

- **P2-03 IN PROGRESS.** The bank-sync bill matcher excludes receipts already attached to an invoice or installment. Approval rechecks receipt ownership against the current data. This protects existing allocations without changing invoice or Ledger records.
- Changed files are `contexts/ReviewContext.tsx`, `hooks/useSyncedBillMatcher.ts` and `tests/unit/planning3Reconciliation.test.ts`. No migration.
- The focused regression failed before implementation. Playwright on port 5185 verified at 1440, 768 and 390 px in light and dark that the control receipt appeared and both invoice-claimed receipts were absent from Pending matches.
- Lint, build and `npm test` passed. The test summary was 952 tests, 943 pass, 0 fail and 9 expected todos.

### Phase 1 — P1-01 same-day liquidity (2026-12-10)

- **P1-01 IN PROGRESS.** Forecast checks the combined cash balance if same-day outflows precede inflows. It displays the potential shortfall separately from closing cash. Internal transfers with both legs in scope are neutral. Event order and the Ledger are preserved. Per-event rate provenance and pending coverage are still open.
- Changed files are `utils/forecastModel.ts`, `pages/Forecasting.tsx` and `tests/unit/planning3IntradayLow.test.ts`. No migration.
- The focused regression failed before implementation, then verified €70 closing cash and a possible €30 deficit. Playwright on port 5185 verified the warning with synthetic data at 1440, 768 and 390 px in light and dark.

- Lint, build and `npm test` passed. The test summary was 953 tests, 944 pass, 0 fail and 9 expected todos.

### Phase 2 — P2-05 completion check (2026-12-10)

- **P2-05 DONE.** Explicit scheduled income uses the shared one-time and recurring adapters and the existing forecast overrides for timing changes. Income categories and conditional status are user-controlled. The conservative comparison excludes tagged conditional income. Recent weekly, fortnightly and monthly evidence is advisory and excludes linked invoice receipts. Existing unit evidence is in `planning3Income.test.ts`, `planning3IncomePatterns.test.ts`, and `planning3IncomeCadence.test.ts`, with synthetic viewport and theme evidence recorded above.

### Phase 1 — P1-02 Forecast FX coverage (2026-12-10)

- **P1-02 IN PROGRESS.** Coverage checks now identify missing reporting-currency rates when cross-currency totals need them. Forecast uses the saved conversion-rate inputs and identifies rate gaps for the selected accounts and movements. When coverage is incomplete, Forecast withholds buffer recommendations. Conversion arithmetic and existing financial records are preserved.
- Changed files are `utils.ts`, `App.tsx`, `pages/Forecasting.tsx`, `tests/unit/currencies.test.ts` and `tests/unit/planning3FxCoverage.test.ts`. No migration.
- The focused regression failed before implementation. Playwright on port 5185 verified at 1440, 768 and 390 px in light and dark that an EUR fixture using XOF reporting listed the missing reporting rate and withheld positive buffer guidance.
- Focused checks, lint, build and `npm test` passed. The test summary was 954 tests, 945 pass, 0 fail and 9 expected todos.

### Phase 1 — P1-07 live forecast scope (2026-12-10)

- **P1-07 IN PROGRESS.** Calendar and Forecast follow changing open accounts while their scope is still at its default. An explicit empty selection stays empty. Closed accounts leave either scope. Ask Crystal uses the same open-primary or open-liquid default. Calendar uses the saved conversion-rate inputs and recalculates when they change.
- Changed files are `pages/Forecasting.tsx`, `pages/Schedule.tsx`, `utils/forecastModel.ts`, `utils/assistantTools.ts`, `tests/unit/planning3LiveScope.test.ts` and `tests/unit/assistantTools.test.ts`. No migration.
- Both focused regressions failed before implementation. Playwright on port 5185 verified at 1440, 768 and 390 px in light and dark that Calendar and Forecast selected the open default, excluded a closed primary, and preserved an explicit empty scope. Ask Crystal scope was checked by its deterministic tool test.
- Lint, build and `npm test` passed. The test summary was 956 tests, 947 pass, 0 fail and 9 expected todos.

### Phase 1 — P1-02 Ask Crystal FX coverage (2026-12-10)

- **P1-02 IN PROGRESS.** Ask Crystal's forecast and purchase checks use the same FX coverage check as Forecast. If a necessary rate is missing, the purchase check reports the missing input before calculating a verdict. The forecast tool reports incomplete coverage. Existing financial records are preserved.
- Changed files are `utils/forecastModel.ts`, `utils/assistantTools.ts`, `pages/Forecasting.tsx` and `tests/unit/planning3AskFx.test.ts`. No migration.
- The focused regression reproduced a passing affordability verdict while an unconverted negative balance was omitted. It passed after the change. Playwright on port 5185 used fresh synthetic mock sign-ins and the built-in scripted model. At 1440, 768 and 390 px in light and dark, Ask Crystal identified the missing XOF rate and withheld the verdict.
- Final lint and build passed. `npm test` finished with 957 tests, 948 pass, 0 fail and 9 expected todos.

### Phase 2 — P2-02 trip source navigation (2026-12-10)

- **P2-02 IN PROGRESS.** A projected trip payment opens its linked trip. When that trip is unavailable in the current Trips view, the page displays an unavailable state. This changes navigation only.
- Changed files are `components/EventDetailSheet.tsx`, `pages/Trips.tsx`, `utils/eventDetail.ts` and `tests/unit/planning3TripSource.test.ts`. No migration.
- The focused test failed before implementation. Playwright on port 5185 opened the linked older Lille trip, with a newer Paris trip also present, at 1440, 768 and 390 px in light and dark.
- Lint, build and `npm test` passed. The test summary was 958 tests, 949 pass, 0 fail and 9 expected todos.

### Phase 1 — P1-02 unavailable funding accounts (2026-12-10)

- **P1-02 IN PROGRESS.** The shared projection reports unavailable account references among eligible scheduled commitments. A known account outside the selected scope remains a valid reference. Forecast and Ask Crystal withhold recommendations when commitments have unavailable accounts. Projected arithmetic and financial records are preserved. This check covers scheduled occurrences.
- Changed files are `utils/forecastModel.ts`, `utils/assistantTools.ts`, `pages/Forecasting.tsx` and `tests/unit/planning3MissingAccountCoverage.test.ts`. No migration.
- The focused regression failed before implementation. At 1440, 768 and 390 px in light and dark, Playwright showed the unavailable-account warning and verified that positive buffer guidance was withheld.
- Lint, build and `npm test` passed. The test summary was 959 tests, 950 pass, 0 fail and 9 expected todos.

### Phase 1 — P1-07 Home forecast rate updates (2026-12-10)

- **P1-07 IN PROGRESS.** Home's shared forecast uses the supplied exchange-rate snapshot. The widget recomputes when those preferences change. Its account selection and financial records are preserved. Cross-device refresh evidence remains open.
- Changed files are `utils/dashboardModel.ts`, `pages/Dashboard.tsx` and `tests/unit/planning3HomeRates.test.ts`. No migration.
- The focused regression reproduced use of the fallback rate. Playwright on port 5185 verified the Home widget showed €25 and €75 after loading the two synthetic rate snapshots at 1440, 768 and 390 px in light and dark.
- Lint, build and `npm test` passed. The test summary was 960 tests, 951 pass, 0 fail and 9 expected todos.

### Phase 2 — P2-04 completion and A49 (2026-12-10)

- **P2-04 DONE.** Commitments shows unresolved dated obligations and undated payable and receivable exposure. The register keeps older recurring exposure to one unresolved occurrence per series within recorded recurrence history, consistent with D-10. Existing archive search, explicit schedule adjustments and applicable restoration are covered by the earlier slices.
- Updated `tests/unit/planning3Baseline.test.ts` so PLN-14 and A49 exercise Commitments and default forecast cash together. The old assertion applied the forecast lookback to the register acceptance case. The verified regression checks one old recurring exposure and a 95-day-old invoice with €75 unresolved, with both outside default forecast cash. This completion slice changes test and roadmap only.
- Playwright on port 5185 reconfirmed the €75 invoice exposure at 1440, 768 and 390 px in light and dark. Lint, build and `npm test` passed. The test summary was 960 tests, 952 pass, 0 fail and 8 expected todos.

### Phase 1 — P1-01 pending bank evidence (2026-12-10)

- **P1-01 IN PROGRESS.** The shared forecast returns scoped pending authorizations as a separate evidence layer. Forecast lists the native amount, date and account. A pending row linked to an open commitment leaves the commitment projected and has zero effect on opening and closing cash. The overlay excludes reversed rows and split duplicates.
- Changed files are `utils/forecastModel.ts`, `pages/Forecasting.tsx` and `tests/unit/planning3PendingOverlay.test.ts`. No migration.
- The focused regression failed before implementation. At 1440, 768 and 390 px in light and dark, Playwright opened the €30 authorization alongside its open €30 commitment. Local screenshots are in `/tmp/crystal-pending-overlay/`.
- Lint, build and `npm test` passed. The test summary was 961 tests, 953 pass, 0 fail and 8 expected todos.

### Phase 1 — P1-01 forecast event FX basis and completion (2026-12-10)

- **P1-01 DONE.** Shared events from the standard forecast converter record the reporting rate for each converted currency. A missing rate is explicit. For booked transfers the basis comes from the included account legs. Calendar and Forecast show rate evidence in the shared event detail. Legacy injected converters can omit metadata. These changes join the earlier source normalization, separate pending evidence and same-day low-point work.
- Changed files are `utils/scheduleModel.ts`, `utils/forecastModel.ts`, `components/EventDetailSheet.tsx`, `pages/Forecasting.tsx`, `pages/Schedule.tsx` and `tests/unit/planning3EventRates.test.ts`. No migration.
- The focused regression failed before implementation. At 1440, 768 and 390 px in light and dark, Playwright checked Calendar detail for a 0.75 USD-to-EUR rate and a separate missing XOF rate. Local screenshots are in `/tmp/crystal-event-rates/`.
- Lint, build and `npm test` passed. The test summary was 962 tests, 954 pass, 0 fail and 8 expected todos.

### Phase 1 — P1-02 Home forecast coverage (2026-12-10)

- **P1-02 IN PROGRESS.** Home's upcoming cash widget shows the shared FX and missing-account coverage findings. It withholds longer-horizon low-balance guidance while coverage is incomplete. The currently computable chart remains visible with the coverage warning.
- Changed files are `utils/dashboardModel.ts`, `pages/Dashboard.tsx`, `components/CashHorizonWidget.tsx` and `tests/unit/planning3HomeCoverage.test.ts`. No migration.
- The focused regression failed before implementation. At 1440, 768 and 390 px in light and dark, Playwright verified the missing XOF warning and absence of longer-horizon guidance.
- Lint, build and `npm test` passed. The test summary was 963 tests, 955 pass, 0 fail and 8 expected todos.

### Phase 1 — P1-02 account liquidity coverage (2026-12-10)

- **P1-02 IN PROGRESS.** A cash account's 30-day forecast identifies missing rates for in-scope movements. Its overview withholds Safe to Spend while coverage is incomplete. Booked balance and projected arithmetic are preserved. The broader cash, credit and reserve bridge still needs verification.
- Changed files are `utils/accountDetailModel.ts`, `components/accounts/useAccountPage.ts`, `components/accounts/CashLayouts.tsx` and `tests/unit/planning3AccountFx.test.ts`. No migration.
- The focused regression failed before implementation. At 1440, 768 and 390 px in light and dark, Playwright verified that account detail named the missing XOF rate and withheld Safe to Spend.
- Lint, build and `npm test` passed. The test summary was 964 tests, 956 pass, 0 fail and 8 expected todos.

### Phase 2 — P2-03 recurring reversal evidence (2026-12-10)

- **P2-03 IN PROGRESS.** A still-open recurring occurrence explains when an explicitly linked booked payment was reversed. The evidence uses the original occurrence date. It leaves settlement calculations and persisted records alone. Deleted receipts and historical occurrences outside the retained range still need evidence.
- Changed files are `utils/scheduleModel.ts`, `utils/eventDetail.ts` and `tests/unit/planning3RecurringReversal.test.ts`. No migration.
- The focused regression failed before implementation. At 1440, 768 and 390 px in light and dark, Playwright showed the reversal explanation and the €40 remaining payment.
- Lint, build and `npm test` passed. The test summary was 965 tests, 957 pass, 0 fail and 8 expected todos.

### Phase 1 — P1-07 two-browser stale save verification (2026-12-10)

- A disposable PostgreSQL browser check confirmed a stale desktop save received HTTP 409, fetched the latest data and retried successfully. The desktop register refreshed the remote source from €50 to €71. A second browser at 390 px showed the saved €11.25 forecast override, with its €10 underlying source and empty Ledger preserved.
- The current refresh path runs on save conflict or reload. A view left open with no interaction can still display the older revision, so **P1-07 remains IN PROGRESS**.

### Phase 1 — P1-07 foreground revision refresh (2026-12-10)

- **P1-07 DONE.** Authenticated clients check the persisted revision on focus or return to a visible tab. An updated snapshot invalidates forecast inputs through the existing load path. Dirty or locked clients and demo sessions skip the refresh. A change to the revision or a local edit during the request prevents the response from replacing local data.
- Changed files are `App.tsx`, `hooks/useFinancialPersistence.ts`, `utils/persistenceSync.ts` and `tests/unit/planning3FocusRefresh.test.ts`. No migration or polling.
- In disposable PostgreSQL browser checks, a clean foreground client showed the remote €71 amount without a write after the account order was initialized. A local €11.25 forecast override saved during a deliberately held refresh survived the stale-save rebase and the browser showed the second remote amount of €72. An earlier fixture with no account order exercised the app's existing account-order initialization save.
- The focused guard test failed before implementation. At 1440, 768 and 390 px in light and dark, synthetic demo focus preserved the forecast without an API data request.
- Lint, build and `npm test` passed. The test summary was 966 tests, 958 pass, 0 fail and 8 expected todos.

### Phase 1 — P1-02 unassigned cash guidance (2026-12-10)

- **P1-02 IN PROGRESS.** A scheduled movement without an account remains in the aggregate bridge. Forecast and Home identify the missing assignment and withhold buffer or longer-horizon guidance. Ask Crystal withholds affordability when an unassigned movement affects the projection. Booked Ledger and aggregate arithmetic are preserved.
- Changed files are `utils/forecastModel.ts`, `utils/assistantTools.ts`, `utils/dashboardModel.ts`, `components/CashHorizonWidget.tsx`, `pages/Forecasting.tsx` and `tests/unit/planning3UnassignedCoverage.test.ts`. No migration.
- The focused regression reproduced an affordability verdict backed by an unassigned bonus. Playwright initially used the unavailable-account warning as its selector. After correcting that assertion, all six synthetic Forecast checks passed at 1440, 768 and 390 px in light and dark.
- Lint, build and `npm test` passed. The test summary was 967 tests, 959 pass, 0 fail and 8 expected todos.

### Phase 2 — P2-07 warrant-tax currency subtotals (2026-12-10)

- **P2-07 IN PROGRESS.** The user approved native subtotals and comparison only within a verified common currency. The grant editor totals verified terms by denomination, counts terms with an unverified currency, and validates a short or excess schedule only when it can compare to the grant amount. New fixed taxes can record an optional verified currency. Existing terms and recorded tax amounts stay intact on unrelated edits. No backfill or conversion.
- Changed files are `types.ts`, `utils/forecastModel.ts`, `components/InvestmentModal.tsx` and `tests/unit/planning3TaxSubtotals.test.ts`. Warrant records accept the additive optional field.
- The focused regression failed before implementation. At 1440, 768 and 390 px in light and dark, synthetic Playwright verified EUR and GBP subtotals, counted an unverified legacy term, saved and reopened the grant, and observed that a verified EUR-only shortage still blocked save. The legacy fixture also preserved a recorded €100 tax amount without an original tax input.
- Lint and build passed on the final code. `npm test` finished with 968 tests, 960 pass, 0 fail and 8 expected todos.

### Phase 2 — P2-07 low-balance alert overrides (2026-12-10)

- **P2-07 IN PROGRESS.** The server's existing low-balance evaluator honors saved suppression, skip, manual resolution, date, amount and funding-account overrides for one-time payments and recurring series. The forecast override remains separate from the source record. No migration. Invoice cash parity in server alerts is still open.
- Changed files are `server/src/alertRules.ts` and `tests/unit/planning3AlertOverrides.test.ts`. The focused regression reproduced a low-balance warning for a suppressed payment and then verified agreement with Forecast.
- Playwright on port 5185 verified the corresponding Calendar register at 1440, 768 and 390 px in light and dark. The active control was present and both overridden payments were absent. This browser check did not run server notification delivery.
- Lint, frontend build, backend build and `npm test` passed. The test summary was 969 tests, 961 pass, 0 fail and 8 expected todos. The focused case and backend compile also passed after limiting recurrence scans to the affected accounts.

### Phase 2 — P2-02 future booked Ledger evidence (2026-12-10)

- **P2-02 IN PROGRESS.** A future booked Forecast movement records its exact Ledger row IDs. The Forecast day panel can open the existing Ledger detail in read-only mode. Grouped transfers retain both source row IDs. Ledger data is preserved.
- Changed files are `utils/forecastModel.ts`, `pages/Forecasting.tsx`, `components/ForecastDayPanel.tsx`, `components/ForecastList.tsx`, `components/ui/Overlays.tsx` and `tests/unit/planning3LedgerEvidence.test.ts`. Hidden-header dialogs receive the passed accessible title. No migration.
- The focused regression failed before implementation. At 1440, 768 and 390 px in light and dark, Playwright opened the €40 future receipt and verified the detail exposed neither edit nor delete actions. The final lint, build and `npm test` passed. The test summary was 970 tests, 962 pass, 0 fail and 8 expected todos.
- Separate disposable PostgreSQL browser verification of `chunk-d-planning/planning3.spec.ts` passed all four mortgage adjustment, restore, reset and forecast-panel cases on desktop and phone. Two opt-in screenshot cases were skipped in that run.

### Phase 1 — P1-02 mixed-account cash scope (2026-12-10)

- **P1-02 IN PROGRESS.** Mixed account selections retain their balance projection. Forecast and Home identify when that selection includes investments, debt or other non-cash accounts and withhold cash-buffer guidance. Ask Crystal keeps the mixed forecast available and withholds an affordability verdict. The All cash control selects checking, savings and physical cash accounts. The default saved selection is preserved. The reserve and credited-interest bridge still needs work.
- Changed files are `utils/forecastModel.ts`, `utils/assistantTools.ts`, `utils/dashboardModel.ts`, `components/CashHorizonWidget.tsx`, `pages/Forecasting.tsx` and `tests/unit/planning3NonCashScope.test.ts`. No migration.
- The focused regression reproduced an affordability verdict including an investment balance. At 1440, 768 and 390 px in light and dark, synthetic Playwright verified that Forecast withheld cash guidance for a mixed selection and restored it after All cash.
- Lint, build and `npm test` passed. The test summary was 971 tests, 963 pass, 0 fail and 8 expected todos.
- The opt-in PostgreSQL screenshot test passed and captured 18 images at 375, 768 and 1440 px in both themes under `/tmp/crystal-planning-final-pg-screenshots/`.

### Phase 2 — P2-07 invoice receipt ownership in alerts (2026-12-10)

- **P2-07 IN PROGRESS.** A booked receipt already claimed by an invoice or an installment stays outside ordinary server alert matching, consistent with Forecast. Existing explicit bill or series links retain priority. The booked receipt still belongs to the Ledger. This does not yet add future invoice receivables to server alert cash projections.
- Changed files are `server/src/alertRules.ts` and `tests/unit/planning3AlertInvoiceClaims.test.ts`. No migration.
- The focused regression reproduced a false low-balance alert caused by reusing an installment receipt to close a separate scheduled inflow. In synthetic Calendar Playwright checks at 1440, 768 and 390 px in light and dark, the invoice installment was settled and the separate €50 scheduled inflow stayed open. No server notifications were sent in the browser run.
- Lint, frontend build, backend build and `npm test` passed. The test summary was 972 tests, 964 pass, 0 fail and 8 expected todos.

### Phase 1 and 2 — Current open items (2026-12-10)

- P1-01, P1-07, P2-04 and P2-05 were verified and marked done during the continuation. P1-02 remains open for reserve accounting and credited-interest bridge work.
- P2-02 remains open for the canonical goal schedule and fuller edit-scope review. P2-03 still needs the full reconciliation queue integration with Accounts & Transactions and reopening evidence when a recurring receipt disappears.
- P2-06 still needs recurring override lineage across date or cadence changes and the optional private calendar feed. The recurrence remapping decision is pending.
- P2-07 still needs full server-side issued-invoice cash parity, including installment and reversal checks.

### Phase 2 — P2-06 confirmed Calendar override remaps (2026-12-10)

- **P2-06 IN PROGRESS.** The user approved previewing and confirming each remap. Calendar's This one and later flow proposes successor dates by occurrence order. Each original override requires an explicit choice before the split saves. Unconfirmed remaps stay on the original series only. Manual resolutions and amounts with a changed denomination stay with the original. Existing payments and Ledger records are preserved.
- Changed files are `pages/Schedule.tsx`, `utils/scheduleModel.ts` and `tests/unit/planning3OverrideRemap.test.ts`. No migration. Other edit paths still need the same review, including Forecast moves. The optional private feed remains open.
- The focused regression failed before implementation. At 1440, 768 and 390 px in light and dark, synthetic Playwright verified a monthly-to-weekly change offered shifted dates, required both decisions and carried only the confirmed suppression. The disposable PostgreSQL browser check confirmed both originals, one successor suppression and an empty Ledger in persisted data. Screenshots are under `/tmp/crystal-remap-preview/`.
- Lint, build and `npm test` passed. The test summary was 973 tests, 965 pass, 0 fail and 8 expected todos.

### Phase 2 — P2-06 shared recurring override review (2026-12-10)

- **P2-06 IN PROGRESS.** Calendar, Forecast and Subscriptions share one per-override review. It applies to future splits, whole-series cadence edits, Forecast date moves and resume paths when override keys change. Amount-only edits and resumes on the original schedule keep the existing keys. In-place moves transfer only confirmed overrides and never overwrite an occupied key. Split edits retain the original records and copy only confirmed overrides. Currency changes with existing future amount overrides use a future-series edit to preserve the original denomination.
- Whole-series moves now shift an implicit monthly or yearly anchor as well as the next date. Undo still restores an implicit anchor when no override review is required. No migration. The optional private calendar feed remains open.
- Changed files are `hooks/useSeriesOverrideReview.tsx`, `pages/Forecasting.tsx`, `pages/Schedule.tsx`, `pages/Subscriptions.tsx`, `utils/scheduleModel.ts` and `tests/unit/planning3SharedOverrideRemap.test.ts`.
- Both focused regressions failed before implementation. Forty-eight synthetic Playwright checks passed across 1440, 768 and 390 px in light and dark. They exercised Calendar and Forecast future and whole-series forms, both Forecast move scopes, subscription editing and resume. Disposable PostgreSQL checks verified Cancel, confirmed in-place suppression remapping, and Undo of an implicit anchor. The Ledger remained empty. Screenshots are under `/tmp/crystal-shared-remap/`.
- Lint, build and `npm test` passed. The test summary was 975 tests, 967 pass, 0 fail and 8 expected todos.

### Phase 2 — P2-06 private calendar feed (2026-12-11)

- **P2-06 DONE.** Calendar can publish a private subscription URL for its selected accounts. The canonical forecast supplies up to 365 days. The feed exposes at most one generic date marker per day. Future Ledger rows, unassigned movements, amounts, names and identifiers stay outside the published payload. The user publishes updates explicitly to the same URL or revokes the link. Creating a new link after revocation gives a new credential. Calendar clients may retain their downloaded copies.
- Existing general-purpose API tokens were reviewed. Calendar uses a distinct lookup that stores only a hash and serves only its read-only ICS representation. Management requires the owner session. Responses disable caching. The bundled reverse proxy suppresses feed logs. The additive table is created idempotently and drops the feed when its owner is deleted. No financial record migration.
- Changed files are `components/CalendarFeedDialog.tsx`, `pages/Schedule.tsx`, `utils/calendarFeed.ts`, `server/src/calendarFeed.ts`, `server/src/calendarFeedFormat.ts`, `server/src/database.ts`, `server/src/index.ts`, `nginx.conf` and `tests/unit/planning3CalendarFeed.test.ts`.
- The focused regression failed before implementation. At 1440, 768 and 390 px in light and dark on disposable PostgreSQL, Playwright created the URL, verified the scoped date and minimal response, and revoked it. Desktop also verified republishing retained the URL, management did not redisplay the credential, and the calendar credential could not use the Planning API. Demo mode on port 5185 showed the sign-in requirement.
- Lint, frontend build, backend build and `npm test` passed. The test summary was 976 tests, 968 pass, 0 fail and 8 expected todos. The nginx config was reviewed locally. There was no nginx binary in the test environment.

### Phase 2 — P2-02 recurrence scope previews (2026-12-11)

- **P2-02 IN PROGRESS.** Calendar and Forecast show which existing movements are in each edit scope before the user enters a change. Future scope follows original occurrence dates, including when a movement was deferred. Forecast's series editor now shows the same live low and closing balance preview as Calendar. Both previews show the draft schedule before optional successor overrides are reviewed. Per-occurrence goal editing still depends on P4-02.
- Changed files are `components/EditRecurrenceModal.tsx`, `pages/Forecasting.tsx`, `pages/Schedule.tsx`, `utils/forecastModel.ts` and `tests/unit/planning3ScopePreview.test.ts`. No migration.
- The focused regression failed before implementation. Twelve demo Playwright cases checked the scope choices and live effect of a €52.25 draft on both pages at 1440, 768 and 390 px in light and dark. Lint, build and `npm test` passed. The test summary was 977 tests, 969 pass, 0 fail and 8 expected todos.

### Phase 2 — P2-03 recurring receipt deletion evidence (2026-12-11)

- **P2-03 IN PROGRESS.** A deleted, explicitly linked booked recurring receipt leaves evidence keyed by the original occurrence date. An existing open occurrence explains the deletion. Undo restores the original receipt and hides the evidence. A future-series split does not copy historical receipt evidence to the successor. This records evidence without regenerating older occurrences or changing the payment allocation policy. The full Accounts & Transactions review queue integration remains open.
- Changed files are `types.ts`, `utils/recurringEvidence.ts`, `hooks/useDomainCrudHandlers.ts`, `utils/scheduleModel.ts` and `tests/unit/planning3RecurringDeletion.test.ts`. Additive optional metadata, no backfill.
- The focused regression failed before implementation. At 1440, 768 and 390 px in light and dark, synthetic Playwright held the Ledger delete control, saw the deletion explanation and €40 open in Calendar, then used Undo to restore the prior partial settlement. Initial pointer automation was intermittent; the accessible keyboard hold passed at all six combinations.
- Lint, build and `npm test` passed. The test summary was 978 tests, 970 pass, 0 fail and 8 expected todos.

### Phase 2 — P2-07 issued invoice cash in low-balance alerts (2026-12-11)

- **P2-07 IN PROGRESS.** The server's existing low-balance evaluator uses the same invoice schedule and ledger reversal helpers as Planning. Eligible dated issued installments contribute their uncovered amount in the receiving account's currency. Explicit term links take precedence over invoice-level receipts, and reversed receipts reopen exposed cash. The evaluator honors forecast-only suppressions and deferrals. No migration or ledger writes.
- Changed files are `server/src/alertRules.ts`, `server/src/invoiceSchedule.ts`, `server/src/ledgerReversals.ts`, `utils/balanceEngine.ts`, `utils/invoicesModel.ts`, `utils/scheduleModel.ts` and `tests/unit/planning3InvoiceAlerts.test.ts`. Cross-source receipt ownership involving direct loan or card allocations still needs parity verification.
- The focused regression failed before implementation. At 1440, 768 and 390 px in light and dark, Playwright checked the installment cash after a partial receipt and after its reversal on the mock server and on disposable PostgreSQL. The PostgreSQL cases also checked the active alerts API. Lint, frontend build, backend build and `npm test` passed. The test runner reported 979 tests, 971 pass, 0 fail and 8 expected todos.

### Phase 2 — P2-07 debt and invoice receipt ownership (2026-12-11)

- **P2-07 DONE.** Server low-balance alerts reserve direct booked loan and card settlements before allocating invoice receipts, consistent with the shared Planning schedule. The server records ownership during its existing debt allocation pass. A receipt linked to an invoice still settles that invoice when it belongs to ordinary cash and no higher-priority source owns it. Transfer exclusions and existing loan and statement amounts remain intact. No migration or ledger writes.
- Changed files are `server/src/alertRules.ts` and `tests/unit/planning3InvoiceAlerts.test.ts`. The focused regression reproduced a false low-balance alert before the fix and passed afterward. Lint, frontend build, backend build and `npm test` passed (980 tests, 972 pass, 0 fail, 8 expected todos).
- Playwright verified the uncovered invoice amount for an ordinary receipt, a direct card payment and a direct loan payment in mock demo mode on port 5185 and against disposable PostgreSQL at 1440, 768 and 390 px in light and dark. The PostgreSQL cases also checked the alert API. An earlier PostgreSQL run through the dev middleware did not reach Commitments. The production preview run passed all six cases.

### Phase 2 — P2-02 Calendar goal source navigation (2026-12-11)

- **Goal source navigation DONE. P2-02 IN PROGRESS.** Calendar's shared goal movement sheet opens the exact source goal in the existing Goals editor. Forecast and Goals keep their existing local edit actions. This navigation does not save a record. Per-occurrence goal editing still depends on P4-02's canonical schedule and stable occurrence identity.
- Changed files are `components/EventDetailSheet.tsx`, `pages/Goals.tsx`, `utils/eventDetail.ts` and `tests/unit/planning3GoalSource.test.ts`. No migration.
- The focused regression failed before implementation. At 1440, 768 and 390 px in light and dark on the demo server, Playwright checked that the Calendar movement opened the correct Goals editor for an ID containing spaces and punctuation, then cancelled the editor. Lint, build and the combined `npm test` run passed (983 tests, 975 pass, 0 fail, 8 expected todos).

### Phase 2 — P2-03 full Review Queue approval preview (2026-12-11)

- **Full Review Queue preview DONE. P2-03 IN PROGRESS.** The Planning branch's full queue reuses Pending matches for a single bill, an explicit selection, and likely matches. Each bill shows booked Ledger evidence and individual forecast impact before Approval. Cancel leaves the selection and ledger intact. Approval rechecks the previewed suggestions and offers Undo. The mobile checkbox now has its own touch target, leaving visible space for the adjacent detail button.
- Changed files are `components/PendingMatchesModal.tsx`, `components/ReviewQueue.tsx`, `utils/reviewApproval.ts` and `tests/unit/planning3ReviewApproval.test.ts`. No migration or changes to payment-allocation rules.
- The focused regression failed before implementation. At 1440, 768 and 390 px in light and dark on the demo server, Playwright checked selected and individual preview evidence, Cancel, likely approval and Undo. The first mobile run uncovered the zero-width row button; the final run passed all six combinations after the checkbox correction. Lint and build passed. An earlier concurrent test run found the in-progress receipt evidence regression before its implementation. The subsequent combined `npm test` run passed (983 tests, 975 pass, 0 fail, 8 expected todos).

### Phase 2 — P2-03 recurring receipt reductions and reconciliation closeout (2026-12-11)

- **P2-03 DONE for the approved scope.** An existing recurring occurrence explains when a booked linked receipt is edited down. Evidence uses the booked receipt ID and original occurrence date. Restoring the original amount clears the explanation from the sheet. Existing partial amounts, date handling and allocation policies are unchanged. Historical occurrences outside the retained range are not regenerated. The requested scope keeps existing bounded allocations and excludes the separately declined multi-obligation split-payment editor.
- Changed files are `hooks/useDomainCrudHandlers.ts`, `utils/recurringEvidence.ts`, `utils/scheduleModel.ts`, `utils/eventDetail.ts`, `types.ts` and `tests/unit/planning3RecurringDeletion.test.ts`. Additive optional recurring metadata, no backfill or migration. No transfer or Ledger write is triggered by displaying evidence.
- The focused regression failed before implementation, then verified €14.45 reopening and restoration from a €40 receipt reduced to €25.55. Playwright verified the decimal edit, the remaining €14.45 and its explanation at 1440, 768 and 390 px in light and dark on the demo server. Lint and build passed. The combined `npm test` run passed (983 tests, 975 pass, 0 fail, 8 expected todos).

### P4-02 canonical schedule and P2-02 goal occurrence editing (2026-12-11)

- **Canonical dated schedule and occurrence IDs DONE. P2-02 DONE. P4-02 IN PROGRESS.** Dated goal movements share one scheduler and eligibility rule across Forecast, Calendar, and monthly targets in Goals. Weekly and biweekly schedules keep the recorded start weekday and interval. Annual schedules keep the start month and clamp short months. Inactive, disabled or completed ancestors exclude descendant movements. Exact dated monthly totals replace averages in the targets table. Average contribution guidance stays separate. Legacy schedules without a recorded anchor retain their existing rules.
- A recurring contribution uses the goal and original cadence date as its identity. A one-time target keeps its identity when its source date is edited. Unresolved overdue targets keep their original dates outside the cash walk until the user supplies an expected date. Goal occurrences use the existing versioned override store, with effective amount, funding account, expected date, skip, suppression, manual resolution and reset. Calendar's Archive can restore a suppressed goal occurrence while retaining its other edits.
- The source goal and ledger are preserved. No migration or backfill. P4-02 still needs explicit booked-contribution linking, reconciliation of manual progress against that evidence, and historical recurring coverage based on verified settlements.
- Changed files are `utils/goalSchedule.ts`, `utils/forecastModel.ts`, `utils/goalsModel.ts`, `utils/scheduleModel.ts`, `components/EventDetailSheet.tsx`, `components/RecurringOverrideModal.tsx`, `pages/Forecasting.tsx`, `pages/Goals.tsx`, `pages/Schedule.tsx`, `tests/unit/planning3GoalSchedule.test.ts`, `tests/unit/planning3Baseline.test.ts` and `tests/unit/forecastModel.test.ts`.
- The four activated P4-02 acceptance regressions and the new overdue identity regression failed before implementation. The decimal override regression also failed before implementation. The focused tests now cover exact five-week totals, disabled ancestors, date-edit identity, original versus effective values, and a deferred savings transfer that survives a day change with zero net cash impact.
- Synthetic Playwright at 1440, 768 and 390 px in light and dark on the mock demo server verified the shared editor from Calendar, Forecast and Goals; decimal editing and impact preview; suppression, archive restoration, and reset. A disposable PostgreSQL browser check deferred an overdue goal, changed its amount and funding account, and reopened it in a fresh session. The source date, source amount, source account and empty ledger were verified through the test account's data API. The first funding-account rerun used a replacement outside Calendar's default scope; the scoped rerun passed.
- Final `npm run lint`, `npm run build` and `npm test` passed. The test runner reported 986 tests, 982 pass, 0 fail and 4 expected todos.

### P4-02 booked goal contributions and reconciliation (2026-12-11)

- **P4-02 DONE.** Goals can link and unlink eligible booked Ledger receipts from the Contributions dialog in cards and the table. Links store the Ledger ID and the user-declared portion already included in manual progress. The original manual baseline stays intact. The reconciled total is unattributed manual progress plus the valid booked receipts. A reversal, deletion or incompatible change removes the affected booked contribution and leaves its evidence for review. Unlinking returns the attributed portion to manual progress. Historical receipt dates are retained without assigning them to unverified historical schedule slots.
- A transfer credits a savings goal once only when its two booked native-currency legs match the saved funding and receiving accounts. Pending and future receipts, cross-currency receipts, conflicting goal links, and receipts allocated to another obligation do not increase goal progress. Ledger records stay unchanged. Forecast, Calendar, Home and Goals consume reconciled progress. No backfill or migration. The additive goal link fields are validated by the existing data API.
- Changed files are `types.ts`, `server/src/schemas.ts`, `utils/goalContributions.ts`, `utils/scheduleModel.ts`, `utils/forecastModel.ts`, `utils/goalsModel.ts`, `utils/dashboardModel.ts`, `pages/Goals.tsx`, `pages/Dashboard.tsx`, `components/GoalContributionDialog.tsx`, `components/GoalCard.tsx`, `components/GoalTable.tsx`, `components/GoalScenarioModal.tsx` and `tests/unit/planning3GoalContributions.test.ts`.
- The focused regression was red before implementation. At 1440, 768 and 390 px in light and dark on the mock demo server, Playwright rejected excessive overlap, reconciled €100 manual plus a €60 receipt with €40 overlap to €120, checked €180 remaining in Calendar and restored €100 by unlinking. An additional desktop run added €15 manually, observed €165 remaining and checked that unlinking preserved the €115 manual baseline.
- Disposable PostgreSQL verified link and unlink persistence, inclusion toggles, retained baseline, receipt reversal and unchanged booked fields during linking and unlinking. The first pointer toggle check did not produce a save. The repeat using the switch's keyboard interaction verified both saved states.
- Final lint, frontend build, backend build and `npm test` passed. The test runner reported 990 tests, 986 pass, 0 fail and 4 expected todos.

### Phase 1 — P1-02 accounting bridge and credited-interest separation (2026-12-14)

- **P1-02 DONE.** Validated baseline from `6b91fa30` on `feat/planning-3-0-phase-3` (`npm run lint` pass; `npm test` 990 tests, 986 pass, 0 fail, 4 expected `todo`s for P4-06 and P5-04). Closed the remaining P1-02 accounting bridge gap (D-09, A45) in `utils/forecastModel.ts`: `ForecastDay` and `Projection` now separate `accruedInterest` (savings and pension APY accrual) from `marketValuation` (investment return), `Assumptions` adds opt-in `creditedInterestOnly`, and `accountingBridge` reports opening total, cash in/out/net, scheduled `creditedInterest`, accrued interest, market valuation, unassigned exposure, closing cash/total, `availableCredit`, `reservedCash`, and `discretionaryCash` while preserving `openingTotal + netCash + valuation === closingTotal`.
- Changed files: `utils/forecastModel.ts`, `tests/unit/planning3AccountingBridge.test.ts`, `docs/CRYSTAL_PLANNING_3_0_ROADMAP.md`. No migration.
- Tests: `npm run lint` pass; `npx tsx --test tests/unit/planning3AccountingBridge.test.ts tests/unit/planning3Baseline.test.ts tests/unit/forecastModel.test.ts` (51 tests, 47 pass, 0 fail, 4 expected todos).

### Phase 3 — P3-01 budget isolation and analytics accuracy (2026-12-14)

- **P3-01 DONE.** Hardened `utils/budgetModel.ts` so `budgetAccountIds` respects `includeInAnalytics !== false`, `spendByCategory` excludes pending, reversed (including reversal pairs), market-adjustment, transfer, balance-adjustment, split-parent, and `excludeFromBudget` rows while preserving split children, combined parents, and refund netting, and added `spendByCategoryAndAccount` with identical rules and `round2`/`safeAdd`/`safeSubtract` arithmetic. Updated `pages/Budgeting.tsx` and `components/QuickBudgetPreviewModal.tsx` to use `useLocalDate()`, added the explicit "Budgets do not affect cash-flow forecasts." analytics-only disclosure banner, and fixed `components/BudgetModal.tsx` to preserve an existing budget's currency on edit.
- Changed files: `utils/budgetModel.ts`, `pages/Budgeting.tsx`, `components/BudgetModal.tsx`, `components/QuickBudgetPreviewModal.tsx`, `tests/unit/planning3BudgetIsolation.test.ts`, `docs/CRYSTAL_PLANNING_3_0_ROADMAP.md`. No migration.
- Tests: `npm run lint` pass; `npx tsx --test tests/unit/budgetModel.test.ts tests/unit/planning3BudgetIsolation.test.ts` (14 tests, 14 pass, 0 fail). Covers A01, A02, A84, D-01, and multi-account/split/combined/card/refund accuracy.

### Phase 3 — P3-02 Budget 3.0 experience and annual planner (2026-12-14)

- **P3-02 DONE.** Extended `Budget` additively with optional `seasonalAmounts`, `classification` (`essential` | `discretionary`), and per-budget `rollover` in `types.ts` (no migration). Added `effectiveBudgetAmount`, `applyBudgetRollover`, `scheduledCategoryContext` (explicitly excluding transfers, card statement settlements, and loan transfers), `annualBudgetPlan`, and `simulateBudgetAdjustment` in `utils/budgetModel.ts`. Updated `components/BudgetModal.tsx`, `components/BudgetRow.tsx`, and `pages/Budgeting.tsx` with Monthly/Annual views, household account analytics filter, seasonal overrides, essential/discretionary summaries, fixed-vs-variable month-end pace, incomplete-history labels, and 12-month planned-vs-actual drilldown.
- Changed files: `types.ts`, `utils/budgetModel.ts`, `components/BudgetModal.tsx`, `components/BudgetRow.tsx`, `pages/Budgeting.tsx`, `tests/unit/planning3BudgetExperience.test.ts`, `docs/CRYSTAL_PLANNING_3_0_ROADMAP.md`. No migration.
- Tests: `npm run lint` pass; `npx tsx --test tests/unit/budgetModel.test.ts tests/unit/planning3BudgetIsolation.test.ts tests/unit/planning3BudgetExperience.test.ts` (17 tests, 17 pass, 0 fail).

### Phase 3 — P3-03 and P3-04 explicit spending allowances and optional consumption reconciliation (2026-12-14)
- **P3-03 (`SpendingAllowanceConfig` & Allowance Manager):** Extended `RecurringTransaction`, `RecurringTransactionOverride`, and `AppPreferences` (`types.ts`, `server/src/schemas.ts`) with first-class `spendingAllowance` metadata (single or multi-account percentage/fixed splits, flexible cadence, effective-dated/seasonal amounts, copy/pause/end/close-period actions) on top of the existing recurrence engine without auto-converting legacy recurring items. Added `utils/spendingAllowances.ts` (strict TS) and `components/SpendingAllowanceModal.tsx` + `components/SpendingAllowancePanel.tsx`, wired into `pages/Budgeting.tsx` (`Allowances` tab), `pages/Forecasting.tsx`, and `pages/Schedule.tsx`, plus exact monthly total vs monthly average helpers (`allowanceMonthlyTotals`) and `forecastModel.ts` multi-account leg splitting.
- **P3-04 (Optional consumption reconciliation):** Implemented `reconcileSpendingAllowances` (`utils/spendingAllowances.ts`) and wired it through `utils/scheduleModel.ts`, `utils/forecastModel.ts`, `utils/eventDetail.ts`, `utils/occurrenceOverrides.ts`, `utils/subscriptionsModel.ts`, `server/src/alertRules.ts`, `components/EventDetailSheet.tsx`, and `components/RecurringOverrideModal.tsx`. Default `manual` mode preserves explicit estimates and surfaces overlap warnings without silently subtracting; `auto` mode exclusively allocates eligible booked (and optional pending) spend with refund netting, card settlement exclusion, manual transaction exclusions (`excludedTransactionIds`), manual locks (`amountLocked`), and explicit period close/reopen (`closedPeriod`).
- Changed files: `types.ts`, `server/src/schemas.ts`, `server/src/alertRules.ts`, `tsconfig.strict.json`, `utils/spendingAllowances.ts`, `utils/occurrenceOverrides.ts`, `utils/scheduleModel.ts`, `utils/forecastModel.ts`, `utils/eventDetail.ts`, `utils/subscriptionsModel.ts`, `components/EventDetailSheet.tsx`, `components/RecurringOverrideModal.tsx`, `components/SpendingAllowanceModal.tsx`, `components/SpendingAllowancePanel.tsx`, `pages/Budgeting.tsx`, `pages/Forecasting.tsx`, `pages/Schedule.tsx`, `tests/unit/planning3SpendingAllowances.test.ts`, `tests/unit/planning3AllowanceReconciliation.test.ts`, `docs/CRYSTAL_PLANNING_3_0_ROADMAP.md`.
- Migration: none (additive optional fields only).
- Tests: `npm run lint` pass; `npx tsx --test tests/unit/planning3SpendingAllowances.test.ts tests/unit/planning3AllowanceReconciliation.test.ts tests/unit/scheduleModel.test.ts tests/unit/forecastModel.test.ts tests/unit/subscriptionsModel.test.ts server/src/alerts.test.ts` (86/86 unit tests + `alerts.test.ts` pass); `npx tsx server/src/schemas.test.ts` pass.

### Phase 3 — P3-05 historical spending intelligence (2026-12-14)
- Added `utils/spendingIntelligence.ts` (strict TS, added to `tsconfig.strict.json`) with `analyzeCategorySpending`, strictly causal no-lookahead `backtestWeeklyEstimate`, advisory `suggestSpendingAllowances`, and `forecastAllowanceCoverage` (A03, A87, PLN-01).
- Excluded fixed scheduled obligations (non-allowance `recurringTransactions` and linked `billsAndPayments`), pending/reversed rows, transfers, adjustments, and `excludeFromBudget` from variable historical averages, medians, trends, seasonal signals, and account breakdowns, while displaying excluded fixed counts and incomplete-history warnings (< 3 completed months).
- Wired "Weekly spending suggestions" (with uncertainty badges, evidence breakdown, **Review & create/update allowance** prefill into `SpendingAllowanceModal`, persisted **Dismiss**, and **Reset dismissed**) in `pages/Budgeting.tsx`, plus a non-intrusive allowance coverage notice in `pages/Forecasting.tsx` (`Buffer & health`) when active allowances are missing.
- Changed files: `tsconfig.strict.json`, `utils/spendingIntelligence.ts`, `components/SpendingAllowanceModal.tsx`, `pages/Budgeting.tsx`, `pages/Forecasting.tsx`, `tests/unit/planning3SpendingIntelligence.test.ts`, `docs/CRYSTAL_PLANNING_3_0_ROADMAP.md`. No migration.
- Tests: `npm run lint` pass; `npx tsx --test tests/unit/planning3SpendingIntelligence.test.ts tests/unit/planning3SpendingAllowances.test.ts` (10 tests, 10 pass, 0 fail).

### Phase 3 — P3-06 spending coverage preview, collision detection, and budget simulation (2026-12-14)
- Extended `utils/spendingAllowances.ts` (strict TS) with `buildSpendingCoveragePreview` (`week` | `month`, native-currency per-account rows splitting multi-account allowances and excluding allowances from `knownScheduled`, plus display-currency `byCategory` summary with refund netting and pending authorizations) and `detectAllowanceCollisions` (flagging duplicate allowances, ambiguous transaction ownership, manual overlaps, card-funded spending separation, £/€ FX mismatches, and manual override lock conflicts).
- Created `components/AllowanceReconciliationPreview.tsx` (`This week` | `This month`, `By account` | `By category`, collision & integrity callouts) and mounted it in `pages/Budgeting.tsx` (`Allowances` tab).
- Added interactive analytics-only **"Simulate budget change"** card in `pages/Budgeting.tsx` (`Monthly` view, powered by `simulateBudgetAdjustment`) showing hypothetical deltas and `Review allowance update` / `Review & create allowance` prefill triggers into `SpendingAllowanceModal` without changing saved budgets or Forecast (A84).
- Changed files: `utils/spendingAllowances.ts`, `components/AllowanceReconciliationPreview.tsx`, `pages/Budgeting.tsx`, `tests/unit/planning3SpendingPreview.test.ts`, `docs/CRYSTAL_PLANNING_3_0_ROADMAP.md`. No migration.
- Tests: `npm run lint` pass; `npx tsx --test tests/unit/planning3SpendingPreview.test.ts tests/unit/planning3SpendingAllowances.test.ts tests/unit/planning3AllowanceReconciliation.test.ts` (12 tests, 12 pass, 0 fail).

### Phase 3 — Verification gate and Playwright browser proof (2026-12-14)
- **Typecheck & unit suite:** `npm run lint` (`tsc --noEmit && tsc -p tsconfig.strict.json`) passed cleanly; full `npm test` ran 1,014 unit tests (1,010 pass, 0 fail, 4 pre-existing `todo`s for `PLN-12` and `PLN-18..20`, plus 0 `✕` across all standalone `*.test.ts` scripts including `utils.test.ts` and `server/src/*.test.ts`).
- **Production builds:** `npm run build` (`vite build`, 9,216 modules transformed; `git checkout -- package.json version.ts` restored the automatic version bump) and `cd server && npm run build` (`tsc`) both succeeded.
- **Playwright synthetic-backend browser verification (`CRYSTAL_MOCK_API=1 PORT=5186`):**
  - Desktop (`1440×900`), tablet (`768×1024`), and mobile (`390×844`) tested across light and dark themes with 0 console errors, 0 uncaught page errors, 0 `/api/*` failures, and 0 horizontal overflow (`scrollWidth <= clientWidth + 1`).
  - Verified Forecast baseline (`Balance today`, `Lowest point`, `End of forecast`) and A87 allowance coverage notice in `Buffer & health` stayed identical after Budget CRUD (with `Essential` classification + `Roll over last month`), `Annual` view, and interactive `Simulate budget change` (A01, A02, A84).
  - Verified `Allowances` workflow: `Weekly spending suggestions` (`Dismiss` + `Reset dismissed`), `Review & create allowance` with keystroke decimal entry (`125.50`), saved `spendingAllowance` in `/api/data` with zero fabricated ledger transactions (A03, A04, A08, A83), and `Spending coverage preview` toggles (`This week`/`This month`, `By account`/`By category`).
- **Screenshots (`docs/screenshots/planning-3-0/phase3/`):** `forecast-desktop-light.png`, `forecast-desktop-dark.png`, `forecast-tablet-light.png`, `forecast-mobile-light.png`, `budget-monthly-desktop-light.png`, `budget-monthly-desktop-dark.png`, `budget-annual-desktop-light.png`, `budget-mobile-light.png`, `allowances-desktop-light.png`, `allowances-desktop-dark.png`, `allowances-tablet-light.png`, `allowances-tablet-dark.png`, `allowances-mobile-light.png`, `allowances-mobile-dark.png`.

### Phase 0 and Phase 1 gap closure (2026-12-15)
- **P1-02 UI bridge & `creditedInterestOnly` toggle:** Wired `accountingBridge` into a dedicated `Cash & valuation bridge` card (`pages/Forecasting.tsx`) separating opening cash, net cash flow, credited interest, transfer fees, closing cash, accrued APY interest, market valuation, closing total, peak funds in transit, unassigned exposure, and available card credit (`not spendable cash`). Added `Credited interest only` switch to Forecast's `What-if` assumptions popover.
- **P1-02 / A43 cross-day transfers with fees & in-transit balances:** Extended `utils/forecastModel.ts` (`ForecastTransferInfo`, `ForecastDay.inTransit`, `Projection.inTransitStart/End/transferFees`, `AccountingBridge.inTransitStart/End/transferFees`) and `components/ForecastDayPanel.tsx` so internal cross-day transfers (including mid-flight transfers sent on/before `today`) track scope-consistent `inTransit` balances and same-currency transfer fees (`-€5` fee example) while leaving out-of-scope outgoing legs as external outflows (`internalToScope: false`).
- **P1-05 / P1-08 / A75 / A81 / A82 hardening & verification:** Added `recurringTransactionOverrideSchema` (`server/src/schemas.ts`) enforcing `recurringTransactionId` and `originalDate` (`.passthrough()` preserved for additive compatibility); fixed `applyRestore` (`utils/dataTransfer.ts`) to deep-merge `loanPaymentOverrides`, deduplicate legacy id-less `recurringTransactionOverrides` by composite key alongside upgraded records, and preserve migrated `preferences.rulesVersion >= 2` rule structures across repeated legacy backup restores (`A82`); added `requestId` (`x-idempotency-key`) deduplication on `server.ts` mock `POST /api/data` (`A75`); added unit tests for `A43`, `A75`, `A81`, and `A82` in `tests/unit/planning3AccountingBridge.test.ts` and `tests/unit/planning3PersistenceIntegrity.test.ts`.
- **Phase 0 Decision Register note:** `D-04`, `D-05`, `D-07`, and `D-11` remain marked `PROPOSED IMPLEMENTATION` pending explicit user sign-off; three Safe-to-Spend surfaces remain explicitly scheduled for unification in `P5-03`.
- **Tests & builds:** `npm run lint` (`tsc --noEmit && tsc -p tsconfig.strict.json`) pass; full `npm test` ran `1,018` unit tests (`1,014` pass, `0` fail, `4` pre-existing `todo`s for `PLN-12` and `PLN-18..20`, `0` `✕`); `npm run build` (`vite build`, `package.json`/`version.ts` restored) and `cd server && npm run build` pass.
- **Playwright synthetic-backend verification (`CRYSTAL_MOCK_API=1 PORT=5186`):** Verified mock `requestId` idempotency (`idempotent: true`), `Cash & valuation bridge` rendering (`Accrued APY interest`, `Transfer fees`, `Funds in transit (peak)`), `Credited interest only` assumption toggle, and `0` console/API/overflow errors at `1440×900` (light & dark) and `390×844` (light). Screenshots saved under `docs/screenshots/planning-3-0/phase1/` (`bridge-desktop-light.png`, `bridge-desktop-dark.png`, `bridge-mobile-light.png`).

### Phase 2 and Phase 3 gap closure (2026-12-15)
- **Decision approvals recorded:** Marked `D-04`, `D-05`, `D-07`, and `D-11` as `USER APPROVED 2026-12-15` per explicit user confirmation.
- **P3-04 `carry-unused` rollover math, pending-deduction policy, & manual batch reconciliation:** Fixed `reconcileSpendingAllowances` (`utils/spendingAllowances.ts`) so `carryPolicy: 'carry-unused'` closes ended periods without phantom overdue debt while carrying positive unused balance (`carriedIn`) onto the active period, and manually closed/skipped periods reset carry-forward to zero. Added `SpendingAllowanceConfig.includePendingInAuto` (`types.ts`, `server/src/schemas.ts`, and `Deduct pending authorizations in auto mode` switch in `components/SpendingAllowanceModal.tsx`), plus `batchReconcileAllowanceAmount` and multi-select batch reconciliation checkboxes + `Apply batch deduction` action inside `components/EventDetailSheet.tsx` (wired in `SpendingAllowancePanel.tsx`, `pages/Forecasting.tsx`, `pages/Schedule.tsx`).
- **P3-03 upcoming allowance timeline:** Added the `Upcoming period timeline` period strip (`components/SpendingAllowancePanel.tsx`) covering both active and upcoming allowance periods with booked-utilization progress bars and fixed a stray falsy `0` overrun badge render.
- **P2-01 Calendar live search & scope label:** Added `Find` live text search filtering Calendar's month grid, week strip, and day panel without affecting cash balances or matching (`pages/Schedule.tsx`), and labeled all-account scheduled totals (`Scheduled across all accounts`) separately from selected-account cash rows.
- **Tests & builds:** `npm run lint` (`tsc --noEmit && tsc -p tsconfig.strict.json`) pass; full `npm test` ran `1,020` unit tests (`1,016` pass, `0` fail, `4` pre-existing `todo`s for `PLN-12` and `PLN-18..20`, `0` `✕`); `npm run build` (`vite build`) and `cd server && npm run build` (`tsc`) pass.
- **Playwright synthetic-backend verification (`CRYSTAL_MOCK_API=1 PORT=5186`):** Verified Calendar `Find` filtering without balance mutation, active-period `Upcoming period timeline`, multi-transaction `Apply batch deduction` override persistence (`138.75`), `includePendingInAuto` creation/persistence, `0` fabricated ledger entries, and `0` console/API/overflow errors at `1440×900` (light & dark), `768×1024`, and `390×844`. Screenshots saved under `docs/screenshots/planning-3-0/phase2-3/` (`calendar-desktop-light.png`, `calendar-desktop-dark.png`, `calendar-tablet-light.png`, `calendar-mobile-light.png`, `allowances-timeline-desktop-light.png`, `allowances-timeline-desktop-dark.png`).

### Phase 4 Batch 1 — P4-01 Goal lifecycle & P4-03 Sinking funds (2026-12-15)
- **P4-01 DONE & P4-03 DONE (branch `feat/planning-3-0-phase-4`, `PLN-02`, `A50`–`A53`):**
  - Added strict-TS `utils/goalReserves.ts` (`tsconfig.strict.json`) and additive optional schema/type extensions in `types.ts` and `server/src/schemas.ts` (`goalKind`, `priority`, `isVirtualReserve`, `reserveAccountId`, `isEmergencyCushion`, `fundingSources`, `sourceLinks`, `expenseTransactionIds`, `expenseSettledAmount`, `milestones`, `notes`, and `preferences.goalReserveCushionPolicy`). Zero migrations required; legacy goal semantics preserved.
  - Separated Funding (`fundedAmount`), Expense settlement (`spentAmount`, `expenseTransactionIds`), Virtual reserve (`reservedRemaining`), and Completion (`isSettledComplete`, `isGoalDone`) so 100%-funded expense milestones display `Funded · awaiting payment` until settled.
  - Wired `reconcileAccountReserves`, priority-ordered reserve allocation (`mandatory` > `protected` > `flexible`), over-allocation/shortfall detection (`A53`), multi-source funding splits (`allocateGoalFundingLegs`), emergency cushion overlap/stacking (`stack` vs `overlap`), pure metadata `Release` / `Reallocate` reserve actions, and live `reservedCash` / `discretionaryCash` inside `utils/forecastModel.ts`, `utils/goalSchedule.ts`, `utils/goalContributions.ts`, `pages/Goals.tsx`, `pages/Forecasting.tsx` (`Cash & valuation bridge`), `components/GoalScenarioModal.tsx`, `components/GoalCard.tsx`, `components/GoalTable.tsx`, and `components/GoalContributionDialog.tsx`.
- **Tests & builds:** `npm run lint` (`tsc --noEmit && tsc -p tsconfig.strict.json`) pass; full `npm test` ran `1,026` tests (`1,022` pass, `0` fail, `4` expected `todo`s for `PLN-12` and `PLN-18..20`, `0` `✕`), plus `tests/unit/planning3GoalReserves.test.ts` (6/6) and `server/src/schemas.test.ts` pass; `npm run build` (`vite build`) and `cd server && npm run build` (`tsc`) pass.
- **Playwright synthetic-backend verification (`CRYSTAL_MOCK_API=1 PORT=5186`):** Verified creating and persisting a Virtual Reserve sinking fund (`Emergency Roof Sinking Fund`, €1,500 allocated reserve), a 100% funded `Expense milestone` (`Funded · awaiting payment`), Forecast `Cash & valuation bridge` showing `Reserved cash` and `Discretionary cash`, reload persistence, and `0` console/API/overflow errors at `1440×900` (light & dark), `768×1024`, and `390×844`. Screenshots saved under `docs/screenshots/planning-3-0/phase4/` (`batch1-goals-desktop-light.png`, `batch1-goals-desktop-dark.png`, `batch1-forecast-desktop-light.png`, `batch1-goals-mobile-light.png`).

### Phase 4 Batch 2 — P4-04 Project goals & P4-05 Funding optimizer (2026-12-15)
- **P4-04 DONE & P4-05 DONE (branch `feat/planning-3-0-phase-4`, `PLN-07`, `A57`):**
  - Added multi-milestone project support (`GoalMilestone` deposit/installment/final-payment/income stages, `Paid` state tracking, `Match target to milestone expenses`, per-milestone forecast overrides with stable milestone identity, and `sourceLinks` deduplication against active `bills`, `invoices`, `recurringTransactions`, and `trips`) in `utils/goalSchedule.ts`, `utils/forecastModel.ts`, `utils/goalsModel.ts`, `components/GoalScenarioModal.tsx`, and `components/GoalCard.tsx`.
  - Fixed `PLN-07` / `A57` in `pages/Goals.tsx` by passing the real dated `goalProjection.days` (replacing `[]`) into `accountCoverage`, detecting future account shortfalls even when today's balance is sufficient.
  - Added strict-TS `utils/goalOptimizer.ts` (`tsconfig.strict.json`) and `components/GoalOptimizerPanel.tsx` comparing **Constant pace**, **Flexible**, and **Priority-first** strategies against dated projected account balances, competing reserves, and cash floor (`safeToSpendCushion`), separating `Proposed monthly funding` from `Planned goal expenditure`, explaining infeasible shortfalls with delay/target/pace tradeoffs, and keeping all overlay simulations isolated until explicit user confirmation (`Apply pace`).
- **Tests & builds:** `npm run lint` (`tsc --noEmit && tsc -p tsconfig.strict.json`) pass; full `npm test` ran `1,029` tests (`1,025` pass, `0` fail, `4` expected `todo`s for `PLN-12` and `PLN-18..20`, `0` `✕`), including `tests/unit/planning3GoalOptimizer.test.ts` (3/3); `npm run build` (`vite build`) and `cd server && npm run build` (`tsc`) pass.
- **Playwright synthetic-backend verification (`CRYSTAL_MOCK_API=1 PORT=5186`):** Verified creating and persisting a 2-milestone Project Goal (`Kitchen Remodel Project`, `0/2 milestones settled` after reload), interactive strategy switching (`Constant pace`/`Flexible`/`Priority-first`), zero automatic `/api/data` writes during scenario overlay delay/pause simulations, and `0` console/API/overflow errors at `1440×900` (light & dark), `768×1024`, and `390×844`. Screenshots saved under `docs/screenshots/planning-3-0/phase4/` (`batch2-optimizer-desktop-light.png`, `batch2-optimizer-desktop-dark.png`, `batch2-optimizer-mobile-light.png`).

### Phase 4 Batch 3 — P4-06..P4-08 Subscriptions 3.0 & Phase 4 Gate (2026-12-15)
- **P4-06 DONE, P4-07 DONE, & P4-08 DONE (branch `feat/planning-3-0-phase-4`, `PLN-18`–`PLN-21`, `A58`–`A62`):**
  - **P4-06:** Upgraded `detectSubscriptions` (`utils/subscriptionsModel.ts`) and `subscriptionAudit` (`utils/subscriptionAudit.ts`) with DST-safe UTC calendar-day arithmetic (`calendarDayIndex`, `PLN-21`), strict exclusion of pending/reversed/reversal-pair/future/split/transfer transactions (`A60`), quarterly (`3m`), bimonthly (`2m`), and semiannual (`6m`) interval detection preserved into `seriesFromDetected` (`A59`), sibling-plan separation across merchant prefixes/tiers (`splitMerchantClusters`, `A58`), payment-account change tracking (`accountChangedFrom`), and identity-scoped dismissals so ignoring one plan leaves sibling plans untouched. Activated and passed `PLN-18`, `PLN-19`, and `PLN-20` in `tests/unit/planning3Baseline.test.ts`.
  - **P4-07:** Added additive optional `subscriptionDetails` (`cancellationDeadline`, `accessEndsOn`, `noticeDays`, `billingTerm`, `prepaidNonRefundable`, `priceHistory`) to `RecurringTransaction` (`types.ts`, `server/src/schemas.ts`), effective-dated price resolution (`effectiveSeriesAmountForDate` in `utils/scheduleModel.ts`, `A61`), prepaid non-refundable period-end cancellation (`cancelServiceAtPeriodEnd`, `A62`), and form inputs in `components/RecurringTransactionModal.tsx`.
  - **P4-08:** Added `subscriptionCashProjection` (30/90/365-day dated charges vs monthly equivalent), `subscriptionAccountSummary`, and isolated `simulateSubscriptionScenario` (`cancel`, `pause`, `downgrade`, `frequency`) in `utils/subscriptionsModel.ts` and wired the **Projected charges & what-if planner** into `pages/Subscriptions.tsx` alongside UI polish in `components/SubscriptionInsightsHub.tsx`.
- **Tests & builds (Phase 4 final gate):** `npm run lint` (`tsc --noEmit && tsc -p tsconfig.strict.json`) pass; full `npm test` ran `1,032` tests (`1,031` pass, `0` fail, only `1` remaining `todo`: `PLN-12`→`P5-04`, `0` `✕`), `tests/unit/planning3Subscriptions.test.ts` (3/3), `server/src/schemas.test.ts` pass; `npm run build` (`vite build`) and `cd server && npm run build` (`tsc`) pass.
- **Playwright synthetic-backend verification (`CRYSTAL_MOCK_API=1 PORT=5186`):** Verified sibling detection (`APPLE BILL iCloud` & `APPLE BILL TV`) + `Quarterly` `DomainHost`, scoped `Ignore` persistence, 30/90/365d projections & isolated What-if scenarios with zero `/api/data` mutations, effective-dated price revisions + prepaid toggle persistence across reload, and `0` console/API/overflow errors at `1440×900` (light & dark), `768×1024`, and `390×844`. Screenshots saved under `docs/screenshots/planning-3-0/phase4/` (`batch3-subscriptions-desktop-light.png`, `batch3-subscriptions-desktop-dark.png`, `batch3-subscriptions-mobile-light.png`).

### Phase 5 Batch 1 — P5-03, P5-04, P5-06, P5-09 (2026-12-15)
- **P5-03 DONE, P5-04 DONE, P5-06 DONE, & P5-09 DONE (branch `feat/planning-3-0-phase-5`, `PLN-11`–`PLN-13`, `A46`–`A48`, `A69`, `A70`, `A87`):**
  - **P5-04 (`PLN-12` / `A47` & `PLN-13` / `A48`):** Upgraded `transferSuggestions` in `utils/forecastModel.ts` to jointly simulate donor and recipient daily trajectories, preserve protected account reserves (`reserveSummary`), prevent overlapping donor double-draws, mark `partialRelief` + `shortfallRemaining` when donor surplus is exhausted, and emit `blockedContractualMoves` when contractual credit-card or loan settlements remain blocked without eligible internal relief. Activated and passed `PLN-12` in `tests/unit/planning3Baseline.test.ts` (0 remaining `todo`s).
  - **P5-03, P5-06, & P5-09 (`PLN-11`, `A40`, `A46`, `A69`, `A70`, `A87`):** Added strict-TS `utils/forecastLiquidity.ts` (`tsconfig.strict.json`) and `components/AccountLiquidityPanel.tsx` wired into `pages/Forecasting.tsx` (`Overview | Account liquidity & health` subview): per-account liquidity & floor breach detection (`computeAccountLiquidity`), horizon Safe-to-Spend solver (`solveMaxSafePurchase`, blocking optimistic answers on incomplete FX/accounts), Payday Planner (`computePaydayPlan`, excluding conditional inflows unless active, reserving upcoming bills/remaining spending allowances/goal reserves), and Forecast Health Diagnostics (`evaluateForecastHealth`, distinguishing empty vs valid-zero with zero fabricated confidence percentages).
- **Tests & builds:** `npm run lint` (`tsc --noEmit && tsc -p tsconfig.strict.json`) pass; full `npm test` ran `1,035` node-test assertions (`1,035` pass, `0` fail, `0` `todo`) plus `utils.test.ts` and `server/src/*.test.ts` standalone suites passing cleanly (`planning3ForecastLiquidity.test.ts` covering `P5-03`, `P5-04`, `P5-06`, `P5-09`, `A40`, `A46`–`A48`, `A69`, `A70`, `A87`); `npm run build` (`vite build`) and `cd server && npm run build` (`tsc`) pass.
- **Playwright synthetic-backend verification (`CRYSTAL_MOCK_API=1 PORT=5186`):** Verified `Account liquidity & health` subview, interactive `Account floor` Safe-to-Spend updates, Payday Planner stream & daily allowance rendering, `Partial transfer` & `blockedContractualMoves` notices, and `0` console/page/`/api/`/overflow errors at `1440×900` (light & dark), `768×1024`, and `390×844`. Screenshots saved under `docs/screenshots/planning-3-0/phase5/` (`batch1-liquidity-desktop-light.png`, `batch1-liquidity-desktop-dark.png`, `batch1-liquidity-mobile-light.png`).

### Phase 5 Batch 2 — P5-01, P5-02, P5-07 (2026-12-15)
- **P5-01 DONE, P5-02 DONE, & P5-07 DONE (branch `feat/planning-3-0-phase-5`, `A69`, `A71`, `A84`):**
  - **P5-01 (`Assumptions`, `utils/forecastCommandModel.ts`, `pages/Forecasting.tsx`, `components/ForecastList.tsx`):** Added forecast modes (`Committed`, `Expected`, `Conservative`, `Custom`) with policy disclosure (`Budgets do not affect forecast`), uncertain/conditional inflow summary, reserve breach & unassigned exposure indicators, manual override badges, and multi-axis list filters (`source`, `certainty`, `overridden only`, `native currency`).
  - **P5-02 (`A71`, `components/ForecastHorizonChart.tsx`, `components/ForecastWaterfall.tsx`):** Added `Daily | Weekly | Monthly` chart aggregation preserving true intra-period minimums (`minCash`, `minDate`, `hidesLowerDip`) alongside Expected baseline comparison overlay, `Cash only` toggle, accessible chart table, persisted user view controls, and a reconciled `Cash-flow waterfall` (`opening + cash inflows - outflows = closing cash`, plus non-cash valuation, earmarked reserves, discretionary cash, internal transfer volume, and separate available credit).
  - **P5-07 (`A84`, `utils/annualPlanner.ts`, `components/AnnualPlannerPanel.tsx`):** Added the `Annual plan` subview (12/24/36-month horizons) classifying gross inflows, contractual obligations, explicit spending allowances, major/goal outlays, reserve/investment transfers, intra-month minimum risk, linked Goals/Schedules/Trips, isolated unassigned draft intentions sandbox (`Confirm & plan` promotes without auto-posting), and opt-in read-only Budget analytics comparison.
- **Tests & builds:** `npm run lint` (`tsc --noEmit && tsc -p tsconfig.strict.json`) pass; full `npm test` ran `1,038` node-test assertions (`1,038` pass, `0` fail, `0` `todo`) plus `utils.test.ts` and `server/src/*.test.ts` standalone suites passing cleanly (`planning3ForecastCommand.test.ts` covering `P5-01`, `P5-02`, `P5-07`, `A69`, `A71`, `A84`); `npm run build` (`vite build`) and `cd server && npm run build` (`tsc`) pass.
- **Playwright synthetic-backend verification (`CRYSTAL_MOCK_API=1 PORT=5186`):** Verified `Conservative` conditional exclusion (`A69`), `Monthly` intra-period low preservation (`A71`), `Compare Expected` overlay, `Accessible chart table`, reconciled `Cash-flow waterfall`, reload persistence, and `Annual plan` (24-month view, Budget analytics-only toggle, isolated `Summer Travel Draft` with `0` `/api/data` writes) at `1440×900` (light & dark), `768×1024`, and `390×844` with `0` console/API/overflow errors. Screenshots saved under `docs/screenshots/planning-3-0/phase5/` (`batch2-overview-desktop-light.png`, `batch2-overview-desktop-dark.png`, `batch2-annual-desktop-light.png`, `batch2-annual-mobile-light.png`).

### Phase 5 Batch 3 — P5-05, P5-08 & Phase 5 Gate (2026-12-15)
- **P5-05 DONE & P5-08 DONE (branch `feat/planning-3-0-phase-5`, `A69`, `A72`, `A73`, `A84`):**
  - **P5-05 (`ForecastScenario` slice, `utils/scenarioStudio.ts`, `components/ScenarioStudioPanel.tsx`, `pages/Forecasting.tsx`):** Added persistent versioned `forecastScenarios` in `FinancialData` (`types.ts`, `server/src/sliceRegistry.ts`, `server/src/schemas.ts`, `demoData.ts`, `App.tsx`, `contexts/FinancialDataContext.tsx`, `utils/validateBackup.ts`, `utils/dataTransfer.ts`). Implemented isolated `evaluateScenarioProjection`, deterministic `computeScenarioBaselineRevision`, conflict-aware `previewScenarioApply` & `buildScenarioApplyUpdates` (`A73`: stale baseline revision detection, deleted target guards, settled bill guards, manual override lock protection), lifecycle actions (Save, Duplicate, Rebase, Compare Overlay on Overview, Discard), and strict budget exclusion (`A84`).
  - **P5-08 (`runDeterministicStressTest`, `STRESS_TEST_PRESETS`, `scenarioFromStressConfig`):** Added deterministic, reversible stress-test presets and custom multi-shock controls (income reduction %, income delay days `A69`, unexpected repair outflow, explicit allowance overrun %, user-configured variable debt cost/mo, FX shock %, conditional inflow exclusion), reporting per-account lowest cash, breach dates, cash runway days, recovery dates, explicit unknowns/contractual disclosures, and 1-click conversion to a saved scenario.
- **Tests & builds (Phase 5 final gate):** `npm run lint` (`tsc --noEmit && tsc -p tsconfig.strict.json`) pass; full `npm test` ran `1,041` node-test assertions (`1,041` pass, `0` fail, `0` `todo`) plus `utils.test.ts` and `server/src/*.test.ts` standalone suites passing cleanly (`planning3ScenarioStudio.test.ts` covering `P5-05`, `P5-08`, `A69`, `A72`, `A73`, schema validation); `npm run build` (`vite build`) and `cd server && npm run build` (`tsc`) pass.
- **Playwright synthetic-backend verification (`CRYSTAL_MOCK_API=1 PORT=5186`):** Verified creating, editing, duplicating, discarding, reloading, and selectively applying `Sabbatical Plan`, running the `Combined downturn` stress test, converting to a saved scenario, confirming `transactions.length === 0` (never posts actuals) and backend scenario persistence, and `0` console/page/`/api/`/overflow errors at `1440×900` (light & dark), `768×1024`, and `390×844`. Screenshots saved under `docs/screenshots/planning-3-0/phase5/` (`batch3-scenarios-desktop-light.png`, `batch3-scenarios-desktop-dark.png`, `batch3-stress-mobile-light.png`).

### Phase 6 Batch 1 — P6-01..P6-03 Debt Payoff 3.0 (2026-12-15)
- **P6-01 DONE, P6-02 DONE, & P6-03 DONE (branch `feat/planning-3-0-phase-6`, `A63`–`A65`):**
  - **P6-01 (`DebtContractTerms`, `buildContractAwareDebts` in `utils/debtCashFlow.ts`, `types.ts`):** Extended `DebtPlanSettings` and `PlanDebt` (`utils/debtPlan.ts`) with contract-aware loan amortization schedules (`Contract schedule`), `APR approx.` disclosures, native currency integrity, explicit user-configured contractual controls (effective-date rate resets, payment holidays, balloon obligations, early-repayment percentage/flat fees), and `A64` `No minimum` disclosure so 0% zero-minimum debts remain outstanding unless targeted.
  - **P6-02 (`simulateAdvancedDebtPlan`):** Added deterministic strategies alongside existing `Minimums`, `Avalanche`, `Snowball`, and `Lump sum`: `Periodic lump`, `Cash surplus` (bounded by protected goal reserves & cash cushion), `Target date` (monthly extra solver), `Refinance` comparison (without mutating lender records), and `Custom order` priority queueing.
  - **P6-03 (`integrateDebtPlanWithForecast`, `buildDebtForecastScenario`, `utils/forecastModel.ts`, `components/accounts/DebtPayoffPlanner.tsx`):** Added scenario-only `suppressDebtAccountIds` in `forecastFromData` so strategy payment legs replace baseline synthetic loan/card obligations without duplication (`A63`), emitted freed contractual minimum cash strictly after payoff zero (`A65`), surfaced 12-month cash-flow & buffer risk, and wired 1-click **"Save as Forecast scenario"** persistence into `forecastScenarios`.
- **Tests & builds:** `npm run lint` (`tsc --noEmit && tsc -p tsconfig.strict.json`) pass; full `npm test` ran `1,044` node-test assertions (`1,044` pass, `0` fail, `0` `todo`) plus `utils.test.ts` and `server/src/*.test.ts` standalone suites passing cleanly (`planning3DebtCashFlow.test.ts` covering `P6-01`–`P6-03`, `A63`–`A65`); `npm run build` (`vite build`) and `cd server && npm run build` (`tsc`) pass.
- **Playwright synthetic-backend verification (`CRYSTAL_MOCK_API=1 PORT=5186`):** Verified `/debt-payoff` (`No minimum` `A64` disclosure, `Target date` solver, `Periodic lump` + `12-month cash-flow & Forecast impact`, `A63` replacement disclosure, `A65` released cash display, and `"Save as Forecast scenario"` persisted to `/forecasting` Scenarios with `transactions.length === 0`) and `0` console/page/`/api/`/overflow errors at `1440×900` (light & dark), `768×1024`, and `390×844`. Screenshots saved under `docs/screenshots/planning-3-0/phase6/` (`batch1-debt-desktop-light.png`, `batch1-debt-desktop-dark.png`, `batch1-debt-mobile-light.png`).

### Phase 6 Batch 2 — P6-04..P6-06 FIRE 3.0 & Phase 6 Gate (2026-12-15)
- **P6-04 DONE, P6-05 DONE, & P6-06 DONE (branch `feat/planning-3-0-phase-6`, `A66`–`A68`):**
  - **P6-04 (`computeFireCashInputs` in `utils/firePlanning3.ts`, `pages/Fire.tsx`):** Separated historical economic savings (including loan interest via `economicLoanTransactions`), contractual debt principal paydown (`A66`), remaining investable cash surplus after principal, configurable `Surplus invested` share (`investableSharePct`), and opt-in `1Y` `forecastFromData` operating surplus handoff (`useForecastHandoff`), preserving 1,500-path seeded real-value simulation (`#20240229`).
  - **P6-05 (`collectDeduplicatedFireEvents`, `projectFanDisplayBasis`, `buildFireForecastScenario`, `utils/fireCone.ts`):** Added strict Goal + LifeEvent + manual `PlanEvent` deduplication (`A68`) preventing double subtraction on shared milestones, scenario modes (`Standard`, `Early`, `Coast FIRE`, `Reduced work` bridge income/duration), configurable withdrawal tax (`0%` default opt-in), `Real (today €)` vs `Nominal` projection display (`inflationRate`), and `"Save to Forecast"` scenario export into `forecastScenarios`.
  - **P6-06 (`compareFireScenarios`, `computeFireSensitivityMatrix`):** Added multi-pathway comparison table (`Current`, `Coast FIRE`, `Reduced work bridge`, `Earlier stop`), saving/spending/return sensitivity matrix, reproducible seed/path disclosures, explicit model-limitation disclosures, and independent closed-form numerical verification (`A67` zero-return/zero-volatility path, pension delay, withdrawal tax, negative cash depletion floor).
- **Tests & builds (Phase 6 final gate):** `npm run lint` (`tsc --noEmit && tsc -p tsconfig.strict.json`) pass; full `npm test` ran `1,048` node-test assertions (`1,048` pass, `0` fail, `0` `todo`) plus `utils.test.ts` and `server/src/*.test.ts` standalone suites passing cleanly (`planning3Fire.test.ts` covering `P6-04`–`P6-06`, `A66`–`A68`); `npm run build` (`vite build`) and `cd server && npm run build` (`tsc`) pass.
- **Playwright synthetic-backend verification (`CRYSTAL_MOCK_API=1 PORT=5186`):** Verified `/fire` (`Cash surplus vs. economic savings` panel displaying €2,250 economic savings vs €450 principal vs €1,800 cash surplus, `1Y Forecast handoff` toggle, `Nominal` vs `Real` switch, `Reduced work` bridge sliders, Goal deduplication `A68`, `"Pull from Goals"`, `Pathway comparison` & `Sensitivity matrix` tables, `Surplus invested` `100%` slider formatting, and `"Save to Forecast"` persisted into `/forecasting` Scenarios with `transactions` untouched) and `0` console/page/`/api/`/overflow errors at `1440×900` (light & dark), `768×1024`, and `390×844`. Screenshots saved under `docs/screenshots/planning-3-0/phase6/` (`batch2-fire-desktop-light.png`, `batch2-fire-desktop-dark.png`, `batch2-fire-mobile-light.png`).

### Phase 7 Batch 1 — P7-01..P7-02 Financial Action Center & Workflows (2026-12-15)
- **P7-01 DONE & P7-02 DONE (branch `feat/planning-3-0-phase-7`, `A79`, `A80`):**
  - **P7-01 (`detectFinancialActionIssues`, `partitionActionIssues`, `buildFollowUpTaskFromIssue` in `utils/financialActionCenter.ts`, `pages/Tasks.tsx`, `components/TaskModal.tsx`):** Preserved existing Kanban board, sortable List view, filters, and `TasksHeatmap` while adding the Financial Action Center covering shortages, missing/closed funding accounts, overdue bills/invoices/recurring legs + ambiguous duplicate bills, warrant tax obligations, loan contract discrepancies (zero minimum & negative amortization), explicit allowance overruns, informational budget warnings, goal underfunding, 14-day subscription renewals, and stale sync/coverage. Derived issues use deterministic deduplicated `issueKey`s scored by blocking status, EUR impact, and deadline urgency, with user-controlled `Snooze 7d`, `Dismiss`, `Restore`, deep links, and `"Create task"`; completing a manual/linked task (`A79`) never marks obligations paid and derived issues clear only when source conditions resolve (`A80`).
  - **P7-02 (`WORKFLOW_TEMPLATES`, `completeWorkflowCycle`, `buildPrivacySafeWorkflowAlerts`, `App.tsx`, `server/src/schemas.ts`, `types.ts`):** Added 6 optional workflow templates (`monthly-review`, `annual-plan`, `tax-prep`, `insurance-renewal`, `subscription-review`, `loan-verification`) with toggleable activation, idempotent cycle completion (`periodKey`), completion history, and shared in-app notification integration suppressing financial amounts by default (`actionNotificationShowAmounts: false`).
- **Tests & builds (Batch 1):** `npm run lint` (`tsc --noEmit && tsc -p tsconfig.strict.json`), `npx tsx --test tests/unit/planning3ActionCenter.test.ts tests/unit/tasksModel.test.ts` (`10` pass, `0` fail), and `cd server && npm run build` (`tsc`) passed cleanly.
- **Playwright synthetic-backend verification (`CRYSTAL_MOCK_API=1 PORT=5186`):** Verified `/tasks` (overdue bill + missing account + zero-minimum debt exceptions, `"Create task"` + ticking task `Done` while leaving bill `unpaid` `A79`, `"Snooze 7d"` moving issue to `Snoozed (1)`, `"Complete check-in"` advancing workflow cleanly with `transactions.length === 0`) and `0` console/page/`/api/`/overflow errors at `1440×900` (light & dark), `768×1024`, and `390×844`. Screenshots saved under `docs/screenshots/planning-3-0/phase7/` (`batch1-tasks-desktop-light.png`, `batch1-tasks-desktop-dark.png`, `batch1-tasks-mobile-light.png`).
