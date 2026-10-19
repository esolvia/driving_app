/**
 * Driver-reported ALPR cameras (not yet on the DeFlock/OSM map).
 *
 * POST /api/maps/cameras/report        — report a camera at lat/lon
 * GET  /api/maps/cameras/reports?bbox  — pending reports for map display
 * GET  /api/maps/cameras/reports/export — OSM-ready export of all pending
 *                                         reports (for manual submission to
 *                                         OpenStreetMap / DeFlock, which has
 *                                         no public write API).
 *
 * Follows the companion.ts raw-pg pattern: CREATE TABLE IF NOT EXISTS on
 * first use.
 */
import { Router, type IRouter } from 'express';
import { Pool } from 'pg';
import jwt from 'jsonwebtoken';

const router: IRouter = Router();
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const JWT_SECRET = process.env.SESSION_SECRET ?? '';

let tableReady: Promise<void> | null = null;
function ensureTable(): Promise<void> {
  if (!tableReady) {
    tableReady = pool
      .query(
        `CREATE TABLE IF NOT EXISTS rr_camera_reports (
           id BIGSERIAL PRIMARY KEY,
           lat DOUBLE PRECISION NOT NULL,
           lon DOUBLE PRECISION NOT NULL,
           direction DOUBLE PRECISION,
           note TEXT,
           reports INTEGER NOT NULL DEFAULT 1,
           status TEXT NOT NULL DEFAULT 'pending',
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

// Simple per-IP rate limit: max 10 reports per hour.
const REPORT_WINDOW_MS = 60 * 60 * 1000;
const REPORT_MAX = 10;
const reportRate = new Map<string, number[]>();
function reportRateLimited(ip: string): boolean {
  const now = Date.now();
  const hits = (reportRate.get(ip) ?? []).filter((t) => now - t < REPORT_WINDOW_MS);
  if (hits.length >= REPORT_MAX) {
    reportRate.set(ip, hits);
    return true;
  }
  hits.push(now);
  reportRate.set(ip, hits);
  return false;
}

const DEDUPE_METERS = 40;

router.post('/maps/cameras/report', async (req, res) => {
  const body = req.body ?? {};
  const lat = typeof body.lat === 'number' ? body.lat : parseFloat(String(body.lat));
  const lon = typeof body.lon === 'number' ? body.lon : parseFloat(String(body.lon));
  const direction =
    body.direction === undefined || body.direction === null
      ? null
      : parseFloat(String(body.direction));
  const note = typeof body.note === 'string' ? body.note.slice(0, 500) : null;

  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    return res.status(400).json({ error: 'lat and lon are required valid coordinates' });
  }
  if (direction !== null && !Number.isFinite(direction)) {
    return res.status(400).json({ error: 'direction must be a number when provided' });
  }
  if (reportRateLimited(req.ip ?? 'unknown')) {
    return res.status(429).json({ error: 'Too many camera reports, try again later' });
  }

  const client = await pool.connect();
  try {
    await ensureTable();
    // Atomic dedupe: serialize concurrent submissions for the same ~2km grid
    // cell with a transaction-scoped advisory lock, then merge into the
    // NEAREST pending report within DEDUPE_METERS (exact haversine distance).
    await client.query('BEGIN');
    const cell = `${Math.round(lat * 50)}:${Math.round(lon * 50)}`;
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`cam-report-${cell}`]);

    const latDelta = DEDUPE_METERS / 111_320;
    const lonDelta = DEDUPE_METERS / (111_320 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
    const existing = await client.query(
      `SELECT id,
              2 * 6371000 * asin(sqrt(
                power(sin(radians(lat - $1) / 2), 2) +
                cos(radians($1)) * cos(radians(lat)) *
                power(sin(radians(lon - $2) / 2), 2)
              )) AS dist_m
       FROM rr_camera_reports
       WHERE status = 'pending'
         AND lat BETWEEN $3 AND $4 AND lon BETWEEN $5 AND $6
       ORDER BY dist_m ASC LIMIT 1`,
      [lat, lon, lat - latDelta, lat + latDelta, lon - lonDelta, lon + lonDelta],
    );
    if (existing.rows.length && Number(existing.rows[0].dist_m) <= DEDUPE_METERS) {
      const updated = await client.query(
        `UPDATE rr_camera_reports SET reports = reports + 1 WHERE id = $1 RETURNING id, lat, lon, direction, note, reports, created_at`,
        [existing.rows[0].id],
      );
      await client.query('COMMIT');
      return res.json({ report: updated.rows[0], merged: true });
    }
    const inserted = await client.query(
      `INSERT INTO rr_camera_reports (lat, lon, direction, note) VALUES ($1, $2, $3, $4)
       RETURNING id, lat, lon, direction, note, reports, created_at`,
      [lat, lon, direction, note],
    );
    await client.query('COMMIT');
    return res.status(201).json({ report: inserted.rows[0], merged: false });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('[camera-reports] insert failed:', err);
    return res.status(500).json({ error: 'Could not save the camera report' });
  } finally {
    client.release();
  }
});

router.get('/maps/cameras/reports', async (req, res) => {
  const minLat = parseFloat(String(req.query.minLat));
  const minLon = parseFloat(String(req.query.minLon));
  const maxLat = parseFloat(String(req.query.maxLat));
  const maxLon = parseFloat(String(req.query.maxLon));
  if (![minLat, minLon, maxLat, maxLon].every(Number.isFinite) || minLat >= maxLat || minLon >= maxLon) {
    return res.status(400).json({ error: 'minLat, minLon, maxLat, maxLon are required numbers' });
  }
  if (maxLat - minLat > 2 || maxLon - minLon > 2) {
    return res.status(400).json({ error: 'Bounding box too large (max 2 degrees per side)' });
  }
  try {
    await ensureTable();
    const rows = await pool.query(
      `SELECT id, lat, lon, direction, note, reports, created_at FROM rr_camera_reports
       WHERE status = 'pending' AND lat BETWEEN $1 AND $2 AND lon BETWEEN $3 AND $4
       ORDER BY created_at DESC LIMIT 500`,
      [minLat, maxLat, minLon, maxLon],
    );
    return res.json({ reports: rows.rows });
  } catch (err) {
    console.error('[camera-reports] list failed:', err);
    return res.status(500).json({ error: 'Could not load camera reports' });
  }
});

// OSM-ready export of pending reports for manual DeFlock/OSM submission.
// Auth-gated: this is a moderation/operations workflow, not public data.
router.get('/maps/cameras/reports/export', async (req, res) => {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ') || !JWT_SECRET) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  try {
    jwt.verify(header.slice(7), JWT_SECRET);
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
  try {
    await ensureTable();
    const rows = await pool.query(
      `SELECT id, lat, lon, direction, note, reports, created_at FROM rr_camera_reports
       WHERE status = 'pending' ORDER BY created_at ASC LIMIT 2000`,
    );
    return res.json({
      note: 'Submit these via the OSM editor or the DeFlock app; tags below follow the DeFlock/OSM ALPR convention.',
      count: rows.rows.length,
      nodes: rows.rows.map((r) => ({
        id: r.id,
        lat: r.lat,
        lon: r.lon,
        reports: r.reports,
        reportedAt: r.created_at,
        driverNote: r.note ?? undefined,
        tags: {
          man_made: 'surveillance',
          'surveillance:type': 'ALPR',
          surveillance: 'public',
          ...(r.direction !== null && r.direction !== undefined
            ? { 'camera:direction': String(Math.round(r.direction)) }
            : {}),
        },
      })),
    });
  } catch (err) {
    console.error('[camera-reports] export failed:', err);
    return res.status(500).json({ error: 'Could not export camera reports' });
  }
});

export default router;
