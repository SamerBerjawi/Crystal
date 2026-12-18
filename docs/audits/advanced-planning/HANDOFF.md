# Phase 06 handoff

Branch `fix/advanced-planning-integrity` targets main at `d05374c6f22b67b5520842277504e73f4ccbc2a9`, the merge of PR #367. Baseline checks ran on its identical Phase 05 tree at `d32218d280b31b1e24f4d9a0e4c95a1b6029fade`. Implementation head is `5ecc3ab132c2be8c067af91292662b414269022a`. Verified tree equality across rebase. The subsequent commit contains only this audit folder. Run `git rev-parse HEAD` for the documentation head.

All four findings reproduced and corrected. See [assessment](ASSESSMENT.md) for fixture arithmetic, policy and unsupported cases, and [tracker](TRACKER.md) for verification history. Debt and Ask Crystal share the payoff inputs. Review the partial-installment and as-of balance changes in utils.ts because other account consumers inherit them. FIRE reuses Phase 05 eligibility, loan economics and Accounts history. Tasks share the seven-day predicate and local day clock. Phase 07 can use these selectors without any migration.

## Repeat verification

Run `npm run lint`, `npm test`, `npm run build` and `npm --prefix server run build` from the root. The build script left version files unchanged. For the four reproductions, run `node --import tsx --test --test-name-pattern=PLAN- tests/unit/{debtPlan,fireModel,tasksModel}.test.ts`. On the baseline copy only the four added test blocks to reproduce all four failures.

Use tests/e2e/stack/pg.mjs with a fresh temporary data directory and a free QA_PG_PORT. Start the built backend with DATABASE_URL pointed at that local database, a free PORT and disposable signing/encryption keys. Set VITE_BACKEND_URL to the backend for Vite preview on a free port. From tests/e2e run `E2E_BASE_URL=http://crystal.localhost:4367 npx playwright test --workers=1 --project=desktop-1440 -g 'phase06|Parallel 409 conflicts|create a task'` and repeat with mobile-375. Restart the isolated backend between projects to stay within its registration quota. Only synthetic accounts were used.

## Review and rollback

No data repair, automatic merge or deployment. Revert the implementation commit to restore prior calculations. Existing preferences remain readable. Negative real returns and explicitly empty asset selections may fall back to older defaults after rollback. Values can change for users with gaps, refunded expenses, pending transactions or partial installments. Historical ledger points have no inferred price returns. Tasks retain linked labels when a target disappears. No blocking product decision identified. Manual drag gestures, Home badge rendering and reminder delivery across midnight were not individually browser-tested. No exhaustive contractual schedule matrix or independent statistical calibration is claimed.

Final checks passed with 858 runner cases, standalone suites, lint, both builds and 12 Chromium/API cases. See TRACKER.md for intermediate failures.
