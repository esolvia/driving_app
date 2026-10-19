/**
 * Tracks consecutive wake-word listening failures. Kept separate from the
 * recorder loop so the warning/recovery behavior can be tested without native
 * audio modules.
 */
export function createWakeWarningCounter(callbacks: {
  onDeafened?: () => void;
  onSilent?: () => void;
  onHeard?: () => void;
}, thresholds: {
  deaf: number;
  silent: number;
} = {
  deaf: 3,
  silent: 3,
}): {
  recordTranscription: (text: string) => void;
  recordAudibleClip: () => void;
  recordSilentClip: () => void;
} {
  let consecutiveFailures = 0;
  let consecutiveSilent = 0;
  return {
    recordTranscription(text) {
      if (text.trim()) {
        consecutiveFailures = 0;
        callbacks.onHeard?.();
        return;
      }

      consecutiveFailures++;
      if (consecutiveFailures >= thresholds.deaf) {
        callbacks.onDeafened?.();
        consecutiveFailures = 0;
      }
    },
    recordAudibleClip() {
      consecutiveSilent = 0;
    },
    recordSilentClip() {
      consecutiveSilent++;
      if (consecutiveSilent >= thresholds.silent) {
        callbacks.onSilent?.();
        consecutiveSilent = 0;
      }
    },
  };
}
