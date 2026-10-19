// Background location for locked-phone navigation (#bg-nav).
//
// The foreground watchPositionAsync in map.tsx dies when iOS suspends the app
// (lock button / pocket). This module runs an OS-level location task that
// keeps delivering fixes while the app is backgrounded, and hands them to
// whatever handler map.tsx registers for the active drive.
//
// TaskManager.defineTask MUST run at module scope on native — this file is
// imported by map.tsx, which loads at app start. Web is a hard no-op.
import { Platform } from 'react-native';

export const BG_LOCATION_TASK = 'shotgun-bg-location';

export type BgFix = {
  latitude: number;
  longitude: number;
  speed: number | null;
  heading: number | null;
  accuracy: number | null;
};

let handler: ((fix: BgFix) => void | Promise<void>) | null = null;

/** map.tsx registers the active drive's GPS handler here; null to detach. */
export function setBackgroundLocationHandler(h: ((fix: BgFix) => void | Promise<void>) | null) {
  handler = h;
}

let errorHandler: ((error: unknown) => void) | null = null;

/**
 * map.tsx registers a one-time error handler here so that a mid-drive
 * permission downgrade ("Always" → "While Using") is surfaced to the driver
 * instead of silently stopping background fixes. Pass null to detach.
 */
export function setBackgroundLocationErrorHandler(h: ((error: unknown) => void) | null) {
  errorHandler = h;
}

// Generation token: stopBackgroundLocation() bumps it so an in-flight start
// (e.g. the Always-permission prompt still open when the trip ends) can never
// leave OS tracking + the Android foreground service running after teardown.
let _gen = 0;

if (Platform.OS !== 'web') {
  // Lazy require keeps the native module out of the web bundle (Metro follows
  // static imports regardless of runtime Platform guards).
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const TaskManager = require('expo-task-manager');
  TaskManager.defineTask(
    BG_LOCATION_TASK,
    ({ data, error }: { data?: { locations?: Array<{ coords: { latitude: number; longitude: number; speed: number | null; heading: number | null; accuracy: number | null } }> }; error: unknown }) => {
      if (error) {
        // The OS delivered an error — most commonly the user downgraded the
        // location permission from "Always" to "While Using" mid-drive.
        // Notify map.tsx so it can speak a one-time warning to the driver.
        errorHandler?.(error);
        return;
      }
      if (!data?.locations?.length) return;
      // Only the newest fix matters — the nav loop is stateless per-fix.
      const loc = data.locations[data.locations.length - 1]!;
      // Return the promise so headless task execution waits for the nav logic.
      return handler?.({
        latitude: loc.coords.latitude,
        longitude: loc.coords.longitude,
        speed: loc.coords.speed ?? null,
        heading: loc.coords.heading ?? null,
        accuracy: loc.coords.accuracy ?? null,
      });
    },
  );
}

/**
 * Start OS-level background updates for the active drive. Returns false when
 * unavailable (web, permission denied, or start failure) — navigation then
 * falls back to foreground-only (keep-awake still holds the screen on).
 */
export async function startBackgroundLocation(walking: boolean): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const Location = require('expo-location');
  const myGen = ++_gen; // a newer start or any stop supersedes this one
  try {
    // "Always" permission — iOS shows its own prompt; a denial is a silent
    // fallback, never an error the driver sees.
    const bg = await Location.requestBackgroundPermissionsAsync();
    if (!bg.granted || myGen !== _gen) return false;
    await Location.startLocationUpdatesAsync(BG_LOCATION_TASK, {
      accuracy: Location.Accuracy.High,
      distanceInterval: walking ? 3 : 15,
      timeInterval: walking ? 2000 : 5000,
      pausesUpdatesAutomatically: false,
      showsBackgroundLocationIndicator: true,
      foregroundService: {
        notificationTitle: 'Shotgun Navigator',
        notificationBody: 'Navigation is running — she\u2019s still watching the road.',
        notificationColor: '#9f1313',
      },
    });
    if (myGen !== _gen) {
      // Trip ended while the OS was starting the task — undo immediately.
      await Location.stopLocationUpdatesAsync(BG_LOCATION_TASK).catch(() => {});
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function stopBackgroundLocation(): Promise<void> {
  if (Platform.OS === 'web') return;
  _gen++; // invalidate any in-flight start
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const Location = require('expo-location');
  try {
    if (await Location.hasStartedLocationUpdatesAsync(BG_LOCATION_TASK)) {
      await Location.stopLocationUpdatesAsync(BG_LOCATION_TASK);
    }
  } catch { /* stopping a never-started task is fine */ }
}
