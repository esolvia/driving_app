/**
 * Client-side ALPR cameras API — known license-plate-reader camera locations
 * (DeFlock / OpenStreetMap surveillance nodes).
 *
 * Unauthenticated; mirrors lib/hazardsApi.ts conventions.
 */

const API_BASE = `${process.env.EXPO_PUBLIC_API_SCHEME || 'https'}://${process.env.EXPO_PUBLIC_DOMAIN}/api`;

export type AlprCamera = {
  id: number;
  lat: number;
  lon: number;
  direction?: number;
  operator?: string;
};

export interface CameraBbox {
  minLat: number;
  minLon: number;
  maxLat: number;
  maxLon: number;
}

/** A community/driver-reported (unverified) camera, pending DeFlock/OSM review. */
export type CameraReport = {
  id: number;
  lat: number;
  lon: number;
  direction?: number | null;
  note?: string | null;
  reports: number;
  created_at: string;
};

export interface CameraReportInput {
  lat: number;
  lon: number;
  direction?: number;
  note?: string;
}

/** Distinguishes a 429 rate-limit from other failures so callers can message
 *  appropriately. `ok` false + `rateLimited` true means we were throttled. */
export type ReportCameraResult =
  | { ok: true; report: CameraReport; merged: boolean }
  | { ok: false; rateLimited: boolean };

/**
 * Report a license-plate-reader camera at a location. Feeds the community
 * DeFlock/OSM contribution queue. Returns a discriminated result rather than
 * throwing so the caller can distinguish rate-limit (429) from other errors.
 */
export async function reportCamera(input: CameraReportInput): Promise<ReportCameraResult> {
  try {
    const r = await fetch(`${API_BASE}/maps/cameras/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    if (r.status === 429) return { ok: false, rateLimited: true };
    if (!r.ok) return { ok: false, rateLimited: false };
    const data = (await r.json()) as { report: CameraReport; merged: boolean };
    return { ok: true, report: data.report, merged: data.merged };
  } catch {
    return { ok: false, rateLimited: false };
  }
}

/**
 * Fetch pending driver-reported cameras within a bounding box. Returns [] on
 * any failure — these are a secondary layer, so failures are swallowed
 * silently (verified OSM cameras remain the primary layer).
 */
export async function fetchCameraReports(bbox: CameraBbox): Promise<CameraReport[]> {
  try {
    const { minLat, minLon, maxLat, maxLon } = bbox;
    const params = new URLSearchParams({
      minLat: String(minLat),
      minLon: String(minLon),
      maxLat: String(maxLat),
      maxLon: String(maxLon),
    });
    const r = await fetch(`${API_BASE}/maps/cameras/reports?${params}`);
    if (!r.ok) return [];
    const data = (await r.json()) as { reports: CameraReport[] };
    return data.reports ?? [];
  } catch {
    return [];
  }
}

/**
 * Fetch ALPR cameras within a bounding box. Throws on a non-OK response so the
 * caller can surface a "camera data unavailable" message and leave the layer off.
 */
export async function fetchCameras(bbox: CameraBbox): Promise<AlprCamera[]> {
  const { minLat, minLon, maxLat, maxLon } = bbox;
  const params = new URLSearchParams({
    minLat: String(minLat),
    minLon: String(minLon),
    maxLat: String(maxLat),
    maxLon: String(maxLon),
  });
  const r = await fetch(`${API_BASE}/maps/cameras?${params}`);
  if (!r.ok) throw new Error(`Camera fetch failed: ${r.status}`);
  const data = (await r.json()) as { cameras: AlprCamera[] };
  return data.cameras ?? [];
}

/**
 * Count how many cameras sit within `radiusMeters` of ANY point on a route.
 *
 * Uses a fast equirectangular distance approximation (no trig per-pair beyond a
 * single cosine per camera) and dedupes camera ids so a camera near two nearby
 * route points is counted once. Every route coord is checked (no lossy stride
 * sampling that could skip a camera between points), but the inner loop
 * early-exits on the first hit for each camera — so the worst case is
 * O(cameras * coords) yet in practice terminates far sooner. This is fine for
 * the few hundred cameras a bbox returns.
 */
export function countCamerasNearRoute(
  cameras: AlprCamera[],
  coords: { latitude: number; longitude: number }[],
  radiusMeters = 60,
): number {
  if (!cameras.length || !coords.length) return 0;

  const R = 6371000; // Earth radius in metres
  const DEG2RAD = Math.PI / 180;
  const radiusSq = radiusMeters * radiusMeters;

  let matched = 0;
  for (const cam of cameras) {
    const camLatRad = cam.lat * DEG2RAD;
    const cosLat = Math.cos(camLatRad);
    for (const p of coords) {
      // Equirectangular approximation of distance in metres.
      const dLat = (p.latitude - cam.lat) * DEG2RAD;
      const dLon = (p.longitude - cam.lon) * DEG2RAD * cosLat;
      const x = dLon * R;
      const y = dLat * R;
      if (x * x + y * y <= radiusSq) {
        matched++;
        break; // early-exit: this camera is counted once
      }
    }
  }
  return matched;
}
