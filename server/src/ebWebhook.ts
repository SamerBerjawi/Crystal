import jwt from 'jsonwebtoken';

const MAX_CERT_BYTES = 64 * 1024;
const CERT_TTL_MS = 60 * 60 * 1000;
const CERT_CACHE_LIMIT = 10;

const certCache = new Map<string, { pem: string; fetchedAt: number }>();

/**
 * Only allows HTTPS certificate URLs hosted directly on `enablebanking.com` (or its subdomains)
 * to prevent SSRF via attacker-controlled `x5u` headers.
 */
export function isAllowedEnableBankingCertUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password || parsed.port) return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'enablebanking.com' || host.endsWith('.enablebanking.com');
  } catch {
    return false;
  }
}

export async function fetchEnableBankingPublicCert(x5uUrl: string): Promise<string> {
  if (!isAllowedEnableBankingCertUrl(x5uUrl)) {
    throw new Error('Disallowed webhook certificate URL');
  }
  const cached = certCache.get(x5uUrl);
  if (cached && Date.now() - cached.fetchedAt < CERT_TTL_MS) {
    return cached.pem;
  }
  const response = await fetch(x5uUrl, {
    signal: AbortSignal.timeout(5_000),
    redirect: 'error',
  });
  if (!response.ok) {
    throw new Error(`Unable to fetch Enable Banking certificate (${response.status})`);
  }
  const pem = await response.text();
  if (Buffer.byteLength(pem, 'utf8') > MAX_CERT_BYTES || !pem.includes('BEGIN CERTIFICATE')) {
    throw new Error('Invalid Enable Banking certificate payload');
  }
  if (certCache.size >= CERT_CACHE_LIMIT) certCache.clear();
  certCache.set(x5uUrl, { pem, fetchedAt: Date.now() });
  return pem;
}

export interface VerifiedWebhookToken {
  header: jwt.JwtHeader;
  payload: Record<string, any>;
}

/**
 * Verifies an incoming Enable Banking webhook `Authorization: Bearer <JWT>` header
 * using the certificate referenced by the token's `x5u` header.
 */
export async function verifyEnableBankingWebhookJwt(
  authHeader: string | undefined,
  fetchCert: (url: string) => Promise<string> = fetchEnableBankingPublicCert,
): Promise<VerifiedWebhookToken> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new Error('Missing Bearer token');
  }
  const token = authHeader.slice(7).trim();
  if (!token) throw new Error('Empty Bearer token');

  const decoded = jwt.decode(token, { complete: true });
  if (!decoded || typeof decoded === 'string') {
    throw new Error('Malformed JWT');
  }
  const x5u = (decoded.header as { x5u?: unknown }).x5u;
  if (typeof x5u !== 'string' || !isAllowedEnableBankingCertUrl(x5u)) {
    throw new Error('Invalid or disallowed x5u header');
  }
  const alg = decoded.header.alg;
  if (alg !== 'RS256' && alg !== 'RS384' && alg !== 'RS512') {
    throw new Error('Unsupported JWT algorithm');
  }

  const publicPem = await fetchCert(x5u);
  const verified = jwt.verify(token, publicPem, {
    algorithms: [alg],
  });
  if (!verified || typeof verified === 'string') {
    throw new Error('Invalid JWT payload');
  }
  return { header: decoded.header, payload: verified as Record<string, any> };
}

const REVOKED_STATUSES = new Set(['REVOKED', 'EXPIRED', 'CANCELLED', 'CLOSED']);

/** Returns true when a webhook payload signals that an AIS session/consent is no longer usable. */
export function isConsentRevokedEvent(payload: Record<string, any> | undefined): boolean {
  if (!payload || typeof payload !== 'object') return false;
  const raw = String(payload.status || payload.event || payload.type || '').trim().toUpperCase();
  return REVOKED_STATUSES.has(raw) || raw.includes('REVOK') || raw.includes('EXPIRED');
}
