/**
 * Walking direction arrow math ("live view" style, #walk-arrow).
 *
 * Shared by two surfaces:
 *  - WalkCompassView: full-screen camera passthrough + big compass arrow
 *  - the small arrow badge hovering over the map in walking mode
 *
 * rotation = bearing(you → next waypoint) − direction the phone is facing.
 * When you face the right way the arrow points straight up. No AR anchoring —
 * it's a smart compass, which is all a walking arrow actually needs.
 *
 * NOTE: keep this file free of `@/` imports — any `@/` alias in a
 * test-reachable import chain flips the test runner into esbuild bundle
 * mode and crashes on react-native Flow syntax.
 */

export interface LatLon {
  latitude: number;
  longitude: number;
}

export interface WalkStep {
  lat: number;
  lon: number;
  instruction?: string;
}

/** Great-circle initial bearing from `from` to `to`, degrees 0-360 (0 = north). */
export function walkBearing(from: LatLon, to: LatLon): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLon = toRad(to.longitude - from.longitude);
  const lat1 = toRad(from.latitude);
  const lat2 = toRad(to.latitude);
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  const deg = (Math.atan2(y, x) * 180) / Math.PI;
  return (deg + 360) % 360;
}

/**
 * Screen rotation for the arrow, degrees. 0 = arrow points up (you're facing
 * the right way); positive = turn clockwise/right. Normalized to (-180, 180]
 * so the arrow always turns the SHORT way round.
 */
export function arrowRotationDeg(deviceHeadingDeg: number, bearingToTargetDeg: number): number {
  let r = (bearingToTargetDeg - deviceHeadingDeg) % 360;
  if (r > 180) r -= 360;
  if (r <= -180) r += 360;
  return r;
}

/** Straight-line meters between two points (haversine). */
export function metersBetween(a: LatLon, b: LatLon): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

/**
 * Standing-on-it threshold: a step closer than this is behind/underfoot, so
 * the arrow aims at the NEXT one — mirroring how Live View flips to the next
 * instruction as you reach a corner.
 */
export const ARRIVE_AT_STEP_M = 8;

/**
 * The route-progress cursor (nextStepIdx) advances as soon as a maneuver is
 * within ~80 m (map.tsx pre-announces the turn), so the turn you're WALKING
 * TOWARD is often at index nextStepIdx-1. Must match map.tsx's advance
 * threshold or the arrow skips the imminent corner and points past it.
 */
export const STEP_LOOKBACK_M = 80;

/** Absolute angular difference between two bearings, degrees 0-180. */
export function angularDiff(aDeg: number, bDeg: number): number {
  return Math.abs(((aDeg - bDeg + 540) % 360) - 180);
}

export interface WalkTarget {
  point: LatLon;
  distanceM: number;
  instruction?: string;
  /**
   * Index into the steps array for the targeted maneuver, or -1 when the
   * arrow is pointing at the destination itself (no step instruction).
   * Used by the AR view to deduplicate per-step speech.
   */
  stepIdx: number;
}

/**
 * Pick the point the arrow should aim at: the imminent maneuver (which may be
 * one BEHIND the pre-announce cursor — see STEP_LOOKBACK_M), then the next
 * route step that isn't underfoot, falling back to the destination itself.
 * A looked-back step is dropped once it's roughly OPPOSITE the following
 * waypoint (angular diff > 120°) — that means you already rounded the corner
 * and the arrow must not point backwards.
 */
export function pickWalkTarget(
  steps: readonly WalkStep[],
  pos: LatLon,
  destination: LatLon,
  nextStepIdx: number,
): WalkTarget | null {
  const cursor = Math.max(0, nextStepIdx);
  // Imminent maneuver the cursor already skipped past (pre-announce).
  const prevIdx = cursor - 1;
  if (prevIdx >= 0) {
    const prev = { latitude: steps[prevIdx].lat, longitude: steps[prevIdx].lon };
    const d = metersBetween(pos, prev);
    if (d >= ARRIVE_AT_STEP_M && d < STEP_LOOKBACK_M) {
      const follow =
        prevIdx + 1 < steps.length
          ? { latitude: steps[prevIdx + 1].lat, longitude: steps[prevIdx + 1].lon }
          : destination;
      const behind = angularDiff(walkBearing(pos, prev), walkBearing(pos, follow)) > 120;
      if (!behind) return { point: prev, distanceM: d, instruction: steps[prevIdx].instruction, stepIdx: prevIdx };
    }
  }
  for (let i = cursor; i < steps.length; i++) {
    const point = { latitude: steps[i].lat, longitude: steps[i].lon };
    const distanceM = metersBetween(pos, point);
    if (distanceM >= ARRIVE_AT_STEP_M) return { point, distanceM, instruction: steps[i].instruction, stepIdx: i };
  }
  const distanceM = metersBetween(pos, destination);
  if (distanceM >= ARRIVE_AT_STEP_M) return { point: destination, distanceM, stepIdx: -1 };
  return null; // you're there
}

/** Human label for the arrow badge, e.g. "100 ft" / "0.3 mi". */
export function walkDistanceLabel(meters: number): string {
  const feet = meters * 3.28084;
  if (feet < 900) return `${Math.max(10, Math.round(feet / 10) * 10)} ft`;
  return `${(meters / 1609.34).toFixed(1)} mi`;
}
