// ---------------------------------------------------------------------------
// Back-to-back turn chaining (#city-precision).
//
// In a city grid two maneuvers are often less than a block apart. Announcing
// only the first one ("Turn right onto State St") leaves zero time to also
// hear about the immediate left that follows — the driver sails past it.
// Google/Waze solve this with "then" chaining: "Turn right onto State St,
// then turn left onto Oak Ave."
//
// Pure module: no react/react-native/@/ imports (esbuild test-alias rule).
// ---------------------------------------------------------------------------

/** Maneuvers closer together than this chain into one spoken instruction. */
export const CHAIN_NEXT_TURN_METERS = 150;

export interface ChainableStep {
  instruction: string;
  /** Distance covered by this step — i.e. from THIS maneuver to the next. */
  distanceMeters: number;
  maneuverType: string;
}

/** True for steps that produce a spoken action callout. */
function isActionable(s: ChainableStep): boolean {
  return s.maneuverType !== 'depart' && s.maneuverType !== 'arrive';
}

/**
 * The action-callout instruction for step `idx`, with a ", then …" suffix when
 * the following actionable maneuver is hard on its heels (< CHAIN_NEXT_TURN_METERS
 * after this one). Only chains the IMMEDIATE next step — a skipped
 * depart/arrive in between means the distance bookkeeping no longer describes
 * driver-facing maneuver spacing, so we stay conservative and don't chain.
 */
export function chainedActionInstruction(steps: ChainableStep[], idx: number): string {
  const step = steps[idx];
  if (!step) return '';
  const next = steps[idx + 1];
  if (
    next &&
    isActionable(next) &&
    Number.isFinite(step.distanceMeters) &&
    step.distanceMeters > 0 &&
    step.distanceMeters < CHAIN_NEXT_TURN_METERS
  ) {
    return `${step.instruction}, then ${next.instruction.toLowerCase()}`;
  }
  return step.instruction;
}
