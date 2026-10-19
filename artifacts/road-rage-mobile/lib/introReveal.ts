/**
 * introReveal — timing constants and the once-per-cold-start claim for the
 * branded splash-to-map cinematic reveal (first-open wow moment).
 *
 * The reveal shows a full-screen branded overlay (same background as the OS
 * splash, so it reads as one continuous moment) while the map camera jumps to
 * a high-altitude view over the driver and then dives down to street level as
 * the overlay fades out. It plays at most once per cold start, is skippable
 * with a tap, and is skipped entirely when the OS reduce-motion setting is on.
 *
 * NOTE: no `@/` imports here — this file is imported by tests via relative
 * path, and any `@/` alias in a test's import chain triggers esbuild bundle
 * mode (react-native Flow syntax crash).
 */

/**
 * Minimum time the overlay stays fully opaque after mount (ms) — so a very
 * fast GPS fix doesn't make the logo flash for a blink before fading.
 */
export const INTRO_HOLD_MS = 500;
/** Overlay fade-out duration (ms). */
export const INTRO_FADE_MS = 900;
/**
 * Maximum time the overlay waits for a usable driver location before giving
 * up (ms). On timeout the reveal is abandoned: the overlay fades out with NO
 * camera cinematics, and the ordinary first-GPS auto-zoom handles framing
 * whenever location finally resolves. The branded dive never plays behind a
 * partially transparent or already-gone overlay.
 */
export const INTRO_MAX_WAIT_MS = 4000;
/** Camera dive duration from high altitude to street level (ms). */
export const INTRO_DIVE_MS = 1700;
/** Delay before the dive starts, so the instant high-altitude jump settles. */
export const INTRO_DIVE_DELAY_MS = 150;

/**
 * High-altitude starting camera, jumped to instantly while hidden behind the
 * opaque overlay. `zoom` drives Google/Leaflet; `altitude` drives Apple Maps
 * (which silently ignores zoom — see NAV_CAMERA note in map.tsx).
 */
export const INTRO_START_CAMERA = { zoom: 4, altitude: 2_500_000, pitch: 0, heading: 0 } as const;

/**
 * Final camera — identical framing to the ordinary first-GPS auto-zoom so the
 * intro ends exactly where a non-intro launch would.
 */
export const INTRO_END_CAMERA = { zoom: 15, altitude: 1600, pitch: 0, heading: 0 } as const;

let playedThisColdStart = false;

/**
 * Claim the one intro slot for this cold start. Returns true exactly once per
 * JS runtime; remounts of the map screen (navigation back, fast refresh) get
 * false so the reveal never replays until the app is fully restarted.
 */
export function claimIntroReveal(): boolean {
  if (playedThisColdStart) return false;
  playedThisColdStart = true;
  return true;
}

/** Test-only: reset the cold-start flag. */
export function resetIntroRevealForTest(): void {
  playedThisColdStart = false;
}

/**
 * The overlay fade is gated on the camera dive actually starting (location
 * ready + start camera set), never on a fixed clock. This helper computes how
 * long the fade should still be delayed once the dive begins, honoring the
 * minimum opaque hold: with a slow GPS the hold has already elapsed → fade
 * immediately (0); with an instant fix the fade waits out the remaining hold.
 */
export function introFadeDelayMs(elapsedSinceMountMs: number): number {
  return Math.max(0, INTRO_HOLD_MS - elapsedSinceMountMs);
}

/**
 * Which first-GPS zoom path to take when origin resolves. Cinematic ONLY while
 * the overlay is still up and un-interrupted — if the overlay already timed
 * out, was tapped away, or reduce-motion killed it, the camera must take the
 * ordinary auto-zoom (no globe-level jump is ever exposed).
 */
export function introZoomMode(
  introActive: boolean,
  introInterrupted: boolean,
): 'cinematic' | 'plain' {
  return introActive && !introInterrupted ? 'cinematic' : 'plain';
}

// ── Interrupt handling ─────────────────────────────────────────────────────────
// Both interrupt sources — user tap-skip AND the async reduce-motion check
// resolving true after the intro already started — must go through the SAME
// settle path. If GPS resolves first, the camera has already jumped to
// INTRO_START_CAMERA; merely suppressing the pending dive would strand the
// driver at the high-altitude view with no recovery (the auto-zoom effect has
// already marked itself complete).

type LatLng = { latitude: number; longitude: number };

export interface IntroInterruptDeps {
  /** Cancel the pending dive timer (no-op if it already fired or never ran). */
  clearDiveTimer: () => void;
  /** True once the first-GPS auto-zoom effect has run (camera was moved). */
  hasZoomed: boolean;
  /** Last-known origin, if GPS has resolved. */
  origin: LatLng | null;
  /** Camera driver (mapRef.animateCamera). */
  animateCamera: (
    config: { center: LatLng; zoom: number; altitude: number; pitch: number; heading: number },
    opts: { duration: number },
  ) => void;
}

/**
 * Settle the camera after the intro is interrupted: cancel any pending dive
 * and, if the camera was already moved to the high-altitude start, bring it
 * straight to the ordinary final framing. Safe to call when the intro never
 * touched the camera (GPS not yet resolved) — the normal auto-zoom path will
 * handle framing later.
 */
export function interruptIntro(deps: IntroInterruptDeps, durationMs: number): void {
  deps.clearDiveTimer();
  if (deps.hasZoomed && deps.origin) {
    deps.animateCamera({ center: deps.origin, ...INTRO_END_CAMERA }, { duration: durationMs });
  }
}

/**
 * A route preview is more useful than the launch cinematic: it needs to show
 * the complete trip immediately, rather than waiting for a street-level dive
 * centered on the driver. Run the interrupt synchronously before issuing the
 * fit so a pending intro timer can never animate over the route camera.
 */
export function interruptIntroForRouteFit(deps: {
  isIntroControllingCamera: () => boolean;
  interruptIntro: () => void;
}): void {
  if (deps.isIntroControllingCamera()) deps.interruptIntro();
}
