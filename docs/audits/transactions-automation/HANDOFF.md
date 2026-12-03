# Phase 03 execution tracker

Branch refactor/transactions-automation-integrity starts at 0082945deb5f0a5ba430bf15697a7579243de9fc after merges of #363 and #364. Work is in progress.

- TX-001 reproduced raw 210 for EUR 100 plus USD 110. Queue now converts before summing and rounds in the account currency. The fixed EUR 0.90 per USD fixture expects EUR 199. Missing-rate behavior still requires review.
- TX-002 reproduced amount 12 matching both 12xyz and 12,50. Runtime now requires a complete unsigned decimal and accepts a decimal comma. UI parity and currency binding remain open.
- TX-003 source review found that destination merchant filing only runs when no original filing matched. Precedence, manual locks, regex bounds and reapplication still need verification.
- TX-004 reproduced Brussels city with Paris coordinates. Historical filling now requires opt-in and limits the preview and update to records without any location evidence.

Pending gates include the full ledger, queue, rules, merchant and provider-stub matrix, PostgreSQL and browser fixtures, final builds, release assessment and local commits. Avoid historical data repair and real bank calls.
