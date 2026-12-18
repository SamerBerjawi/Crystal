# Crystal Accounts & Transactions 3.0 — Financial Integrity & Automation

Master implementation specification and living roadmap

Repository: https://github.com/SamerBerjawi/Crystal
Source audit reference: `fc78454f165e327f9d2d71c1a10bf0269ab3e93c` (main). Revalidate on current authorized baseline. Do not branch from an obsolete revision merely because it was audited.
Repository destination: `docs/CRYSTAL_ACCOUNTS_TRANSACTIONS_3_0_ROADMAP.md`
Companion specification: `docs/CRYSTAL_PLANNING_3_0_ROADMAP.md`.

## 0. Mission and binding decisions

Make Accounts and Transactions the trustworthy, explainable, user-controlled financial foundation for Planning 3.0. Preserve Crystal's existing architecture, financial data, user workflows and self-hosted operation. This is an incremental upgrade, not a rewrite or a migration to enterprise double-entry accounting. Every actual financial movement must have a consistent balance effect, economic classification and traceable relationship to relevant commitments. Every account must expose its effective balance, lifecycle, currency and access semantics. Automate repetitive work, never remove control.

### Binding decision A — No mandatory bank balance reconciliation

The user intentionally edits some imported transactions. Minor discrepancies between bank-reported balances and Crystal's effective balances are expected and acceptable. Crystal is a personal financial model, not a bank mirror. Exact agreement with an external statement is not a definition of correctness.

- Preserve existing bank sync modes: transactions only, balance only, both, and existing date-range controls. Preserve existing effective-balance semantics until verified and any change explicitly approved.
- Optional display of last reported bank balance, its timestamp/type, and Crystal effective balance is permitted as neutral information. No mandatory difference calculation or reconciliation workflow. No warning, health penalty, queue item, task, forecast uncertainty penalty or blocking condition solely because these two balances differ.
- Do not introduce a bank statement balance reconciliation workspace, reconciled-period locks, mandatory balance checkpoints, automatic discrepancy-driven adjustment transactions or historical repair to force agreement. These are OUT OF SCOPE, not deferred enhancements.
- Preserve manual account adjustments, transaction corrections and explicit balance refreshes. Support durable manual balance overrides where applicable. Explain whether an explicit balance refresh will reset an anchor or override; require confirmation when it would replace a protected value. Do not infer the bank balance should always win, nor permanently disable a user's chosen balance updates.
- A balance-only sync may update an observation; the effective balance follows the user's chosen policy. Do not count imported movements twice when changing a balance anchor. Do not apply a bank observation as a fictitious deposit, withdrawal or adjustment.
- Internal arithmetic, transaction identities, currency validity, authorization and cross-module consistency remain mandatory. Genuine structural defects, stale synchronization, invalid balances and orphaned links may be diagnosed independently of bank-versus-Crystal discrepancies.
- Statement **transaction imports**, credit card statement **liability reconciliation**, and transaction-to-obligation matching remain in scope. These are different from reconciling a checking account to a bank statement closing balance. Optional opening dates or historical evidence may be retained, but do not require checkpoints or reconciliation to use an account.

### Binding decision B — User control and source provenance

Manual creation, editing, posting, deletion, suppression, reassignment, matching, unmatching, splitting, combining, reversal, partial settlement and restoration must remain available where financially meaningful. Imported data is evidence, not an immutable mandate. Keep source facts separate from effective user-controlled fields. Protect confirmed edits from sync, rule reapplication and regeneration, including manual amount, currency, date and account corrections with validated financial impact. Do not equate manual override with changing a bank's facts or an actual contract. Explicitly editing a source/contract is different from editing a projection. User-confirmed suppression survives reimport and reconnect; make restore/reimport an explicit action. Preserve user-created values, including explicit null/empty fields where supported. All destructive and compound changes need authorization, atomicity, conflict checks, a clear scope and safe recovery. No blanket prohibition on correcting historical records.

### Binding decision C — Planning 3.0 compatibility

Read the companion roadmap. Budgets are independent spending limits, possibly across personal, joint and card accounts. Creating/changing/deleting budgets must never automatically affect forecast movements. Historical spending analytics can suggest a user-approved account-specific recurring allowance, never silently generate one. Preserve explicit estimated weekly recurring payments, including manual management and optional user-enabled consumption matching. Forecast overrides for amounts, dates, accounts, skips, suppression and manual resolution remain authoritative over projected values while actual ledger evidence determines actual cash. No competing forecast engine, payment posting path, obligation allocation store or override authority. Forecasts use Crystal's effective balances, not necessarily reported bank balances. Never treat a future projection as a booked transaction merely because its date passes.

### Other exclusions

No mandatory AI, paid API, new subscription, bank transfer execution, trading, automatic repayment, external subscription cancellation, invasive location tracking, full HR/business accounting, or new mandatory cloud dependency. No full redesign of Investments, Reports, Home, Tax Pack, Trips, Invoices or Settings; only narrow integration adapters and regression fixes necessary for this workstream. Preserve existing unrelated features. No live financial data repair, production deployment, or real bank calls during development/testing.

## 1. Execution protocol and dependency coordination

Read repository instructions (AGENTS, CLAUDE, README, architecture, design system, migrations, tests and audit handoffs). Inspect actual stack and commands. Review current main, active authorized branches, open PRs and Planning 3.0 implementation status. Identify changes already delivered and do not duplicate them. Work on an isolated branch from an authorized baseline, preserve local changes, do not merge/deploy or operate the live NAS database. Use synthetic fixtures, stub bank responses and isolated PostgreSQL. Never expose real financial data, credentials or sensitive attachments in screenshots, commits, logs or external services.

Phase 0 is an independent verification gate. Reproduce the audit findings or classify them as already fixed, conditional, product decisions, or not applicable with evidence. Inventory all routes, tabs, account types and actions; preserve all entry points and existing deep links. Confirm shared workstream ownership before changing balanceEngine, loan/card allocations, saveTransaction, sync, recurring override or reconciliation APIs. If Planning is active, coordinate branch order or use its authorized shared implementation; avoid simultaneous incompatible schema changes. If a dependency is not available, define a backward-compatible adapter or stub only where safe; document the blocker, continue independent work, and do not claim integration complete. Read and preserve previous financial integrity decisions, including rule precedence decisions D-105 and previous mortgage/decimal/warrant fixes. Present material semantic changes and migration options for approval before irreversible changes. Routine compatible implementation can proceed within approved scope.

Use the roadmap as living source of truth. Task statuses: TODO, IN PROGRESS, DONE, ALREADY EXISTS, BLOCKED, DEFERRED, OUT OF SCOPE. Update before and after every task; DONE requires actual evidence, ALREADY EXISTS requires verified acceptance, DEFERRED requires documented justification and user approval. A failing or unrun test is not a pass. A phase gate includes functional, financial, persistence and regression evidence. Commit incrementally according to repository conventions; do not merge or deploy. Record architectural decisions, test commands/results, screenshot paths, changed files, migration behavior, residual risks, and next task. Priorities establish order, not permission to omit scope.

## 2. Source baseline and audit register

Audit was targeted source review, not exhaustive runtime or backend verification. The following findings include confirmed code observations, conditional risks, and architectural gaps. Preserve the IDs even if already fixed or superseded. Source paths are relative to the audit reference; locate moved files in current checkout.

Reviewed entry points: `pages/Accounts.tsx`, `pages/AccountDetail.tsx`, `pages/Transactions.tsx`, `pages/Rules.tsx`, `pages/Merchants.tsx`. Supporting components: `components/accounts/{AccountShell,AllAccountsView,CashLayouts,CreditCardLayout,DebtLayouts,AssetLayouts,InvestmentLayouts,ActivityView,ConnectionsStrip,HubSummaries,AccountMoneyFlow,DebtPayoffPlanner,MortgageAmortizationChart}.tsx`, `components/AccountPanels`, `components/ReviewQueue.tsx`, `components/LedgerTable`, transaction forms and detail components. Models: `utils/{accountsModel,accountPagesModel,accountDetailModel,accountForm,balanceEngine,creditCardModel,loanMath,transactionsLedgerModel,transactionForm,transactionChanges,rules,rulesModel,merchantModel,merchantTrends,ruleSuggestions,enableBankingMapper,importParsing,importWizardModel}.ts`. Hooks: `hooks/useEnableBankingSync.ts`, `hooks/useTransactionLedgerActions.ts`, `hooks/useTransactionMatcher.ts`; inspect persistence, revision checks, database constraints, access controls, save/delete paths, provider connection handling, imports and relevant tests. Review `docs/audits/transactions-automation/HANDOFF.md` and prior financial integrity audit documents.

| ID | Priority | Status | Finding / required disposition |
|---|---|---|---|
| ACC-01 | P1 | CONFIRMED → D-AT-08 | Accounts.tsx main tabs exclude closed accounts. Determine net-worth scope; preserve residual balances and historical ownership while keeping active list usable. |
| ACC-02 | P1 | CONFIRMED | Visibility, includeInAnalytics, financial ownership and net-worth/forecast inclusion require independent semantics and compatible migration. |
| ACC-03 | P1 | CONFIRMED | AccountDetail.tsx handleSaveValuation sets balance to entered historical valuation regardless of date. Current value must derive from latest valid effective valuation. |
| ACC-04 | P1 | PARTIAL | accountPagesModel valuedAssetAt falls back to current value before historical coverage. Show unknown/estimated, not fictional historical fact. |
| ACC-05 | P3 | PRODUCT DECISION (A) → D-AT-10 | Bank observation versus effective balance: **revised user decision**. Preserve existing balance sync; optional neutral provenance and explicit manual override policy only. No discrepancy workflow, warning, lock, or automatic adjustment. |
| ACC-06 | P1 | CONFIRMED | useEnableBankingSync updates currency with bank balance. Detect currency conflicts and require explicit safe conversion/mapping; never silently reinterpret existing native amounts. |
| ACC-07 | P1 | CONDITIONAL | Sync writes transactions, account balance and connection metadata separately at UI level; verify server atomicity/retry and partial success. |
| ACC-08 | P1 | CONFIRMED | Historical histories walk back from today's balance; indicate known coverage/opening boundaries where available, no mandatory checkpoints. |
| ACC-09 | P1 | PARTIAL | Balance corrections must be distinguishable from income/spending, market adjustments and cash events. |
| ACC-10 | P1 | CONFIRMED (severe) | Account delete/close dependency and financial-impact preview needed. |
| ACC-11 | P2 | CONFIRMED | Account-to-Ledger navigation uses mutable account names in some paths; stable IDs, compatible old links. |
| ACC-12 | P2 | CONFIRMED | Historical charts need explicit FX methodology, actual settlement versus current reporting values. |
| ACC-13 | P2 | PARTIAL | AccountDetail memoizes date windows on mount; refresh on local day change/visibility. |
| ACC-14 | P2 | CONFIRMED | payoffPath/interestAlong simplify monthly rates; label and integrate contractual debt strategy engine. |
| ACC-15 | P2 | CONFIRMED → D-AT-09 | Ownership costs and rent need explicit link to Planning commitments without creating them automatically. |
| TXN-01 | P1 | CONFIRMED | computeLedgerSummaryTotals excludes split/combined parents for flow totals but not category totals; test full/filtered hierarchy. |
| TXN-02 | P1 | CONFIRMED | Ledger summaries do not independently enforce actualAnalyticsTransactions semantics; separate booked/pending/future/reversal views. |
| TXN-03 | P1 | CONFIRMED | Rules.tsx writes preference history separately from transaction changes; verify atomicity and truthful success. |
| TXN-04 | P1 | CONFIRMED | Rule undo must preserve newer user edits; inspect buildRevert and revision guards. |
| TXN-05 | P1 | CONFIRMED | rules.ts RuleTarget lacks currency; amount thresholds compare raw units. Preserve legacy semantics until explicit migration; support native currency/rate-defined comparisons. |
| TXN-06 | P1 | CONFIRMED, pinned → D-AT-11 | applyRules destination merchant filing only runs when original filing did not match; review D-105 and define deterministic precedence with approval for changed behavior. |
| TXN-07 | P1 | CONFIRMED | Arbitrary new RegExp execution needs bounded/safe evaluation. |
| TXN-08 | P1 | CONFIRMED | Sync fallback fingerprint and occurrence suffix matching need one-to-one allocation tests, stable genuine identical purchases and provider IDs. |
| TXN-09 | P1 | CONFIRMED | Pending-to-booked transition and changed identifiers/amounts require verified lifecycle handling. |
| TXN-10 | P1 | CONFIRMED | collectReversedTransactionIds uses opposite sign, equal amount and date window; unique candidate may be unrelated. Preserve explicit evidence and distinguish suggestion. |
| TXN-11 | P1 | PARTIAL | Transfer conversion and bulk operations must be atomic, preserve counterparts and relationships. |
| TXN-12 | P1 | PARTIAL | Deleted import suppression must survive devices, reconnect and fallback identity changes. |
| TXN-13 | P2 | ALREADY FIXED (TX-004); label gap | Merchant branch stamping can imply unverified historical purchase locations; preserve opt-in and missing-evidence guards. |
| TXN-14 | P2 | CONFIRMED | Rules dismissedSuggestions is component-local; durable dismissals. |
| TXN-15 | P2 | CONFIRMED | Rule history capped in preferences; shared durable audit with explicit retention. |
| TXN-16 | P2 | CONFIRMED | Merchant aliases, processors, services, brands and branches need stable distinct identities. |
| TXN-17 | P2 | CONFIRMED | Mutable account/category names in filters and links need stable identities and compatibility. |
| TXN-18 | P2 | CONFIRMED | Review, categorization, booking and financial reconciliation are distinct states. |

Prior audit handoff references TX-001 mixed-currency queue total (EUR 100 + USD 110 at EUR .90 = EUR 199), TX-002 complete decimal parsing and decimal comma, TX-003 merchant precedence, TX-004 branch location opt-in and evidence preservation. Verify prior implementations, don't regress them. Planning regressions: paid obligations remaining open, terminal expired warrant installments, installment selection by actual date, decimal principal/interest entry. Treat these as mandatory cross-workstream gates, not claims that current code still fails.

Phase 0 evidence for every disposition (source line or fixture) is in `docs/audits/accounts-transactions-3-0/PHASE0_ASSESSMENT.md` §3. All prior fixes listed above were verified to hold on 2026-12-09.

The Status column above is the Phase 0 disposition and is not updated as work lands. What each phase fixed is recorded on the task lines in section 4 and in the gate entries ("Audit IDs fixed") of the living evidence log. Still open at the time of the Phase 8 checkpoint: TXN-16 (stable merchant identities, AT-705), TXN-17 (category ids, waiting for approval), ACC-07 server side (AT-204, waiting for approval).

## 3. Architecture and canonical semantics

### Ownership contract

| Domain | Owner |
|---|---|
| Account identity, type, status, scope, effective balance policy | Accounts |
| Actual financial movements, corrections and relationships | Ledger/shared transaction service |
| Provider observations, identities, pending evidence and consent | Bank sync |
| Native balance effects, actual analytics eligibility, currency and rounding | Shared balanceEngine and existing currency utilities |
| Statement liability, settlement allocation | Credit card engine |
| Contractual schedules, actual principal/interest/fees | Loan engine |
| Asset valuation and ownership history | Assets |
| Merchant identity, aliases, optional verified enrichment | Merchants |
| Categorization and rule execution | Rules |
| Matching actuals to financial obligations | Shared reconciliation/allocation engine coordinated with Planning |
| Open commitments, forecast overrides, explicit allowances, reserves and scenarios | Planning 3.0 |
| Investment positions, warrant records | Existing Investments domain |
| Reporting, Home, Ask Crystal | Consumers, not alternative engines |

Use existing models and persistence first. Introduce additive tables/fields only where requirements cannot be satisfied safely. Prefer adapters and pure shared functions over parallel calculations. Authoritative APIs must receive explicit as-of date, scope, native currencies and rate policy. UI visibility/filtering cannot change underlying allocation or balance effects. Same inputs produce the same results in all pages. No accidental feedback loops: source mutation invalidates derived results; recomputation never writes a new source event unless explicitly authorized. Establish a shared operation ID and source/target identifiers across modules, and transactional outbox or equivalent durable invalidation if needed.

### Transaction model

Inventory existing fields and keep compatible representation. A logical transaction may include several native-currency account legs, immutable or revisioned provider evidence, effective user fields, source transaction identifiers and aliases, occurrence references, financial lifecycle, review state, categorization state, reconciliation allocations, ownership, account and category IDs, merchant ID and raw merchant, original purchase and settlement amounts, booking and value dates, pending status, field locks, reversal/refund links, split/combined relationships, asset/goal/obligation links, operation revision and audit provenance. Do not force unsupported source fields to exist; unknown stays unknown. Preserve native amounts and raw evidence to the extent permitted by retention policy. No need to migrate to a formal double-entry schema if existing structures satisfy invariants.

- Balance effect and economic effect are separate. A card purchase increases debt and is spending; a card settlement reduces cash and debt but is not another expense. Mortgage total reduces cash, principal reduces liability, interest and fees are economic expenses. A virtual reservation changes available allocation, not cash. Market valuation changes affect value, not operating cash.
- A split parent represents one account balance movement; children partition analytics and allocations. A combined parent is display/grouping, not additional movement. Define filter behavior for showing parent, child, or subset without changing actual totals. Never duplicate parent and child in totals.
- Internal transfer legs preserve account-specific effects; aggregated scope containing both legs is neutral except separately identified fees/FX valuation. A transfer across the selected scope boundary is a scope movement, not automatically external income/expense. Support in-transit timing without inventing receiving funds. Match one-to-one or explicit multi-leg allocation with conservation.
- Pending and future confirmed rows are not current booked actuals. Preserve existing future ledger support and as-of calculation; distinguish explicitly entered future movements from projections. Pending exposure can affect available balance if policy supports it, but never book twice upon settlement.
- Reversals differ from refunds and chargebacks. Preserve actual cash legs; net economic analytics according to documented policy. Prefer explicit provider relationship; ambiguous opposite-amount candidates require review. Reversal of a settlement reopens only its allocated obligation, preserving user suppression and showing conflicts.
- Actual transactions remain editable through explicit authorized actions. A mark-paid/manual resolution without a transaction is not booked cash; link or explicitly post if desired. Forecast deletion/suppression does not delete actuals or contracts. Real deletion must invalidate affected allocations, balances, analytics and forecasts.

### Balance semantics without mandatory reconciliation

Document existing storage conventions (whether account.balance is current effective balance, anchor plus movements, includes future transactions, etc.) before refactor. Do not switch to a new opening-balance convention without migration proof and approval. Distinguish observed bank booked/available balances (optional, provider-specific), effective Crystal balance, pending exposure, reserved amount, accessible cash, credit headroom, valuation and debt. A provider observation is not a transaction. Effective balance may intentionally differ from reported bank value. Preserve explicit refresh policy and adjustments; manual locked balances remain locked until user resets or confirms replacement. Transaction edits still have their intended balance effects under that policy; a lock is a policy protecting external refresh, not an excuse to ignore new authorized Ledger movements. Provide preview for any rebase. No discrepancy-based remediation or warning. Show history coverage and unknowns where useful without forcing checkpoints. Closed accounts with residual balances need lifecycle visibility; this is not bank reconciliation.

### Currency and precision

Keep account native currency, original purchase currency, settlement currency, actual settled amount, source FX rate, optional dated reporting rate, reporting currency and rate timestamp distinct. Prefer observed settlement for native balances. A present-day quote must not rewrite actual historical debits. Missing rates yield unavailable/partial reporting, not assumed parity. Use existing safe arithmetic and currency precision; verify rounding for 0/2/3 decimal currencies supported by repo, no binary floating accumulation or arbitrary 2dp truncation. Rule thresholds must declare currency scope or explicit legacy native-unit semantics; conversion requires known rate policy. Historical reporting conversions must be documented and distinguish estimated/current-rate history from historical-rate history. Preserve source/native legs and separately identify fees. Currency change on connected account requires explicit review and migration, never silent reinterpretation.

### User locks, audit and concurrency

Reuse lockedFields, deletedSync, transactionChanges and existing revision mechanisms. Distinguish source evidence, effective override and scenario-only override. Define field precedence: source evidence retained, user locks protect effective metadata, validated actual/financial relationships control balance effects, ordinary rules cannot mutate financial identity. Manual financial correction is a separate authorized operation with impact preview. Provider changes on locked fields surface a neutral reviewable conflict without silently replacing user values; no bank-balance discrepancy alert. Unlocked fields may refresh. Reset field to source is explicit. Durable tombstones scoped to user, provider identity and stable account mapping survive reconnection; review fallback identity ambiguity, don't suppress genuine new identical purchases.

Audit events record actor, operation ID, timestamp, entity/version, source, changed fields and necessary before/after values, affected relationships, outcome and reversible metadata, respecting retention and deletion policies. No full payload dumps, secrets or indefinite duplication. Atomic mutations include audit and relationship changes. Undo uses compare-and-swap or field-level revision checks; show conflicts and never blindly replace newer edits. Retries idempotent. Access checks server-side for every affected row, attachment and relationship. No cross-user data leakage through history, search, preview, export or jobs.

## 4. Implementation phases and task ledger

Each task below is mandatory unless explicitly out of scope. Use the existing implementation where verified. Acceptance IDs refer to section 6; each task needs relevant automated and/or browser evidence.

### Phase 0 — Independent baseline and coordination

- [DONE] AT-001 — Inventory navigation and all account detail layouts (checking, savings, cards, mortgages, loans, property, vehicles, other assets/debts, investment account shells), Ledger, Queue, Rules and Advanced, Merchants/institutions, import/export, bank settings and every available action. Capture route and data ownership map; preserve existing functionality and URLs. Audit all 33 findings, inspect current main and prior fixes.
- [DONE] AT-002 — Read Planning 3.0 roadmap and its branch status. Produce shared ownership matrix including posting, matching, overrides, balances, credit card and loan allocation. Resolve branch sequencing and compatible migration IDs; identify integration fixtures and outstanding dependencies. Record user decisions A–C as binding.
- [DONE] AT-003 — Baseline existing tests, typecheck, lint, build, database integration and browser flows. Inspect actual repo scripts; record exact output and known baseline failures. Capture synthetic screenshots of every tab and representative account detail at mobile/tablet/desktop, light/dark. Benchmark representative Ledger sizes and sync batches.
- [DONE] AT-004 — Document financial semantics and migration plan: balance storage, pending/future records, splits/combines, native FX, transfer signs, loan/card allocations, ownership and permission model, existing locks/tombstones. Present incompatible semantic choices before implementation. Define no-bank-reconciliation acceptance gate. Verify data backup/restore on disposable DB.

### Phase 1 — Financial Core 3.0

- [DONE — TXN-01/02: Ledger summary counts split/combined once, pending/future/corrections apart; ACC-09: one `isCorrection` test (balance or market adjustment) now used by 22 spending/income analytics that skipped only balance adjustments] AT-101 — Centralize balance and actual analytics semantics using balanceEngine, account models and existing shared helpers. Fix TXN-01/02 and ACC-09. Separate booked, pending, future, valuation and correction views. Parent/child filters do not multiply effects. Cover reversals and economic loan spending. Provide canonical account totals and traceable daily movements.
- [DONE (scoped) — `validateTransactionLinks` refuses saves/deletes that would break split/combined/transfer/loan links; existing ids (transferId, parentTransactionId, importId/sureId) are the native legs and source aliases, no new storage; single-user document so no cross-owner case] AT-102 — Model stable transaction and relationship identities with native legs, source aliases, status dimensions and allocation limits. Validate split/combined/transfer/refund/loan/card/goal links. Reuse existing storage; additive migration only if required. Reject broken or cross-owner links. Do not silently detach links on edits.
- [DONE — D-AT-10 per-account balance policy; bank report kept as neutral `bankObservation` shown in Details; switching back to bank asks first; ACC-08 "Recorded from … / opened earlier" coverage note in Activity] AT-103 — Establish effective balance/observation policy, ACC-05 revised, ACC-08 and ACC-09. Preserve manual adjustments, explicit sync behavior and intentional discrepancies. Neutral source metadata, no balance difference alerts. Safe preview for manual anchor changes and source refresh; historical coverage indicators, no mandatory checkpoints.
- [DONE (scoped) — ACC-06 sync never rewrites account currency or applies a foreign-currency balance; ACC-12 "shown at today's exchange rates" note; missing rates listed in Ledger summary (no 1:1 guess). TXN-05 stays with AT-701 per Phase 0 disposition] AT-104 — Implement currency-safe arithmetic and reporting provenance across account and transaction models. Fix ACC-06/12, TXN-05 and prior TX-001. Preserve native currency and actual settlement; explicit missing rates; validate cross-currency transfers/fees, statement and loan allocations, amount input and precision.
- [DONE — locks cover merchant/description/category/amount/date; bank values kept in `bankSource`; "Your changes" panel with "Use bank value"; explicit unlock is not re-locked; rules skip locked fields and say so. Account moves are never overwritten by sync (syncFill does not touch accountId)] AT-105 — Consolidate protected effective fields, source evidence, durable tombstones and restoration. Reuse existing lockedFields/deletedSync; test amount/date/account/category/merchant/location corrections, explicit clearing, reconnect and resync. Coordinate projected overrides with Planning rather than replicate them.
- [DONE (scoped) — one write path (`handleSaveTransaction`) confirmed for all saves; it returns false when it refuses; rule apply/undo and transfer match succeed only after the save; server optimistic concurrency (409) unchanged. Account delete orphaning legs (ACC-10) stays with AT-304] AT-106 — Atomic mutation service for transaction save/edit/delete/post, split/combine, transfer conversion, match/unmatch and bulk operations. Version checks, idempotency, permissions, consistent derived invalidation and truthful success/error. Verify all save paths including account detail and imports; no duplicated write paths.
- [DONE — TXN-03/04: rule undo reverts only fields still holding what the run set; transfer-match undo refuses if a leg changed; TXN-15 retention 90 days, floor 10 runs / 500 lines, ceiling 100 / 5,000] AT-107 — Shared durable audit trail and conflict-aware undo (TXN-03/04/15). Migrate bounded rule history only with evidence, preserve useful existing entries. Document retention, version-aware field undo, failure rollback, actor/source and operation links. Do not require immutable history to prevent explicit correction.
- [PARTIAL — ID-based account→Ledger links (names still accepted); card page date refreshes at local midnight; at3.spec helpers and synthetic fixtures. ACC-02 inclusion fields moved to AT-402 (Phase 4) where D-AT-08 needs them; TXN-17 category ids need a migration, proposed for AT-402/701] AT-108 — Shared lifecycle and stable scope contracts. Separate financial ownership/share, access permission, display, analytics and forecast/net-worth inclusion. Refresh as-of date at local midnight and visibility. ID-based deep links, backward compatibility. Add cross-module test helpers and deterministic synthetic fixtures.

### Phase 2 — Bank sync and universal imports

- [DONE (scoped) — connection card shows per-account last result (new/updated/deleted kept out), the error and a Retry button, history start, balance-not-updated note; account numbers stay masked (last four); sync modes unchanged; no discrepancy anywhere] AT-201 — Connection Center: reuse Enable Banking setup, account mapping and consent handling. Show status, last successful sync, available history, linked accounts, import counts, errors and retry. Preserve transaction-only, balance-only, both and range sync modes. No discrepancy warning or account reconciliation gate. Mask sensitive identifiers and credentials.
- [DONE — `utils/syncMatcher.ts` (extracted from the hook): bank ids match edited rows; fallback rows match as a multiset (identical purchases, repeated pages, replays); tombstones match by base id whatever the suffix; manual rows are never taken over (TXN-08, TXN-12)] AT-202 — Correct provider identity and deduplication (TXN-08/12): stable provider account namespace, sure IDs, fallback identity multiset/one-to-one matching, identical legitimate purchases, repeated pages, replayed batches, reconnect and account remapping. Preserve deletion suppression and explicit restoration. Ambiguous matches are suggestions, not destructive merges.
- [DONE (scoped) — a booked row under a new bank id settles the only pending row with the same account and amount within 10 days and keeps your edits; anything less certain is created with `settlesPendingId` and resolved in the detail panel ("Replace the pending one" / "They're different"); re-sent pending rows update in place; no expiry assumed (TXN-09)] AT-203 — Pending lifecycle (TXN-09): support booked transition with changed reference/date/amount, expiration and reversal where provider evidence exists. No unsupported expiry assumptions. Keep provider pending separate from effective booked records, preserve user metadata, prevent duplicate actual balance effect. Manual resolution available.
- [PARTIAL, remainder BLOCKED on approval — one account's failure no longer aborts the others; its cursor (lastSyncedAt) is kept; balance failures keep the balance and say so; a refused save fails the sync instead of reporting success (ACC-07). Open: server-side staged commit and background jobs (needs a backend design and approval)] AT-204 — Reliable sync pipeline (ACC-07): stage fetch/normalize/preview/commit or equivalent safe batches. Handle partial provider failure, pagination, rate limits, retries, stale responses, concurrent devices and refresh conflicts. Atomic per-commit boundaries, durable progress and accurate counts; do not advance cursor past failed data. Evaluate existing backend job support and provider consent before optional background jobs. Keep manual sync functional and label unsupported capabilities; no live bank calls in tests.
- [DONE — Phase 1 balance policy plus Phase 2: a failed balance request never zeroes or changes the balance; tests cover policy x mode x currency] AT-205 — Balance refresh policy and account mapping: retain reported observation type/time/currency, effective balance policy, future-offset convention and protected manual edits. Test balance-only/transaction-only/both with same input, intentional differences, currency mismatch and manual correction. Explicit refresh may rebase only as chosen by user; no automatic discrepancy adjustments.
- [PARTIAL — OFX/QFX, CAMT.053 and MT940 read into the wizard's rows (`utils/statementFormats.ts`), statements default to one account, pending CAMT entries skipped and counted. column choices are remembered per CSV layout in preferences (they follow you across devices; columns the file lost are dropped; latest 20 kept). Open: XLSX and PDF need a new dependency (BLOCKED on approval)] AT-206 — Universal import formats: inventory existing CSV/XLSX/JSON support; add missing supported OFX/QFX, CAMT.053, MT940 and reusable locale-aware CSV mappings. Support supported PDF statement tables where deterministic extraction reliable; uncertain rows require manual verification. Validate dates, signs, separators, native currency, headers, account mapping and duplicates. No fabricated rows or external upload by default. Import statements for transactions, not mandatory bank balance reconciliation.
- [DONE — confirm step classifies rows new / already in Crystal (skipped by default, so reimport adds nothing) / possible match (imported to the Queue); per-account balance change; undo keeps rows edited since import. saved mappings (AT-206); CSV exports (backup tables and the ledger) put your values in the usual columns and the bank's in bankMerchant/bankDescription/bankAmount/bankDate; every row has every column (the first row no longer decides). JSON backup format unchanged] AT-207 — Import preview and recovery: stage new, existing, possible matches, conflicts, invalid rows, skipped/suppressed records and exact effective balance impact. Saved mappings, reimport idempotency, selected rows, atomic application, operation-linked undo with protection for later edits. No hidden correction transactions. Export scoped records with clear raw/effective, native/reporting and logical/underlying row distinctions; preserve existing backup formats.

### Phase 3 — Ledger and Intelligent Reconciliation Center

- [DONE (scoped) — already there: advanced table, scatter/brush, bulk actions, density, Cmd+K search, ID-based account links and the separate pending/future/corrections summary (Phase 1). Added: saved views (name + filters, in preferences so every device has them; removed accounts and tags dropped on apply), Columns picker (hide account, category, location, tags; this device), J/K to move between rows, X to select, Enter to open. Fixed in passing: the 768 table had ghost columns and a squeezed Amount column. Not done: grouping other than by day; amount filter in a currency other than the main one] AT-301 — Ledger 3.0 responsive workspace: preserve existing advanced table, scatter/brush and bulk actions. Summary of booked flow with separately labeled pending and corrections. Stable account/category/merchant filters, saved views, configurable columns/grouping/density, search aliases/raw description, date and amount filter semantics with currency, tags and location where known. Keyboard navigation, mobile review and reliable selected/visible/total counts.
- [DONE (scoped) — one detail panel serves the Ledger, account pages and the Queue; it shows your values against the bank's (Phase 1), locks, the pending twin, receipts and a History of your edits (each changed field before and after; on the transaction, at most 20; sync and new rows add none; undo still works when a save added history or a lock). Use from Planning follows Planning's own phases] AT-302 — Shared transaction inspector/editor across Ledger, Accounts and Planning: source and effective fields, amount/date/account/currency, native precision, tags, category, merchant, notes, attachments, financial status, locks, relationships and audit history. Preserve fast add/duplicate/bulk workflows, recently used categories, shortcuts and explicit recurring-series creation. Never auto-create an estimate from ordinary spend.
- [DONE (scoped) — deleting shows each account's balance change and how many rows go (both sides of a transfer, split parts); editing shows each account's balance change before you save (amount, date, account, type, transfer conversion), from the same plan the save uses; the save still refuses anything that would break a link and the server still refuses a stale copy (409). Split/combine don't move a balance (parts sum to the parent). Allocation previews come with AT-305] AT-303 — Financial impact preview for significant edits, deletes, reassignments, split/combine, transfer conversion and loan/card allocation. Show before/after affected account balances, economic expenses, linked commitments and forecast consequences using canonical engine. No bank discrepancy check. Validate user-confirmed writes against current revisions; report stale preview conflicts.
- [DONE (scoped) — deleting one side of a transfer removes both sides on every page (it used to be refused from account pages); one shared rule (`expandDeletion`) for what a delete removes; transfer-match undo is conflict-aware (Phase 1); a transfer with other than two legs is reported in the Queue's Broken links; a transfer between currencies shows what left, what arrived and the rate you got (fee included). Not done: comparing that rate with the market rate on the day (needs stored historical rates). Account delete dependencies (ACC-10) are AT-406] AT-304 — Split/combined transactions and transfer integrity. Preserve parent/child sums, account legs, cross-currency fees, one-to-one and explicit multi-leg matches, in-transit handling and scope-aware reporting. Support unmatch, unsplit, uncombine, delete, manual correction and reversals without duplicating money. Bulk edits atomic; protect manually locked fields.
- [PARTIAL, BLOCKED on Planning P2-03 for the rest — TXN-10 closed: a refund pairs on its own only with evidence (same merchant, or one description inside the other); other unique matches are 'Money back' suggestions in the Queue; you link (`reversesTransactionId`, undoable) or reject (kept in preferences, so it doesn't come back on other devices). Open: shared allocation workspace with Planning (partial, many-to-many; Planning P2-03)] AT-305 — Matching and allocation workspace shared with Planning: actual-to-obligation, transfer, refund/reversal, manual-to-bank duplicate, card statement, mortgage and warrant payments. Evidence, candidate alternatives, partial and many-to-many allocations, currency limits, explicit user links and permanent rejected suggestions. Reevaluate on edit/delete/reversal. Never equate reviewed with paid. Respect override/suppression. No bank statement closing-balance reconciliation.
- [PARTIAL — new Queue types: Money back, Pending (pending/booked twins) and Broken links (reported, never repaired for you); fixed Queue rows on phones (content was 0px wide); keyboard review: ↑/↓ or J/K move, Enter does the card's main action, S skips (not inside fields, menus or dialogs); Duplicates: a manual entry the bank also sent (one candidate each way, same account and amount, ≤3 days, never a linked row); keeping the bank's copy removes yours and keeps your category, notes and tags; 'They're different' is remembered on every device. Open: merchant identity type, impact/urgency ordering, feeding Planning Tasks (with Planning)] AT-306 — Queue 3.0: separate review types for duplicates, transfer candidates, uncategorized, unresolved commitments, refund/reversal, merchant identity and structural errors. Show financial impact, urgency, evidence and context; no bank balance discrepancy items. Assisted/automatic/manual modes with explicit trusted policies; ambiguous matches remain reviewable. Persistent dismissed/rejected suggestions, bulk review preview, undo and keyboard confirm-next. Shared issues feed Planning Tasks, not duplicate alerts.
- [DONE — each day shows its closing balance in an account's activity and in the Ledger when it shows one cash, card or loan account; the balance comes from every transaction on the account, so search and filters never change it. Export asks what to save: rows shown, selected rows or all transactions, each with its count; the file name says which] AT-307 — Transaction relationships and running balances. Expose account register running balance with clear chronological/filtered semantics; full balance context even when display filters hide rows. Show cash effect versus expense/debt effect, related goals/allowances/commitments/assets, source status and audit. Export visible rows or full selected records explicitly; preserve historical access and access controls.
- [DONE (scoped) — receipts attach to a transaction from its detail panel through the existing encrypted document store (type sniffed, size and quota limits, your server only, nothing extracted); download and delete with confirmation; attaching never creates or changes a transaction. A document of a deleted transaction stays in the Tax pack for its year] AT-308 — Receipts and documents: reuse existing attachment services; link invoice/receipt/statement/loan document to relevant authorized record. Secure upload validation, storage, download and deletion, no external processing by default. Support manual attachment and reviewable extraction where supported; no silent transaction creation. Avoid orphan files and metadata leakage.

### Phase 4 — Accounts and Cash 3.0

- [DONE (scoped) — D-AT-08/ACC-01: a closed account with money left (or still owed) counts in the Accounts totals and has its own open 'Closed with a balance' group; closed accounts at zero stay folded under Closed. Since checkpoint 5 the same rule (`holdsMoney`) drives Dashboard, net-worth history, FIRE, runway and the Cash split. Cash tab 'Free to use': each cash account's balance less what goals hold in it, skipping money not available today, never below zero per account (no double counting with the other two figures). Reports scope ALREADY EXISTS: 'All accounts' uses `accountIdsIn(accounts, 'reports')`, one picked account filters to it (pages/Reports.tsx). Allocation ALREADY EXISTS as the Cash split bar. Carried forward: household scopes (see AT-402)] AT-401 — All Accounts Financial Position Command Center: accurate scoped assets, liabilities, net worth, liquid cash, reserved and unallocated cash, account counts and allocation. Preserve all active account groupings, investment account shells, attention strip and manual sort/grid/list preferences. Closed residual balances visible; current versus historical values labeled. No new bank difference attention.
- [DONE (scoped) — ACC-02: three separate choices per account, net worth / reports and spending / Safe to spend and forecasts (`inNetWorth`, `inReports`, `inForecast`), each falling back to the old `includeInAnalytics`, so untouched accounts behave as before; all 30 readers moved to `utils/accountScope.ts`; optional 'Your share (%)' scales net worth only (never assumed 50/50; the account keeps its full balance). Older app versions still read `includeInAnalytics`, which now follows reports. Carried forward with reason: personal/joint/other household scopes and deduplicating a joint account two people both track need multi-user data (Crystal stores one user's data; no sharing exists to dedupe); TXN-17 category ids moved to AT-701 (semantic migration, needs approval)] AT-402 — Ownership and inclusion: personal/joint/other household scopes, optional ownership shares (not assumed 50/50), distinguish access and economic ownership, deduplicate joint accounts in household totals. Separate display, analytics, net-worth and forecast inclusion. Preserve legacy settings via explicit mapping; enforce permissions server-side. Never expand data sharing from ownership labels alone.
- [DONE (scoped) — Cash tab shows card payments the bank hasn't booked yet ('Pending, not booked') next to the booked total, not in it; credit stays apart (Cards tab). Cash tab also shows 'Set aside for goals': each goal's saved amount in its destination account (else the one it pays from), capped at the target and at what the account holds; read-only, nothing moves, budgets untouched. Also 'Not available today': balances of fixed terms not yet matured and of accounts that need notice (in the total, just not movable today). The account-level low point already existed: Checking shows 'Lowest ahead' from forecastFromData (useAccountProjection), the same engine as Planning. Transfer suggestion: when Checking's forecast low goes below zero, the Cash runway names the open same-currency cash account with the most free money (after goals, skipping money not available today) that can cover it, the shortfall rounded up, by 3 days before the low (never in the past); 'Set up transfer' opens the usual editor prefilled; nothing is created until you save. Limit: donors in another currency are not suggested yet] AT-403 — Cash & liquidity: effective booked balances, pending exposure, accessible/restricted funds, reserve and virtual goal allocation from Planning, credit separate. Account-level upcoming low point and transfer suggestions consume Planning forecast; no competing engine. Donor-account reserves and transfer delays respected, suggestions only. Budgets remain independent.
- [DONE (scoped) — the per-type account pages (hero, Overview/Activity/Details, statement/loan/asset layouts, sync, adjust, linked accounts) already exist and are kept; added Transfer (starts a transfer out of this account in the shared editor) and 'Review N' (this account's unreviewed synced or uncategorised rows, opens the Queue). Activity tab has 'Open in Ledger' (Ledger filtered to the account by id); 'Review N' opens the Queue searched to the account's name. Forecast ALREADY EXISTS as a section, not a tab: Checking's 'Cash runway' (30 days ahead from forecastFromData, the Planning engine) and savings' 'Balance and projection'; a separate tab would repeat them] AT-404 — Unified Account Workspace: type-specific hero, overview/activity/forecast/settings and applicable statement/loan/asset detail. Quick add, internal transfer record, sync, adjust balance, linked obligations and transaction review. Reuse global editors and shared services; no bank balance reconciliation tab. Preserve existing charts, money flow, day calendar and account-specific layouts. Stable links into Ledger and Planning.
- [DONE (scoped) — rate changes saved from the form are kept as dated entries (`Account.rateHistory`, additive; the first change keeps the old rate for all earlier days), and each month's interest estimate uses the rate it had; the hero now shows 'Interest paid this year' (what the bank credited) with 'Plus about X earned, not paid yet' apart; estimates never become transactions or balance. Savings accounts take an optional notice period (`Account.noticeDays`, additive), shown on the account ('30 days' notice to withdraw') and counted as not available today. 'Plan interest' on a savings account with a rate opens the usual recurring form prefilled with a monthly 'Interest' income at the current estimate; saved only when you confirm, and the action hides once an interest income is planned for that account, so interest is never counted twice] AT-405 — Savings account intelligence: effective-dated rate/credit schedule, accrual versus credited interest, restrictions, notice periods, optional explicit income forecast commitments. No automatic cash from accrued interest, no duplicate interest credit. Retain manual management and existing settings.
- [DONE (scoped) — ACC-10: the delete dialog (Accounts, account page, Investments) lists the balance leaving your totals, what goes with it (transactions, schedules, bills), the other sides of its transfers that stay on their accounts as plain payments, and accounts, goals and a bank link that stop pointing at it; the delete does exactly that (before, transfer partners were left half-linked, settlement/loan/lease links dangled, and an account without a symbol could match unrelated investment rows). Closing from the account form now asks 'Closed on' (today by default) and keeps it as `Account.closedOn` (additive), shown in the account header; reopening clears it; menu closes elsewhere record today. A closed account at zero can be archived (`Account.archivedOn`, additive) from its account page or the list menu; it moves from Closed to a collapsed Archived group with its history intact; Unarchive or Reopen brings it back; one with money left can't be archived because it still counts. An open account with history but nothing in a year shows 'No activity since <month>' in the list (display only, keeps counting). Deleting shows 'Undo' for 15 seconds: it puts back the account, its transactions, schedules, overrides, bills, investment rows and links, but only where nothing changed since (a record only if its id is gone, a link only if the field is still empty), so later edits win. Limit: recovery lasts while the message is shown; there is no server-side bin] AT-406 — Account lifecycle: hide, dormant, close, archive, reopen and explicit delete. Effective dates, dependency preview (balance, pending, transfer legs, bank mapping, card/loan relationships, goals, subscriptions and commitments), preserve history, resolve or explicitly handle dependencies. No silent zeroing or cascade deletion; authorization and recovery. Closing a residual balance is reviewable but not prohibited solely by bank discrepancy.

### Phase 5 — Cards and Loans 3.0

- [DONE (scoped) — the card page already had what is owed now, limit and headroom ('Available', never in cash totals), the current cycle, the statement to pay with its due date and pay-from account; added: holds the bank hasn't booked ('Plus €X pending, not booked', not owed until booked, A76) and a plain note that purchases are spending when made and paying the card is a move, never spending again (A72). Engine checks A72-A77 in tests/unit/at3Phase5.test.ts] AT-501 — Credit card overview: outstanding booked liability, pending authorizations, credit limit/headroom, current cycle, closed statement balance, due date and settlement account. Explain card spending versus cash settlement, prevent duplicate expense. Preserve existing card layouts/styles and statement calculation; available credit never counted as cash.
- [PARTIAL — the statement engine (creditCardModel.reconcileCreditCardStatements) already handles partial and multiple settlements, overpayment carried as credit, refunds, reversals, older unpaid statements and pre-window opening debt (financialCoreIntegrity R04-R10, REVIEW-005/006; A73-A75 added). Card transactions import through the existing OFX/CAMT/MT940 statement import. Not done: keeping the bank's printed statement figures as evidence beside the calculated ones, and verifying cross-currency settlement end to end] AT-502 — Statement lifecycle: extend creditCardModel with verified statement evidence/import, original/current calculated/overridden amounts, historical cycles, fees, interest, refunds, partial settlements, payment allocation and outstanding exposure. Handle pre-window opening liability, payment before due/closing, overpayment, multiple statements and cross-currency settlement. Import of actual card statement is in scope, not mandatory bank closing balance reconciliation. Unknown statement values remain unknown; user may edit and restore.
- [PARTIAL — 'Change expected payment' on the card page opens Planning's own override dialog (amount, date, paying account, skip, leave out of forecast, resolved, reset; revisioned, conflict-checked) for the next card payment; Schedule shows card payments read-only and pointed here. Only the remaining settlement is forecast (A73). Not done: installment purchases, several payment sources per statement, benefits] AT-503 — Card controls and additional features: statement editor, override expected date/amount/account, post/link/unlink payment, partial settlement, suppression and undo using Planning shared override path. Installment purchases, foreign currency settlement, multiple payment sources, annual fees/benefits and history; benefits secondary. Do not claim rewards automatically. Ensure credit card liabilities feed only remaining settlement cash movement.
- [ALREADY EXISTS (scoped) — loan page: contract schedule (generateAmortizationSchedule), next payment, payoff date, principal and interest paid and to come, overpayment planner labelled as an estimate that changes nothing (ACC-14), collateral equity and loan-to-value. Not done: rate history, refinancing links, balloon payments] AT-504 — Loan workspace: original/current contractual schedule, actual repayment ledger, effective forecast overlay, principal/interest/fees, next installment, maturity and payoff comparison. Reuse loanMath and amortization infrastructure. Separate contractual facts from hypothetical repayment, date/amount override and posting. Support rate history, refinancing links, balloon, payment holiday, early repayment/fees, collateral and LTV where known.
- [ALREADY EXISTS + fixed — Payment plan tab: edit one payment, defer (full or interest only), extra principal, post a payment; tests M01-M19, REVIEW-002/004, earlyPayment. Fixed: pasted payments with decimal commas were split at the comma (1650,00 read as 1650 and 0); totals must now equal principal + interest; paid installments are never overwritten. Not done: an audit trail of loan edits] AT-505 — Editable amortization schedule and payment allocation: exact-date/explicit installment identity, decimal principal/interest/fees, partial and extra principal, explicit override, defer/skip/suppress/restore, post/link/unlink and audit. Correct cash effect and debt reduction; don't rewrite contract because forecast date changes. Reopen on reversed/deleted payment. Validate total components and preserve manual corrections. Prior mortgage regressions mandatory.
- [DONE (scoped) — 'Import or paste' on the Payment plan reads the lender's schedule (CSV or text, pasted or chosen as a file): header columns matched by name, installment found by number or exact due date, decimal commas, principal + interest (+ fees) checked against the total, a missing column never filled in (the preview says how the engine works it out, A84), paid installments kept, preview before anything changes; rows become the same per-payment edits as 'Edit payment' (utils/lenderSchedule.ts). Not done: XLSX/PDF (waits with AT-206), balance-continuity check, keeping the lender's revised schedule as a separate version (Reset per payment returns to the contract)] AT-506 — Lender schedule import: CSV/XLSX and supported PDF tables with mapping, exact dates/installment number, principal, interest, fees, balances/rates, source and preview. No invention of missing columns. Validate schedule continuity and residuals, support legitimate contractual rounding and manual exceptions. Version original versus revised schedules, preserve paid history, resolve mapping conflicts, no unapproved mass migration.
- [ALREADY EXISTS — Debt Payoff takes each loan's balance, rate and payment from its contract schedule including your edits (utils/debtPlanInputs.ts), extra and lump-sum payments stay scenarios in the plan; collateral equity shows on the loan page] AT-507 — Contract-aware debt strategy integration: baseline contractual schedule feeds Planning Debt Payoff, extra payment/lump/refinance hypotheses remain scenarios, distinguish simplified estimate from actual contract. Reuse existing strategy engine, no competing payoff path. Show linked collateral equity and optional lender principal observation as context without mandatory reconciliation.

### Phase 6 — Assets 3.0

- [DONE (scoped) — ACC-03 fixed in Phase 4 (the latest dated valuation up to today sets today's value; A86 test). ACC-04: `valuationKnownAt` says whether a past value is known (a valuation by then, the price paid, or before purchase = outside ownership); where it isn't, today's value still stands in so net worth does not jump, and the All accounts hero says 'Earlier months use today's value for property or vehicles with no earlier valuation' (the ACC-04 todo is now a passing test). Not done: valuation method, source and recorded-versus-effective dates on each valuation] AT-601 — Asset portfolio and valuation history: fix ACC-03/04. Latest valid effective valuation determines current value; backdated/future valuations do not replace today incorrectly. Purchase/disposal/ownership boundaries, actual versus estimated values, currency, method, source, notes and effective/recorded dates. Missing history labeled unknown; no current-value backfill as fact. Preserve market adjustments distinct from cash.
- [PARTIAL — the property page already has value and mortgage lines, equity and loan-to-value (A89 test: equity = value less what is owed, the debt counted once), cost of owning, return, rent roll and the valuations list. D-AT-09 done: tax, insurance, HOA and rent no longer reach the forecast from property details; existing ones were converted once into ordinary recurring items (same ids, forecast edits kept) with a notice; anything not planned is listed under 'Not in your forecast' with 'Add to forecast' (the usual recurring form). Not done: acquisition costs, renovations and energy as their own fields, a sale scenario, property documents] AT-602 — Property workspace: purchase/acquisition costs, current valuation, linked mortgage, equity and LTV, renovations, maintenance, taxes, insurance, energy, actual ownership costs and sale scenario. Link existing transactions/commitments rather than duplicate. Avoid double-counting principal as operating expense or collateral as another asset. Documents reuse shared attachment infrastructure.
- [DONE (scoped) — rent roll (expected against received, empty months, yields) already existed and is kept; rental details alone no longer create forecast income (A91 test): rent is planned only when you add it, and an item you removed from Planning is never put back. Not done: outstanding rent per tenant] AT-603 — Rental property analytics: expected versus actual rent, vacancy, operating costs, net rental cash flow and outstanding rent where explicitly tracked. Rental metadata alone does not generate forecast income; create/link user-approved recurring income. Respect overrides and avoid counting rent twice. Preserve rentRoll functionality.
- [PARTIAL — mileage logs, cost per km, lease mileage and residual value already existed; added 'Company' ownership (company car): counts as nothing in net worth (A90 test), the form explains that only costs you pay go in as transactions; a lease payment links only when you set its account. Not done: separate fuel/maintenance/insurance/tax breakdowns per vehicle beyond categories, depreciation shown apart from running costs] AT-604 — Vehicle ownership: preserve mileage logs, cost per km, energy/fuel, maintenance, insurance, taxes, actual outflows and depreciation separately. Ownership classification privately owned/financed/leased/company-provided; company car not personally owned asset simply because used. No invented values, usage or costs. Link lease payment only when explicitly configured.
- [DONE (scoped) — 'Record sale' / 'Retire vehicle' (CloseAssetModal) already existed; now: the money is booked only if you pick 'Paid into' (else nothing is posted), optional selling costs kept for the result only, a linked loan is named and stays open (never settled for you, A92), the close date is recorded, the banner shows the result against the price paid, and Reopen restores the value from before the sale (it used to put back the sale price). Valuation history is kept throughout. Not done: planned (future) sales as forecast events] AT-605 — Asset disposal and other assets: sale effective date, proceeds/fees/debt settlement actuals or explicitly planned events, realized result with documented basis, historical valuation preserved. Do not automatically post sales or settle loans. Archive rather than delete by default, support manual correction and undo. Preserve other assets/debts and investment account interfaces.

### Phase 7 — Rules and Merchants 3.0

- [DONE (scoped) — engine checked against D-105 (unchanged; A61 documented in at3Baseline). Amount conditions can carry a currency (TXN-05/A59): new ones default to your main currency, older ones keep matching any currency and now say '(any currency)', not reinterpreted. The editor refuses '12xyz' like the engine does (A58). Patterns are compiled once and refused when they can backtrack without end: a repeat inside a repeat, a repeated choice, back-references, over 200 characters (TXN-07/A62); the editor says why. Locks (A60), dry run (A63), history written only after the save succeeds (A64) and undo that keeps later edits (A65) already existed. Not done: per-currency decimal precision in conditions. TXN-17 (category ids instead of names, moved here from AT-108/AT-402) was NOT done in Phase 7: it is a semantic migration and waits for approval, see Outstanding approvals] AT-701 — Deterministic rule engine: verify D-105 and existing Always-file/ordinary precedence before changes. Document how source merchant, canonical alias, destination filing, explicit rule fields and manual locks interact. Fix TXN-05/06/07/14/15 as applicable; currency-aware amount comparisons, strict decimals, bounded regex execution, stable priority and tie-breaking. Do not silently reinterpret legacy rules; preview migration or obtain approval.
- [PARTIAL — the existing builder (description/merchant/amount/type/category/anywhere, all/any, templates, Always file, keyboard reorder, Advanced tab) is kept; added the currency picker on amount conditions. Not done: account, date, source, tag, asset, review and pending conditions; nested groups and exclusions; effective dates] AT-702 — Visual rule builder: conditions for merchant ID/raw text/account/type/amount/range/currency/direction/category/date/source/tag/asset/review/pending, nested AND/OR and exclusions, optional effective dates. Actions limited to supported metadata unless separately validated financial operation. Always respect user locks. Preserve existing rule types, Advanced tab and keyboard reorder.
- [ALREADY EXISTS — Test & Preview shows each change with protected (locked) fields, applies only on your confirmation, writes run history only after the save, and undo keeps fields you changed since. Not done: choosing a date range or selection to simulate; conflict counts by priority] AT-703 — Rule simulation and application: dry-run on new/selected/date-range/all eligible historical transactions, match/change/unchanged/protected/conflict counts and field-level diff. Explicit confirmation for historical changes, version-aware atomic apply with durable run history and undo, truthful status on failure. Explain why matched, show conflicting priority and protected fields. No provider calls or ledger writes in preview.
- [PARTIAL — dismissing a rule suggestion is now saved (`preferences.dismissedRuleSuggestions`) and suggestion ids come from the evidence (merchant or keyword plus category), so it stays dismissed after a reload and comes back only for different evidence (A66). Fixed: with no rules yet, suggestions were counted in the header but never shown; they now show beside the empty state. Not done: groups, effective dates, rule versions, overlap diagnostics, usage counts, import/export] AT-704 — Automation management: templates, groups, active/inactive, effective dates, duplicate/overlap diagnostics, rule version history, usage counts, last run and impact, persistent ignored suggestions, bulk simulation, import/export with schema validation. Existing suggestions remain; do not silently create rules or change source financial fields.
- [PARTIAL — merging (saving a merchant under another merchant's name) used to overwrite the target's logo, website, branches and filing with this one's, even when empty, and keyword rules kept setting the old name. Now (`saveMerchant`): the target keeps whatever this one leaves empty, branches are combined (the target's primary stays), its filing stays unless you set one, keyword rules are repointed; transactions and subscriptions follow the rename as before (A67). Not done: stable merchant IDs and aliases, split (A68), merge rollback, renaming bills' own merchant text] AT-705 — Canonical Merchant Library: stable merchant ID, aliases/raw names, brand/parent, processor versus actual merchant/service, institutions and branches. Safe merge/split/rename preview, preserve transactions, categories, rules, logos, subscriptions, locations and locked fields, durable aliases and rollback. Avoid merging independent services simply due to processor name. ID-based filters with backward compatibility.
- [PARTIAL — merchant totals and counts now use booked rows only (no pending, future or reversed), and monthly trends are net, so a refund takes away from spending instead of adding to it; split parents are still left out (A71). Not done: gross and net shown side by side, seasonality, year comparison, largest transactions] AT-706 — Merchant profile and analytics: gross/net spending, refunds, frequency, averages, seasonality, category and account distribution, first/last purchase, largest transactions, recurring candidates, year comparisons and drill-down. Use booked economic analytics and scoped rates; don't infer future account allocation automatically. Preserve institutions and existing maps/branches, optional photos/logos only when authorized/licensed.
- [PARTIAL — branch filling already needed your switch and skipped any row with location evidence (A69). Filled rows are now marked `locationSource: 'inferred'`, shown as '· inferred' on the transaction, and the mark clears when you set the place yourself (A70). No external calls added. Not done: listing the exact rows before filling; other enrichment sources] AT-707 — Merchant enrichment: local approved metadata, existing Brandfetch/logo utilities and optional authorized sources with cache/attribution, rate limits and user corrections. Never send unnecessary financial transaction descriptions to external services. Branch backfill explicitly opt-in, only records without location evidence, preview exact affected records, label inferred location and require confirmation where appropriate. Headquarters/primary branch not proof of purchase location; no invasive GPS tracking.

### Phase 8 — Integration and production readiness

- [IN PROGRESS — budgets never create a forecast movement (tests/unit/at3Phase8.test.ts, `forecastFromData` with and without a budget gives the same events and end balance). Not done: actual edits/imports/posting/reversal invalidating forecast and obligation allocations, tested across pages for mortgage principal/interest, card statements, expired warrants, transfers, goals, subscriptions, weekly estimates and balance updates; account views on the same safe-to-spend API] AT-801 — Planning integration: actual edits/imports/posting/reversal invalidate normalized forecast and obligation allocations consistently. Mortgage principal/interest, card statement, expired warrant, transfers, goals, subscriptions, explicit weekly estimates and effective balance updates tested across pages. Budgets do not inject forecasts. No separate matching or override implementation. Account views consume same safe-to-spend and liquidity API; no discrepancy-based penalty.
- [IN PROGRESS — 'Data checks' on All accounts (`utils/dataQuality.ts`, `components/accounts/DataChecks.tsx`): broken links (`validateTransactionLinks` plus orphaned bill/recurring links from `diagnoseFinancialData`), loans without full terms, missing exchange rates, property/vehicle valuations over 12 months old (company cars skipped), connections needing renewal or not synced in 7 days, uncategorised booked rows. Read-only, each says what to look at; `loan_balance_divergence` and every bank-versus-Crystal comparison left out on purpose. Dismiss/Reopen saved in `preferences.dismissedDataIssues` with evidence-based ids, so an issue returns only when its evidence changes. Not done: duplicate candidates, linking issues to the Queue rows that resolve them, feeding the same issue records to Planning Tasks; the uncategorised id includes the count, so a dismissal lasts until the count changes; the list takes today's date once (no refresh at local midnight)] AT-802 — Shared Financial Data Quality Center and issue lifecycle: structural invalidity, orphan links, duplicate candidates, unknown currency/rates, incomplete contractual schedules, stale connections, uncategorized transactions and outdated valuations. No bank-versus-calculated balance differences or mandatory bank reconciliation. Queue resolves individual evidence, Accounts diagnoses structural state, Planning Tasks prioritizes same issue records by forecast impact. Dismiss/reopen/deduplicate and source resolution.
- [IN PROGRESS — parser limits: statement imports over 25 MB refused before reading (ImportWizardSteps), lender schedule files over 1 MB refused with a message (the paste box is left alone), pasted schedules over 2,000 non-blank lines refused before parsing and long lines cut at 1,000 characters (`MAX_LENDER_LINES`, lenderSchedule.test.ts). Not done: backup/restore/rollback on disposable PostgreSQL, failure and concurrency simulations, cross-user isolation, document security, secrets and log redaction review, supply chain review, migration repeatability check] AT-803 — Migration and security gate: additive, repeatable migrations, legacy record preservation, version/permission checks, cross-user isolation, account deletion dependencies, document security, provider secrets and log redaction. Test backup/restore/rollback in disposable PostgreSQL; simulate failures and concurrent operations. No production data. Review supply chain and new import parser limits.
- [IN PROGRESS — at3-phase8.spec.ts: /accounts, a property page, a loan page, /transactions, /rules and /merchants do not scroll sideways at 320 and 414 px with reduced motion; Data checks screenshots at 320/768/1440, light and dark (docs/screenshots/accounts-transactions-3-0/phase8/). Not done: benchmarks of large Ledger/import/merchant/rule datasets against the Phase 0 baseline; keyboard/touch, focus and contrast pass; 390 px and full before/after screenshot set] AT-804 — Performance and visual gate: benchmark large Ledger/import/merchant/rule datasets and account aggregation against baseline; avoid quadratic matching where practical, virtualize/paginate without changing totals, bounded regex and parser resource usage. Actual browser tests at 320, 390–430, 768 and 1440 widths, light/dark, keyboard/touch, focus, reduced motion, semantic status, decimals and responsive overflow. Before/after screenshots with synthetic data. Report real measurements, not invented targets/results.
- [TODO] AT-805 — Independent financial-model/product/UX/security review. Run all relevant unit/integration/database/browser/build checks and acceptance matrix; fix regressions, document unresolved risks and external dependencies. Confirm no excluded bank reconciliation features, no automatic budget injection, no loss of manual control. Handoff with exact commits, migration instructions, screenshots, test output and remaining work; no merge or deploy.

## 5. UI specification and interaction standards

Use Crystal's current design system, components, tokens, icons, charting and responsive shell. Do not copy proprietary assets or invent a second design system. Preserve deep links and desktop productivity. All examples below are synthetic, not hardcoded product data. Use semantically meaningful status colors, text labels and accessible alternatives; no red warning merely because bank-reported and effective values differ.

| Surface | Required layout and interaction |
|---|---|
| All Accounts | Financial position hero (net worth, total assets/debt, liquid cash, reserved/unallocated); group allocation and historical trend; searchable/sortable account list/grid; ownership and inclusion scopes; connection status and actionable structural issues. Keep existing group views and investment account shells. |
| Cash | Cash versus accessible cash and reserves, account-level forecast low points and funding suggestions; current balances and historical flows. Use shared Planning API, distinguish unallocated from safe-to-spend. |
| Cards | Existing branded card layout, liability, limit/headroom, current cycle, closed statement and due date; statement list with payment breakdown, partial settlements and override editor. Pending exposure separate. |
| Loans | Principal progress, next installment with principal/interest/fees stacked visualization, contractual versus actual history and effective forecast; editable schedule table with import, source links, payment actions and related property. No simplified payoff projection presented as contract. |
| Assets | Portfolio value and equity, property/vehicle detail, valuation timeline with evidence, linked loans and operating costs, rental/mileage analytics, disposal preview. Distinguish cash, capital changes and depreciation. |
| Account detail | Consistent account hero plus type-specific panels, quick add/record transfer/sync/adjust balance, activity, forecast, settings. No checking account reconciliation tab. Optional neutral source observation in details only. |
| Ledger | Desktop advanced table with contextual inspector, configurable columns, saved filters, keyboard selection and grouped or flat rows. Mobile list with amount, account, merchant, category and status; full-height detail sheet. Summary scope explicit. Running balance not recalculated from just visible rows. |
| Queue | Issue types, prioritized by financial impact and urgency; evidence side by side for match candidates, editable fields, confirm-next, reject, skip, batch preview and undo. No bank balance discrepancy cards. |
| Rules | Existing ordinary/Always-file/Advanced views; visual conditions/actions, scope and priority, dry-run side-by-side diff and locked-field reasons; logs, history and version-aware undo. |
| Merchants | Searchable master list and contextual profile, stable identity, aliases, category, spending trend, account mix, refunds, linked recurring candidates, optional branch map; merge/split preview preserving linked rules and records. |
| Connections/import | Consent and sync status, selected accounts and modes, errors and retries; mapping preview, new/duplicate/conflict/invalid counts, effective balance impact and reversible commit. No forced reconciliation. |

Every financial amount must show native currency where relevant, and any reporting conversion must be labeled. Use tabular numerals, sign conventions, accessible names, text alternatives for chart points, explicit dates, useful empty/loading/error states and zero versus unknown distinction. For real data, charts derive from canonical models, not UI arithmetic or decorative mock values. User can access original/effective values and reset individual overrides. Destructive edits require impact and confirmation, routine categorization should remain fast. Preserve existing advanced search and bulk features. At 320px, amounts, dates and actions must not overflow; dense tables may scroll horizontally with meaningful headers. At desktop, use side-by-side inspector rather than unnecessary navigation where suitable. Test keyboard and touch, screen reader labels, dialogs focus restoration, dark mode and contrast. Record before/after actual browser screenshots, not mockups, using fictional accounts and transactions only.

### Shared editor and financial preview contract

An edit preview returns affected entity IDs and revisions, effective old/new values, delta per native account, reporting totals if rates known, economic category changes, linked allocation changes, affected commitments and downstream forecast invalidation. Preview has no side effects. Confirmation commits an authorized operation against the preview revisions, or reports stale input and requests a fresh preview. Ordinary editing must remain practical; do not require a multi-step dialog for every simple metadata change. Batch actions specify selected versus all filtered records and disclose actual underlying legs. Undo returns successfully reverted fields, protected fields, and conflicts. Keep original due date and contractual source when deferring forecast occurrences; deleting an occurrence does not delete a booked transaction. This contract is shared with Planning, not independently reimplemented in each account view.

## 6. Mandatory acceptance matrix

All scenarios use synthetic data, deterministic clocks/rates and provider stubs; run the appropriate unit, integration, PostgreSQL and browser levels. Include tests for failures and concurrency, not only happy paths. Preserve existing test suite. Map each scenario to tasks and record actual test names/results. Numeric examples use EUR unless otherwise stated. For scoped balances, assume both transfer legs included unless specified. No live banking calls.

| ID | Scenario | Required outcome |
|---|---|---|
| A01 | Manual edit to imported purchase produces a small bank-versus-Crystal difference | Difference tolerated; no warning, task, queue item, health penalty or automatic correction. |
| A02 | Balance-only sync while user has protected effective balance | Observation refreshes; effective override preserved unless explicit authorized reset. |
| A03 | Explicit balance refresh chosen by user | Existing selected policy respected; protected anchor replacement explained/confirmed; no fabricated transaction. |
| A04 | Transaction-only sync | Native movements update according to effective balance policy; observation not silently reset. |
| A05 | Both sync modes applied to same fixture | No double counting imported movements on top of bank anchor. |
| A06 | Manual correction after sync | Persists across reload, second device and later import. |
| A07 | Scan Data Quality, Queue, Tasks and forecast with intentional discrepancy | No discrepancy-based remediation, penalties or reconciliation gate. |
| A08 | Account with no opening checkpoint | Usable without mandatory reconciliation; unknown historical coverage labeled. |
| A09 | Backdated balance correction | Internal calculation correct, not counted as ordinary income/expense unless explicitly classified. |
| A10 | Account with positive balance closed | Residual balance remains represented; history accessible. |
| A11 | Hide account | Presentation changes only, no financial movement. |
| A12 | Change analytics inclusion | Does not implicitly change ownership or net worth/forecast inclusion. |
| A13 | Joint account accessible by two people | Household aggregation counts once; access independent of ownership share. |
| A14 | Unauthorized household account access | Server rejects reads/writes/export/relationships. |
| A15 | Rename account/category | Existing IDs, filters, saved views and links remain valid; old links handled safely. |
| A16 | Close/delete linked settlement account | Impact preview identifies cards, loans, transfers, pending and commitments; no silent cascade. |
| A17 | Record same statement file twice | No duplicate actual movement. |
| A18 | Two genuine identical purchases in one import | Both preserved, stable identities across subsequent imports. |
| A19 | Same fallback fingerprint on repeated pages | One-to-one matching without incorrectly dropping genuine occurrences. |
| A20 | Provider ID changes on pending-to-booked transition | One effective booked purchase when evidence sufficient; otherwise review. |
| A21 | Pending amount 100 becomes booked 95 | Actual cash effect 95 once, pending lifecycle preserved. |
| A22 | Pending authorization expires with provider evidence | Pending exposure removed, no invented refund. |
| A23 | Pending row or confirmed future row | Excluded from current booked totals; future semantics retained. |
| A24 | Deleted imported transaction resynced | Suppression survives, explicit restore available. |
| A25 | Reconnect provider / map same underlying account | Durable suppression and identity preserved; genuine new purchases not suppressed. |
| A26 | User edits description, merchant, category or location then syncs | Protected fields remain; unlocked fields update where appropriate. |
| A27 | Explicit manual amount/date/account correction, source later changes | Source evidence retained, user correction protected, financial impact correct, conflict review available. |
| A28 | User explicitly clears metadata | Sync/rules do not reinsert locked cleared value. |
| A29 | Reset one locked field | Only selected field returns to current source or automatic value. |
| A30 | Bank response has different account currency | No silent reinterpretation of balance or historical transactions. |
| A31 | Two clients sync same connection concurrently | Single effective import, no lost manual updates or duplicated jobs. |
| A32 | Provider pagination fails mid-sync | Accurate partial status; retry resumes without loss/duplicates, cursor safe. |
| A33 | Rate limit or consent expiry | Visible retry/reauthorization state, no fabricated success or aggressive retry. |
| A34 | Transaction commit fails after import preview | No success message; atomic boundary and audit reflect failure. |
| A35 | CSV decimal comma, localized date, negative amount | Correct parsing or explicit review; no silent guessing. |
| A36 | Invalid OFX/CAMT/MT940/PDF row | Reject or require review, never fabricate date or amount. |
| A37 | Undo import after user edits one imported row | Protect newer edit; report conflict and revert only eligible changes. |
| A38 | Split 100 into 80 and 20 | Account debit 100 once; analytics 80/20; total 100. |
| A39 | Filter to one split child | Analytical subtotal matches selected child, full account balance remains correct. |
| A40 | Combine three booked purchases | Display grouping only, total native effects unchanged. |
| A41 | Unsplit/uncombine | Original actuals retained and links repaired. |
| A42 | Internal transfer 500 | Source -500, target +500; household cash and economic expense unchanged. |
| A43 | Transfer across selected account scope | Scope inflow/outflow labeled, not misclassified as household external income. |
| A44 | Cross-currency transfer 1000 EUR to 1080 USD plus 5 EUR fee | Native legs preserved; fee expense 5; no invented rate or extra expense. |
| A45 | Transfer settles on following day | In-transit status; receiving balance not prematurely credited. |
| A46 | Two plausible transfer matches | Review alternatives; no silent destructive matching. |
| A47 | Delete/unlink a transfer leg | Explicit dependency behavior and atomicity; no invisible orphan. |
| A48 | Refund received in separate period | Actual receipt plus appropriate economic refund treatment; no duplicate cancellation. |
| A49 | Reversal candidate equal amount unrelated merchant | No confirmed match solely from amount/date; preserve actuals. |
| A50 | Explicit provider reversal | Actual balance and analytics follow documented lifecycle; linked allocation reopened if needed. |
| A51 | Ledger amount edit 85.45 to 80.10 | Exact +5.35 effect on expense-account balance, analytics and allocations. |
| A52 | Failed bulk edit | No partial misleading success or broken relationships. |
| A53 | Bulk selection spanning filters/pages | Preview actual scope/count; selected records only unless explicit all-filtered action. |
| A54 | EUR 100 plus USD 110 at EUR .90 per USD | Reporting total EUR 199; native amounts retained. |
| A55 | Missing FX rate | Reporting unavailable/partial with explicit coverage; no 1:1 guess. |
| A56 | Today FX rate changes | Actual historical settled debit unchanged. |
| A57 | Zero- or three-decimal supported currency | Correct native precision and rounding. |
| A58 | Rule amount input 12xyz or malformed decimal | Reject invalid amount; valid decimal comma handled exactly. |
| A59 | EUR amount rule against USD same numerical amount | Currency scope respected; legacy semantics labeled if retained. |
| A60 | Rule attempts overwrite locked category | Protected field unchanged, preview explains. |
| A61 | Rule changes merchant to another Always-file merchant | Documented deterministic precedence; no unexpected reapplication loop. |
| A62 | Pathological regex condition | Bounded safe execution, visible invalid/unsupported state. |
| A63 | Rule dry-run | No actual writes; counts match application with same revisions. |
| A64 | Rule run write fails | No successful audit entry; operation rollback or accurate failure. |
| A65 | Undo rule after later manual edit | Newer edit protected; no blind overwrite. |
| A66 | Dismiss rule or matching suggestion then reload | Durable dismissal for same evidence. |
| A67 | Merge two merchant aliases | Transactions, rules, subscriptions, metadata and user locks retained. |
| A68 | Split two unrelated services sharing processor | Stable distinct identities, no automatic subscription duplication. |
| A69 | Branch enrichment on existing Paris transaction | Existing verified location untouched; no Brussels-city/Paris-coordinate mismatch. |
| A70 | Branch enrichment without location | Explicit opt-in preview; inference labeled; no false proof of purchase location. |
| A71 | Merchant analytics with split/pending/refund | No duplicated parent expense or pending booked totals; gross/net explicit. |
| A72 | Card purchase 100 and later settlement 100 | Expense once; liability and cash effects correct. |
| A73 | Statement 1250 partially paid 500 | Outstanding 750, only 750 forecast. |
| A74 | Payment settles multiple statement periods | Allocation capped by payment and liabilities, no double allocation. |
| A75 | Card refund/overpayment | Correct liability or credit, no invented expense/income. |
| A76 | Card pending hold and available credit | Pending exposure distinguished; available credit never counted as cash. |
| A77 | Card statement due date override | Expected date changes; original due date preserved; survives refresh. |
| A78 | Mortgage installment 1650 with principal 1149 interest 501 | Cash -1650, principal reduces debt 1149, economic expense 501. |
| A79 | Mortgage actual payment on later schedule row | Correct installment selected by identity/date, not first row. |
| A80 | Principal 1151.35 interest 498.65 entered in UI | Values remain exact on save/reopen, total 1650.00. |
| A81 | Loan partial payment or extra principal | Allocation valid, remainder and debt balance correct, no duplicate scheduled cash. |
| A82 | Defer/suppress loan forecast installment | Persistent forecast override; contract and actual history unchanged. |
| A83 | Delete or reverse actual loan payment | Correct principal restoration and obligation reevaluation, suppression conflict visible. |
| A84 | Import lender schedule with missing interest field | Explicit unknown/review; no invented component. |
| A85 | Rate change, balloon or payment holiday | Contractual revision preserved; scenarios separate from actual records. |
| A86 | Historical property valuation 375000, latest 430000 | Current remains 430000 when older value entered. |
| A87 | Valuation before purchase or no historical evidence | Outside ownership or unknown, not today's valuation as historical fact. |
| A88 | Asset appreciation 20000 | Net worth increases; spendable cash unchanged. |
| A89 | Property linked to mortgage | Equity value less outstanding debt, no double counting collateral or principal expense. |
| A90 | Company-provided car | Not personal asset merely due to usage; ownership costs only where actual. |
| A91 | Rental estimate in asset metadata | No automatic forecast event; explicit approved income commitment required. |
| A92 | Dispose asset with existing loan | Historical asset retained; sale, fee and debt movements only explicitly posted/planned. |
| A93 | Create/edit/delete grocery budget across personal and joint | Forecast and account balances unchanged by budget action. |
| A94 | Explicit 200 weekly allowance assigned to joint account | Correct dated occurrences, editable and suppressible; no duplicate budget prediction. |
| A95 | Optional allowance consumption enabled, 135 eligible actual spend | 65 remaining estimate; no additional actual invented, same allocation not reused. |
| A96 | Matched salary, mortgage or warrant payment imported | Actual reflected once; expected obligation reduced/removed correctly. |
| A97 | Expired warrant tax or partial installment | Terminal item not regenerated; partial outstanding only. |
| A98 | Goal virtual reservation or actual transfer | Distinct funding and spending; no duplicate cash deduction. |
| A99 | Forecast event deleted, deferred or amount overridden then regenerated | User override persists, source contract preserved. |
| A100 | Rule/category correction affects budget and merchant analytics | Canonical analytics update; no automatic forecast allowance creation. |
| A101 | Same account scope/as-of/rates in Home, Accounts, Ledger, Forecast | Consistent effective balances and movements; documented scope differences only. |
| A102 | Local midnight/DST and long-open account page | Current date/period refresh, no incorrect daily dates. |
| A103 | Concurrent mutation/undo with stale revision | Conflict reported, no lost updates. |
| A104 | Unauthorized document, import preview, audit or export access | Rejected server-side; no data leak. |
| A105 | Repeat migrations, rollback and restore synthetic database | Idempotent, original financial records/links/locks retained. |
| A106 | Large synthetic dataset and batch | No unacceptable regression versus measured baseline; bounded resource use and exact results. |
| A107 | Browser workflows at 320/390–430/768/1440, light/dark | All primary actions usable, accessible, no overflow or misleading color-only state. |
| A108 | Final exclusion audit | No mandatory bank balance reconciliation, discrepancy alerts/period locks, auto budget injection, external money actions or duplicate shared engines. |

## 7. Definition of done and living evidence

All in-scope tasks implemented or independently verified, with documented blockers and explicitly approved deferrals. Every audit ID disposition recorded with evidence. Actual tests, build, typecheck, lint, isolated database and browser results attached or referenced; no fabricated pass counts. Verify old user workflows, saved data and all manual overrides survive migration and restart. Demonstrate consistent account and forecast arithmetic with synthetic end-to-end flows. Confirm no change to excluded balance reconciliation scope. No production deployment or merge. Report trade-offs, migration/rollback, external provider limitations and remaining risks.

### Task evidence template

```text
Task ID / status:
Baseline commit / implementation commit:
Audit IDs / acceptance IDs:
Existing capability / change:
Files and shared owner:
Financial semantics and decision reference:
Migration and rollback:
Actual test commands and results:
Browser screenshot paths / viewport / theme:
Performance measurements:
Known limitations, conflicts and blockers:
Next action:
```

### Decision register

| ID | Decision | Status |
|---|---|---|
| D-AT-01 | Bank-vs-effective balance discrepancy tolerated; no mandatory reconciliation, alerts, locks or adjustment generation | User approved; binding |
| D-AT-02 | Preserve manual editing and protected overrides; user decides effective model | User approved; binding |
| D-AT-03 | No automatic budget-to-forecast injection; explicit weekly estimates | User approved in Planning 3.0; binding |
| D-AT-04 | Shared transaction matching, balance and override authorities, no competing implementations | Verified 2026-12-09: ownership matrix in PHASE0_ASSESSMENT §2; overrides use Planning `applyOccurrenceAction` |
| D-AT-05 | Preserve existing rule precedence unless explicit semantic decision approved | Baseline verified and pinned by fixture (D-105); see D-AT-11 |
| D-AT-06 | Optional neutral bank observation and explicit protected refresh policy | Design proposal within user-approved scope; verify compatibility |
| D-AT-07 | Effective balance storage convention, native FX, ownership migration and lifecycle policies | Convention documented (PHASE0 §5): stored running effective balance, includes confirmed future rows, excludes pending. No change proposed |
| D-AT-08 | ACC-01: closed accounts with a residual balance in net worth. Recommended: include non-zero residuals and show them in a "Closed with a balance" group | USER APPROVED 2026-12-09 (recommended option) |
| D-AT-09 | ACC-15: property tax/insurance/HOA/rent series generated from metadata. Recommended: convert existing ones once into explicit editable commitments, stop auto-generation | USER APPROVED 2026-12-09 (recommended option) |
| D-AT-10 | ACC-05/A02: per-account balance policy "Bank updates the balance" (default, today) or "Keep my balance" (bank value neutral info only) | USER APPROVED 2026-12-09 (recommended option) |
| D-AT-11 | TXN-06: keep D-105 destination-filing precedence exactly and explain it in rule preview | USER APPROVED 2026-12-09 (recommended option) |

### Outstanding approvals and deferrals

Section 1 requires a documented reason and user approval for every DEFERRED item. Until approved, the items below stay PARTIAL on their task lines; AT-805 cannot pass while any row here is unresolved. Recorded 2026-12-10 at the Phase 8 checkpoint.

Decisions needed before work can continue:

| ID | Task | What needs deciding | Status |
|---|---|---|---|
| AP-01 | AT-108 / TXN-17 | Store category ids instead of names in transactions, filters, rules and links (semantic migration of every saved record; names would stay readable for old links) | WAITING FOR USER APPROVAL |
| AP-02 | AT-204 / ACC-07 | Server-side staged sync commit (fetch, preview, one atomic commit) and optional background sync jobs; needs a backend design | WAITING FOR USER APPROVAL |
| AP-03 | AT-206, AT-506 | Add a dependency to read XLSX (and PDF tables) for statement and lender schedule imports | WAITING FOR USER APPROVAL |
| AP-04 | AT-305, AT-306 | Shared partial / many-to-many allocation workspace and Queue issues feeding Planning Tasks | BLOCKED on Planning P2-03 |
| AP-05 | AT-805 | Planning browser tests W27/W28 (both projects) and W35 (mobile) fail on every gate since Phase 4, and also fail before A&T 3.0 (e37fd96f) or on main. Fix them, or record them as accepted known failures | WAITING FOR USER DECISION |

Carried forward, proposed as DEFERRED (each needs a design pass, not a fix); approve, or move back into scope:

| ID | Task | Not done | Reason given | Status |
|---|---|---|---|---|
| DF-01 | AT-301 | Grouping other than by day; amount filter in a currency other than the main one | Scope | PROPOSED DEFERRED |
| DF-02 | AT-304 | Comparing a transfer's FX rate with the market rate on the day | Needs stored historical rates | PROPOSED DEFERRED |
| DF-03 | AT-306 | Merchant identity review type; impact/urgency ordering | Depends on AT-705 ids and AP-04 | PROPOSED DEFERRED |
| DF-04 | AT-401, AT-402 | Household scopes (personal/joint/other) and joint-account dedupe | Crystal stores one user's data; nothing shared to dedupe | PROPOSED DEFERRED |
| DF-05 | AT-403 | Transfer suggestions from accounts in another currency | Scope | PROPOSED DEFERRED |
| DF-06 | AT-406 | Server-side bin for deleted accounts (recovery is the 15 s Undo) | Needs backend storage | PROPOSED DEFERRED |
| DF-07 | AT-502 | Printed statement figures as evidence; cross-currency card settlement end to end | Design pass | PROPOSED DEFERRED |
| DF-08 | AT-503 | Card installment purchases, several payment sources per statement, benefits | Design pass | PROPOSED DEFERRED |
| DF-09 | AT-504, AT-505 | Loan rate history, refinancing links, balloon payments; audit trail of loan edits | Design pass | PROPOSED DEFERRED |
| DF-10 | AT-506 | Balance-continuity check; lender's revised schedule kept as a separate version | Design pass (XLSX/PDF is AP-03) | PROPOSED DEFERRED |
| DF-11 | AT-601 | Valuation method, source and recorded-versus-effective dates | Additive fields, design pass | PROPOSED DEFERRED |
| DF-12 | AT-602, AT-603 | Property acquisition/renovation/energy fields, sale scenario, documents; outstanding rent per tenant | Design pass | PROPOSED DEFERRED |
| DF-13 | AT-604, AT-605 | Per-vehicle cost breakdown and depreciation shown apart; planned sales as forecast events | Design pass | PROPOSED DEFERRED |
| DF-14 | AT-701 | Per-currency decimal precision in rule conditions | Scope | PROPOSED DEFERRED |
| DF-15 | AT-702 | Account/date/source/tag/asset/review/pending conditions, nested groups, exclusions, effective dates | Design pass | PROPOSED DEFERRED |
| DF-16 | AT-703, AT-704 | Simulation by date range or selection, conflict counts; rule groups, versions, overlap diagnostics, usage counts, import/export | Design pass | PROPOSED DEFERRED |
| DF-17 | AT-705 / TXN-16 | Stable merchant ids and aliases, split, merge rollback, renaming bills' merchant text | Data model change, design pass | PROPOSED DEFERRED |
| DF-18 | AT-706, AT-707 | Gross and net side by side, seasonality, year comparison, largest transactions; exact row list before branch filling, other enrichment sources | Design pass | PROPOSED DEFERRED |

### Phase status

| Phase | Status | Gate / evidence |
|---|---|---|
| 0 | GATE PASSED 2026-12-09 | Baseline, audit disposition and dependency ownership; D-AT-08..11 approved 2026-12-09 |
| 1 | GATE PASSED 2026-12-09, committed aeef8d2b | 7 done, AT-108 partial with ACC-02 moved to Phase 4; TXN-17 waits for approval (see Outstanding approvals); see evidence log |
| 2 | GATE PASSED, committed 696da29e (AT-204 staged backend commit and AT-206 XLSX/PDF wait for approval) | Provider stub and import/retry/concurrency fixtures |
| 3 | GATE PASSED (scoped), committed 8c2c54f5 | Ledger, allocation and queue workflows |
| 4 | GATE PASSED (scoped) 2026-12-10, committed 7dbfb8f5 | Account scope, lifecycle and liquidity; see the Phase 4 gate entry |
| 5 | GATE PASSED (scoped) 2026-12-10, committed 1cf49092 | Card/loan allocation and schedule regressions; see the Phase 5 gate entry |
| 6 | GATE PASSED (scoped) 2026-12-10, committed 5859fb5a | Asset valuation and ownership semantics; see the Phase 6 gate entry |
| 7 | GATE PASSED (scoped) 2026-12-10, committed 57156a31 | Rules/merchant simulation, privacy and locks; see the Phase 7 gate entry |
| 8 | IN PROGRESS (uncommitted on top of 57156a31) | Full integration, security, migration, UX and handoff; see the Phase 8 checkpoint entry |

### Handoff checklist

Current branch and commit; last completed and next task; audit disposition table; outstanding approvals; shared Planning dependencies; migration state and rollback; exact test commands/output; visual evidence; synthetic fixture instructions; external dependencies and access limits; unresolved bugs and risks. An agent taking over must read the roadmap and evidence, inspect git status and test state, and resume the first eligible task without repeating verified work. Never interpret a status label as proof without supporting evidence.

### Living evidence log

#### Phase 0 — gate (2026-12-09, branch `feat/accounts-transactions-3-0` from `feat/planning-3-0` 0153008d)

```text
Task ID / status: AT-001..AT-004 DONE
Baseline commit: feat/planning-3-0 0153008d (main fc78454f + Planning 3.0 Phase 0–1)
Audit IDs: all 33 dispositioned (24 confirmed, 6 partial/conditional, 1 product decision, 1 already fixed, 1 confirmed-and-pinned)
Acceptance IDs with baseline fixtures: A09, A21, A23, A26, A27, A28, A38, A49, A58, A59, A61, A62, A65, A69, A70, A78, A86
Files: docs/audits/accounts-transactions-3-0/{PHASE0_ASSESSMENT.md,benchmark.ts}; tests/unit/at3Baseline.test.ts;
       docs/screenshots/accounts-transactions-3-0/baseline/*.jpg (96)
Financial semantics: PHASE0_ASSESSMENT §5 (balance storage, splits, transfers, FX, locks, ownership); no-reconciliation gate defined
Migration and rollback: none (docs and tests only)
Tests: npm run lint pass; npm test 911 tests / 891 pass / 0 fail / 20 todo; server build pass; vite build pass;
       disposable Postgres + built backend + vite preview: chunk-b-accounts-banking + chunk-c-transactions
       desktop-1440 55 pass / 5 skipped / 0 fail; mobile-375 47 pass / 13 skipped / 0 fail
       at3Baseline: 18 tests, 9 pass (prior fixes hold), 9 todo (reproduced defects)
Screenshots: 16 views (5 hub tabs, 6 account details, Ledger, Queue, Rules, Merchants, Data) x 375/768/1440 x light/dark, demo data
Performance: PHASE0_ASSESSMENT §4 (50k rows: display 14 ms, summary 15 ms, analytics 39 ms, rule preview 440 ms p50)
Known limitations: sync dedupe and pending matching live inside useEnableBankingSync and cannot be fixture-tested until AT-202/203 extract them;
       768 width has no Playwright project (screenshots only)
Decisions: D-AT-08..11 approved by the user 2026-12-09 (recommended options); no Phase 0 blockers remain
Next action: start AT-101 on feat/accounts-transactions-3-0 (TXN-01/02, ACC-09)
```

#### Phase 1 — checkpoint (2026-12-09, uncommitted on `feat/accounts-transactions-3-0`)

```text
Task ID / status: AT-101..AT-108 PARTIAL (see task lines); gate NOT passed
Audit IDs fixed: TXN-01, TXN-02, TXN-03, TXN-04, ACC-05 (as D-AT-10), ACC-06, ACC-11, ACC-13; partial: TXN-11, TXN-17
Acceptance IDs covered: A01, A02, A03, A04, A07, A09, A23, A27, A29, A30, A38, A60, A64, A65, A103
Files: utils/{balancePolicy,transactionLinks}.ts (new); utils/{lockedFields,rulesModel,transactionChanges,transactionsLedgerModel,accountForm}.ts;
       hooks/{useEnableBankingSync,useDomainCrudHandlers,useTransactionLedgerActions,useAppRouter}.ts; pages/{Transactions,Rules,Accounts}.tsx;
       components/{AccountForm,accounts/pageKit,accounts/CreditCardLayout}.tsx; types.ts; contexts/DomainProviders.tsx; App.tsx
Data: additive optional fields only (Account.balancePolicy, Account.bankObservation, Transaction.bankSource, RuleRunBackup.transactions[].applied,
      wider lockedFields); no migration; older rule runs fall back to the old undo
No-reconciliation check: bank report stored as observation only; no difference, warning, task or adjustment transaction (unit A07, e2e text check)
Tests: npm run lint pass; npm test 927 / 911 pass / 0 fail / 16 todo;
       new: tests/unit/{balancePolicy,transactionLinks,undoUnlessChanged}.test.ts, lockedFields +3, at3Baseline todos 9 -> 6 (TXN-01, A27, TXN-04 now pass);
       disposable Postgres + built backend + vite preview: tests/e2e/chunk-c-transactions/at3.spec.ts desktop-1440 2/2, mobile-375 1 pass 1 skipped (desktop-only panel);
       chunk-b + chunk-c desktop-1440 57 pass / 5 skipped / 0 fail
Screenshots: not yet (taken at the phase gate)
Next action: superseded by the gate entry below
```

#### Phase 1 — gate (2026-12-09, uncommitted on `feat/accounts-transactions-3-0`)

```text
Task ID / status: AT-101..107 DONE (102, 104, 106 scoped as noted on the task lines); AT-108 PARTIAL
Moved with reason: ACC-02 scope fields -> AT-402 (needs D-AT-08 net-worth grouping); TXN-17 category ids -> AT-402/701 (semantic migration, needs approval);
       TXN-05 -> AT-701 (Phase 0 disposition); ACC-10 -> AT-304
Audit IDs fixed this phase: TXN-01, TXN-02, TXN-03, TXN-04, TXN-15, ACC-05 (D-AT-10), ACC-06, ACC-08, ACC-09, ACC-11, ACC-12, ACC-13; partial TXN-11, TXN-17
Acceptance IDs covered: A01, A02, A03, A04, A07, A09, A23, A27, A29, A30, A38, A60, A64, A65, A103
Added since checkpoint: utils/balanceEngine.isCorrection (+22 call sites); utils/accountPagesModel.historyCoverage + Activity note;
       TransactionDetailModal "Your changes" panel; withEditLocks explicit unlock; rulesModel.retainHistory
Data: additive optional fields only; no migration; rollback = revert the commit, older documents load unchanged
No-reconciliation check: bank report is information only (Details "Bank reported"), no difference, warning, task, penalty or adjustment;
       no budget enters the forecast (no Planning code touched); no automation overrides a lock or a "Keep my balance" policy
Tests: npm run lint pass; npm test 929 / 913 pass / 0 fail / 16 todo;
       disposable Postgres + built backend + vite preview: at3.spec desktop-1440 3/3, mobile-375 2 pass / 1 skipped (desktop-only panel)
       chunk-b + chunk-c regression (includes at3.spec): desktop-1440 58 pass / 5 skipped / 0 fail; mobile-375 49 pass / 15 skipped / 0 fail
Screenshots: docs/screenshots/accounts-transactions-3-0/phase1/*.jpg (30): ledger-summary, details-bank-reported, activity-coverage,
       form-keep-my-balance, detail-your-changes x 375/768/1440 x light/dark, synthetic seed (before = baseline/ set)
Next action: commit Phase 1 on request, then Phase 2 (AT-201..)
```

#### Phase 2 — gate (2026-12-09, uncommitted on `feat/accounts-transactions-3-0`)

```text
Task ID / status: AT-201, 202, 203, 205, 207 DONE; AT-204 PARTIAL (server-side staged commit / background jobs need a backend design and approval);
       AT-206 PARTIAL (XLSX and PDF need a new dependency and approval). Everything else in Phase 2 is done.
Fixed in passing: Phase 1 link check refused imports that create their account (accountsRef now updated on save);
       import history no longer says "Imported" when the save was refused; CSV export no longer drops columns the first row lacks
Binding decisions: no bank-balance discrepancy, task or adjustment anywhere; ambiguous pending/booked pairs and near-duplicate imports
       are suggestions you confirm, never automatic merges; tombstones and locks hold through sync and import
Tests: npm run lint pass; npm test 951 / 935 pass / 0 fail / 16 todo (new: syncMatcher, statementFormats, importReview incl. saved mappings, dataTransfer bank columns);
       stubbed provider + disposable Postgres, chunks b + c + f: desktop-1440 all pass; mobile-375 all pass except
       W35 "very long task title", which fails the same way on main (pre-existing, not from this work)
Screenshots: docs/screenshots/accounts-transactions-3-0/phase2/*.jpg (18: connection results, pending/booked choice, import confirm; 3 widths x light/dark), reviewed
Next action: commit on request; Phase 3
```

#### Phase 3 — checkpoint (2026-12-09, uncommitted on `feat/accounts-transactions-3-0`)

```text
Task ID / status: AT-308 DONE (scoped); AT-301..307 PARTIAL (what is done and what is open is on each task line); gate NOT passed
Closed audit items: TXN-10 (refunds pair only on evidence; others are suggestions you link or reject)
Fixed in passing: Queue rows on phones had 0px-wide content (shared checkbox is full width on phones);
       deleting one side of a transfer from an account page was refused as a broken link
Binding decisions: no bank-balance check anywhere; broken links are reported, never repaired for you; suggestions never change
       analytics until you confirm; receipts never create or change a transaction
Tests: npm run lint pass; npm test 956 / 941 pass / 0 fail / 15 todo (TXN-10 todo now passes; new: reversalSuggestions, deletionImpact);
       disposable Postgres + documents folder in the scratchpad: chunk-c-transactions/at3-phase3.spec.ts 5 tests, desktop and mobile pass
       (transfer delete is desktop-only: right-click menu); chunks b + c + f: desktop 87 pass; mobile all pass except
       W35 "very long task title" (fails the same way on main)
Screenshots: docs/screenshots/accounts-transactions-3-0/phase3/*.jpg (34), reviewed
Next action: the open AT-301..307 items, then the Phase 3 gate
```

#### Phase 3 — checkpoint 2 (2026-12-09, uncommitted on `feat/accounts-transactions-3-0`)

```text
Task ID / status: AT-301, AT-302, AT-303, AT-308 DONE (scoped); AT-304, AT-305, AT-306, AT-307 PARTIAL; gate NOT passed
Added: Ledger closing balance per day for one account (AT-307); Queue keyboard review (AT-306); edit History (AT-302,
       `Transaction.revisions`, additive, server schema already passes it through); balance preview while editing (AT-303);
       saved views, Columns picker, J/K/X row keys (AT-301)
Fixed in passing: Ledger at 768 had ghost columns (fixed day-header span, cols kept for hidden columns) and a ~55px Amount column
Binding decisions: closing balances are what the ledger says, no bank comparison; history records your edits only, never sync
Tests: npm run lint pass; npm test 961 / 946 pass / 0 fail / 15 todo (new: transactionHistory A33-A35, ledgerViews A36-A37);
       at3-phase3.spec.ts 7 tests (new: AT-301/307 views + balance + keys + columns, AT-302/303 preview + history), desktop and mobile pass
       regression on the final build: chunk-c desktop 67 pass / 8 skip, mobile 57 pass / 18 skip; chunks b + f desktop 60 pass / 4 skip,
       mobile 54 pass / 9 skip / 1 fail (W35 "very long task title", fails the same way on main)
Screenshots: docs/screenshots/accounts-transactions-3-0/phase3/*.jpg (64; new: ledger-closing-balance, ledger-views-menu,
       ledger-views-dialog, detail-history, edit-balance-preview), reviewed
Open for the gate: AT-304 multi-leg and cross-currency fee review; AT-305 allocation workspace (needs Planning P2-03);
       AT-306 merchant identity and manual-vs-bank duplicate types, impact/urgency, Planning Tasks feed; AT-307 visible-vs-full export
```

#### Phase 3 — gate (2026-12-09, uncommitted on `feat/accounts-transactions-3-0`)

```text
Task ID / status: AT-301, AT-302, AT-303, AT-304, AT-308 DONE (scoped); AT-307 DONE; AT-306 PARTIAL; AT-305 PARTIAL, rest BLOCKED on Planning P2-03
Added since checkpoint 2: Queue Duplicates (manual entry the bank also sent; `ignoredDuplicateMatches` in preferences, additive);
       Exchange section on a transfer between currencies; Export menu (rows shown / selected / all)
Carried forward, not gate blockers: AT-305 shared allocation workspace (Planning P2-03); AT-306 merchant identity type,
       impact/urgency ordering, Planning Tasks feed; AT-304 market-rate comparison (needs historical rates)
Binding decisions held: no bank-balance check, discrepancy item or automatic adjustment anywhere; every suggestion (refund,
       pending twin, duplicate) waits for you and a rejection is remembered; broken links are reported, never repaired;
       budgets untouched; no forecast change
Tests: npm run lint pass; npm test 965 / 950 pass / 0 fail / 15 todo (new: manualDuplicates A38-A41);
       at3-phase3.spec.ts 8 tests, desktop and mobile pass (delete and screenshots desktop-only)
Regression (chunks b + c + f, final build): desktop 90 pass / 9 skip / 1 fail, W18 export, expected (Export is now a menu;
       the test now picks "Rows shown" and checks the file name, passes); mobile 76 pass / 23 skip / 1 fail
       (W35 "very long task title", fails the same way on main)
Screenshots: docs/screenshots/accounts-transactions-3-0/phase3/*.jpg (80; new: queue-duplicate, detail-exchange, ledger-export-menu), reviewed
Next action: commit on request; Phase 4
```

#### Phase 4 — checkpoint (2026-12-09, uncommitted on `feat/accounts-transactions-3-0`)

```text
Task ID / status: AT-401 PARTIAL (D-AT-08); AT-406 PARTIAL (ACC-10 delete preview and safe delete); ACC-03 fixed; AT-402..405 TODO; gate NOT passed
Closed audit items: ACC-10 (delete preview + every link handled on purpose); ACC-01 (D-AT-08 residual balances); ACC-03
       (a dated valuation moves today's value only when it is the latest up to today)
Fixed in passing: deleting an account without a symbol filtered investment rows and warrants by `undefined`
Binding decisions: no bank-balance check; nothing deleted or unlinked that the dialog didn't list; closing stays the
       history-keeping option
Tests: npm run lint pass; npm test 968 / 953 pass / 0 fail / 15 todo (new: accountDeletion A42-A44);
       chunk-b-accounts-banking/at3-phase4.spec.ts 2 tests, desktop and mobile pass
Regression (chunks b + c + f, final build): desktop 93 pass / 10 skip / 0 fail; mobile 78 pass / 24 skip / 1 fail
       (W35 "very long task title", fails the same way on main)
Screenshots: docs/screenshots/accounts-transactions-3-0/phase4/*.jpg (12: account-delete-preview, accounts-closed-with-balance), reviewed
Next action: AT-402 ownership and inclusion (ACC-02), AT-403 cash and liquidity, AT-404 workspace, AT-405 savings
```

#### Phase 4 — checkpoint 2 (2026-12-09, uncommitted on `feat/accounts-transactions-3-0`)

```text
Task ID / status: AT-401, AT-402, AT-403, AT-406 PARTIAL; AT-404, AT-405 TODO; gate NOT passed
Closed audit items: ACC-02 (separate net-worth / reports / forecast inclusion, legacy flag mapped explicitly)
Added: `Account.inNetWorth/inReports/inForecast/ownershipShare` (additive; server schema passes them through);
       Cash tab 'Pending, not booked'
Noted: on the Cash tab the total includes a closed account with money left (D-AT-08) while the 'Where your money sits'
       bar shows open accounts only; align when AT-401 is finished
Binding decisions: no bank-balance check; an ownership share changes only your net worth, never who sees what;
       budgets untouched
Tests: npm run lint pass; npm test 970 / 955 pass / 0 fail / 15 todo (new: accountScope A45-A46); at3-phase4.spec.ts 3 tests, desktop and mobile pass
Regression (chunks b + c + f, final build): desktop 94 pass / 10 skip / 0 fail; mobile 79 pass / 24 skip / 1 fail
       (W35 "very long task title", fails the same way on main)
Screenshots: docs/screenshots/accounts-transactions-3-0/phase4/*.jpg (24; new: accounts-cash-pending, account-form-counts-in), reviewed
Next action: AT-405 savings interest, AT-404 account workspace, rest of AT-401/403/406, then the Phase 4 gate
```

#### Phase 4 — checkpoint 3 (2026-12-09, uncommitted on top of cc40ab79)

```text
Task ID / status: AT-401..406 PARTIAL; gate NOT passed
Added: `Account.rateHistory` (additive); account page Transfer and Review actions; savings hero splits paid and estimated interest
Binding decisions: estimated interest is display only (no transaction, no balance, no forecast cash); no bank-balance check
Tests: npm run lint pass; npm test 971 / 956 pass / 0 fail / 15 todo (new: savingsRates A47); at3-phase4.spec.ts 4 tests, desktop and mobile pass
Regression (chunks b + c + f, final build): desktop 95 pass / 10 skip / 0 fail; mobile 80 pass / 24 skip / 1 fail
       (W35 "very long task title", fails the same way on main)
Screenshots: docs/screenshots/accounts-transactions-3-0/phase4/*.jpg (30; new: account-savings-workspace), reviewed
Next action: remaining AT-401/403/404/405/406 items listed on each task, then the Phase 4 gate
```

#### Phase 4 — checkpoint 4 (2026-12-09, uncommitted on top of 2f531ca8)

```text
Task ID / status: AT-401..406 PARTIAL; gate NOT passed
Added: account Activity 'Open in Ledger'; Review N opens the Queue searched to the account (short-lived session handoff,
       the Queue's existing search; clearing it shows everything)
Tests: npm run lint pass; npm test 971 / 956 pass / 0 fail / 15 todo; at3-phase4.spec.ts 4 tests, desktop and mobile pass
Regression (chunks b + c + f, final build): desktop 95 pass / 10 skip / 0 fail; mobile 80 pass / 24 skip / 1 fail
       (W35 "very long task title", fails the same way on main)
Screenshots: docs/screenshots/accounts-transactions-3-0/phase4/*.jpg (42; new: account-activity-ledger-link, queue-from-account), reviewed
Next action: remaining AT-401/403/404/405/406 items listed on each task, then the Phase 4 gate
```

#### Phase 4 — checkpoint 5 (2026-12-09, uncommitted on top of 522b8703)

```text
Task ID / status: AT-401 (D-AT-08) closed-with-balance now counts beyond the Accounts page; AT-401..406 PARTIAL; gate NOT passed
Rule: `holdsMoney(account)` in utils/accountScope.ts — open, or closed with |balance| >= 0.005
Applied to: Dashboard asset/debt groups and liquid cash (dashboardModel), dashboard account summaries (ui/Summaries),
       All accounts view, financial runway widget, FIRE inputs, challenges, Cash split bar (now equals the Cash total),
       net-worth history today point (accountPagesModel.netWorthHistory, which kept past months but dropped today)
Changed expectation: fireModel.test 'ledger history…' now [1500, 1425] (its closed account holds 500)
Left alone: pickers, Forecasting default selections, Investments active list, Invoices (choices, not totals)
Tests: npm test 972 / 957 pass / 0 fail / 15 todo (new: A48); at3-phase4.spec.ts 4 tests, desktop and mobile pass
Regression (chunks b + c + d + e + f, final build): desktop 123 pass / 14 skip / 4 fail; mobile 106 pass / 30 skip / 5 fail.
       The 4 failures on both are chunk-d planning.spec W27 (create a recurring transaction, add a one-time bill,
       notification center) and W28 (add a subscription service); they fail identically on e37fd96f, before A&T 3.0,
       because the Planning 3.0 forms (0153008d) no longer have the 'Name' field the tests look for. Mobile's 5th is W35 (also on main).
Screenshots: phase4 refreshed (42)
```

#### Phase 4 — checkpoint 6 (2026-12-10, uncommitted on top of 88fc1f6f)

```text
Task ID / status: AT-401..406 PARTIAL; gate NOT passed
Added: `goalReservedCash` (utils/accountsModel.ts) and the Cash tab 'Set aside for goals' stat
Binding decisions: reservation is display only; no budget or forecast involvement
Test fix: the AT-401 split check read the stat's counting-up figure; it now reads the final one
Tests: npm run lint pass; npm test 973 / 958 pass / 0 fail / 15 todo (new: A49); at3-phase4.spec.ts 4 tests, desktop and mobile pass
Regression (chunks b + c + f, final build): desktop 94 pass / 10 skip / 1 fail; mobile 80 pass / 24 skip / 1 fail (W35, also on main).
       Desktop's failure was at3.spec AT-105 (Phase 1), which passed 3 of 3 reruns on the same build: a one-off flake, noted
Screenshots: phase4 refreshed (42), reviewed
```

#### Phase 4 — checkpoint 7 (2026-12-10, uncommitted on top of 4ee02a2d)

```text
Added: `Account.noticeDays`; `notAvailableToday` (utils/accountScope.ts); Cash 'Not available today'; savings hero notice
Tests: npm test 974 / 959 pass / 0 fail / 15 todo (new: A50); at3-phase4.spec.ts 4 tests, desktop and mobile pass
Regression (chunks b + c + f, both projects in one run, 4 workers): 175 pass / 34 skip / 1 fail (W35 mobile, also on main), 5.0 min
Test loop change: each test registers its own user, so the suite runs in parallel (config default is fullyParallel). The same
       suite took ~19 min serial with identical results; regressions from here use --workers=4 with both projects in one run.
       Cadence (user decision 2026-12-10): the phase spec after each task; the full regression before each commit and at the phase gate.
Screenshots: phase4 refreshed (42)
```

#### Phase 4 — checkpoint 8 (2026-12-10, uncommitted on top of 196c17f1)

```text
Added: `Account.closedOn`; close-date dialog in the account form; '· Closed <date>' in the account header
Tests: npm run lint pass; npm test 974 / 959 pass / 0 fail / 15 todo; at3-phase4.spec.ts 5 tests, desktop and mobile pass
Regression (chunks b + c + f, both projects, 4 workers): 177 pass / 34 skip / 1 fail (W35 mobile, also on main), 5.1 min
Screenshots: phase4 (48; new: account-close-date; account-activity-ledger-link now scrolls to the button), reviewed
```

#### Phase 4 — checkpoint 9 (2026-12-10, uncommitted on top of 196daeca)

```text
Added: `Account.archivedOn`; `canArchive` (utils/accountsModel.ts); Archive/Unarchive on the account page and the list menu
       (list menus are hidden on phones by design, so the account page is the phone path); Archived group on Accounts
Tests: npm run lint pass; npm test 977 / 962 pass / 0 fail / 15 todo (new: A51); at3-phase4.spec.ts 6 tests, desktop and mobile pass
Regression (chunks b + c + f, both projects, 4 workers): 179 pass / 34 skip / 1 fail (W35 mobile, also on main), 5.2 min
Screenshots: phase4 refreshed (48), reviewed
```

#### Phase 4 — gate (2026-12-10, on top of adfc23a5)

```text
Task ID / status: AT-401..406 DONE (scoped); what is ALREADY EXISTS or carried forward is on each task line; GATE PASSED (scoped)
Added since checkpoint 9: Cash 'Free to use' (`freeToUseCash`); 'No activity since <month>' on quiet open accounts (`dormantSince`);
       transfer suggestion on Checking's Cash runway (`transferSuggestion`, prefilled transfer, nothing saved until you confirm);
       Undo after deleting an account (`snapshotForDelete` / `restoreDeletedAccount`: re-adds by id only if gone, relinks only empty
       fields, so later edits win); 'Plan interest' on savings (`plannedInterestDraft`, usual recurring form, hidden once planned)
Already exists (verified): Reports scope (`accountIdsIn(accounts, 'reports')` for All, the picker for one account); per-account
       forecast as sections (Cash runway, Balance and projection); allocation as the Cash split bar
Carried forward with reason: household scopes and joint-account dedupe (single-user data); TXN-17 category ids (AT-701, needs
       approval); FX donors for transfer suggestions; a server-side bin for deleted accounts (recovery is the 15 s Undo)
Binding decisions held: no bank-balance check, discrepancy item or automatic adjustment; the transfer suggestion and interest plan
       create nothing until you save; goal money and locked money are display only; budgets untouched and never in the forecast;
       Undo never overwrites a later edit
Tests: npm run lint pass; npm test 983 / 968 pass / 0 fail / 15 todo (new: A52-A57); at3-phase4.spec.ts 8 tests, desktop and mobile pass
Regression (chunks b + c + d + e + f, both projects, 4 workers): 237 pass / 34 skip / 9 fail, 7.7 min. All known: planning.spec
       W27/W28 x4 per project (fail identically on e37fd96f, before A&T 3.0: Planning 3.0 forms have no "Name" field) and W35 mobile
       (also on main)
Fixed at the gate: the transfer tip overflowed the runway card, and it was timed off the lowest day instead of the first day below zero
Screenshots: docs/screenshots/accounts-transactions-3-0/phase4/*.jpg (60; new: accounts-cash-free, account-transfer-suggestion), reviewed
Next action: Phase 5 (card/loan allocation and schedule regressions)
```

#### Phase 5 — gate (2026-12-10, uncommitted on top of 7dbfb8f5)

```text
Task ID / status: AT-501, AT-506 DONE (scoped); AT-504, AT-507 ALREADY EXISTS; AT-505 ALREADY EXISTS + fixed; AT-502, AT-503 PARTIAL;
       GATE PASSED (scoped)
Added: card page pending holds and spending-vs-payment note; 'Change expected payment' (Planning's override dialog) on the card;
       utils/lenderSchedule.ts and 'Import or paste' on the loan Payment plan (replaces the bulk-edit parser)
Fixed: pasted loan payments with decimal commas were split at the comma; bulk edits could overwrite paid installments
Acceptance: A72-A77 tests/unit/at3Phase5.test.ts (engine already correct; my first fixtures misread which statement is current);
       A78-A83 already covered (financialCoreIntegrity M01-M19, REVIEW-002/004, earlyPayment, planning3Overrides); A84 lenderSchedule.test.ts
Carried forward with reason: printed statement figures as evidence; cross-currency card settlement end to end; installment purchases,
       several payment sources, benefits; loan rate history, refinancing, balloon; loan edit audit trail; XLSX/PDF lender files
       (with AT-206); balance-continuity check and versioned lender schedules
Binding decisions held: no bank-balance or statement closing-balance check; card and loan changes are forecast-only edits through the
       existing override paths, the Ledger and the contract untouched; nothing imported is applied before the preview; no budget change
Tests: npm run lint pass; npm test 994 / 979 pass / 0 fail / 15 todo (new: at3Phase5 A72-A77, lenderSchedule x5);
       at3-phase5.spec.ts 2 tests, desktop and mobile pass
Regression (chunks b + c + d + e + f, both projects, 4 workers): 241 pass / 34 skip / 9 fail, 7.8 min, all known (planning W27/W28 x4
       per project, W35 mobile)
Screenshots: docs/screenshots/accounts-transactions-3-0/phase5/*.jpg (18: card-expected-payment, card-change-payment, loan-import-preview), reviewed
Next action: commit on request; Phase 6 (asset valuation and ownership)
```

#### Phase 6 — gate (2026-12-10, uncommitted on top of 1cf49092)

```text
Task ID / status: AT-601, AT-603, AT-605 DONE (scoped); AT-602, AT-604 PARTIAL; GATE PASSED (scoped)
Added: `valuationKnownAt` + net-worth 'estimated' flag (ACC-04); D-AT-09 conversion (utils/propertySeries.ts, run once per load in
       App after the loaded baseline so it saves like an edit; new properties are created already converted) and 'Not in your
       forecast' on the property page; vehicle ownership 'Company'; sale flow: optional booking, selling costs, loan note, close date,
       result, value restored on Reopen (`closureDetails.fees`, `closureDetails.valueBefore`, `Account.propertySeriesConvertedOn`;
       all additive)
Changed behaviour (approved, D-AT-09): property details no longer generate forecast items; existing ones are kept as ordinary
       recurring items you can edit or remove, announced once
Fixed: Reopen after a sale set the asset to the sale price instead of its value before
Acceptance: A86/A87 at3Baseline; A88-A91 and D-AT-09 tests/unit/at3Phase6.test.ts; A92 at3-phase6.spec.ts
Carried forward with reason: valuation method/source/recorded date; property acquisition, renovation and energy fields, sale
       scenario, documents; per-vehicle cost breakdown and depreciation apart; outstanding rent per tenant; planned sales in the forecast
Binding decisions held: no bank reconciliation; nothing posted, settled or forecast without your action (sale money only into the
       account you pick, loans never settled, property items only when you add them); budgets untouched
Tests: npm run lint pass; npm test 999 / 985 pass / 0 fail / 14 todo (ACC-04 todo now passes; new: at3Phase6 x5);
       at3-phase6.spec.ts 2 tests, desktop and mobile pass
Regression (chunks b + c + d + e + f, both projects, 4 workers): 245 pass / 34 skip / 9 fail, 8.0 min, all known (planning W27/W28 x4
       per project, W35 mobile)
Screenshots: docs/screenshots/accounts-transactions-3-0/phase6/*.jpg (12: property-not-in-forecast, property-record-sale), reviewed
Next action: commit on request; Phase 7 (rules, merchants, privacy and locks)
```

#### Phase 7 — gate (2026-12-10, on top of 5859fb5a; committed 57156a31)

```text
Task ID / status: AT-701 DONE (scoped); AT-703 ALREADY EXISTS; AT-702, AT-704, AT-705, AT-706, AT-707 PARTIAL; GATE PASSED (scoped)
Added (all additive): `TransactionRuleCondition.currency`, `Transaction.locationSource`, `AppPreferences.dismissedRuleSuggestions`;
       `safePattern` (utils/rules.ts), `saveMerchant` (utils/merchantModel.ts)
Changed behaviour: older amount rules are unchanged (any currency) and labelled so; rule suggestion ids are now stable, so
       dismissals made before this release (never saved) do not carry over
Fixed: merchant merge overwrote the target's details; refunds counted as merchant spending in trends; pending and future rows in
       merchant totals; suggestions invisible while you have no rules; editor accepted '12xyz' the engine then never matched
Acceptance: A58/A59/A62/A66(id)/A67/A71 tests/unit/at3Phase7.test.ts; A59/A62/A70 at3Baseline (todos now pass); A60/A63-A65 existing
       rulesModel tests; A69 at3Baseline; A59/A62/A66 at3-phase7.spec.ts
Carried forward with reason (each needs a design pass, not a fix): extra builder conditions, nested groups and effective dates;
       simulation scopes; rule groups, versions and import/export; stable merchant IDs, aliases, split and rollback; profile
       analytics; enrichment preview list and sources
Binding decisions held: no bank reconciliation; rules never touch locked fields and apply only on confirmation; no external calls;
       budgets untouched
Tests: npm run lint pass; npm test 1005 / 994 pass / 0 fail / 11 todo (merchantTrends reference updated to net-per-month,
       rulesModel sentence now says '(any currency)'); at3-phase7.spec.ts 2 tests, desktop and mobile pass
Regression (chunks b + c + d + e + f, both projects, 4 workers): 249 pass / 34 skip / 9 fail, 8.0 min, all known (planning W27/W28 x4
       per project, W35 mobile)
Screenshots: docs/screenshots/accounts-transactions-3-0/phase7/*.jpg (12: rule-amount-currency, rule-pattern-refused), reviewed
Next action: commit on request; Phase 8 (integration and production readiness)
```


#### Phase 8 — checkpoint (2026-12-10, uncommitted on top of 57156a31)

```text
Task ID / status: AT-801, AT-802, AT-803, AT-804 IN PROGRESS; AT-805 TODO
Added: AT-801 budget-never-in-forecast test; AT-802 Data checks on All accounts (utils/dataQuality.ts,
       components/accounts/DataChecks.tsx, `AppPreferences.dismissedDataIssues`, additive; Accounts now receives
       enableBankingConnections); AT-803 import limits (statement files 25 MB, lender files 1 MB, pasted schedules 2,000
       lines / 1,000 characters per line); AT-804 phone-width overflow test
Fixed at the checkpoint review: the lender file size message was written into the paste box and then read as schedule rows
       (now a separate alert; the text is left alone); the line limit used split(limit), so blank lines could let a longer
       schedule through cut short (now counts every line; new test); the parseLenderSchedule doc comment sat on the constant
Roadmap housekeeping: commit labels for Phases 1, 2, 4 and 7; TXN-17 put back as waiting for approval (it had been moved to
       AT-701 but was not done there); Outstanding approvals and deferrals register added (AP-01..05, DF-01..18); note on
       the audit register Status column
Binding decisions held: Data checks never compare bank and Crystal balances (divergence findings excluded, test asserts no
       reconcile/discrepancy/bank balance wording); nothing is changed for you; budgets never reach the forecast
Tests: npm run lint pass; npm test 1009 / 998 pass / 0 fail / 11 todo (new: at3Phase8 x2, lenderSchedule AT-803 x2);
       at3-phase8.spec.ts not rerun at this checkpoint
Screenshots: docs/screenshots/accounts-transactions-3-0/phase8/data-checks-{320,768,1440}-{light,dark}.jpg
Open approvals: see Outstanding approvals and deferrals (AP-01..05; DF-01..18 proposed)
Next action: commit Phase 8 progress on request; continue AT-801 (Planning integration across pages), then the rest of
       AT-802 (duplicates, Queue and Planning Tasks links)
```
