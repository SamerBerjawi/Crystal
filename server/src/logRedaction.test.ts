import { redactSecrets, sanitizeUpstreamErrorMessage } from './logRedaction';

function assert(condition: boolean, message: string) {
    if (!condition) throw new Error(`Test Failed: ${message}`);
}

console.log('--- Running Log Redaction Tests ---');

const raw = [
    'Authorization: Bearer super_secret_token_value',
    'Cookie: crystal_session=eyJhbGciOiJIUzI1NiJ9.eyJpZCI6MX0.sigvalue123',
    'Token: cry_0123456789abcdefABCDEF',
    'https://api.twelvedata.com/time_series?symbol=SPY&apikey=td_live_key_999',
    '-----BEGIN PRIVATE KEY-----\nMIIBVQIBADANBgkqhki\n-----END PRIVATE KEY-----',
].join('\n');

const scrubbed = redactSecrets(raw);
assert(!scrubbed.includes('super_secret_token_value'), 'Bearer secret scrubbed');
assert(!scrubbed.includes('eyJhbGciOiJIUzI1NiJ9.eyJpZCI6MX0.sigvalue123'), 'JWT scrubbed');
assert(!scrubbed.includes('cry_0123456789abcdefABCDEF'), 'Crystal API token scrubbed');
assert(!scrubbed.includes('td_live_key_999'), 'URL apikey scrubbed');
assert(!scrubbed.includes('MIIBVQIBADANBgkqhki'), 'PEM key scrubbed');

const sanitized = sanitizeUpstreamErrorMessage(new Error('connect ECONNREFUSED 172.18.0.4:11434'));
assert(!sanitized.includes('172.18.0.4'), 'Internal IP scrubbed from upstream error');
assert(sanitized.includes('Connection refused'), 'Friendly message kept');

console.log('✓ log redaction and upstream error sanitization passed');
