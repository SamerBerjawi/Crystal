# Execution tracker and release assessment

| Gate | Merged base 6ecb30e3 | Implementation 87e151a6 |
|---|---|---|
| npm run lint | Passed | Passed |
| npm test | 813 passed, five standalone scripts passed | 825 passed, five standalone scripts passed |
| Frontend production build | Local Vite build passed | npm run build passed, retained v3.2.0 |
| npm --prefix server run build | Passed | Passed |
| Desktop Chromium API on throwaway PostgreSQL | 28 passed | 28 passed |
| Financial persistence and browser reload | 5 passed | 6 passed |
| Planning desktop | 12 passed, 4 failed, 2 skipped | Same cases and outcomes |
| Transaction desktop | Outside baseline comparison | 21 passed, 3 mobile-only skipped |
| Development server | — | npm run dev, HTTP 200 on loopback |

The new unit reproductions were executed before the production edits. All five initial cases failed (CORE-007 has loan and lending variants). The isolated Chromium stack used embedded PostgreSQL on 54329, compiled Express on 3001 and Vite preview on 4173. Set E2E_BASE_URL=http://127.0.0.1:4173 and run the following from tests/e2e with that stack active.

```sh
./node_modules/.bin/playwright test chunk-c-transactions chunk-d-planning regression/financial-core api --project=desktop-1440
```

The merged-base comparison omitted chunk-c-transactions. The API transport check passed directly against Express. The four repeatable Planning failures were the recurring and one-time bill forms and subscription form waiting for the Name label, and the notification center expecting an accessible button matching “bill alerts” or “notifications.” Assertions were preserved. The final browser run finished with 67 passed, 4 failed and 5 skipped.

The original six review suites and four named follow-ups passed in npm test. The browser suite exercised actual edit/delete/reload, decimal loan splits, partial card statements, warrant resolutions and rejected writes. The new combined snapshot verified persisted native amounts and links and displayed the open invoice and unmatched warrant after reload. The numerical projection oracles run in the unit pipeline.

Ready for financial-core review with the four disclosed baseline browser failures. Production data and live bank providers were outside this verification. No repair, migration or deployment is required for these calculation changes.
