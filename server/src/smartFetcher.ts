import express from 'express';
import { authenticateToken, AuthRequest } from './middleware';
import { createRateLimiter } from './rateLimit';
import { redactSecrets } from './logRedaction';
import { db } from './database';
import { encryptSecret, decryptSecretStrict } from './crypto';
import { safeFetchText, UrlBlockedError, FetchTooLargeError, FetchTimeoutError } from './urlGuard';

const smartFetcherRouter = express.Router();

const smartFetchLimiter = createRateLimiter({
    namespace: 'smart-fetch',
    windowMs: 60 * 1000,
    maxAttempts: 30,
    blockMs: 60 * 1000,
    message: 'Too many price lookups. Please wait a minute and try again.',
    key: req => `${(req as AuthRequest).user?.id || req.ip}`,
});

const MAX_SMART_FETCH_BYTES = 4 * 1024 * 1024; // 4 MB for modern finance / Next.js pages
const ALLOWED_SYMBOL_RE = /^[A-Za-z0-9._:/^ -]{1,40}$/;

const isSupportedContentType = (contentType?: string): boolean => {
    if (!contentType) return true;
    const base = contentType.split(';')[0].trim().toLowerCase();
    return (
        base.startsWith('text/')
        || base === 'application/json'
        || base.endsWith('+json')
        || base === 'application/xml'
        || base.endsWith('+xml')
        || base === 'application/xhtml+xml'
    );
};

const loadStoredCookie = async (userId: number | string, symbol: string): Promise<string> => {
    try {
        const result = await db.query(
            'SELECT encrypted_cookie FROM smart_price_cookies WHERE user_id = $1 AND symbol = $2',
            [userId, symbol],
        );
        const enc = result.rows?.[0]?.encrypted_cookie;
        return enc ? (decryptSecretStrict(enc) || '') : '';
    } catch (error) {
        console.warn('Could not load stored smart-fetch cookie:', redactSecrets(error));
        return '';
    }
};

const handleSmartFetch = async (
    req: AuthRequest,
    res: express.Response,
    targetUrl: unknown,
    rawCookies: unknown,
    rawSymbol?: unknown,
) => {
    if (!targetUrl || typeof targetUrl !== 'string') {
        return res.status(400).json({ error: 'A target URL is required.' });
    }
    let cookies = typeof rawCookies === 'string' ? rawCookies : '';
    if (cookies.length > 4096 || /[\r\n]/.test(cookies)) {
        return res.status(400).json({ error: 'Invalid cookies value.' });
    }
    if (!cookies && typeof rawSymbol === 'string' && ALLOWED_SYMBOL_RE.test(rawSymbol.trim()) && req.user?.id) {
        cookies = await loadStoredCookie(req.user.id, rawSymbol.trim().toUpperCase());
    }

    try {
        const result = await safeFetchText(targetUrl, {
            maxBytes: MAX_SMART_FETCH_BYTES,
            timeoutMs: 12_000,
            totalTimeoutMs: 15_000,
            headers: {
                'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36',
                Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,*/*;q=0.7',
                'Accept-Language': 'en-US,en;q=0.9',
                'Accept-Encoding': 'gzip, deflate, br',
                'Upgrade-Insecure-Requests': '1',
                ...(cookies ? { Cookie: cookies } : {}),
            },
        });

        if (result.status < 200 || result.status >= 300) {
            return res.status(502).json({ error: `Failed to fetch target (${result.status})` });
        }
        if (!isSupportedContentType(result.contentType)) {
            const ct = result.contentType?.split(';')[0] || 'binary';
            return res.status(415).json({ error: `Unsupported content type (${ct}). Expected HTML or JSON.` });
        }

        // Serve fetched markup strictly as inert plain-text attachment in a sandboxed CSP so browsers can never
        // execute upstream HTML/JS in Crystal's origin via top-level navigation.
        res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
        res.setHeader('Content-Disposition', 'attachment; filename="smart-fetch.txt"');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'no-store');
        if (result.contentType) {
            res.setHeader('X-Smart-Fetch-Content-Type', result.contentType.split(';')[0].trim().toLowerCase());
        }
        res.type('text/plain; charset=utf-8').send(result.body);
    } catch (error) {
        if (error instanceof UrlBlockedError) return res.status(400).json({ error: error.message });
        if (error instanceof FetchTooLargeError) return res.status(413).json({ error: 'The page is too large (over 4 MB).' });
        if (error instanceof FetchTimeoutError) return res.status(504).json({ error: 'The page took too long to respond.' });
        console.error('Smart fetch proxy failed:', redactSecrets(error));
        res.status(502).json({ error: 'Unable to fetch the requested page.' });
    }
};

// Encrypted per-user third-party cookie vault (never returns plaintext cookies to the browser).
smartFetcherRouter.get('/cookies', authenticateToken, async (req: AuthRequest, res) => {
    try {
        const result = await db.query(
            'SELECT symbol FROM smart_price_cookies WHERE user_id = $1 ORDER BY symbol ASC',
            [req.user!.id],
        );
        res.json({ symbols: (result.rows ?? []).map((r: { symbol: string }) => r.symbol) });
    } catch (error) {
        console.error('Failed to list smart-fetch cookies:', redactSecrets(error));
        res.status(500).json({ error: 'Could not load cookie status.' });
    }
});

smartFetcherRouter.put('/cookies/:symbol', authenticateToken, smartFetchLimiter, async (req: AuthRequest, res) => {
    const symbol = String(req.params.symbol || '').trim().toUpperCase();
    if (!ALLOWED_SYMBOL_RE.test(symbol)) return res.status(400).json({ error: 'Invalid symbol.' });
    const cookies = (req.body as { cookies?: unknown } | undefined)?.cookies;
    if (typeof cookies !== 'string' || !cookies.trim() || cookies.length > 4096 || /[\r\n]/.test(cookies)) {
        return res.status(400).json({ error: 'Invalid cookies value.' });
    }
    try {
        await db.query(
            `INSERT INTO smart_price_cookies (user_id, symbol, encrypted_cookie, updated_at)
             VALUES ($1, $2, $3, NOW())
             ON CONFLICT (user_id, symbol)
             DO UPDATE SET encrypted_cookie = EXCLUDED.encrypted_cookie, updated_at = NOW()`,
            [req.user!.id, symbol, encryptSecret(cookies.trim())],
        );
        res.json({ symbol, hasCookies: true });
    } catch (error) {
        console.error('Failed to save smart-fetch cookie:', redactSecrets(error));
        res.status(500).json({ error: 'Could not save encrypted cookie.' });
    }
});

smartFetcherRouter.delete('/cookies/:symbol', authenticateToken, async (req: AuthRequest, res) => {
    const symbol = String(req.params.symbol || '').trim().toUpperCase();
    if (!ALLOWED_SYMBOL_RE.test(symbol)) return res.status(400).json({ error: 'Invalid symbol.' });
    try {
        await db.query('DELETE FROM smart_price_cookies WHERE user_id = $1 AND symbol = $2', [req.user!.id, symbol]);
        res.json({ symbol, hasCookies: false });
    } catch (error) {
        console.error('Failed to delete smart-fetch cookie:', redactSecrets(error));
        res.status(500).json({ error: 'Could not remove saved cookie.' });
    }
});

// Preferred POST endpoint: keeps third-party cookies out of query strings, browser history, and proxy logs,
// and cannot be triggered via top-level GET navigation.
smartFetcherRouter.post('/', authenticateToken, smartFetchLimiter, async (req: AuthRequest, res) => {
    const { url, cookies, symbol } = (req.body || {}) as { url?: unknown; cookies?: unknown; symbol?: unknown };
    return handleSmartFetch(req, res, url, cookies, symbol);
});

// Legacy GET endpoint kept with sandbox/plain-text headers; cookies are strictly refused in query strings.
smartFetcherRouter.get('/', authenticateToken, smartFetchLimiter, async (req: AuthRequest, res) => {
    if (req.query.cookies !== undefined) {
        return res.status(400).json({ error: 'Cookies are not allowed in query strings. Use POST /api/smart-fetch.' });
    }
    return handleSmartFetch(req, res, req.query.url, '');
});

export default smartFetcherRouter;
