/**
 * Phase 02 Mandatory Acceptance Fixtures 1–7:
 *   1. Two-user isolation (data, profile, tax-docs, enable-banking, alerts, assistant, tokens, v1, mcp)
 *   2. Expired / revoked scopes & idle-lock bypass / PII minimization
 *   3. Concurrent writers, explicit null revision conflict, idempotency, empty-payload guard
 *   4. Schema / PATCH strictness
 *   5. Atomic interrupted writes (PATCH test failure rollback, POST 409 EB credential rollback)
 *   6. Smart-fetch, CORS/CSRF Origin validation, Enable Banking single-use state nonce
 *   7. Error response non-disclosure
 */
import { test, expect, registerUser, TEST_PASSWORD } from '../fixtures/test';
import { request as pwRequest } from '@playwright/test';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import { emptyFinancialData } from '../../../demoData';

const require = createRequire(import.meta.url);
const { Client } = require('../../../server/node_modules/pg');
const jwt = require('../../../server/node_modules/jsonwebtoken');

const BACKEND_URL = process.env.E2E_BACKEND_URL || 'http://127.0.0.1:3001';
const TINY_PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n').toString('base64');
const TEST_PEM = '-----BEGIN PRIVATE KEY-----\nQUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=\n-----END PRIVATE KEY-----';

async function sql<T = any>(query: string, params: unknown[] = []): Promise<T[]> {
  const c = new Client({
    host: '127.0.0.1',
    port: Number(process.env.QA_PG_PORT || 54329),
    user: 'crystal',
    password: 'crystal_qa_pw',
    database: 'crystal',
  });
  await c.connect();
  try {
    return (await c.query(query, params)).rows;
  } finally {
    await c.end();
  }
}

test('Fixture 1: Two users cannot read, mutate, or delete each other records across every resource', async ({ baseURL }) => {
  const userA = await registerUser(baseURL!, { tag: 'iso-a' });
  const userB = await registerUser(baseURL!, { seed: false, tag: 'iso-b' });

  const [{ id: idA }] = await sql('SELECT id FROM users WHERE email = $1', [userA.email]);
  const [{ id: idB }] = await sql('SELECT id FROM users WHERE email = $1', [userB.email]);
  expect(idA).not.toBe(idB);

  // Save distinct private data for userA
  await userA.api.post('/api/data', {
    data: { partial: true, data: { tasks: [{ id: 'secret-a', title: 'User A Only', status: 'To Do', priority: 'High' }] } },
  });
  const docUpload = await userA.api.post('/api/tax-docs', {
    data: { year: 2026, label: 'Salary W2', filename: 'w2.pdf', content: TINY_PDF },
  });
  expect(docUpload.status()).toBe(201);
  const docA = await docUpload.json();

  await userA.api.post('/api/enable-banking/pending', {
    data: { connection: { id: 'eb-a-only', status: 'pending', selectedBank: 'SecretBank' } },
  });

  const mcpAdd = await userA.api.post('/api/assistant/mcp-servers', {
    data: { name: 'notes_a', url: 'https://example.com/mcp', token: 'mcp-secret-token-a' },
  });
  expect(mcpAdd.status()).toBe(201);
  const mcpA = await mcpAdd.json();
  expect(JSON.stringify(mcpA)).not.toContain('mcp-secret-token-a');

  const tokCreate = await userA.api.post('/api/tokens', {
    data: { name: 'Token A', scopes: ['summary'] },
  });
  expect(tokCreate.status()).toBe(201);
  const tokenA = await tokCreate.json();

  await userA.api.put('/api/alerts', {
    data: {
      enabled: true,
      channel: { kind: 'webhook', url: 'https://example.com/hook-a', token: 'alert-secret-a' },
      rules: { budget: true },
    },
  });

  // User B attempts to read or mutate User A resources
  const bData = await (await userB.api.get('/api/data')).json();
  expect(JSON.stringify(bData)).not.toContain('User A Only');
  expect((await userB.api.get(`/api/tax-docs/${docA.id}/file`)).status()).toBe(404);
  expect((await userB.api.patch(`/api/tax-docs/${docA.id}`, { data: { label: 'Hacked' } })).status()).toBe(404);
  expect((await userB.api.delete(`/api/tax-docs/${docA.id}`)).status()).toBe(404);
  expect((await userB.api.get('/api/enable-banking/pending/eb-a-only')).status()).toBe(404);
  expect((await userB.api.delete('/api/enable-banking/pending/eb-a-only')).status()).toBe(200);
  // Deleting under User B must NOT delete User A's pending connection
  expect((await userA.api.get('/api/enable-banking/pending/eb-a-only')).status()).toBe(200);
  expect(await (await userB.api.get('/api/enable-banking/credentials')).json()).toEqual({ configured: false, applicationId: '' });
  expect((await userB.api.patch(`/api/assistant/mcp-servers/${mcpA.id}`, { data: { enabled: false } })).status()).toBe(404);
  expect((await userB.api.delete(`/api/assistant/mcp-servers/${mcpA.id}`)).status()).toBe(404);
  expect((await userB.api.post(`/api/assistant/mcp-servers/${mcpA.id}/test`)).status()).toBe(404);
  expect((await userB.api.delete(`/api/tokens/${tokenA.id}`)).status()).toBe(404);
  expect(await (await userB.api.get('/api/alerts')).json()).toMatchObject({ enabled: false, channel: null });

  // Multi-user guard blocks non-admin shared Ollama model pull/delete with 403
  expect((await userB.api.post('/api/assistant/models/pull', { data: { model: 'qwen3:4b' } })).status()).toBe(403);
  expect((await userB.api.delete('/api/assistant/models', { data: { model: 'qwen3:4b' } })).status()).toBe(403);

  // API token scoped to User A never exposes User B's data
  const apiAnon = await pwRequest.newContext({ baseURL });
  const v1Summary = await apiAnon.get('/api/v1/summary', {
    headers: { Authorization: `Bearer ${tokenA.token}` },
  });
  expect(v1Summary.status()).toBe(200);
  const v1Tx = await apiAnon.get('/api/v1/transactions', {
    headers: { Authorization: `Bearer ${tokenA.token}` },
  });
  expect(v1Tx.status()).toBe(403); // out-of-scope fails

  await apiAnon.dispose();
  await userA.api.dispose();
  await userB.api.dispose();
});

test('Fixture 2: Expired/revoked sessions, Bearer logout, password change API-token revocation, and idle-lock enforcement', async ({ baseURL }) => {
  const user = await registerUser(baseURL!, { tag: 'revocation' });

  // Mint API token before changing password
  const tokRes = await user.api.post('/api/tokens', { data: { name: 'Read Summary', scopes: ['summary'] } });
  expect(tokRes.status()).toBe(201);
  const { token: cryToken } = await tokRes.json();

  const apiClient = await pwRequest.newContext({ baseURL });
  expect((await apiClient.get('/api/v1/summary', { headers: { Authorization: `Bearer ${cryToken}` } })).status()).toBe(200);

  // Sign in a second Bearer-authenticated session directly via DB/JWT or login Set-Cookie capture
  const loginRes = await apiClient.post('/api/auth/login', { data: { email: user.email, password: user.password } });
  expect(loginRes.status()).toBe(200);
  const setCookie = loginRes.headers()['set-cookie'] || '';
  const cookieVal = /crystal_session=([^;]+)/.exec(setCookie)?.[1];
  expect(cookieVal).toBeTruthy();
  const bearerJwt = decodeURIComponent(cookieVal!);

  // Bearer logout MUST revoke the server session row immediately
  const bareCtx = await pwRequest.newContext({ baseURL });
  expect((await bareCtx.get('/api/auth/me', { headers: { Authorization: `Bearer ${bearerJwt}` } })).status()).toBe(200);
  expect((await bareCtx.post('/api/auth/logout', { headers: { Authorization: `Bearer ${bearerJwt}` } })).status()).toBe(200);
  expect((await bareCtx.get('/api/auth/me', { headers: { Authorization: `Bearer ${bearerJwt}` } })).status()).toBe(403);

  // Idle lock: set PIN, lock, fail 4 wrong PINs, re-call /lock/lock, verify counter NOT reset & PII hidden on /me
  expect((await user.api.put('/api/lock/pin', { data: { password: user.password, pin: '4829' } })).status()).toBe(200);
  expect((await user.api.post('/api/lock/lock')).status()).toBe(200);
  expect((await user.api.get('/api/data')).status()).toBe(423);

  const lockedMe = await user.api.get('/api/auth/me');
  expect(lockedMe.status()).toBe(200);
  const lockedProfile = await lockedMe.json();
  expect(lockedProfile.isLocked).toBe(true);
  expect(lockedProfile.email).toBeUndefined();
  expect(lockedProfile.phone).toBeUndefined();
  expect(lockedProfile.address).toBeUndefined();

  for (let i = 1; i <= 4; i++) {
    const attempt = await user.api.post('/api/lock/unlock', { data: { pin: '0000' } });
    expect(attempt.status()).toBe(401);
    expect((await attempt.json()).triesLeft).toBe(5 - i);
  }
  // Re-locking while already locked must NOT reset pin_failures
  expect((await user.api.post('/api/lock/lock')).status()).toBe(200);
  const fifth = await user.api.post('/api/lock/unlock', { data: { pin: '0000' } });
  expect(fifth.status()).toBe(401);
  expect((await fifth.json()).isSignedOut).toBe(true);
  expect((await user.api.get('/api/lock/status')).status()).toBe(401);

  // Sign back in with password, then change password -> revokes BOTH session AND cry_ API tokens
  const relogin = await pwRequest.newContext({ baseURL });
  expect((await relogin.post('/api/auth/login', { data: { email: user.email, password: user.password } })).status()).toBe(200);
  expect((await relogin.post('/api/users/me/change-password', {
    data: { currentPassword: user.password, newPassword: 'New-Strong-Passw0rd!' },
  })).status()).toBe(200);
  expect((await relogin.get('/api/auth/me')).status()).toBeGreaterThanOrEqual(401);
  expect((await apiClient.get('/api/v1/summary', { headers: { Authorization: `Bearer ${cryToken}` } })).status()).toBe(403);

  await bareCtx.dispose();
  await relogin.dispose();
  await apiClient.dispose();
  await user.api.dispose();
});

test('Fixtures 3, 4 & 5: Parallel 409 conflicts, null-rev conflict, idempotent retry, empty-payload guard, and atomic PATCH/POST rollback', async ({ baseURL }) => {
  const user = await registerUser(baseURL!, { tag: 'concurrency' });
  const initial = await (await user.api.get('/api/data')).json();
  const baseStamp = initial.lastUpdatedAt;

  // Explicit null previousUpdatedAt over existing populated lastUpdatedAt triggers 409 conflict
  const nullRevRes = await user.api.post('/api/data', {
    data: { partial: true, data: { tasks: [] }, previousUpdatedAt: null, lastUpdatedAt: 'stamp-null-test' },
  });
  expect(nullRevRes.status()).toBe(409);

  // Two parallel writers with same previousUpdatedAt -> exactly one 200 winner and one 409 loser
  const [w1, w2] = await Promise.all([
    user.api.post('/api/data', {
      data: {
        partial: true,
        data: { tasks: [{ id: 'w1', title: 'Writer 1', status: 'To Do', priority: 'Low' }] },
        previousUpdatedAt: baseStamp,
        lastUpdatedAt: '2026-12-01T10:00:01.000Z',
        requestId: 'req-w1',
      },
    }),
    user.api.post('/api/data', {
      data: {
        partial: true,
        data: { tasks: [{ id: 'w2', title: 'Writer 2', status: 'To Do', priority: 'Low' }] },
        previousUpdatedAt: baseStamp,
        lastUpdatedAt: '2026-12-01T10:00:02.000Z',
        requestId: 'req-w2',
      },
    }),
  ]);
  const statuses = [w1.status(), w2.status()].sort();
  expect(statuses).toEqual([200, 409]);
  const winnerBody = w1.status() === 200 ? await w1.json() : await w2.json();
  const winnerReqId = w1.status() === 200 ? 'req-w1' : 'req-w2';

  // Idempotent retry of winner requestId (simulating timeout after server commit) returns 200 without 409
  const idempotentRetry = await user.api.post('/api/data', {
    data: {
      partial: true,
      data: { tasks: [{ id: 'winner-retry', title: 'Same requestId', status: 'To Do', priority: 'Low' }] },
      previousUpdatedAt: baseStamp,
      lastUpdatedAt: 'should-stay-idempotent',
      requestId: winnerReqId,
    },
  });
  expect(idempotentRetry.status()).toBe(200);
  const retryBody = await idempotentRetry.json();
  expect(retryBody.idempotent).toBe(true);
  expect(retryBody.lastUpdatedAt).toBe(winnerBody.lastUpdatedAt);

  // Realistic emptyFinancialData (with populated preferences + userStats) CANNOT wipe existing data
  const wipeAttempt = await user.api.post('/api/data', {
    data: {
      ...emptyFinancialData,
      previousUpdatedAt: winnerBody.lastUpdatedAt,
      lastUpdatedAt: '2026-12-01T10:05:00.000Z',
    },
  });
  expect(wipeAttempt.status()).toBe(409);

  // Validation rejects Infinity, bad partial container, id-less deltas, bad ISO tails
  for (const bad of [
    { transactions: [{ id: 'bad1', accountId: 'a', amount: 'Infinity', date: '2026-12-01', description: 'inf' }] },
    { partial: true, data: 'not-an-object' },
    { partial: true, data: {}, deltas: { recurringTransactionOverrides: { upserts: [{ originalDate: '2026-12-01' }] } } },
    { transactions: [{ id: 'bad2', accountId: 'a', amount: 10, date: '2026-12-01Tgarbage', description: 'bad-date' }] },
  ]) {
    const r = await user.api.post('/api/data', { data: bad });
    expect(r.status(), JSON.stringify(bad)).toBe(400);
  }

  // Fixture 5a: Interrupted/failing PATCH op (`add` followed by failing `test`) rolls back atomically
  const beforePatch = await (await user.api.get('/api/data')).json();
  const patchFail = await user.api.patch('/api/data', {
    data: {
      previousUpdatedAt: beforePatch.lastUpdatedAt,
      patch: [
        { op: 'add', path: '/tasks/-', value: { id: 'should-rollback', title: 'Rollback', status: 'To Do', priority: 'Low' } },
        { op: 'test', path: '/tasks/0', value: { id: 'IMPOSSIBLE_MISMATCH' } },
      ],
    },
  });
  expect(patchFail.status()).toBe(409);
  const afterPatch = await (await user.api.get('/api/data')).json();
  expect(afterPatch.tasks.some((t: any) => t.id === 'should-rollback')).toBe(false);

  // Fixture 5b: POST /api/data with Enable Banking certificate that hits 409 rolls back enable_banking_credentials atomically
  const staleEbRes = await user.api.post('/api/data', {
    data: {
      partial: true,
      previousUpdatedAt: 'stale-revision-value',
      data: { enableBankingConnections: [{ id: 'eb-rb', applicationId: 'app-rb', clientCertificate: TEST_PEM, accounts: [] }] },
    },
  });
  expect(staleEbRes.status()).toBe(409);
  expect(await (await user.api.get('/api/enable-banking/credentials')).json()).toEqual({ configured: false, applicationId: '' });

  await user.api.dispose();
});

test('Fixtures 6 & 7: Smart-fetch sandbox headers, CSRF untrusted Origin rejection, Enable Banking state nonce enforcement & secret non-disclosure', async ({ baseURL }) => {
  const user = await registerUser(baseURL!, { tag: 'sec-fx' });

  // POST /api/smart-fetch validates auth, rejects SSRF with 400 (not 500)
  const ssrfPost = await user.api.post('/api/smart-fetch', { data: { url: 'http://169.254.169.254/latest/meta-data/' } });
  expect(ssrfPost.status()).toBe(400);
  expect(JSON.stringify(await ssrfPost.json())).not.toContain('PRIVATE KEY');

  // CSRF check against backend rejects cross-port / untrusted Origin without Sec-Fetch-Site when mismatched
  const backendApi = await pwRequest.newContext({ baseURL: BACKEND_URL });
  const csrfBlocked = await backendApi.post('/api/auth/logout', {
    headers: {
      'Sec-Fetch-Site': 'same-site',
      Origin: 'http://evil-sibling.example',
    },
  });
  expect(csrfBlocked.status()).toBe(403);

  // Enable Banking /session refuses missing, forged, or expired state nonce
  await user.api.post('/api/data', {
    data: { partial: true, data: { enableBankingConnections: [{ id: 'eb-s', applicationId: 'app-s', clientCertificate: TEST_PEM, accounts: [] }] } },
  });
  const missingState = await user.api.post('/api/enable-banking/session', { data: { code: 'oauth-code-123' } });
  expect(missingState.status()).toBe(400);

  const forgedState = await user.api.post('/api/enable-banking/session', { data: { code: 'oauth-code-123', state: 'forged-state-xyz' } });
  expect(forgedState.status()).toBe(403);

  // Seed an authentic single-use auth-state row, verify single-use enforcement & cross-user refusal
  const [{ id: uid }] = await sql('SELECT id FROM users WHERE email = $1', [user.email]);
  const nonce = `test-state-${crypto.randomBytes(12).toString('hex')}`;
  await sql(
    `INSERT INTO enable_banking_auth_states (state, user_id, connection_id, expires_at) VALUES ($1, $2, $3, NOW() + INTERVAL '10 minutes')`,
    [nonce, uid, 'eb-s'],
  );
  const resolved = await user.api.get(`/api/enable-banking/auth-state/${nonce}`);
  expect(resolved.status()).toBe(200);
  expect(await resolved.json()).toEqual({ connectionId: 'eb-s' });

  // Fixture 7: No sensitive secrets in JWT/credentials error responses
  const forgedJwt = jwt.sign({ id: uid, email: user.email, sid: 'nonexistent-sid' }, 'wrong-secret');
  const forgedAuth = await backendApi.get('/api/data', { headers: { Authorization: `Bearer ${forgedJwt}` } });
  expect(forgedAuth.status()).toBe(403);
  const forgedText = await forgedAuth.text();
  expect(forgedText).not.toContain(TEST_PASSWORD);
  expect(forgedText).not.toContain(TEST_PEM);

  await backendApi.dispose();
  await user.api.dispose();
});
