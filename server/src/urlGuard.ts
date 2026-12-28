import dns from 'dns';
import http from 'http';
import https from 'https';
import net from 'net';
import { Readable } from 'stream';
import zlib from 'zlib';

/** Raised when a URL targets something the server must never fetch on a user's behalf. */
export class UrlBlockedError extends Error {}
export class FetchTooLargeError extends Error {}
export class FetchTimeoutError extends Error {}

const METADATA_IPS = new Set(['169.254.169.254', '169.254.170.2', '100.100.100.200', 'fd00:ec2::254']);
const METADATA_HOSTS = new Set(['metadata.google.internal', 'metadata.goog']);

const canonicalHost = (hostname: string): string =>
    hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();

const isCloudMetadataTarget = (hostname: string): boolean => {
    const clean = canonicalHost(hostname);
    return METADATA_IPS.has(clean) || METADATA_HOSTS.has(clean);
};

/** True for loopback, private, link-local, CGNAT, multicast, TEST-NET, reserved and unspecified addresses. */
export const isPrivateIp = (ip: string): boolean => {
    if (net.isIPv4(ip)) {
        const [a, b, c] = ip.split('.').map(Number);
        return (
            a === 0 || a === 10 || a === 127 ||
            (a === 100 && b >= 64 && b <= 127) ||        // CGNAT 100.64.0.0/10
            (a === 169 && b === 254) ||                  // link-local + cloud metadata
            (a === 172 && b >= 16 && b <= 31) ||
            (a === 192 && b === 0 && c === 0) ||         // IETF protocol assignments
            (a === 192 && b === 0 && c === 2) ||         // TEST-NET-1
            (a === 192 && b === 168) ||
            (a === 198 && (b === 18 || b === 19)) ||     // benchmarking
            (a === 198 && b === 51 && c === 100) ||      // TEST-NET-2
            (a === 203 && b === 0 && c === 113) ||       // TEST-NET-3
            a >= 224                                     // multicast + reserved + broadcast
        );
    }
    if (net.isIPv6(ip)) {
        let v6 = ip.toLowerCase();
        // Canonicalize expanded/shorthand IPv6 via WHATWG URL parser (e.g. 0:0:0:0:0:0:0:1 -> ::1)
        try {
            const canonical = new URL(`http://[${v6}]/`).hostname.replace(/^\[|\]$/g, '').toLowerCase();
            if (canonical) v6 = canonical;
        } catch { /* keep v6 */ }
        if (v6 === '::' || v6 === '::1') return true;
        // Deprecated IPv4-compatible IPv6 (::/96 -> e.g. ::127.0.0.1 or ::7f00:1)
        const v4Compat = v6.match(/^::(\d+\.\d+\.\d+\.\d+)$/);
        if (v4Compat) return isPrivateIp(v4Compat[1]);
        const v4CompatHex = v6.match(/^::([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
        if (v4CompatHex) {
            const hi = parseInt(v4CompatHex[1], 16), lo = parseInt(v4CompatHex[2], 16);
            return isPrivateIp(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
        }
        const mapped = v6.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
        if (mapped) return isPrivateIp(mapped[1]);
        const mappedHex = v6.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
        if (mappedHex) {
            const hi = parseInt(mappedHex[1], 16), lo = parseInt(mappedHex[2], 16);
            return isPrivateIp(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
        }
        // IPv4-translated addresses (::ffff:0:0/96 -> e.g. ::ffff:0:7f00:1)
        const translatedHex = v6.match(/^::ffff:0:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
        if (translatedHex) {
            const hi = parseInt(translatedHex[1], 16), lo = parseInt(translatedHex[2], 16);
            return isPrivateIp(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
        }
        // 6to4 (2002::/16) embeds an IPv4 address in the next 32 bits
        const sixToFour = v6.match(/^2002:([0-9a-f]{1,4}):([0-9a-f]{1,4})(?::|$)/);
        if (sixToFour) {
            const hi = parseInt(sixToFour[1], 16), lo = parseInt(sixToFour[2], 16);
            if (isPrivateIp(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`)) return true;
        }
        // Teredo (2001::/32 with trailing obfuscated IPv4) & documentation (2001:db8::/32)
        if (/^2001:(?:0|db8)(?::|$)/.test(v6)) return true;
        // NAT64 (64:ff9b::/96 and 64:ff9b:1::/48) and discard (100::/64)
        if (/^64:ff9b(?::|$)/.test(v6) || /^100::/.test(v6)) return true;
        // ULA (fc00::/7), link-local (fe80::/10), deprecated site-local (fec0::/10), multicast (ff00::/8)
        return /^f[cd]/.test(v6) || /^fe[89ab]/.test(v6) || /^fe[cdef]/.test(v6) || v6.startsWith('ff');
    }
    return true; // not an IP at all: treat as unsafe
};

const BLOCKED_HOST_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home.arpa'];

/** Sensitive request headers that must NEVER leak across origins or HTTPS->HTTP downgrades. */
const SENSITIVE_HEADER_NAMES = new Set([
    'authorization',
    'proxy-authorization',
    'cookie',
    'x-api-key',
    'x-gotify-key',
    'x-auth-token',
    'x-twelve-data-key',
]);

export const stripSensitiveHeaders = (headers: Record<string, string>): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(headers)) {
        if (!SENSITIVE_HEADER_NAMES.has(k.toLowerCase())) {
            out[k] = v;
        }
    }
    return out;
};

export const hasSensitiveHeaders = (headers: Record<string, string>): boolean =>
    Object.keys(headers).some(k => SENSITIVE_HEADER_NAMES.has(k.toLowerCase()));

/** Resolves headers allowed on a redirect hop; blocks HTTPS->HTTP downgrades carrying sensitive headers. */
export const resolveRedirectHeaders = (
    fromUrl: URL,
    toUrl: URL,
    headers: Record<string, string>,
): Record<string, string> => {
    if (fromUrl.protocol === 'https:' && toUrl.protocol === 'http:' && hasSensitiveHeaders(headers)) {
        throw new UrlBlockedError('Refusing insecure HTTPS-to-HTTP redirect with credential headers.');
    }
    return toUrl.origin !== fromUrl.origin ? stripSensitiveHeaders(headers) : { ...headers };
};

/** Validates scheme and (if a literal IP or obviously internal name) host; DNS is checked at connect time. */
export const parsePublicHttpUrl = (raw: string, allowPrivate = false): URL => {
    let url: URL;
    try { url = new URL(raw); } catch { throw new UrlBlockedError('Invalid URL.'); }
    if (!['http:', 'https:'].includes(url.protocol)) throw new UrlBlockedError('Only http and https URLs are allowed.');
    if (url.username || url.password) throw new UrlBlockedError('URLs with credentials are not allowed.');
    const host = canonicalHost(url.hostname);
    if (!host) throw new UrlBlockedError('That address is not allowed.');
    // Cloud metadata endpoints stay blocked even when private LAN networking is operator-approved.
    if (isCloudMetadataTarget(host)) throw new UrlBlockedError('That address is not allowed.');
    // The operator can allow LAN targets (a self-hosted ntfy or Gotify). Everything else stays blocked.
    if (allowPrivate) return url;
    if (host === 'localhost' || BLOCKED_HOST_SUFFIXES.some(s => host.endsWith(s))) {
        throw new UrlBlockedError('That address is not allowed.');
    }
    if (net.isIP(host) && isPrivateIp(host)) throw new UrlBlockedError('That address is not allowed.');
    return url;
};

type LookupAddress = { address: string; family: number };
type LookupCallback = (err: NodeJS.ErrnoException | null, address?: any, family?: number) => void;
export type LookupResolverFn = (hostname: string) => Promise<LookupAddress[]>;

/** DNS lookup that refuses private/metadata results with an explicit timeout bound. Used as the socket's resolver. */
export const createGuardedLookup = (
    opts: { allowPrivate: boolean; dnsTimeoutMs: number; resolver?: LookupResolverFn }
) => (hostname: string, options: any, callback: LookupCallback) => {
    const resolveFn = opts.resolver ?? ((h: string) => dns.promises.lookup(h, { all: true }));
    let settled = false;
    const finish = (err: NodeJS.ErrnoException | null, addr?: any, fam?: number) => {
        if (settled) return;
        settled = true;
        callback(err, addr, fam);
    };

    const timer = setTimeout(() => {
        finish(new FetchTimeoutError('DNS lookup timed out.') as NodeJS.ErrnoException);
    }, Math.max(50, opts.dnsTimeoutMs));

    resolveFn(hostname).then(
        addresses => {
            clearTimeout(timer);
            if (!addresses.length) {
                return finish(new UrlBlockedError('That address is not allowed.') as NodeJS.ErrnoException);
            }
            if (addresses.some(a => isCloudMetadataTarget(a.address))) {
                return finish(new UrlBlockedError('That address is not allowed.') as NodeJS.ErrnoException);
            }
            if (!opts.allowPrivate && addresses.some(a => isPrivateIp(a.address))) {
                return finish(new UrlBlockedError('That address is not allowed.') as NodeJS.ErrnoException);
            }
            if (options && options.all) return finish(null, addresses);
            finish(null, addresses[0].address, addresses[0].family);
        },
        err => {
            clearTimeout(timer);
            finish(err);
        },
    );
};

export interface SafeFetchOptions {
    headers?: Record<string, string>;
    /** Socket idle timeout per attempt (ms). */
    timeoutMs?: number;
    /** Hard total wall-clock timeout across redirects, DNS, and streaming (defaults to `timeoutMs`). */
    totalTimeoutMs?: number;
    /** Bounded DNS resolution timeout (ms). */
    dnsTimeoutMs?: number;
    maxBytes?: number;
    maxRedirects?: number;
    method?: 'GET' | 'POST';
    /** Request body for POST. */
    body?: string;
    /** Skip the private-address checks (metadata IPs remain blocked). Only for destinations the server operator approved. */
    allowPrivate?: boolean;
    /** Cancellation signal respected before connect, during redirects, and while reading. */
    signal?: AbortSignal;
    /** Internal test hook for deterministic DNS resolution tests. */
    _lookupResolver?: LookupResolverFn;
}

export interface SafeFetchResult { status: number; body: string; finalUrl: string; contentType?: string }

const decodeBody = (raw: Buffer, contentEncoding: string | undefined, contentType: string | undefined, maxOutputBytes: number): string => {
    let decoded = raw;
    const enc = (contentEncoding || '').toLowerCase().trim();
    if (enc && enc !== 'identity') {
        try {
            const opts = { maxOutputLength: maxOutputBytes };
            if (enc.includes('br')) decoded = zlib.brotliDecompressSync(raw, opts);
            else if (enc.includes('gzip') || enc.includes('x-gzip')) decoded = zlib.gunzipSync(raw, opts);
            else if (enc.includes('deflate')) {
                try {
                    decoded = zlib.inflateSync(raw, opts);
                } catch {
                    decoded = zlib.inflateRawSync(raw, opts);
                }
            }
        } catch (err: any) {
            if (err?.code === 'ERR_BUFFER_TOO_LARGE') {
                throw new FetchTooLargeError('Response too large.');
            }
            // Fall back to raw buffer if upstream mislabeled encoding.
            decoded = raw;
        }
    }
    const charsetMatch = (contentType || '').match(/charset\s*=\s*["']?([^;"'\s]+)/i);
    const charset = charsetMatch?.[1]?.toLowerCase() || 'utf-8';
    try {
        return new TextDecoder(charset).decode(decoded);
    } catch {
        return decoded.toString('utf8');
    }
};

const createAbortError = (signal?: AbortSignal): Error => {
    const reason = signal?.reason;
    if (reason instanceof Error) return reason;
    const err = new Error('Request aborted.');
    err.name = 'AbortError';
    return err;
};

const requestOnce = (
    url: URL,
    opts: {
        headers: Record<string, string>;
        idleTimeoutMs: number;
        totalTimeoutMs: number;
        dnsTimeoutMs: number;
        maxBytes: number;
        method: 'GET' | 'POST';
        body?: string;
        allowPrivate: boolean;
        signal?: AbortSignal;
        _lookupResolver?: LookupResolverFn;
    },
    deadlineMs: number,
): Promise<{ status: number; location?: string; body: string; contentType?: string }> =>
    new Promise((resolve, reject) => {
        if (opts.signal?.aborted) return reject(createAbortError(opts.signal));
        const remainingMs = deadlineMs - Date.now();
        if (remainingMs <= 0) return reject(new FetchTimeoutError('Request timed out.'));

        const lib = url.protocol === 'https:' ? https : http;
        const headers = opts.body !== undefined
            ? { ...opts.headers, 'Content-Length': String(Buffer.byteLength(opts.body)) }
            : opts.headers;
        const perHopDnsTimeout = Math.min(opts.dnsTimeoutMs, remainingMs);
        const lookup = createGuardedLookup({
            allowPrivate: opts.allowPrivate,
            dnsTimeoutMs: perHopDnsTimeout,
            resolver: opts._lookupResolver,
        });

        let settled = false;
        let deadlineTimer: NodeJS.Timeout | undefined;
        let req: http.ClientRequest | undefined;

        const cleanup = () => {
            if (deadlineTimer) clearTimeout(deadlineTimer);
            opts.signal?.removeEventListener('abort', onAbort);
        };
        const fail = (err: unknown) => {
            if (settled) return;
            settled = true;
            cleanup();
            reject(err);
        };
        const succeed = (value: { status: number; location?: string; body: string; contentType?: string }) => {
            if (settled) return;
            settled = true;
            cleanup();
            resolve(value);
        };
        const onAbort = () => {
            const err = createAbortError(opts.signal);
            req?.destroy(err);
            fail(err);
        };
        opts.signal?.addEventListener('abort', onAbort, { once: true });

        req = lib.request(url, {
            method: opts.method,
            headers,
            lookup: lookup as any,
            timeout: Math.min(opts.idleTimeoutMs, remainingMs),
        }, res => {
            const status = res.statusCode || 0;
            if (status >= 300 && status < 400 && res.headers.location) {
                res.resume();
                return succeed({ status, location: String(res.headers.location), body: '' });
            }
            const chunks: Buffer[] = [];
            let size = 0;
            res.on('data', (chunk: Buffer) => {
                size += chunk.length;
                if (size > opts.maxBytes) {
                    const err = new FetchTooLargeError('Response too large.');
                    req?.destroy(err);
                    fail(err);
                    return;
                }
                chunks.push(chunk);
            });
            res.on('end', () => {
                try {
                    const contentType = res.headers['content-type'] ? String(res.headers['content-type']) : undefined;
                    const contentEncoding = res.headers['content-encoding'] ? String(res.headers['content-encoding']) : undefined;
                    const body = decodeBody(Buffer.concat(chunks), contentEncoding, contentType, Math.max(opts.maxBytes * 2, 1024));
                    succeed({ status, body, contentType });
                } catch (err) {
                    fail(err);
                }
            });
            res.on('error', fail);
        });

        deadlineTimer = setTimeout(() => {
            const err = new FetchTimeoutError('Request exceeded total wall-clock timeout.');
            req?.destroy(err);
            fail(err);
        }, remainingMs);

        req.on('timeout', () => {
            const err = new FetchTimeoutError('Request timed out.');
            req?.destroy(err);
            fail(err);
        });
        req.on('error', fail);
        req.end(opts.body);
    });

/** Fetch a public http(s) URL as text: blocks internal targets, strips cross-origin credentials on redirects, and enforces strict time/size bounds. */
export const safeFetchText = async (rawUrl: string, options: SafeFetchOptions = {}): Promise<SafeFetchResult> => {
    const idleTimeoutMs = options.timeoutMs ?? 10_000;
    const totalTimeoutMs = options.totalTimeoutMs ?? idleTimeoutMs;
    const dnsTimeoutMs = options.dnsTimeoutMs ?? 5_000;
    const maxBytes = options.maxBytes ?? 2 * 1024 * 1024;
    const maxRedirects = options.maxRedirects ?? 3;
    const allowPrivate = options.allowPrivate ?? false;

    let headers: Record<string, string> = { ...(options.headers ?? {}) };
    let method: 'GET' | 'POST' = options.method ?? 'GET';
    let body = options.body;
    let url = parsePublicHttpUrl(rawUrl, allowPrivate);
    const deadlineMs = Date.now() + totalTimeoutMs;

    for (let hop = 0; hop <= maxRedirects; hop++) {
        const res = await requestOnce(url, {
            headers,
            idleTimeoutMs,
            totalTimeoutMs,
            dnsTimeoutMs,
            maxBytes,
            method,
            body,
            allowPrivate,
            signal: options.signal,
            _lookupResolver: options._lookupResolver,
        }, deadlineMs);

        if (res.location) {
            const nextUrl = parsePublicHttpUrl(new URL(res.location, url).toString(), allowPrivate);
            headers = resolveRedirectHeaders(url, nextUrl, headers);
            url = nextUrl;
            method = 'GET';
            body = undefined;
            continue;
        }
        return { status: res.status, body: res.body, finalUrl: url.toString(), contentType: res.contentType };
    }
    throw new UrlBlockedError('Too many redirects.');
};

export interface SafeStreamOptions {
    method?: 'GET' | 'POST' | 'DELETE';
    headers?: Record<string, string>;
    body?: string;
    /** Longest the connection may sit idle, in milliseconds. A model that is still downloading or thinking keeps it alive. */
    idleTimeoutMs?: number;
    /** Optional hard wall-clock ceiling (ms) for the entire request/stream. */
    totalTimeoutMs?: number;
    /** Bounded DNS resolution timeout (ms). */
    dnsTimeoutMs?: number;
    /** Optional maximum response body bytes before aborting the stream with `FetchTooLargeError`. */
    maxBytes?: number;
    /** Cancellation signal respected even before response headers arrive. */
    signal?: AbortSignal;
    /** Skip the private-address checks (metadata IPs remain blocked). Only for destinations the operator, or the sole user of this server, approved. */
    allowPrivate?: boolean;
    /** Internal test hook for deterministic DNS resolution tests. */
    _lookupResolver?: LookupResolverFn;
}

export interface SafeStreamResult { status: number; headers: http.IncomingHttpHeaders; stream: Readable; abort: () => void }

/**
 * Starts a request and hands back the response as a stream, without reading it. For answers that arrive over time (a
 * model's tokens, a download's progress). Redirects are not followed: a 3xx comes back as it is, so a destination the
 * checks approved cannot send the request somewhere they did not.
 */
export const safeRequestStream = (rawUrl: string, options: SafeStreamOptions = {}): Promise<SafeStreamResult> =>
    new Promise((resolve, reject) => {
        if (options.signal?.aborted) return reject(createAbortError(options.signal));
        const allowPrivate = options.allowPrivate ?? false;
        let url: URL;
        try { url = parsePublicHttpUrl(rawUrl, allowPrivate); } catch (error) { return reject(error); }
        const lib = url.protocol === 'https:' ? https : http;
        const headers = options.body !== undefined ? { ...options.headers, 'Content-Length': String(Buffer.byteLength(options.body)) } : options.headers;
        const lookup = createGuardedLookup({
            allowPrivate,
            dnsTimeoutMs: options.dnsTimeoutMs ?? 5_000,
            resolver: options._lookupResolver,
        });

        let resolved = false;
        let totalTimer: NodeJS.Timeout | undefined;
        let req: http.ClientRequest | undefined;
        let resStream: http.IncomingMessage | undefined;

        const detachAbort = () => {
            options.signal?.removeEventListener('abort', onAbort);
        };
        const clearTotalTimer = () => {
            if (totalTimer) {
                clearTimeout(totalTimer);
                totalTimer = undefined;
            }
        };
        const onAbort = () => {
            const err = createAbortError(options.signal);
            req?.destroy(err);
            resStream?.destroy(err);
            clearTotalTimer();
            detachAbort();
            if (!resolved) {
                resolved = true;
                reject(err);
            }
        };
        options.signal?.addEventListener('abort', onAbort, { once: true });

        req = lib.request(url, {
            method: options.method ?? 'GET',
            headers,
            timeout: options.idleTimeoutMs ?? 120_000,
            lookup: lookup as any,
        }, res => {
            resStream = res;
            let exposedStream: Readable = res;
            if (options.maxBytes !== undefined) {
                res.pause();
                let bytes = 0;
                const cap = options.maxBytes;
                let wired = false;
                const limiter = new Readable({
                    read() {
                        if (!wired) {
                            wired = true;
                            res.on('data', (chunk: Buffer) => {
                                bytes += chunk.length;
                                if (bytes > cap) {
                                    const err = new FetchTooLargeError('Response too large.');
                                    req?.destroy(err);
                                    res.destroy(err);
                                    limiter.destroy(err);
                                    return;
                                }
                                if (!limiter.push(chunk)) res.pause();
                            });
                            res.on('end', () => limiter.push(null));
                            res.on('error', err => limiter.destroy(err));
                        }
                        res.resume();
                    },
                    destroy(err, cb) {
                        req?.destroy();
                        res.destroy();
                        cb(err);
                    },
                });
                exposedStream = limiter;
            }
            const finishStreamCleanup = () => {
                clearTotalTimer();
                detachAbort();
            };
            exposedStream.once('end', finishStreamCleanup);
            exposedStream.once('close', finishStreamCleanup);
            exposedStream.once('error', finishStreamCleanup);

            if (!resolved) {
                resolved = true;
                resolve({
                    status: res.statusCode || 0,
                    headers: res.headers,
                    stream: exposedStream,
                    abort: () => {
                        clearTotalTimer();
                        detachAbort();
                        req?.destroy();
                        res.destroy();
                        exposedStream.destroy();
                    },
                });
            }
        });

        if (options.totalTimeoutMs !== undefined) {
            totalTimer = setTimeout(() => {
                const err = new FetchTimeoutError('Request exceeded total wall-clock timeout.');
                req?.destroy(err);
                resStream?.destroy(err);
                detachAbort();
                if (!resolved) {
                    resolved = true;
                    reject(err);
                }
            }, Math.max(50, options.totalTimeoutMs));
        }

        req.on('timeout', () => {
            const err = new FetchTimeoutError('The server stopped answering.');
            req?.destroy(err);
        });
        req.on('error', err => {
            clearTotalTimer();
            detachAbort();
            if (!resolved) {
                resolved = true;
                reject(err);
            }
        });
        req.end(options.body);
    });
