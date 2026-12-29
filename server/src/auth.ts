import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { db } from './database';
import { authenticateToken, extractToken, AuthRequest } from './middleware';
import { buildInitialsAvatar } from './avatar';
import { validateEmail, validateName, validatePassword } from './validation';
import { isRegistrationEnabled, clearAuthCookie, buildSessionExpiry, issueSessionId, JWT_SECRET, PASSWORD_HASH_ROUNDS, setAuthCookie } from './authConfig';
import { createRateLimiter } from './rateLimit';
import { loadCredentials, saveCredentials, scrubStoredKeys, stripKeysFromBlob } from './ebCredentials';
import { clearUserCountCache } from './assistant';
import { redactSecrets } from './logRedaction';

const router = express.Router();

const normalizedEmailOf = (req: { body?: any }) =>
    typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : 'unknown';

// 1) The same client guessing at the same account.
const loginAttemptLimiter = createRateLimiter({
    namespace: 'login',
    windowMs: 15 * 60 * 1000,
    maxAttempts: 5,
    blockMs: 15 * 60 * 1000,
    message: 'Too many sign-in attempts. Please wait 15 minutes and try again.',
    key: req => `${req.ip}:${normalizedEmailOf(req)}`,
});

// 2) Any number of clients (or spoofed addresses) guessing at one account. Independent of the client IP,
//    so rotating X-Forwarded-For does not help. Trade-off: someone can briefly lock a known email out.
const loginAccountLimiter = createRateLimiter({
    namespace: 'login-account',
    windowMs: 15 * 60 * 1000,
    maxAttempts: 10,
    blockMs: 15 * 60 * 1000,
    message: 'Too many sign-in attempts for this account. Please wait 15 minutes and try again.',
    key: req => normalizedEmailOf(req),
});

// 3) One client spraying many accounts.
const loginClientLimiter = createRateLimiter({
    namespace: 'login-client',
    windowMs: 15 * 60 * 1000,
    maxAttempts: 100,
    blockMs: 15 * 60 * 1000,
    message: 'Too many sign-in attempts. Please wait 15 minutes and try again.',
    key: req => `${req.ip}`,
});

// 4) Registration rate limiter so anonymous clients cannot spam expensive bcrypt hashes.
const registerRateLimiter = createRateLimiter({
    namespace: 'register',
    windowMs: 15 * 60 * 1000,
    maxAttempts: Number(process.env.RATE_LIMIT_REGISTER_MAX || 10),
    blockMs: 15 * 60 * 1000,
    message: 'Too many registration attempts. Please wait 15 minutes and try again.',
    key: req => `${req.ip}`,
});

const loginRateLimiters = [loginClientLimiter, loginAccountLimiter, loginAttemptLimiter];

function describeDevice(userAgent?: string | null): string {
    const ua = (userAgent || '').trim();
    if (!ua) return 'Signed-in session';
    const browser = /Edg\//i.test(ua)
        ? 'Edge'
        : /OPR\/|Opera/i.test(ua)
            ? 'Opera'
            : /Firefox\//i.test(ua)
                ? 'Firefox'
                : /Chrome\//i.test(ua) && !/Chromium/i.test(ua)
                    ? 'Chrome'
                    : /Safari\//i.test(ua) && !/Chrome\//i.test(ua)
                        ? 'Safari'
                        : 'Browser';
    const os = /iPhone|iPad|iPod/i.test(ua)
        ? 'iOS'
        : /Android/i.test(ua)
            ? 'Android'
            : /Mac OS X|Macintosh/i.test(ua)
                ? 'macOS'
                : /Windows/i.test(ua)
                    ? 'Windows'
                    : /Linux/i.test(ua)
                        ? 'Linux'
                        : 'device';
    return `${browser} on ${os}`;
}

async function performLogin(userId: number, email: string, userAgent?: string | null) {
    const dataSql = `SELECT data FROM financial_data WHERE user_id = $1`;
    const dataResult = await db.query(dataSql, [userId]);

    const lastLogin = new Date().toISOString();
    const userUpdateRes = await db.query(`UPDATE users SET last_login = $1 WHERE id = $2 RETURNING *`, [lastLogin, userId]);
    const user = userUpdateRes.rows[0];
    const sessionId = issueSessionId();
    const sessionExpiresAt = buildSessionExpiry();
    const cleanAgent = typeof userAgent === 'string' && userAgent.trim() ? userAgent.trim().slice(0, 512) : null;
    await db.query(
        `INSERT INTO user_sessions (id, user_id, expires_at, user_agent) VALUES ($1, $2, $3, $4)`,
        [sessionId, user.id, sessionExpiresAt.toISOString(), cleanAgent]
    );

    const token = jwt.sign({ id: user.id, email: user.email, sid: sessionId }, JWT_SECRET, {
        expiresIn: Math.floor((sessionExpiresAt.getTime() - Date.now()) / 1000),
    });

    const mappedUser = {
        id: user.id,
        firstName: user.first_name,
        lastName: user.last_name,
        email: user.email,
        profilePictureUrl: user.profile_picture_url,
        phone: user.phone,
        address: user.address,
        defaultCity: user.default_city,
        role: user.role,
        is2FAEnabled: user.is_2fa_enabled,
        status: user.status,
        lastLogin: lastLogin
    };

    let financialData = dataResult.rows[0] ? dataResult.rows[0].data : {};
    if (financialData && JSON.stringify(financialData).includes('"clientCertificate"')) {
        const { data: scrubbed, found } = stripKeysFromBlob(financialData);
        if (found && !(await loadCredentials(user.id))) {
            await saveCredentials(user.id, found.applicationId, found.clientCertificate);
        }
        await scrubStoredKeys(user.id);
        financialData = scrubbed;
    }
    return { token, sessionExpiresAt, user: mappedUser, financialData };
}

const DUMMY_PASSWORD_HASH = bcrypt.hashSync('crystal-timing-equaliser', PASSWORD_HASH_ROUNDS);

router.post('/register', registerRateLimiter, async (req, res) => {
    if (!isRegistrationEnabled()) {
        return res.status(403).json({ message: 'Registration is disabled on this server. Ask the administrator for an account.' });
    }
    const { firstName, lastName, email, password } = req.body || {};
    if (!firstName || !lastName || !email || !password) {
        return res.status(400).json({ message: 'All fields are required' });
    }
    const invalid = validateName('First name', firstName) || validateName('Last name', lastName)
        || validateEmail(email) || validatePassword(password);
    if (invalid) return res.status(400).json({ message: invalid });

    let client: any;
    try {
        client = await db.connect();
        await client.query('BEGIN');

        const userExistsResult = await client.query('SELECT id FROM users WHERE email = $1', [email.trim().toLowerCase()]);
        if (userExistsResult.rows.length > 0) {
            await client.query('ROLLBACK');
            return res.status(409).json({ message: 'Email already in use.' });
        }

        const hashedPassword = await bcrypt.hash(password, PASSWORD_HASH_ROUNDS);
        const profilePic = buildInitialsAvatar(firstName, lastName, email.trim().toLowerCase());

        const userSql = `INSERT INTO users (first_name, last_name, email, password, profile_picture_url, last_login) VALUES ($1, $2, $3, $4, $5, NOW()) RETURNING id, email`;
        const userResult = await client.query(userSql, [firstName.trim(), lastName.trim(), email.trim().toLowerCase(), hashedPassword, profilePic]);
        const newUser = userResult.rows[0];

        const dataSql = `INSERT INTO financial_data (user_id, data) VALUES ($1, $2)`;
        await client.query(dataSql, [newUser.id, '{}']);

        await client.query('COMMIT');
        clearUserCountCache();

        const loginData = await performLogin(newUser.id, newUser.email, req.get('user-agent'));
        setAuthCookie(res, loginData.token, loginData.sessionExpiresAt);
        res.status(201).json({ user: loginData.user, financialData: loginData.financialData });
    } catch (err) {
        try {
            await client?.query('ROLLBACK');
        } catch (rollbackErr) {
            console.error('Error during rollback:', rollbackErr);
        }
        console.error('Error during registration:', err);
        res.status(500).json({ message: 'Failed to register user.' });
    } finally {
        client?.release();
    }
});

router.post('/login', ...loginRateLimiters, async (req, res) => {
    const { email, password } = req.body || {};
    if (!email || !password || typeof email !== 'string' || typeof password !== 'string') {
        return res.status(400).json({ message: 'Email and password are required' });
    }

    try {
        const normalizedEmail = email.trim().toLowerCase();
        const userSql = `SELECT id, email, password FROM users WHERE email = $1`;
        const userResult = await db.query(userSql, [normalizedEmail]);
        const user = userResult.rows[0];

        // Always run one bcrypt comparison so an unknown email costs the same as a wrong password (no timing oracle).
        const passwordMatches = await bcrypt.compare(password, user ? user.password : DUMMY_PASSWORD_HASH);
        if (!user || !passwordMatches) {
            return res.status(401).json({ message: 'Invalid credentials' });
        }

        const loginData = await performLogin(user.id, user.email, req.get('user-agent'));
        setAuthCookie(res, loginData.token, loginData.sessionExpiresAt);
        res.json({ user: loginData.user, financialData: loginData.financialData });
    } catch (err) {
        console.error('Error during login:', err);
        res.status(500).json({ message: 'Server error during login.' });
    }
});

router.post('/logout', async (req, res) => {
    try {
        const token = extractToken(req);
        if (token) {
            const payload = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] }) as { sid?: string };
            if (payload?.sid) {
                await db.query(`UPDATE user_sessions SET revoked_at = NOW() WHERE id = $1`, [payload.sid]);
            }
        }
    } catch (err) {
        console.error('Error during logout:', redactSecrets(err));
    } finally {
        clearAuthCookie(res);
        res.json({ message: 'Signed out successfully.' });
    }
});

router.get('/me', authenticateToken, async (req: AuthRequest, res) => {
    const userId = req.user?.id;
    // Minimize PII while a session is PIN-locked (D-107): return only display identity needed for the lock screen.
    const sql = req.user?.isLocked
        ? `SELECT id,
                  first_name as "firstName",
                  last_name as "lastName",
                  profile_picture_url as "profilePictureUrl",
                  TRUE as "isLocked"
           FROM users WHERE id = $1`
        : `SELECT id,
                  email,
                  first_name as "firstName",
                  last_name as "lastName",
                  profile_picture_url as "profilePictureUrl",
                  phone,
                  address,
                  default_city as "defaultCity",
                  role,
                  is_2fa_enabled as "is2FAEnabled",
                  status,
                  last_login as "lastLogin"
           FROM users WHERE id = $1`;

    try {
        const result = await db.query(sql, [userId]);
        const user = result.rows[0];
        if (!user) {
            return res.status(404).json({ message: 'User not found' });
        }
        res.json(user);
    } catch (err) {
        console.error(redactSecrets(err));
        res.status(500).json({ message: 'Failed to fetch user profile.' });
    }
});

router.get('/sessions', authenticateToken, async (req: AuthRequest, res) => {
    const userId = req.user?.id;
    const currentSessionId = req.user?.sessionId;
    try {
        const result = await db.query(
            `SELECT id,
                    created_at AS "createdAt",
                    last_seen_at AS "lastSeenAt",
                    expires_at AS "expiresAt",
                    locked_at IS NOT NULL AS "isLocked",
                    user_agent AS "userAgent"
             FROM user_sessions
             WHERE user_id = $1
               AND revoked_at IS NULL
               AND expires_at > NOW()
             ORDER BY last_seen_at DESC`,
            [userId]
        );
        const sessions = result.rows.map((row: any) => ({
            id: row.id,
            createdAt: row.createdAt,
            lastSeenAt: row.lastSeenAt,
            expiresAt: row.expiresAt,
            isLocked: row.isLocked,
            device: describeDevice(row.userAgent),
            isCurrent: row.id === currentSessionId,
        }));
        res.json({ sessions });
    } catch (err) {
        console.error('Failed to list sessions:', err);
        res.status(500).json({ message: 'Failed to list active sessions.' });
    }
});

router.delete('/sessions/:id', authenticateToken, async (req: AuthRequest, res) => {
    const userId = req.user?.id;
    const currentSessionId = req.user?.sessionId;
    const targetId = String(req.params.id || '').trim();
    if (!targetId) {
        return res.status(400).json({ message: 'Session ID is required.' });
    }
    if (targetId === currentSessionId) {
        return res.status(400).json({ message: 'Use Sign out to end your current session.' });
    }
    try {
        const result = await db.query(
            `UPDATE user_sessions
             SET revoked_at = NOW()
             WHERE user_id = $1
               AND id = $2
               AND revoked_at IS NULL`,
            [userId, targetId]
        );
        if ((result.rowCount ?? 0) === 0) {
            return res.status(404).json({ message: 'Session not found.' });
        }
        res.json({ message: 'Session signed out.' });
    } catch (err) {
        console.error('Failed to revoke session:', err);
        res.status(500).json({ message: 'Failed to sign out session.' });
    }
});

router.post('/sessions/revoke-others', authenticateToken, async (req: AuthRequest, res) => {
    const userId = req.user?.id;
    const currentSessionId = req.user?.sessionId;
    try {
        const result = await db.query(
            `UPDATE user_sessions
             SET revoked_at = NOW()
             WHERE user_id = $1
               AND id <> $2
               AND revoked_at IS NULL`,
            [userId, currentSessionId]
        );
        res.json({ revokedCount: result.rowCount ?? 0, message: 'Signed out of all other sessions.' });
    } catch (err) {
        console.error('Failed to revoke other sessions:', err);
        res.status(500).json({ message: 'Failed to revoke other sessions.' });
    }
});

export default router;
