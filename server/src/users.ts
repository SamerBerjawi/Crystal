import { validatePassword, validateProfileUpdates } from './validation';
import express from 'express';
import bcrypt from 'bcryptjs';
import { db } from './database';
import { authenticateToken, AuthRequest } from './middleware';
import { clearAuthCookie, PASSWORD_HASH_ROUNDS } from './authConfig';
import { createRateLimiter } from './rateLimit';

const router = express.Router();

const passwordChangeRateLimiter = createRateLimiter({
    namespace: 'change-password',
    windowMs: 15 * 60 * 1000,
    maxAttempts: 5,
    blockMs: 15 * 60 * 1000,
    message: 'Too many password change attempts. Please wait 15 minutes and try again.',
    key: req => `${req.ip}:${(req as AuthRequest).user?.id || 'anonymous'}`,
});

// Update current user's profile
router.put('/me', authenticateToken, async (req: AuthRequest, res) => {
    const userId = req.user?.id;
    const { firstName, lastName, profilePictureUrl, phone, address, defaultCity } = req.body || {};

    const validationError = validateProfileUpdates({ firstName, lastName, profilePictureUrl, phone, address, defaultCity });
    if (validationError) {
        return res.status(400).json({ message: validationError });
    }

    const cleanFirstName = typeof firstName === 'string' ? firstName.trim() : null;
    const cleanLastName = typeof lastName === 'string' ? lastName.trim() : null;

    const sql = `
        UPDATE users
        SET
            first_name = COALESCE($1, first_name),
            last_name = COALESCE($2, last_name),
            profile_picture_url = COALESCE($3, profile_picture_url),
            phone = COALESCE($4, phone),
            address = COALESCE($5, address),
            default_city = COALESCE($6, default_city)
        WHERE id = $7`;

    try {
        await db.query(sql, [cleanFirstName, cleanLastName, profilePictureUrl ?? null, phone ?? null, address ?? null, defaultCity ?? null, userId]);
        res.json({ message: 'Profile updated successfully' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Failed to update user profile' });
    }
});

// Change password
router.post('/me/change-password', authenticateToken, passwordChangeRateLimiter, async (req: AuthRequest, res) => {
    const userId = req.user?.id;
    const { currentPassword, newPassword } = req.body || {};

    if (typeof currentPassword !== 'string' || !currentPassword || typeof newPassword !== 'string' || !newPassword) {
        return res.status(400).json({ message: 'All fields are required' });
    }
    const invalidPassword = validatePassword(newPassword);
    if (invalidPassword) return res.status(400).json({ message: invalidPassword });

    try {
        const sql = `SELECT password FROM users WHERE id = $1`;
        const result = await db.query(sql, [userId]);
        const user = result.rows[0];

        if (!user) {
            return res.status(404).json({ message: 'User not found' });
        }

        const passwordIsValid = await bcrypt.compare(currentPassword, user.password);
        if (!passwordIsValid) {
            return res.status(401).json({ message: 'Incorrect current password' });
        }

        const hashedNewPassword = await bcrypt.hash(newPassword, PASSWORD_HASH_ROUNDS);
        // One transaction: password updates AND every active browser session & API token is revoked together.
        const client = await db.connect();
        try {
            await client.query('BEGIN');
            await client.query(`UPDATE users SET password = $1 WHERE id = $2`, [hashedNewPassword, userId]);
            await client.query(`UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`, [userId]);
            await client.query(`UPDATE api_tokens SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`, [userId]);
            await client.query('COMMIT');
        } catch (txErr) {
            await client.query('ROLLBACK').catch((rollbackError: unknown) => console.error('Rollback failed:', rollbackError));
            throw txErr;
        } finally {
            client.release();
        }
        clearAuthCookie(res);

        res.json({ message: 'Password updated successfully. Please sign in again.' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Failed to update password' });
    }
});

export default router;
