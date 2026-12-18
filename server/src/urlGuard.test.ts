import http from 'http';
import type { AddressInfo } from 'net';
import {
    FetchTimeoutError,
    FetchTooLargeError,
    UrlBlockedError,
    hasSensitiveHeaders,
    isPrivateIp,
    parsePublicHttpUrl,
    resolveRedirectHeaders,
    safeFetchText,
    safeRequestStream,
    stripSensitiveHeaders,
} from './urlGuard';

function assert(condition: boolean, message: string) {
    if (!condition) throw new Error(`Test Failed: ${message}`);
}

const run = async (name: string, fn: () => Promise<void> | void) => {
    try {
        await fn();
        console.log(`✓ ${name}`);
    } catch (e: any) {
        process.exitCode = 1;
        console.error(`✕ ${name}:`, e?.message || e);
    }
};

(async () => {
    console.log('--- Running URL Guard & SEC-001 Redirect/Resource Limit Tests ---');

    await run('trailing dot FQDNs, metadata IPs, TEST-NET, and special IPv6 ranges are blocked', () => {
        for (const badUrl of [
            'http://localhost./api',
            'http://nas.local./',
            'http://printer.lan./',
            'http://169.254.169.254/latest/meta-data/',
            'http://[fd00:ec2::254]/latest/meta-data/',
            'http://metadata.google.internal/computeMetadata/v1/',
            'http://192.0.2.10/',
            'http://198.51.100.42/',
            'http://203.0.113.9/',
            'http://[::127.0.0.1]/',
            'http://[::ffff:0:7f00:1]/',
            'http://[2001:0:4136:e378:8000:63bf:3fff:fdd2]/',
        ]) {
            let blocked = false;
            try { parsePublicHttpUrl(badUrl, false); } catch (e) { blocked = e instanceof UrlBlockedError; }
            assert(blocked, `Expected ${badUrl} to be blocked`);
        }
        // Even with allowPrivate=true, cloud metadata hosts/IPs stay blocked
        for (const meta of [
            'http://169.254.169.254/latest/meta-data/',
            'http://[fd00:ec2::254]/',
            'http://metadata.google.internal/',
        ]) {
            let blocked = false;
            try { parsePublicHttpUrl(meta, true); } catch (e) { blocked = e instanceof UrlBlockedError; }
            assert(blocked, `Expected metadata URL ${meta} to stay blocked even with allowPrivate=true`);
        }
        assert(isPrivateIp('::ffff:0:7f00:1') === true, 'IPv4-translated loopback blocked');
        assert(isPrivateIp('::127.0.0.1') === true, 'IPv4-compatible loopback blocked');
        assert(isPrivateIp('198.51.100.1') === true, 'TEST-NET-2 blocked');
        assert(isPrivateIp('93.184.216.34') === false, 'Public IPv4 allowed');
    });

    await run('sensitive header stripping and HTTPS->HTTP detection helpers', () => {
        const cleaned = stripSensitiveHeaders({
            Authorization: 'Bearer secret-jwt',
            Cookie: 'session=abc',
            'X-Api-Key': 'key-123',
            'X-Gotify-Key': 'g-123',
            'Accept-Language': 'en-US',
        });
        assert(Object.keys(cleaned).join(',') === 'Accept-Language', 'Only non-sensitive headers survive');
        assert(hasSensitiveHeaders({ authorization: 'Bearer x' }) === true, 'Detects case-insensitive auth');
        assert(hasSensitiveHeaders({ 'Accept-Language': 'en' }) === false, 'Non-sensitive headers are safe');

        let downgraded = false;
        try {
            resolveRedirectHeaders(
                new URL('https://bank.example/a'),
                new URL('http://bank.example/b'),
                { Authorization: 'Bearer secret' },
            );
        } catch (err) {
            downgraded = err instanceof UrlBlockedError;
        }
        assert(downgraded, 'HTTPS->HTTP downgrade with credentials must be blocked');
    });

    await run('cross-origin redirect strips Authorization, Cookie, and API keys while preserving benign headers', async () => {
        const targetHeadersSeen: http.IncomingHttpHeaders[] = [];
        const targetServer = http.createServer((req, res) => {
            targetHeadersSeen.push(req.headers);
            res.writeHead(200, { 'Content-Type': 'text/plain' });
            res.end('ok-from-target');
        });
        const redirector = http.createServer((_req, res) => {
            const targetPort = (targetServer.address() as AddressInfo).port;
            res.writeHead(302, { Location: `http://127.0.0.1:${targetPort}/landing` });
            res.end();
        });

        await new Promise<void>(resolve => targetServer.listen(0, '127.0.0.1', resolve));
        await new Promise<void>(resolve => redirector.listen(0, '127.0.0.1', resolve));
        try {
            const redirPort = (redirector.address() as AddressInfo).port;
            const res = await safeFetchText(`http://127.0.0.1:${redirPort}/start`, {
                allowPrivate: true,
                headers: {
                    Authorization: 'Bearer top-secret-token',
                    Cookie: 'sid=secret-cookie',
                    'X-Api-Key': 'secret-key',
                    'Accept-Language': 'en-GB',
                },
            });
            assert(res.status === 200 && res.body === 'ok-from-target', 'Redirect completed');
            assert(targetHeadersSeen.length === 1, 'Target hit once');
            assert(targetHeadersSeen[0].authorization === undefined, 'Authorization stripped across origin');
            assert(targetHeadersSeen[0].cookie === undefined, 'Cookie stripped across origin');
            assert(targetHeadersSeen[0]['x-api-key'] === undefined, 'X-Api-Key stripped across origin');
            assert(targetHeadersSeen[0]['accept-language'] === 'en-GB', 'Accept-Language preserved');
        } finally {
            targetServer.closeAllConnections?.();
            redirector.closeAllConnections?.();
            targetServer.close();
            redirector.close();
        }
    });

    await run('slow trickle server is aborted by hard wall-clock totalTimeoutMs', async () => {
        const timers: NodeJS.Timeout[] = [];
        const slowServer = http.createServer((_req, res) => {
            res.writeHead(200, { 'Content-Type': 'text/plain' });
            res.write('start');
            // Trickle 1 byte every 80ms (faster than socket idle timeout if idle > 100ms, yet exceeds totalTimeoutMs 250ms).
            const interval = setInterval(() => {
                if (!res.writableEnded) res.write('x');
            }, 80);
            timers.push(interval);
            res.on('close', () => clearInterval(interval));
        });
        await new Promise<void>(resolve => slowServer.listen(0, '127.0.0.1', resolve));
        try {
            const port = (slowServer.address() as AddressInfo).port;
            let caught: unknown;
            try {
                await safeFetchText(`http://127.0.0.1:${port}/trickle`, {
                    allowPrivate: true,
                    timeoutMs: 1000,
                    totalTimeoutMs: 250,
                });
            } catch (err) {
                caught = err;
            }
            assert(caught instanceof FetchTimeoutError, `Expected FetchTimeoutError, got ${caught}`);
        } finally {
            timers.forEach(clearInterval);
            slowServer.closeAllConnections?.();
            slowServer.close();
        }
    });

    await run('stalled DNS lookup is aborted by dnsTimeoutMs and DNS rebinding to private IP is refused', async () => {
        // 1. Stalled DNS
        let caughtDns: unknown;
        try {
            await safeFetchText('http://stalled.example.test/', {
                dnsTimeoutMs: 120,
                totalTimeoutMs: 500,
                _lookupResolver: () => new Promise(() => { /* never resolves */ }),
            });
        } catch (err) {
            caughtDns = err;
        }
        assert(caughtDns instanceof FetchTimeoutError, `Expected FetchTimeoutError on stalled DNS, got ${caughtDns}`);

        // 2. DNS rebinding to 127.0.0.1 even when hostname looks public
        let caughtRebind: unknown;
        try {
            await safeFetchText('http://public-looking.example.test/', {
                allowPrivate: false,
                _lookupResolver: async () => [{ address: '127.0.0.1', family: 4 }],
            });
        } catch (err) {
            caughtRebind = err;
        }
        assert(caughtRebind instanceof UrlBlockedError, `Expected UrlBlockedError on DNS rebinding, got ${caughtRebind}`);
    });

    await run('safeRequestStream enforces pre-header AbortSignal and maxBytes ceiling', async () => {
        let serverReqDestroyed = false;
        const stalledHeaderServer = http.createServer((req, res) => {
            req.on('close', () => { serverReqDestroyed = true; });
            // Never writes response headers until timer well after test
            setTimeout(() => { if (!res.writableEnded) res.end('late'); }, 5000).unref();
        });
        const bigServer = http.createServer((_req, res) => {
            res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
            res.end(Buffer.alloc(4096, 65));
        });
        await new Promise<void>(resolve => stalledHeaderServer.listen(0, '127.0.0.1', resolve));
        await new Promise<void>(resolve => bigServer.listen(0, '127.0.0.1', resolve));
        try {
            const p1 = (stalledHeaderServer.address() as AddressInfo).port;
            const ac = new AbortController();
            setTimeout(() => ac.abort(), 80);
            let abortedErr: any;
            try {
                await safeRequestStream(`http://127.0.0.1:${p1}/wait`, { allowPrivate: true, signal: ac.signal });
            } catch (e) {
                abortedErr = e;
            }
            assert(abortedErr?.name === 'AbortError', `Expected AbortError before headers, got ${abortedErr}`);

            const p2 = (bigServer.address() as AddressInfo).port;
            const upstream = await safeRequestStream(`http://127.0.0.1:${p2}/big`, { allowPrivate: true, maxBytes: 1024 });
            let sizeErr: any;
            await new Promise<void>(resolve => {
                upstream.stream.on('data', () => {});
                upstream.stream.on('error', err => { sizeErr = err; resolve(); });
                upstream.stream.on('end', resolve);
            });
            assert(sizeErr instanceof FetchTooLargeError, `Expected FetchTooLargeError on stream, got ${sizeErr}`);
        } finally {
            stalledHeaderServer.closeAllConnections?.();
            bigServer.closeAllConnections?.();
            stalledHeaderServer.close();
            bigServer.close();
        }
    });
})();
