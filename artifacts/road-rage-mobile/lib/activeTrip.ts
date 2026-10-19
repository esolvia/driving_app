/**
 * Active-trip persistence (#bulletproofing) — survives an app killed mid-drive.
 *
 * A lightweight snapshot of the in-progress trip (route, destination, stops,
 * progress) is saved when GPS navigation starts and refreshed as the driver
 * advances through steps. On cold start, a FRESH snapshot triggers a
 * "Resume trip?" offer; stopDrive/arrival clears it.
 *
 * Distinct from lib/roadTrip.ts (opt-in offline snapshot for 50-mile hauls):
 * this one is automatic, short-lived, and tracks live progress.
 *
 * NOTE: keep this file free of `@/` imports — any `@/` alias in a
 * test-reachable import chain flips the test runner into esbuild bundle mode.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { RageRoute, GeoPlace } from './nav';

const KEY = 'roadrage.active_trip.v1';

// Storage backend — replaced in unit tests via _setStorageForTesting.
interface StorageLike {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

let _storage: StorageLike = AsyncStorage;

/** @internal For unit tests only — inject an in-memory storage backend. */
export function _setStorageForTesting(s: StorageLike): void {
  _storage = s;
}

/** @internal For unit tests only — restore the real AsyncStorage backend. */
export function _resetStorage(): void {
  _storage = AsyncStorage;
}

/** Snapshots older than this are stale — the driver has clearly moved on. */
export const ACTIVE_TRIP_MAX_AGE_MS = 30 * 60 * 1000; // 30 minutes

export interface ActiveTripSnapshot {
  route: RageRoute;
  destination: GeoPlace;
  stops: GeoPlace[];
  travelMode: string;
  nextStepIdx: number;
  savedAt: string; // ISO date — refreshed on every progress save
}

export async function saveActiveTrip(snapshot: ActiveTripSnapshot): Promise<void> {
  try {
    await _storage.setItem(KEY, JSON.stringify(snapshot));
  } catch {
    // Persistence must never break the live trip.
  }
}

/**
 * Load the saved snapshot. Returns null when missing, malformed, or stale;
 * stale/malformed entries are cleared as a side effect.
 */
export async function loadActiveTrip(): Promise<ActiveTripSnapshot | null> {
  try {
    const raw = await _storage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ActiveTripSnapshot;
    if (
      !parsed ||
      !parsed.route ||
      !Array.isArray(parsed.route.coords) ||
      !Array.isArray(parsed.route.steps) ||
      !parsed.destination ||
      typeof parsed.destination.lat !== 'number' ||
      typeof parsed.destination.lon !== 'number' ||
      typeof parsed.destination.shortName !== 'string' ||
      !Array.isArray(parsed.stops) ||
      typeof parsed.nextStepIdx !== 'number' ||
      typeof parsed.savedAt !== 'string'
    ) {
      await _storage.removeItem(KEY);
      return null;
    }
    const age = Date.now() - new Date(parsed.savedAt).getTime();
    if (!Number.isFinite(age) || age < 0 || age > ACTIVE_TRIP_MAX_AGE_MS) {
      await _storage.removeItem(KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function clearActiveTrip(): Promise<void> {
  try {
    await _storage.removeItem(KEY);
  } catch {
    // ignore
  }
}
