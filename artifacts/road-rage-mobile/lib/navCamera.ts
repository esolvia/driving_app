/**
 * Per-travel-mode navigation follow cameras + manual zoom-in math.
 *
 * Extracted from app/map.tsx so tests can exercise the presets and the
 * relative zoom-in behavior directly (task: walking camera must stay
 * street-level and the zoom-in button must never zoom OUT mid-drive).
 *
 * NOTE: keep this file free of `@/` imports — any `@/` alias in a
 * test-reachable import chain flips the test runner into esbuild bundle
 * mode and crashes on react-native Flow syntax.
 */
import type { TravelMode } from './nav';

// `zoom` only works with the Google provider; iOS Apple Maps (our default on
// iPhone) uses `altitude` and silently IGNORES zoom — without altitude the
// camera stayed pulled way out ("looks like a map, not a navigator").
// Driving: pulled in tight like Google nav ("a navigator, not a map").
export const DRIVE_NAV_CAMERA = { pitch: 55, zoom: 18, altitude: 250 } as const;
// Walking: even closer to street level so crossings/corners are readable.
export const WALK_NAV_CAMERA = { pitch: 60, zoom: 19, altitude: 130 } as const;

/** Idle (not driving) base camera used by the manual zoom-in button. */
export const IDLE_ZOOM_BASE = { zoom: 16, altitude: 500 } as const;

/**
 * "Overview" follow camera — the Google/Apple wide look: ~20 blocks visible,
 * still tilted enough that 3D building outlines render (Google draws
 * extruded buildings only when the camera has tilt), route reads clearly.
 * zoom for Google provider, altitude for iOS Apple Maps (which ignores zoom).
 */
export const OVERVIEW_NAV_CAMERA = { pitch: 45, zoom: 15, altitude: 2200 } as const;

/** Per-travel-mode follow camera used by every nav follow/recenter call. */
export function navCameraFor(mode: TravelMode, overview = false) {
  if (overview) return OVERVIEW_NAV_CAMERA;
  return mode === 'walking' ? WALK_NAV_CAMERA : DRIVE_NAV_CAMERA;
}

/**
 * Speed-adaptive follow camera (#google-parity): at highway speed the driver
 * needs to see further ahead, near maneuvers/city speed the classic tight
 * view returns. Pure function of the mode camera + speed so it's testable.
 * Overview and walking cameras are never speed-adjusted.
 *
 *   < 30 mph  → base (city view, unchanged historic behavior)
 *   30–55 mph → one level out
 *   > 55 mph  → two levels out (highway)
 */
export function speedAdaptiveNavCamera(
  base: { pitch: number; zoom: number; altitude: number },
  speedMph: number,
): { pitch: number; zoom: number; altitude: number } {
  if (!Number.isFinite(speedMph) || speedMph < 30) return base;
  const steps = speedMph > 55 ? 2 : 1;
  return {
    pitch: base.pitch,
    zoom: base.zoom - steps,
    altitude: Math.round(base.altitude * (steps === 2 ? 3 : 1.8)),
  };
}

/**
 * Manual zoom-in camera computed RELATIVE to the given base camera so the
 * zoom-in button is always strictly tighter than the current follow view
 * and can never zoom out (#zoom-in-zooms-out). Altitude floors at 60 m.
 */
export function zoomInCameraFrom(base: { zoom: number; altitude: number }): {
  zoom: number;
  altitude: number;
} {
  return { zoom: base.zoom + 1, altitude: Math.max(60, Math.round(base.altitude / 2)) };
}

/**
 * Widest view the manual zoom-out button may ever reach — the old fixed
 * "whole city" preset. Zoom-out steps toward this ceiling instead of
 * snapping to it.
 */
export const ZOOM_OUT_CEILING = { zoom: 12, altitude: 12000 } as const;

/**
 * Manual zoom-out camera computed RELATIVE to the given base camera — the
 * exact mirror of zoomInCameraFrom — so one tap steps out a level from the
 * mode's follow view (or idle view) instead of snapping to a far city-wide
 * preset. A walker at zoom 19 goes to 18, not 12. Clamped at ZOOM_OUT_CEILING
 * so repeated taps never zoom out past the old whole-city view.
 */
export function zoomOutCameraFrom(base: { zoom: number; altitude: number }): {
  zoom: number;
  altitude: number;
} {
  return {
    zoom: Math.max(ZOOM_OUT_CEILING.zoom, base.zoom - 1),
    altitude: Math.min(ZOOM_OUT_CEILING.altitude, Math.round(base.altitude * 2)),
  };
}
