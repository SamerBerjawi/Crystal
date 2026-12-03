# Security Architecture & Threat Model

Crystal is a self-hosted personal finance application structured around a static/Nginx-served React SPA frontend, an Express API server (`server/`), and a single-instance PostgreSQL database.

## 1. System Architecture & Trust Boundaries

```
┌────────────────────────────────────────────────────────────────────────────┐
│ Untrusted Zone: User Browser & Network                                     │
└───────────────────────────────┬────────────────────────────────────────────┘
                                │ HTTPS (Reverse Proxy / TLS Terminator)
┌───────────────────────────────▼────────────────────────────────────────────┐
│ Reverse Proxy Boundary (`nginx.conf`)                                      │
│ - Overwrites X-Forwarded-For / X-Forwarded-Proto / Host / X-Forwarded-Host │
│ - Scopes 50 MB body size strictly to `/api/data` and `/api/tax-docs`       │
│ - Hides server version (`server_tokens off`), enforces nosniff             │
└───────────────────────────────┬────────────────────────────────────────────┘
                                │ HTTP (Docker Internal Network, port 3001)
┌───────────────────────────────▼────────────────────────────────────────────┐
│ Application Trust Boundary (`server/src/index.ts`)                         │
│ - Authentication: `HttpOnly`, `SameSite=Lax` JWT session cookie or Bearer  │
│ - Stateful session table (`user_sessions`) checked on every request        │
│ - CSRF guard: Origin & Sec-Fetch-Site validation on non-safe HTTP methods  │
│ - Scoped Read-Only API (`cry_*` SHA-256 hashed bearer tokens on `/v1`, `/mcp`) │
│ - Idle Lock: server-side `locked_at` gate (HTTP 423) + atomic retry limit │
└──────┬──────────────────────────────┬──────────────────────────────────────┘
       │ Parameterized SQL            │ Egress Address & Redirect Guard (`urlGuard.ts`)
┌──────▼──────────────────────┐ ┌─────▼──────────────────────────────────────┐
│ PostgreSQL + Local Volume   │ │ External Services                          │
│ - Row-level `user_id` scope │ │ - Enable Banking (`api.enablebanking.com`) │
│ - AES-256-GCM at-rest keys  │ │ - Custom LLM / Built-in Ollama (`OLLAMA_URL`) │
│ - Owner-bound tax doc AAD   │ │ - Alert webhooks (ntfy / Gotify / generic) │
│   (`userId:docId`)          │ │ - External MCP servers (`externalMcp.ts`)  │
│   stored outside DB         │ │ - Smart price lookups & Twelve Data        │
└─────────────────────────────┘ └────────────────────────────────────────────┘
```

---

## 2. Trust Boundaries & Implemented Controls

### 2.1 Multi-User Isolation
- Every domain table and blob route (`financial_data`, `tax_documents`, `enable_banking_credentials`, `enable_banking_auth_states`, `alert_settings`, `assistant_settings`, `assistant_mcp_servers`, `api_tokens`, `user_sessions`) scopes every query and mutation strictly by `WHERE user_id = $1` bound to the authenticated session (`req.user.id`) or verified scoped API token (`identity.userId`).
- Tax document files on disk are encrypted with AES-256-GCM using Additional Authenticated Data (AAD) bound to `${userId}:${docId}`, preventing cross-user ciphertext transplantation.
- Shared built-in Ollama model downloads (`POST /api/assistant/models/pull`) and deletions (`DELETE /api/assistant/models`) are restricted to single-user instances (`userCount <= 1`) unless `ASSISTANT_ALLOW_SHARED_MODEL_ADMIN=true` is explicitly configured.

### 2.2 Authentication, Sessions & Idle Lock
- Passwords use `bcryptjs` (default 12 rounds) with an equalized dummy hash check on unknown emails to mitigate timing oracles.
- Production deployments refuse to start if `JWT_SECRET` is unset, shorter than 16 characters, or matches known placeholder strings.
- Sessions are backed by Postgres (`user_sessions`) so sign-out (cookie or Bearer), password change, CLI password reset, and idle-lock lockout take effect immediately.
- Password change (`POST /api/users/me/change-password`) and administrator reset (`server/src/cli/reset-password.ts`) atomically revoke both all `user_sessions` and all `api_tokens` for that user.
- When a session is PIN-locked (`locked_at IS NOT NULL`), only lock/unlock/logout and a minimal `GET /api/auth/me` display profile (without email, phone, address, city, or last login) are accessible; re-locking an already locked session never resets `pin_failures`.

### 2.3 Encryption at Rest & Key Separation
- Bank signing private keys, alert tokens, assistant API keys, external MCP tokens, and tax document files are encrypted with AES-256-GCM (12-byte random IV, 16-byte authentication tag).
- Configure `ENCRYPTION_SECRET` separately from `JWT_SECRET` so rotating session signing keys does not break decryption of stored credentials or tax documents. Production startup rejects placeholder `ENCRYPTION_SECRET` values and warns if falling back to `JWT_SECRET`.
- Decryption failures throw `DecryptionError` and abort credential/alert/assistant/MCP requests (**fail closed** rather than sending unauthenticated upstream calls).

### 2.4 CSRF, CORS & Reverse Proxy Trust
- State-changing requests (`POST`, `PUT`, `PATCH`, `DELETE`) enforce JSON-only parsing (`415` otherwise) and validate `Sec-Fetch-Site` and `Origin` against configured `CORS_ORIGIN` or strict canonical same-host origin (exact scheme, hostname, and port).
- `TRUST_PROXY_HOPS` defaults to integer `1` (matching bundled `nginx.conf`). `X-Forwarded-Host` is consulted only when `TRUST_PROXY_HOPS > 0`.

### 2.5 Outbound Egress, SSRF & Redirect Policy (`server/src/urlGuard.ts`)
- Public fetches (`safeFetchText`) and streams (`safeRequestStream`) validate scheme (`http:` / `https:`), disallow URL-embedded credentials, block loopback, private RFC1918/ULA, CGNAT, link-local, TEST-NET, and special IPv6 ranges (including mapped/compatible/translated/6to4/Teredo/NAT64), and block trailing-dot bypasses (`localhost.`, `.local.`).
- Cloud metadata addresses (`169.254.169.254`, `169.254.170.2`, `100.100.100.200`, `fd00:ec2::254`, `metadata.google.internal`) remain blocked even when `allowPrivate=true` is enabled for LAN services.
- `createGuardedLookup` attaches directly to socket connection DNS resolution with bounded DNS timeouts (`dnsTimeoutMs`), preventing DNS rebinding and dual-stack private IP bypasses.
- Cross-origin redirects strip sensitive headers (`Authorization`, `Proxy-Authorization`, `Cookie`, `X-Api-Key`, `X-Gotify-Key`, `X-Auth-Token`, `X-Twelve-Data-Key`); HTTPS-to-HTTP redirects carrying sensitive headers are refused (`UrlBlockedError`).
- Active wall-clock deadlines (`totalTimeoutMs`), byte limits (`maxBytes`), and pre-header `AbortSignal` cancellation protect against trickle streams and slow-loris memory exhaustion.
- `/api/smart-fetch` returns fetched markup strictly as `text/plain` with `Content-Disposition: attachment` and `Content-Security-Policy: sandbox; default-src 'none'`, and the frontend uses `POST /api/smart-fetch` so third-party cookies do not appear in query URLs or proxy logs.

### 2.6 External MCP Server Trust Boundary (`server/src/externalMcp.ts`)
- Crystal filters external MCP tools by `annotations.readOnlyHint === true`, caps tools per server (32) and schema size (8 KB), enforces a 1 MB HTTP response cap, blocks redirects, and labels external tool results as data in the system prompt.
- **Important operator limitation**: `readOnlyHint` is **self-declared by the remote MCP server** and is **not technically verifiable or enforceable** by Crystal on remote endpoints. Furthermore, conversation questions and model-selected arguments (which may include figures returned by internal tools during the same multi-step agent turn) can be sent to enabled external MCP servers. Only connect external MCP servers you explicitly trust.
- Private network URLs for assistant/MCP destinations (`ASSISTANT_ALLOW_PRIVATE_URLS`) default to allowed only on single-user deployments when unset, and respect explicit `ASSISTANT_ALLOW_PRIVATE_URLS=false` even for single users.

### 2.7 Enable Banking OAuth Callback Protection
- `POST /api/enable-banking/authorize` issues a single-use cryptographic `state` nonce stored in `enable_banking_auth_states` bound to `(user_id, connection_id)` with a 20-minute TTL.
- `POST /api/enable-banking/session` atomically consumes that server-issued `state` nonce once before exchanging the authorization code, mitigating OAuth callback CSRF/session fixation.

---

## 3. Self-Hosting Hardening Checklist

1. Generate strong, **independent** secrets (`openssl rand -hex 32` for both `JWT_SECRET` and `ENCRYPTION_SECRET`). Back up `ENCRYPTION_SECRET` securely alongside your PostgreSQL database and tax documents folder (`/app/config` / `DATA_ROOT/backend-config`).
2. Terminate TLS (HTTPS) in front of the Nginx `frontend` container and set `AUTH_COOKIE_SECURE=true`.
3. Once all intended user accounts exist, set `ALLOW_REGISTRATION=false`.
4. Leave `ALERTS_ALLOW_PRIVATE_URLS=false` and `ASSISTANT_ALLOW_PRIVATE_URLS=false` on shared/multi-user servers unless you specifically authorize access to local LAN targets.
5. Never expose PostgreSQL (`5432`), the Express backend (`3001`), or Ollama (`11434`) directly to the public internet.
6. Verify `TRUST_PROXY_HOPS` matches the exact number of trusted reverse-proxy hops in front of Crystal (`1` for bundled `nginx.conf`, `2` if behind Cloudflare/Traefik -> Nginx).

---

## 4. Reporting Security Issues

If you discover a security issue in Crystal, report it privately to the repository maintainer with steps to reproduce against a local or isolated test instance (do not test against third-party or production deployments).
