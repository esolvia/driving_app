/**
 * Pure helpers for the route-peek feature in RouteBottomSheet.
 *
 * Extracted here so they can be unit-tested without importing any
 * React Native modules. RouteBottomSheet.tsx imports and uses these
 * functions directly — any change to the behaviour here will
 * immediately affect the rendered component and break the tests.
 */

/**
 * Returns the new peekIdx that the tab-press handler should apply.
 *
 * Mirrors the exact branch order of the onPress closure in RouteBottomSheet:
 *   if (!available) return currentPeekIdx;   // disabled tab → no change
 *   if (active)     return null;              // active tab  → collapse peek
 *   return peeking ? null : tabIdx;           // non-active  → toggle peek
 */
export function computeNextPeekIdx(
  tabIdx: number,
  alternativesCount: number,
  currentPeekIdx: number | null,
  selectedRouteIdx: number,
): number | null {
  const available = tabIdx < alternativesCount;
  if (!available) return currentPeekIdx;
  const active  = tabIdx === selectedRouteIdx;
  if (active) return null;
  const peeking = tabIdx === currentPeekIdx;
  return peeking ? null : tabIdx;
}

/**
 * Returns whether the peek panel should be rendered.
 *
 * Mirrors: peekIdx !== null && routeAlternatives[peekIdx] !== undefined
 */
export function isPeekPanelVisible(
  peekIdx: number | null,
  alternativesCount: number,
): boolean {
  return peekIdx !== null && peekIdx < alternativesCount;
}

/**
 * Returns the route index and cleared peekIdx produced by the
 * "Use this route" commit handler.
 *
 * Mirrors:
 *   const idx = peekIdx;
 *   setPeekIdx(null);
 *   onSelectRoute?.(idx);
 */
export function computeCommitResult(peekIdx: number): {
  newPeekIdx: null;
  committedIdx: number;
} {
  return { newPeekIdx: null, committedIdx: peekIdx };
}

/** The subset of RageRoute fields the delta line reads. */
export interface PeekDeltaRoute {
  durationSeconds: number;
  distanceMeters: number;
}

/** Pre-formatted delta line data, or null when the delta must be hidden. */
export interface PeekDeltaInfo {
  minStr: string;
  distStr: string;
  color: string;
  text: string;
}

/**
 * Formats the peek-delta line and colour for two routes. The three-argument
 * overload also accepts the alternatives array and returns null when either
 * indexed route is missing, so partial/stale alternative state cannot crash
 * the peek panel.
 */
export function computePeekDelta(
  peekRoute: PeekDeltaRoute,
  activeRoute: PeekDeltaRoute,
): PeekDeltaInfo;
export function computePeekDelta(
  alternatives: ReadonlyArray<PeekDeltaRoute | undefined>,
  selectedRouteIdx: number,
  peekIdx: number,
): PeekDeltaInfo | null;
export function computePeekDelta(
  routeOrAlternatives: PeekDeltaRoute | ReadonlyArray<PeekDeltaRoute | undefined>,
  activeRouteOrSelectedIdx: PeekDeltaRoute | number,
  peekIdx?: number,
): PeekDeltaInfo | null {
  let activeRoute: PeekDeltaRoute | undefined;
  let peekRoute: PeekDeltaRoute | undefined;

  if (Array.isArray(routeOrAlternatives)) {
    activeRoute = routeOrAlternatives[activeRouteOrSelectedIdx as number];
    peekRoute = routeOrAlternatives[peekIdx as number];
  } else {
    peekRoute = routeOrAlternatives as PeekDeltaRoute;
    activeRoute = activeRouteOrSelectedIdx as PeekDeltaRoute;
  }

  if (!activeRoute || !peekRoute) return null;

  const deltaSec = peekRoute.durationSeconds - activeRoute.durationSeconds;
  const deltaMeters = peekRoute.distanceMeters - activeRoute.distanceMeters;
  const deltaMinAbs = Math.round(Math.abs(deltaSec) / 60);
  const deltaMiAbs = Math.abs(deltaMeters / 1609.344);

  // Derive the sign from the raw delta, then apply it to the rounded absolute
  // magnitude. This preserves "-0 min" for a route that is under 30s faster.
  const minSign = deltaSec >= 0 ? '+' : '-';
  const distSign = deltaMeters >= 0 ? '+' : '-';
  const minStr = `${minSign}${deltaMinAbs} min`;
  const distStr = `${distSign}${deltaMiAbs < 0.1 ? deltaMiAbs.toFixed(2) : deltaMiAbs.toFixed(1)} mi`;

  const ratio = peekRoute.durationSeconds / (activeRoute.durationSeconds || 1);
  const color = deltaSec < 0
    ? '#22c55e'
    : ratio < 1.15
    ? '#22c55e'
    : ratio < 1.4
    ? '#f59e0b'
    : '#ef4444';

  return { minStr, distStr, color, text: `${minStr} · ${distStr} vs selected route` };
}
