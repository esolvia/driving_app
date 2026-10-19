/**
 * Faster-route decision logic for the mid-trip traffic refresh (#google-parity).
 *
 * Every ~2.5 min the ETA refresh tick in app/map.tsx re-fetches the route in
 * live traffic. When that re-fetch shows the driver's CURRENT route is no
 * longer fastest — a meaningfully quicker alternative exists — the app must
 * react: surface a switch offer (banner) and speak a deterministic warning
 * prompt. This module holds the pure decision + switch-state logic so it can
 * be unit-tested directly; map.tsx consumes it inside the refresh tick and
 * acceptFasterRoute.
 *
 * NOTE: uses only relative imports — this file is test-reachable and @/ alias
 * imports would trigger esbuild bundle mode in tests (see memory).
 */
import type { RageRoute } from './nav';

/** Minimum saving (seconds) before a faster alternative is offered. */
export const FASTER_ROUTE_MIN_SAVING_SECONDS = 120;

export interface FasterRouteOffer {
  route: RageRoute;
  savedMin: number;
}

/**
 * Decide whether a traffic re-fetch has demoted the current route from
 * fastest.
 *
 * Comparison baseline (#608): the fresh traffic duration of the route the
 * driver is ON. That is located INSIDE the refreshed alternatives list by
 * summary — the single-route refresh (`fetchRoute` without alternatives)
 * returns Google's traffic-optimal route, which after a demotion is usually
 * the NEW fastest route, not the driver's current one, so its duration is
 * only a conservative fallback when the active route no longer appears among
 * the alternatives.
 *
 *   - candidates must have a summary, differ from the current route's
 *     summary, and not have been declined earlier this trip
 *   - the best (shortest-duration) candidate is offered only when it saves
 *     at least FASTER_ROUTE_MIN_SAVING_SECONDS vs the active route's fresh
 *     traffic duration
 * Returns the offer to surface, or null when the driver should be left alone.
 */
export function evaluateFasterRoute(
  alternatives: RageRoute[],
  currentSummary: string | undefined,
  fallbackCurrentDurationSeconds: number,
  declinedSummaries: ReadonlySet<string>,
): FasterRouteOffer | null {
  // Fresh measurement of the route the driver is actually on.
  const currentFresh = currentSummary
    ? alternatives.find((a) => a.summary === currentSummary)
    : undefined;
  const currentDurationSeconds = currentFresh
    ? currentFresh.durationSeconds
    : fallbackCurrentDurationSeconds;
  const best = alternatives
    .filter((a) => a.summary && a.summary !== currentSummary && !declinedSummaries.has(a.summary!))
    .sort((a, b) => a.durationSeconds - b.durationSeconds)[0];
  if (!best) return null;
  const savedSeconds = currentDurationSeconds - best.durationSeconds;
  if (savedSeconds < FASTER_ROUTE_MIN_SAVING_SECONDS) return null;
  return { route: best, savedMin: Math.round(savedSeconds / 60) };
}

/**
 * Whether the app should switch the driver AUTOMATICALLY when a re-fetch
 * demotes the current route from fastest (#608). Tab 0 is the FASTEST tab:
 * a driver on it has expressed exactly one preference — the fastest route —
 * so keeping them on a demoted route betrays that choice. Drivers who
 * deliberately picked another tab (NO TOLLS / HWY FREE) traded speed for a
 * constraint, so they get a consent prompt instead of a silent override.
 */
export function shouldAutoSwitchFasterRoute(selectedRouteIdx: number): boolean {
  return selectedRouteIdx === 0;
}

/** Deterministic spoken line for the automatic switch — never the AI quip endpoint. */
export function fasterRouteAutoSwitchPrompt(offer: FasterRouteOffer): string {
  return `Traffic shifted — ${offer.route.summary} is now fastest, saving about ${offer.savedMin} minute${offer.savedMin === 1 ? '' : 's'}. Switching you over.`;
}

/** Deterministic spoken warning for a faster-route offer — never the AI quip endpoint. */
export function fasterRoutePrompt(offer: FasterRouteOffer): string {
  return `Heads up — ${offer.route.summary} is about ${offer.savedMin} minute${offer.savedMin === 1 ? '' : 's'} faster right now. Tap switch if you want it.`;
}

/**
 * The tab index that must be selected when a faster route is installed.
 * Installing the route without moving the selection leaves the route tabs
 * highlighting the OLD route while navigation, ETA, and the spoken
 * confirmation are for the new one — and, for the FASTEST-tab auto-switch,
 * silently turns later refreshes into non-FASTEST (consent) behavior.
 * Locates the installed route inside the current alternatives by summary;
 * falls back to 0 because the refresh installs traffic-sorted alternatives,
 * where the offered (new fastest) route sits at index 0.
 */
export function fasterRouteSelectedIdx(
  alternatives: RageRoute[],
  installedRoute: RageRoute,
): number {
  const idx = alternatives.findIndex(
    (a) => a.summary && a.summary === installedRoute.summary,
  );
  return idx >= 0 ? idx : 0;
}

/**
 * The trip-progress state that must re-anchor when the driver accepts the
 * faster route. Consumed by acceptFasterRoute in map.tsx so the switch always
 * resets ETA/distance/step-index together (a partial reset leaves the HUD
 * lying about the new route).
 */
export function fasterRouteSwitchState(route: RageRoute): {
  remainingSeconds: number;
  remainingMeters: number;
  nextStepIdx: number;
} {
  return {
    remainingSeconds: route.durationSeconds,
    remainingMeters: route.distanceMeters,
    nextStepIdx: 0,
  };
}
