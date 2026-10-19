/** Number of consecutive empty transcripts before the driver is warned. */
export const DEAF_THRESHOLD = 3;

export type DeafenedThresholdResult = {
  consecutiveFailures: number;
  shouldAlert: boolean;
};

/**
 * Record one transcription result for the wake-word listener.
 * Any non-empty transcript proves the transcription path is working and
 * restarts the consecutive-empty streak.
 */
export function advanceDeafenedThreshold(
  consecutiveFailures: number,
  transcript: string,
): DeafenedThresholdResult {
  if (transcript.trim()) {
    return { consecutiveFailures: 0, shouldAlert: false };
  }

  const nextFailures = consecutiveFailures + 1;
  if (nextFailures >= DEAF_THRESHOLD) {
    return { consecutiveFailures: 0, shouldAlert: true };
  }

  return { consecutiveFailures: nextFailures, shouldAlert: false };
}