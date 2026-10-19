/**
 * rageOMeterColor — pure colour-tier helper for the Rage-O-Meter bar.
 *
 * Tiers (matching the bar thresholds in RageOMeter.tsx):
 *   0–24   green   #22c55e
 *   25–49  amber   #f59e0b
 *   50–74  orange  #f97316
 *   75–100 red     #ef4444
 *
 * `fillFraction` is the animated value (score / 100) used inside
 * `useAnimatedStyle`.  Keeping the function in terms of fillFraction means
 * the component and the tests use identical thresholds with no translation.
 */

export const TIER_GREEN  = '#22c55e';
export const TIER_AMBER  = '#f59e0b';
export const TIER_ORANGE = '#f97316';
export const TIER_RED    = '#ef4444';

/**
 * Return the bar colour for a given fill fraction (0–1).
 * Mirrors the conditional chain in RageOMeter's `useAnimatedStyle`.
 */
export function rageColor(fillFraction: number): string {
  'worklet';
  if (fillFraction < 0.25) return TIER_GREEN;
  if (fillFraction < 0.5)  return TIER_AMBER;
  if (fillFraction < 0.75) return TIER_ORANGE;
  return TIER_RED;
}

/**
 * Convenience wrapper: accepts a raw score (0–100) instead of a fraction.
 */
export function rageColorForScore(score: number): string {
  return rageColor(score / 100);
}
