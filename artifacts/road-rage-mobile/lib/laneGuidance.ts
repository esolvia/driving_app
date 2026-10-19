/**
 * Pure lane-guidance helpers shared by LaneDiagram, NavigationHUD, and map.tsx.
 *
 * Keeping these in one place means tests can import real production values
 * and a single constant/logic change is caught everywhere at once.
 */
import type { LaneInfo } from './nav';

/** 0.3 miles in metres — the distance at which the lane diagram activates. */
export const LANE_DIAGRAM_METERS = 482;

/** Highlight colour for recommended lanes (rage-orange brand colour). */
export const RAGE_ORANGE = '#f59e0b';

/** Fill colour for non-recommended (wrong) lanes. */
export const DIMMED = '#4a4a4a';

/**
 * Return the display colour for a single lane based on whether it is
 * recommended. Mirrors the per-lane style decision in LaneDiagram.
 */
export function laneColor(isRecommended: boolean): string {
  return isRecommended ? RAGE_ORANGE : DIMMED;
}

/**
 * Decide whether the lane diagram strip should be visible.
 * Mirrors NavigationHUD: lanes must be non-empty AND the driver must be
 * within LANE_DIAGRAM_METERS of the upcoming maneuver.
 */
export function shouldShowLaneDiagram(
  lanes: LaneInfo[] | undefined,
  distanceToStep: number,
): boolean {
  return !!lanes?.length && distanceToStep <= LANE_DIAGRAM_METERS;
}

/**
 * Build the lane-count label string shown at the top of LaneDiagram.
 * e.g. "1 LANE — STAY STRAIGHT" or "3 LANES — STAY LEFT"
 *
 * Extracted so tests can verify the exact count without rendering a component.
 */
export function laneCountLabel(lanes: LaneInfo[]): string {
  const total = lanes.length;
  const laneWord = total === 1 ? 'LANE' : 'LANES';
  return `${total} ${laneWord}`;
}

/**
 * Derive a short direction hint from the set of recommended lanes.
 *
 * Priority rules:
 *   1. No recommended lanes           → 'CHOOSE YOUR LANE'
 *   2. Straight present in any rec.   → 'STAY STRAIGHT'
 *      (a lane marked straight+right is still a straight-ahead lane)
 *   3. Right-only (no straight)       → 'BEAR RIGHT' (slight), 'SHARP RIGHT'
 *      (sharp), or 'STAY RIGHT' (plain)
 *   4. Left-only  (no straight)       → 'BEAR LEFT' / 'SHARP LEFT' / 'STAY LEFT'
 *   5. Anything else                  → 'CHOOSE YOUR LANE'
 *
 * The old ordering (right > left > straight) would fire 'STAY RIGHT' when a
 * recommended lane had indications ['straight', 'right'], which is wrong.
 *
 * Sub-category precedence within a side: a plain turn outranks sharp, which
 * outranks slight — if any recommended lane allows a plain 'right', the hint
 * is 'STAY RIGHT' even when another lane says 'slight right'.
 */
function sideHint(indications: string[], side: 'right' | 'left'): string | null {
  const matching = indications.filter((i) => i.includes(side));
  if (!matching.length) return null;
  const word = side.toUpperCase();
  if (matching.some((i) => !i.includes('slight') && !i.includes('sharp'))) {
    return `STAY ${word}`;
  }
  if (matching.some((i) => i.includes('sharp'))) return `SHARP ${word}`;
  return `BEAR ${word}`;
}

export function recommendedDirection(lanes: LaneInfo[]): string {
  const recs = lanes.filter((l) => l.isRecommended);
  if (!recs.length) return 'CHOOSE YOUR LANE';
  const indications = recs.flatMap((l) =>
    l.indications.map((i) => i.toLowerCase()),
  );
  const hasStraight = indications.some((i) => i === 'straight');
  if (hasStraight) return 'STAY STRAIGHT';
  return (
    sideHint(indications, 'right') ??
    sideHint(indications, 'left') ??
    'CHOOSE YOUR LANE'
  );
}

/**
 * Attempt to fire the lane_guidance event for a step.
 * Returns true (and records the step in firedSet) only on the first call
 * for that step index when lane data is present and distance < LANE_DIAGRAM_METERS.
 *
 * Mirrors the laneGuidanceFiredRef guard in map.tsx. Note: map.tsx uses
 * strict less-than (<) here, NOT <=, so the event fires slightly before the
 * diagram becomes visible.
 */
export function tryFireLaneGuidance(
  stepIdx: number,
  hasLanes: boolean,
  distToStep: number,
  firedSet: Set<number>,
): boolean {
  if (hasLanes && !firedSet.has(stepIdx) && distToStep < LANE_DIAGRAM_METERS) {
    firedSet.add(stepIdx);
    return true;
  }
  return false;
}
