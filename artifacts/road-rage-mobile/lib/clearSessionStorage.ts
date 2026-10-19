/**
 * clearSessionStorage.ts
 *
 * Removes all user-specific AsyncStorage keys so that the next user who logs
 * in on the same device starts with a clean slate — no leaked driverName,
 * trip history, saved places, grudge level, or rage settings.
 *
 * Called by the sign-out handler in gate.tsx immediately before navigating to
 * the sign-in screen.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { GRUDGE_KEY } from './grudge';
import { SAVED_PLACES_KEY } from './savedPlacesLogic';
import { PENDING_MEMORY_KEY, PENDING_INTERVIEW_KEY } from './memoryQueue';

/** AsyncStorage key where RageContext persists user settings. */
export const RAGE_SETTINGS_KEY = 'roadrage.settings.v1';

/**
 * AsyncStorage key that records whether the wake-word first-use prompt has
 * been shown on this device. Cleared on sign-out so a new user logging in on
 * the same device sees the onboarding prompt for their first session.
 */
export const HEY_KAREN_PROMPTED_KEY = 'roadrage.heykaren.prompted';

/** AsyncStorage key where trip history is persisted. */
export const TRIP_HISTORY_KEY = 'road_rage_trip_history_v1';

/**
 * AsyncStorage key that records whether the "Meet your Shotgun Buddy" wizard
 * prompt has been dismissed or the wizard has been completed.
 * Cleared on sign-out so a new user on the same device sees the banner.
 */
export const SHOTGUN_BUDDY_PROMPTED_KEY = 'roadrage.shotgunbuddy.prompted';

/**
 * AsyncStorage key that records whether the first-run operating instructions
 * (wake phrase + map tap controls + permission setup) have been shown.
 * Cleared on sign-out so a new user on the same device gets the walkthrough.
 */
export const INSTRUCTIONS_SEEN_KEY = 'roadrage.instructions.seen.v1';

/**
 * All per-user AsyncStorage keys that must be wiped on sign-out.
 * Exported so the unit test can verify the list is complete.
 */
export const SESSION_STORAGE_KEYS: readonly string[] = [
  RAGE_SETTINGS_KEY,
  GRUDGE_KEY,
  TRIP_HISTORY_KEY,
  SAVED_PLACES_KEY,
  HEY_KAREN_PROMPTED_KEY,
  SHOTGUN_BUDDY_PROMPTED_KEY,
  INSTRUCTIONS_SEEN_KEY,
  PENDING_MEMORY_KEY,
  PENDING_INTERVIEW_KEY,
];

// Storage backend — replaced in unit tests via _setStorageForTesting.
type StorageLike = {
  multiRemove(keys: string[]): Promise<void>;
};

let _storage: StorageLike = AsyncStorage;

/** @internal For unit tests only — inject an in-memory storage backend. */
export function _setStorageForTesting(s: StorageLike): void {
  _storage = s;
}

/** @internal Reset to the real AsyncStorage after a test suite. */
export function _resetStorage(): void {
  _storage = AsyncStorage;
}

/**
 * Wipe all per-user AsyncStorage keys.
 * Safe to call in any order relative to Clerk / custom auth sign-out.
 * Never throws — failures are swallowed so the sign-out redirect always
 * proceeds.
 */
export async function clearSessionStorage(): Promise<void> {
  try {
    await _storage.multiRemove([...SESSION_STORAGE_KEYS]);
  } catch {
    // Swallow — a storage error must not block the redirect to sign-in.
  }
}
