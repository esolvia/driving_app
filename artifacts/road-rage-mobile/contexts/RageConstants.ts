/**
 * Pure constants and types shared between RageContext and unit tests.
 *
 * This file has ZERO react-native / expo imports so the test runner
 * (tsx --test, which uses esbuild in bundle mode when resolving path aliases)
 * can import these values without pulling in the full React Native runtime.
 *
 * RageContext re-exports everything from here — callers should still import
 * from RageContext in application code; tests import from here directly.
 */

export type RageLevel = 1 | 2 | 3;

/** Total duration of Bad Day mode (1 hour). */
export const BAD_DAY_DURATION_MS = 60 * 60 * 1000;

/**
 * Minimum gap between two activateBadDayMode calls.
 * Rapid re-taps within this window are silently ignored so the driver
 * cannot accidentally reset the 1-hour timer by spam-tapping.
 */
export const BAD_DAY_ACTIVATION_COOLDOWN_MS = 30_000;
