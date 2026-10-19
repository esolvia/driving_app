/**
 * Pure helpers for the BadDayButton countdown strip.
 * Extracted here so they can be unit-tested without a React Native environment.
 */

/** Total Bad Day duration in minutes — must match BAD_DAY_DURATION_MS / 60_000. */
export const TOTAL_MINUTES = 60;

export const COLOR_FULL   = '#2dd4bf'; // teal  — plenty of time
export const COLOR_WARN   = '#f59e0b'; // amber — last ~15 min
export const COLOR_URGENT = '#ef4444'; // red   — last ~5 min

/** Linear-interpolate between two hex colours. `t` is clamped to [0, 1]. */
export function lerpHex(from: string, to: string, t: number): string {
  const h = (s: string, o: number) => parseInt(s.slice(o, o + 2), 16);
  const r = Math.round(h(from, 1) + (h(to, 1) - h(from, 1)) * t);
  const g = Math.round(h(from, 3) + (h(to, 3) - h(from, 3)) * t);
  const b = Math.round(h(from, 5) + (h(to, 5) - h(from, 5)) * t);
  return `rgb(${r},${g},${b})`;
}

/**
 * Returns the strip colour for a given `minutesLeft` value.
 *
 * Thresholds:
 *  > 15 min  → teal  (COLOR_FULL)
 *  5–15 min  → interpolated teal → amber
 *  ≤ 5 min   → interpolated amber → red (COLOR_URGENT at 0)
 */
export function countdownColor(minutesLeft: number): string {
  if (minutesLeft <= 5)  return lerpHex(COLOR_WARN, COLOR_URGENT, 1 - minutesLeft / 5);
  if (minutesLeft <= 15) return lerpHex(COLOR_FULL, COLOR_WARN,   1 - (minutesLeft - 5) / 10);
  return COLOR_FULL;
}

/**
 * Compute the strip width fraction (0–1) for a given `minutesLeft`.
 * This is the value animated toward by the Animated.timing call.
 */
export function stripWidthFraction(minutesLeft: number): number {
  return Math.max(0, Math.min(1, minutesLeft / TOTAL_MINUTES));
}

/**
 * Half-cycle duration for the scale pulse animation.
 * Interpolates linearly: 900 ms at TOTAL_MINUTES → 350 ms at 0 min.
 * minutesLeft is clamped to [0, TOTAL_MINUTES].
 */
export function pulseDuration(minutesLeft: number): number {
  const clamped = Math.max(0, Math.min(TOTAL_MINUTES, minutesLeft));
  return Math.round(350 + (900 - 350) * (clamped / TOTAL_MINUTES));
}
