/**
 * End-of-speech detection for conversation-mode recordings (#convo-latency).
 *
 * Replaces the old fixed 5-second recording window: the recorder's metering
 * level (dB, negative = quieter) is polled and the clip ends as soon as the
 * driver has SPOKEN and then been quiet for SILENCE_MS. That makes turns feel
 * conversational (she starts answering well under a second after you stop)
 * without cutting the driver off mid-thought — silence only counts AFTER
 * speech was heard, and any resumed speech resets the silence clock.
 *
 * Pure, zero-import module so it stays esbuild-test-safe (no @/ aliases).
 */

/** Metering level (dBFS) above which we consider the driver to be speaking. */
export const SPEECH_DB_THRESHOLD = -35;
/** Quiet time after speech before the turn is considered finished.
 * Driver-tuned repeatedly: 1.5s → 1s → 650ms → 450ms (#reply-latency —
 * "one second is already too long"). 450ms is near the floor: a normal
 * mid-sentence breath is ~300-400ms, so the safeguard below matters —
 * any speech heard before the window elapses RESETS the silence clock
 * (continued speech, never a clipped turn). Going below ~400ms starts
 * cutting drivers off after ordinary breaths. */
export const SILENCE_AFTER_SPEECH_MS = 450;
/**
 * Give up waiting for the driver to START talking after this long. Kept at
 * 5s so the open-channel idle contract is unchanged: two silent listens in a
 * row still means ~10s of nothing before the channel closes.
 */
export const NO_SPEECH_TIMEOUT_MS = 5000;
/** Absolute cap on a single utterance — protects against a noisy cab. */
export const MAX_UTTERANCE_MS = 12000;
/** Old fixed-window behavior, used when the device reports no metering. */
export const FALLBACK_FIXED_MS = 5000;
/** How often the caller should poll the recorder's status. Tighter polling
 *  shaves detection latency (worst case one full interval); 60ms keeps the
 *  average overshoot ~30ms without measurable CPU cost. */
export const EOS_POLL_MS = 60;

export type EndOfSpeechVerdict = 'continue' | 'done' | 'no_speech';

export interface EndOfSpeechTracker {
  /**
   * Feed one metering sample. `meteringDb` may be NaN when the platform
   * doesn't report levels — after enough NaN-only samples the tracker falls
   * back to the fixed 5s window (returns 'done' at FALLBACK_FIXED_MS).
   */
  update(meteringDb: number, elapsedMs: number): EndOfSpeechVerdict;
}

export function createEndOfSpeechTracker(opts?: {
  speechDb?: number;
  silenceMs?: number;
  noSpeechMs?: number;
  maxMs?: number;
  fallbackMs?: number;
}): EndOfSpeechTracker {
  const speechDb = opts?.speechDb ?? SPEECH_DB_THRESHOLD;
  const silenceMs = opts?.silenceMs ?? SILENCE_AFTER_SPEECH_MS;
  const noSpeechMs = opts?.noSpeechMs ?? NO_SPEECH_TIMEOUT_MS;
  const maxMs = opts?.maxMs ?? MAX_UTTERANCE_MS;
  const fallbackMs = opts?.fallbackMs ?? FALLBACK_FIXED_MS;

  let heardSpeech = false;
  let heardMetering = false;
  let silenceSinceMs: number | null = null;

  return {
    update(meteringDb: number, elapsedMs: number): EndOfSpeechVerdict {
      const hasMetering = Number.isFinite(meteringDb);
      if (hasMetering) heardMetering = true;

      // Platform never reported a level → behave like the old fixed window.
      if (!heardMetering) {
        return elapsedMs >= fallbackMs ? 'done' : 'continue';
      }

      if (hasMetering && meteringDb >= speechDb) {
        heardSpeech = true;
        silenceSinceMs = null;
      } else if (heardSpeech && silenceSinceMs === null) {
        silenceSinceMs = elapsedMs;
      }

      if (!heardSpeech) {
        return elapsedMs >= noSpeechMs ? 'no_speech' : 'continue';
      }
      if (silenceSinceMs !== null && elapsedMs - silenceSinceMs >= silenceMs) {
        return 'done';
      }
      return elapsedMs >= maxMs ? 'done' : 'continue';
    },
  };
}
