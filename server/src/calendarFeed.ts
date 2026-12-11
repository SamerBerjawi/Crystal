import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { db } from './database';
import { authenticateToken, type AuthRequest } from './middleware';
import { apiRateLimit, generateToken, hashToken } from './apiTokens';
import { calendarFeedBody, calendarFeedSchema } from './calendarFeedFormat';

export const calendarFeed = Router();
export const calendarFeedManagement = Router();

calendarFeed.get('/', apiRateLimit, async (req, res) => {
    res.set({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' });
    const token = req.query.token;
    if (typeof token !== 'string' || !/^cry_[A-Za-z0-9_-]{43}$/.test(token)) return res.sendStatus(404);
    try {
        const { rows } = await db.query(
            'SELECT id, dates, updated_at FROM planning_calendar_feeds WHERE token_hash = $1', [hashToken(token)],
        );
        const feed = rows[0];
        if (!feed) return res.sendStatus(404);
        return res.type('text/calendar').send(calendarFeedBody(feed.dates, feed.updated_at, feed.id));
    } catch {
        return res.sendStatus(503);
    }
});

calendarFeedManagement.use(authenticateToken, (_req, res, next) => {
    res.set({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' });
    next();
});

calendarFeedManagement.get('/', async (req: AuthRequest, res) => {
    try {
        const { rows } = await db.query('SELECT updated_at FROM planning_calendar_feeds WHERE user_id = $1', [req.user!.id]);
        return res.json({ publishedAt: rows[0]?.updated_at ?? null });
    } catch {
        return res.sendStatus(503);
    }
});

calendarFeedManagement.post('/', async (req: AuthRequest, res) => {
    const parsed = calendarFeedSchema.safeParse(req.body);
    if (!parsed.success) return res.sendStatus(400);
    try {
        const token = generateToken();
        const result = await db.query(
            `INSERT INTO planning_calendar_feeds (user_id, id, token_hash, dates)
             VALUES ($1, $2, $3, $4) ON CONFLICT (user_id) DO NOTHING RETURNING updated_at`,
            [req.user!.id, randomUUID(), hashToken(token), parsed.data.dates],
        );
        if (!result.rows.length) return res.sendStatus(409);
        return res.status(201).json({ publishedAt: result.rows[0].updated_at, token });
    } catch {
        return res.sendStatus(503);
    }
});

calendarFeedManagement.put('/', async (req: AuthRequest, res) => {
    const parsed = calendarFeedSchema.safeParse(req.body);
    if (!parsed.success) return res.sendStatus(400);
    try {
        const { rows } = await db.query(
            'UPDATE planning_calendar_feeds SET dates = $2, updated_at = NOW() WHERE user_id = $1 RETURNING updated_at',
            [req.user!.id, parsed.data.dates],
        );
        if (!rows.length) return res.sendStatus(404);
        return res.json({ publishedAt: rows[0].updated_at });
    } catch {
        return res.sendStatus(503);
    }
});

calendarFeedManagement.delete('/', async (req: AuthRequest, res) => {
    try {
        await db.query('DELETE FROM planning_calendar_feeds WHERE user_id = $1', [req.user!.id]);
        return res.sendStatus(204);
    } catch {
        return res.sendStatus(503);
    }
});
