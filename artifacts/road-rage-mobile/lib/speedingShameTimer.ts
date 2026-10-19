export const SPEEDING_SHAME_SUSTAIN_MS = 5_000;
export const SPEEDING_SHAME_COOLDOWN_MS = 60_000;
export const SPEEDING_SHAME_OVER_MPH = 5;

interface MutableRef<T> {
  current: T;
}

export interface SpeedingShameTimerRefs<TimerHandle> {
  timer: MutableRef<TimerHandle | null>;
  firedThisRun: MutableRef<boolean>;
  lastFiredAt: MutableRef<number>;
}

export interface SpeedingShameTimerInput {
  currentSpeedMph: number;
  speedLimitMph: number | null;
  driveMode: 'none' | 'simulated' | 'gps';
  travelMode: 'driving' | 'walking' | 'bicycling' | 'transit';
}

export interface SpeedingShameClock<TimerHandle> {
  now(): number;
  setTimeout(callback: () => void, delayMs: number): TimerHandle;
  clearTimeout(handle: TimerHandle): void;
}

export const SYSTEM_SPEEDING_SHAME_CLOCK: SpeedingShameClock<ReturnType<typeof setTimeout>> = {
  now: () => Date.now(),
  setTimeout: (callback, delayMs) => setTimeout(callback, delayMs),
  clearTimeout: (handle) => clearTimeout(handle),
};

/**
 * Synchronize the speeding-shame timer with the latest navigation state.
 *
 * The refs are the same refs owned by MapScreen, so delayed callbacks and
 * cancellation updates always mutate production state rather than a snapshot.
 */
export function updateSpeedingShameTimer<TimerHandle>(
  refs: SpeedingShameTimerRefs<TimerHandle>,
  input: SpeedingShameTimerInput,
  onShame: (speedMph: number, speedLimitMph: number) => void,
  clock: SpeedingShameClock<TimerHandle>,
): void {
  const { currentSpeedMph, speedLimitMph, driveMode, travelMode } = input;

  if (!speedLimitMph || driveMode === 'none' || travelMode === 'walking') {
    refs.firedThisRun.current = false;
    if (refs.timer.current !== null) {
      clock.clearTimeout(refs.timer.current);
      refs.timer.current = null;
    }
    return;
  }

  if (currentSpeedMph - speedLimitMph >= SPEEDING_SHAME_OVER_MPH) {
    if (refs.timer.current === null && !refs.firedThisRun.current) {
      refs.timer.current = clock.setTimeout(() => {
        refs.timer.current = null;
        const now = clock.now();
        if (now - refs.lastFiredAt.current >= SPEEDING_SHAME_COOLDOWN_MS) {
          refs.firedThisRun.current = true;
          refs.lastFiredAt.current = now;
          onShame(currentSpeedMph, speedLimitMph);
        }
      }, SPEEDING_SHAME_SUSTAIN_MS);
    }
    return;
  }

  if (refs.timer.current !== null) {
    clock.clearTimeout(refs.timer.current);
    refs.timer.current = null;
  }
  refs.firedThisRun.current = false;
}