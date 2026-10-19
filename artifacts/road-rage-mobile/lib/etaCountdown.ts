/**
 * Wall-clock ETA countdown helper.
 *
 * Extracted as a pure function so it can be unit-tested without a React
 * renderer. The component feeds it into `setRemainingSeconds(tickCountdown)`
 * inside a 1-second setInterval that runs for the duration of any active drive.
 * GPS ticks reset remainingSeconds to an authoritative value; the interval just
 * keeps the display accurate between ticks (e.g. when the app is backgrounded).
 */

/**
 * Decrement a remaining-seconds counter by one tick, clamping at zero.
 *
 * @param current  the current value of remainingSeconds state
 * @returns        `Math.max(0, current - 1)`
 */
export function tickCountdown(current: number): number {
  return Math.max(0, current - 1);
}
