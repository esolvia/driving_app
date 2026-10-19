/**
 * Follow-camera pause logic for mid-drive manual pans.
 *
 * The nav follow camera re-centers on every GPS/sim tick. When the driver
 * drags the map to peek ahead, following pauses for FOLLOW_PAUSE_MS and then
 * auto-resumes on the next tick; tapping recenter resumes immediately.
 *
 * NOTE: zero imports on purpose — this file is test-reachable and must not
 * pull the @/ alias (or anything else) into the test import chain.
 */

/** How long a manual mid-drive pan pauses the follow camera before it
 *  auto-resumes on the next GPS/sim tick. Tapping recenter resumes early. */
export const FOLLOW_PAUSE_MS = 10_000;

/** Region-drift fallback for manual-pan detection: an onRegionChangeComplete
 *  that lands this far (meters) from the car while following can't be the
 *  follow camera's own animation — treat it as a manual pan. */
export const FOLLOW_PAN_DRIFT_METERS = 250;

/** A route fit is programmatic and can legitimately settle away from the car.
 *  Suppress the drift fallback briefly while that animation settles. */
export const PROGRAMMATIC_CAMERA_SETTLE_MS = 1_500;

export interface LatLng {
  latitude: number;
  longitude: number;
}

/** Great-circle distance in meters (local copy — keep this file import-free). */
function haversine(a: LatLng, b: LatLng): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

/** True while the follow camera should skip its per-tick animateCamera. */
export function isFollowPaused(now: number, pauseUntil: number): boolean {
  return now < pauseUntil;
}

/**
 * Region-settle fallback: decide whether an onRegionChangeComplete during an
 * active drive should be treated as a manual pan (→ pause following).
 *
 * The follow camera's own animations complete centered on the car, so a
 * region that settles far from the CURRENT car position while following must
 * be a manual pan. Callers MUST pass the live car position (updated
 * synchronously in the GPS/sim tick, not a value staled by React render
 * batching) or programmatic camera completions can be misclassified as pans.
 *
 * Returns false while already paused so a parked far-away view does not
 * extend the pause forever, or while a programmatic route fit is settling.
 */
export function shouldPauseFollowOnRegionSettle(args: {
  driveActive: boolean;
  now: number;
  pauseUntil: number;
  programmaticCameraUntil?: number;
  carPos: LatLng | null;
  region: LatLng;
}): boolean {
  const {
    driveActive, now, pauseUntil, programmaticCameraUntil = 0, carPos, region,
  } = args;
  if (!driveActive) return false;
  if (isFollowPaused(now, pauseUntil)) return false;
  if (now < programmaticCameraUntil) return false;
  if (!carPos) return false;
  return haversine(region, carPos) > FOLLOW_PAN_DRIFT_METERS;
}
