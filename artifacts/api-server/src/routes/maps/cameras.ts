/**
 * ALPR camera locations (DeFlock / OpenStreetMap data).
 *
 * GET /api/maps/cameras?minLat=&minLon=&maxLat=&maxLon=
 * Returns { cameras: [{ id, lat, lon, direction?, operator? }] }
 *
 * Data source: OpenStreetMap surveillance nodes (the same dataset DeFlock
 * uses/maintains), queried via Overpass. DeFlock hosts its own Overpass
 * mirror; we try it first, then fall back to the main public instance.
 */
import { Router } from 'express';

const router = Router();

const OVERPASS_ENDPOINTS = [
  'https://overpass.deflock.org/api/interpreter',
  'https://overpass-api.de/api/interpreter',
];

interface Camera {
  id: number;
  lat: number;
  lon: number;
  direction?: number;
  operator?: string;
}

// Simple in-memory cache keyed on a rounded bbox (matches other maps caches).
const CACHE_TTL_MS = 15 * 60 * 1000;
const CACHE_MAX = 200;
const cache = new Map<string, { at: number; cameras: Camera[] }>();
const inflight = new Map<string, Promise<Camera[]>>();
const MAX_RESULTS = 2000;

// Snap a bbox OUTWARD to a 0.02° grid. The snapped box both keys the cache
// and is what we actually query, so a cached entry always fully contains any
// request that maps to the same key (no wrong-area cache hits).
function canonicalBbox(minLat: number, minLon: number, maxLat: number, maxLon: number) {
  const G = 50; // 1/0.02
  return {
    minLat: Math.floor(minLat * G) / G,
    minLon: Math.floor(minLon * G) / G,
    maxLat: Math.ceil(maxLat * G) / G,
    maxLon: Math.ceil(maxLon * G) / G,
  };
}

// Lightweight abuse guards for this unauthenticated proxy endpoint:
// cap concurrent upstream queries globally, and rate-limit per IP.
const MAX_CONCURRENT_UPSTREAM = 4;
let upstreamInflightCount = 0;
const RATE_WINDOW_MS = 5 * 60 * 1000;
const RATE_MAX = 60;
// Exported for integration tests so each test begins with a clean limiter.
export const cameraRate = new Map<string, number[]>();

function rateLimited(ip: string): boolean {
  const now = Date.now();
  const hits = (cameraRate.get(ip) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  if (hits.length >= RATE_MAX) {
    cameraRate.set(ip, hits);
    return true;
  }
  hits.push(now);
  cameraRate.set(ip, hits);
  if (cameraRate.size > 5000) {
    for (const [k, v] of cameraRate) {
      if (!v.length || now - v[v.length - 1] > RATE_WINDOW_MS) cameraRate.delete(k);
    }
  }
  return false;
}

async function queryOverpass(minLat: number, minLon: number, maxLat: number, maxLon: number): Promise<Camera[]> {
  const bbox = `${minLat},${minLon},${maxLat},${maxLon}`;
  const query = `[out:json][timeout:15];node["man_made"="surveillance"]["surveillance:type"="ALPR"](${bbox});out body;`;
  let lastError: unknown = null;
  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10000);
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!resp.ok) {
        lastError = new Error(`Overpass ${endpoint} returned ${resp.status}`);
        continue;
      }
      const json = (await resp.json()) as {
        elements?: Array<{ id: number; lat: number; lon: number; tags?: Record<string, string> }>;
      };
      return (json.elements ?? []).map((el) => {
        const cam: Camera = { id: el.id, lat: el.lat, lon: el.lon };
        const dir = el.tags?.['camera:direction'] ?? el.tags?.direction;
        if (dir !== undefined) {
          const parsed = parseFloat(dir);
          if (Number.isFinite(parsed)) cam.direction = parsed;
        }
        if (el.tags?.operator) cam.operator = el.tags.operator;
        return cam;
      });
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('All Overpass endpoints failed');
}

router.get('/maps/cameras', async (req, res) => {
  const rawMinLat = parseFloat(String(req.query.minLat));
  const rawMinLon = parseFloat(String(req.query.minLon));
  const rawMaxLat = parseFloat(String(req.query.maxLat));
  const rawMaxLon = parseFloat(String(req.query.maxLon));
  if (![rawMinLat, rawMinLon, rawMaxLat, rawMaxLon].every(Number.isFinite)) {
    return res.status(400).json({ error: 'minLat, minLon, maxLat, maxLon are required numbers' });
  }
  if (
    rawMinLat < -90 || rawMaxLat > 90 || rawMinLon < -180 || rawMaxLon > 180 ||
    rawMinLat >= rawMaxLat || rawMinLon >= rawMaxLon
  ) {
    return res.status(400).json({ error: 'Invalid bounding box' });
  }
  // Cap the area so a single request can't sweep the whole country.
  if (rawMaxLat - rawMinLat > 2 || rawMaxLon - rawMinLon > 2) {
    return res.status(400).json({ error: 'Bounding box too large (max 2 degrees per side)' });
  }

  const ip = req.ip ?? 'unknown';
  if (rateLimited(ip)) {
    return res.status(429).json({ error: 'Too many requests, slow down' });
  }

  // Snap outward to the cache grid — this box is both queried and cached, so
  // a cache hit is always a superset of the requested area.
  const { minLat, minLon, maxLat, maxLon } = canonicalBbox(rawMinLat, rawMinLon, rawMaxLat, rawMaxLon);
  const key = `${minLat},${minLon},${maxLat},${maxLon}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return res.json({ cameras: cached.cameras });
  }

  try {
    let promise = inflight.get(key);
    if (!promise) {
      if (upstreamInflightCount >= MAX_CONCURRENT_UPSTREAM) {
        return res.status(429).json({ error: 'Camera service busy, try again shortly' });
      }
      upstreamInflightCount++;
      promise = queryOverpass(minLat, minLon, maxLat, maxLon)
        .then((cams) => cams.slice(0, MAX_RESULTS))
        .finally(() => {
          upstreamInflightCount--;
        });
      inflight.set(key, promise);
      promise.finally(() => inflight.delete(key)).catch(() => {});
    }
    const cameras = await promise;
    cache.set(key, { at: Date.now(), cameras });
    if (cache.size > CACHE_MAX) {
      const oldest = [...cache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (oldest) cache.delete(oldest[0]);
    }
    return res.json({ cameras });
  } catch (err) {
    console.error('[cameras] Overpass query failed:', err);
    return res.status(502).json({ error: 'Camera data temporarily unavailable' });
  }
});

export default router;
