// ---------------------------------------------------------------------------
// Along-route progress (#along-route).
//
// Navigation previously measured every distance as a straight line
// (haversine) from the GPS fix to a point — the next maneuver, the
// destination. On highways the road IS nearly a straight line, so guidance
// felt right; on city streets the crow-flies number is wrong the moment the
// route bends (a turn 400 m away along the road can be 120 m away through a
// building). Callout timing, step advancement, the HUD distance, and
// remaining-miles all inherited that error.
//
// This module measures the way real navigators do: project the driver onto
// the route polyline, then read distances ALONG the polyline.
//
// Pure module: only imports lib/nav.ts helpers (no react/@/ — esbuild
// test-alias rule).
// ---------------------------------------------------------------------------

import { haversineMeters } from './nav';

export interface LatLng {
  latitude: number;
  longitude: number;
}

export interface RouteProgress {
  /** Cumulative meters from route start to each polyline vertex. */
  cum: number[];
  /** Along-route meters from start to each step's maneuver point. */
  stepCum: number[];
  /** Total route length in meters (cum of last vertex). */
  totalMeters: number;
}

export interface RouteProjection {
  /** Driver's along-route meters from the route start. */
  alongMeters: number;
  /** Straight-line meters from the fix to the closest point on the route. */
  offRouteMeters: number;
}

/** Precompute cumulative vertex distances and each step's along-route
 *  position. Steps are matched to their nearest polyline vertex — provider
 *  maneuver points sit on (or within GPS noise of) the polyline. */
export function buildRouteProgress(
  coords: LatLng[],
  steps: { lat: number; lon: number }[],
): RouteProgress {
  const cum: number[] = new Array(coords.length).fill(0);
  for (let i = 1; i < coords.length; i++) {
    cum[i] = cum[i - 1]! + haversineMeters(coords[i - 1]!, coords[i]!);
  }
  const totalMeters = coords.length ? cum[coords.length - 1]! : 0;
  // Ordered matching: steps arrive in route order, so each step's vertex
  // search starts where the previous step landed. A self-overlapping route
  // (loop, out-and-back) has vertices from an EARLIER pass equally close to
  // a later step's maneuver point — global nearest would bind the step to
  // the wrong pass and corrupt every along-route distance built on it.
  let searchFrom = 0;
  const stepCum = steps.map((s) => {
    const p = { latitude: s.lat, longitude: s.lon };
    let best = searchFrom;
    let bestD = Infinity;
    for (let i = searchFrom; i < coords.length; i++) {
      const d = haversineMeters(p, coords[i]!);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    searchFrom = best;
    return cum[best] ?? 0;
  });
  return { cum, stepCum, totalMeters };
}

/** How far off the globally closest segment a progress-consistent candidate
 *  may be and still win. Covers GPS noise at crossings where two passes of a
 *  folded route are both "close". */
export const CONTINUITY_OFF_SLACK_METERS = 25;
/** Window around the previous along-position considered "consistent
 *  progress": generous forward allowance (fast driving + sparse fixes),
 *  small backward allowance (GPS jitter only). */
export const CONTINUITY_FORWARD_METERS = 600;
export const CONTINUITY_BACKWARD_METERS = 150;

/** Project a GPS fix onto the route polyline: closest segment wins; along
 *  distance = cumulative start of that segment + fraction along it.
 *
 *  `prevAlongMeters` (last fix's along-position) makes the projection
 *  stateful: on self-overlapping or closely parallel geometry, a candidate
 *  consistent with prior progress beats a globally-nearest candidate on the
 *  wrong pass, as long as it's nearly as close (see CONTINUITY_* consts).
 *  Without it, one noisy fix at a crossing could teleport progress to a
 *  later pass — retiring future callouts and corrupting remaining miles. */
export function projectAlongRoute(
  pos: LatLng,
  coords: LatLng[],
  cum: number[],
  prevAlongMeters?: number,
): RouteProjection {
  if (coords.length === 0) return { alongMeters: 0, offRouteMeters: Infinity };
  if (coords.length === 1) {
    return { alongMeters: 0, offRouteMeters: haversineMeters(pos, coords[0]!) };
  }
  let bestAlong = 0;
  let bestOff = Infinity;
  // Progress-consistent candidate (only tracked when prevAlongMeters given).
  let contAlong: number | null = null;
  let contOff = Infinity;
  for (let i = 0; i < coords.length - 1; i++) {
    const a = coords[i]!;
    const b = coords[i + 1]!;
    // Flat-earth projection (cos(lat) longitude scaling) — same approach as
    // lib/nav.ts distanceToSegment, but we also need the clamped fraction t.
    const cosLat = Math.cos((a.latitude * Math.PI) / 180);
    const ax = a.longitude * cosLat;
    const ay = a.latitude;
    const dx = b.longitude * cosLat - ax;
    const dy = b.latitude - ay;
    const lenSq = dx * dx + dy * dy;
    let t = 0;
    if (lenSq > 0) {
      t = Math.max(
        0,
        Math.min(1, ((pos.longitude * cosLat - ax) * dx + (pos.latitude - ay) * dy) / lenSq),
      );
    }
    const proj = {
      latitude: a.latitude + t * (b.latitude - a.latitude),
      longitude: a.longitude + t * (b.longitude - a.longitude),
    };
    const off = haversineMeters(pos, proj);
    const segLen = (cum[i + 1] ?? 0) - (cum[i] ?? 0);
    const along = (cum[i] ?? 0) + t * segLen;
    if (off < bestOff) {
      bestOff = off;
      bestAlong = along;
    }
    if (
      prevAlongMeters !== undefined &&
      along >= prevAlongMeters - CONTINUITY_BACKWARD_METERS &&
      along <= prevAlongMeters + CONTINUITY_FORWARD_METERS &&
      off < contOff
    ) {
      contOff = off;
      contAlong = along;
    }
  }
  // Prefer the progress-consistent candidate when it's nearly as close as
  // the global winner — the global winner may sit on the wrong pass of a
  // folded route.
  if (contAlong !== null && contOff <= bestOff + CONTINUITY_OFF_SLACK_METERS) {
    return { alongMeters: contAlong, offRouteMeters: contOff };
  }
  return { alongMeters: bestAlong, offRouteMeters: bestOff };
}

/** Along-route meters from the driver to a step's maneuver point.
 *  Negative = the maneuver is behind the driver. */
/**
 * Coordinate at an along-route distance (#bulletproofing): interpolates
 * between polyline vertices. Used by GPS-loss coasting to slide the puck
 * along the route at the last known speed. Clamps to the route ends.
 */
export function pointAtAlong(coords: LatLng[], cum: number[], alongMeters: number): LatLng | null {
  if (coords.length === 0 || cum.length !== coords.length) return null;
  if (coords.length === 1) return coords[0]!;
  const total = cum[cum.length - 1]!;
  const target = Math.max(0, Math.min(alongMeters, total));
  // Binary search for the first vertex at-or-past the target distance.
  let lo = 0;
  let hi = cum.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cum[mid]! < target) lo = mid + 1;
    else hi = mid;
  }
  if (lo === 0) return coords[0]!;
  const prev = coords[lo - 1]!;
  const next = coords[lo]!;
  const segLen = cum[lo]! - cum[lo - 1]!;
  if (segLen <= 0) return next;
  const t = (target - cum[lo - 1]!) / segLen;
  return {
    latitude: prev.latitude + (next.latitude - prev.latitude) * t,
    longitude: prev.longitude + (next.longitude - prev.longitude) * t,
  };
}

export function alongDistanceToStep(
  projection: RouteProjection,
  progress: RouteProgress,
  stepIdx: number,
): number {
  return (progress.stepCum[stepIdx] ?? 0) - projection.alongMeters;
}
