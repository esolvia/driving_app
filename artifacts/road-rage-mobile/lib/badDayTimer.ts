/**
 * Pure timer-scheduling logic for Bad Day mode.
 *
 * Extracted from RageContext so it can be unit-tested with fake timers
 * without needing a React environment.
 */

/** How far before expiry the warning fires (5 minutes). */
export const BAD_DAY_WARN_OFFSET_MS = 5 * 60 * 1000;

export interface BadDayTimerHandle {
  /** Cancel both timers (manual "SHUT UP BITCH" tap). Neither callback will fire after this. */
  cancel: () => void;
}

/**
 * Schedule the warn and expire callbacks for Bad Day mode.
 *
 * @param duration   Total duration of Bad Day mode in ms (normally BAD_DAY_DURATION_MS).
 * @param onWarn     Called `duration - BAD_DAY_WARN_OFFSET_MS` ms after activation.
 * @param onExpire   Called `duration` ms after activation (natural expiry only).
 * @returns          A handle with a `cancel()` method for manual deactivation.
 */
export function scheduleBadDayTimers(
  duration: number,
  onWarn?: () => void,
  onExpire?: () => void,
): BadDayTimerHandle {
  let warnTimer: ReturnType<typeof setTimeout> | null = null;
  let expireTimer: ReturnType<typeof setTimeout> | null = null;

  const warnAt = duration - BAD_DAY_WARN_OFFSET_MS;
  if (warnAt > 0 && onWarn) {
    warnTimer = setTimeout(() => {
      warnTimer = null;
      onWarn();
    }, warnAt);
  }

  expireTimer = setTimeout(() => {
    expireTimer = null;
    onExpire?.();
  }, duration);

  return {
    cancel() {
      if (warnTimer) {
        clearTimeout(warnTimer);
        warnTimer = null;
      }
      if (expireTimer) {
        clearTimeout(expireTimer);
        expireTimer = null;
      }
    },
  };
}
