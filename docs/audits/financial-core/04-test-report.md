# Crystal Financial Core — Test & Verification Report

## 1. Commands Executed & Results

| Command | Result | Details |
|---|---|---|
| `npm run lint` (`tsc --noEmit && tsc -p tsconfig.strict.json`) | **PASS** | 0 errors across standard & strict TypeScript configs |
| `cd server && npm run build` (`tsc`) | **PASS** | 0 errors across backend CommonJS package |
| `npx vite build` | **PASS** | 9,189 modules transformed cleanly; no version bump triggered |
| `npm test` | **PASS** | **806 / 806** `node:test` unit tests PASS (baseline 793 + 13 new test groups in `financialCoreIntegrity.test.ts`), plus `utils.test.ts`, `crypto.test.ts`, `schemas.test.ts`, `rateLimit.test.ts`, `lockRules.test.ts` all PASS |

## 2. Independent Financial Truth Fixtures (`tests/unit/financialCoreIntegrity.test.ts`)

| Fixture | Manually Verified Ground Truth | Test Status |
|---|---|---|
| **Fixture A — Mortgage Payment** | Checking €10,000 → €8,800; Mortgage −€100,000 → −€99,250; Net worth change −€450 (Ledger + Forecast + Form) | **PASS** |
| **Fixture B — Credit Card Settlement** | Estimate €2,264.55 vs confirmed €2,342.88 transfer → €0.00 remaining on closed statement, +€78.33 excess allocated to open statement | **PASS** |
| **Fixture C — Withheld Warrant Tax** | €10,000 start − €15 sub − €1,000 expense + €4,000 salary = **€12,985.00** (€3,083.14 withheld tax not deducted again) | **PASS** |
| **Fixture D — Internal Transfer** | €5,000 + €2,000 → €4,000 + €3,000 = €7,000 combined; €0 spending in Budgets & Reports | **PASS** |
| **Fixture E — Future-Dated Salary** | Today €10,000; after payday €14,000 (both with and without matching recurring rule; Calendar stays `'upcoming'` before payday) | **PASS** |
| **Fixture F — Split Transaction** | Opening €1,000 − €100 split (€60 + €40) → €900 closing balance, €100 as-of back-out, €60 + €40 = €100 category spend | **PASS** |

## 3. Regression Matrix Coverage

- **Mortgage & Lending (M01–M19)**: Covered by `tests/unit/financialCoreIntegrity.test.ts`, `tests/unit/transactionForm.test.ts`, `tests/unit/paymentPlan.test.ts`, `tests/unit/earlyPayment.test.ts`, `tests/unit/transactionChanges.test.ts`.
- **Reconciliation & Credit Cards (R01–R20)**: Covered by `tests/unit/financialCoreIntegrity.test.ts`, `tests/unit/scheduleModel.test.ts`, `utils.test.ts`.
- **Warrants (W01–W09)**: Covered by `tests/unit/financialCoreIntegrity.test.ts`, `tests/unit/forecastModel.test.ts`.
- **Forecast & Balances (F01–F18)**: Covered by `tests/unit/financialCoreIntegrity.test.ts`, `tests/unit/forecastModel.test.ts`, `tests/unit/accountDetailModel.test.ts`, `tests/unit/overview.test.ts`.
- **Downstream, Backend & Remediation**: Covered by `tests/unit/financialCoreIntegrity.test.ts`, `tests/unit/assistantTools.test.ts`, `tests/unit/netWorthBridge.test.ts`, `tests/unit/investments.test.ts`, `tests/unit/taxPack.test.ts`, `tests/unit/threeWayMerge.test.ts`, `tests/unit/debtPlanInputs.test.ts`, `server/src/alerts.test.ts`.

## 4. Browser-Based Functional Verification

- **Environment**: Isolated dev server (`npm run dev` on `http://localhost:3000`, Demo Mode — no production DB touched).
- **Verified Host Origin**: `http://localhost:3000` (zero blocked origins).
- **Verified Workflows**:
  1. **Mortgage Payment Plan & Auto-Split**: Configured loan (`€185,000`, `3.5%`, `240 mo`, start `2026-01-01`). Opening New Transaction → Transfer (`Checking` → `Loan`, `€1,072.93`) automatically populated Principal & Interest from the payment plan and dynamically updated them when switching dates (`Dec 2026` → `Feb 2026` → `Jan 2027`).
  2. **Decimal Input & Validation**: Typed `650.` (trailing dot preserved), `650.42` (interest updated to `422.51`), `650,42` (comma decimal preserved, interest updated to `422.51`), and `99999` (save blocked with inline + toast error `"Principal cannot exceed the total payment"`).
  3. **Calendar Expiration, Archive & Restore**: Created a one-time bill (`€150.00`), clicked `Mark as expired`, confirmed removal from `Upcoming` and presence in `Archive`, clicked `Restore`, confirmed return to `Upcoming`.
  4. **Cross-Module Parity**: Verified Dashboard, Accounts, Forecasting, Calendar, Budget, Goals, Subscriptions, and Investments loaded cleanly with zero uncaught runtime errors after entering Demo Mode.
- **Note on Existing Test Updates**:
  - Updated 1 assertion in `tests/unit/transactionForm.test.ts` (previously asserted silent clamping of `500` → `100` in `editLoanPart`; updated to assert raw preservation + save rejection per FIX-002).
  - Updated 1 assertion in `tests/unit/forecastModel.test.ts` (previously asserted `warrantTaxBills` shifted ownership to `selected[0]`; updated to assert stable account ownership per AUD-003/W06).

## 5. Performance Notes
- `reconcileCreditCardStatements()` pre-indexes transfers by `transferId` in a single O(N) pass and caps lookback at 60 months so 6,000+ transaction ledgers reconcile in <5 ms.
- `collectSplitParentIds()` runs once per `forecastFromData()` / `computeSafeToSpend()` call and is reused across all accounts (avoiding O(A × N) repeated scans).
- `matchPaid()` computes a tight date bounding box before indexing unlinked candidates so full-horizon reconciliation stays linear in candidate count.
- Full 806-test suite runs in ~44s (within baseline 43.8s — zero performance regression).

## 6. Suites Not Executed
- `tests/e2e/` Playwright Docker stack suite (requires dedicated Postgres/Docker E2E harness stack); live browser QA was executed directly against `http://localhost:3000` instead.


---

## PR #362 Pre-Merge Hardening — Before/After Reproduction & PostgreSQL E2E Verification

### 1. Confirmed Before-vs-After Financial Results

| Finding | Fixture | Before Fix | After Fix |
|---|---|---|---|
| **REVIEW-001** | €100 CC statement + €50 partial settlement | Calendar marked remaining €50 `paid` (reusing `p1-out`); Forecast projected `€0` (`€5,000`) | Calendar keeps €50 `overdue`; Forecast projects `-€50` (`€4,950`) |
| **REVIEW-002** | €1,200 mortgage installment + €400 payment (€100 P / €300 I) | Schedule row #1 marked `Paid` at `€400`; €800 vanished from Calendar/Forecast/Debt Payoff | Schedule row #1 marked `Partial` (`paid: 400`, `remaining: 800`, `remainingP: 800`, `remainingI: 0`); Calendar/Forecast project €800; Debt Payoff reports exact `€99,900` principal |
| **REVIEW-003** | Warrant `pending` + legacy bill `expired` (unconfirmed repair) | `billsAndPayments.length === 0`, warrant stayed `pending` (evidence destroyed) | Legacy bill preserved (`billsAndPayments.length === 1`); discrepancy stays reviewable; confirmed repair migrates status + removes legacy bill atomically |
| **REVIEW-004** | €500 paid bill whose linked tx is edited to €100, then deleted | Bill remained `paid` at `€500` | Edit → `partial` (`allocated: 100`, `remaining: 400` open); Delete → reopened `unpaid` at `€500` |
| **REVIEW-005** | Unpaid CC statement 2 cycles older than `previous` (€300) | `0` synthetic payments emitted (silently dropped) | Emitted as `cc-pmt-cc-2026-10-01` (€300); projected under `overduePolicy: 'all'`, disclosed in `excludedOverdueOccurrences` under `'window'` |
| **REVIEW-006** | Single-sided `xfer-orphan-1` (`Shopping`, +€200) & Cash Advance (-€200) | Orphan `xfer-*` settled statement (`remainingDue: 0`); Cash Advance acted as reversal | Both rejected as settlements (`remainingDue` preserved; Cash Advance increases card debt) |
| **Follow-up 4** | €10,000 @ 24% APR, €100 min + €50 extra (`€150 < €200` interest) | `months: null`, `stuck: []` | `months: null`, `stuck: ['d1']` |

### 2. Full-Pipeline Unit Regression Suite (`tests/unit/financialCoreIntegrity.test.ts`)

Added 7 new full-pipeline suites (20 total suites in `financialCoreIntegrity.test.ts`; **813 / 813** `node:test` unit tests passing + all 5 standalone test scripts):
- `REVIEW-001 Full Pipeline`: €100/€50 partial, €1,000/€500 partial, €1,000 multi-payment €750, full payment, overpayment, future-dated partial settlement, reversed settlement across `reconcileCreditCardStatements → generateSyntheticCreditCardPayments → buildOccurrences → forecastFromData`.
- `REVIEW-002 Full Pipeline`: Partial mortgage payment, `resolveLoanPaymentBreakdown` remainder, Calendar, Forecast, Debt Payoff, mixed explicit + legacy payments, `extraPrincipal` no double-counting, and interest-only deferral partial.
- `REVIEW-003`: Safe preservation + atomic confirmed resolution across all 5 legacy warrant bill statuses (`expired`, `withheld`, `cancelled`, `paid`, `partial`) + deterministic cleanup of provably redundant bills.
- `REVIEW-004`: Full 6-step edit-down & delete-reopen lifecycle across bills, recurring, warrants, and transfers; rejection of invalid explicit links (wrong account, currency, direction, pending, reversed); single-ownership across transfer legs; manual terminal state preservation.
- `REVIEW-005 & REVIEW-006`: Older unpaid historical CC statements, pre-60m lookback `openingDebt`, positive alternative funding account settlement, and negative settlement classifications.
- `Section 2 Edge Cases`: Split-date future transfer legs (funds in transit), 3M vs 1Y forecast horizon independence across boundary future tx, Enable Banking `PDNG` → `isPending: true`, mixed split/combined/ordinary balance effects.
- `Section 3 Follow-Ups 1–4`: Calendar overdue parity, Net Worth Bridge Loan/Lending interest decomposition, backend `lowBalanceAlerts` parity (reconciliation + synthetic CC & loan schedules), Debt Payoff `stuck` detection with `extra > 0`.

### 3. Production-Equivalent PostgreSQL Persistence & Playwright E2E Verification

Executed against an isolated **embedded PostgreSQL 18.4** instance (`tests/e2e/stack/pg.mjs`, port `54329`) + production compiled **Express backend** (`server/dist/index.js`, port `3001`, `NODE_ENV=production`) + **Vite production preview** (`vite preview`, port `4173`):
- **New Financial Core Persistence Suite** (`tests/e2e/regression/financial-core-persistence.spec.ts`): **5 / 5 PASSED** (`10.8s`, 0 console errors):
  1. Mortgage payment with decimal principal & interest (`650.42` / `549.58`, principal-only loan balance `-99,349.58`) persisted to PostgreSQL and survived full page reload.
  2. Editing reconciled €500 transaction to €100 downgraded linked bill to `partial` (`paidAmount: 100`) in PostgreSQL; deleting transaction via hold-to-delete reopened bill to `unpaid` (`linkedTransactionId: undefined`) and survived reload.
  3. Warrant tax `expired` and `withheld` statuses persisted via Calendar actions and survived reload without reverting to `pending`.
  4. Partial credit card settlement (€50 on €100 statement) continued projecting remaining €50.00 in Calendar across reload.
  5. Failed financial mutations (`400` invalid date payload, `409` stale `previousUpdatedAt`) rejected cleanly without corrupting PostgreSQL state.
- **Full Backend Restart Verification**: Wrote mortgage decimal split, partial bill, and expired/withheld warrant terms to PostgreSQL, terminated the Express backend process completely, started a fresh Express backend process against the same PostgreSQL instance, authenticated fresh, and verified `GET /api/data` returned every persisted record identically (`RESTART_PERSISTENCE_VERIFIED_OK`).
- **Existing Playwright Suites (`--project=desktop-1440`)**:
  - `chunk-c-transactions/`: **24 / 24 PASSED** (3 mobile-only skipped)
  - `api/`: **27 / 28 PASSED** (`api/transport.spec.ts` failed only because `vite preview` does not add nginx gzip/security headers; Docker Desktop was not running in this environment)
  - `chunk-d-planning/`: **8 / 13 PASSED** (2 mobile-only skipped; 5 pre-existing failures due to older Nov 10 modal/header UI selector names unrelated to Financial Core: `"Alerts"` vs `/bill alerts|notifications/i` and `"Description"` vs `'Name'`).
