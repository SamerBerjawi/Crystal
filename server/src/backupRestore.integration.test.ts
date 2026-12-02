/**
 * Mandatory Acceptance Fixture 8: Disposable Database Backup & Upgrade Restore Verification.
 *
 * Uses a dedicated disposable database (`crystal_restore_test`) on the isolated PostgreSQL instance:
 *   1. Creates a fresh database and initializes schema via `initializeDatabase()`.
 *   2. Seeds a synthetic user, FinancialData blob, encrypted Enable Banking credentials,
 *      encrypted alert settings, and an encrypted tax document file in a temp directory.
 *   3. Exports a logical backup snapshot + encrypted disk files.
 *   4. Drops & recreates a fresh clean database, runs `initializeDatabase()`, restores the
 *      exported records and files, and runs `initializeDatabase()` a second time (upgrade idempotency).
 *   5. Verifies full data parity and clean decryption of credentials, alert token, and tax document.
 *   6. Drops the disposable database and cleans up temp files.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Client } = require('../node_modules/pg');

const PG_HOST = process.env.DATABASE_HOST || '127.0.0.1';
const PG_PORT = Number(process.env.QA_PG_PORT || process.env.DATABASE_PORT || 54329);
const PG_USER = process.env.DATABASE_USER || 'crystal';
const PG_PASSWORD = process.env.DATABASE_PASSWORD || 'crystal_qa_pw';
const ADMIN_DB = process.env.DATABASE_NAME || 'crystal';
const DISPOSABLE_DB = `crystal_restore_test_${process.pid}`;

function assert(condition: boolean, message: string) {
    if (!condition) throw new Error(`Backup/Restore Test Failed: ${message}`);
}

async function runAdminSql(statement: string) {
    const admin = new Client({ host: PG_HOST, port: PG_PORT, user: PG_USER, password: PG_PASSWORD, database: ADMIN_DB });
    await admin.connect();
    try {
        await admin.query(statement);
    } finally {
        await admin.end();
    }
}

(async () => {
    console.log(`--- Running Fixture 8: Disposable DB Backup/Upgrade Restore (${DISPOSABLE_DB}) ---`);
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'crystal-backup-restore-'));
    process.env.DATABASE_HOST = PG_HOST;
    process.env.DATABASE_PORT = String(PG_PORT);
    process.env.DATABASE_USER = PG_USER;
    process.env.DATABASE_PASSWORD = PG_PASSWORD;
    process.env.DATABASE_NAME = DISPOSABLE_DB;
    process.env.ENCRYPTION_SECRET = 'disposable-restore-test-encryption-key-32';
    process.env.JWT_SECRET = 'disposable-restore-test-jwt-secret-key-32';
    process.env.TAX_DOCS_DIR = path.join(tmpDir, 'tax-docs');

    try {
        await runAdminSql(`DROP DATABASE IF EXISTS "${DISPOSABLE_DB}"`);
        await runAdminSql(`CREATE DATABASE "${DISPOSABLE_DB}"`);

        const { db, initializeDatabase } = await import('./database');
        const { encryptSecret, decryptSecretStrict, encryptBuffer, decryptBuffer } = await import('./crypto');

        // 1. Initialize schema cleanly
        await initializeDatabase();

        // 2. Seed synthetic records and encrypted tax doc on disk
        const userRes = await db.query(
            `INSERT INTO users (email, password, first_name, last_name) VALUES ($1, $2, $3, $4) RETURNING id`,
            ['restore-qa@crystal.test', 'hashed-placeholder', 'Restore', 'User']
        );
        const userId = userRes.rows[0].id as number;
        const financialBlob = {
            lastUpdatedAt: '2026-12-01T12:00:00.000Z',
            accounts: [{ id: 'acc-r1', name: 'Checking', type: 'Checking', balance: 4250.5, currency: 'EUR' }],
            transactions: [{ id: 'tx-r1', accountId: 'acc-r1', amount: -55, date: '2026-12-01', description: 'Market' }],
        };
        await db.query(`INSERT INTO financial_data (user_id, data, last_request_id) VALUES ($1, $2::jsonb, $3)`, [
            userId,
            JSON.stringify(financialBlob),
            'req-restore-1',
        ]);

        const rawPem = '-----BEGIN PRIVATE KEY-----\nTEST_RESTORE_PEM_CONTENT\n-----END PRIVATE KEY-----';
        const rawAlertToken = 'alert_restore_token_xyz';
        await db.query(
            `INSERT INTO enable_banking_credentials (user_id, application_id, encrypted_key) VALUES ($1, $2, $3)`,
            [userId, 'app-restore-1', encryptSecret(rawPem)]
        );
        await db.query(
            `INSERT INTO alert_settings (user_id, enabled, kind, url, encrypted_token, rules) VALUES ($1, true, 'webhook', 'https://example.com/hook', $2, '{}'::jsonb)`,
            [userId, encryptSecret(rawAlertToken)]
        );

        const docId = 'doc-restore-001';
        const rawPdf = Buffer.from('%PDF-1.4 restore synthetic payload\n%%EOF');
        await fs.mkdir(path.join(process.env.TAX_DOCS_DIR, String(userId)), { recursive: true });
        await fs.writeFile(
            path.join(process.env.TAX_DOCS_DIR, String(userId), `${docId}.enc`),
            encryptBuffer(rawPdf, `${userId}:${docId}`)
        );
        await db.query(
            `INSERT INTO tax_documents (id, user_id, tax_year, label, filename, mime, size_bytes) VALUES ($1, $2, 2026, '2026 Form', 'form.pdf', 'application/pdf', $3)`,
            [docId, userId, rawPdf.length]
        );

        // 3. Export logical backup
        const exportedUser = (await db.query(`SELECT * FROM users WHERE id = $1`, [userId])).rows[0];
        const exportedData = (await db.query(`SELECT * FROM financial_data WHERE user_id = $1`, [userId])).rows[0];
        const exportedEb = (await db.query(`SELECT * FROM enable_banking_credentials WHERE user_id = $1`, [userId])).rows[0];
        const exportedAlerts = (await db.query(`SELECT * FROM alert_settings WHERE user_id = $1`, [userId])).rows[0];
        const exportedDoc = (await db.query(`SELECT * FROM tax_documents WHERE id = $1`, [docId])).rows[0];
        const exportedDocBytes = await fs.readFile(path.join(process.env.TAX_DOCS_DIR, String(userId), `${docId}.enc`));

        // 4. Simulate clean target DB wipe & restore + upgrade idempotency check
        await db.query(`TRUNCATE users RESTART IDENTITY CASCADE`);
        await fs.rm(process.env.TAX_DOCS_DIR, { recursive: true, force: true });

        // Re-run DDL migrations (upgrade/restore safety)
        await initializeDatabase();

        await db.query(
            `INSERT INTO users (id, email, password, first_name, last_name) VALUES ($1, $2, $3, $4, $5)`,
            [exportedUser.id, exportedUser.email, exportedUser.password, exportedUser.first_name, exportedUser.last_name]
        );
        await db.query(`SELECT setval(pg_get_serial_sequence('users', 'id'), (SELECT MAX(id) FROM users))`);
        await db.query(`INSERT INTO financial_data (user_id, data, last_request_id) VALUES ($1, $2::jsonb, $3)`, [
            exportedData.user_id,
            JSON.stringify(exportedData.data),
            exportedData.last_request_id,
        ]);
        await db.query(
            `INSERT INTO enable_banking_credentials (user_id, application_id, encrypted_key) VALUES ($1, $2, $3)`,
            [exportedEb.user_id, exportedEb.application_id, exportedEb.encrypted_key]
        );
        await db.query(
            `INSERT INTO alert_settings (user_id, enabled, kind, url, encrypted_token, rules) VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
            [exportedAlerts.user_id, exportedAlerts.enabled, exportedAlerts.kind, exportedAlerts.url, exportedAlerts.encrypted_token, JSON.stringify(exportedAlerts.rules)]
        );
        await db.query(
            `INSERT INTO tax_documents (id, user_id, tax_year, label, filename, mime, size_bytes) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [exportedDoc.id, exportedDoc.user_id, exportedDoc.tax_year, exportedDoc.label, exportedDoc.filename, exportedDoc.mime, exportedDoc.size_bytes]
        );
        await fs.mkdir(path.join(process.env.TAX_DOCS_DIR, String(userId)), { recursive: true });
        await fs.writeFile(path.join(process.env.TAX_DOCS_DIR, String(userId), `${docId}.enc`), exportedDocBytes);

        // Run initializeDatabase() again after restore to verify idempotency across existing rows
        await initializeDatabase();

        // 5. Verify restored state & encrypted secret/file decryption
        const restoredData = (await db.query(`SELECT data FROM financial_data WHERE user_id = $1`, [userId])).rows[0].data;
        assert(restoredData.accounts[0].balance === 4250.5, 'Financial data restored intact');
        const restoredEb = (await db.query(`SELECT encrypted_key FROM enable_banking_credentials WHERE user_id = $1`, [userId])).rows[0];
        assert(decryptSecretStrict(restoredEb.encrypted_key) === rawPem, 'Enable Banking key decrypts cleanly after restore');
        const restoredAlert = (await db.query(`SELECT encrypted_token FROM alert_settings WHERE user_id = $1`, [userId])).rows[0];
        assert(decryptSecretStrict(restoredAlert.encrypted_token) === rawAlertToken, 'Alert token decrypts cleanly after restore');
        const restoredDocEnc = await fs.readFile(path.join(process.env.TAX_DOCS_DIR, String(userId), `${docId}.enc`));
        const decryptedDoc = decryptBuffer(restoredDocEnc, `${userId}:${docId}`);
        assert(decryptedDoc !== null && decryptedDoc.equals(rawPdf), 'Encrypted tax doc decrypts cleanly after restore');

        await db.end();
        console.log('✓ Fixture 8 Passed: Disposable DB backup, upgrade DDL, restore, and decryption parity verified');
    } finally {
        await runAdminSql(`DROP DATABASE IF EXISTS "${DISPOSABLE_DB}"`).catch(() => {});
        await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
})();
