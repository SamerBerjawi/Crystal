import { Request as ExpressRequest, Response as ExpressResponse, NextFunction } from 'express';
import { isOpenWhileLocked } from './lockRules';
import jwt from 'jsonwebtoken';
import { db } from './database';
import { AUTH_COOKIE_NAME, JWT_SECRET } from './authConfig';

export interface AuthRequest extends ExpressRequest {
    user?: { id: number; email: string; sessionId: string; isLocked?: boolean };
    body: any;
    headers: {
        authorization?: string;
        cookie?: string;
        [key: string]: string | string[] | undefined;
    };
}

type SessionTokenPayload = {
    id: number;
    email: string;
    sid: string;
    exp?: number;
};

const parseCookies = (cookieHeader?: string) => {
    const values: Record<string, string> = {};
    if (!cookieHeader) return values;

    cookieHeader.split(';').forEach(part => {
        const [rawName, ...rawValue] = part.trim().split('=');
        if (!rawName) return;
        const joined = rawValue.join('=') || '';
        try {
            values[rawName] = decodeURIComponent(joined);
        } catch {
            values[rawName] = joined;
        }
    });

    return values;
};

export const extractToken = (req: Pick<AuthRequest, 'headers'>) => {
    const authHeader = req.headers['authorization'];
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
        return authHeader.slice(7).trim() || undefined;
    }

    const cookies = parseCookies(req.headers.cookie);
    return cookies[AUTH_COOKIE_NAME];
};

export const authenticateToken = async (req: AuthRequest, res: ExpressResponse, next: NextFunction) => {
    const token = extractToken(req);

    if (token == null) {
        return res.status(401).json({ message: 'Authentication required.' });
    }

    try {
        const payload = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] }) as SessionTokenPayload;
        if (!payload?.sid || !payload?.id || !payload?.email) {
            return res.status(403).json({ message: 'Invalid session token.' });
        }

        const sessionResult = await db.query(
            `SELECT id, locked_at
             FROM user_sessions
             WHERE id = $1
               AND user_id = $2
               AND revoked_at IS NULL
               AND expires_at > NOW()`,
            [payload.sid, payload.id]
        );

        if (sessionResult.rows.length === 0) {
            return res.status(403).json({ message: 'Session expired or revoked.' });
        }

        const isLocked = Boolean(sessionResult.rows[0].locked_at);
        // A locked session keeps its sign-in but can't read or change anything (D-107).
        if (isLocked && !isOpenWhileLocked(req.originalUrl)) {
            return res.status(423).json({ message: 'Crystal is locked.', isLocked: true });
        }

        // last_seen_at is informational: refresh it at most every 5 minutes instead of on every request.
        await db.query(
            `UPDATE user_sessions SET last_seen_at = NOW() WHERE id = $1 AND last_seen_at < NOW() - INTERVAL '5 minutes'`,
            [payload.sid]
        );

        req.user = { id: payload.id, email: payload.email, sessionId: payload.sid, isLocked };
        next();
    } catch {
        return res.status(403).json({ message: 'Invalid session token.' });
    }
};
