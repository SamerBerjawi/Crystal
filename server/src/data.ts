
import express from 'express';
import { db } from './database';
import { validateFinancialDataPayload, validateJsonPatchPayload, type JsonPatchOperation } from './schemas';
import { loadCredentials, saveCredentials, scrubStoredKeys, stripKeysFromBlob } from './ebCredentials';
import { AuthRequest } from './middleware';
import {
    DELTA_ELIGIBLE_KEYS,
    MATERIAL_DATA_ARRAY_KEYS,
    MATERIAL_DATA_OBJECT_KEYS,
} from './sliceRegistry';

const router = express.Router();

class PatchError extends Error {
    status: number;
    constructor(status: number, message: string) {
        super(message);
        this.status = status;
    }
}

const jsonDeepEqual = (a: unknown, b: unknown): boolean => {
    if (Object.is(a, b)) return true;
    if (a == null || b == null || typeof a !== typeof b) return false;
    if (typeof a !== 'object') return false;
    if (Array.isArray(a) || Array.isArray(b)) {
        if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
        return a.every((v, i) => jsonDeepEqual(v, b[i]));
    }
    const recA = a as Record<string, unknown>;
    const recB = b as Record<string, unknown>;
    const keysA = Object.keys(recA).filter(k => recA[k] !== undefined);
    const keysB = Object.keys(recB).filter(k => recB[k] !== undefined);
    if (keysA.length !== keysB.length) return false;
    return keysA.every(k => Object.prototype.hasOwnProperty.call(recB, k) && jsonDeepEqual(recA[k], recB[k]));
};

const makeMonotonicTimestamp = (currentUpdatedAt?: string): string => {
    const nowMs = Date.now();
    let targetMs = nowMs;
    if (currentUpdatedAt) {
        const parsed = Date.parse(currentUpdatedAt);
        if (Number.isFinite(parsed) && parsed >= targetMs) {
            targetMs = parsed + 1;
        }
    }
    let candidate = new Date(targetMs).toISOString();
    if (currentUpdatedAt && candidate === currentUpdatedAt) {
        candidate = new Date(targetMs + 1).toISOString();
    }
    return candidate;
};

const applyEntityDelta = (
    stored: unknown,
    delta: { upserts?: Record<string, any>[]; deletedIds?: string[] },
): Record<string, any>[] => {
    const list = Array.isArray(stored) ? stored : [];
    const deletedSet = new Set(Array.isArray(delta.deletedIds) ? delta.deletedIds : []);
    const upserts = Array.isArray(delta.upserts) ? delta.upserts : [];
    const upsertById = new Map<string, Record<string, any>>();
    for (const item of upserts) {
        if (item && typeof item.id === 'string' && item.id.trim()) upsertById.set(item.id, item);
    }

    const appliedIds = new Set<string>();
    const result: Record<string, any>[] = [];
    for (const item of list) {
        if (!item || typeof item.id !== 'string') continue;
        if (deletedSet.has(item.id)) continue;
        const replacement = upsertById.get(item.id);
        if (replacement !== undefined) {
            result.push(replacement);
            appliedIds.add(item.id);
        } else {
            result.push(item);
        }
    }
    for (const item of upsertById.values()) {
        if (!appliedIds.has(item.id) && !deletedSet.has(item.id)) {
            result.push(item);
            appliedIds.add(item.id);
        }
    }
    return result;
};

const applyJsonPatchOperations = (
    doc: Record<string, any>,
    ops: JsonPatchOperation[],
): Record<string, any> => {
    const next: Record<string, any> = { ...doc };
    for (const op of ops) {
        const segments = op.path.split('/').slice(1).map(s => s.replace(/~1/g, '/').replace(/~0/g, '~'));
        if (
            segments.length === 0 ||
            segments.length > 2 ||
            segments.some(s => s === '__proto__' || s === 'constructor' || s === 'prototype')
        ) {
            throw new PatchError(400, `Unsupported JSON Patch path: ${op.path}`);
        }
        const topKey = segments[0];
        if (segments.length === 1) {
            if (op.op === 'test') {
                if (!jsonDeepEqual(next[topKey], op.value)) {
                    throw new PatchError(409, `JSON Patch test failed at ${op.path}.`);
                }
                continue;
            }
            if (op.op === 'remove') delete next[topKey];
            else if (op.op === 'add' || op.op === 'replace') next[topKey] = op.value;
            continue;
        }
        const container = next[topKey];
        const second = segments[1];
        if (Array.isArray(container)) {
            const cloned = [...container];
            if (second === '-') {
                if (op.op !== 'add') throw new PatchError(400, `Cannot ${op.op} at append token '-'`);
                cloned.push(op.value);
                next[topKey] = cloned;
                continue;
            }
            // Prefer explicit entity `.id` match so numeric string IDs are not misread as array indices.
            let idx = cloned.findIndex((item: any) => item && typeof item === 'object' && item.id === second);
            if (idx === -1 && /^\d+$/.test(second)) {
                const numericIdx = Number(second);
                if (numericIdx >= 0 && numericIdx < cloned.length) {
                    idx = numericIdx;
                } else if (op.op === 'add' && numericIdx === cloned.length) {
                    cloned.push(op.value);
                    next[topKey] = cloned;
                    continue;
                }
            }
            if (op.op === 'test') {
                if (idx === -1 || !jsonDeepEqual(cloned[idx], op.value)) {
                    throw new PatchError(409, `JSON Patch test failed at ${op.path}.`);
                }
                continue;
            }
            if (idx >= 0 && idx < cloned.length) {
                if (op.op === 'remove') cloned.splice(idx, 1);
                else if (op.op === 'replace') cloned[idx] = op.value;
                else if (op.op === 'add') cloned.splice(idx, 0, op.value);
            } else if (op.op === 'add') {
                cloned.push(op.value);
            } else {
                throw new PatchError(400, `Target path not found for ${op.op}: ${op.path}`);
            }
            next[topKey] = cloned;
        } else if (container && typeof container === 'object') {
            const cloned = { ...container };
            if (op.op === 'test') {
                if (!jsonDeepEqual(cloned[second], op.value)) {
                    throw new PatchError(409, `JSON Patch test failed at ${op.path}.`);
                }
                continue;
            }
            if (op.op === 'remove') delete cloned[second];
            else if (op.op === 'replace' && !(second in cloned)) {
                throw new PatchError(400, `Target property not found for replace: ${op.path}`);
            } else if (op.op === 'add' || op.op === 'replace') {
                cloned[second] = op.value;
            }
            next[topKey] = cloned;
        } else {
            throw new PatchError(400, `Cannot apply nested patch to non-container '${topKey}'.`);
        }
    }
    return next;
};

// Get all financial data for a user
router.get('/', async (req: AuthRequest, res) => {
    const userId = req.user?.id;
    const sql = `SELECT data FROM financial_data WHERE user_id = $1`;

    try {
        const result = await db.query(sql, [userId]);
        let row = result.rows[0];

        if (!row) {
            const insertSql = `INSERT INTO financial_data (user_id, data) VALUES ($1, '{}'::jsonb) ON CONFLICT (user_id) DO NOTHING`;
            await db.query(insertSql, [userId]);
            const reload = await db.query(sql, [userId]);
            row = reload.rows[0];
            if (!row) return res.json({});
        }
        let data = row.data || {};
        // Blobs written by older versions carry the Enable Banking private key. Move it to the encrypted credential
        // store and scrub it from the blob before it is sent to the browser.
        if (JSON.stringify(data).includes('"clientCertificate"')) {
            const { data: scrubbed, found } = stripKeysFromBlob(data);
            if (found && !(await loadCredentials(userId!))) {
                await saveCredentials(userId!, found.applicationId, found.clientCertificate);
            }
            await scrubStoredKeys(userId!);
            data = scrubbed;
        }
        res.json(data);
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Failed to fetch data' });
    }
});

const payloadHasMaterialData = (data: Record<string, any>) =>
    MATERIAL_DATA_ARRAY_KEYS.some(key => Array.isArray(data[key]) && data[key].length > 0) ||
    MATERIAL_DATA_OBJECT_KEYS.some(key => {
        const value = data[key];
        return value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length > 0;
    }) ||
    Boolean(
        data.preferences &&
        typeof data.preferences === 'object' &&
        data.preferences.dashboardLayouts &&
        typeof data.preferences.dashboardLayouts === 'object' &&
        Object.keys(data.preferences.dashboardLayouts).length > 0
    );

// The same check, evaluated inside PostgreSQL so the stored blob never has to be read into Node.
// Keys are the constants above, never user input.
const STORED_HAS_MATERIAL_DATA_SQL = '(' + [
    ...MATERIAL_DATA_ARRAY_KEYS.map(k => `(CASE WHEN jsonb_typeof(data->'${k}') = 'array' THEN jsonb_array_length(data->'${k}') > 0 ELSE false END)`),
    ...MATERIAL_DATA_OBJECT_KEYS.map(k => `(CASE WHEN jsonb_typeof(data->'${k}') = 'object' THEN data->'${k}' <> '{}'::jsonb ELSE false END)`),
    `(CASE WHEN jsonb_typeof(data->'preferences'->'dashboardLayouts') = 'object' THEN data->'preferences'->'dashboardLayouts' <> '{}'::jsonb ELSE false END)`,
].join(' OR ') + ')';

// Save financial data for a user.
router.post('/', async (req: AuthRequest, res) => {
    const userId = req.user?.id;
    const body = req.body || {};
    const allowEmpty = Boolean(body.allowEmpty);
    const rawRequestId = body.requestId ?? req.headers['x-idempotency-key'];
    const requestId = typeof rawRequestId === 'string' && rawRequestId.trim()
        ? rawRequestId.trim().slice(0, 128)
        : null;

    let client: any;
    try {
        client = await db.connect();
        await client.query('BEGIN');

        // Ensure user row exists so SELECT ... FOR UPDATE always acquires an actual row lock (prevents first-write race).
        await client.query(
            `INSERT INTO financial_data (user_id, data) VALUES ($1, '{}'::jsonb) ON CONFLICT (user_id) DO NOTHING`,
            [userId]
        );
        const existing = await client.query(
            `SELECT data->>'lastUpdatedAt' AS updated_at, last_request_id FROM financial_data WHERE user_id = $1 FOR UPDATE`,
            [userId]
        );
        const currentUpdatedAt = (existing.rows?.[0]?.updated_at as string | null) || undefined;
        const lastRequestId = (existing.rows?.[0]?.last_request_id as string | null) || undefined;

        const isPartial = Boolean(body.partial);
        const incomingDeltas = (body.deltas && typeof body.deltas === 'object' && !Array.isArray(body.deltas))
            ? (body.deltas as Record<string, { upserts?: Record<string, any>[]; deletedIds?: string[] }>)
            : undefined;
        if (isPartial && body.data !== undefined && (!body.data || typeof body.data !== 'object' || Array.isArray(body.data))) {
            await client.query('ROLLBACK');
            return res.status(400).json({ message: 'Partial payload data must be a plain object.' });
        }
        const incomingData = isPartial ? { ...(body.data || {}) } : { ...body };
        delete incomingData.partial;
        delete incomingData.data;
        delete incomingData.deltas;
        delete incomingData.previousUpdatedAt;
        delete incomingData.allowEmpty;
        delete incomingData.requestId;

        // Validate structure before mutating credential tables or writing financial data.
        const validation = validateFinancialDataPayload(
            incomingDeltas !== undefined ? { ...incomingData, deltas: incomingDeltas } : incomingData
        );
        if (!validation.success) {
            await client.query('ROLLBACK');
            return res.status(400).json({ message: validation.error || 'Invalid payload.' });
        }

        // Apply Zod's coerced and validated output back to incomingData.
        if (validation.data) {
            for (const [key, value] of Object.entries(validation.data)) {
                if (key !== 'deltas' && value !== undefined) {
                    incomingData[key] = value;
                }
            }
        }

        // Idempotent retry detection (e.g. client timeout after server commit).
        if (requestId && lastRequestId && requestId === lastRequestId) {
            await client.query('COMMIT');
            return res.json({ message: 'Data saved successfully', lastUpdatedAt: currentUpdatedAt, idempotent: true });
        }

        const previousUpdatedAt = body.previousUpdatedAt as string | null | undefined;
        if (previousUpdatedAt !== undefined && currentUpdatedAt && previousUpdatedAt !== currentUpdatedAt) {
            await client.query('ROLLBACK');
            return res.status(409).json({
                message: 'Data conflict: your local copy is stale. Please refresh and try again.',
                currentUpdatedAt,
            });
        }

        // The signing key never lives in the blob: move it to the encrypted credential store inside the same transaction.
        if (incomingData.enableBankingConnections || incomingData.enableBankingPendingConnections) {
            const { data: scrubbed, found } = stripKeysFromBlob(incomingData);
            Object.assign(incomingData, scrubbed);
            if (found && !(await loadCredentials(userId!, undefined, client))) {
                await saveCredentials(userId!, found.applicationId, found.clientCertificate, client);
            }
        }

        const validatedDeltas = validation.data?.deltas ?? incomingDeltas;
        if (validatedDeltas) {
            const allowedDeltaKeys = new Set<string>(DELTA_ELIGIBLE_KEYS);
            for (const [sliceKey, delta] of Object.entries(validatedDeltas)) {
                if (!allowedDeltaKeys.has(sliceKey) || !delta || typeof delta !== 'object') continue;
                const sliceRes = await client.query(
                    `SELECT data->$2 AS slice FROM financial_data WHERE user_id = $1`,
                    [userId, sliceKey]
                );
                const storedSlice = sliceRes.rows?.[0]?.slice;
                incomingData[sliceKey] = applyEntityDelta(storedSlice, delta);
            }
        }

        if (!isPartial && !allowEmpty && !payloadHasMaterialData(incomingData)) {
            const stored = await client.query(
                `SELECT ${STORED_HAS_MATERIAL_DATA_SQL} AS has_material FROM financial_data WHERE user_id = $1`,
                [userId]
            );
            if (stored.rows?.[0]?.has_material) {
                await client.query('ROLLBACK');
                return res.status(409).json({
                    message: 'Refusing to overwrite existing data with an empty payload.',
                    currentUpdatedAt,
                });
            }
        }

        const requestedUpdatedAt = typeof body.lastUpdatedAt === 'string' && body.lastUpdatedAt.trim()
            ? body.lastUpdatedAt.trim()
            : undefined;
        const nextUpdatedAt = (requestedUpdatedAt && requestedUpdatedAt !== currentUpdatedAt)
            ? requestedUpdatedAt
            : makeMonotonicTimestamp(currentUpdatedAt);
        incomingData.lastUpdatedAt = nextUpdatedAt;

        const conflictUpdateExpr = (!isPartial && allowEmpty)
            ? `EXCLUDED.data`
            : `COALESCE(financial_data.data, '{}'::jsonb) || EXCLUDED.data`;

        await client.query(
            `INSERT INTO financial_data (user_id, data, last_request_id)
             VALUES ($1, $2::jsonb, $3)
             ON CONFLICT (user_id)
             DO UPDATE SET data = ${conflictUpdateExpr}, last_request_id = EXCLUDED.last_request_id`,
            [userId, JSON.stringify(incomingData), requestId]
        );
        await client.query('COMMIT');

        res.json({ message: 'Data saved successfully', lastUpdatedAt: nextUpdatedAt });
    } catch (err) {
        await client?.query('ROLLBACK').catch((rollbackError: unknown) => console.error('Rollback failed:', rollbackError));
        console.error(err);
        res.status(500).json({ message: 'Failed to save data' });
    } finally {
        client?.release();
    }
});

// Apply RFC 6902 JSON Patch operations to the user's financial_data blob.
router.patch('/', async (req: AuthRequest, res) => {
    const userId = req.user?.id;
    const validation = validateJsonPatchPayload(req.body);
    if (!validation.success || !validation.patch) {
        return res.status(400).json({ message: validation.error || 'Invalid JSON Patch payload.' });
    }

    let client: any;
    try {
        client = await db.connect();
        await client.query('BEGIN');

        await client.query(
            `INSERT INTO financial_data (user_id, data) VALUES ($1, '{}'::jsonb) ON CONFLICT (user_id) DO NOTHING`,
            [userId]
        );
        const existing = await client.query(
            `SELECT data FROM financial_data WHERE user_id = $1 FOR UPDATE`,
            [userId]
        );
        const currentData = (existing.rows?.[0]?.data as Record<string, any> | undefined) || {};
        const currentUpdatedAt = (currentData.lastUpdatedAt as string | undefined) || undefined;

        if (validation.previousUpdatedAt !== undefined && currentUpdatedAt && validation.previousUpdatedAt !== currentUpdatedAt) {
            await client.query('ROLLBACK');
            return res.status(409).json({
                message: 'Data conflict: your local copy is stale. Please refresh and try again.',
                currentUpdatedAt,
            });
        }

        let patched = applyJsonPatchOperations(currentData, validation.patch);
        if (patched.enableBankingConnections || patched.enableBankingPendingConnections) {
            const { data: scrubbed, found } = stripKeysFromBlob(patched);
            patched = scrubbed;
            if (found && !(await loadCredentials(userId!, undefined, client))) {
                await saveCredentials(userId!, found.applicationId, found.clientCertificate, client);
            }
        }

        const nextUpdatedAt = makeMonotonicTimestamp(currentUpdatedAt);
        patched.lastUpdatedAt = nextUpdatedAt;

        const postValidation = validateFinancialDataPayload(patched);
        if (!postValidation.success) {
            await client.query('ROLLBACK');
            return res.status(400).json({ message: postValidation.error || 'Patched document failed validation.' });
        }
        if (postValidation.data) {
            for (const [key, value] of Object.entries(postValidation.data)) {
                if (key !== 'deltas' && value !== undefined) {
                    patched[key] = value;
                }
            }
        }

        if (payloadHasMaterialData(currentData) && !payloadHasMaterialData(patched)) {
            await client.query('ROLLBACK');
            return res.status(409).json({
                message: 'Refusing to overwrite existing data with an empty payload.',
                currentUpdatedAt,
            });
        }

        await client.query(
            `INSERT INTO financial_data (user_id, data, last_request_id)
             VALUES ($1, $2::jsonb, NULL)
             ON CONFLICT (user_id) DO UPDATE SET data = EXCLUDED.data, last_request_id = NULL`,
            [userId, JSON.stringify(patched)]
        );
        await client.query('COMMIT');

        res.json({ message: 'Patch applied successfully', lastUpdatedAt: nextUpdatedAt });
    } catch (err) {
        await client?.query('ROLLBACK').catch((rollbackError: unknown) => console.error('Rollback failed:', rollbackError));
        if (err instanceof PatchError) {
            return res.status(err.status).json({ message: err.message });
        }
        console.error(err);
        res.status(500).json({ message: 'Failed to apply patch' });
    } finally {
        client?.release();
    }
});

export default router;
