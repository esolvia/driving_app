/**
 * Client-side hazards API — speed cameras & community hazard reports.
 */

const API_BASE = `${process.env.EXPO_PUBLIC_API_SCHEME || 'https'}://${process.env.EXPO_PUBLIC_DOMAIN}/api`;

export type HazardKind = 'camera' | 'accident' | 'police' | 'hazard' | 'closure' | 'jerk';

export interface Hazard {
  id: string;
  kind: HazardKind;
  lat: number;
  lon: number;
  note?: string;
  reports: number;
  createdAt: string;
}

const HAZARD_KINDS: ReadonlySet<HazardKind> = new Set([
  'camera',
  'accident',
  'police',
  'hazard',
  'closure',
  'jerk',
]);

function isHazard(value: unknown): value is Hazard {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;

  const hazard = value as Record<string, unknown>;
  return (
    typeof hazard.id === 'string' &&
    hazard.id.length > 0 &&
    typeof hazard.kind === 'string' &&
    HAZARD_KINDS.has(hazard.kind as HazardKind) &&
    typeof hazard.lat === 'number' &&
    Number.isFinite(hazard.lat) &&
    typeof hazard.lon === 'number' &&
    Number.isFinite(hazard.lon) &&
    (hazard.note === undefined || typeof hazard.note === 'string') &&
    typeof hazard.reports === 'number' &&
    Number.isFinite(hazard.reports) &&
    Number.isInteger(hazard.reports) &&
    hazard.reports >= 0 &&
    typeof hazard.createdAt === 'string' &&
    hazard.createdAt.length > 0 &&
    Number.isFinite(Date.parse(hazard.createdAt))
  );
}

export const HAZARD_META: Record<HazardKind, { emoji: string; label: string; color: string }> = {
  camera:   { emoji: '📷', label: 'Speed Camera', color: '#ef4444' },
  accident: { emoji: '🚧', label: 'Accident',     color: '#f97316' },
  police:   { emoji: '🚔', label: 'Police',       color: '#3b82f6' },
  hazard:   { emoji: '⚠️', label: 'Road Hazard',  color: '#f59e0b' },
  closure:  { emoji: '🚫', label: 'Closure',      color: '#8b5cf6' },
  jerk:     { emoji: '🤬', label: 'Jerk Driver',  color: '#ec4899' },
};

export async function fetchNearbyHazards(
  lat: number,
  lon: number,
  radiusMeters = 15000,
): Promise<Hazard[]> {
  try {
    const r = await fetch(
      `${API_BASE}/maps/hazards?lat=${lat}&lon=${lon}&radius=${radiusMeters}`,
    );
    if (!r.ok) return [];
    const data = (await r.json()) as { hazards: Hazard[] };
    return data.hazards;
  } catch {
    return [];
  }
}

export async function reportHazard(
  kind: HazardKind,
  lat: number,
  lon: number,
  note?: string,
): Promise<Hazard | null> {
  try {
    const r = await fetch(`${API_BASE}/maps/hazards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, lat, lon, note }),
    });
    if (!r.ok) return null;
    let data: unknown;
    try {
      data = await r.json();
    } catch (error) {
      console.warn('[hazards] Report endpoint returned a successful response with invalid JSON.', error);
      return null;
    }
    if (!data || typeof data !== 'object' || !('hazard' in data) || !isHazard(data.hazard)) {
      console.warn('[hazards] Report endpoint returned a successful response with an invalid hazard payload.');
      return null;
    }
    return data.hazard;
  } catch {
    return null;
  }
}

export async function confirmHazard(id: string): Promise<Hazard | null> {
  try {
    const r = await fetch(`${API_BASE}/maps/hazards/${encodeURIComponent(id)}/confirm`, {
      method: 'POST',
    });
    if (!r.ok) return null;
    const data = (await r.json()) as { hazard: Hazard };
    return data.hazard;
  } catch {
    return null;
  }
}

export async function deleteHazard(id: string): Promise<boolean> {
  try {
    const r = await fetch(`${API_BASE}/maps/hazards/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    return r.ok;
  } catch {
    return false;
  }
}

/** Snap recent GPS fixes to the road (#google-parity). Returns the snapped
 *  position of the newest fix plus the snapped segment's speed limit, or
 *  nulls when Roads API has nothing — the caller always keeps the raw fix. */
export async function snapToRoads(
  points: Array<{ lat: number; lon: number }>,
): Promise<{ snapped: { lat: number; lon: number } | null; speedLimitMph: number | null }> {
  try {
    const r = await fetch(`${API_BASE}/maps/snap-roads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ points }),
    });
    if (!r.ok) return { snapped: null, speedLimitMph: null };
    return (await r.json()) as { snapped: { lat: number; lon: number } | null; speedLimitMph: number | null };
  } catch {
    return { snapped: null, speedLimitMph: null };
  }
}

export async function fetchSpeedLimit(lat: number, lon: number): Promise<number | null> {
  try {
    const r = await fetch(`${API_BASE}/maps/speed-limit?lat=${lat}&lon=${lon}`);
    if (!r.ok) return null;
    const data = (await r.json()) as { speedLimitMph: number | null };
    return data.speedLimitMph;
  } catch {
    return null;
  }
}
