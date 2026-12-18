Phase 06 based on d32218d280b31b1e24f4d9a0e4c95a1b6029fade pending phase 05 merge. Baseline builds and lint green. Reproductions underway.
All four PLAN fixtures red on base. Implementation ready for verification.

- Baseline passed 847 runner cases and standalone scripts. Desktop browser reproduced debt and task filter defects. FIRE starting-value smoke, task creation and concurrent API writes passed.
- Fixed both debt filters, native override units, horizon text, partial installments, ledger eligibility and FIRE ownership, refunds, calendar averages and event dates. Shared local-day refresh reaches Tasks, Home and reminders.
- Intermediate verification caught a string/Date mismatch and the remaining mortgage principal regression. Corrected both. Registration limits interrupted a reused test backend. Restarted isolated backends per viewport. An expanded mobile task test failed on its third reload. Retesting with serial workers and the two reloads following mutations.

## Release verification

| Check | Phase 05 tree | Phase 06 implementation |
|---|---|---|
| Both TypeScript checks | Pass | Pass |
| npm test | 847 runner cases plus standalone suites passed | 858 runner cases plus standalone suites passed |
| Frontend and backend builds | Pass | Pass |
| Four independent PLAN fixtures | Four failures | Four passes |
| Chromium and PostgreSQL | Desktop 3 passed, 2 failed on debt and Tasks | Desktop 6 passed, mobile 6 passed, no retries |

Final workflows changed monthly extra from 100 to 300, checked ten then four months, changed real return from 5% to 5.5%, checked stored preferences and unchanged accounts, filtered deadlines, completed and reopened a task, edited and deleted it with a missing goal reference, crossed local midnight, created a task and exercised competing task writes. Repeat commands are in HANDOFF.md. Final run used one worker and retained reloads after mutations. Cause of the earlier missing main element on mobile remains unconfirmed. Phase 05 merged during verification. Rebased onto its identical tree and verified zero implementation diff. Ready for human review.
