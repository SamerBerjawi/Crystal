/**
 * Redacts credentials, tokens, keys, cookies, and internal network details from log lines and client-facing error messages.
 */

const SENSITIVE_PATTERNS: [RegExp, string][] = [
    [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, '[REDACTED_PRIVATE_KEY]'],
    [/\b(Bearer|Basic)\s+[A-Za-z0-9\-._~+/]+=*/gi, '$1 [REDACTED]'],
    [/\bcry_[A-Za-z0-9_-]{8,}\b/g, 'cry_[REDACTED]'],
    [/\beyJ[A-Za-z0-9_-]{4,}\.eyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\b/g, '[REDACTED_JWT]'],
    [/([?&](?:api_?key|apikey|token|access_token|secret|password|cookies?)=)[^&\s]+/gi, '$1[REDACTED]'],
    [/((?:authorization|cookie|set-cookie|x-gotify-key|x-api-key|x-twelve-data-key|apikey|api_?key|password)\s*[:=]\s*["']?)[^\s"';,\r\n}]+/gi, '$1[REDACTED]'],
];

export const redactSecrets = (input: unknown): string => {
    const raw = input instanceof Error ? (input.message || input.name) : String(input ?? '');
    let out = raw;
    for (const [pattern, replacement] of SENSITIVE_PATTERNS) {
        out = out.replace(pattern, replacement);
    }
    return out;
};

/**
 * Formats an upstream/internal error safely for client-facing HTTP responses (e.g. 424):
 * strips secrets and internal IPv4/IPv6/port socket details from Node network errors.
 */
export const sanitizeUpstreamErrorMessage = (error: unknown, fallback = 'Upstream request failed.'): string => {
    const raw = redactSecrets(error).trim();
    if (!raw) return fallback;
    if (/\b(?:ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENETUNREACH|ENOTFOUND|EAI_AGAIN|ETIMEDOUT)\b/i.test(raw)) {
        if (/ECONNREFUSED/i.test(raw)) return 'Connection refused by the remote server.';
        if (/ETIMEDOUT/i.test(raw)) return 'The remote server timed out.';
        if (/ENOTFOUND|EAI_AGAIN/i.test(raw)) return 'The remote server host could not be resolved.';
        return 'The remote server could not be reached.';
    }
    // Strip embedded host:port or IP addresses that could reveal internal network topology
    return raw
        .replace(/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b/g, '[redacted-host]')
        .replace(/\[[0-9a-f:]+\](?::\d+)?/gi, '[redacted-host]')
        .slice(0, 300);
};
