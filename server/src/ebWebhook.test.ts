import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { isAllowedEnableBankingCertUrl, isConsentRevokedEvent, verifyEnableBankingWebhookJwt } from './ebWebhook';

async function run() {
  let passed = 0;
  const check = async (name: string, fn: () => void | Promise<void>) => {
    await fn();
    passed += 1;
    console.log(`✓ ${name}`);
  };

  await check('isAllowedEnableBankingCertUrl only permits HTTPS enablebanking.com hosts', () => {
    assert.equal(isAllowedEnableBankingCertUrl('https://enablebanking.com/certs/webhook.pem'), true);
    assert.equal(isAllowedEnableBankingCertUrl('https://api.enablebanking.com/jwks.pem'), true);
    assert.equal(isAllowedEnableBankingCertUrl('http://enablebanking.com/certs/webhook.pem'), false);
    assert.equal(isAllowedEnableBankingCertUrl('https://evil-enablebanking.com/cert.pem'), false);
    assert.equal(isAllowedEnableBankingCertUrl('https://enablebanking.com.evil.test/cert.pem'), false);
    assert.equal(isAllowedEnableBankingCertUrl('https://enablebanking.com:8443/cert.pem'), false);
    assert.equal(isAllowedEnableBankingCertUrl('https://user@enablebanking.com/cert.pem'), false);
  });

  await check('isConsentRevokedEvent identifies revocation/expiry events', () => {
    assert.equal(isConsentRevokedEvent({ status: 'REVOKED' }), true);
    assert.equal(isConsentRevokedEvent({ event: 'SESSION_EXPIRED' }), true);
    assert.equal(isConsentRevokedEvent({ status: 'CANCELLED' }), true);
    assert.equal(isConsentRevokedEvent({ status: 'AUTHORIZED' }), false);
    assert.equal(isConsentRevokedEvent(undefined), false);
  });

  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  await check('verifyEnableBankingWebhookJwt accepts valid RS256 token with allowed x5u', async () => {
    const token = jwt.sign(
      { session_id: 'sess-123', iss: 'enablebanking.com' },
      privateKey,
      { algorithm: 'RS256', expiresIn: '5m', header: { alg: 'RS256', x5u: 'https://enablebanking.com/certs/test.pem' } },
    );
    const verified = await verifyEnableBankingWebhookJwt(`Bearer ${token}`, async () => publicKey);
    assert.equal(verified.payload.session_id, 'sess-123');
  });

  await check('verifyEnableBankingWebhookJwt rejects disallowed x5u and missing header', async () => {
    const badToken = jwt.sign(
      { session_id: 'sess-123' },
      privateKey,
      { algorithm: 'RS256', expiresIn: '5m', header: { alg: 'RS256', x5u: 'https://attacker.example/cert.pem' } },
    );
    await assert.rejects(() => verifyEnableBankingWebhookJwt(`Bearer ${badToken}`, async () => publicKey));
    await assert.rejects(() => verifyEnableBankingWebhookJwt(undefined, async () => publicKey));
  });

  console.log(`\n${passed} webhook checks passed`);
}

run().catch(err => {
  console.error('✕', err);
  process.exit(1);
});
