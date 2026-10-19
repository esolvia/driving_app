/**
 * Direction chevrons for the active route line (#1123) — Waze-style animated
 * flow indicators. react-native-maps has no animated polylines, so a small
 * number of chevron Markers are interpolated along the route ahead of the car
 * and their positions shift with a phase value on a slow tick. Everything here
 * is pure math (no imports, no @/ aliases) so it stays testable under the
 * node:test runner without triggering esbuild bundle mode.
 */

export interface LatLng {
  latitude: number;
  longitude: number;
}

export interface ChevronPoint extends LatLng {
  /** Compass bearing (0 = north) the chevron should point toward. */
  bearing: number;
  /** Stable key index (which spacing slot ahead of the car). */
  slot: number;
}

export interface ChevronConfig {
  enabled: boolean;
  /** Max number of chevrons rendered at once. */
  count: number;
  /** Meters between chevrons. */
  spacingMeters: number;
  /** Animation tick interval in ms (phase advances each tick). */
  tickMs: number;
}

/**
 * Effect budget by route size. Very long routes (huge coord arrays) disable
 * the effect entirely — interpolating over tens of thousands of points every
 * tick isn't worth it, and those zoom levels wouldn't show chevrons usefully
 * anyway. This is also the low-end escape hatch: callers may pass
 * `lowEnd: true` to force-disable.
 */
/**
 * Low-end hardware heuristic — fed from expo-device at the integration point
 * (map.tsx). Pure so it's testable without native modules. A device counts as
 * low-end when its RAM is under ~3GB or its performance year class is 2015 or
 * older; unknown values are treated as capable (don't punish simulators/web).
 */
export function isLowEndDevice(caps: {
  totalMemory?: number | null;
  deviceYearClass?: number | null;
}): boolean {
  const THREE_GB = 3 * 1024 * 1024 * 1024;
  if (typeof caps.totalMemory === 'number' && caps.totalMemory > 0 && caps.totalMemory < THREE_GB) {
    return true;
  }
  if (typeof caps.deviceYearClass === 'number' && caps.deviceYearClass > 0 && caps.deviceYearClass <= 2015) {
    return true;
  }
  return false;
}

export function chevronConfigFor(coordCount: number, lowEnd = false): ChevronConfig {
  if (lowEnd || coordCount < 2 || coordCount > 5000) {
    return { enabled: false, count: 0, spacingMeters: 0, tickMs: 0 };
  }
  // Fewer chevrons + slower tick on big routes to keep bridge traffic low.
  if (coordCount > 1500) {
    return { enabled: true, count: 4, spacingMeters: 180, tickMs: 800 };
  }
  return { enabled: true, count: 6, spacingMeters: 120, tickMs: 600 };
}

const R = 6371000;
function haversine(a: LatLng, b: LatLng): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

function bearing(a: LatLng, b: LatLng): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLon = toRad(b.longitude - a.longitude);
  const y = Math.sin(dLon) * Math.cos(toRad(b.latitude));
  const x =
    Math.cos(toRad(a.latitude)) * Math.sin(toRad(b.latitude)) -
    Math.sin(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/**
 * Cumulative distance (meters) from coords[0] to each vertex. Compute ONCE per
 * route (memoize on the coords array identity) — never per animation tick.
 */
export function buildCumulativeDistances(coords: LatLng[]): number[] {
  const out = new Array<number>(coords.length);
  let acc = 0;
  out[0] = 0;
  for (let i = 1; i < coords.length; i++) {
    acc += haversine(coords[i - 1], coords[i]);
    out[i] = acc;
  }
  return out;
}

/**
 * Interpolate chevron positions along the route AHEAD of the car.
 *
 * @param coords    full route polyline
 * @param cumDist   result of buildCumulativeDistances(coords)
 * @param startIdx  progress index nearest the car (traversedIdx)
 * @param phase     0..1 animation phase — chevrons slide forward as it grows
 * @param config    from chevronConfigFor()
 *
 * Uses a forward-walking cursor so total work per call is O(count + segments
 * walked), never a full-route scan.
 */
export function computeChevronPositions(
  coords: LatLng[],
  cumDist: number[],
  startIdx: number,
  phase: number,
  config: ChevronConfig,
): ChevronPoint[] {
  if (!config.enabled || coords.length < 2) return [];
  const total = cumDist[cumDist.length - 1];
  const base = cumDist[Math.min(startIdx, coords.length - 1)];
  const out: ChevronPoint[] = [];
  let seg = Math.max(1, startIdx); // cursor: index of segment END vertex
  for (let k = 0; k < config.count; k++) {
    // First chevron leads the car by half a spacing so it never sits under the puck.
    const d = base + config.spacingMeters * (0.5 + k + phase);
    if (d >= total) break;
    while (seg < coords.length - 1 && cumDist[seg] < d) seg++;
    const a = coords[seg - 1];
    const b = coords[seg];
    const segLen = cumDist[seg] - cumDist[seg - 1];
    const t = segLen > 0 ? (d - cumDist[seg - 1]) / segLen : 0;
    out.push({
      latitude: a.latitude + (b.latitude - a.latitude) * t,
      longitude: a.longitude + (b.longitude - a.longitude) * t,
      bearing: bearing(a, b),
      slot: k,
    });
  }
  return out;
}
