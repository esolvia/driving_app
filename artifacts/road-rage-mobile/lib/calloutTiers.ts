// ---------------------------------------------------------------------------
// Turn-callout tier decision (#city-callouts).
//
// The old GPS loop used pure window-membership tests (far [600,1000],
// near [actionBoundary,nearMax], action <actionBoundary). Two street-level
// failures fell out of that:
//   1. LATE: at ~1 fix/second a car can jump straight across a band between
//      fixes — the tier never fires, and the first thing the driver hears is
//      the action call at (or after) the corner.
//   2. TRIPLE-SPEAK: far, near, and action all say essentially the same
//      instruction. On short city blocks all three windows are crossed within
//      seconds, so the same turn is announced three times in a row.
//
// This module decides, per fix and per step, the ONE tier worth speaking now
// and which stale tiers to retire silently:
//   - Only the tier matching the CURRENT distance speaks; any outer tier that
//     was skipped or is no longer honest ("in about half a mile" when 300 m
//     out) is marked fired without speaking.
//   - Once the car is clearly receding from the maneuver point (passed it),
//     every unfired tier is retired silently — silence beats announcing a
//     turn the driver already made or missed.
//
// Pure module: no react/react-native/@/ imports (esbuild test-alias rule).
// ---------------------------------------------------------------------------

export const FAR_MIN_METERS = 600;
export const FAR_MAX_METERS = 1000;

/** Distance the car must climb back above its closest approach to a maneuver
 *  point before we call it "passed". Generous enough that GPS noise (~10-20 m)
 *  never retires a tier while the driver is still approaching. */
export const RECEDE_SLACK_METERS = 45;

export type CalloutTier = 'far' | 'near' | 'action';

export interface TierDecision {
  /** The single tier to speak now, or null for silence. */
  speak: CalloutTier | null;
  /** Tiers to mark fired WITHOUT speaking (skipped/stale/passed). */
  retire: CalloutTier[];
}

export function decideCalloutTier(params: {
  /** Straight-line meters from current fix to the maneuver point. */
  dist: number;
  /** Closest approach seen so far for this step (undefined on first sight). */
  minDistSoFar: number | undefined;
  actionBoundary: number;
  nearMax: number;
  farFired: boolean;
  nearFired: boolean;
  actionFired: boolean;
  /** True only when this step is the active upcoming maneuver (or already
   *  behind the driver) per route progression. Folded/U-shaped routes bring
   *  FUTURE maneuver points geographically close before their leg is reached;
   *  without this gate they'd look "passed" and be muted forever. */
  allowPassedRetire: boolean;
  /** Speed-scaled far window (#bulletproofing): at highway speed the
   *  half-mile heads-up must reach further out (Google warns ~800 m+ at
   *  70 mph). Defaults keep the historic city window. */
  farMin?: number;
  farMax?: number;
}): TierDecision {
  const { dist, minDistSoFar, actionBoundary, nearMax, farFired, nearFired, actionFired, allowPassedRetire } = params;
  const farMin = params.farMin ?? FAR_MIN_METERS;
  const farMax = params.farMax ?? FAR_MAX_METERS;
  const retire: CalloutTier[] = [];

  // Passed the maneuver: distance has climbed well above the closest
  // approach, and that approach got within earshot of the turn. Retire
  // everything silently — a stale "turn left" after the corner is worse
  // than nothing.
  const receding =
    allowPassedRetire &&
    minDistSoFar !== undefined &&
    minDistSoFar <= nearMax &&
    dist > minDistSoFar + RECEDE_SLACK_METERS;
  if (receding) {
    if (!farFired) retire.push('far');
    if (!nearFired) retire.push('near');
    if (!actionFired) retire.push('action');
    return { speak: null, retire };
  }

  // At the turn: action speaks; any skipped outer tier retires silently so
  // one maneuver never stacks multiple near-identical announcements.
  if (dist < actionBoundary) {
    if (!farFired) retire.push('far');
    if (!nearFired) retire.push('near');
    return { speak: actionFired ? null : 'action', retire };
  }

  // Approaching: near speaks anywhere at/below nearMax (not just inside the
  // band) so a fix that skipped the band still warns before the corner.
  if (dist <= nearMax) {
    if (!farFired) retire.push('far'); // "half a mile" would be a lie now
    return { speak: nearFired ? null : 'near', retire };
  }

  // Far out: the half-mile heads-up only while it's honest.
  if (dist <= farMax) {
    return { speak: !farFired && dist >= farMin ? 'far' : null, retire };
  }

  return { speak: null, retire };
}
