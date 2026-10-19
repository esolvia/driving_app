/**
 * Client crash phone-home.
 *
 * POST /api/client-crash    — installed apps report JS/native-boundary crashes
 *                             (fire-and-forget from the client; always cheap).
 * GET  /api/client-crashes  — list recent crash reports for debugging builds.
 *
 * Follows the cameraReports.ts raw-pg pattern: CREATE TABLE IF NOT EXISTS on
 * first use, in-memory per-IP rate limit.
 */
import { Router, type IRouter } from 'express';
import { Pool } from 'pg';
import jwt from 'jsonwebtoken';

const router: IRouter = Router();
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

let tableReady: Promise<void> | null = null;
function ensureTable(): Promise<void> {
  if (!tableReady) {
    tableReady = pool
      .query(
        `CREATE TABLE IF NOT EXISTS rr_client_crashes (
           id BIGSERIAL PRIMARY KEY,
           message TEXT NOT NULL,
           stack TEXT,
           is_fatal BOOLEAN NOT NULL DEFAULT true,
           source TEXT,
           platform TEXT,
           os_version TEXT,
           app_version TEXT,
           extra TEXT,
           created_at TIMESTAMPTZ NOT NULL DEFAULT now()
         )`,
      )
      .then(() => undefined)
      .catch((err) => {
        tableReady = null;
        throw err;
      });
  }
  return tableReady;
}

// Per-IP rate limit: max 30 crash reports per hour (a crash loop can spam).
const WINDOW_MS = 60 * 60 * 1000;
const MAX_PER_WINDOW = 30;
// Exported for integration tests so each test begins with a clean limiter.
export const clientCrashRate = new Map<string, number[]>();
function rateLimited(ip: string): boolean {
  const now = Date.now();
  const hits = (clientCrashRate.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (hits.length >= MAX_PER_WINDOW) {
    clientCrashRate.set(ip, hits);
    return true;
  }
  hits.push(now);
  clientCrashRate.set(ip, hits);
  return false;
}

function asTrimmedString(v: unknown, max: number): string | null {
  return typeof v === 'string' && v.length > 0 ? v.slice(0, max) : null;
}

router.post('/client-crash', async (req, res) => {
  const body = req.body ?? {};
  const message = asTrimmedString(body.message, 2000);
  if (!message) {
    return res.status(400).json({ error: 'message is required' });
  }
  if (rateLimited(req.ip ?? 'unknown')) {
    return res.status(429).json({ error: 'Too many crash reports, try again later' });
  }

  const stack = asTrimmedString(body.stack, 20000);
  const source = asTrimmedString(body.source, 100);
  const platform = asTrimmedString(body.platform, 50);
  const osVersion = asTrimmedString(body.osVersion, 50);
  const appVersion = asTrimmedString(body.appVersion, 50);
  const extra = asTrimmedString(body.extra, 2000);
  const isFatal = body.isFatal === undefined ? true : Boolean(body.isFatal);

  try {
    await ensureTable();
    const inserted = await pool.query(
      `INSERT INTO rr_client_crashes (message, stack, is_fatal, source, platform, os_version, app_version, extra)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, created_at`,
      [message, stack, isFatal, source, platform, osVersion, appVersion, extra],
    );
    return res.status(201).json({ id: inserted.rows[0].id, createdAt: inserted.rows[0].created_at });
  } catch (err) {
    console.error('[client-crash] insert failed:', err);
    return res.status(500).json({ error: 'Could not save the crash report' });
  }
});

// Auth-gated: crash payloads can contain stack traces and diagnostic context;
// listing is an operations/debug workflow, not public data (same pattern as
// the camera-reports export endpoint).
router.get('/client-crashes', async (req, res) => {
  const header = req.headers.authorization;
  const jwtSecret = process.env.SESSION_SECRET ?? '';
  if (!header?.startsWith('Bearer ') || !jwtSecret) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  try {
    jwt.verify(header.slice(7), jwtSecret);
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
  const limitRaw = parseInt(String(req.query.limit ?? '50'), 10);
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 200) : 50;
  try {
    await ensureTable();
    const rows = await pool.query(
      `SELECT id, message, stack, is_fatal, source, platform, os_version, app_version, extra, created_at
       FROM rr_client_crashes ORDER BY created_at DESC LIMIT $1`,
      [limit],
    );
    return res.json({ crashes: rows.rows });
  } catch (err) {
    console.error('[client-crash] list failed:', err);
    return res.status(500).json({ error: 'Could not load crash reports' });
  }
});

export default router;
