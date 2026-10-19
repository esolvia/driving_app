export const ARRIVE_METERS = 40;
export const ARRIVE_CONSECUTIVE = 3;

type ArrivalCountRef = { current: number };
export type ArrivalDebounceResult = 'outside' | 'pending' | 'arrived';

/**
 * Advance the production GPS arrival debounce by one fix.
 *
 * Any fix that is too far away, inaccurate, or too fast resets the streak.
 * Returns "arrived" on the third consecutive qualifying fix so the caller can
 * end the drive immediately on that reading. "pending" lets the GPS callback
 * preserve its early return while a qualifying streak is still building.
 */
export function advanceArrivalDebounce(
  arriveCountRef: ArrivalCountRef,
  distanceMeters: number,
  fixIsAccurate: boolean,
  speedIsLowEnough: boolean,
): ArrivalDebounceResult {
  if (
    distanceMeters < ARRIVE_METERS
    && fixIsAccurate
    && speedIsLowEnough
  ) {
    arriveCountRef.current += 1;
    return arriveCountRef.current >= ARRIVE_CONSECUTIVE ? 'arrived' : 'pending';
  }

  arriveCountRef.current = 0;
  return 'outside';
}