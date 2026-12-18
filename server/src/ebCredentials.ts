import { db } from './database';
import { decryptSecretStrict, encryptSecret } from './crypto';

export interface EnableBankingCredentials { applicationId: string; clientCertificate: string }

type Queryable = { query: (text: string, params?: any[]) => Promise<any> };

export const loadCredentials = async (userId: number | string, applicationId?: string, executor: Queryable = db): Promise<EnableBankingCredentials | null> => {
    const cleanAppId = applicationId?.trim();
    const result = cleanAppId
        ? await executor.query(
            `SELECT application_id, encrypted_key FROM enable_banking_credentials
             WHERE user_id = $1
             ORDER BY CASE WHEN application_id = $2 THEN 0 ELSE 1 END, updated_at DESC
             LIMIT 1`,
            [userId, cleanAppId]
          )
        : await executor.query(
            `SELECT application_id, encrypted_key FROM enable_banking_credentials WHERE user_id = $1`,
            [userId]
          );
    const row = result.rows?.[0];
    if (!row) return null;
    return { applicationId: row.application_id, clientCertificate: decryptSecretStrict(row.encrypted_key) };
};

export const saveCredentials = async (userId: number | string, applicationId: string, clientCertificate: string, executor: Queryable = db) => {
    await executor.query(
        `INSERT INTO enable_banking_credentials (user_id, application_id, encrypted_key)
         VALUES ($1, $2, $3)
         ON CONFLICT (user_id) DO UPDATE
         SET application_id = EXCLUDED.application_id, encrypted_key = EXCLUDED.encrypted_key, updated_at = NOW()`,
        [userId, applicationId, encryptSecret(clientCertificate)]
    );
};

export const deleteCredentials = async (userId: number | string) => {
    await db.query(`DELETE FROM enable_banking_credentials WHERE user_id = $1`, [userId]);
};

/**
 * Removes `clientCertificate` from every stored connection and pending connection of the user's blob, in one
 * atomic statement that touches only those two keys. Returns true when something was removed.
 */
export const scrubStoredKeys = async (userId: number | string, executor: Queryable = db): Promise<void> => {
    await executor.query(
        `UPDATE financial_data SET data =
            CASE WHEN jsonb_typeof(data->'enableBankingConnections') = 'array' THEN
                jsonb_set(data, '{enableBankingConnections}',
                    COALESCE((SELECT jsonb_agg(elem - 'clientCertificate' - 'encryptedClientCertificate')
                              FROM jsonb_array_elements(data->'enableBankingConnections') elem), '[]'::jsonb))
            ELSE data END
         WHERE user_id = $1`,
        [userId]
    );
    await executor.query(
        `UPDATE financial_data SET data =
            jsonb_set(data, '{enableBankingPendingConnections}',
                COALESCE((SELECT jsonb_object_agg(t.k, t.v - 'clientCertificate' - 'encryptedClientCertificate')
                          FROM jsonb_each(data->'enableBankingPendingConnections') AS t(k, v)), '{}'::jsonb))
         WHERE user_id = $1 AND jsonb_typeof(data->'enableBankingPendingConnections') = 'object'`,
        [userId]
    );
};

export const stripKeyFromConnection = <T extends Record<string, any>>(connection: T): T => {
    if (!connection || typeof connection !== 'object') return connection;
    const { clientCertificate, encryptedClientCertificate, ...rest } = connection as any;
    return rest as T;
};

export const stripKeysFromBlob = (data: Record<string, any>): { data: Record<string, any>; found: EnableBankingCredentials | null } => {
    let found: EnableBankingCredentials | null = null;
    const noteKey = (c: any) => {
        if (!found && c && typeof c.clientCertificate === 'string' && c.clientCertificate.trim() && c.applicationId) {
            found = { applicationId: String(c.applicationId), clientCertificate: c.clientCertificate.trim() };
        }
    };
    const out = { ...data };
    if (Array.isArray(out.enableBankingConnections)) {
        out.enableBankingConnections = out.enableBankingConnections.map((c: any) => { noteKey(c); return stripKeyFromConnection(c); });
    }
    if (out.enableBankingPendingConnections && typeof out.enableBankingPendingConnections === 'object') {
        out.enableBankingPendingConnections = Object.fromEntries(
            Object.entries(out.enableBankingPendingConnections).map(([k, c]: [string, any]) => { noteKey(c); return [k, stripKeyFromConnection(c)]; })
        );
    }
    return { data: out, found };
};

/** The callback URL the user saved in settings, or null. */
export const loadSavedRedirectUrl = async (userId: number | string): Promise<string | null> => {
    const result = await db.query(`SELECT redirect_url FROM enable_banking_settings WHERE user_id = $1`, [userId]);
    return result.rows?.[0]?.redirect_url || null;
};

/** Saves the callback URL, or clears it when `redirectUrl` is null. */
export const saveRedirectUrl = async (userId: number | string, redirectUrl: string | null): Promise<void> => {
    await db.query(
        `INSERT INTO enable_banking_settings (user_id, redirect_url) VALUES ($1, $2)
         ON CONFLICT (user_id) DO UPDATE SET redirect_url = EXCLUDED.redirect_url, updated_at = NOW()`,
        [userId, redirectUrl]
    );
};
