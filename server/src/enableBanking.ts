
import express from 'express';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { authenticateToken, AuthRequest } from './middleware';
import { db } from './database';
import { derivePsuId, sanitizeAuthMethod, sanitizeCredentials } from './ebAuthOptions';
import { EnableBankingError, RATE_LIMIT_RETRY_SECONDS, buildPsuHeaders, parseErrorCode, parseRetryAfter, publicMessageFor, requiresReauthorization, sanitizeRequiredPsuHeaders } from './ebErrors';
import { redirectNotAllowedMessage, resolveRedirectUrl, sanitizeCallbackUrl } from './ebRedirect';
import { deleteCredentials, loadCredentials, loadSavedRedirectUrl, saveCredentials, saveRedirectUrl, stripKeyFromConnection } from './ebCredentials';
import { createRateLimiter } from './rateLimit';
import { redactSecrets } from './logRedaction';
import { isConsentRevokedEvent, verifyEnableBankingWebhookJwt } from './ebWebhook';

const ENABLE_BANKING_API = process.env.ENABLE_BANKING_API || 'https://api.enablebanking.com';
const MAX_EB_RESPONSE_BYTES = 5 * 1024 * 1024;

/** Maps any thrown error to a client-safe message (never upstream bodies or internal error text). */
const toPublicMessage = (error: any, fallback: string): string => {
  if (error instanceof EnableBankingError) return error.message;
  if (error?.name === 'TimeoutError' || error?.name === 'AbortError') return 'Enable Banking did not respond in time. Try again.';
  if (/PEM|private key|asn1|DECODER|secretOrPrivateKey|unsupported/i.test(String(error?.message || ''))) return 'The private key could not be read. Check that it is a PEM private key.';
  return fallback;
};

const JWT_CACHE_LIMIT = 50;
const jwtCache = new Map<string, { token: string; expiresAt: number }>();

class EnableBankingClient {
  constructor(
    private applicationId: string,
    private clientCertificate: string,
    private psuHeaders: Record<string, string> = {},
  ) {}

  private getFormattedKey() {
    let key = this.clientCertificate.trim();
    // Simple heuristic to fix common copy-paste issues where newlines are lost or escaped
    if (!key.includes('\n') && key.includes('BEGIN PRIVATE KEY')) {
       // If it looks like a one-liner but has headers, try to split it
       // This handles the case where \n literals might be present or just spaces
       key = key.replace(/\\n/g, '\n')
                .replace('-----BEGIN PRIVATE KEY-----', '-----BEGIN PRIVATE KEY-----\n')
                .replace('-----END PRIVATE KEY-----', '\n-----END PRIVATE KEY-----');
    }
    return key;
  }

  private generateJwt() {
    const now = Math.floor(Date.now() / 1000);
    const key = this.getFormattedKey();
    const cacheKey = `${this.applicationId}:${crypto.createHash('sha256').update(key).digest('hex')}`;
    const cached = jwtCache.get(cacheKey);
    if (cached && cached.expiresAt > now + 60) {
      return cached.token;
    }

    const token = jwt.sign(
      {
        iss: 'enablebanking.com',
        aud: 'api.enablebanking.com',
        iat: now,
        exp: now + 3600,
      },
      key,
      {
        algorithm: 'RS256',
        keyid: this.applicationId,
      },
    );
    if (jwtCache.size >= JWT_CACHE_LIMIT) {
      for (const [k, v] of jwtCache) if (v.expiresAt <= now) jwtCache.delete(k);
      if (jwtCache.size >= JWT_CACHE_LIMIT) jwtCache.clear();
    }
    jwtCache.set(cacheKey, { token, expiresAt: now + 3600 });
    return token;
  }

  private async request<T>(
    path: string,
    init: RequestInit = {},
  ): Promise<T> {
    const token = this.generateJwt();
    const url = `${ENABLE_BANKING_API}${path}`;
    const response = await fetch(url, {
      signal: AbortSignal.timeout(20_000),
      redirect: 'error',
      ...init,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...this.psuHeaders,
        ...(init.headers || {}),
      },
    });

    if (!response.ok) {
      const text = await response.text();
      console.error(`Enable Banking request to ${path.split('?')[0]} failed (${response.status}): ${redactSecrets(text.slice(0, 500))}`);
      const code = parseErrorCode(text);
      const retryAfterSeconds = response.status === 429 ? (parseRetryAfter(response.headers.get('retry-after')) ?? RATE_LIMIT_RETRY_SECONDS) : undefined;
      throw new EnableBankingError(response.status, publicMessageFor(response.status, code, retryAfterSeconds), code, retryAfterSeconds);
    }

    if (response.status === 204) {
      return {} as T;
    }

    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > MAX_EB_RESPONSE_BYTES) {
      throw new EnableBankingError(502, 'The bank response was unexpectedly large.');
    }
    return (text ? JSON.parse(text) : {}) as T;
  }

  getAspsps(countryCode?: string) {
    const params = new URLSearchParams();
    if (countryCode && countryCode.toUpperCase() !== 'ALL') {
      params.set('country', countryCode.toUpperCase());
    }
    const query = params.toString();
    return this.request(`/aspsps${query ? `?${query}` : ''}`);
  }

  startAuthorization({
    aspspId,
    aspspName,
    countryCode,
    redirectUrl,
    state,
    psuType,
    maximumConsentValidity,
    language,
    authMethod,
    credentials,
    psuId,
  }: {
    aspspId?: string;
    aspspName?: string;
    countryCode: string;
    redirectUrl: string;
    state?: string;
    psuType?: 'personal' | 'business';
    maximumConsentValidity?: number;
    language?: string;
    authMethod?: string;
    credentials?: Record<string, string>;
    psuId?: string;
  }) {
    const resolvedName = (aspspName || aspspId || '').trim();
    if (!resolvedName) {
      throw new Error('aspspName or aspspId is required');
    }

    // Default to 180 days (PSD2 standard), capped at the bank's `maximum_consent_validity` minus a 60s safety margin.
    const defaultSeconds = 180 * 24 * 60 * 60;
    const maxSeconds = typeof maximumConsentValidity === 'number' && maximumConsentValidity > 120
      ? Math.min(defaultSeconds, maximumConsentValidity - 60)
      : 90 * 24 * 60 * 60;
    const validUntil = new Date(Date.now() + maxSeconds * 1000).toISOString();

    return this.request<{ url: string; authorization_id?: string }>(`/auth`, {
      method: 'POST',
      body: JSON.stringify({
        access: {
          balances: true,
          transactions: true,
          valid_until: validUntil,
        },
        aspsp: {
          name: resolvedName,
          country: countryCode.toUpperCase(),
        },
        psu_type: psuType === 'business' ? 'business' : 'personal',
        redirect_url: redirectUrl,
        state: state || `eb-${Date.now()}`,
        ...(language ? { language: language.slice(0, 2).toLowerCase() } : {}),
        ...(authMethod ? { auth_method: authMethod } : {}),
        ...(authMethod && credentials ? { credentials } : {}),
        ...(psuId ? { psu_id: psuId } : {}),
      }),
    });
  }

  createSession(code: string) {
    return this.request(`/sessions`, {
      method: 'POST',
      body: JSON.stringify({ code }),
    });
  }

  getSession(sessionId: string) {
    return this.request(`/sessions/${encodeURIComponent(sessionId)}`);
  }

  deleteSession(sessionId: string) {
    return this.request(`/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
    });
  }

  getAccountBalances(accountId: string) {
    return this.request(`/accounts/${encodeURIComponent(accountId)}/balances`);
  }

  getAccountDetails(accountId: string) {
    return this.request(`/accounts/${encodeURIComponent(accountId)}/details`);
  }

  getAccountTransactions({
    accountId,
    dateFrom,
    dateTo,
    continuationKey,
    strategy,
    transactionStatus,
  }: {
    accountId: string;
    dateFrom?: string;
    dateTo?: string;
    continuationKey?: string;
    strategy?: 'default' | 'longest';
    transactionStatus?: 'BOOK' | 'PDNG';
  }) {
    const params = new URLSearchParams();
    params.set('transaction_status', transactionStatus || 'BOOK');
    if (dateFrom) params.set('date_from', dateFrom);
    if (dateTo) params.set('date_to', dateTo);
    if (strategy) params.set('strategy', strategy);
    if (continuationKey) params.set('continuation_key', continuationKey);

    return this.request(`/accounts/${encodeURIComponent(accountId)}/transactions?${params.toString()}`);
  }
}

const router = express.Router();

const ebRateLimiter = createRateLimiter({
  namespace: 'enable-banking',
  windowMs: 60 * 1000,
  maxAttempts: 120,
  blockMs: 60 * 1000,
  message: 'Too many bank requests. Please wait a minute and try again.',
  key: req => `${(req as AuthRequest).user?.id || req.ip}`,
});
router.use(ebRateLimiter);

/** PSU context headers for a bank request, shaped by the bank's `required_psu_headers` when the client sends them. */
const psuHeadersFor = (req: express.Request) => buildPsuHeaders(req, sanitizeRequiredPsuHeaders(req.body?.requiredPsuHeaders));

/**
 * Resolves the Enable Banking application id and signing key for a request.
 * A key supplied in the body (first-time entry or replacement) wins and is stored encrypted once the provider
 * accepts it; otherwise the stored key is used, so the key never has to travel from the browser again.
 */
const resolveCredentials = async (req: AuthRequest) => {
  const userId = req.user!.id;
  const body = (req.body || {}) as { applicationId?: string; clientCertificate?: string };
  const suppliedKey = typeof body.clientCertificate === 'string' ? body.clientCertificate.trim() : '';
  const stored = await loadCredentials(userId, body.applicationId);
  if (suppliedKey) {
    const applicationId = (body.applicationId || stored?.applicationId || '').trim();
    return { applicationId, clientCertificate: suppliedKey, isNew: true, userId };
  }
  if (stored) return { ...stored, isNew: false, userId };
  return null;
};

/**
 * The callback URL this server sends to Enable Banking (and the user must have registered there):
 * ENABLE_BANKING_REDIRECT_URL, else the URL saved in settings, else one built from the request host.
 */
const callbackUrlFor = async (req: AuthRequest): Promise<{ url: string | null; source: 'env' | 'saved' | 'request' }> => {
  const fromEnv = process.env.ENABLE_BANKING_REDIRECT_URL || undefined;
  const saved = fromEnv ? null : await loadSavedRedirectUrl(req.user!.id).catch(() => null);
  const url = resolveRedirectUrl({
    configuredUrl: fromEnv || saved || undefined,
    forwardedProto: req.headers['x-forwarded-proto'],
    forwardedHost: req.headers['x-forwarded-host'],
    protocol: req.protocol,
    host: req.get('host'),
  });
  return { url, source: fromEnv ? 'env' : saved ? 'saved' : 'request' };
};

router.get('/redirect-url', authenticateToken, async (req: AuthRequest, res) => {
  const { url, source } = await callbackUrlFor(req);
  res.json({ redirectUrl: url, source, configured: source === 'env' });
});

router.put('/redirect-url', authenticateToken, async (req: AuthRequest, res) => {
  try {
    if (process.env.ENABLE_BANKING_REDIRECT_URL) {
      return res.status(409).json({ message: 'The callback URL is set by ENABLE_BANKING_REDIRECT_URL on the server and cannot be changed here.' });
    }
    const requested = req.body?.redirectUrl;
    if (requested === null || requested === '') {
      await saveRedirectUrl(req.user!.id, null);
    } else {
      const clean = sanitizeCallbackUrl(requested);
      if (!clean) return res.status(400).json({ message: 'Enter the full callback URL you registered, starting with https:// and with no query or fragment.' });
      await saveRedirectUrl(req.user!.id, clean);
    }
    const { url, source } = await callbackUrlFor(req);
    res.json({ redirectUrl: url, source, configured: false });
  } catch (error) {
    console.error('Failed to save the Enable Banking callback URL', error);
    res.status(500).json({ message: 'Unable to save the callback URL' });
  }
});

const MISSING_CREDENTIALS = 'Enable Banking credentials are not configured. Enter your application ID and private key first.';

router.get('/credentials', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const stored = await loadCredentials(req.user!.id);
    res.json({ configured: Boolean(stored), applicationId: stored?.applicationId || '' });
  } catch (error) {
    console.error('Failed to read Enable Banking credentials', error);
    res.status(500).json({ message: 'Unable to read credentials' });
  }
});

router.delete('/credentials', authenticateToken, async (req: AuthRequest, res) => {
  try {
    await deleteCredentials(req.user!.id);
    res.json({ message: 'Credentials removed' });
  } catch (error) {
    console.error('Failed to delete Enable Banking credentials', error);
    res.status(500).json({ message: 'Unable to remove credentials' });
  }
});

const sendUpstreamError = (res: express.Response, error: any, fallback: string) => {
  const upstream = error instanceof EnableBankingError ? error : undefined;
  const upstreamStatus = upstream?.status;
  if (upstream?.retryAfterSeconds) res.setHeader('Retry-After', String(upstream.retryAfterSeconds));
  // Not 502/504: a proxy in front of the server (Cloudflare, nginx) replaces those with its own HTML error page, which
  // hides the real reason. 424 passes through untouched.
  res.status(upstreamStatus === 429 ? 429 : upstreamStatus && upstreamStatus >= 400 && upstreamStatus < 500 ? 424 : 500).json({
    message: toPublicMessage(error, fallback),
    upstreamStatus,
    errorCode: upstream?.code,
    retryAfterSeconds: upstream?.retryAfterSeconds,
    requiresReauth: upstream ? requiresReauthorization(upstream) : false,
  });
};

router.post('/aspsps', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const { countryCode } = req.body;
    const creds = await resolveCredentials(req);
    if (!creds || !creds.applicationId || !countryCode) {
      return res.status(400).json({ message: creds ? 'applicationId and countryCode are required' : MISSING_CREDENTIALS });
    }
    const client = new EnableBankingClient(creds.applicationId, creds.clientCertificate, psuHeadersFor(req));
    const data = await client.getAspsps(countryCode);
    if (creds.isNew) await saveCredentials(creds.userId, creds.applicationId, creds.clientCertificate);
    res.json(data);
  } catch (error: any) {
    console.error('Failed to fetch ASPSPs', error);
    sendUpstreamError(res, error, 'Unable to fetch banks');
  }
});

router.post('/accounts/:accountId/details', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const { sessionId } = req.body as { sessionId?: string };
    const { accountId } = req.params as { accountId: string };
    const creds = await resolveCredentials(req);
    if (!creds || !creds.applicationId || !sessionId) {
      return res.status(400).json({ message: creds ? 'sessionId is required' : MISSING_CREDENTIALS });
    }

    const client = new EnableBankingClient(creds.applicationId, creds.clientCertificate, psuHeadersFor(req));
    const details = await client.getAccountDetails(accountId);
    res.json(details);
  } catch (error: any) {
    console.error('Failed to fetch account details', error);
    sendUpstreamError(res, error, 'Unable to fetch account details');
  }
});

router.post('/authorize', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const { countryCode, aspspName, aspspId, state: clientConnectionRef, psuType, maximumConsentValidity, language } = req.body || {};
    const authMethod = sanitizeAuthMethod(req.body?.authMethod);
    const credentials = sanitizeCredentials(req.body?.credentials, authMethod);
    const creds = await resolveCredentials(req);
    if (!creds || !creds.applicationId || !countryCode || (!aspspName && !aspspId)) {
      return res.status(400).json({ message: creds ? 'countryCode and aspspId/aspspName are required' : MISSING_CREDENTIALS });
    }
    const client = new EnableBankingClient(creds.applicationId, creds.clientCertificate, psuHeadersFor(req));
    const redirectUrl = (await callbackUrlFor(req)).url;
    if (!redirectUrl) {
      return res.status(400).json({ message: 'Could not determine a valid callback URL. Set ENABLE_BANKING_REDIRECT_URL on the server.' });
    }
    const authState = crypto.randomBytes(24).toString('base64url');
    const connectionId = typeof clientConnectionRef === 'string' && clientConnectionRef.trim()
      ? clientConnectionRef.trim().slice(0, 128)
      : null;

    const data = await client.startAuthorization({
      aspspId,
      aspspName,
      countryCode,
      redirectUrl,
      state: authState,
      psuType,
      maximumConsentValidity: typeof maximumConsentValidity === 'number' ? maximumConsentValidity : undefined,
      language: typeof language === 'string' ? language : undefined,
      authMethod,
      credentials,
      psuId: derivePsuId(creds.userId),
    });
    await db.query(`DELETE FROM enable_banking_auth_states WHERE user_id = $1 AND expires_at < NOW()`, [creds.userId]);
    await db.query(
      `INSERT INTO enable_banking_auth_states (state, user_id, connection_id, expires_at)
       VALUES ($1, $2, $3, NOW() + INTERVAL '20 minutes')`,
      [authState, creds.userId, connectionId]
    );
    if (creds.isNew) await saveCredentials(creds.userId, creds.applicationId, creds.clientCertificate);
    res.json({ authorizationUrl: data.url, authorizationId: data.authorization_id, redirectUrl, state: authState });
  } catch (error: any) {
    console.error('Failed to start authorization', redactSecrets(error));
    const sentRedirectUrl = (await callbackUrlFor(req)).url;
    if (error instanceof EnableBankingError && error.code === 'REDIRECT_URI_NOT_ALLOWED' && sentRedirectUrl) {
      return res.status(424).json({
        message: redirectNotAllowedMessage(sentRedirectUrl, Boolean(process.env.ENABLE_BANKING_REDIRECT_URL)),
        upstreamStatus: error.status,
        errorCode: error.code,
        requiresReauth: false,
        redirectUrl: sentRedirectUrl,
      });
    }
    sendUpstreamError(res, error, 'Unable to start authorization');
  }
});

router.get('/auth-state/:state', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const userId = req.user?.id;
    const rawState = String(req.params.state || '').trim();
    if (!userId || !rawState) {
      return res.status(400).json({ message: 'state is required' });
    }
    const result = await db.query(
      `SELECT connection_id FROM enable_banking_auth_states
       WHERE state = $1 AND user_id = $2 AND used_at IS NULL AND expires_at > NOW()`,
      [rawState, userId]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ message: 'Authorization state not found or expired' });
    }
    res.json({ connectionId: result.rows[0].connection_id });
  } catch (error: any) {
    console.error('Failed to resolve auth state', redactSecrets(error));
    res.status(500).json({ message: 'Unable to resolve authorization state' });
  }
});

router.post('/session', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const { code, state } = req.body || {};
    const creds = await resolveCredentials(req);
    if (!creds || !creds.applicationId || typeof code !== 'string' || !code.trim()) {
      return res.status(400).json({ message: creds ? 'code is required' : MISSING_CREDENTIALS });
    }
    if (typeof state !== 'string' || !state.trim()) {
      return res.status(400).json({ message: 'Authorization state is required.' });
    }
    const consumed = await db.query(
      `UPDATE enable_banking_auth_states
       SET used_at = NOW()
       WHERE state = $1 AND user_id = $2 AND used_at IS NULL AND expires_at > NOW()
       RETURNING connection_id`,
      [state.trim(), creds.userId]
    );
    if (consumed.rowCount === 0) {
      return res.status(403).json({ message: 'Authorization state is invalid, expired, or already used. Start connecting your bank again.' });
    }
    const client = new EnableBankingClient(creds.applicationId, creds.clientCertificate, psuHeadersFor(req));
    const session = await client.createSession(code.trim());
    res.json(session);
  } catch (error: any) {
    console.error('Failed to create session', redactSecrets(error));
    sendUpstreamError(res, error, 'Unable to create session');
  }
});

const callbackHandoffRateLimiter = createRateLimiter({
  namespace: 'eb-callback-handoff',
  windowMs: 15 * 60 * 1000,
  maxAttempts: 20,
  blockMs: 15 * 60 * 1000,
  message: 'Too many bank callback attempts. Please wait and try again.',
  key: req => `${req.ip}`,
});

// Exchanges an OAuth callback code for a session when the bank redirects back into Safari outside an
// installed standalone PWA (separate cookie jar). Never returns session data to the unauthenticated caller.
router.post('/callback-handoff', callbackHandoffRateLimiter, async (req, res) => {
  try {
    const { code, state } = req.body || {};
    if (typeof code !== 'string' || !code.trim() || typeof state !== 'string' || !state.trim()) {
      return res.status(400).json({ message: 'Authorization code and state are required.' });
    }
    const consumed = await db.query(
      `UPDATE enable_banking_auth_states
       SET used_at = NOW()
       WHERE state = $1 AND used_at IS NULL AND expires_at > NOW()
       RETURNING user_id, connection_id`,
      [state.trim()]
    );
    if (consumed.rowCount === 0) {
      return res.status(403).json({ message: 'Authorization link is invalid, expired, or already used.' });
    }
    const { user_id: userId, connection_id: connectionId } = consumed.rows[0];
    const creds = await loadCredentials(userId);
    if (!creds?.applicationId || !creds?.clientCertificate) {
      return res.status(400).json({ message: MISSING_CREDENTIALS });
    }
    const client = new EnableBankingClient(creds.applicationId, creds.clientCertificate);
    const session = (await client.createSession(code.trim())) as {
      session_id?: string;
      sessionId?: string;
      id?: string;
      access?: { valid_until?: string; validUntil?: string };
    } | null;
    const sessionId = session?.session_id || session?.sessionId || session?.id;
    const sessionExpiresAt = session?.access?.valid_until || session?.access?.validUntil || null;
    if (!sessionId) {
      return res.status(502).json({ message: 'Bank did not return a session identifier.' });
    }
    await db.query(
      `UPDATE enable_banking_auth_states
       SET completed_session = $2::jsonb
       WHERE state = $1`,
      [state.trim(), JSON.stringify({ connectionId, sessionId, sessionExpiresAt, completedAt: new Date().toISOString() })]
    );
    res.json({ ok: true });
  } catch (error: any) {
    console.error('Failed to complete bank callback handoff', redactSecrets(error));
    sendUpstreamError(res, error, 'Unable to finish bank authorization');
  }
});

// Authenticated PWA retrieves and clears any completed standalone OAuth handoffs for this user.
router.get('/handoffs', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: 'Authentication required.' });
    const result = await db.query(
      `UPDATE enable_banking_auth_states
       SET completed_session = NULL
       WHERE user_id = $1
         AND completed_session IS NOT NULL
         AND created_at > NOW() - INTERVAL '30 minutes'
       RETURNING connection_id, completed_session`,
      [userId]
    );
    const handoffs = (result.rows as Array<{
      connection_id?: string | null;
      completed_session?: { connectionId?: string | null; sessionId?: string; sessionExpiresAt?: string | null } | null;
    }>)
      .map(row => ({
        connectionId: row.connection_id || row.completed_session?.connectionId || null,
        sessionId: row.completed_session?.sessionId,
        sessionExpiresAt: row.completed_session?.sessionExpiresAt ?? undefined,
      }))
      .filter((h): h is { connectionId: string | null; sessionId: string; sessionExpiresAt: string | undefined } =>
        typeof h.sessionId === 'string' && h.sessionId.length > 0
      );
    res.json({ handoffs });
  } catch (error: any) {
    console.error('Failed to read bank callback handoffs', redactSecrets(error));
    res.status(500).json({ message: 'Unable to check completed bank connections' });
  }
});

router.post('/session/fetch', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const { sessionId } = req.body as { sessionId?: string };
    const creds = await resolveCredentials(req);
    if (!creds || !creds.applicationId || !sessionId) {
      return res.status(400).json({ message: creds ? 'sessionId is required' : MISSING_CREDENTIALS });
    }
    const client = new EnableBankingClient(creds.applicationId, creds.clientCertificate, psuHeadersFor(req));
    const session = await client.getSession(sessionId);
    res.json(session);
  } catch (error: any) {
    console.error('Failed to fetch session', error);
    sendUpstreamError(res, error, 'Unable to fetch session');
  }
});

router.delete('/session/:sessionId', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const { sessionId } = req.params as { sessionId: string };
    const creds = await resolveCredentials(req);
    if (!creds || !creds.applicationId || !sessionId) {
      return res.status(400).json({ message: creds ? 'sessionId is required' : MISSING_CREDENTIALS });
    }
    const client = new EnableBankingClient(creds.applicationId, creds.clientCertificate, psuHeadersFor(req));
    await client.deleteSession(sessionId);
    res.json({ message: 'Session revoked' });
  } catch (error: any) {
    console.error('Failed to revoke Enable Banking session', error);
    sendUpstreamError(res, error, 'Unable to revoke session');
  }
});

router.post('/accounts/:accountId/balances', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const { sessionId } = req.body as { sessionId?: string };
    const { accountId } = req.params as { accountId: string };
    const creds = await resolveCredentials(req);
    if (!creds || !creds.applicationId || !sessionId) {
      return res.status(400).json({ message: creds ? 'sessionId is required' : MISSING_CREDENTIALS });
    }
    const client = new EnableBankingClient(creds.applicationId, creds.clientCertificate, psuHeadersFor(req));
    const balances = await client.getAccountBalances(accountId);
    res.json(balances);
  } catch (error: any) {
    console.error('Failed to fetch balances', error);
    sendUpstreamError(res, error, 'Unable to fetch balances');
  }
});

router.post('/accounts/:accountId/transactions', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const { dateFrom, dateTo, continuationKey, sessionId, strategy, transactionStatus } = req.body as {
      dateFrom?: string;
      dateTo?: string;
      continuationKey?: string;
      sessionId?: string;
      strategy?: 'default' | 'longest';
      transactionStatus?: 'BOOK' | 'PDNG';
    };
    const { accountId } = req.params as { accountId: string };
    const creds = await resolveCredentials(req);
    if (!creds || !creds.applicationId || !sessionId) {
      return res.status(400).json({ message: creds ? 'sessionId is required' : MISSING_CREDENTIALS });
    }
    const client = new EnableBankingClient(creds.applicationId, creds.clientCertificate, psuHeadersFor(req));
    const transactions = await client.getAccountTransactions({
      accountId,
      dateFrom,
      dateTo,
      continuationKey,
      strategy,
      transactionStatus,
    });
    res.json(transactions);
  } catch (error: any) {
    console.error('Failed to fetch transactions', error);
    sendUpstreamError(res, error, 'Unable to fetch transactions');
  }
});

// Pending OAuth connections are kept inside the user's data blob under `enableBankingPendingConnections`.
// Both writers below are single atomic statements that touch only that key (never `lastUpdatedAt` or any
// other slice), so they cannot revert a concurrent POST /api/data (REL-001).
router.post('/pending', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const userId = req.user?.id;
    const connection = req.body?.connection;
    if (!userId || !connection?.id || typeof connection.id !== 'string') {
      return res.status(400).json({ message: 'connection with id is required' });
    }

    await db.query(
      `INSERT INTO financial_data (user_id, data)
       VALUES ($1, jsonb_build_object('enableBankingPendingConnections', $2::jsonb))
       ON CONFLICT (user_id)
       DO UPDATE SET data = jsonb_set(
         COALESCE(financial_data.data, '{}'::jsonb),
         '{enableBankingPendingConnections}',
         COALESCE(financial_data.data->'enableBankingPendingConnections', '{}'::jsonb) || $2::jsonb,
         true
       )`,
      [userId, JSON.stringify({ [connection.id]: stripKeyFromConnection(connection) })]
    );

    res.json({ message: 'Pending connection stored' });
  } catch (error: any) {
    console.error('Failed to store pending Enable Banking connection', error);
    res.status(500).json({ message: 'Unable to store pending connection' });
  }
});

router.get('/pending/:connectionId', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const userId = req.user?.id;
    const { connectionId } = req.params as { connectionId: string };
    if (!userId || !connectionId) {
      return res.status(400).json({ message: 'connectionId is required' });
    }

    const result = await db.query(
      `SELECT data->'enableBankingPendingConnections'->$2::text AS connection FROM financial_data WHERE user_id = $1`,
      [userId, connectionId]
    );
    const connection = result.rows?.[0]?.connection;
    if (!connection) {
      return res.status(404).json({ message: 'Pending connection not found' });
    }

    res.json({ connection });
  } catch (error: any) {
    console.error('Failed to fetch pending Enable Banking connection', error);
    res.status(500).json({ message: 'Unable to fetch pending connection' });
  }
});

router.delete('/pending/:connectionId', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const userId = req.user?.id;
    const { connectionId } = req.params as { connectionId: string };
    if (!userId || !connectionId) {
      return res.status(400).json({ message: 'connectionId is required' });
    }

    await db.query(
      `UPDATE financial_data
       SET data = jsonb_set(data, '{enableBankingPendingConnections}',
                            COALESCE(data->'enableBankingPendingConnections', '{}'::jsonb) - $2::text, true)
       WHERE user_id = $1 AND data ? 'enableBankingPendingConnections'`,
      [userId, connectionId]
    );

    res.json({ message: 'Pending connection removed' });
  } catch (error: any) {
    console.error('Failed to remove pending Enable Banking connection', error);
    res.status(500).json({ message: 'Unable to remove pending connection' });
  }
});

router.post('/webhook', async (req, res) => {
  try {
    const { payload: tokenPayload } = await verifyEnableBankingWebhookJwt(req.headers.authorization);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
    const sessionId = typeof body.session_id === 'string' ? body.session_id : (typeof tokenPayload.session_id === 'string' ? tokenPayload.session_id : undefined);
    if (sessionId && isConsentRevokedEvent(body)) {
      // Mark matching connections as requiring reconnection without overwriting unrelated user data slices.
      await db.query(
        `UPDATE financial_data
         SET data = jsonb_set(
           data,
           '{enableBankingConnections}',
           COALESCE(
             (SELECT jsonb_agg(
                CASE
                  WHEN conn->>'sessionId' = $1
                  THEN jsonb_set(
                    jsonb_set(conn, '{status}', '"requires_update"'::jsonb, true),
                    '{lastError}',
                    '"The bank reported that this connection expired or was revoked. Reconnect to continue."'::jsonb,
                    true
                  )
                  ELSE conn
                END
              )
              FROM jsonb_array_elements(COALESCE(data->'enableBankingConnections', '[]'::jsonb)) AS conn),
             '[]'::jsonb
           ),
           true
         )
         WHERE jsonb_typeof(data->'enableBankingConnections') = 'array'
           AND EXISTS (
             SELECT 1
             FROM jsonb_array_elements(data->'enableBankingConnections') AS conn
             WHERE conn->>'sessionId' = $1
           )`,
        [sessionId],
      );
    }
    res.status(204).end();
  } catch (error: any) {
    console.warn('Rejected Enable Banking webhook:', redactSecrets(String(error?.message || 'invalid webhook')));
    res.status(401).json({ message: 'Invalid webhook signature' });
  }
});

export default router;
