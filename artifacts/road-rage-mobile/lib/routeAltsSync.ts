/**
 * Route-alternatives ↔ tab-selection sync helpers (#609).
 *
 * fetchRouteAlternatives is called again during reroutes/mid-trip refetches.
 * If a reload returns FEWER routes than before (e.g. 2 instead of 3), the
 * selected tab index could point at a slot that no longer exists, rendering
 * an undefined/stale duration. map.tsx routes every alternatives reload
 * through clampRouteIdx so the selection always lands on a real route, and
 * RouteAlternativesPicker builds its tab cards through buildRouteTabs so the
 * displayed label/time always come from the route at that index.
 *
 * NOTE: keep this file free of `@/` alias imports — it is test-reachable
 * (see esbuild alias bundling constraint).
 */
import { formatDistance, formatDuration, type RageRoute } from './nav';

/** Tab labels rendered by RouteAlternativesPicker, by index. */
export const ROUTE_LABELS = ['FASTEST', 'ALTERNATE', 'SCENIC DETOUR'];

/**
 * Clamp a selected route-tab index into the valid range for `count` loaded
 * alternatives. Used as a functional setState updater whenever the
 * alternatives array is replaced, so a reload that shrinks the set can never
 * leave the selection pointing past the end.
 */
export function clampRouteIdx(idx: number, count: number): number {
  if (count <= 0) return 0;
  return Math.min(Math.max(idx, 0), count - 1);
}

export interface RouteTab {
  label: string;
  /** Formatted duration string rendered on the card. */
  time: string;
  /** Raw seconds the card's time is derived from — must equal routes[i].durationSeconds. */
  durationSeconds: number;
  distance: string;
  summary?: string;
}

/**
 * Build the presentation model RouteAlternativesPicker renders: one card per
 * loaded route, each showing ITS OWN route's duration — never another index's.
 */
export function buildRouteTabs(routes: RageRoute[]): RouteTab[] {
  return routes.map((r, i) => ({
    label: ROUTE_LABELS[i] ?? `ROUTE ${i + 1}`,
    time: formatDuration(r.durationSeconds),
    durationSeconds: r.durationSeconds,
    distance: formatDistance(r.distanceMeters),
    summary: r.summary,
  }));
}
