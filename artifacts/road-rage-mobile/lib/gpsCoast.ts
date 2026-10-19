// ---------------------------------------------------------------------------
// GPS-loss dead-reckoning coasting — pure state-machine helpers.
//
// Extracted from map.tsx so the logic is testable without a React context.
//
// Background: when GPS signal is lost (tunnel, garage, dead zone) the puck
// coasts along the route at the last known speed for up to GPS_COAST_MAX_MS.
// When a real fix returns, coasting must stop INSTANTLY and lastAlong must
// be re-derived from the real projection — not from the coasted value — so
// the puck snaps back to truth without a visible teleport gap on recovery.
//
// This module is purely functional: every function takes state and returns
// the NEXT state; callers store it back into refs and apply side-effects
// (setCarPos, speak, etc.).
//
// Pure module: only imports lib/routeProgress.ts (no react/@/ — esbuild
// test-alias rule).
// ---------------------------------------------------------------------------

import { pointAtAlong } from './routeProgress';
import type { LatLng } from './routeProgress';

// ── State ──────────────────────────────────────────────────────────────────

export interface CoastState {
  /** True while GPS has been declared lost and not yet recovered. */
  isLost: boolean;
  /**
   * Timestamp (Date.now()) when loss was first detected.
   * 0 when not lost. Used to cap the coasting window so we never invent a
   * position indefinitely.
   */
  coastStartAt: number;
}

export const INITIAL_COAST_STATE: CoastState = { isLost: false, coastStartAt: 0 };

// ── Coasting tick ──────────────────────────────────────────────────────────

export interface CoastTickInput {
  /** Current wall-clock ms (Date.now()). */
  now: number;
  /** Timestamp of last processed GPS fix. 0 = no first fix yet. */
  lastGpsFixAt: number;
  /** Last valid speed in mph (from GPS). */
  prevSpeedMph: number;
  /** Driver's last known along-route distance in meters. */
  lastAlongMeters: number | undefined;
  /** Route polyline coordinates. */
  coords: LatLng[];
  /** Cumulative distances matching coords (from buildRouteProgress). */
  cum: number[];
  /** Total route length in meters. */
  totalMeters: number;
  /** How stale a fix must be before loss is declared (ms). */
  GPS_LOST_AFTER_MS: number;
  /** Maximum coasting window (ms). Beyond this the puck freezes. */
  GPS_COAST_MAX_MS: number;
}

export interface CoastTickResult {
  /** Updated state — store back into the ref. */
  nextState: CoastState;
  /**
   * New along-route meters for the puck.
   * null means "no movement this tick" (fresh fix / cap exceeded / stationary).
   */
  nextAlongMeters: number | null;
  /**
   * New geographic position for the puck.
   * null when nextAlongMeters is null.
   */
  nextPosition: LatLng | null;
  /**
   * True on exactly the FIRST tick that detects loss — caller should speak
   * "GPS signal lost" and show the banner.
   */
  announceLost: boolean;
}

const NO_MOVE = (state: CoastState): CoastTickResult => ({
  nextState: state,
  nextAlongMeters: null,
  nextPosition: null,
  announceLost: false,
});

/**
 * One watchdog tick (called every 2 s by the GPS-loss interval in map.tsx).
 *
 * Key invariant: when `now - lastGpsFixAt <= GPS_LOST_AFTER_MS` the fix is
 * fresh and NOTHING in this function does anything — coasting stops the
 * instant the fix handler updates `lastGpsFixAt`.
 */
export function coastTick(state: CoastState, input: CoastTickInput): CoastTickResult {
  const {
    now, lastGpsFixAt, prevSpeedMph, lastAlongMeters,
    coords, cum, totalMeters,
    GPS_LOST_AFTER_MS, GPS_COAST_MAX_MS,
  } = input;

  // No first fix yet — cold GPS start, not a signal loss.
  if (!lastGpsFixAt) return NO_MOVE(state);

  const age = now - lastGpsFixAt;

  // ── KEY INVARIANT: fresh fix → coasting is completely idle ────────────────
  // The GPS fix handler updates `lastGpsFixAt` to Date.now() before any other
  // processing, so the very next tick here finds age ≤ GPS_LOST_AFTER_MS and
  // exits without touching lastAlong or the puck position.
  if (age <= GPS_LOST_AFTER_MS) return NO_MOVE(state);

  // First detection of loss in this episode.
  if (!state.isLost) {
    return {
      nextState: { isLost: true, coastStartAt: now },
      nextAlongMeters: null,
      nextPosition: null,
      announceLost: true,   // caller speaks "GPS signal lost" ONCE
    };
  }

  // Cap exceeded — stop inventing a position.
  if (now - state.coastStartAt > GPS_COAST_MAX_MS) return NO_MOVE(state);

  // Stationary or unknown speed — nothing to dead-reckon.
  const speedMs = prevSpeedMph / 2.237;
  if (speedMs < 1 || lastAlongMeters == null) return NO_MOVE(state);

  // Advance puck: 2 s × speed (matches the 2 s tick interval).
  const nextAlong = Math.min(lastAlongMeters + speedMs * 2, totalMeters);
  const pt = pointAtAlong(coords, cum, nextAlong);
  if (!pt) return NO_MOVE(state);

  return {
    nextState: state,          // isLost stays true until a real fix arrives
    nextAlongMeters: nextAlong,
    nextPosition: pt,
    announceLost: false,
  };
}

// ── GPS fix handler hook ───────────────────────────────────────────────────

export interface FixReceivedResult {
  /** Updated state — store back into the ref. */
  nextState: CoastState;
  /**
   * True when this fix is recovering from a loss episode. Caller speaks
   * "GPS is back" ONCE and clears the banner.
   *
   * One-shot guarantee: `isLost` is immediately set to false, so any
   * subsequent fix in the same episode returns wasLost=false.
   */
  wasLost: boolean;
}

/**
 * Call this at the top of the GPS fix handler (before any position math).
 *
 * After this returns, the caller proceeds with the real GPS position and calls
 * `projectAlongRoute(realPos, ...)` — which re-derives `lastAlong` from the
 * actual projection, discarding whatever the coasting ticks accumulated.
 * That is the mechanism that prevents a recovery teleport.
 */
export function onGpsFixReceived(state: CoastState): FixReceivedResult {
  if (!state.isLost) return { nextState: state, wasLost: false };
  return { nextState: INITIAL_COAST_STATE, wasLost: true };
}
