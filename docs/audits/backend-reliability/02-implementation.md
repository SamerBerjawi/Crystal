# Phase 02 Implementation & Architecture Decisions

**Branch:** `fix/backend-data-reliability`  
**Baseline:** `6ecb30e381ec28d8e040380bcee377116eac40ce`

---

## 1. Persistence & Concurrency Design (`DATA-001`, `DATA-002`, `DATA-003`, `DATA-004`)

### 1.1 Fail-Safe 409 Conflict Recovery & In-Flight Reconciliation (`utils/persistenceSync.ts`, `hooks/useFinancialPersistence.ts`, `App.tsx`)
- **Problem**: When `POST /api/data` returned `409 Conflict` and the follow-up `GET /api/data` failed or timed out, `hooks/useFinancialPersistence.ts` fell back to retrying `POST` with the local device's unmerged slices and the newer `currentUpdatedAt`, silently overwriting the remote device. On success, `refreshFromServer(true)` ran after releasing `saveInFlightRef.current`, creating two races: overwriting mid-flight local edits (Race A) or reverting merged remote edits when the second `GET` failed (Race B).
- **Decision**:
  - Extract pure conflict resolution (`resolveConflictWithAuthoritativeFetch`) and post-merge state reconciliation (`buildPostMergeReconciliation`) into `utils/persistenceSync.ts`.
  - If `GET /api/data` fails, times out, or returns invalid JSON, **never** retry the overwrite `POST`; preserve dirty slices locally, preserve `lastUpdatedAtRef.current`, surface a clear recoverable toast, and schedule exponential backoff retries on transient HTTP statuses (`5xx`/`429`/network error).
  - Eliminate the post-merge second `GET`: compute `reconciledSnapshot` directly from `serverCopy` + `mergedSlices`, 3-way merge any slices edited while the save was in flight (`currentValue !== preFlightValue`), and record `dirtyBaselineOverrides` so `savedSlicesRef` reflects the committed server value while keeping mid-flight dirty edits queued.
  - Serialize direct callers (`saveData`, `savePartialData`, `savePartialDataWithRetry`, `persistDirtySlices`) through `saveQueueRef`.

### 1.2 Server-Monotonic Revision & Idempotent Retries (`server/src/database.ts`, `server/src/data.ts`)
- **Backward Compatibility Constraint**: Existing API tests (`tests/e2e/api/blob-writes.spec.ts`) expect non-colliding client-provided `lastUpdatedAt` tokens (e.g. `'L1'`, `'L2'`, `'2026-10-13 10:00:xx'`) to round-trip verbatim.
- **Decision**: Keep explicit `body.lastUpdatedAt` when non-empty and distinct from `currentUpdatedAt`; otherwise advance monotonically (`makeMonotonicTimestamp(currentUpdatedAt)`). Add nullable `financial_data.last_request_id VARCHAR(128)` so retries after a committed server timeout carrying the same `requestId` return `200 { idempotent: true }` without triggering false 409 conflicts.
- Reject explicit `previousUpdatedAt: null` when a row already holds a `lastUpdatedAt` (catches concurrent first-device writes across empty accounts) while keeping omitted (`undefined`) compatible with partial script callers.

### 1.3 Empty-Payload Anti-Wipe Guard (`server/src/sliceRegistry.ts`, `server/src/data.ts`)
- Exclude default-populated metadata objects (`preferences`, `userStats`) from `MATERIAL_DATA_OBJECT_KEYS`, checking `preferences.dashboardLayouts` explicitly so `emptyFinancialData` never marks an empty overwrite as containing material data.
- Keep partial saves (`dirtyKeys.length < PERSISTED_SLICE_KEYS.length`) unrestricted so customizing preferences before creating accounts continues to persist.

### 1.4 Transactional Atomicity & Schema Validation (`server/src/schemas.ts`, `server/src/data.ts`, `server/src/ebCredentials.ts`, `server/src/auth.ts`)
- Reject non-finite numbers (`NaN`, `Infinity`, `"1e309"`, `"abc"`, `""`) and trailing date garbage via `finiteNumberSchema` and strict `isValidDateString`.
- Restrict deltas strictly to `DELTA_ELIGIBLE_KEYS` (`transactions`, `investmentTransactions`), validate & retain coerced delta items, and deduplicate `upserts` consistently with last-write-wins in both server (`applyEntityDelta`) and client (`applyArrayDelta`).
- Harden `PATCH /api/data` to enforce 1- or 2-segment safe paths, reject unsupported ops (`move`/`copy`), evaluate `test` atomically (`409` rollback on mismatch), match array items by `.id` before numeric index, scrub `clientCertificate` inside the transaction (`loadCredentials`/`saveCredentials` accepting the active `client` transaction), and apply the empty-payload guard.

### 1.5 Three-Way Merge Determinism (`utils/threeWayMerge.ts`)
- Prioritize non-empty entity `.id` over mutable composite keys (`isin+grantDate`, `category+period`, `pattern+category`) so distinct entities cannot collide when dates or categories change.
- Replace `JSON.stringify` equality with key-order-independent `deepEqual` (immune to PostgreSQL JSONB key reordering).
- Make delete-vs-edit resolution symmetric and edit-preserving (`if (baseItem && !myItem && same(theirItem, baseItem)) continue;`).

---

## 2. Security & External Trust Boundaries (`SEC-001`–`SEC-008`)

- **SSRF & Redirect Guard (`server/src/urlGuard.ts`)**: Strip sensitive headers (`Authorization`, `Cookie`, API keys) on cross-origin redirects; refuse HTTPS→HTTP downgrades carrying sensitive headers; enforce active `totalTimeoutMs`, bounded `dnsTimeoutMs`, pre-header `AbortSignal`, and lazy-paused `Readable` stream `maxBytes` caps; block trailing-dot bypasses, TEST-NET/special IPv6 ranges, and cloud metadata endpoints even when `allowPrivate=true`.
- **Same-Origin XSS Mitigation (`server/src/smartFetcher.ts`, `utils/smartPrice.ts`, `components/WarrantPriceModal.tsx`)**: Move frontend callers to `POST /api/smart-fetch` JSON (keeping third-party cookies out of query logs/history) and serve responses strictly as `text/plain` attachment with `Content-Security-Policy: sandbox; default-src 'none'`.
- **External MCP Boundary (`server/src/externalMcp.ts`, `docs/ask_crystal.md`, `components/McpServersPanel.tsx`)**: Cap tools at 32 per server and schemas at 8 KB, disambiguate colliding truncated tool names, enforce 1 MB HTTP response caps and pre-header abort, document honestly that `readOnlyHint` is self-declared and unverified remotely, respect explicit `ASSISTANT_ALLOW_PRIVATE_URLS=false` for single users, invalidate `userCountCache` on registration, and gate shared Ollama model pull/delete in multi-user mode.
- **Auth, Idle Lock, CORS/CSRF, Enable Banking & Crypto**: Prevent `/api/lock/lock` from resetting `pin_failures` on already-locked sessions; minimize PII on `/api/auth/me` while locked; validate Bearer tokens on `/logout` and revoke `api_tokens` on password change/reset; restrict `X-Forwarded-Host` by `TRUST_PROXY_HOPS > 0`, require canonical scheme+host+port match on `isSameHostOrigin`, and enforce `nginx.conf` `$http_host` parity and scoped `client_max_body_size`; issue single-use `enable_banking_auth_states` nonces; fail closed via `decryptSecretStrict` and `DecryptionError`, validate `ENCRYPTION_SECRET` placeholders in production, and redact secrets/internal network errors via `server/src/logRedaction.ts`.

---

## 3. Compatibility & Rollback Notes

- All schema additions (`financial_data.last_request_id`, `enable_banking_auth_states`) are additive DDL (`IF NOT EXISTS`) applied automatically by `initializeDatabase()` with zero destructive column rewrites.
- `ENCRYPTION_SECRET` remains optional on upgrade to avoid breaking existing encrypted records when deployments historically fell back to `JWT_SECRET`; a startup warning is logged in production when unset.
- Mocked frontend Enable Banking tests (`banking.spec.ts`) echoing `connectionId` as `state` continue working via `EnableBankingCallback.tsx` fallback lookup, while live backend `/api/enable-banking/session` strictly requires and consumes a server-issued `enable_banking_auth_states` nonce.
