/**
 * Pure decision logic for the camera-layer pan refetch (map.tsx
 * handleCameraRegionChange). Extracted so the return-to-route behavior is
 * unit-testable:
 *
 *  - No fetch while the center stays inside the last fetched bbox — UNLESS the
 *    driver has returned onto the route while the loaded camera set doesn't
 *    cover it (an off-route view bbox can overlap the route, so "inside the
 *    last bbox" does not imply "route cameras are loaded").
 *  - Back on route → fetch the ROUTE bbox (restores the route-area cameras and
 *    lets the per-route count badges recompute against a route-covering set).
 *  - Otherwise → fetch a padded, clamped box around the new view center.
 *
 * NOTE: keep this file free of `@/` imports — it is imported from tests, and
 * any `@/` alias in the import chain flips the test runner into bundle mode.
 */

export type CameraBbox = {
  minLat: number;
  minLon: number;
  maxLat: number;
  maxLon: number;
};

export type CameraPanRegion = {
  latitude: number;
  longitude: number;
  latitudeDelta: number;
  longitudeDelta: number;
};

const inside = (lat: number, lon: number, b: CameraBbox): boolean =>
  lat >= b.minLat && lat <= b.maxLat && lon >= b.minLon && lon <= b.maxLon;

/**
 * Tracks the camera-layer fetch sequence AND the in-flight fetch's target, so
 * the pan decision can be made against what will be shown when the pending
 * request lands — not against the already-superseded last-success state.
 *
 * Race this prevents: an off-route pan fetch starts; the driver returns onto
 * the route BEFORE it resolves. The last-success refs still describe the old
 * route fetch, so a naive decision early-exits as "already covered" — then the
 * off-route response lands and replaces the cameras with another city's set,
 * with no later region event to trigger a restore. Feeding the pending target
 * into the decision makes the return issue a route-bbox fetch whose newer seq
 * cancels the stale off-route response.
 */
export function createCameraFetchTracker() {
  let seq = 0;
  let pending: { bbox: CameraBbox; coversRoute: boolean } | null = null;
  return {
    /** Start a fetch toward `target`; returns its seq token. */
    begin(target: { bbox: CameraBbox; coversRoute: boolean }): number {
      pending = { bbox: { ...target.bbox }, coversRoute: target.coversRoute };
      return ++seq;
    },
    /** True while `s` is still the newest request (responses else discard). */
    isCurrent(s: number): boolean {
      return s === seq;
    },
    /** Mark request `s` settled (success or failure); clears pending if newest. */
    settle(s: number): void {
      if (s === seq) pending = null;
    },
    /** The in-flight fetch's target, if one is still pending. */
    getPending(): { bbox: CameraBbox; coversRoute: boolean } | null {
      return pending;
    },
  };
}

export type CameraFetchTracker = ReturnType<typeof createCameraFetchTracker>;

export function decideCameraPanFetch(args: {
  region: CameraPanRegion;
  /** bbox of the most recent successful camera fetch, if any */
  lastBbox: CameraBbox | null;
  /** the route-covering bbox (computeCameraBbox), if computable */
  routeBbox: CameraBbox | null;
  /** whether the currently loaded camera set covers the route */
  coversRoute: boolean;
}): { bbox: CameraBbox; coversRoute: boolean } | null {
  const { region, lastBbox, routeBbox, coversRoute } = args;
  const { latitude, longitude } = region;

  const backOnRoute = !!routeBbox && inside(latitude, longitude, routeBbox);
  // A return onto the route while the loaded set is off-route must refetch
  // even if the center is still inside the last (overlapping) view bbox.
  const needsRouteRestore = backOnRoute && !coversRoute;

  if (!needsRouteRestore && lastBbox && inside(latitude, longitude, lastBbox)) {
    return null; // still inside the fetched area — nothing to do.
  }

  if (backOnRoute) {
    return { bbox: routeBbox!, coversRoute: true };
  }

  // Padded box around the new view, clamped to the server's 2°-per-side cap
  // (half-span capped at 1°, same as computeCameraBbox's clamp).
  const halfLat = Math.min(Math.max(region.latitudeDelta / 2 + 0.02, 0.05), 1);
  const halfLon = Math.min(Math.max(region.longitudeDelta / 2 + 0.02, 0.05), 1);
  return {
    bbox: {
      minLat: latitude - halfLat,
      maxLat: latitude + halfLat,
      minLon: longitude - halfLon,
      maxLon: longitude + halfLon,
    },
    coversRoute: false,
  };
}
