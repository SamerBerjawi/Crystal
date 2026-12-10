# Accounts & Transactions 3.0 — Phase 0 assessment

Date: 2026-12-09. Baseline: `feat/planning-3-0` at `0153008d` (`main` `fc78454f` + Planning 3.0 Phase 0–1, see §2). Branch: `feat/accounts-transactions-3-0`.
Data: synthetic only (demo seed, unit fixtures, disposable Postgres). No production data, real bank calls or credentials.

## 1. Inventory (AT-001)

**Routes** (`hooks/useAppRouter.ts`, hand-rolled, no router library). Every existing route and deep link is preserved.

| Surface | Route | Implementation |
|---|---|---|
| All / Cash / Cards / Loans / Assets | `/accounts?tab=all|accounts|cards|loans|assets` | `pages/Accounts.tsx`, `components/accounts/AllAccountsView`, `HubSummaries`, `accountsModel.AccountsTab` |
| Account detail | `/accounts/<id>` (`?tab=` keeps the hub tab) | `pages/AccountDetail.tsx` → `AccountShell` + layouts: `CheckingLayout`, `SavingsLayout`, `MealVoucherLayout` (Cash), `CreditCardLayout`, `LoanLayout`, `LiabilityLayout` (Debt), `PropertyLayout`, `VehicleLayout`, `OtherAssetLayout` (Assets), `InvestmentLayout`, `WarrantLayout`, `PensionLayout`, `SpareChangeLayout` (Investment shells) |
| Ledger | `/transactions` | `pages/Transactions.tsx` `LedgerView`, `transactionsLedgerModel`, `useTransactionLedgerActions` (split, combine, match transfer, bulk category/edit/delete, duplicate, make recurring, clear location, export) |
| Queue | `/transactions?tab=review` | `components/ReviewQueue.tsx` (synced review, matcher, duplicates) |
| Rules + Advanced | `/rules` (tabs Rules / "Test & History") | `pages/Rules.tsx`, `utils/rules.ts`, `utils/rulesModel.ts`, `ruleSuggestions.ts`; filters All / Always file / Your rules / Inactive |
| Merchants / Institutions | `/merchants` | `pages/Merchants.tsx`, `MerchantDetailModal`, `MerchantBranches`, `merchantModel`, `merchantTrends` |
| Import / export / backup | `/data-management` | `pages/DataImportExport.tsx`, `ImportWizard` (CSV only), JSON backup/restore (`utils/backup.ts`) |
| Bank connections | `/integrations`, `/enable-banking/callback` | `EnableBankingIntegrationCard`, `EnableBankingSyncModal`, `hooks/useEnableBankingSync.ts`, `utils/enableBankingMapper.ts`, server `ebCredentials`, `enable_banking_auth_states` |

**Persistence.** One JSONB document per user (`financial_data.data`), zod `entityRecordSchema` = record of any, so additive fields need no SQL migration. Optimistic concurrency: `lastUpdatedAt`/`previousUpdatedAt` → 409; `last_request_id` idempotency; serialized client save queue; three-way merge on 409 (`utils/threeWayMerge.ts`, id-first). There is **no server-side operation boundary per financial action**: every action is a client state change that the debounced autosave persists as one snapshot.

**Import formats.** CSV (wizard, locale-aware `parseAmount`), JSON backup. **Missing**: XLSX, OFX/QFX, CAMT.053, MT940, PDF tables (AT-206).

## 2. Planning 3.0 coordination and ownership (AT-002)

Planning 3.0 is **active on this same branch** (`feat/planning-3-0`, uncommitted, Phase 1 gate passed 2026-12-09). It already delivered the shared override authority A&T needs (ADR-001 in `docs/audits/planning-3-0/`).

| Shared concern | Single owner / implementation | A&T uses it for | Rule |
|---|---|---|---|
| Projected occurrence overrides (amount, date, account, skip, suppress, resolve) | Planning: `recurringTransactionOverrides` + `utils/occurrenceOverrides.applyOccurrenceAction` (revisioned, source snapshot, orphan/conflict detection) | AT-503 card statement overrides, AT-505 loan installment defer/suppress, A77, A82, A99 | No second override store. Loan installment *contract* edits stay in `loanPaymentOverrides` (contract) — different domain, documented in ADR-001 |
| Actual-to-obligation matching | Planning engine `scheduleModel.matchPaidDetailed` (+ loan/card pre-allocation) | AT-305 workspace, A96, A97 | A&T extends it (multi-payment = Planning P2-03, same code); never a parallel matcher |
| Balance effect, restatement, as-of, analytics eligibility | A&T: `utils/balanceEngine.ts` | Planning consumes via `forecastFromData` start balances | One function per question; Planning does not re-derive balances |
| Transaction save / delete / split / combine / transfer | A&T: `planTransactionChanges` + `useDomainCrudHandlers.handleSaveTransaction` | Planning posting (`Post`, mark paid) calls the same path | AT-106 wraps this, does not replace it |
| Transaction field locks, deletion tombstones | A&T: `utils/lockedFields.ts`, connection `deletedTransactionIds` | — | Distinct from forecast overrides (projections) |
| Card statement allocation | A&T: `creditCardModel.reconcileCreditCardStatements` | Planning card-payment events | Planning reads, never re-allocates |
| Loan schedule and P/I | A&T: `generateAmortizationSchedule`, `loanMath.resolveLoanPaymentBreakdown` | Planning loan events and Debt Payoff | Planning P4-04 ↔ AT-507 share the contract schedule |
| Safe-to-spend / liquidity | Planning P5-03 (unify three implementations) | AT-403 Cash view consumes it | A&T builds no fourth implementation |
| Data quality issues | Shared issue records (AT-802 ↔ Planning P7-01 Tasks) | Queue resolves, Tasks prioritises | One issue store |

**Branch sequencing (proposed).** Commit Planning Phase 1 first, then branch `feat/accounts-transactions-3-0` from it so the override and event-field changes are shared, not duplicated. Phase 0 here is docs and tests only, so it does not conflict. **Migration IDs**: there are no SQL migrations for the data blob; additive fields are versioned by a `schemaVersion`-free "optional field + default" rule, and the only SQL changes (new tables, if any, e.g. durable audit in AT-107) use `database.ts` `CREATE TABLE IF NOT EXISTS`. Coordination rule: one of the two workstreams owns each new field name (table above).

**Integration fixtures**: `tests/unit/planning3*.test.ts` (overrides, reconciliation, baseline) and `tests/unit/at3Baseline.test.ts` share the same synthetic builders; `tests/e2e/chunk-d-planning/planning3.spec.ts` gives a Postgres browser harness with a synthetic mortgage contract that A&T loan work reuses.

**Binding decisions recorded:** A (no bank balance reconciliation), B (user control and provenance), C (Planning compatibility). They are D-AT-01..03 in the roadmap.

## 3. Audit register dispositions (33 findings)

Evidence key: `src` = source location on current tree; `fx` = fixture in `tests/unit/at3Baseline.test.ts` (todo = reproduced defect, pass = prior fix holds).

| ID | Disposition | Evidence | Target |
|---|---|---|---|
| ACC-01 | CONFIRMED — closed accounts with a residual balance drop out of net worth everywhere, consistently (Accounts stats, Home `dashboardModel:765/1063`, safe-to-spend, FIRE, Ask Crystal). History (`netWorthHistory`) respects `closureDetails`. Including residuals is a **semantic change → D-AT-08** | src `pages/Accounts.tsx:85-91` | AT-401/406 |
| ACC-02 | CONFIRMED — only `includeInAnalytics`; no hidden, ownership/share, forecast or net-worth inclusion fields (vehicle `ownership` is unrelated) | src `types.ts:205` | AT-108/402 |
| ACC-03 | CONFIRMED — saving a valuation sets `balance` to it whatever its date; deleting one correctly uses the latest. A backdated 375 000 replaces today's 430 000 | src `pages/AccountDetail.tsx:137-156` | AT-601 |
| ACC-04 | PARTIAL — purchase price is now the pre-history anchor; with neither history nor purchase price, today's value is reported as history | src `utils/accountPagesModel.ts:332-338`, fx todo | AT-601 |
| ACC-05 | PRODUCT DECISION (binding A) — today: per-sync `updateBalance` (modes full / incremental / none + balance), bank value replaces the anchor (plus future-dated offset). No protected manual balance. No discrepancy UI exists (good) | src `useEnableBankingSync.ts:247,515-535` | AT-103/205 |
| ACC-06 | CONFIRMED — balance sync overwrites `account.currency` with the bank's | src `useEnableBankingSync.ts:533` | AT-104/205 |
| ACC-07 | CONDITIONAL — transactions, balances and connection metadata are set in one tick, so normally one autosave snapshot; but no server operation boundary, success toast fires before the save is confirmed, and a later 409 merge could split them. Truncated pagination keeps the old `lastSyncedAt` (good) | src `useEnableBankingSync.ts:505-560` | AT-204 |
| ACC-08 | CONFIRMED — histories walk back from today; `openingDate` only bounds net-worth history; no coverage label | src `accountPagesModel.netWorthHistory`, `useAccountPage` | AT-103 |
| ACC-09 | PARTIAL — `isBalanceAdjustment`/`isMarketAdjustment` flags exist and ~20 modules filter them by hand; the Ledger summary does not; manual adjustments are categorised `Income`/`Miscellaneous` | src `AccountDetail.tsx:170-185`, `transactionsLedgerModel:449` | AT-101 |
| ACC-10 | CONFIRMED (severe) — `handleDeleteAccount` hard-deletes the account's transactions (leaving the other leg of every transfer as an orphan), investment transactions and warrants **by symbol** (can hit another account with the same symbol), bills and series; leaves `loanPaymentOverrides`, goals and `settlementAccountId` references. Confirm dialog only, no impact preview | src `hooks/useDomainCrudHandlers.ts:304-320` | AT-406 |
| ACC-11 | CONFIRMED — Accounts → Ledger passes the account **name** | src `App.tsx:1275` | AT-108 |
| ACC-12 | CONFIRMED — account history converts foreign rows at today's rates, unlabelled | src `useAccountPage.ts:25` | AT-104 |
| ACC-13 | PARTIAL — most layouts read `new Date()` per render; `CreditCardLayout` memoises today on mount | src `CreditCardLayout.tsx:89` | AT-108 |
| ACC-14 | CONFIRMED — `payoffPath`/`interestAlong` use nominal/12 float math, unlabelled as an estimate | src `accountPagesModel.ts:181-208` | AT-504/507 |
| ACC-15 | CONFIRMED, stronger than stated — property metadata **automatically generates** forecast series for tax, insurance, HOA and rent (`prop-tax/ins/hoa/rent-*`). Conflicts with A91 / binding C; changing it alters users' forecasts → **D-AT-09** | src `utils.ts:961-1030` | AT-602/603 |
| TXN-01 | CONFIRMED — category totals add the split parent and its children (200 for a 100 split) | fx todo | AT-101 |
| TXN-02 | CONFIRMED — Ledger summary counts pending and balance corrections as flow (87 vs 50); canonical `actualAnalyticsTransactions` already excludes pending/future (pass) | fx todo + pass | AT-101 |
| TXN-03 | CONFIRMED — rule apply writes history (preferences) and transactions separately; success toast is unconditional | src `pages/Rules.tsx:163-173` | AT-107 |
| TXN-04 | CONFIRMED — undo restores the pre-run snapshot over a later manual edit | fx todo | AT-107 |
| TXN-05 | CONFIRMED — amount conditions have no currency | fx todo | AT-701 |
| TXN-06 | CONFIRMED + documented — D-105: destination filing runs only when no original filing matched. Behaviour pinned by a passing fixture; changing it needs approval (D-AT-05) | fx pass | AT-701 |
| TXN-07 | CONFIRMED — `^(a+)+$` on 28 chars took 5.07 s on the main thread | fx todo | AT-701 |
| TXN-08 | CONFIRMED — fallback fingerprint includes user-editable merchant/description (an edit makes the bank row reimport), suffixes depend on in-batch order, and the fingerprint index includes manual rows (a bank row can silently attach to a manual entry) | src `useEnableBankingSync.ts:432-470` | AT-202 |
| TXN-09 | CONFIRMED — pending→booked settles only when the same id/sureId returns; a new provider id imports a second row | src `useEnableBankingSync.ts:449-455`, `lockedFields.syncFill` | AT-203 |
| TXN-10 | CONFIRMED — keyword-gated, but a "Return Shop B" +42 pairs with an unrelated Shop A −42 and both leave analytics | fx todo | AT-305 |
| TXN-11 | PARTIAL — match-as-transfer is one save; bulk delete removes both legs and split children; undo restores snapshots blindly; account delete orphans legs (ACC-10) | src `useTransactionLedgerActions.ts:153-166,344-363` | AT-106/304 |
| TXN-12 | PARTIAL — tombstones are per provider account on the connection, carried across reconnect by `identificationHash`/account number; keyed by `sureId`, so order-dependent fallback ids can miss | src `useEnableBankingSync.ts:339,458,544` | AT-202 |
| TXN-13 | ALREADY FIXED (TX-004) — opt-in, default off, only rows without any location evidence (pass). Remaining: stamped location not labelled inferred (todo) | fx pass + todo | AT-707 |
| TXN-14 | CONFIRMED — dismissed suggestions are component state | src `pages/Rules.tsx:85` | AT-704 |
| TXN-15 | CONFIRMED — history capped at 10 runs / 500 logs inside preferences | src `pages/Rules.tsx:30-31` | AT-107 |
| TXN-16 | CONFIRMED — merchants are keyed by normalised name; no stable id, alias, processor or brand identity | src `types.ts`, `brandfetch.normalizeMerchantKey` | AT-705 |
| TXN-17 | CONFIRMED — account filter and links by name; transactions store category **names** | src `transactionsLedgerModel.ts:314`, `App.tsx:1275` | AT-108 |
| TXN-18 | CONFIRMED — one `needsReview` boolean covers review, categorisation and reconciliation | src `types.ts:385` | AT-306 |

Additional observation (corrected in Phase 1): `budgetModel.ts:135` counts a combined parent once and skips its underlying rows, so there is no double count. The Ledger summary had the double count (TXN-01) and is fixed in AT-101.

**Prior fixes (mandatory gates) — all hold:** TX-001 mixed-currency queue total 199 (`syncedReview.test.ts`), TX-002 strict/decimal-comma amount (fx pass), TX-003 precedence documented (fx pass), TX-004 branch evidence (fx pass), mortgage economic split 1650 = 1149 + 501 (fx pass, A78), decimal P/I entry, terminal expired warrant installments, installment by actual date and partial reconciliation (financial-core and Planning suites, green).

## 4. Baselines (AT-003)

| Check | Command | Result (2026-12-09) |
|---|---|---|
| Typecheck/lint | `npm run lint` | pass |
| Unit + standalone | `npm test` | 911 tests, 891 pass, 0 fail, 20 todo (11 Planning, 9 A&T reproductions); no `✕` |
| Server build | `cd server && npm run build` | pass |
| Frontend build | `npx vite build` | pass |
| Browser, disposable Postgres | `E2E_BASE_URL=… npx playwright test chunk-b-accounts-banking chunk-c-transactions --workers=1 --project=<p>` | desktop-1440: 55 pass, 5 skipped, 0 fail (5.7 min); mobile-375: 47 pass, 13 skipped (desktop-only cases), 0 fail (5.1 min) |
| Screenshots | `at3shots.mjs` (demo data, fresh contexts) | 96: 16 views × 375/768/1440 × light/dark in `docs/screenshots/accounts-transactions-3-0/baseline/` |

Benchmark (`npx tsx docs/audits/accounts-transactions-3-0/benchmark.ts`, M-series laptop, 7 runs, rule preview 3 runs):

| rows | accounts | rules | display p50/p95 ms | summary | analytics + reversal | account totals | rule preview |
|---|---|---|---|---|---|---|---|
| 1 000 | 5 | 20 | 0.3 / 0.9 | 0.5 / 1.6 | 0.3 / 3.3 | 0.1 / 0.7 | 3.4 / 4.1 |
| 10 000 | 10 | 50 | 3.0 / 3.9 | 3.1 / 5.3 | 3.6 / 5.5 | 0.5 / 0.6 | 26.4 / 41.9 |
| 50 000 | 20 | 200 | 14.4 / 17.9 | 14.5 / 28.1 | 39.3 / 41.8 | 1.8 / 2.5 | 440.2 / 451.0 |

Rule preview grows with rows × rules (0.44 s at 50k × 200) and is the first candidate for AT-804. Sync dedupe is inside the hook and cannot be benchmarked until AT-202 extracts it.

## 5. Financial semantics (AT-004)

- **Balance storage.** `account.balance` is a stored running effective balance. Every save adjusts it by the native balance effect of added/removed/changed rows (`planTransactionChanges` → `applyBalanceChanges`). It **includes confirmed future-dated rows** and **excludes pending** (`isRestatedForBalance`). `asOfAccountBalance` subtracts movements after the as-of date. A balance sync sets `balance = bank value + future-dated offset`, so imported rows are not counted twice (A05 holds by construction).
- **Consequence for binding decision A.** With balance sync on, a deliberate edit to an imported row (A01, A51) changes the effective balance until the next balance sync, which then resets it to the bank's figure. That is the current, user-chosen policy ("update balance"), not a defect — but A02 needs an explicit *protected effective balance* option, with confirmation before replacing it (AT-103/205, D-AT-06). No discrepancy is computed or shown today, and none will be.
- **Splits and combines.** Split parent carries the balance; children carry analytics. Combined parent is display only. Balance and analytics restatement rules live in `balanceEngine` and are correct; the Ledger summary and budget model bypass them (TXN-01, observation above).
- **Transfers.** Two rows sharing `transferId`, each in its own account currency; loan legs carry `principalAmount`/`interestAmount`; `economicLoanTransactions` converts the cash leg to interest-only for analytics.
- **FX.** Rows keep their currency; the balance effect converts to the account currency with `conversionRates` (current table). No dated rates; missing rates fall back inside `convertCurrency` (AT-104).
- **Locks and tombstones.** `lockedFields` protects merchant and description on synced rows only; deletion tombstones live on the connection account. Category, amount, date and account corrections are not protected from sync (fx todo, AT-105).
- **Ownership and permission.** One user owns one data document; server routes are per authenticated user. No household or joint sharing exists, so A13/A14 start from a single-owner model (AT-402).
- **Backup/restore.** Covered by the merged `backupRestore.integration.test.ts` on disposable Postgres (backend-reliability phase); re-run in the AT-803 gate.

**No-bank-reconciliation acceptance gate (A01, A07, A108).** A change fails review if it adds any of: a computed bank-vs-effective difference shown as a problem, a warning/health/queue/task/forecast item or penalty caused by such a difference, statement closing-balance checkpoints, reconciled-period locks, or adjustment transactions generated to force agreement. Check: grep the diff for new uses of reported bank balances outside the neutral "last reported" detail, plus the A07 fixture in AT-103.

## 6. Decisions needed before the semantic changes

| ID | Question | Options (recommended first) |
|---|---|---|
| D-AT-08 (ACC-01) | Closed accounts with a non-zero residual balance in net worth | (a) Include residual balances in net worth and show them in a "Closed with a balance" group; zero-balance closed accounts stay out. (b) Keep excluding them, show a neutral note |
| D-AT-09 (ACC-15) | Property tax/insurance/HOA/rent auto-generated forecast series | (a) Keep existing series for current users as explicit, editable commitments (one-time conversion into ordinary recurring items, with notice), and stop auto-generating new ones from metadata. (b) Keep auto-generation, add a per-property toggle |
| D-AT-10 (ACC-05/A02) | Protected effective balance | (a) Per-account policy: "Bank updates the balance" (today's default) or "Keep my balance" (bank value shown as neutral info only); switching to bank asks for confirmation. (b) One global setting |
| D-AT-11 (TXN-06) | Destination filing after a keyword rule renames to a filed merchant | (a) Keep D-105 exactly (pinned by fixture) and explain it in the rule preview. (b) Let the destination filing override |
