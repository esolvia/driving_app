interface MutableRef<T> {
  current: T;
}

/**
 * Clear every walking-pace value that is scoped to a completed trip.
 *
 * Keeping the timer and cooldown reset together prevents a new walking trip
 * from inheriting either delayed work or the previous trip's cooldown.
 */
export function resetWalkingPaceForNextTrip<TimerHandle>(
  timerRef: MutableRef<TimerHandle | null>,
  lastFiredRef: MutableRef<number>,
  clearTimer: (handle: TimerHandle) => void,
): void {
  if (timerRef.current !== null) {
    clearTimer(timerRef.current);
    timerRef.current = null;
  }
  lastFiredRef.current = 0;
}