/**
 * Rage-O-Meter threshold helpers — pure functions so they can be unit-tested
 * without a React environment.
 *
 * Rager fires a special tirade each time the rage score crosses one of the
 * four checkpoints (25 / 50 / 75 / 100). Each threshold must fire exactly
 * once per trip; a Set<number> (rageThresholdsFiredRef) tracks what has
 * already fired so duplicates are impossible.
 */

export const RAGE_THRESHOLDS = [25, 50, 75, 100] as const;
export type RageThreshold = (typeof RAGE_THRESHOLDS)[number];

/**
 * Compare prevScore → newScore and return every threshold that is newly
 * crossed.  Any threshold already present in `firedSet` is skipped; newly
 * crossed thresholds are added to `firedSet` in-place.
 *
 * @param prevScore  Score before the latest update (0–100).
 * @param newScore   Score after the latest update (0–100, already clamped).
 * @param firedSet   Mutable set of thresholds that have already fired this trip.
 * @returns          Ordered list of thresholds that just crossed for the first time.
 */
export function crossedThresholds(
  prevScore: number,
  newScore: number,
  firedSet: Set<number>,
): number[] {
  const newly: number[] = [];
  for (const t of RAGE_THRESHOLDS) {
    if (!firedSet.has(t) && prevScore < t && newScore >= t) {
      firedSet.add(t);
      newly.push(t);
    }
  }
  return newly;
}

/**
 * Reset threshold state at trip end so no stale entries bleed into the
 * next drive.
 */
export function resetThresholds(firedSet: Set<number>): void {
  firedSet.clear();
}
