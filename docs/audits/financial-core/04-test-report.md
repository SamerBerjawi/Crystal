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
