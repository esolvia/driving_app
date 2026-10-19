/**
 * Pure helpers for the route-tab duration-delta badge.
 *
 * Extracted from RouteBottomSheet so the logic can be unit-tested against
 * production code without rendering the component.
 */

interface RouteWithDuration {
  durationSeconds: number;
}

/**
 * The route-tab state to expose while alternatives reload around a new primary
 * route (for example, immediately after a successful off-route reroute).
 *
 * Keeping only the fresh primary route makes every duration-delta badge hide
 * until at least one matching alternative arrives.
 */
export function beginRouteAlternativesReload<T extends RouteWithDuration>(primaryRoute: T): T[] {
  return [primaryRoute];
}
/**
 * The minimum durationSeconds across all alternatives.
 * Returns 0 when fewer than 2 alternatives are present (badge is hidden anyway).
 */
export function computeMinRouteDuration(alternatives: RouteWithDuration[]): number {
  if (alternatives.length < 2) return 0;
  return Math.min(...alternatives.map((r) => r.durationSeconds));
}

/**
 * Whether the duration-delta badge should be rendered for tab `tabIdx`.
 * Requires the tab to have a loaded route AND at least 2 alternatives total.
 * Hides while alternatives are refreshing so old traffic colours cannot flash
 * before the replacement durations arrive.
 */
export function showRouteBadge(
  tabIdx: number,
  alternatives: RouteWithDuration[],
  loadingAlternatives = false,
): boolean {
  if (loadingAlternatives) return false;
  const available = tabIdx < alternatives.length;
  return available && alternatives.length >= 2;
}

/**
 * Badge label for tab `tabIdx`.
 * The first route with the shortest duration is the only "fastest" route.
 * Later exact ties say "same time"; slower routes say "+N min" (rounded).
 */
export function routeBadgeText(tabIdx: number, alternatives: RouteWithDuration[]): string {
  const minDuration = computeMinRouteDuration(alternatives);
  const altRoute = alternatives[tabIdx];
  const deltaSec = altRoute ? altRoute.durationSeconds - minDuration : 0;
  if (deltaSec !== 0) return `+${Math.round(deltaSec / 60)} min`;

  const firstFastestIdx = alternatives.findIndex(
    (route) => route.durationSeconds === minDuration,
  );
  return tabIdx === firstFastestIdx ? 'fastest' : 'same time';
}

/** Green colour token — within 15% of fastest. */
export const BADGE_COLOR_GREEN = '#22c55e';
/** Amber colour token — between 15% and 40% slower. */
export const BADGE_COLOR_AMBER = '#f59e0b';
/** Red colour token — more than 40% slower. */
export const BADGE_COLOR_RED = '#ef4444';

/**
 * Badge colour for tab `tabIdx`.
 *   green  when ratio < 1.15  (within 15% of fastest)
 *   amber  when ratio < 1.40
 *   red    otherwise
 * Falls back to amber when the badge is not visible (guard matches component).
 */
export function routeBadgeColor(tabIdx: number, alternatives: RouteWithDuration[]): string {
  const minDuration = computeMinRouteDuration(alternatives);
  const altRoute = alternatives[tabIdx];
  if (!altRoute || alternatives.length < 2) return BADGE_COLOR_AMBER;
  const ratio = altRoute.durationSeconds / (minDuration || 1);
  if (ratio < 1.15) return BADGE_COLOR_GREEN;
  if (ratio < 1.4)  return BADGE_COLOR_AMBER;
  return BADGE_COLOR_RED;
}
