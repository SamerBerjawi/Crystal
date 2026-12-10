# Planning 3.0 — Phase 0 assessment

Branch `feat/planning-3-0` from `origin/main` at `fc78454f` (the roadmap's audit reference). Dated 2026-12-08. Synthetic data only: unit fixtures and the client-side demo dataset in a fresh headless browser context. No live data, NAS, production DB or user dev cache was read.

## P0-01 Repository inventory and data lineage

**Commands (from package.json, not assumed):** `npm run lint` (two tsc passes, incl. `tsconfig.strict.json`), `npm test` (node:test runner over `tests/unit/*.test.ts` plus standalone `✓/✕` scripts), `npm run build` (bumps version, then Vite), `npm --prefix server run build`. Browser: Playwright in `tests/e2e` (projects `desktop-1440`, `mobile-375`) against a real Postgres stack (`tests/e2e/stack/pg.mjs`); `chunk-d-planning/planning.spec.ts` already covers planning pages.

**Persistence.** One JSONB blob per user (`FinancialData`), zod-validated in `server/src/schemas.ts`, optimistic concurrency by `lastUpdatedAt` (409 on stale). Planning-relevant persisted entities: `recurringTransactions`, `recurringTransactionOverrides` (keyed `seriesId|originalDate`; fields date, amount, description, isSkipped), `loanPaymentOverrides` (per account, per installment number), `billsAndPayments` (status incl. terminal `expired/withheld/cancelled`, `paidAmount`, `linkedTransactionId`), `warrants[].taxPayments` (PaymentTerm, **no currency field**), `financialGoals`, `budgets`, `tasks`, `memberships`, `preferences` (incl. `activeGoalIds`, cushion, FIRE settings). Only `crystal-forecast-dismissed` (suggestion dismissals) lives in localStorage; no financial override is localStorage-only today.

**Engine lineage (one engine, several entry points).**

```
recurringTransactions + overrides ─┐
bills + mergeWarrantTaxBills() ────┤
synthetic loan/card/fee/property ──┤→ buildOccurrences() → matchPaidDetailed() (after loan/card pre-allocation)
  (utils.ts generators)            │        │
transactions (booked ≤ today) ─────┘        ▼
asOfAccountBalance() ─ start ─→ projectBalances() ← confirmedFutureTransactions(), goals (goalMovements)
                                    │
           forecastFromData() ──────┴→ Forecast page, Home (dashboardModel), account page (useAccountPage),
                                       accountDetailModel, Ask Crystal (assistantTools)
Calendar (Schedule.tsx) → buildOccurrences() directly + goal markers (not goal events, no future ledger rows)
Goals (goalsModel) → own goalEntries() monthly averages; Subscriptions → own detection; Debt/FIRE → own models
```

**Consumer differences on identical data (PLN-23 / A85 evidence):**

| Consumer | Bills passed | Goals | Future ledger | Today |
|---|---|---|---|---|
| Forecast page | merged with warrant tax | `activeGoalIds` | yes | frozen at mount |
| Home (`dashboardModel`) | merged | `activeGoalIds` | yes | per render |
| Account page (`useAccountPage`) | merged | `activeGoalIds` | yes | per render |
| `accountDetailModel` | **raw, no warrant tax** | **all goals** by default | yes | caller |
| Ask Crystal | merged | **none (`[]`)** | yes | caller |
| Calendar | merged | markers only | **no** | frozen at mount |

**Existing capabilities to extend, not replace:** occurrence-level overrides and skip; pause (`pausedAt`), `splitSeriesAt`/`endSeriesAt`/`moveFuture`; partial settlement through `matchPaidDetailed` allocations; explicit link validation (account, currency, direction, transfer, pending, reversal); loan and card domain pre-allocation; terminal warrant statuses with archive/restore; `excludedOverdueOccurrences` disclosure; what-if `Assumptions` (income %, inflation, market return); buffer/move/transfer suggestions; `useLocalDay` midnight/visibility clock (used by FIRE, Tasks, Home, not by Forecast/Calendar/Goals/Subscriptions); budgets are fully decoupled from the forecast engine (no budget parameter anywhere in `forecastModel`/`scheduleModel`).

## P0-02 Audit reproduction

Fixture file: `tests/unit/planning3Baseline.test.ts`. Each case asserts the **required** invariant; `todo` cases are confirmed defects that run and report without failing the suite. Run: `npx tsx --test tests/unit/planning3Baseline.test.ts` → 14 tests, 2 pass, 12 todo (all 12 fail as predicted, actual values below).

| ID | Disposition | Evidence (actual on current tree) | Phase |
|---|---|---|---|
| PLN-01 | Confirmed gap | No allowance classification on `RecurringTransaction`; no warning when no spending estimate exists. Legacy weekly series work as plain expenses. | P3-03 |
| PLN-02 | Confirmed gap | `goalCategory` is savings/expense/income only; no reserve vs transfer vs spend distinction. | P4-01 |
| PLN-03 | Confirmed gap | `FinancialGoal` has no ledger link; `currentAmount` is manual. | P4-02 |
| PLN-04 | Confirmed defect | Weekly goal started Mon 2026-11-02 → next contribution `2026-12-08` (today, Tue), expected `2026-12-14`. | P4-02 |
| PLN-05 | Confirmed defect | Yearly goal started 2026-06-15 → `2026-12-15`, expected `2027-06-15`. | P4-02 |
| PLN-06 | Confirmed defect | €100 weekly goal, five-Monday March 2027 → Goals targets €433.33, Forecast has 5 dated events (€500). | P4-02 |
| PLN-07 | Confirmed defect | `pages/Goals.tsx:84` calls `accountCoverage(visibleGoals, [], …)`: always today's balance. | P4-05 |
| PLN-08 | Confirmed defect | Child of disabled parent: Forecast 0 events, Goals targets 3 months. | P4-02 |
| PLN-09 | Confirmed defect | Unassigned €500 bill: total 500, account 1000, no named component. | P1-02 |
| PLN-10 | Confirmed defect | €10k investment at 10%: events sum 0, closing €10,299.46, no bridge line. | P1-02 |
| PLN-11 | Confirmed defect | `horizonSummary`/`daysBelow` use aggregate total only. | P5-03 |
| PLN-12 | Confirmed defect | Donor €400, two €300 shortfalls → €600 suggested from donor. | P5-04 |
| PLN-13 | Confirmed defect | `moveSuggestion`/`bufferSuggestions` offer any recurring or bill; no flexibility flag. | P5-04 |
| PLN-14 | Confirmed defect | Unpaid monthly rent from 2026-09: October occurrence absent with a 7-day lookback (`buildOccurrences` drops recurring past `overdueDays`; only bills and card/loan survive). | P2-04 |
| PLN-15/16 | Confirmed gap | `debtPlan` is a monthly constant-APR approximation, labelled; no dated cash legs. Prior PLAN-001 fix preserved. | P6-01..03 |
| PLN-17 | Partially addressed | PLAN-003 separated economic savings; investable cash after principal still not a separate measure. | P6-04 |
| PLN-18 | Confirmed defect | `APPLE BILL iCloud` + `APPLE BILL TV` → one candidate (`icloud`); TV lost. | P4-06 |
| PLN-19 | Confirmed defect | Pending, reversed and future rows form a detected subscription. | P4-06 |
| PLN-20 | Confirmed defect | Quarterly charges not detected (no 80–100 day band). | P4-06 |
| PLN-21 | Confirmed, minor | In Europe/Brussels `ceil(ms/day)` counts 2026-10-25→11-01 as 8 days; tolerances mask it for weekly detection. Fix with calendar-day diff. | P4-06 |
| PLN-22 | Confirmed defect | `useMemo(() => new Date(), [])` in Forecasting, Schedule, Goals, Subscriptions; `useLocalDay` exists. | P1-06 |
| PLN-23 | Confirmed defect | See consumer table above. | P1-07, P2-01 |
| PLN-24 | Confirmed defect | `warrantTaxBills` stamps `getMainCurrency()`; switching EUR→USD relabels the same €1,000 as $1,000. `PaymentTerm` has no currency. **Migration needs approval (D-08).** | P2-07 |
| PLN-25 | Confirmed gap | `tasksModel` is manual-only. | P7-01 |
| PLN-26 | Confirmed gap | Only ephemeral `Assumptions` what-if; no persisted scenarios. | P5-05 |

**Additional finding (P0-04):** `projectBalances` walks days with `guard < 1200`; a 5-year horizon would be silently truncated at ~3.3 years (P1-06 requires no silent guard truncation).

**Prior regressions (gates, all hold):**

| Regression | Evidence |
|---|---|
| Ledger payment marks expected payment paid | `matchPaidDetailed` suites (REVIEW-001/002/004, R04–R10) pass in baseline. |
| Expired warrant tax stays out of forecast | W01–W09, REVIEW-003 pass; `buildOccurrences` skips terminal bills. |
| Mortgage P/I by payment date | M01–M06, M14–M17, M19 and REVIEW-002 pass. |
| Decimal entry does not autofill | Browser, demo data, Calendar → Pay next bill, typing `123.45`: `1 | 12 | 123 | 123. | 123.4 | 123.45` at 1440 and 375. |

## P0-04 Baselines

| Check | Result | Time |
|---|---|---|
| `npm run lint` | pass | 9.9 s |
| `npm test` | 860 runner cases pass, 0 fail, no `✕` in standalone scripts | 2 m 08 s |
| `npm --prefix server run build` | pass | 1.6 s |
| `npx vite build` (version bump skipped on purpose) | pass | 6.7 s |
| Playwright Postgres stack | not run in Phase 0 (needs isolated Postgres; planned per phase gate) | — |

**Screenshots:** `docs/screenshots/planning-3-0/baseline/<page>-<width>-<theme>.jpg` — 8 pages × 375/768/1440 × light/dark (48), demo data, fresh context. Load timings 2.0–2.2 s per page including a 1.2 s settle wait.

**Forecast benchmark** (`npx tsx docs/audits/planning-3-0/benchmark.ts`, Apple Silicon dev machine, 7 runs; NAS will be slower):

| ledger rows | series | accounts | horizon | p50 ms | p95 ms | events |
|---|---|---|---|---|---|---|
| 1000 | 100 | 5 | 90d | 3.3 | 8.4 | 587 |
| 10000 | 100 | 5 | 365d | 13.2 | 14.5 | 2245 |
| 50000 | 100 | 5 | 365d | 31.4 | 41.7 | 2245 |
| 10000 | 1000 | 5 | 365d | 92.6 | 111.3 | 22398 |
| 10000 | 100 | 20 | 730d | 20.4 | 26.9 | 4448 |
| 10000 | 100 | 1 | 1095d | 27.4 | 31.9 | 6651 |

Known baseline failures: none. Known limitations: e2e Postgres stack not exercised; demo mode does not save, so write flows need the Postgres stack.
