/**
 * Platform-agnostic constants extracted from RageContext so they can be
 * imported in Node.js test files without pulling in react-native.
 */

export type RageLevel = 1 | 2 | 3;

/** How long Bad Day mode lasts — 1 hour in ms */
export const BAD_DAY_DURATION_MS = 60 * 60 * 1000;

/**
 * Minimum gap between successive activations of Bad Day mode (ms).
 * Rapid re-taps within this window are silently ignored so the driver
 * can't accidentally reset the 1-hour timer by spam-tapping.
 * Deactivation (SHUT UP BITCH) is unaffected.
 */
export const BAD_DAY_ACTIVATION_COOLDOWN_MS = 30_000;
