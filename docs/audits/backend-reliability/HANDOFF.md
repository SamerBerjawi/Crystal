# Phase 02 Handoff — Backend, Security, Persistence & Reliability

- **Status:** Implementation, verification, and documentation complete; PR #364 opened for review (no auto-merge/deploy): `https://github.com/SamerBerjawi/Crystal/pull/364`.
- **Branch:** `fix/backend-data-reliability`
- **Baseline SHA:** `6ecb30e381ec28d8e040380bcee377116eac40ce`
- **Implementation Commits (on `fix/backend-data-reliability`):**
  - `371c247f` — `fix(persistence): harden 409 recovery, monotonic revisions, merge determinism, and schema bounds`
  - `85258242` — `fix(security): harden SSRF guards, smart-fetch, MCP caps, auth lockout, CSRF, and fail-closed crypto`
  - `1d6cd669` — `chore(infra): harden container builds, nginx limits, env validation, and test script`
  - `55f551e5` — `test(security): add Phase 02 regression suites and acceptance fixtures 1-8`
  - `04102d37` — `docs(security): add SECURITY.md, Phase 02 audit reports, and handoff`
  - CI fix follow-up — `.dockerignore` (`!server/src` / `!server/src/sliceRegistry.ts` for frontend Docker builds) and `package.json` (`--test-concurrency=2` to prevent CI worker starvation on timing-sensitive unit checks)
- **Isolated Worktree:** `/Users/samerberjawi/Documents/Crystal-backend-reliability` (original `/Users/samerberjawi/Documents/Crystal` kept untouched on `fix/financial-core-followup`)

---

## 1. Completed Work Summary

1. **Persistence, Concurrency & Merge Determinism (`DATA-001`–`DATA-004`):**
   - Added pure recovery/reconciliation helpers (`utils/persistenceSync.ts`), serialized autosave queue (`saveQueueRef`), snapshot `requestId` reuse across timeout retries, bounded error-class handling (stopping infinite retries on `400/413/415/422`), offline/in-flight/UTF-8 `beforeunload` checks, and `preserveLastUpdatedAt` for full restore/reset flows (`hooks/useFinancialPersistence.ts`, `hooks/useEnableBankingSync.ts`, `App.tsx`).
   - Added `financial_data.last_request_id` idempotency, monotonic revision advancement on timestamp collision, explicit `previousUpdatedAt !== undefined` check, atomic `PATCH` `test` ops, transactional `ebCredentials`, `GET /api/data` `ON CONFLICT DO NOTHING`, strict `allowEmpty` full replacement, and production schema init (`server/src/data.ts`, `server/src/database.ts`, `server/src/schemas.ts`, `server/src/ebCredentials.ts`, `server/src/auth.ts`).
   - Excluded default-populated `preferences` and `userStats` from `MATERIAL_DATA_OBJECT_KEYS` (`server/src/sliceRegistry.ts`) and hardened `utils/threeWayMerge.ts` (`id`-first identity, `deepEqual`, symmetric delete-vs-edit resolution, last-write-wins `applyArrayDelta`).

2. **Security & External Trust Boundaries (`SEC-001`–`SEC-008`):**
   - Hardened `server/src/urlGuard.ts` (trailing-dot normalization, metadata/IPv4/IPv6 blocks even when `allowPrivate=true`, cross-origin sensitive header stripping + HTTPS-downgrade block, wall-clock & DNS timeouts, pre-header `AbortSignal`, streaming `maxBytes`).
   - Migrated frontend warrant fetch to `POST /api/smart-fetch` and sandboxed `smartFetcher.ts` responses (`text/plain; charset=utf-8`, `Content-Disposition: attachment`, `Content-Security-Policy: sandbox; default-src 'none'`, `nosniff`).
   - Enforced MCP caps (`32` tools, `8192`-byte schemas, hash-disambiguated 64-char names, 1 MB response limit, honest UI read-only trust-boundary warnings) in `externalMcp.ts` / `McpServersPanel.tsx` / `docs/ask_crystal.md`; hardened `assistantCore.ts`, `assistant.ts`, `alerts.ts`, and `benchmarks.ts`.
   - Hardened idle lock (`/lock/lock` cannot reset `pin_failures` on locked session, per-user/session unlock rate limits, minimized locked `/api/auth/me` PII, safe cookie parsing, `extractToken` Bearer revocation on logout/password reset, `{ algorithms: ['HS256'] }`).
   - Hardened CORS/CSRF/proxy handling (`trustProxyHops > 0` gate on `X-Forwarded-Host`, exact scheme+host+port `isSameHostOrigin`), nginx (`server_tokens off`, scoped `client_max_body_size 50m`), Enable Banking single-use `enable_banking_auth_states` nonces, fail-closed `DecryptionError`, startup secret validation, and `redactSecrets` log sanitization (`server/src/logRedaction.ts`).

3. **Container, Build & Test Hygiene:**
   - Hardened `.dockerignore`, `server/tsconfig.json`, `Dockerfile`, `server/Dockerfile`, `docker-compose.yml`, `.env.example`, expanded root `npm test` to run all server unit suites, and parameterized `QA_PG_PORT` in API E2E specs.

---

## 2. Exact Verification Matrix (Isolated Worktree)

- `npm run lint` -> exit 0
- `cd server && npm run build` -> exit 0
- `npm run build` -> exit 0 (`v3.2.0` preserved, `version.ts` unchanged)
- `npm test` -> exit 0 (**820 unit tests + 89 standalone `✓` checks**, 0 fail)
- `npm audit --omit=dev --audit-level=high` -> Root: 1 low (`tsx/node_modules/esbuild`), 0 high/crit; Server: 0 vulns
- Isolated PG (`:54339`) + compiled server (`:3011`) + Vite preview (`:4183`):
  - `tests/e2e/api/`: **32 / 32 passed** (including all 17 cases in `security-reliability.spec.ts`)
  - Integration scripts: `taxDocs.integration.test.ts`, `assistant.integration.test.ts`, `backupRestore.integration.test.ts` all **passed**
  - Server log secret scan on `/tmp/cr_srv_p2.log`: **0 secret leaks**
- `tests/e2e/chunk-a-auth/auth.spec.ts`: **27 passed**, 1 skipped, **2 pre-existing `origin/main` selector strict-mode failures** (`auth.spec.ts:386,397` on `/tasks` `Add task` column buttons)

---

## 3. Deferred / Downstream Dependencies

- **`DEF-001` (Frontend CSP Enforcement):** Tightening non-`Report-Only` script/style `Content-Security-Policy` headers for SPA HTML without breaking Vite/Tailwind/charts is deferred to frontend UI hardening (`Phase 04` / follow-up).
- **`DEF-002` (UI Locator Strictness & Multi-Chunk Browser QA):** Disambiguating `/tasks` column `Add task` locators (`auth.spec.ts:386,397`) and running the full multi-chunk Playwright UI suite belong in the UI/E2E verification phase (`Phase 04` / `Phase 07` / `Phase 09`).
- **Docs Reference:** See [SECURITY.md](../../../SECURITY.md), [01-findings.md](./01-findings.md), [02-implementation.md](./02-implementation.md), [03-test-report.md](./03-test-report.md), and [04-release-assessment.md](./04-release-assessment.md).
