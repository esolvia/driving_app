/**
 * Parking spot persistence — remembers where the car is parked so the driver
 * can get walking directions back to it.
 *
 * Lifecycle:
 * - Saved automatically when a driving trip ends (car position at trip end),
 *   or manually via the "Mark my parking spot" button.
 * - Cleared automatically when the next DRIVING trip starts (walking back to
 *   the car must not clear it).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as SecureStore from 'expo-secure-store';

const KEY = 'roadrage.parking_spot.v1';
/**
 * SecureStore marker recording that a parking spot exists. SecureStore
 * survives AsyncStorage eviction (Android can wipe app storage under disk
 * pressure), so on launch "marker present but no spot" means the spot was
 * lost — not a fresh install or an intentional clear (both remove the
 * marker too). SecureStore is unavailable on web; eviction isn't a concern
 * there, so all marker helpers are native-only no-ops on web.
 */
const HAD_SPOT_MARKER_KEY = 'roadrage.had_parking_spot.v1';

async function setHadSpotMarker(): Promise<void> {
  if (Platform.OS === 'web') return;
  await SecureStore.setItemAsync(HAD_SPOT_MARKER_KEY, '1').catch(() => {});
}

export async function clearHadSpotMarker(): Promise<void> {
  if (Platform.OS === 'web') return;
  await SecureStore.deleteItemAsync(HAD_SPOT_MARKER_KEY).catch(() => {});
}

/**
 * True when a parking spot was saved at some point but the record has since
 * vanished WITHOUT an intentional clear — i.e. AsyncStorage was evicted.
 * Callers should show a one-time hint and then call clearHadSpotMarker().
 */
export async function wasParkingSpotLost(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  try {
    const marker = await SecureStore.getItemAsync(HAD_SPOT_MARKER_KEY);
    if (!marker) return false;
    const raw = await AsyncStorage.getItem(KEY);
    return raw == null;
  } catch {
    return false;
  }
}
const PHOTO_DIR = 'parking-photos/';
/** Legacy single-file location used before the parking-photos/ directory. */
const LEGACY_PHOTO_FILENAME = 'parking-photo.jpg';

function photoDirUri(): string {
  return `${FileSystem.documentDirectory}${PHOTO_DIR}`;
}

/**
 * Best-effort: delete every file in parking-photos/ except `keepUri` (if
 * given), plus the legacy fixed-name photo. All failures are swallowed —
 * cleanup must never break saving or clearing a spot.
 */
async function cleanupOldPhotos(keepUri?: string): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    const dir = photoDirUri();
    const entries = await FileSystem.readDirectoryAsync(dir).catch(() => []);
    await Promise.all(
      entries.map((name) => {
        const uri = `${dir}${name}`;
        if (keepUri && uri === keepUri) return Promise.resolve();
        return FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
      }),
    );
  } catch {
    // Best-effort only.
  }
  await FileSystem.deleteAsync(
    `${FileSystem.documentDirectory}${LEGACY_PHOTO_FILENAME}`,
    { idempotent: true },
  ).catch(() => {});
}

export interface ParkingSpot {
  latitude: number;
  longitude: number;
  /** ISO timestamp of when the spot was saved. */
  savedAt: string;
  /** 'auto' = saved at trip end; 'manual' = user tapped the button. */
  source: 'auto' | 'manual';
  /** Optional free-text note ('Level 3, Row B'). */
  note?: string;
  /** Optional local URI of a photo taken with expo-image-picker. */
  photoUri?: string;
}

export async function saveParkingSpot(spot: ParkingSpot): Promise<void> {
  await AsyncStorage.setItem(KEY, JSON.stringify(spot));
  // Mirror a "had a spot" marker to SecureStore so an AsyncStorage eviction
  // can be detected on the next launch. Best-effort.
  await setHadSpotMarker();
}

/**
 * Copy a freshly picked photo (expo-image-picker writes to the app *cache*
 * directory, which the OS may purge at any time) into the durable document
 * directory, and return the durable URI to persist instead.
 *
 * On web, or if the copy fails, the original URI is returned so the photo
 * still works for the current session.
 */
export async function persistParkingPhoto(photoUri: string): Promise<string> {
  if (Platform.OS === 'web' || !photoUri.startsWith('file:')) return photoUri;
  try {
    const dir = photoDirUri();
    await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(
      () => {},
    );
    // Timestamped filename so a new photo never reuses the previous URI
    // (image caches key on URI and would otherwise show the stale photo).
    const dest = `${dir}parking-photo-${Date.now()}.jpg`;
    await FileSystem.copyAsync({ from: photoUri, to: dest });
    // Remove previously persisted photos so they don't accumulate.
    await cleanupOldPhotos(dest);
    return dest;
  } catch {
    return photoUri;
  }
}

/**
 * Return true if the URI is a durable location that survives an OS cache
 * purge (i.e. inside documentDirectory), false if it is at risk (a temp
 * cache URI from the image picker). Non-file: URIs and web are considered
 * durable — there is nothing the app can do about them.
 *
 * Callers use this after persistParkingPhoto to warn the driver when the
 * durable copy failed and the photo may silently vanish later.
 */
export function isDurableParkingPhotoUri(photoUri: string): boolean {
  if (Platform.OS === 'web' || !photoUri.startsWith('file:')) return true;
  const docDir = FileSystem.documentDirectory;
  return !!docDir && photoUri.startsWith(docDir);
}
/**
 * Return true if the photo file still exists on disk. Cache-dir URIs from
 * spots saved before durable copying was added may have been purged by the
 * OS — callers should hide the photo when this returns false.
 */
export async function parkingPhotoExists(photoUri: string): Promise<boolean> {
  if (Platform.OS === 'web') return true;
  if (!photoUri.startsWith('file:')) return true;
  try {
    const info = await FileSystem.getInfoAsync(photoUri);
    return info.exists;
  } catch {
    return false;
  }
}

export async function loadParkingSpot(): Promise<ParkingSpot | null> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ParkingSpot;
    if (
      typeof parsed.latitude !== 'number' ||
      typeof parsed.longitude !== 'number'
    ) {
      return null;
    }
    // A stored photo URI may point at a file that no longer exists (app
    // reinstall / cache wipe). Silently drop it instead of showing a broken
    // image.
    if (parsed.photoUri && parsed.photoUri.startsWith('file:')) {
      try {
        const info = await FileSystem.getInfoAsync(parsed.photoUri);
        if (!info.exists) {
          delete parsed.photoUri;
          await AsyncStorage.setItem(KEY, JSON.stringify(parsed)).catch(() => {});
        } else if (!isDurableParkingPhotoUri(parsed.photoUri)) {
          // The photo is still on a fragile cache URI (an earlier durable
          // copy failed — e.g. disk full). Retry the copy now that space may
          // have freed up; on success, silently upgrade the stored spot to
          // the durable URI. On failure the cache URI is kept as-is.
          const upgraded = await persistParkingPhoto(parsed.photoUri).catch(
            () => parsed.photoUri as string,
          );
          if (upgraded !== parsed.photoUri && isDurableParkingPhotoUri(upgraded)) {
            parsed.photoUri = upgraded;
            await AsyncStorage.setItem(KEY, JSON.stringify(parsed)).catch(() => {});
          }
        }
      } catch {
        delete parsed.photoUri;
      }
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function clearParkingSpot(): Promise<void> {
  await AsyncStorage.removeItem(KEY);
  // Intentional clear (trip start, sign-out, user action) — remove the
  // eviction marker too so no "spot lost" hint appears later.
  await clearHadSpotMarker();
  // Also remove any persisted photo files so they don't linger after
  // sign-out or a new trip. Best-effort — clearing the record matters more.
  await cleanupOldPhotos();
}
