/**
 * Pure helpers for the Rage-O-Meter event log.
 *
 * Extracted from app/map.tsx so the state logic can be unit-tested without
 * mounting a React component. map.tsx imports and delegates to these functions;
 * tests import from here directly.
 *
 * RageEvent is defined here (not imported from RageOMeter.tsx) so this module
 * has zero React-Native dependencies and can be loaded by Node.js test runners.
 * RageOMeter.tsx re-exports the same interface so the rest of the app uses one
 * canonical shape.
 */

/** A single rage-inducing event recorded during the current trip. */
export interface RageEvent {
  id: string;
  icon: string;
  label: string;
  pts: number;
  timestamp: number;
}

// ── score clamping ────────────────────────────────────────────────────────────

/** Clamp a rage score to the 0-100 range. */
export function clampRageScore(score: number): number {
  return Math.max(0, Math.min(100, score));
}

// ── event list update ─────────────────────────────────────────────────────────

/**
 * Pure state updater that matches the setRageEvents callback in map.tsx.
 * Prepends the new event and keeps only the 5 most recent entries.
 */
export function pushRageEvent(
  prev: RageEvent[],
  icon: string,
  label: string,
  pts: number,
): RageEvent[] {
  const ev: RageEvent = {
    id: `${Date.now()}-${Math.random()}`,
    icon,
    label,
    pts,
    timestamp: Date.now(),
  };
  return [ev, ...prev].slice(0, 5);
}

// ── trigger mappings ──────────────────────────────────────────────────────────

/**
 * Icon/label/pts for the wrong_turn trigger (fireEvent in map.tsx line 518).
 */
export const WRONG_TURN_EVENT = { icon: '🔄', label: 'Wrong turn', pts: 15 } as const;

/**
 * Icon and pts for the speeding trigger (map.tsx line 850).
 * Label is dynamic — use buildSpeedingLabel() to construct it.
 */
export const SPEEDING_EVENT_PTS = 10;
export const SPEEDING_EVENT_ICON = '💨';

/** Builds the speeding label that map.tsx inlines at line 850. */
export function buildSpeedingLabel(currentSpeedMph: number, speedLimitMph: number): string {
  return `Speeding ${Math.round(currentSpeedMph)} in ${speedLimitMph} mph zone`;
}

/**
 * Points awarded for ignoring a lane warning (map.tsx lines 1306-1308).
 * Escalates: 1st ignore → 8 pts, 2nd → 10 pts, 3rd+ → 12 pts.
 */
export function laneIgnorePoints(ignoreCount: number): number {
  return ignoreCount === 1 ? 8 : ignoreCount === 2 ? 10 : 12;
}

/** Icon used for lane-ignore events. */
export const LANE_IGNORE_EVENT_ICON = '⚠️';

/** Builds the lane-ignore label that map.tsx inlines at line 1309. */
export function buildLaneIgnoreLabel(ignoreCount: number): string {
  return `Ignored lane warning #${ignoreCount}`;
}

/**
 * Points awarded for the walking_pace event (map.tsx — fires after 10 s
 * sustained below SLOW_WALK_MPH during a walking trip).
 *
 * The event is intentionally 0 pts: it triggers an AI shame quip but must
 * NOT add rage score, because a single sluggish moment should not deny the
 * clean-run badge on an otherwise perfect walk.  This constant is exported
 * so tests can assert the value and catch any accidental future inflation.
 */
export const WALKING_PACE_EVENT_PTS = 0;

/**
 * Returns "Xs ago" for < 60 s elapsed, "Xm ago" for >= 60 s elapsed.
 * Used by the RageOMeter overlay to display how long ago each event occurred.
 * Extracted here (zero React-Native deps) so it can be unit-tested directly.
 */
export function relativeTime(timestamp: number, now: number): string {
  const diffSec = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  return `${Math.floor(diffSec / 60)}m ago`;
}

/**
 * Factory that encapsulates the 30-second timestamp-refresh timer used by the
 * RageOMeter overlay.
 *
 * Calling start():
 *   1. Immediately invokes onTick(Date.now()) so the overlay is fresh on open.
 *   2. Registers a setInterval that calls onTick(Date.now()) every 30 s.
 *
 * Calling stop() clears the interval so no ticks fire after the overlay closes.
 *
 * Extracted here (zero React-Native / React deps) so the lifecycle contract can
 * be unit-tested with Node's mock.timers without mounting a component.
 * RageOMeter.tsx imports and delegates to this factory; a regression in
 * either place will be caught by the tests.
 */
export function createTimestampTimer(onTick: (now: number) => void): {
  start: () => void;
  stop: () => void;
} {
  let timer: ReturnType<typeof setInterval> | null = null;
  return {
    start() {
      if (timer !== null) return;
      onTick(Date.now());
      timer = setInterval(() => onTick(Date.now()), 30_000);
    },
    stop() {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    },
  };
}

/**
 * Minimal AppState contract used to keep the timestamp timer platform-agnostic
 * and independently testable.
 */
export interface TimestampTimerAppState {
  currentState: string | null;
  addEventListener: (
    event: 'change',
    listener: (state: string) => void,
  ) => { remove: () => void };
}

/**
 * Manages a timestamp timer while the app is foregrounded.
 *
 * The timer starts only when the app is active, is stopped for background and
 * inactive transitions, and receives an immediate refresh on foregrounding.
 * stop() also removes the AppState listener, so closing the overlay cannot
 * leave a background subscription behind.
 */
export function createAppStateTimestampTimer(
  onTick: (now: number) => void,
  appState: TimestampTimerAppState,
): {
  start: () => void;
  stop: () => void;
} {
  const timer = createTimestampTimer(onTick);
  let subscription: { remove: () => void } | null = null;

  return {
    start() {
      if (subscription !== null) return;
      subscription = appState.addEventListener('change', (state) => {
        if (state === 'active') {
          timer.start();
        } else {
          timer.stop();
        }
      });
      if (appState.currentState === 'active') {
        timer.start();
      }
    },
    stop() {
      timer.stop();
      subscription?.remove();
      subscription = null;
    },
  };
}

// ── lane-warning step-advance clear ──────────────────────────────────────────

/**
 * Pure reducer for the laneWarnedStepRef step-advance clear.
 *
 * Mirrors the condition in app/map.tsx inside the "advance next step index"
 * forEach loop (line ~2224):
 *   if (laneWarnedStepRef.current === idx) laneWarnedStepRef.current = -1;
 *
 * Returns -1 when the driver navigated cleanly through the step that had an
 * active lane warning, otherwise returns laneWarnedStep unchanged.
 *
 * @param laneWarnedStep  Current value of laneWarnedStepRef (-1 = no warning).
 * @param passedStepIdx   The step index the driver just moved through.
 */
export function advanceLaneWarnedStep(
  laneWarnedStep: number,
  passedStepIdx: number,
): number {
  return laneWarnedStep === passedStepIdx ? -1 : laneWarnedStep;
}

// ── lane-warning reroute suppression guard ────────────────────────────────────

/**
 * Returns true when the lane-ignore rage penalty should fire on a reroute.
 *
 * The penalty is suppressed in two situations:
 *   1. No lane warning was active at the time of the reroute (laneWarnedStep === -1).
 *   2. A reroute already happened within the last 10 seconds — rapid back-to-back
 *      reroutes are GPS noise, not driver misbehaviour.
 *
 * Used by app/map.tsx inside the reroute block (lines 1974-1975).
 *
 * @param laneWarnedStep  Current value of laneWarnedStepRef (-1 = no active warning).
 * @param lastRerouteMs   Epoch ms of the most recent previous reroute (0 = never).
 * @param nowMs           Current epoch ms (defaults to Date.now(); injectable for tests).
 */
export function shouldFireLaneIgnorePenalty(
  laneWarnedStep: number,
  lastRerouteMs: number,
  nowMs: number = Date.now(),
): boolean {
  return laneWarnedStep !== -1 && nowMs - lastRerouteMs > 10_000;
}
