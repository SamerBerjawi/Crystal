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

- **P1-01 IN PROGRESS — Canonical projection.** Normalize events from existing shared source adapters, maintain stable IDs and precise amounts, centralize date/rate/scope inputs, separate actual and projected state. Ensure selection does not change reconciliation. Same day credit/debit ordering must not hide possible shortfalls.
- **P1-02 IN PROGRESS — Accounting bridge.** Implement cash/valuation/credit/reserve separation, explicit unassigned component, native currency/FX trace, aggregate and account conservation, card/loan principal/interest/fee distinctions. Include credited interest only in cash; report unrealized growth separately. Never silently substitute missing rate or account.
- **P1-03 DONE — Persistent overrides.** Implement common resolver and action contract in section 3; reuse existing overrides and migrate safely. Field-level provenance, effective dating, manual locks, stable suppression and restore, explicit contractual vs expected date/amount. Cover generated tax, loan, card, property, goal, subscription, income, estimate and future ledger views. Keep real ledger facts intact.
- **P1-04 DONE — Reconciliation integrity.** Extend existing matchPaidDetailed and domain allocation rather than replacing them; exact links before heuristic; validate account/currency/direction/date/status/reversal, split/combined rows, transfer IDs and partial settlement. No transaction amount allocated twice; ambiguous matches reviewable. Stable history across edit/delete/import/pending-to-booked transition; terminal manual resolutions not reopened without explicit reason.
- **P1-05 DONE — Write paths.** Centralize posting, manual resolution, linking, unlinking, partial payment, skip, defer, delete/suppress, restore and account reassignment. Atomic version-aware operations with audit trail; never create actuals automatically; keep explicit posting supported including decimal entry. Verify linked source and ledger side effects; safe undo.
- **P1-06 DONE — Time and ranges.** Shared local day clock refresh, recurrence anchors, leap/end-of-month rules, DST/business-day handling; explicit range limits, no silent guard truncation. Preserve all overdue exposure, distinguish aging from expected cash date. Define 7/30/60/90 days, 6/12/24 months, up to 5 years if benchmarked; monthly presentation must retain daily minima.
- **P1-07 IN PROGRESS — Shared selectors and compatibility.** Adapt Home, AccountDetail and Ask Crystal to same engine and scope semantics; retain legacy API adapters during migration, no unrelated redesign. Test closed accounts, empty selection, newly loaded accounts, reporting currency changes and stale refresh. Source revision invalidation across clients.
- **P1-08 DONE — Migration gate.** Additive idempotent migrations, legacy recurring and goal behavior preserved, no speculative currency conversion or invented history. Dry-run counts and differences with explicit exceptions; backup/rollback strategy and synthetic multi-version restore. Test data authorization, optimistic conflict and duplicate submissions.

### Phase 2 — Calendar 3.0, income and commitments

- **P2-01 DONE — Calendar experience.** Preserve Calendar/Upcoming/Scheduled/Archive tabs; add day opening/closing balances, net and gross cash legs, income/outgoings, transfers and source/status layers. Calendar reads same event collection as Forecast, including explicit estimates, goals and future ledger events. Display original due vs expected vs paid dates; monthly/weekly/day, searchable filters, historical actual and pending layers. Do not hide linked items or double-count visual markers.
- **P2-02 IN PROGRESS — Common event detail and editor.** Shared accessible detail sheet from chart/calendar/goals/subscriptions/account views. Show source, actual/remaining, account/currency, due/expected date, allocation, override/lock, impact preview, applicable actions and source navigation. Date defer separate from changing contract; amount edit supports cents/local decimal separator. Preview single/future edits and preserve history.
- **P2-03 TODO — Reconciliation Center.** Evidence-backed suggestions, ambiguity queue, manual matching/unmatching, multiple payments per obligation and one payment across obligations only with bounded allocations. Show forecast impact and ledger evidence; explain reopening after edits/reversals. Bulk preview, atomic or clearly resumable operations and safe undo. Preserve archived expired/waived/withheld tax terms; distinguish explicit manual resolution.
- **P2-04 TODO — Overdue and commitments register.** All unresolved obligations accessible regardless of lookback; age buckets, outstanding amount, date uncertainty, optional expected date override, no repeated phantom recurring debt. Unknown-date liability as exposure, not arbitrary due date. Register installment schedules and existing authoritative loan/card/tax/invoice/trip commitments; source identity and dedupe. Archived items searchable and restorable where appropriate.
- **P2-05 TODO — Income Intelligence.** Salary, bonus, holiday pay, annual additional salary, benefits, reimbursement, rent, refund, dividends, planned sale proceeds and credited interest; use existing recurring/bill adapters. User configures dates, net amounts, currency, account, certainty, delays, end date and effective changes. Detect possible income patterns for review only. No automatic tax, salary entitlement or dividend assumptions. Conditional inflows excluded or delayed in conservative scenario; no duplicated invoice/goal/ledger income.
- **P2-06 TODO — Schedule management.** Stable recurrence IDs, exact installment dates, skips, move single/future, pause/end/resume, effective price/amount changes, account switches, payment flexibility, optional user-configured business day calendars. Do not shift legal due dates automatically; preserve old occurrences. Calendar payday view and cash-flow heatmap use actual projected cash. Optional private ICS feed is read-only, scoped, revocable and contains minimal financial details by default; verify existing infrastructure first.
- **P2-07 TODO — Source integration.** Reuse loan/card engines and warrant terms, including fixed native currency; verify date-specific principal/interest and partial amounts, terminal status, closed/paid-off debt, statement cutoffs and future confirmed ledger rows. Trips, invoices and taxes contribute only explicit payable/receivable commitments with stable identity; a budget/draft remains a budget/draft. No duplicate obligation from linked source and manual entry. Integrate provider refresh without overwriting locks.

### Phase 3 — Budget 3.0 and explicit spending allowances

- **P3-01 TODO — Budget isolation.** Enforce independent spending limits, actual category analytics and forecast-free CRUD. Multi-account categories and parent/child aggregation, refunds, split entries, card purchases, scope and excluded accounts remain accurate. Changing any budget never changes forecast events or balances. Add invariant tests for all budget operations and scenario budgets. Clearly label Budget estimates as analytics, not projected bank debits.
- **P3-02 TODO — Budget experience.** Monthly/annual planner, category targets, seasonal limits, optional rollover, essential/discretionary tags, actual/expected/committed/remaining within Budget, unbudgeted spend, historical comparisons, suggested caps, planned vs actual. Use existing budgetModel and components. Preserve budgets that span accounts. If showing scheduled expense context, distinguish category consumption from cash settlement; don't sum card purchase and statement. Correct month-end analytics by separating fixed scheduled from variable spend, and label incomplete history.
- **P3-03 TODO — Spending allowance manager.** Implement section 3 allowance semantics on existing recurring engine, accessible from Calendar, Forecast and Budget recommendations. One or multiple explicit accounts, weekly anchor, flexible cadence, effective dates, upcoming occurrences, amount overrides, skip/defer, pause/end, manual close and copy. Legacy recurring estimates stay functional. No forced classification or automatic historical conversion. Show daily/weekly timeline and exact monthly total versus average.
- **P3-04 TODO — Optional consumption reconciliation.** Implement exclusive eligible actual allocation within configured periods, user chosen accounts/categories, pending and refund rules, card settlement distinction, provenance, manual exclusions/locks and reset. Default manual mode preserves current workflow. If spending overlaps manual estimate, warn and allow adjustment, do not silently subtract. Never post estimate automatically. Manual reconciliation supported for individual transactions or batches. Overrun, unused period and carry settings explicit.
- **P3-05 TODO — Historical spending intelligence.** Compute eligible 3/6/12-month average, median, seasonal patterns and trends, incomplete-data indicators and account breakdown. Backtest suggested estimates without lookahead. Provide reviewable weekly suggestions with evidence, excluded fixed costs and uncertainty; user selects amount/account/cadence and explicitly creates/updates allowance. No automatic forecast event from budget, history, detection or recommendation. Avoid requiring AI. User can dismiss and reset suggestions.
- **P3-06 TODO — Preview and no-double-count.** Display actual vs remaining estimate vs known scheduled and pending by account, period and category; flag collisions and duplicate estimates, never silently assume spending ownership. Test £/€ or other mixed currencies and card-funded spend. Budget adjustment simulation may propose allowance changes but does not apply them until user confirms each explicit forecast change.

### Phase 4 — Goals 3.0 and Subscriptions 3.0

- **P4-01 TODO — Goal lifecycle.** Distinguish virtual reserve, physical transfer, expense milestone, expected income, investment contribution, debt reduction, ongoing objective and project bucket. Funding, commitment, payment and completion independent. Preserve legacy behavior with explicit migration classification; no reinterpretation of saved amount as spent. Goal source links and manual inclusion controls; prevent reserve over-allocation across goals.
- **P4-02 TODO — Canonical goal schedule.** Fix weekly/yearly anchors; one goalMovements eligibility and dated schedule across goals, calendar, forecast, reports. Parent active/disabled/completed semantics consistent. Exact per-month totals, average separate. Link contributions to actuals; reconcile progress and remaining without double counting; preserve manual baseline adjustments with provenance. Overdue funding/expense visible, not silently shifted.
- **P4-03 TODO — Sinking funds.** Virtual account reservations, funding balances, multiple funding sources, release/reallocate, reserve priorities, emergency cushion policy. Reservations don't alter bank balances. When reserved expense posts, consume reservation and cash once, not twice. Detect overlaps with global/account reserve, explicit stacking rules. No false goal completion from mere funding if expense still due.
- **P4-04 TODO — Project goals.** Multiple dated milestones, deposit/installment/remaining expenses, source links to actual bills/trips, no duplicated parent/child movement. Funding timeline and target date, priorities mandatory/protected/flexible, configurable account and currency. Preserve cards/table/buckets/drag reorder, notes and progress history. User can override every proposed contribution or milestone.
- **P4-05 TODO — Funding optimizer.** Use actual projected balances at each deadline, account accessibility, competing reservations and cash floor. Compare constant vs flexible contributions, target changes, priority allocation and funding delays. Explain infeasible plans and tradeoffs; no automatic changes. Goal optimizer uses scenario overlay; show funding vs expenditure separately.
- **P4-06 TODO — Subscription identity and detection.** Extend subscriptionsModel and audit using booked eligibility, merchant/account/currency/price/cadence/service identity, DST-safe calendar intervals, quarterly/semiannual/multiple intervals, overlapping services and payment account changes. Dismissal scoped to candidate identity, not all merchant services. Review suggestions only, no automatic series or cancellation. Preserve existing tracked series and membership wallet.
- **P4-07 TODO — Subscription lifecycle.** Separate trial expiry, charge date, renewal, cancellation deadline, service access end, pause and price effective date. Record confirmed vs estimated changes, native currency, term and notice. Effective-dated prices preserve past occurrences; canceled prepaid access does not imply refund or immediate savings. Shared series and overrides with Calendar, no duplicate cost records. Unpaid older contractual obligations remain.
- **P4-08 TODO — Subscription insights.** Active/stopped/wallet, renewal timeline, upcoming 30/90/365-day actual projected charges, monthly equivalent vs actual dated cost, price drift, duplicates, missed charges, service groups and account scope. Cancellation/downgrade/pause/frequency scenarios compare dated cash effects; no external actions. Explicit user approval to change recurring series or projected occurrence. Keep nonfinancial loyalty cards secondary.

### Phase 5 — Forecast 3.0 and Scenario Studio

- **P5-01 TODO — Command Center.** Existing forecast page evolves into Overview, Account Liquidity, Annual Plan, Scenarios and Forecast Accuracy subviews; retain chart/list and source editing. Display as-of balance, cash in/out, closing, lowest cash/date, reserve breaches, uncertain inflows, unassigned exposure, coverage and exact source drivers. Modes: committed (known scheduled), expected (explicit user estimates and expected income), conservative (configured stress on estimates/uncertain income), custom. **Expected never imports budgets or unapproved spending predictions.** Existing configured estimates stay included according to current selection. Label mode and policy everywhere.
- **P5-02 TODO — Chart and waterfall.** Daily timeline, weekly/monthly aggregation with minimum markers, comparison overlays, cash/valuation separated, uncertainty shown without fake probability bands, drilldown to event detail, accessible chart table. Opening + cash flow + explicit FX/valuation bridge = closing for appropriate scope. Distinguish internal transfers and goal reservations. Shared date/account/currency/scenario controls; persist user choices safely.
- **P5-03 TODO — Account liquidity and safe to spend.** Compute account-specific minima, global and per-account floors, reserved funds, accessible credit separate, timing, uncertain cash, unassigned liabilities and transfer feasibility. For a hypothetical purchase solve max feasible extra dated cash debit under selected scenario across all days; no positive safe-to-spend claim when unknown exposure invalidates result. Show assumptions, range, paying account, date, minimum and shortfall; account for already funded future spending without counting reservation twice. Explain intraday uncertainty. No automatic financial action.
- **P5-04 TODO — Transfer recommendations.** Jointly simulate donor/recipient allocation with timing, currencies, fees, accessible cash, protected reserves and competing transfers. Recompute after each accepted change, avoid reusing donor cash, validate entire plan and later breaches; distinguish partial relief. Recommend draft transfer, never execute bank movement. Move suggestions only for user-designated flexible payments or explicit what-if, no implied contractual permission. Show full-horizon impact.
- **P5-05 TODO — Scenario Studio.** Persistent named/versioned scenario overlays with baseline revision, editable deltas for income, bills, explicit weekly estimates, goals, subscription changes, loan strategies, life events, FX and dates; duplicate, compare, rebase, discard, preview/apply selected changes with conflict resolution. Scenario budget changes remain analytics unless explicit allowance action chosen. Applying a scenario never silently posts actuals. Preserve manual locks; no mutable baseline copies of source records. Validate affected accounts and sources, atomic apply where supported.
- **P5-06 TODO — Payday planning.** Select income cycle/account scope, identify next eligible expected receipt, show days, planned outflows, remaining estimates, reserved cash, conditional receipts and safe daily discretionary amount. Multiple household salaries and uncertain dates supported. No assumption one payday fits all accounts. Home widget consumes same model.
- **P5-07 TODO — Annual Financial Planner.** Visual monthly income, contractual commitments, explicitly planned everyday spending, major expenses, reserves, investment contributions and cash surplus; align to cash scope and distinguish gross vs net allocation. Link existing goals/schedules/trips and allow unassigned draft intentions without automatically turning them into obligations. 12/24-month and longer scenario planning with clear estimates and horizon limits. Compare baseline and alternatives. Never treat annual budget as annual cash allocation unless separate plan explicitly approved.
- **P5-08 TODO — Stress tests.** Income reduction/delay/loss, unexpected repair, higher user-configured interest, explicit allowance increase, FX shock and combined scenarios; account-level lowest balance, reserve breach date, runway and recovery. No fake precision or assumed contractual change. Deterministic and reversible, scenario-only until explicit apply. Explain sensitivity and unknowns.
- **P5-09 TODO — Forecast health.** Specific coverage of balances, rates, source schedules, manual locks, unresolved/ambiguous obligations, absent weekly estimates, missing accounts, stale data and uncertain income. Link to actionable source. Avoid unjustified confidence percentages. Distinguish empty data from valid zero. Warnings must not auto-create spending estimates or import budgets.

### Phase 6 — Debt Payoff and FIRE 3.0

- **P6-01 TODO — Contract-aware debt model.** Reuse loan/card domain allocations and contractual amortization where present; exact principal/interest/fees and date-specific overrides. Preserve existing constant APR approximation for incomplete inputs with visible assumptions; support effective rate changes, balloon, payment holidays, partial payments, early repayment fees and payoff cutoff only where configured. Do not infer contract permissions, fees or legal rules. Verify liabilities and reporting/native currency conversions.
- **P6-02 TODO — Debt strategies.** Preserve minimums/avalanche/snowball and lump sums; add fixed extra, periodic lump, cash surplus above reserve, target payoff date, refinancing and custom allocation. Generate dated proposed payment legs and updated future principal/interest schedule; replace baseline installments only in scenario to avoid duplication. Respect funding account, reserve, existing commitments and credit card cycles; show infeasible or approximation cases.
- **P6-03 TODO — Debt scenario integration.** Compare payoff date, total interest and fees, liquidity minima, reserve breaches, goal funding and released future payment cash. Explicit scenario overlay, no actual repayment; apply only confirmed planned changes with source authority and contract warning. Preserve contractual minimum if extra payment hypothetical, stop only when verified scenario balance zero. Test no-minimum outstanding and negative amortization.
- **P6-04 TODO — FIRE cash input.** Separate economic savings, cash surplus after principal, actual investable contributions and net worth growth. Use near-term forecast and explicit contribution decisions, not automatically assume all surplus invested. Transition transparently to longer-term monthly/yearly assumptions, avoid duplicate near-term goal/debt/income events. Preserve existing 1,500-path seeded real-value simulation and user settings; verify previous advanced-planning audit.
- **P6-05 TODO — Life timeline and scenarios.** Reference existing goals, debt plans and explicit income/expense changes. Support retirement/early/partial/Coast scenarios, reduced work, pension start/amount, inflation, real vs nominal, tax assumptions only if configured, portfolio selection and major life events. No automatic entitlement or retirement guarantee. Real/nominal assumptions consistent, no duplicate life event and goal. Scenario IDs compatible with Forecast overlays.
- **P6-06 TODO — Sensitivity and reporting.** Compare outcomes, depletion probability conditional on model, contribution sensitivity, income/expense/return assumptions and debt effects. Retain accessible fan chart and table, reproducible seeds, sample size and explicit model limitations. Do not present simulated returns as cash or guaranteed outcomes. Independent numerical checks for zero return, zero volatility, pension delay and negative cash.

### Phase 7 — Tasks, automation and accuracy

- **P7-01 TODO — Financial Action Center.** Preserve task board/list, ordering, custom reminders and manual tasks. Add deterministic source-linked issues for shortages, missing account, overdue/ambiguous payment, tax, loan discrepancy, estimate overrun, budget warning, goal underfunding, subscription renewal/price, stale data. Dedup stable issue keys and severity by financial impact, deadline and blocking status; user controls dismiss/snooze. Completing task does not settle obligation. Derived issue resolves only when source condition clears.
- **P7-02 TODO — Recurring workflows.** Optional templates for monthly review, annual plan, tax prep, insurance renewal, quarterly subscription review and loan verification. Stable recurrence, idempotent creation and completion history. Use shared notifications; no unsolicited external delivery, no private financial amount in notification by default. Deep links to source and explicit actions; no auto posting or budget-to-forecast automation.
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
| D-04 | Manual allowance mode default, optional explicit auto-consumption with strict eligibility | PROPOSED IMPLEMENTATION; preserve legacy semantics |
| D-05 | Forecast-only override layer preserves contractual facts and actual Ledger | PROPOSED IMPLEMENTATION; verify existing architecture |
| D-06 | No automatic external financial actions, no fictional actuals | REQUIRED SAFEGUARD |
| D-07 | Persistent scenario overlay and source revisions | PROPOSED IMPLEMENTATION |
| D-08 | Warrant tax native currency: optional `PaymentTerm.currency`, legacy terms flagged, no amount conversion (ADR-001 §6) | USER APPROVED 2026-12-08 (recommended option) |
| D-09 | Savings APY/market growth: keep in projected total, bridge separately, exclude from cash floor/safe-to-spend; credited-only as opt-in (ADR-001 §6) | USER APPROVED 2026-12-08 (recommended option) |
| D-10 | Overdue recurring beyond lookback: commitments-register exposure, forecast cash unchanged unless included (ADR-001 §6) | USER APPROVED 2026-12-08 (recommended option) |
| D-11 | Single override authority: extend `recurringTransactionOverrides` (ADR-001 §2) | PROPOSED IMPLEMENTATION |

### Phase status

0 DONE (2026-12-08, see docs/audits/planning-3-0/PHASE0_ASSESSMENT.md); 1 GATE PASSED, 3 items carried (2026-12-09); 2 IN PROGRESS (P2-01 done; P2-02 slices 1–2, 2026-12-09); 3 TODO; 4 TODO; 5 TODO; 6 TODO; 7 TODO; 8 TODO.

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

### Phase 1 — gate and handoff (2026-12-09, uncommitted on `feat/planning-3-0`)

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

### Phase 2 — P2-01 slice 1 (2026-12-09, uncommitted on `feat/planning-3-0`)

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

### Phase 2 — P2-02 slice 1 (2026-12-09, uncommitted on `feat/planning-3-0-calendar`)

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
  - Account pages: they list series, not occurrences (the card page's recurring list, loan schedules), so they need occurrences first.
  - An impact preview inside the editor before saving.
  - Previewing single vs. future-series edits.

