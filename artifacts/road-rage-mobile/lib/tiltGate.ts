/**
 * Tilt-up gate for the walking AR view (#1169).
 *
 * Turns raw device-pitch samples into a debounced open/close decision for the
 * full-screen camera "point me" view: raise the phone upright → open, lower
 * it back toward flat → close. Hysteresis (different open/close thresholds)
 * plus a consecutive-sample requirement stops the view from flapping when the
 * pitch hovers near a threshold mid-stride.
 *
 * Manual close is respected via `suppress`: after the user closes the view by
 * hand while the phone is still raised, the gate refuses to re-open until the
 * phone has come back DOWN below the close threshold once (a full
 * down-then-up cycle). Without this, the view would pop right back open the
 * tick after the user dismissed it.
 *
 * NOTE: keep this file free of ALL imports — any `@/` alias in a
 * test-reachable import chain flips the test runner into esbuild bundle mode
 * and crashes on react-native Flow syntax. Pure math only.
 */

/** Open when pitch rises above this (phone near upright). */
export const TILT_OPEN_DEG = 55;
/** Close when pitch falls below this (phone lowered toward flat). */
export const TILT_CLOSE_DEG = 35;
/** Consecutive samples past a threshold required before switching. */
export const TILT_SAMPLES = 2;
/**
 * Ear-position roll threshold (degrees).  DeviceMotion gamma measures how far
 * the phone has rolled sideways from upright portrait (0° = facing you,
 * ±90° = laid flat on its side).  When the phone is held to the ear during a
 * call the roll typically exceeds ±55°, while AR "point me" usage keeps the
 * phone in near-portrait orientation (|gamma| well below this threshold).
 * nextTiltState uses this constant as the default for its `earPositionBlocked`
 * calculation — callers compute `Math.abs(gammaDeg) > EAR_GAMMA_DEG` and pass
 * the result as the third argument.
 */
export const EAR_GAMMA_DEG = 55;

export interface TiltGateState {
  /** Whether the AR view should be open. */
  open: boolean;
  /** Consecutive samples above TILT_OPEN_DEG while closed. */
  upCount: number;
  /** Consecutive samples below TILT_CLOSE_DEG while open. */
  downCount: number;
  /** Manual-close latch: no re-open until pitch drops below TILT_CLOSE_DEG. */
  suppressed: boolean;
}

export const TILT_GATE_INITIAL: TiltGateState = {
  open: false,
  upCount: 0,
  downCount: 0,
  suppressed: false,
};

/**
 * Device pitch in degrees from a DeviceMotion rotation beta (radians).
 * ~0° = phone flat on its back, ~90° = upright portrait facing you.
 */
export function pitchDegFromBeta(betaRad: number): number {
  return (betaRad * 180) / Math.PI;
}

/**
 * Advance the gate with one pitch sample.  Pure — returns the next state.
 *
 * @param earPositionBlocked  Pass `true` when the phone's roll (gamma) angle
 *   exceeds EAR_GAMMA_DEG — the phone is held sideways to the ear during a
 *   call.  While blocked the gate is forced closed and the up-count is reset
 *   so the AR view can never open mid-call even if pitch > TILT_OPEN_DEG.
 *   Callers compute `Math.abs(gammaDeg) > EAR_GAMMA_DEG` from the same
 *   DeviceMotion sample that provides pitchDeg (no separate native sensor
 *   required).  Once the roll returns below the threshold the gate resumes
 *   normal hysteresis from its current (closed) state.
 */
export function nextTiltState(
  s: TiltGateState,
  pitchDeg: number,
  earPositionBlocked = false,
): TiltGateState {
  // Ear-position suppression: phone rolled sideways (held to ear during call).
  // Force closed and wipe the up-count so no open-credit accumulates.
  if (earPositionBlocked) {
    if (s.open) return { open: false, upCount: 0, downCount: 0, suppressed: false };
    // Already closed — just clear any accumulated up-count.
    return s.upCount === 0 ? s : { ...s, upCount: 0 };
  }

  // The down-cycle that clears a manual-close latch.
  if (s.suppressed) {
    if (pitchDeg < TILT_CLOSE_DEG) {
      return { ...TILT_GATE_INITIAL };
    }
    return s;
  }
  if (!s.open) {
    if (pitchDeg > TILT_OPEN_DEG) {
      const upCount = s.upCount + 1;
      if (upCount >= TILT_SAMPLES) return { open: true, upCount: 0, downCount: 0, suppressed: false };
      return { ...s, upCount };
    }
    return s.upCount === 0 ? s : { ...s, upCount: 0 };
  }
  // open
  if (pitchDeg < TILT_CLOSE_DEG) {
    const downCount = s.downCount + 1;
    if (downCount >= TILT_SAMPLES) return { open: false, upCount: 0, downCount: 0, suppressed: false };
    return { ...s, downCount };
  }
  return s.downCount === 0 ? s : { ...s, downCount: 0 };
}

/** User closed the view by hand — hold it closed until a full down-then-up cycle. */
export function suppressTiltGate(s: TiltGateState): TiltGateState {
  return { open: false, upCount: 0, downCount: 0, suppressed: true };
}
