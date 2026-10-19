/**
 * Road Trip Mode — offline route snapshot.
 *
 * For long hauls (over 50 miles) the driver is offered the option to save the
 * calculated route to the device. Turn-by-turn guidance is already computed
 * client-side from the stored route steps, so with a saved snapshot the trip
 * can continue (and even be resumed after an app restart) with zero cell
 * service. Only rerouting and AI chatter need the network.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { RageRoute } from './nav';

const KEY = 'roadrage.offline_route.v1';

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

/** 50 miles in meters — the road-trip prompt threshold. */
export const ROAD_TRIP_METERS = 50 * 1609.344;

/** Snapshots older than this are considered stale and ignored. */
const MAX_AGE_MS = 12 * 60 * 60 * 1000; // 12 hours

export interface OfflineRouteSnapshot {
  route: RageRoute;
  destinationName: string;
  destLat: number;
  destLon: number;
  travelMode: string;
  savedAt: string; // ISO date
}

/** True when a calculated route qualifies as a road trip. */
export function isRoadTrip(distanceMeters: number): boolean {
  return distanceMeters > ROAD_TRIP_METERS;
}

export async function saveOfflineRoute(snapshot: OfflineRouteSnapshot): Promise<void> {
  try {
    await _storage.setItem(KEY, JSON.stringify(snapshot));
  } catch {
    // Never let offline persistence break the trip.
  }
}

/**
 * Load the saved snapshot. Returns null when missing, malformed, or stale.
 * Stale/malformed entries are cleared as a side effect.
 */
export async function loadOfflineRoute(): Promise<OfflineRouteSnapshot | null> {
  try {
    const raw = await _storage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as OfflineRouteSnapshot;
    if (
      !parsed ||
      !parsed.route ||
      !Array.isArray(parsed.route.coords) ||
      !Array.isArray(parsed.route.steps) ||
      typeof parsed.destinationName !== 'string' ||
      typeof parsed.savedAt !== 'string'
    ) {
      await _storage.removeItem(KEY);
      return null;
    }
    const age = Date.now() - new Date(parsed.savedAt).getTime();
    if (!Number.isFinite(age) || age > MAX_AGE_MS) {
      await _storage.removeItem(KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function clearOfflineRoute(): Promise<void> {
  try {
    await _storage.removeItem(KEY);
  } catch {
    // ignore
  }
}
