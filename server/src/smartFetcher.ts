import express from 'express';
import { authenticateToken, AuthRequest } from './middleware';
import { createRateLimiter } from './rateLimit';
import { redactSecrets } from './logRedaction';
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

const handleSmartFetch = async (
    req: AuthRequest,
    res: express.Response,
    targetUrl: unknown,
    rawCookies: unknown,
) => {
    if (!targetUrl || typeof targetUrl !== 'string') {
        return res.status(400).json({ error: 'A target URL is required.' });
    }
    const cookies = typeof rawCookies === 'string' ? rawCookies : '';
    if (cookies.length > 4096 || /[\r\n]/.test(cookies)) {
        return res.status(400).json({ error: 'Invalid cookies value.' });
    }

    try {
        const result = await safeFetchText(targetUrl, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0 Safari/537.36',
                'Accept-Language': 'en-US,en;q=0.9',
                ...(cookies ? { Cookie: cookies } : {}),
            },
        });

        if (result.status < 200 || result.status >= 300) {
            return res.status(502).json({ error: `Failed to fetch target (${result.status})` });
        }
        // Serve fetched markup strictly as inert plain-text attachment in a sandboxed CSP so browsers can never
        // execute upstream HTML/JS in Crystal's origin via top-level navigation.
        res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
        res.setHeader('Content-Disposition', 'attachment; filename="smart-fetch.txt"');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'no-store');
        res.type('text/plain; charset=utf-8').send(result.body);
    } catch (error) {
        if (error instanceof UrlBlockedError) return res.status(400).json({ error: error.message });
        if (error instanceof FetchTooLargeError) return res.status(413).json({ error: 'The page is too large.' });
        if (error instanceof FetchTimeoutError) return res.status(504).json({ error: 'The page took too long to respond.' });
        console.error('Smart fetch proxy failed:', redactSecrets(error));
        res.status(502).json({ error: 'Unable to fetch the requested page.' });
    }
};

// Preferred POST endpoint: keeps third-party cookies out of query strings, browser history, and proxy logs,
// and cannot be triggered via top-level GET navigation.
smartFetcherRouter.post('/', authenticateToken, smartFetchLimiter, async (req: AuthRequest, res) => {
    const { url, cookies } = (req.body || {}) as { url?: unknown; cookies?: unknown };
    return handleSmartFetch(req, res, url, cookies);
});

// Legacy GET endpoint kept with sandbox/plain-text headers so existing direct callers safely parse text without XSS.
smartFetcherRouter.get('/', authenticateToken, smartFetchLimiter, async (req: AuthRequest, res) => {
    return handleSmartFetch(req, res, req.query.url, req.query.cookies);
});

export default smartFetcherRouter;
